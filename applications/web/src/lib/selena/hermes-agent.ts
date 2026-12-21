// ═══════════════════════════════════════════════════════════════════
// HERMES AGENT BRIDGE (PARITY-RESET) — تشغيل دور الشات الحقيقي عبر
// وكيل هيرمس نفسه (tui_gateway.dispatch من /api/ws) بدل محرك سيلينا
// المحلي. نفس عقد الواجهة 100%: buffer.ts + SSE + Prisma.
//
// المسار: ws-ticket (كوكي الجلسة) → /api/ws → session.create|resume →
// prompt.submit → أحداث (message.delta/thinking.delta/message.complete)
// → buffer.ts → نفس الـSSE القديم → الواجهة زي ما هي.
//
// الأوضاع: chat (سريع) → mode:"live" (مسار selena_live: موديل سريع +
// بيرسونا مصغرة، جولة واحدة) · work → الوكيل الكامل (مهارات/أدوات/MCP).
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import { isProdBackend } from "./llm";
import { createStream, appendDelta, pushEvent, finishStream, failStream, getStream, replaceText, cancelStream, isCancelRequested, clearCancel, touchStream, type TurnStream } from "./buffer";
// LAST100 — coded turn errors + in-memory turn timing (no schema change).
import { codeTurnError, DUPLICATE_LIVE_TURN_AR, isDuplicateLiveTurnError, isSessionBusyError } from "./turn-error";
import { sanitizeAssistantOutput } from "./output-sanitize"; // SESSION-AUDIT 2026-11-16 — P-H4/P-H5/P-H6 deterministic filter
// SESSION-BUSY-20261117 — bounded retry for gateway 4009 "session busy" (see session-busy.ts).
import { SESSION_BUSY_MAX_ATTEMPTS, SESSION_BUSY_RETRY_DELAYS_MS, withSessionBusyRetry } from "./session-busy";
// LAST200 — file-path stage tracker + failure-write shape (no schema change).
import {
  markFileStageReached,
  recordFileStage,
  resolveTurnFailure,
  codedFailureData,
  fileStageSummary,
  type FileStageTracker,
} from "./file-stage";
import { recordTurnStart, finishTurn, recordStreamActivity, recordWsClose, consumeStreamTelemetry, getStreamStallMs } from "./turn-timing";
// SESSION-ERRORS-TIMEOUTS (2026-11-17): named abortable fetches + ticket retry-on-abort.
import { fetchWithNamedTimeout, isAbortError } from "./fetch-timeout";
// TRACK-C-20261118 — timeout policy (ticket retries, recovery window,
// stall-aware guard, holding message) + recovery-activity registry.
import {
  HOLDING_MESSAGE_DELAY_MS,
  HOLDING_MESSAGE_TEXT,
  RECOVERY_TIMEOUT_ERROR,
  TURN_GUARD_STALL_MS,
  WS_TICKET_MAX_ATTEMPTS,
  WS_TICKET_RETRY_DELAYS_MS,
  WS_TICKET_TIMEOUT_MS,
  recoveryWindowMs,
  shouldRecoverOnGuard,
} from "./timeout-policy";
import { clearRecoveryActive, markRecoveryActive } from "./recovery-active";
// WORKER-C (last200 §10 item 4) — cancel reason + response time.
import {
  cancelPinFields,
  terminalTimingWithWall,
  type CancelReason,
} from "./cancel-reason";
import type { ThinkingLevel } from "./llm";
import { getHermesCatalog, resolveProviderForModel } from "./hermes-catalog";
import {
  isCancellableStatus,
  isExtraInputsError,
  isIdentitySensitiveTurn,
  loadHermesContextText,
  type AttachFailure,
  type HermesContextMode,
} from "./hermes-context";
import { resolveSkillAuto, type SkillAutoInfo } from "./skill-auto";
import { hasRealTurnOutput, emptyTurnAudit } from "./empty-done-guard";
import {
  hermesToolEventRecord,
  mergeHermesToolEvent,
  applyDelegationEvent,
  mergeDelegationRoster,
  type DelegationState,
  type HermesToolEventRecord,
  type SubagentSseEvent,
} from "./hermes-tool-labels";
import {
  buildMcpRoutingContract,
  buildMcpRoutingRetryContinuation,
  buildMcpRoutingSuccessRetryContinuation,
  detectMcpcalcArithmeticRequest,
  detectNamedMcpServers,
  finalTextClaimsServerAbsence,
  finalTextClaimsServerSuccess,
  hasCalcToolEvent,
  hasServerToolEvent,
} from "./mcp-routing-guard";
import {
  abandonHermesSession,
  consumeAbandonedHermesSession,
  createCancelDiagnostics,
  getAbandonedHermesSession,
  recordCancelStep,
  shouldCreateFreshSession,
  summarizeCancelDiagnostics,
  type HermesCancelStep,
} from "./hermes-session-isolation";

const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

/** وضع الجسر: الإنتاج دايمًا · السندبوكس لما SELENA_HERMES_DEV=1 (تطوير عبر
 *  نفق SSH للإنتاج + SELENA_HERMES_DEV_COOKIE للجلسة). */
// ── VAULT-PROMPT (2026-10-07) ─────────────────────────────────────
// Gateway server→client requests (vault.save_login/unlock/code, and other
// prompt kinds) arrive as JSON-RPC requests on the turn's WS. Without a
// renderer the gateway waits the full timeout and reports "declined". We
// relay them as an SSE "prompt" event and answer through
// /selena/api/chat/prompt.
const HANDLED_PROMPTS = new Set(["vault.save_login", "vault.unlock_prompt", "vault.code"]);
type PromptResponder = { ws: { send: (s: string) => void }; requestId: unknown };
const promptResponders: Map<string, PromptResponder> =
  ((globalThis as unknown as { __selenaPromptResponders?: Map<string, PromptResponder> })
    .__selenaPromptResponders ??= new Map());

export function answerPrompt(requestId: string, value: string | null): boolean {
  const r = promptResponders.get(requestId);
  if (!r) return false;
  promptResponders.delete(requestId);
  try {
    r.ws.send(JSON.stringify(value === null
      ? { jsonrpc: "2.0", id: r.requestId, error: { code: -32000, message: "declined" } }
      : { jsonrpc: "2.0", id: r.requestId, result: { value } }));
  } catch { return false; }
  return true;
}

export function hermesAgentActive(): boolean {
  if (isProdBackend()) return true;
  return process.env.SELENA_HERMES_DEV === "1";
}

/** كوكي الجلسة الفعّال: كوكي الطلب الحقيقي، أو كوكي التطوير (سندبوكس فقط). */
export function effectiveHermesCookie(requestCookie: string | undefined | null): string {
  if (requestCookie) return requestCookie;
  if (!isProdBackend()) return process.env.SELENA_HERMES_DEV_COOKIE || "";
  return "";
}

// ─── مستويات التفكير الحقيقية (8 — نفس قيم هيرمس) ───────────────────
export type HermesReasoningEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
const HERMES_EFFORTS: ReadonlySet<string> = new Set([
  "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra",
]);
export function toHermesEffort(level: ThinkingLevel): HermesReasoningEffort {
  const v = String(level || "").toLowerCase();
  return (HERMES_EFFORTS.has(v) ? v : "none") as HermesReasoningEffort;
}

// ─── تذكرة WS (نفس مسار hermes-rpc) ─────────────────────────────────
// SESSION-ERRORS-TIMEOUTS (2026-11-17): the Nov 16 EN timeouts (05:04,
// 18:43) died on an unnamed AbortError from a pre-submit fetch - the
// ticket fetch is the prime candidate (30 s, same signature as the
// submit split). Two changes, no timeout change:
//  (a) the fetch goes through fetchWithNamedTimeout("ws-ticket", ...) so
//      an abort surfaces as [fetch:ws-ticket] ... (30000ms) with code
//      FETCH_TIMEOUT_WS_TICKET instead of the bare JS text;
//  (b) on ABORT ONLY, the ticket fetch is retried - the ticket is cheap
//      and idempotent (a fresh POST; no turn is submitted yet, so a
//      retry can never double-submit). Non-abort failures (HTTP status,
//      missing ticket) fail immediately.
// TRACK-C-20261118 (F1): one retry was not enough — the Nov 16 gateway
// restart took 45.2 s to warm turn machinery, so a retry landing ~30 s
// in can still hit a not-ready gateway. Attempts are now 3 with
// backoff (15 s, 30 s — worst case ~135 s, all pre-submit). The caller
// may pass onAbortRetry to show the plain-Arabic holding message while
// retrying; the callback never throws into the retry loop.
// SUBMIT_TIMEOUT_MS stays 30 s (RC6 split is deliberate).
export async function getWsTicket(
  cookie: string,
  opts?: { onAbortRetry?: (attempt: number) => void },
): Promise<string> {
  for (let attempt = 1; attempt <= WS_TICKET_MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetchWithNamedTimeout(
        "ws-ticket",
        `${DASH_BASE()}/api/auth/ws-ticket`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
          body: "{}",
        },
        WS_TICKET_TIMEOUT_MS,
      );
      if (!res.ok) throw new Error(`تذكرة البوابة رجعت ${res.status}`);
      const j = (await res.json().catch(() => ({}))) as { ticket?: string };
      if (!j.ticket) throw new Error("الداشبورد مارجّعش تذكرة");
      return j.ticket;
    } catch (err) {
      if (isAbortError(err) && attempt < WS_TICKET_MAX_ATTEMPTS) {
        console.log(`[hermes-agent][ws-ticket] abort on attempt ${attempt}, retrying`, {
          error: String((err as Error)?.message ?? err).slice(0, 120),
        });
        try { opts?.onAbortRetry?.(attempt); } catch { /* holding message never fails the retry */ }
        const delay = WS_TICKET_RETRY_DELAYS_MS[Math.min(attempt - 1, WS_TICKET_RETRY_DELAYS_MS.length - 1)];
        await new Promise<void>((r) => setTimeout(r, delay));
        continue;
      }
      throw err;
    }
  }
  throw new Error("تذكرة البوابة: فشل غير متوقع"); // unreachable - the loop always returns or throws
}

// SESSION-ERRORS-TIMEOUTS (2026-11-17) - durable WS-close record.
// The in-memory recordWsClose -> consumeStreamTelemetry path only lands
// on the row when the SAME process finalises the turn: it is lost when
// the process dies mid-turn (heal path), when a resume wipes the entry
// (resetStreamTelemetry), or when a competing finaliser consumes it
// first - which is why wsCloseCode stayed NULL on both Nov 16 AR rows
// (their stream entries were gone by finalisation: lastStreamActivityMs
// and streamDeltaCount NULL too) while the only 7 rows that ever
// carried a code were user-cancel closes (1005). So a real close is
// ALSO written to the row the moment it is observed, best-effort,
// never failing the turn. First close wins in-memory; here a later
// close never overwrites an already-recorded reason (reason is only
// set when present). Called from ws.onclose while the turn is unsettled.
export async function persistWsClose(messageId: string, code: number | null, reason?: string): Promise<void> {
  if (typeof code !== "number" || !Number.isFinite(code)) return;
  const cleanReason = reason ? String(reason).slice(0, 200) : null;
  await db.message
    .update({
      where: { id: messageId },
      data: {
        wsCloseCode: code,
        ...(cleanReason != null ? { wsCloseReason: cleanReason } : {}),
      },
    })
    .catch(() => undefined);
}

// ─── إطار سلكي ──────────────────────────────────────────────────────
interface WireFrame {
  jsonrpc?: string;
  id?: number | null;
  method?: string;
  params?: { type?: string; session_id?: string; seq?: number; payload?: Record<string, unknown> };
  result?: unknown;
  error?: { code?: number; message?: string; data?: Record<string, unknown> };
}

interface AgentTurnOpts {
  sessionId: string;          // Prisma ChatSession id
  assistantMessageId: string; // Prisma Message id (streaming row)
  userText: string;
  model: string | null;
  // T5 — مزوّد هيرمس الصريح من كتالوج هيرمس (زي zai/openrouter) —
  // null = محلول من الكتالوج لو المعرف معروف، وإلا هيرمس بيحل بنفسه
  modelProvider?: string | null;
  // PARITY-B4-FIX (20261002 · شكوى المالك): هل الموديل اختيار صريح من
  // المنتقي؟ chat/fast: بس الاختيار الصريح بيركب على كل prompt.submit
  // (بيربح افتراضي live_chat) · work: الموديل بيتلبس دايمًا (تعيين أو
  // اختيار) عشان الجلسات المفتوحة تتبع التحديد الحالي بدل موديل
  // الإنشاء للأبد (سبب ٤٠١ «User not found» في شات الشغل).
  modelExplicit?: boolean;
  // PARITY-B4 (§1): ثلاث تجارب — chat | fast | work
  mode: "chat" | "fast" | "work";
  thinking: ThinkingLevel;
  cookie: string;
  title: string;              // عنوان الجلسة (session.create)
  // T4 — مرفقات الدور: مرفقات الكومبوزر + ملفات المكتبة المختارة
  // (بيتمرجو من engine.ts) — الصور/PDF native، والنصوص inline (تحت).
  attachments?: Array<{ name: string; mime: string; dataBase64: string }>;
  userId?: string | null;     // T4 — مالك الملفات المتولدة (مزامنة generated/)
  // BOTS-ROOM MVP — bot persona override, forwarded to session_context
  // (fresh sessions only; see hermes-context.ts for the contract limit).
  botPersona?: string | null;
  // PROMPT3-FINAL — فشل مرفقات سابق (من engine: ملف مختار غير مقروء
  // أو تجاوز حد 8 ملفات) — يُبلَّغ للمستخدم ولا يكسر الدور.
  attachFailures?: AttachFailure[];
  // LAST200 — file-path stage tracker from engine.ts (in-process
  // object, never serialized to Hermes): the bridge marks context +
  // model stages on it and persists its summary in moaMeta.
  fileStageTracker?: FileStageTracker | null;
}

interface TurnOutcome {
  ok: boolean;
  text: string;
  thinking: string;
  // T8 — رقايق الأدوات بنفس عقد الواجهة ([{tool,status,labelAr,detail}])
  // بتيترسّخ في Message.thinking كـJSON — الأسماء من هيرمس نفسها
  toolEvents: HermesToolEventRecord[];
  usage: Record<string, unknown> | null;
  hermesModel: string | null;
  // T6 — جهد التفكير الفعلي من session.info (دليل المستوى اللي هيرمس
  // شغّل الجلسة بيه فعليًا — reasoning_effort_wire لو البوابة بترجعه)
  hermesReasoningEffort: string | null;
  hermesStoredSid: string | null;
  titleFromHermes: string | null;
  error: string | null;
  // POST-B5P3 (§3) — دليل استرداد فجوة القدرة على مسار هيرمس
  // (اللي اتنفذ فعليًا: الإشارة/التصنيف/المسارات/نتائج البحث) —
  // بيتPersيس في moaMeta.gapRecovery للتقارير والتكرار.
  gapRecovery?: Record<string, unknown> | null;
  // POST-B5P3 (§15) — دليل التحقق الفعلي من النواتج (مزامنة هيرمس →
  // فحص fileAsset بالملكية) — بيتPersيس في moaMeta.resultVerification.
  resultVerification?: Record<string, unknown> | null;
  // (IMPL-20261017 · W2-A) حالة الوكلاء الفرعيين للدور (subagent.*
  // على WS الدور) — بيتترسّخ في moaMeta.delegation عشان التاريخ
  // يعرض نفس الكارت اللي المستخدم شافه حيًا (نفس عقد toolEvents).
  delegation?: DelegationState | null;
  // PROMPT3-FINAL — وضع سياق Hermes الفعلي للدور (انظر hermes-context.ts)
  // + فشل المرفقات الذي لا يكسر الدور لكنه يُبلَّغ للمستخدم.
  hermesContextMode?: HermesContextMode | null;
  attachFailures?: AttachFailure[];
  // SKILL-AUTO — نتيجة الاختيار/التوسيع للدور (تُرسَّخ في moaMeta).
  skillAuto?: SkillAutoInfo | null;
  // LAST100 — true once prompt.submit was acked on Hermes (turn actually
  // started upstream). Set in finish(): submit-vs-stream is the split
  // the next measurement needs, and it decides the coded stage.
  turnStarted?: boolean;
}

// PARITY-B3 (§34 — إلغاء الـhard timeout اللي كان ٤ دقايق): مهام
// الوكيل الكامل (work) بتستغرق أطول من كده بكتير لما تكون مشروعية
// (أدوات متعددة/مهارات/MCP). حارس الكارثة بقى ١٥ دقيقة للتعليقات
// الميتة فعلاً، ولما يشتعل والدور شغّال على هيرمس بنفس دخول استرداد
// النقل (T7): قراءة REST للرد النهائي الحقيقي — مش رسالة «اعد
// المحاولة» جاهزة. الفشل الصادق بييجي بس بعد نافذة الاسترداد.
const TURN_TIMEOUT_MS = 900_000; // ١٥ دقيقة — حارس تعليق فقط (مش مهلة عمل)
// T8 — مقطع واحد من بث التفكير الحي (hermes.thinking): ≤2000 حرف
const THINKING_CHUNK_CAP = 2_000;

// ─── T7 — استرداد انقطاع النقل في نص الدور ─────────────────────────
// النقل (نفق SSH في التطوير / الشبكة الداخلية في الإنتاج) ممكن يموت
// والدور بيكمل على هيرمس (close_on_disconnect:false). القاعدة: مفيش
// «نجاح مزيف» — النص الجزئي مش دليل اكتمال؛ بنستردّ الرد النهائي
// الحقيقي من REST هيرمس (قراءة بس — عمره ما بيتعاد prompt.submit)
// لما النقل يرجع، وبعد نافذة الاسترداد بنفشل بصدق قابل للتصرف.
const RECOVERY_POLL_MS = 6_000;       // محاولة كل ~٦ ثواني (استجابة أسرع)
const RECOVERY_MAX_TRIES = 320;       // أقصى ٣٢٠ محاولة — لازم يغطي نافذة الـ٣٠ دقيقة بتاعة work (٣٠٠ محاولة)؛ النافذة نفسها هي الحد الفعلي، مش عدد المحاولات
// TRACK-C-20261118 — نافذة الاسترداد بقت حسب الوضع (recoveryWindowMs
// في timeout-policy.ts: work ٣٠ دقيقة، غيره ١٥)؛ والـRECOVERY_WINDOW_MS
// الثابت اتشال. F2: الدور خلص بعد ٣٨٫٨ دقيقة، والنافذة الـ١٥ دقيقة
// خلصت قبله بـ٨٫٨ دقيقة.
const RECOVERY_FETCH_MS = 6_000;      // مهلة نداء REST الواحد أثناء الانقطاع
const RECOVERY_TS_SLACK_S = 5;        // سماحية انحراف الساعة بين الجسر وهيرمس
// TRACK-C-20261118 — نص فشل الاسترداد بقى في timeout-policy.ts
// (RECOVERY_TIMEOUT_ERROR) عشان turn-recovery.ts يطابق نفس الصفوف
// للتسليم المتأخر من غير ما يستورد الجسر كله. النص العربي نفسه لم يتغير.

// ─── T4 — قواعد تمرير المرفقات لوكيل هيرمس ──────────────────────
// قرار STEP 0 (بحث السيرفر): file.attach بيكتب في
// <hermes_home>/attachments المشترك (جلسات الجسر بتتعمل من غير profile
// فـ profile_home بيرجع لبيت هيرمس الافتراضي المشترك) وبأسماء متوقعة
// (الاسم المنظّف + عدّاد -2/-3 عند التكرار — بلا أي عنصر عشوائي/زمني
// غير قابل للتخمين) → النصوص بتتحشر جوّه نص البرومبت نفسه (ما بيتهمش
// ملف فعلي على قرص مشترك أصلًا). الصور/PDF native: طابورهم
// (attached_images) session-scoped في الذاكرة وأسماؤهم <prefix>_<ts>_<counter>.
// (QUOTA-LOCKS-REMOVAL 2026-11-18 — استكمال 2026-11-10) أُلغي سقف
// الـ 8 ملفات للدور الواحد (ATTACH_MAX_FILES): كل المرفقات تُمرَّر،
// وميزانية التوكنات هي الحاكم.
const ATTACH_INLINE_PER_FILE = 14_000;             // حد النص المحشور لكل ملف
const ATTACH_INLINE_TOTAL = 60_000;                // إجمالي النص المحشور للدور
const ATTACH_IMAGE_MAX_BYTES = 5 * 1024 * 1024;    // صورة ≤ ٥MB (حد هيرمس ٢٥MB)
const ATTACH_PDF_MAX_BYTES = 20 * 1024 * 1024;     // PDF ≤ ٢٠MB (حد هيرمس ٥٠MB)
const TOOL_EVENT_ARGS_CAP = 2_000;                 // args المصغّرة في حدث SSE
const GEN_SYNC_MAX_BYTES = 2 * 1024 * 1024;        // حد قراءة الملف المتولد
const GEN_PATHS_CAP = 6;                           // أقصى مسارات متولدة نتتبعها

/** بصمة صورة حقيقية (PNG/JPEG/GIF/BMP/WEBP) — الميم مش كفاية: ملفات
 *  المكتبة المختارة ممكن تكون "صورة" لكن المحتوى نص وصفها (readFileForAI). */
function looksLikeImage(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  const b = buf.subarray(0, 12);
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true; // PNG
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true; // JPEG
  const tag = b.subarray(0, 6).toString("latin1");
  if (tag === "GIF87a" || tag === "GIF89a") return true;
  if (b.subarray(0, 2).toString("latin1") === "BM") return true; // BMP
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return true;
  return false;
}

/** PDF حقيقي (بصمة %PDF-) — نفس سبل بصمة الصور فوق. */
function looksLikePdf(buf: Buffer): boolean {
  return buf.length > 5 && buf.subarray(0, 5).toString("latin1") === "%PDF-";
}

/** التمييز نص/ثنائي بعد فك base64 (بديل خفيف لقاعدة TEXTY في user-files). */
function decodesAsText(buf: Buffer): boolean {
  if (!buf.length) return false;
  const sample = buf.subarray(0, 4096);
  if (sample.includes(0)) return false; // NUL → ثنائي
  const text = sample.toString("utf8");
  const bad = (text.match(/\uFFFD/g) || []).length;
  return bad / Math.max(text.length, 1) < 0.02;
}

/** مسار الملف من args الأداة (object أو JSON string — MCP بيبعت string أحيانًا). */
function toolArgPath(args: unknown): string {
  let a: unknown = args;
  if (typeof a === "string") {
    try { a = JSON.parse(a); } catch { return ""; }
  }
  if (typeof a !== "object" || a === null) return "";
  const p = (a as Record<string, unknown>).path;
  return typeof p === "string" ? p.trim() : "";
}

/** T4 — مزامنة الملفات اللي الوكيل أنشأها (write_file/patch) بعد الدور:
 *  قراءة عبر سجن ملفات المستخدم (GET /api/files/read بنفس الكوكي — الحارس
 *  بيرفض أي حاجة برّا السجن) → حفظ generated/ + مرفق بالرسالة + مكتبة
 *  (نفس نمط الصورة المتولدة في engine.ts). كله try/catch — فشل المزامنة
 *  عمره ما بيكسر الدور. */
async function syncGeneratedFiles(args: {
  cookie: string;
  sessionId: string;
  assistantMessageId: string;
  userId: string;
  cwd: string | null;
  paths: string[];
}): Promise<Array<{ name: string; fileAssetId: string | null }>> {
  // POST-B5P3 (§15): بترجّع المراجع المتزامنة فعليًا — عشان التحقق
  // الفعلي من النواتج يشتغل من المصدر (fileAsset بالملكية) بعد المزامنة.
  const synced: Array<{ name: string; fileAssetId: string | null }> = [];
  for (const raw of args.paths) {
    try {
      if (!raw) continue;
      const abs = raw.startsWith("/")
        ? raw
        : args.cwd
          ? `${args.cwd.replace(/\/+$/, "")}/${raw.replace(/^\/+/, "")}`
          : "";
      if (!abs.startsWith("/")) continue; // نسبي بلا cwd معروف — مش هنلحقوه
      const res = await fetchWithNamedTimeout(
        "file-read",
        `${DASH_BASE()}/api/files/read?path=${encodeURIComponent(abs)}`,
        { headers: { ...(args.cookie ? { cookie: args.cookie } : {}) } },
        20000,
      );
      if (!res.ok) continue; // برّا السجن أو مش موجود — تجاهل صامت
      const j = (await res.json().catch(() => null)) as
        | { data_url?: string; name?: string; size?: number }
        | null;
      if (!j?.data_url) continue;
      const m = /^data:([^;,]*);base64,([\s\S]*)$/.exec(j.data_url);
      if (!m) continue;
      const b64 = m[2].replace(/\s+/g, "");
      if (!b64 || Math.ceil((b64.length * 3) / 4) > GEN_SYNC_MAX_BYTES) continue;
      const mime = (m[1] || "application/octet-stream").slice(0, 100);
      const name = String(j.name || raw.split("/").pop() || "generated-file").slice(0, 200);
      const { saveUserFile } = await import("./user-files");
      const saved = await saveUserFile({
        userId: args.userId,
        category: "generated",
        origin: "generated",
        name,
        mime,
        dataBase64: b64,
        meta: { sessionId: args.sessionId, messageId: args.assistantMessageId, via: "hermes-generated", path: abs },
      });
      if (saved?.id) synced.push({ name, fileAssetId: saved.id });
      // DBLWRITE-20261116 (fix #1): single store — the library copy is
      // awaited first; the Attachment blob is blanked only when the
      // library row exists and the disk FileAsset exists. Both sides
      // truncate at 10 MB here, so the copies are byte-identical and
      // blanking loses nothing. On library failure the Attachment
      // keeps its blob (at least one durable copy always exists).
      const { saveAssetToLibrary } = await import("./assets");
      const genLibraryId = await saveAssetToLibrary({
        userId: args.userId,
        origin: "generated",
        name,
        mime,
        dataBase64: b64,
        fileId: saved?.id ?? null,
        meta: { sessionId: args.sessionId, messageId: args.assistantMessageId, via: "hermes-generated" },
      });
      await db.attachment.create({
        data: {
          messageId: args.assistantMessageId,
          sessionId: args.sessionId,
          name,
          mime,
          size: j.size ?? Math.ceil((b64.length * 3) / 4),
          dataBase64:
            genLibraryId && saved?.id ? "" : b64.slice(0, 10 * 1024 * 1024),
          fileId: saved?.id ?? null,
        },
      }).catch(() => undefined);
    } catch (err) {
      console.warn("[hermes-agent] فشل مزامنة ملف متولد:", (err as Error)?.message ?? err);
    }
  }
  return synced;
}

// ═══════════════════════════════════════════════════════════════════
// (IMPL-20261017 · W2-A) مستوى التحكم في الوكلاء الفرعيين — نفس WS الدور.
// البوابة بتربط subagent.interrupt/steer/list بسلطة التوجيه (transport
// حي بيملك الجلسة — methods_subagents.py:56-58)، فالنداءات لازم تمشي
// على اتصال الدور الشغال نفسه (نفس نمط request عند سطر ~569). كل دور
// بيسجّل جسره هنا أول ما الجلسة تتحقق، وبيشيله عند الإقفال — والنداء
// من المتصفح بيوصل عبر /selena/api/rpc (ميثودز subagent.*) للجسر الحي.
// مفيش دور شغال؟ خطأ عربي صادق — عمره ما بيكسر الشات.
// ═══════════════════════════════════════════════════════════════════
interface LiveTurnRpc {
  /** نداء JSON-RPC واحد على WS الدور الحي (نفس دالة request الداخلية) */
  callRpc: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  hermesSid: string;
}
const liveTurnRpcs: Map<string, LiveTurnRpc> =
  ((globalThis as unknown as { __selenaLiveTurnRpcs?: Map<string, LiveTurnRpc> })
    .__selenaLiveTurnRpcs ??= new Map());

/** نداء ميثود بوابة على WS الدور الحي لجلسة شات سيلينا — الخطأ لو
 *  مفيش دور شغال (صادق: التحكم متاح أثناء التشغيل بس). */
async function callRpcOnLiveTurn(
  chatSessionId: string,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const live = liveTurnRpcs.get(chatSessionId);
  if (!live) {
    throw new Error("مفيش دور شغال على هيرمس للجلسة دي — التحكم في الوكلاء الفرعيين متاح أثناء تشغيل الدور بس");
  }
  try {
    return await live.callRpc(method, params);
  } catch (err) {
    // رفض البوابة (4000/4001/4002 أو نقل ميت) — نص عربي مختصر + الخام
    const raw = String((err as Error)?.message ?? "");
    throw new Error(`البوابة رفضت ${method}: ${raw.slice(0, 200) || "خطأ غير معروف"}`);
  }
}

/** subagent.interrupt {session_id, subagent_id} — إيقاف وكيل فرعي
 *  واحد (تعاوني — النتيجة الجزئية بتتسلم عادي). */
export async function subagentInterrupt(
  chatSessionId: string,
  subagentId: string,
): Promise<{ found?: boolean; subagent_id?: string }> {
  const sid = String(subagentId || "").trim();
  if (!sid) throw new Error("لازم معرّف الوكيل الفرعي");
  const live = liveTurnRpcs.get(chatSessionId);
  return (await callRpcOnLiveTurn(chatSessionId, "subagent.interrupt", {
    session_id: live?.hermesSid ?? "",
    subagent_id: sid,
  })) as { found?: boolean; subagent_id?: string };
}

/** subagent.steer {session_id, subagent_id, text} — توجيه بيلحق بأقرب
 *  نتيجة أداة (الفرع الجاري عمره ما بيتقطع — W1-K §11.4). */
export async function subagentSteer(
  chatSessionId: string,
  subagentId: string,
  text: string,
): Promise<{ status?: string; subagent_id?: string; text?: string }> {
  const sid = String(subagentId || "").trim();
  const msg = String(text || "").trim();
  if (!sid) throw new Error("لازم معرّف الوكيل الفرعي");
  if (!msg) throw new Error("لازم نص التوجيه");
  const live = liveTurnRpcs.get(chatSessionId);
  return (await callRpcOnLiveTurn(chatSessionId, "subagent.steer", {
    session_id: live?.hermesSid ?? "",
    subagent_id: sid,
    text: msg.slice(0, 4000),
  })) as { status?: string; subagent_id?: string; text?: string };
}

/** subagent.list {session_id} — الـroster الحي (توفيق إعادة الاتصال).
 *  مفيش دور شغال؟ roster فاضي — مش خطأ (FIX-H 2026-11-08): النداء ده
 *  قراءة best-effort (توفيق store.ts بعد الدور) وبيتنده حتى بعد ما
 *  الدور يخلص، فغياب الدور الحي معناه "مفيش وكلاء حيّين" مش فشل
 *  يستاهل 500 — كان بيرمي [rpc-500] على كل توفيق بعد الدور. */
export async function subagentListForSession(
  chatSessionId: string,
): Promise<{ subagents?: unknown[]; delegations?: unknown[] }> {
  const live = liveTurnRpcs.get(chatSessionId);
  if (!live) return { subagents: [], delegations: [] };
  return (await callRpcOnLiveTurn(chatSessionId, "subagent.list", {
    session_id: live.hermesSid,
  })) as { subagents?: unknown[]; delegations?: unknown[] };
}

// ═══════════════════════════════════════════════════════════════════
// PROD-CANCEL — إلغاء Hermes الحقيقي (تصحيح لادعاء سابق)
// ─────────────────────────────────────────────────────────────────────
// تصحيح مثبت من كود البوابة على مضيف الإنتاج نفسه
// (/usr/local/lib/hermes-agent/gateway/session_controls.py، خريطة
// handlers): عقد إلغاء الدور الرئيسي موجود فعلًا ولم يكن مكتشفًا
// لأن الفحص السابق اقتصر على جانب Selena: 'prompt.cancel' →
// cancel(admission_id) و'session.interrupt' →
// interrupt(execution_generation). تصحيح LIVE-FIX (2026-10-31):
// رد prompt.submit على سطح WS ليس AdmissionReceipt — هو
// {status, turn_isolation} بلا معرّفات — فمعرّفات الدور الحي
// تُحلّ وقت الإلغاء عبر session.events.since إن توفّر (LIVE-FIX-3)
// أو لا تُحلّ أصلًا على هذا السطح (LIVE-FIX-2)، لا من رد التقديم.
// الترتيب الجديد:
//  (0) session.interrupt بـ {session_id} وحده على WS الدور الحي
//      قبل إغلاقه — إيقاف داخلي مثبت بإيصال status=interrupted فقط
//      (prompt.cancel ليس ميثود WS، وsession.close ليس في allowlist)؛
//  (1) إيقاف الوكلاء الفرعيين الحيّين للجلسة عبر subagent.list ثم
//      subagent.interrupt لكل واحد (قناة مدعومة فعلًا، بأفضل جهد)؛
//  (2) إغلاق اتصال WS الخاص بالدور من جانب Selena وإبطال انتظاره
//      (علامة turnCancelled داخل الدور تمنع دخول استرداد T7، فلا
//      يعود نص مسترد متأخر ليحوّل النتيجة إلى done)؛
//  (3) تثبيت حالة الرسالة cancelled — وفقط إن كانت ما زالت
//      streaming/waiting — فلا يحوّل إلغاءٌ متأخرٌ done إلى cancelled.
//  إن فشل نداء الإلغاء الداخلي، يُسجَّل السبب في hermesCancelError
//  ويُبث مع النتيجة، ولا يُدَّعى إيقاف داخلي لم يحدث.
// يُستدعى من engine.cancelTurn (مسار زر الإيقاف نفسه)، لا من علامة
// محلية فقط. إن لم يكن هناك دور حي مطابق، يرجع live:false ويترك
// cancelTurn يعود للعلامة المحلية القديمة (للمحرك المحلي).
// ═══════════════════════════════════════════════════════════════════
interface LiveTurnControl {
  assistantMessageId: string;
  /** يضع علامة الإلغاء داخل الدور ويغلق WS الخاص به. */
  closeTurn: () => void;
  isCancelled: () => boolean;
  /** معرّفات الإلغاء (انظر cancelHermesTurn): رد prompt.submit على WS
   *  لا يحمل admission_id (هو {status, turn_isolation})، فهذه الحقول
   *  تبقى null عادةً على سطح WS؛ والإيقاف الفعلي يتم عبر
   *  session.interrupt بـ {session_id} وحده، لا عبر prompt.cancel. */
  admissionId?: string | null;
  executionGeneration?: number | null;
  hermesSid?: string | null;
}
const liveTurnControls: Map<string, LiveTurnControl> =
  ((globalThis as unknown as { __selenaLiveTurnControls?: Map<string, LiveTurnControl> })
    .__selenaLiveTurnControls ??= new Map());

// RC6 (2026-11-05 · radical-latency-fix) — منع تكرار الإرسال داخل
// العملية الواحدة: استدعاءان متزامنان لنفس رسالة المساعد (إعادة إرسال /
// استئناف متزامن) يشاركان نفس المحاولة بدل تقديم دورين. المفتاح هو
// assistantMessageId — وحيد لكل إرسال مستخدم (engine.ts يعيد استخدام
// نفس المعرّف في الاستئناف). لا يمسّ أي معامل WS (العقد يرفض أي حقل
// جديد — probe أثبت code 4000 على submission_id/client_request_id).
const INFLIGHT_HERMES_TURNS = new Map<string, Promise<TurnOutcome | null>>();

export interface HermesCancelResult {
  live: boolean;
  subagentsInterrupted: string[];
  subagentsFailed: Array<{ id: string; error: string }>;
  wsClosed: boolean;
  messagePinned: boolean;
  /** true فقط عندما أعادت البوابة status=interrupted لـ
   *  session.interrupt — أي إيقاف داخلي حقيقي، لا مجرد إغلاق WS. */
  hermesCancelled: boolean;
  hermesCancelError?: string | null;
  /** نص السجل الصادق (يُكتب في سجل الخادم ويُبث كحدث SSE). */
  note: string;
  // POST-LIVEFIX3 — سجل تشخيصي مستقل لكل خطوة إلغاء: إدخال لكل
  // محاولة على حدة، لا يمحو أي إدخال سابقه أبدًا (hermesCancelError
  // أعلاه تجميع للفشل فقط، للتوافق — مصدر الحقيقة هو diagnostics).
  diagnostics: HermesCancelStep[];
  /** معرّف Hermes القديم المهجور عند الإلغاء (null = لا جلسة حية). */
  abandonedHermesSid?: string | null;
  /** true = الدور التالي يجب أن ينشئ جلسة Hermes جديدة ولا يستأنف
   *  القديمة أبدًا (العزل بعد الإلغاء — انظر hermes-session-isolation). */
  freshSessionRequired: boolean;
}

const HERMES_CANCEL_NOTE =
  "إلغاء من جانب Selena: أُوقف الوكلاء الفرعيون الحيون وأُغلق اتصال الدور وأُبطل انتظاره؛ " +
  "ولم يثبت إيقاف Hermes داخليًا في هذه المحاولة (انظر hermesCancelError)، " +
  "وقد يكون Hermes أكمل عملًا داخليًا قبل الإغلاق.";

// ── INTERRUPT-MERGE + RACE-WINDOW-FIX (2026-10-31) ───────────────
//  (أ) عقد المقاطعة الصحيح على سطح WS: session.interrupt يأخذ
//      {session_id} وحده — أي مفتاح زائد (execution_generation)
//      ترفضه نماذج WS (extra="forbid") قبل وصول المعالج، وهذا ما
//      أفشل كل المحاولات السابقة. النجاح يُحسب فقط عند
//      reply.status === "interrupted" — لا بمجرد عودة أي رد.
//  (ب) نافذة السباق: حالة streaming تُضبط عند بدء الدور، قبل
//      اكتمال تأسيس دور Hermes (تسجيل جسر التحكم الحي
//      liveTurnRpcs + كتابة hermesSid المخزّن). إلغاء في أول ثوانٍ
//      كان يجد "لا دور حي" فينحدر إلى إلغاء محلي فقط دون أي نداء
//      يصل Hermes. لذلك مسار الإلغاء الآن ينتظر/يعيد المحاولة حتى
//      يظهر سجل التحكم الحي + الجسر، قبل إعلان "لا دور حي".
export function buildInterruptParams(sessionId: string): { session_id: string } {
  return { session_id: sessionId };
}

export function isInterruptedReply(reply: unknown): boolean {
  return (reply as Record<string, unknown> | null)?.status === "interrupted";
}

/** مهلة انتظار تأسيس الدور عند الإلغاء: 48 محاولة × 250ms = 12 ثانية.
 *  تغطي تذكرة WS + إنشاء/استئناف الجلسة + كتابة الربط في الأحوال
 *  البطيئة، دون انتظار مفتوح يعلّق زر الإيقاف إلى أجل غير مسمى. */
export const CANCEL_ESTABLISHMENT_POLL_MS = 250;
export const CANCEL_ESTABLISHMENT_MAX_ATTEMPTS = 48;
export const CANCEL_ESTABLISHMENT_WAIT_MS =
  CANCEL_ESTABLISHMENT_POLL_MS * CANCEL_ESTABLISHMENT_MAX_ATTEMPTS;
/** بعد هذه المدة من إنشاء الرسالة، نافذة التأسيس انتهت قطعًا فلا
 *  انتظار: دور قديم بلا سجل حي هو دور منتهٍ أو محلي، لا دورٌ
 *  ما زال يتأسس — فيُعاد "لا دور حي" فورًا بدل تأخير 12 ثانية. */
export const CANCEL_ESTABLISHMENT_MAX_MESSAGE_AGE_MS = 30000;

export async function waitForLiveTurnEstablishment(
  ready: () => boolean,
  options?: {
    intervalMs?: number;
    maxAttempts?: number;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<{ ready: boolean; attempts: number; waitedMs: number }> {
  const intervalMs = options?.intervalMs ?? CANCEL_ESTABLISHMENT_POLL_MS;
  const maxAttempts = options?.maxAttempts ?? CANCEL_ESTABLISHMENT_MAX_ATTEMPTS;
  const sleep = options?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let attempts = 0;
  for (;;) {
    if (ready()) return { ready: true, attempts, waitedMs: attempts * intervalMs };
    if (attempts >= maxAttempts) return { ready: false, attempts, waitedMs: attempts * intervalMs };
    attempts++;
    await sleep(intervalMs);
  }
}

export async function cancelHermesTurn(
  chatSessionId: string,
  assistantMessageId: string,
  // WORKER-C — reason carried from engine.cancelTurn (default
  // "user-pressed": the chat stop route; "system" from room teardown).
  reason: CancelReason = "user-pressed",
): Promise<HermesCancelResult> {
  const empty: HermesCancelResult = {
    live: false, subagentsInterrupted: [], subagentsFailed: [],
    wsClosed: false, messagePinned: false, hermesCancelled: false,
    hermesCancelError: "no live turn",
    note: "لا يوجد دور Hermes حي مطابق — الإلغاء يعود للمسار المحلي.",
    diagnostics: [], abandonedHermesSid: null, freshSessionRequired: false,
  };
  // RACE-WINDOW-FIX — لا نعلن "لا دور حي" فورًا: إن لم يكن سجل
  // التحكم الحي + الجسر ظاهرين بعد، قد يكون الدور ما زال في نافذة
  // التأسيس (تذكرة WS → إنشاء/استئناف جلسة → كتابة الربط). ننتظر
  // حتى 12 ثانية (48 × 250ms) لظهورهما معًا، إلا إن كانت الرسالة
  // أقدم من 30 ثانية (نافذة التأسيس انتهت قطعًا — فلا انتظار).
  // سلوك الفشل عند انتهاء المهلة: إن ظهر سجل تحكم مطابق نكمل
  // المسار العادي (خطواته تسجّل غياب المعرّف بصدق، ثم إغلاق WS
  // وتثبيت وهجر)؛ وإن لم يظهر أي سجل مطابق نعود "لا دور حي" —
  // فيعود engine.cancelTurn إلى العلامة المحلية، دون ادعاء إيقاف
  // داخلي لم يحدث أبدًا.
  const establishmentReady = (): boolean => {
    const c = liveTurnControls.get(chatSessionId);
    return c !== undefined && c.assistantMessageId === assistantMessageId && liveTurnRpcs.has(chatSessionId);
  };
  if (!establishmentReady()) {
    let messageAgeMs: number | null = null;
    try {
      const row = await db.message.findUnique({
        where: { id: assistantMessageId },
        select: { createdAt: true },
      }).catch(() => null);
      if (row) messageAgeMs = Date.now() - row.createdAt.getTime();
    } catch { /* استعلام العمر دفاعي — فشله لا يمنع الانتظار */ }
    if (messageAgeMs === null || messageAgeMs < CANCEL_ESTABLISHMENT_MAX_MESSAGE_AGE_MS) {
      const waited = await waitForLiveTurnEstablishment(establishmentReady);
      console.log(
        `[hermes-cancel-race] session=${chatSessionId} message=${assistantMessageId} ` +
        `establishmentWait ready=${waited.ready} attempts=${waited.attempts} waitedMs=${waited.waitedMs} ` +
        `messageAgeMs=${messageAgeMs ?? "unknown"}`,
      );
    } else {
      console.log(
        `[hermes-cancel-race] session=${chatSessionId} message=${assistantMessageId} ` +
        `establishmentWait skipped: messageAgeMs=${messageAgeMs} exceeds ${CANCEL_ESTABLISHMENT_MAX_MESSAGE_AGE_MS}`,
      );
    }
  }
  let control = liveTurnControls.get(chatSessionId);
  if (!control || control.assistantMessageId !== assistantMessageId) {
    empty.hermesCancelError = "no live turn after establishment wait";
    empty.note =
      "لا يوجد دور Hermes حي مطابق بعد انتظار تأسيس الدور — الإلغاء يعود للمسار المحلي دون ادعاء إيقاف داخلي.";
    return empty;
  }
  // POST-LIVEFIX3 — سجل تشخيصي: نفس مصفوفة result.diagnostics
  // (مرجع واحد) فيُرى كل إدخال فور تسجيله، ولا يُستبدل أبدًا.
  const diag = createCancelDiagnostics();
  const result: HermesCancelResult = {
    live: true, subagentsInterrupted: [], subagentsFailed: [],
    wsClosed: false, messagePinned: false, hermesCancelled: false,
    hermesCancelError: null, note: HERMES_CANCEL_NOTE,
    diagnostics: diag.steps, abandonedHermesSid: null, freshSessionRequired: false,
  };
  // (0) AUDIT-B contract correction: gateway/session_controls.py maps
  // 'prompt.cancel' → cancel(admission_id) on the CANONICAL surface
  // only — it is NOT callable over Selena's WS surface, and WS
  // prompt.submit returns no admission_id. The WS stop is
  // session.interrupt {session_id} alone (direct attempt below, then
  // a retry after session.events.since {session_id, last_seen}).
  // session.close is NOT in the normal-user WS allowlist and is never
  // attempted as a stop. Order is mandatory: the stop call must precede
  // WS close, because closing WS kills the call channel itself.
  // Failure of the stop call never blocks the remaining steps.
  // LIVE-FIX-2 (2026-10-31, corrected AUDIT-B): prompt.cancel is
  // CANONICAL-only (tui_gateway/contracts/canonical.py) — NOT a WS
  // method on Selena's surface. session.interrupt {session_id} alone
  // IS the WS stop (extra keys rejected, extra="forbid"). session.close
  // is NOT in the normal-user WS allowlist and is not attempted here.
  let sidForClose: string | null = null;
  // POST-LIVEFIX3 — كل محاولة تُسجَّل في إدخالها الخاص؛ الخطأ هنا
  // لا يمحو ولا يُستبدل بأي خطوة لاحقة (كان حقلًا واحدًا يُستبدل).
  // INTERRUPT-TEST (مراجعة عقد 2026-10-31): session.interrupt على
  // سطح WS يأخذ {session_id} وحده — execution_generation مفتاح
  // زائد ترفضه نماذج WS (extra="forbid") قبل وصول المعالج، وهذا
  // ما أفشل كل المحاولات السابقة. هذه المحاولة المباشرة تجري
  // أولًا، على WS الدور الحي نفسه، قبل أي خطوة أخرى، ونتيجتها
  // تُسجَّل في إدخال تشخيصي مستقل لا يمحوه شيء.
  {
    const directSid = control.hermesSid ?? liveTurnRpcs.get(chatSessionId)?.hermesSid ?? null;
    sidForClose = directSid;
    if (directSid) {
      try {
        const reply = (await callRpcOnLiveTurn(chatSessionId, "session.interrupt",
          buildInterruptParams(directSid),
        )) as Record<string, unknown> | null;
        const replyStatus = String(reply?.status ?? "");
        if (isInterruptedReply(reply)) {
          result.hermesCancelled = true;
          recordCancelStep(diag, "session.interrupt-direct", true, true, "params=session_id only reply_status=interrupted");
          result.note =
            "تم إيقاف الدور على Hermes داخليًا عبر session.interrupt بـ {session_id} وحده على WS الدور الحي (إيصال interrupted من البوابة)، ثم أُغلق اتصال الدور.";
        } else {
          recordCancelStep(diag, "session.interrupt-direct", true, false, `params=session_id only reply_status=${replyStatus || "?"} reply=${JSON.stringify(reply ?? null).slice(0, 200)}`);
        }
      } catch (directErr) {
        recordCancelStep(diag, "session.interrupt-direct", true, false, String((directErr as Error)?.message ?? directErr));
      }
    } else {
      recordCancelStep(diag, "session.interrupt-direct", false, false, "no live hermes sid for this turn");
    }
  }
  // AUDIT-B (2026-10-31): prompt.cancel is a CANONICAL-only method
  // (gateway/session_controls.py) — it is NOT a WS method on the surface
  // Selena holds, and prompt.submit on WS returns {status,
  // turn_isolation} with no admission_id. Calling it over the live-turn
  // WS therefore cannot succeed and only adds a spurious failed step.
  // The WS stop is session.interrupt {session_id} alone (attempted
  // directly above, retried via events.since below). Record the skip
  // honestly instead of attempting a wrong-surface call.
  recordCancelStep(diag, "prompt.cancel", false, false,
    "canonical-only method — not a WS method on Selena's surface, skipped (no WS call attempted)");
  if (result.hermesCancelled && result.note === HERMES_CANCEL_NOTE) {
    result.note =
      "تم إلغاء الدور الرئيسي على Hermes داخليًا عبر session.interrupt " +
      "(إيصال interrupted من البوابة)، ثم أُوقف الوكلاء الفرعيون وأُغلق اتصال الدور.";
  }
  // (1) الوكلاء الفرعيون — قبل إغلاق WS، لأن إيقافهم يحتاجه حيًا.
  // POST-LIVEFIX3: فشل قراءة الـroster كان يُبتلع بصمت كاملًا؛
  // الآن يُسجَّل كخطوة تشخيصية (الإلغاء يكمل رغم ذلك).
  try {
    const roster = await subagentListForSession(chatSessionId);
    const subs = Array.isArray(roster?.subagents) ? roster.subagents : [];
    for (const raw of subs) {
      const id = String((raw as Record<string, unknown>)?.subagent_id ?? (raw as Record<string, unknown>)?.id ?? "").trim();
      if (!id) continue;
      try {
        await subagentInterrupt(chatSessionId, id);
        result.subagentsInterrupted.push(id);
      } catch (err) {
        result.subagentsFailed.push({ id, error: String((err as Error)?.message ?? err).slice(0, 160) });
      }
    }
    recordCancelStep(diag, "subagents", true, result.subagentsFailed.length === 0,
      `roster=${subs.length} interrupted=${result.subagentsInterrupted.length} failed=${result.subagentsFailed.length}`);
  } catch (err) {
    recordCancelStep(diag, "subagents", true, false,
      `subagent.list failed: ${String((err as Error)?.message ?? err)}`);
  }
  // (2a) INTERRUPT-TEST — تصحيح عقد WS: التوقيع الصحيح هو
  // {session_id, last_seen} فقط (last_sequence مرفوض تعاقديًا)،
  // وأحداث WS المُعادة قواميس params بلا ضمان execution_generation
  // أو admission_id — فلا يُعلَّق أي إيقاف عليها. بعد نجاح الإعادة،
  // تُعاد محاولة session.interrupt بـ {session_id} وحده (إعادة
  // للمحاولة المباشرة إن فشلت لسبب عابر)، وتُسجَّل نتيجتها وحدها.
  // session.close لا يُستدعى بعدها (ليس في allowlist المستخدم العادي).
  if (!result.hermesCancelled && sidForClose) {
    try {
      const replay = (await callRpcOnLiveTurn(chatSessionId, "session.events.since", {
        session_id: sidForClose, last_seen: 0,
      })) as Record<string, unknown> | null;
      const events = Array.isArray(replay?.events) ? replay.events : [];
      let gen: number | null = null;
      let adm: string | null = null;
      for (const ev of events) {
        const e = ev as Record<string, unknown>;
        if (typeof e.execution_generation === "number") gen = e.execution_generation;
        if (typeof e.admission_id === "string" && e.admission_id) adm = e.admission_id;
      }
      recordCancelStep(diag, "session.events.since", true, true,
        `params=session_id+last_seen events=${events.length} execution_generation=${gen ?? "none"} admission_id=${adm ? "present" : "absent"}`);
      try {
        const handle = (await callRpcOnLiveTurn(chatSessionId, "session.interrupt", {
          session_id: sidForClose,
        })) as Record<string, unknown> | null;
        const replyStatus = String(handle?.status ?? "");
        if (replyStatus === "interrupted") {
          result.hermesCancelled = true;
          recordCancelStep(diag, "session.interrupt (via events.since)", true, true, "params=session_id only reply_status=interrupted");
          result.note =
            "تم إيقاف الدور على Hermes داخليًا عبر session.interrupt بـ {session_id} وحده على سطح WS " +
            "(بعد إعادة أحداث الجلسة)، ثم أُغلق اتصال الدور.";
        } else {
          recordCancelStep(diag, "session.interrupt (via events.since)", true, false, `params=session_id only reply_status=${replyStatus || "?"} reply=${JSON.stringify(handle ?? null).slice(0, 200)}`);
        }
      } catch (intErr) {
        recordCancelStep(diag, "session.interrupt (via events.since)", true, false, String((intErr as Error)?.message ?? intErr));
      }
    } catch (evErr) {
      recordCancelStep(diag, "session.events.since", true, false, String((evErr as Error)?.message ?? evErr));
    }
  } else if (!result.hermesCancelled) {
    recordCancelStep(diag, "session.events.since", false, false, "skipped: no live hermes sid");
  }
  // AUDIT-B (2026-10-31): session.close is NOT in the normal-user WS
  // allowlist (tui_gateway/selena_isolation.py _NORMAL_USER_METHODS) —
  // the earlier claim that it is a "WS-available stop" contradicts
  // hermes-session-isolation.ts itself ("session.close مرفوض على جسر
  // Selena"). It is therefore NOT attempted and NEVER counts as an
  // internal stop here. The Selena-side fallback after a failed/expired
  // interrupt is unchanged: close this turn's WS, pin the message
  // cancelled (final-state guard), clear the stored hermesSid in DB and
  // abandon the session so the next turn creates a fresh Hermes session.
  if (!result.hermesCancelled) {
    recordCancelStep(diag, "session.close", false, false,
      "not in normal-user WS allowlist — not attempted; fallback is WS close + abandon + fresh session");
  }
  // (2) إغلاق WS الخاص بالدور وإبطال انتظاره.
  try {
    control.closeTurn();
    result.wsClosed = true;
    recordCancelStep(diag, "ws.close", true, true, "turn WS closed, turnCancelled set");
  } catch (err) {
    result.wsClosed = false;
    recordCancelStep(diag, "ws.close", true, false, String((err as Error)?.message ?? err));
  }
  // (3) تثبيت cancelled — فقط إن كانت الرسالة ما زالت قابلة للإلغاء.
  try {
    const row = await db.message.findUnique({
      where: { id: assistantMessageId },
      select: { status: true, sessionId: true, createdAt: true },
    }).catch(() => null);
    if (row && row.sessionId === chatSessionId && isCancellableStatus(row.status)) {
      finishTurn(assistantMessageId);
      await db.message.update({
        where: { id: assistantMessageId },
        // WORKER-C — cancel reason + response time on the pin.
        data: { ...cancelPinFields(reason, row.createdAt), ...consumeStreamTelemetry(assistantMessageId, { includeTail: true }) },
      }).catch(() => undefined);
      const st = getStream(assistantMessageId);
      if (st) {
        pushEvent(st, {
          type: "hermes.cancelled",
          subagentsInterrupted: result.subagentsInterrupted.length,
          subagentsFailed: result.subagentsFailed.length,
          note: HERMES_CANCEL_NOTE,
        });
        cancelStream(st);
      }
      clearCancel(assistantMessageId);
      result.messagePinned = true;
      recordCancelStep(diag, "message.pin", true, true, "status=cancelled pinned");
    } else {
      recordCancelStep(diag, "message.pin", false, false, "message no longer cancellable or not in this session");
    }
  } catch (pinErr) {
    // التثبيت فشل — حارس PROMPT3-P1 في generateAndPersistViaHermes
    // ما زال يمنع تحوّل cancelled→done عند ترسيخ الدور.
    recordCancelStep(diag, "message.pin", true, false, String((pinErr as Error)?.message ?? pinErr));
  }
  // (4) POST-LIVEFIX3 — عزل جلسة بعد الإلغاء (يُنفَّذ دائمًا للدور
  // الحي، سواء أُثبت إيقاف داخلي أم لا — لأن عدم الإثبات هو الحالة
  // المتوقعة على هذا السطح): اهجر جلسة Hermes القديمة تمامًا.
  //  • سجل هجر في الذاكرة (طبقة ثانية لسباق مسح DB)؛
  //  • مسح ربط ChatSession.hermesSid في DB (الطبقة الأساسية):
  //    الدور التالي لا يجد storedSid فيُنشئ جلسة جديدة؛
  //  • حذف جسري التحكم الحي للجلسة (أي نداء لاحق على الجسر
  //    الميت يرجع خطأً صادقًا بدل توجيه دور جديد إلى جلسة ميتة).
  // الجلسة القديمة على Hermes تصبح يتيمة (لا قناة مدعومة لقتلها
  // من هنا)، لكن Selena لا تستأنفها ولا تقرأ منها أبدًا بعد ذلك.
  {
    const oldSid = sidForClose;
    // POST-LIVEFIX3-CORRECTION: اقرأ المعرّف المخزّن أيضًا — الحي
    // (sidForClose) والمخزّن (ChatSession.hermesSid) مختلفان لنفس
    // الجلسة، والاستئناف يطابق المخزّن. المسح نفسه بمفتاح الجلسة
    // لا بالمعرّف، فهو صحيح في الحالتين؛ التسجيل المزدوج يصلح
    // طبقة الذاكرة الثانية فقط.
    const storedSidAtCancel = await db.chatSession.findUnique({
      where: { id: chatSessionId },
      select: { hermesSid: true },
    }).then((r) => r?.hermesSid ?? null).catch(() => null);
    result.abandonedHermesSid = oldSid;
    result.freshSessionRequired = oldSid !== null || storedSidAtCancel !== null;
    const rec = abandonHermesSession(chatSessionId, oldSid, assistantMessageId, storedSidAtCancel);
    let dbCleared = false;
    if (oldSid || storedSidAtCancel) {
      try {
        await db.chatSession.update({
          where: { id: chatSessionId },
          data: { hermesSid: null },
        });
        dbCleared = true;
      } catch (dbErr) {
        console.error(
          `[hermes-session-isolation] session=${chatSessionId} FAILED to clear hermesSid in DB for abandoned sid=${oldSid}: ${String((dbErr as Error)?.message ?? dbErr)} — in-memory abandonment still protects this process, but a restart before a new session is created could resume the old sid; operator must verify ChatSession.hermesSid is null.`,
        );
      }
    }
    if (liveTurnControls.get(chatSessionId) === control) liveTurnControls.delete(chatSessionId);
    if (liveTurnRpcs.get(chatSessionId)?.hermesSid === oldSid) liveTurnRpcs.delete(chatSessionId);
    recordCancelStep(diag, "session.abandon", oldSid !== null || storedSidAtCancel !== null, rec !== null && dbCleared,
      oldSid || storedSidAtCancel
        ? `oldSid abandoned (memory=${rec !== null} runtime=${oldSid ?? "none"} stored=${storedSidAtCancel ?? "none"}) dbCleared=${dbCleared} — next turn must create a fresh Hermes session`
        : "no live hermes sid to abandon");
    if (result.hermesCancelled) {
      // إيقاف داخلي أُثبت — لا خطأ تجميعي؛ محاولات فاشلة سابقة
      // تظل محفوظة في diagnostics لمن يراجعها.
      result.hermesCancelError = null;
    } else {
      // تجميع كل الفشل (لا آخر خطأ فقط) — للتوافق مع القراء
      // القدامى؛ مصدر الحقيقة الكامل هو diagnostics.
      result.hermesCancelError = summarizeCancelDiagnostics(diag);
    }
  }
  for (const s of diag.steps) {
    console.log(
      `[hermes-cancel-step] session=${chatSessionId} message=${assistantMessageId} ` +
      `step=${s.step} attempted=${s.attempted} ok=${s.ok} detail=${s.detail}`,
    );
  }
  console.log(
    `[hermes-cancel] session=${chatSessionId} message=${assistantMessageId} ` +
    `hermesCancelled=${result.hermesCancelled} hermesCancelError=${result.hermesCancelError ?? "null"} ` +
    `subagents_ok=${result.subagentsInterrupted.length} subagents_failed=${result.subagentsFailed.length} ` +
    `wsClosed=${result.wsClosed} pinned=${result.messagePinned} ` +
    `abandonedSid=${result.abandonedHermesSid ?? "none"} freshSessionRequired=${result.freshSessionRequired} — ${result.note}`,
  );
  return result;
}

// ── W2-A: استخراج دفاعي لأحداث subagent.* من إطار السلك ───────────
// العقد (W1-K §2.1): goal/task_count/task_index دايمًا والباقي اختياري —
// بنقرأ كل المفاتيح المحتملة (input_tokens|tokens_in · duration_seconds
// |duration_ms) ونشيل نص التفكير عمدًا (سياسة إخفاء reasoning الطفل
// بيطبقها هيرمس برضه — عدم الشحن للمتصفح أصلًا أحسن).
const SUBAGENT_NUM_FIELDS = [
  "depth", "task_index", "task_count", "tool_count", "api_calls", "cost_usd",
] as const;
const SUBAGENT_STR_FIELDS = [
  "subagent_id", "parent_id", "delegation_id", "model", "status", "exit_reason",
  "tool_name", "tool_preview", "summary",
] as const;

function subagentSseFromFrame(
  event: string,
  payload: Record<string, unknown>,
): SubagentSseEvent | null {
  if (!payload || typeof payload !== "object") return null;
  // اسم الحدث جاي من case ثابتة فوق (spawn_requested/start/…) — القيمة
  // مقصوصة من "subagent.<اسم>" فالتحويل آمن
  const ev: SubagentSseEvent = {
    type: "hermes.subagent",
    event: event as SubagentSseEvent["event"],
  };
  for (const k of SUBAGENT_STR_FIELDS) {
    const v = payload[k];
    if (typeof v === "string" && v.trim()) {
      (ev as unknown as Record<string, unknown>)[k] = v.trim().slice(0, 400);
    }
  }
  for (const k of SUBAGENT_NUM_FIELDS) {
    const v = payload[k];
    const n = typeof v === "number" ? v : Number(v);
    if (Number.isFinite(n)) (ev as unknown as Record<string, unknown>)[k] = n;
  }
  const goal = payload.goal;
  if (typeof goal === "string" && goal.trim()) ev.goal = goal.trim().slice(0, 300);
  const inTok = payload.input_tokens ?? payload.tokens_in;
  const outTok = payload.output_tokens ?? payload.tokens_out;
  const nIn = typeof inTok === "number" ? inTok : Number(inTok);
  const nOut = typeof outTok === "number" ? outTok : Number(outTok);
  if (Number.isFinite(nIn)) ev.input_tokens = nIn;
  if (Number.isFinite(nOut)) ev.output_tokens = nOut;
  const durS = payload.duration_seconds ?? payload.duration_ms;
  const nDur = typeof durS === "number" ? durS : Number(durS);
  if (Number.isFinite(nDur) && nDur >= 0) {
    if (payload.duration_ms != null) ev.duration_ms = nDur;
    else ev.duration_seconds = nDur;
  }
  const err = payload.error ?? payload.failure_reason;
  if (typeof err === "string" && err.trim()) ev.error = err.trim().slice(0, 300);
  return ev;
}

/** علامة اكتمال الوحدات الخلفية (display_kind=async_delegation_complete)
 *  — بتوصل كرسالة مساعد عادية بـdisplay_metadata {display_text,
 *  delegation_id, task_count, completed_count, failed_count,
 *  duration_seconds}. استخراج دفاعي من أي حمولة رسالة/حالة. */
function delegationCompleteFromPayload(
  payload: Record<string, unknown>,
): SubagentSseEvent | null {
  if (!payload || typeof payload !== "object") return null;
  const meta = payload.display_metadata;
  const dk = payload.display_kind;
  const md = meta && typeof meta === "object" && !Array.isArray(meta)
    ? (meta as Record<string, unknown>)
    : null;
  const isMarker =
    dk === "async_delegation_complete" ||
    (md != null && String(md.delegation_id ?? "") !== "" &&
      (dk === "async_delegation_complete" || md.display_text != null && dk != null));
  if (!isMarker) return null;
  const ev: SubagentSseEvent = { type: "hermes.subagent", event: "delegation_complete" };
  const src = md ?? payload;
  if (typeof src.display_text === "string") ev.display_text = src.display_text.slice(0, 400);
  if (typeof src.delegation_id === "string") ev.delegation_id = src.delegation_id.slice(0, 120);
  for (const k of ["task_count", "completed_count", "failed_count", "duration_seconds"] as const) {
    const v = src[k];
    const n = typeof v === "number" ? v : Number(v);
    if (Number.isFinite(n)) (ev as unknown as Record<string, unknown>)[k] = n;
  }
  return ev;
}

/** جسر وكيل هيرمس الحقيقي لدور واحد. بيعمل اتصال WS مخصص للدور
 *  (التذاكر ذات استخدام واحد أصلًا) وبيجمع الأحداث لحد message.complete. */
async function runAgentTurnOnHermes(opts: AgentTurnOpts): Promise<TurnOutcome> {
  const out: TurnOutcome = {
    ok: false, text: "", thinking: "", toolEvents: [], usage: null, hermesModel: null,
    hermesReasoningEffort: null,
    hermesStoredSid: null, titleFromHermes: null, error: null, gapRecovery: null, resultVerification: null,
    // (IMPL-20261017 · W2-A) — حالة التفويض (null = مفيش وكلاء فرعيين)
    delegation: null,
    // PROMPT3-FINAL — وضع السياق + فشل المرفقات (يُبلَّغ لا يُكتم)
    hermesContextMode: null,
    attachFailures: [...(opts.attachFailures ?? [])],
    skillAuto: null,
  };
  // LAST200 — file-stage tracker alias (null when the turn carries no
  // files or the caller is not engine.ts; every use below is guarded).
  const fst = opts.fileStageTracker ?? null;
  // PROMPT3-FINAL — علامة إلغاء الدور من جانب Selena: يضعها
  // cancelHermesTurn عند ضغط إيقاف. تمنع دخول استرداد T7 (فلا يعود
  // نص مسترد ليحوّل النتيجة إلى done) وتمنع تقديمًا جديدًا بعد
  // الإلغاء. لا تدّعي إيقاف Hermes داخليًا.
  let turnCancelled = false;
  // PROD-CANCEL: سجل قبول الدور في النطاق الخارجي المشترك — submitTurn
  // (هنا) يكتبه، وturnControl (داخل منفذ الـ Promise أدناه) يقرأه عبر
  // getters، وcancelHermesTurn يقرأه من turnControl. بدونه لا يرى
  // الإلغاء admission_id أصلًا (خطأ نطاق أُصلح بعد فشل tsc أولي).
  const turnAdmission: {
    admissionId: string | null; executionGeneration: number | null; hermesSid: string | null;
  } = { admissionId: null, executionGeneration: null, hermesSid: null };
  // POST-B5P3 (§3) — استرداد فجوة القدرات: مرة واحدة بالظبط لكل دور
  // (ممنوع الحلقات) — ووضع الشغل بس (السريع بيفضل خفيف بلا استكشاف).
  let gapRecoveryAttempted = false;
  // SESSION-BUSY-20261117 — shared per-turn busy budget (see
  // session-busy.ts): the submit rejection and the message.complete
  // error are two surfaces of the same stale-`running` window, so they
  // share one counter and one ~60 s budget. Counts RETRIES (re-submits
  // after a busy rejection), not attempts: the turn may spend at most
  // SESSION_BUSY_MAX_ATTEMPTS - 1 = 3 retries on busy, however the
  // rejections arrive.
  let sessionBusyRetries = 0;
  // P0-GATE-2B — MCP routing retry: once per turn, work mode only
  // (see the message.complete final-text hook below).
  let mcpRoutingRetryAttempted = false;
  const WS = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
  if (!WS) throw new Error("البيئة مش داعمة WebSocket");
  let runtimeSid: string | null = null;
  // PARITY-B4 (§1): chat وfast الاتنين على مسار live السريع في هيرمس
  // (بنية مشتركة تحت ≠ تجربة مدموجة فوق) — work بس على الوكيل الكامل.
  let liveRequested = opts.mode !== "work";
  let liveFallbackDone = false;
  // P0-FILEHANG (2026-11-01) — execution-start watch for the live-fallback
  // re-submit: the WS prompt.submit ack is shallow ({status, turn_isolation},
  // no admission receipt — see the LIVE-FIX note in submitTurn), and an acked
  // fallback was observed 4x to never start executing (no second prompt
  // accepted on Hermes, no turn frames, 290s watchdog). The ack alone must
  // NOT be treated as execution. fallbackWatchResolve is armed by
  // waitForFallbackTurnStart after the fallback submit resolves and fired
  // by the first turn-activity event; if it never fires within
  // FALLBACK_START_MS, the fallback is re-submitted once on the same
  // session, and if that also never starts, the turn fails honestly
  // instead of hanging to the watchdog.
  // WORK-TAILFIX (2026-11-02) — the SAME helper now also guards work
  // mode's INITIAL agent submit (see ws.onopen step 4): work never takes
  // the live path, so its first submit had no watch at all and a ghosted
  // work submit stalled toward the 900s WS guard (engine watchdog is
  // Infinity for work). The helper name is kept deliberately so this
  // change stays a call-site addition, not a rename churn.
  let fallbackWatchResolve: (() => void) | null = null;
  const FALLBACK_START_MS = 120_000;
  // T7 — وقت بدء الدور فعليًا (epoch ثواني) بعد إقرار prompt.submit:
  // الشرط الأساسي لدخول الاسترداد (الدور شغّال على هيرمس خلف السحاب).
  let turnStartEpoch: number | null = null;
  let submitAttemptEpoch: number | null = null; // RC6 — لحظة إرسال submit (لترشيح الاسترداد عند انتهاء مهلة الإرسال)
  // RC6 — مرجع تحقق القبول: يُملأ من النطاق الداخلي (حيث finish /
  // pollRecoveredAnswer) قبل أي استدعاء لـ submitTurn — فـ submitTurn
  // في النطاق الخارجي لا يرى الدوال الداخلية مباشرة.
  let verifyAdmissionRef: ((submitStartedAt: number, err: Error) => Promise<void>) | null = null;
  let recoveryStarted = false; // T7 — الاسترداد بيدخل مرة واحدة بالظبط

  // T4 — توجيه المرفقات (قرار STEP 0): الصور/PDF native RPCs قبل
  // التقديم؛ النصوص (والوصف النصي للصور/PDF من المكتبة) بتتحشر في نص
  // البرومبت — عزل كامل بلا ملف على قرص مشترك بأسماء متوقعة.
  const imageAttachs: { name: string; mime: string; dataBase64: string }[] = [];
  const pdfAttachs: { name: string; mime: string; dataBase64: string }[] = [];
  const inlineBlocks: string[] = [];
  let inlineTotal = 0;
  // B5-PATCH (١-ب): إزالة التكرار — الكومبوزر ممكن يبعت نفس الملف
  // كمرفق وكملف مكتبة مختار (نفس الاسم ونفس الحجم) → التحليل كان بييجي
  // مرتين. المفتاح: الاسم + طول البيانات.
  const seenAttachKeys = new Set<string>();
  const attachList = (opts.attachments ?? []).filter((a) => {
    const key = `${String(a.name || "")}|${String(a.dataBase64 || "").length}`;
    if (seenAttachKeys.has(key)) return false;
    seenAttachKeys.add(key);
    return true;
  });
  // LAST200 — bridge-side context stage: attachment validation +
  // native attach assembly happen here, before prompt.submit.
  if (fst && attachList.length) markFileStageReached(fst, "file-context");
  for (const a of attachList) {
    try {
      const mime = String(a.mime || "application/octet-stream");
      const b64 = String(a.dataBase64 || "").replace(/\s+/g, "");
      if (!b64) {
        // PROMPT3-FINAL: مرفق بلا بيانات — كان يُتخطى بصمت؛ الآن يُبلَّغ.
        // LAST200 — attach-failure reasons now carry stage codes (the
        // user text is unchanged; only the code is prepended), and the
        // tracker records the context-stage marker (size 0, no name).
        out.attachFailures!.push({ name: String(a.name || "مرفق بلا اسم"), reason: codeTurnError("file-context", "file_missing", "وصل بلا بيانات فلم يُمرَّر") });
        if (fst) recordFileStage(fst, "file-context", "failed", mime, 0, "file_missing");
        continue;
      }
      const buf = Buffer.from(b64, "base64");
      // PROMPT3-FINAL: تجاوز حد الحجم للصورة/PDF — كان ينتهي كسطر وصف
      // فقط بلا تنبيه للمستخدم؛ الآن يُسجَّل فشلًا يُبلَّغ (والوصف يبقى
      // في نص Hermes كعلم بوجود الملف).
      if (mime.startsWith("image/") && looksLikeImage(buf) && buf.length > ATTACH_IMAGE_MAX_BYTES) {
        out.attachFailures!.push({ name: String(a.name || "صورة"), reason: codeTurnError("file-context", "file_too_large", `تجاوز حد الصورة المعلن (${ATTACH_IMAGE_MAX_BYTES / 1024 / 1024}MB) فلم يُمرَّر كصورة أصلية`) });
        if (fst) recordFileStage(fst, "file-context", "failed", mime, buf.length, "file_too_large");
      }
      if (mime === "application/pdf" && looksLikePdf(buf) && buf.length > ATTACH_PDF_MAX_BYTES) {
        out.attachFailures!.push({ name: String(a.name || "PDF"), reason: codeTurnError("file-context", "file_too_large", `تجاوز حد PDF المعلن (${ATTACH_PDF_MAX_BYTES / 1024 / 1024}MB) فلم يُمرَّر كملف أصلي`) });
        if (fst) recordFileStage(fst, "file-context", "failed", mime, buf.length, "file_too_large");
      }
      // B5-PATCH (١) — الفيديو قناتين معًا (vision + STT) قبل التقديم:
      // لقطات بصرية بطوابع زمنية + تفريغ الصوت → سياق واحد inline.
      // كان بيتزار ك«ملف ثنائي» — دلوقتي الوكيل بيشوف ويسمع الفيديو.
      if (mime.startsWith("video/") || /\.(mp4|mov|avi|mkv|webm|3gp|m4v)$/i.test(a.name || "")) {
        const { analyzeVideo, formatVideoAnalysisBlock } = await import("./video-analysis");
        const va = await analyzeVideo(b64, mime, a.name || "video");
        const block = formatVideoAnalysisBlock(a.name || "video", va).slice(0, ATTACH_INLINE_PER_FILE);
        inlineTotal += block.length;
        inlineBlocks.push(`\n\n🎬 ملف فيديو مرفق (اختيار المستخدم): ${a.name}\n${block}`);
        continue;
      }
      if (mime.startsWith("image/") && looksLikeImage(buf) && buf.length <= ATTACH_IMAGE_MAX_BYTES) {
        imageAttachs.push({ name: a.name, mime, dataBase64: b64 });
        // LAST200 — context assembly ok for this file (native attach
        // itself is recorded at the RPC site below).
        if (fst) recordFileStage(fst, "file-context", "ok", mime, buf.length);
        continue;
      }
      if (mime === "application/pdf" && looksLikePdf(buf) && buf.length <= ATTACH_PDF_MAX_BYTES) {
        pdfAttachs.push({ name: a.name, mime, dataBase64: b64 });
        if (fst) recordFileStage(fst, "file-context", "ok", mime, buf.length);
        continue;
      }
      const content = buf.toString("utf8");
      if (decodesAsText(buf)) {
        const room = Math.min(ATTACH_INLINE_PER_FILE, ATTACH_INLINE_TOTAL - inlineTotal);
        if (room > 0) {
          const body = content.slice(0, room);
          inlineTotal += body.length;
          inlineBlocks.push(
            `\n\n📎 ملف مرفق (اختيار المستخدم): ${a.name}\n\`\`\`\n${body}${body.length < content.length ? "\n…[اقتطاع]" : ""}\n\`\`\``
          );
        } else {
          inlineBlocks.push(`\n\n📎 ملف مرفق (اختيار المستخدم): ${a.name} — تجاوز حد سياق المرفقات.`);
        }
      } else {
        inlineBlocks.push(`\n\n📎 ملف مرفق ثنائي: ${a.name} (${mime}, ${buf.length} bytes)`);
      }
    } catch (err) {
      // مرفق واحد تالف ميسش بيكسر الدور — لكنه يُبلَّغ بدل الصمت.
      // LAST200 — coded + tracker marker (size from base64 length;
      // buf is out of scope in the catch, so no byte count is guessed).
      out.attachFailures!.push({ name: String(a.name || "مرفق"), reason: codeTurnError("file-context", "context_failed", `تعذرت قراءته: ${String((err as Error)?.message ?? err).slice(0, 120)}`) });
      if (fst) recordFileStage(fst, "file-context", "failed", String(a.mime || ""), Math.ceil(String(a.dataBase64 || "").length * 3 / 4), "context_failed");
    }
  }
  // PARITY-B4 (§1): الوضع السريع بياخد توجيه إيجاز فوق النص — نفس مسار
  // live لكن بسلوك التجربة: رد فوري مختصر (سطر-اتنين) بلا توسّع.
    // P7 (20261004): fastDirective removed for good — the P5 owner mandate
  // (QUICK means FAST TO START, never SHORT TO ANSWER). P5 removed it from
  // the deployed build; a later source-only edit re-added a softened variant
  // that would have come back with the next rebuild. Length follows the
  // request; the persona governs it.
  // P0-GATE-2B — MCP routing contract rides the SUBMITTED text, never
  // session_context: the routing contract is a PER-TURN instruction
  // (it fires only for work turns whose user text itself names an MCP
  // server), while session_context is a PER-SESSION live record that
  // would carry the contract into later turns where it does not apply.
  // (Historical note: the pre-switch system_prompt channel was
  // gateway-rejected, extra=forbid — 0 probed successes in the whole
  // P0-gate server log — which is why the contract never rode it.)
  // The contract fires only for work turns whose user text itself
  // names an MCP server (chip phrasing); every other turn keeps
  // byte-identical composedText.
  const mcpRoutingServers =
    opts.mode === "work" ? detectNamedMcpServers(opts.userText) : [];
  const mcpRoutingContract = buildMcpRoutingContract(mcpRoutingServers);
  const mcpRoutingPrefix = mcpRoutingContract ? `${mcpRoutingContract}\n\n` : "";
  const composedText = inlineBlocks.length
    ? `${mcpRoutingPrefix}${opts.userText}${inlineBlocks.join("")}`
    : `${mcpRoutingPrefix}${opts.userText}`;
  const submitTextCap = inlineBlocks.length ? 20000 + ATTACH_INLINE_TOTAL : 20000;
  // SKILL-AUTO — اختيار + توسيع قبل أي WS (بلا دور قائم يُمسّ).
  // نص الدور المبدئي: موسّع (مهارة) أو بديل عادي أو مركّب عادي.
  // سؤال التأكيد يرجع فورًا بلا تقديم لهيرمس أصلًا.
  let skillExpandedText: string | null = null;
  let skillPlainText: string | null = null;
  {
    const skillAuto = await resolveSkillAuto({
      userText: opts.userText,
      sessionId: opts.sessionId,
      cookie: opts.cookie,
    }).catch(() => null);
    if (skillAuto?.assistantText) {
      out.skillAuto = skillAuto.info;
      out.ok = true;
      out.text = skillAuto.assistantText;
      const st0 = getStream(opts.assistantMessageId);
      if (st0) {
        replaceText(st0, skillAuto.assistantText);
        pushEvent(st0, { type: "hermes.skill_auto", status: skillAuto.info.status, dir: skillAuto.info.dir ?? null, name: skillAuto.info.name ?? null });
      }
      return out;
    }
    if (skillAuto?.expandedText) {
      skillExpandedText = skillAuto.expandedText;
      out.skillAuto = skillAuto.info;
    } else if (skillAuto) {
      out.skillAuto = skillAuto.info;
      if (skillAuto.plainText) skillPlainText = skillAuto.plainText;
    }
    if (skillAuto?.expandedText) {
      const st0 = getStream(opts.assistantMessageId);
      if (st0) pushEvent(st0, { type: "hermes.skill_auto", status: skillAuto.info.status, dir: skillAuto.info.dir ?? null, name: skillAuto.info.name ?? null });
    }
  }
  // B-FIX-1 (2026-11-18): attach-failure note is appended to this text
  // before submit (see the attach loops below) — so it must be mutable.
  let initialSubmitText =
    skillExpandedText ??
    (skillPlainText ? `${mcpRoutingPrefix}${skillPlainText}${inlineBlocks.join("")}` : composedText);
  // بلوك المهارة لا يُقصّ أبدًا في المنتصف (تعليمات مبتورة = مهارة
  // مكسورة)؛ الدور العادي يحتفظ بسقفه كما هو.
  // B-FIX-1: the cap grows with the attach-failure note below, so the
  // note is never sliced off a skill-expanded submit.
  let initialSubmitCap = skillExpandedText
    ? Math.max(submitTextCap, skillExpandedText.length)
    : submitTextCap;

  // T4 — تتبع أدوات الكتابة (write_file/patch) + cwd الجلسة (لمزامنة
  // الملفات المتولدة بعد الدور — المسار النسبي بيتحل على cwd الجلسة).
  const generatedPaths: string[] = [];
  let sessionCwd: string | null = null;
  // (IMPL-20261017 · W2-A) جسر التحكم الحي للدور ده — بيتملأ أول ما
  // الجلسة تتحقق على WS الدور (شوف ws.onopen) وبيتشال عند finish.
  let bridgeRpcRef: LiveTurnRpc | null = null;

  /** تقديم الدور — live أو كامل. إعادة المحاولة الصادقة بتحصل من
   *  message.complete لو المسار السريع اترفض (سياسة B1 هيرمس).
   *  POST-B5P3: textOverride — نص استكمال استرداد فجوة القدرة (نفس
   *  الجلسة/نفس هوية الدور/نفس override الموديل) — مش تقديم مستخدم. */
  const submitTurn = async (live: boolean, textOverride?: string): Promise<void> => {
    // PROMPT3-FINAL — لا تقديم جديد بعد إلغاء (بما فيه إعادة تقديم
    // الاسترداد/المسار الكامل): يُرمى كإلغاء فيُحوَّل عند الترسيخ.
    if (turnCancelled) throw new Error("cancelled");
    const submitParams: Record<string, unknown> = {
      session_id: runtimeSid,
      text: (textOverride ?? initialSubmitText).slice(0, textOverride ? 6000 : initialSubmitCap),
    };
    if (live) submitParams.mode = "live";
    // FREE-CHAT-OPEN (أمر المالك 2026-10-07): الشات النصي مش «وضع حي» —
    // بنعلّم البوابة إن السطح شات نصي فمتطبّقش تجربة الـ٦ دقايق بتاعة
    // الوضع الحي على المستخدم الجاني (الحد الزمني بيطبقه الويب نفسه).
    submitParams.selena_chat_surface = true;
    // B7P1 (20261002 · thinking control): جهد التفكير بيركب على كل تقديم —
    // كان بيتحقق في session.create بس، فتغيير المؤشر في نص الجلسة ما
    // كانش يوصل للجلسات القديمة أبدًا. الجهد لكل جولة = نفس انضباط توجيه
    // الموديل لكل جولة (PARITY-B4-FIX). "none" يتعطل فعليًا عند المزود
    // (reasoning_config {"enabled": false} على الطلب نفسه).
    if (effort) submitParams.reasoning_effort = effort;
    // PARITY-B4-FIX (20261002 · شكوى المالك «لما بغير موديل الشات السريع
    // مش بيتغير» + «شات work بيجيب 401 User not found»): الموديل الفعلي
    // بيركب على كل تقديم كـoverride لكل دور — البوابة (prompt_turn)
    // بتطبقه على الجلسة المفتوحة نفسها (نفس مكنة الاستعادة أحادية الدور
    // بتاعة المسار السريع) فالجلسة بتتبع التحديد الحالي بدل موديل
    // الإنشاء للأبد، والاختيار الصريح في السريع بيتطبق فعلًا.
    if (opts.model && (opts.mode === "work" || opts.modelExplicit)) {
      submitParams.model = opts.model;
      let provider = opts.modelProvider || null;
      if (!provider) {
        try {
          provider = resolveProviderForModel(
            opts.model,
            await getHermesCatalog(opts.cookie)
          );
        } catch {
          provider = null;
        }
      }
      if (provider) submitParams.provider = provider;
    }
    // LAST200 — model invocation attempted: the turn reached the
    // model stage (submit ack itself is shallow — see the LIVE-FIX
    // note below — but the stage boundary is the submit attempt).
    if (fst) markFileStageReached(fst, "file-model");
    // RC6 — سجّل لحظة الإرسال قبل النداء (تبقى مضبوطة حتى لو انتهت
    // المهلة — لازمة لترشيح صفوف الاسترداد على هذا الدور بالذات).
    const submitStartedAt = Date.now();
    submitAttemptEpoch = submitStartedAt / 1000;
    try {
      // SESSION-BUSY-20261117 — the gateway can answer prompt.submit with
      // 4009 "session busy" while it still holds `running` from the previous
      // turn (incident 2026-11-16 21:19:14, 915 ms). The turn never started,
      // so a bounded re-submit cannot double-send — but the duplicate guard
      // MUST NOT be retried (it means the first copy is running and will
      // deliver). withSessionBusyRetry retries only the busy variant
      // (isSessionBusyError excludes the duplicate explicitly) and shares
      // the per-turn budget through sessionBusyRetries, so the
      // message.complete surface below can never push the turn past ~60 s
      // of busy retries in total. Timeouts keep their existing path: they
      // are not busy, so the helper rethrows them at once and the RC6
      // verifyAdmission branch below still runs.
      const submitted = (
        await withSessionBusyRetry(
          () => request("prompt.submit", submitParams, SUBMIT_TIMEOUT_MS) as Promise<Record<string, unknown>>,
          {
            maxAttempts: SESSION_BUSY_MAX_ATTEMPTS - sessionBusyRetries,
            isCancelled: () => turnCancelled,
            onRetry: () => {
              sessionBusyRetries += 1;
              if (st) pushEvent(st, { type: "hermes.status", payload: { text: "البوابة لسه بتخلص الرد اللي قبله — بحاول تاني…" } });
            },
          },
        )
      ).value;
      turnStartEpoch = Date.now() / 1000; // T7 — الدور شغّال فعلًا على هيرمس من دلوقتي
      // LIVE-FIX (2026-10-31, proven by live test): the WS prompt.submit
      // ack is NOT the AdmissionReceipt — it is {status, turn_isolation}
      // with no admission_id/execution_generation. The RPC-shaped receipt
      // exists only on the RPC surface, so the WS code below keeps this
      // best-effort capture as a fallback and cancelHermesTurn resolves
      // the live turn identifiers via session.info before closing WS.
      if (typeof submitted?.admission_id === "string" && submitted.admission_id) {
        turnAdmission.admissionId = submitted.admission_id;
      }
      if (typeof submitted?.execution_generation === "number") {
        turnAdmission.executionGeneration = submitted.execution_generation;
      }
      if (runtimeSid) turnAdmission.hermesSid = runtimeSid;
      if (st) pushEvent(st, { type: "hermes.accepted", status: submitted?.status ?? null });
    } catch (submitErr) {
      const em = String((submitErr as Error).message || "");
      // عقد الواجهة بيرفض mode الإضافي (extra=forbid) على نسخ هيرمس الأقدم —
      // صادقين: حدث للواجهة + إعادة تقديم على مسار الوكيل الكامل.
      if (live && em.includes("Extra inputs are not permitted")) {
        if (st) pushEvent(st, { type: "hermes.live_unavailable", note: "المسار السريع مش متاح على نسخة هيرمس دي — الدور هيمشي على الوكيل الكامل" });
        liveFallbackDone = true;
        await submitTurn(false);
        return;
      }
      // RC6 — انتهت مهلة الإرسال (30 ث): الإرسال الأول ممكن يكون
      // قُبل فعلًا على هيرمس والرد تأخر — تحقق من القبول بدل الفشل
      // الفوري، وبلا إعادة إرسال (قد يخلق دورًا مكررًا).
      if (em.includes("اتأخرت في الرد على prompt.submit") && verifyAdmissionRef) {
        await verifyAdmissionRef(submitStartedAt, submitErr as Error);
        return;
      }
      throw submitErr;
    }
  };

  // ─── POST-B5P3 (§3) — استرداد فجوة القدرات على مسار هيرمس ────────
  // المبدأ: «فشل المسار المباشر ≠ استحالة الهدف». لما إشارة فجوة قدرة
  // تظهر (خطأ دور مصنّف فجوة/تبعية/أداة/MCP — أو رد نهائي بيعلن غياب
  // قدرة عند الوكيل): بنبني خطة بدائل حقيقية بنفس محرك B5P3
  // (سجل القدرات + التأليف + بحث إنترنت حقيقي + الاقتناء + البناء
  // البرمجي) وبنقدم استكمال لنفس جلسة هيرمس — الوكيل بيكمل فعليًا
  // بمسار بديل والنتيجة بتتسلم للمستخدم. الحدود الصح محفوظة: التفويض
  // والإلغاء مفيش لهم مسار بديل، ومرة واحدة بس، ووضع الشغل بس.
  const attemptGapRecovery = async (
    signal: "turn-error" | "final-text",
    signalText: string,
  ): Promise<boolean> => {
    if (gapRecoveryAttempted) return false;
    try {
      const { shouldAttemptHermesGapRecovery, deriveMissingCapability, buildHermesRecoveryContinuation, hermesGapRecoveryEvidence } =
        await import("./hermes-gap-recovery");
      const decision = shouldAttemptHermesGapRecovery({
        mode: opts.mode,
        signal,
        errorText: signal === "turn-error" ? signalText : undefined,
        finalText: signal === "final-text" ? signalText : undefined,
        alreadyAttempted: gapRecoveryAttempted,
      });
      if (!decision.attempt) return false;
      gapRecoveryAttempted = true;

      // الخطة الحقيقية — محرك B5P3 نفسه (بحث سجل حقيقي + بحث إنترنت
      // حقيقي) على نفس كود الإنتاج. القدرة الناقصة بتستخرج قبل رقاقة
      // gap_recover نفسها عشان الاستعلامات تتشتق من القدرة الحقيقية
      // للمهمة مش من اسم الرقاقة.
      const { planGapRecovery, recordRecoveryPlan } = await import("./gap-recovery");
      const missing = deriveMissingCapability({
        errorText: signal === "turn-error" ? signalText : undefined,
        finalText: signal === "final-text" ? signalText : undefined,
        toolEvents: out.toolEvents.filter((e) => e.tool !== "gap_recover" && e.tool !== "result_verify"),
      });
      const plan = await planGapRecovery({
        goal: opts.userText.slice(0, 300) || "(هدف الدور)",
        missing,
        failureRaw: signalText,
        // P2 (c): الشات بحث سجل بس — بلا بحث إنترنت وبلا تأليف/اكتساب؛
        // الشغل زي ما هو (خارجي مسموح).
        allowExternal: opts.mode === "work",
      });
      recordRecoveryPlan(plan);
      out.gapRecovery = hermesGapRecoveryEvidence(plan, signal);

      // رقاقة البث الحي + الترسيم (نفس عقد المحرك المحلي بالظبط —
      // gap_recover شفاف في الواجهة وفي سجل الرسالة)
      const gapRunning: HermesToolEventRecord = {
        tool: "gap_recover", status: "running", labelAr: "استرداد فجوة القدرة",
        detail: decision.reasonAr,
      };
      out.toolEvents = mergeHermesToolEvent(out.toolEvents, gapRunning);
      if (st) pushEvent(st, { type: "tool", ...gapRunning });

      const gapDone: HermesToolEventRecord = {
        tool: "gap_recover", status: "done", labelAr: "استرداد فجوة القدرة",
        detail: `${plan.routes.length} مسار بديل${plan.searchedExternal ? ` · ${plan.externalResults.length} نتيجة بحث حقيقية` : ""}`,
      };
      out.toolEvents = mergeHermesToolEvent(out.toolEvents, gapDone);
      if (st) pushEvent(st, { type: "tool", ...gapDone });

      // نص نظيف: الجزئي الفاشل/المعتذر بيتشال من العرض (بث مطلق)
      // والاستكمال بيتدفق من جديد — والمُرسّخ = النص النهائي بالظبط.
      out.text = "";
      if (st) replaceText(st, "");

      // استكمال على نفس جلسة هيرمس (الوكيل الكامل — الاسترداد شغل)
      // بنفس override الموديل/المزوّد — بلا هوية جديدة.
      const continuation = buildHermesRecoveryContinuation({ plan, signal, signalText });
      await submitTurn(false, continuation);
      if (st) pushEvent(st, { type: "hermes.gap_continuation", routes: plan.routes.length, external: plan.externalResults.length });
      return true;
    } catch {
      // فشل بناء الخطة نفسه — الفشل الأصلي بيتسلم بصدق (بلا نجاح مزيف)
      gapRecoveryAttempted = true;
      const gapFailed: HermesToolEventRecord = {
        tool: "gap_recover", status: "failed", labelAr: "استرداد فجوة القدرة",
        detail: "بناء الخطة فشل — الدور بيتسلم بالنتيجة الأصلية",
      };
      out.toolEvents = mergeHermesToolEvent(out.toolEvents, gapFailed);
      if (st) pushEvent(st, { type: "tool", ...gapFailed });
      return false;
    }
  };

  // 1) خريطة الجلسة: Prisma ChatSession ↔ Hermes stored session
  // POST-LIVEFIX3 — عزل بعد الإلغاء: إن كانت الجلسة المخزنة هي
  // نفسها الجلسة المهجورة بعد إلغاء سابق (مسح DB سبقه الدور أو
  // فشل)، فلا تُستأنف أبدًا — storedSid الفعّال يصبح null فيُنشأ
  // دور جديد بجلسة Hermes جديدة. الأحداث المتأخرة من WS القديم
  // أصلًا تُسقطها علامة turnCancelled وإغلاق WS (انظر
  // message.complete أعلاه)؛ التلوث المثبت كان عبر الاستئناف،
  // وهذا هو ما يُغلق هنا.
  const chatSession = await db.chatSession.findUnique({ where: { id: opts.sessionId } });
  const rawStoredSid = chatSession?.hermesSid ?? null;
  const abandonedBeforeTurn = getAbandonedHermesSession(opts.sessionId);
  const abandonedMatch = shouldCreateFreshSession(rawStoredSid, abandonedBeforeTurn);
  if (abandonedMatch) {
    console.log(
      `[hermes-session-isolation] session=${opts.sessionId} storedSid=${rawStoredSid} is abandoned after a previous cancel — ignoring it and creating a fresh Hermes session (no resume, no history from the cancelled turn)`,
    );
  }
  const storedSid = abandonedMatch ? null : rawStoredSid;

  // 2) تذكرة + اتصال
  // TRACK-C-20261118 (F1): while the ticket retries, tell the user the
  // reply is late in plain Arabic (hermes.status renders as a status
  // line; the stream object already exists in the buffer by now).
  const ticket = await getWsTicket(opts.cookie, {
    onAbortRetry: () => {
      try {
        const s = getStream(opts.assistantMessageId);
        if (s) pushEvent(s, { type: "hermes.status", payload: { text: HOLDING_MESSAGE_TEXT } });
      } catch { /* holding message never fails the turn */ }
    },
  });
  const base = DASH_BASE().replace(/^http/, "ws");
  const ws: WebSocket = new WS(`${base}/api/ws?ticket=${encodeURIComponent(ticket)}`);
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const st = getStream(opts.assistantMessageId);

  // ACK-RESILIENCE (2026-11-05): admission RPCs (session.resume/create,
  // prompt.submit) tolerate transient dashboard stalls up to 120s instead of
  // dying at a fixed 30s; every other RPC keeps the 30s timeout. No retry on
  // submit (a first submit may already have been admitted), no billing/quota
  // change, and the HTTP ACK stays decoupled (~50ms) because runTurn never
  // awaits the turn.
  const ADMISSION_TIMEOUT_MS = 120000;
  // RC6 — قبول مقسّم: مهلة الإرسال نفسها 30 ث (كانت 120 ث تخفي
  // السبب بصمت). عند انتهائها لا يفشل الدور ولا يُعاد الإرسال —
  // ينتقل إلى تحقق القبول (verifyAdmission) حتى الحد الخارجي 120 ث.
  const SUBMIT_TIMEOUT_MS = 30000;
  const ADMISSION_VERIFY_STATUS_MS = 10000; // RC6 — حدث تقدّم ظاهر كل 10 ثوانٍ أثناء التحقق
  const request = (method: string, params: Record<string, unknown>, timeoutMs = 30000): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      try {
        ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
      } catch (err) {
        pending.delete(id);
        reject(err as Error);
      }
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`البوابة اتأخرت في الرد على ${method}`));
        }
      }, timeoutMs);
    });

  const effort = toHermesEffort(opts.thinking);

  return new Promise<TurnOutcome>((resolve) => {
    let settled = false;
    // PROMPT3-FINAL — سجل التحكم الحي للدور (يُستخدم في
    // cancelHermesTurn): يُسجَّل فور إنشاء WS، قبل التحقق من الجلسة،
    // حتى يعمل الإيقاف حتى لو ضُغط أثناء التذكرة/الإنشاء.
    const turnControl: LiveTurnControl = {
      assistantMessageId: opts.assistantMessageId,
      closeTurn: () => {
        turnCancelled = true;
        try { ws.close(); } catch { /* noop */ }
      },
      isCancelled: () => turnCancelled,
      // getters حية على سجل القبول المشترك (يُملأ عند prompt.submit).
      get admissionId() { return turnAdmission.admissionId; },
      get executionGeneration() { return turnAdmission.executionGeneration; },
      get hermesSid() { return turnAdmission.hermesSid; },
    };
    liveTurnControls.set(opts.sessionId, turnControl);
    const finish = (result: TurnOutcome) => {
      if (settled) return;
      settled = true;
      // LAST100 — submit-vs-stream split, recorded on the outcome
      // itself so finalisation can code the failure by stage.
      result.turnStarted = turnStartEpoch != null;
      clearTimeout(guard);
      clearTimeout(holdingTimer);
      // TRACK-C-20261118 — the turn is over in every sense now: drop
      // the recovery mark so the heal/resume may look at this row again
      // (a later late-delivery check uses the DB row, not this mark).
      clearRecoveryActive(opts.assistantMessageId);
      // (IMPL-20261017 · W2-A) شيل جسر التحكم الحي — سلطة التوجيه
      // بتقفل مع الـWS (أي نداء بعدها بيياخد الخطأ العربي الصادق).
      if (opts.sessionId && liveTurnRpcs.get(opts.sessionId)?.callRpc === bridgeRpcRef?.callRpc) {
        liveTurnRpcs.delete(opts.sessionId);
      }
      // PROMPT3-FINAL — شيل سجل التحكم الحي للدور نفسه فقط.
      if (opts.sessionId && liveTurnControls.get(opts.sessionId) === turnControl) {
        liveTurnControls.delete(opts.sessionId);
      }
      try { ws.close(); } catch { /* noop */ }
      resolve(result);
    };
    // P0-FILEHANG — bounded wait for the fallback turn to actually start
    // executing after its submit acked. Resolves true on the first
    // turn-activity event (via fallbackWatchResolve), or when the turn
    // already finalized / was cancelled (nothing more to do); false on
    // timeout (caller re-submits once, then fails honestly). Sequential
    // use only: one fallback wait is armed at a time per turn.
    // WORK-TAILFIX: the same helper guards work's initial agent submit
    // (ws.onopen step 4) — same semantics, same single re-submit, same
    // honest failure; the two call sites never overlap (work never
    // enters the live-fallback branch).
    const waitForFallbackTurnStart = (ms: number): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        let done = false;
        const settle = (v: boolean) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          clearInterval(poll);
          fallbackWatchResolve = null;
          resolve(v);
        };
        const timer = setTimeout(() => {
          if (settled || turnCancelled) settle(true);
          else settle(false);
        }, ms);
        const poll = setInterval(() => {
          if (settled || turnCancelled) settle(true);
        }, 1000);
        fallbackWatchResolve = () => settle(true);
      });
    // TRACK-C-20261118 (D2) — the guard is a DEAD-HANG guard, not a work
    // timer. F2: it fired at turn-start + 15 min while the WS was
    // connected and events were flowing (last activity 22:08:39, guard
    // fired 22:07:59), abandoning a live-but-slow turn into recovery.
    // On fire, measure the true silence first: recent activity → re-arm
    // for the remainder of the stall window; true silence (or unknown
    // telemetry) → recovery, the old behaviour. `let` so the callback
    // can re-arm itself; finish() clears the current id.
    let guard: ReturnType<typeof setTimeout>;
    const armGuard = (ms: number): void => {
      guard = setTimeout(() => {
        // PROMPT3-FINAL — إلغاء أثناء الانتظار يبطل الاسترداد تمامًا.
        if (turnCancelled) {
          out.ok = false;
          out.error = "cancelled";
          finish(out);
          return;
        }
        // PARITY-B3 (§34): انتهاء مهلة الانتظار مش فشل مؤكد — الدور ممكن
        // لسه شغال على هيرمس خلف السحاب. نفس منطق انقطاع النقل: استرداد
        // حقيقي بالقراءة، وفشل صادق قابل للتصرف بس لو نافذة الاسترداد
        // خلصت من غير رد نهائي.
        if (turnStartEpoch != null) {
          const stallMs = getStreamStallMs(opts.assistantMessageId);
          if (!shouldRecoverOnGuard(stallMs)) {
            // Live turn (activity within the stall window): wait out the
            // rest of the window instead of abandoning the stream.
            const remain = TURN_GUARD_STALL_MS - (stallMs ?? 0);
            armGuard(Math.max(60_000, remain));
            return;
          }
          if (st) pushEvent(st, { type: "hermes.recovering", note: "مهلة انتظار طويلة — بندور على الرد النهائي من هيرمس" });
          startRecovery();
          return;
        }
        out.error = out.error || "البوابة بدأت تدور من غير ما تبدأ الدور فعليًا — جرّب من جديد";
        finish(out);
      }, ms);
    };
    armGuard(TURN_TIMEOUT_MS);

    // TRACK-C-20261118 (D6) — holding message: F2's user waited 7.2 min
    // for the first token in silence. Once, 60 s after the turn starts,
    // if no text token has arrived yet, show a plain-Arabic status line
    // (hermes.status renders it; it is never part of the answer text).
    // Cleared in finish() alongside the guard.
    const holdingTimer = setTimeout(() => {
      try {
        if (!settled && !turnCancelled && !out.text && st) {
          pushEvent(st, { type: "hermes.status", payload: { text: HOLDING_MESSAGE_TEXT } });
        }
      } catch { /* holding message never fails a turn */ }
    }, HOLDING_MESSAGE_DELAY_MS);

    // ─── T7 — استرداد انقطاع النقل (قراءة REST فقط) ────────────────
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

    /** استخدام الدور من صف الجلسة على هيرمس (مجموع حقول الاستخدام لو
     *  موجودة — وإلا null). قراءة من REST بنفس كوكي الدور. */
    const fetchRecoveredUsage = async (sid: string): Promise<Record<string, unknown> | null> => {
      try {
        const res = await fetchWithNamedTimeout("recovery-session", `${DASH_BASE()}/api/sessions/${encodeURIComponent(sid)}`, {
          headers: { ...(opts.cookie ? { cookie: opts.cookie } : {}) },
        }, RECOVERY_FETCH_MS);
        if (!res.ok) return null;
        const j = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!j) return null;
        const num = (v: unknown): number | null =>
          typeof v === "number" && Number.isFinite(v) ? v : null;
        const inp = num(j.input_tokens);
        const outp = num(j.output_tokens);
        const reas = num(j.reasoning_tokens);
        if (inp == null && outp == null && reas == null) return null;
        const usage: Record<string, unknown> = {};
        if (inp != null) usage.input_tokens = inp;
        if (outp != null) usage.output_tokens = outp;
        if (reas != null) usage.reasoning_tokens = reas;
        usage.total_tokens = (inp ?? 0) + (outp ?? 0) + (reas ?? 0);
        const cr = num(j.cache_read_tokens);
        if (cr != null) usage.cache_read_tokens = cr;
        const cw = num(j.cache_write_tokens);
        if (cw != null) usage.cache_write_tokens = cw;
        if (typeof j.model === "string" && j.model) usage.model = j.model;
        return usage;
      } catch {
        return null;
      }
    };

    /** صف المساعدة النهائي من آخر الصفوف: assistant + نص + بعد بدء
     *  الدور + مش رسالة طلب أداة وسيطة (finish_reason="tool_calls" أو
     *  tool_calls مضبوط). الأولوية لـ finish_reason="stop"؛ وإلا آخر
     *  رسالة بنص من غير أدوات (مزودين بيسيبوا finish فارغة). */
    const finalAssistantRow = (msgs: unknown[]): { content: string; finish: string } | null => {
      let best: { content: string; finish: string; ts: number } | null = null;
      for (const raw of msgs) {
        const m = raw as Record<string, unknown>;
        if (m?.role !== "assistant") continue;
        const content = typeof m.content === "string" ? m.content : "";
        if (!content.trim()) continue;
        const ts = typeof m.timestamp === "number" ? m.timestamp : 0;
        // RC6 — في تحقق القبول يكون turnStartEpoch null (لم يصل ACK)
        // فيُستخدم submitAttemptEpoch كحد أدنى لترشيح صفوف هذا الدور.
        const epochFloor = turnStartEpoch ?? submitAttemptEpoch;
        if (epochFloor != null && ts <= epochFloor - RECOVERY_TS_SLACK_S) continue;
        const finish = String(m.finish_reason ?? "");
        if (finish === "tool_calls" || m.tool_calls != null) continue; // وسيطة
        if (
          !best ||
          (finish === "stop" && best.finish !== "stop") ||
          (finish === best.finish && ts > best.ts)
        ) {
          best = { content, finish, ts };
        }
      }
      return best ? { content: best.content, finish: best.finish } : null;
    };

    /** محاولة استرداد واحدة: آخر صفوف جلسة هيرمس عبر REST. null =
     *  النقل لسه واقع أو الدور لسه شغال — نكمل انتظار. */
    const pollRecoveredAnswer = async (): Promise<{
      text: string;
      usage: Record<string, unknown> | null;
    } | null> => {
      const sid = out.hermesStoredSid || storedSid;
      if (!sid) return null;
      try {
        const res = await fetchWithNamedTimeout(
          "recovery-messages",
          `${DASH_BASE()}/api/sessions/${encodeURIComponent(sid)}/messages?order=latest&limit=5`,
          {
            headers: { ...(opts.cookie ? { cookie: opts.cookie } : {}) },
          },
          RECOVERY_FETCH_MS,
        );
        if (!res.ok) return null;
        const j = (await res.json().catch(() => null)) as { messages?: unknown[] } | null;
        const msgs = Array.isArray(j?.messages) ? j!.messages! : [];
        const row = finalAssistantRow(msgs);
        if (!row) return null;
        return { text: row.content, usage: await fetchRecoveredUsage(sid) };
      } catch {
        return null;
      }
    };

    /** دخول الاسترداد (مرة واحدة): الدور بيكمل على هيرمس — ناستنى
     *  النقل ونقرا الرد النهائي. النافذة ميزانية مستقلة عن حارس الـ٤
     *  دقايق (بيتلغي هنا). عند النجاح: نفس مسار الإنجاز العادي بالظبط
     *  (out.ok=true → الترسيخ المفرد في generateAndPersistViaHermes). */
    const startRecovery = (): void => {
      // PROMPT3-FINAL — دور ملغى لا يدخل الاسترداد أبدًا: نص مسترد
      // متأخر لا يجوز أن يعيد النتيجة إلى done.
      if (turnCancelled) {
        out.ok = false;
        out.error = "cancelled";
        finish(out);
        return;
      }
      if (settled || recoveryStarted) return;
      recoveryStarted = true;
      // TRACK-C-20261118 (D1/D3) — a turn in recovery is alive on Hermes
      // by definition, so the scheduler heal and the P2 resume must
      // never touch this row while the loop below runs. Cleared in
      // finish(), which every exit below goes through.
      markRecoveryActive(opts.assistantMessageId);
      clearTimeout(guard);
      void (async () => {
        const startedAt = Date.now();
        for (let attempt = 1; attempt <= RECOVERY_MAX_TRIES && !settled; attempt++) {
          // PROMPT3-FINAL — إلغاء أثناء الاسترداد يوقفه فورًا.
          if (turnCancelled) {
            out.ok = false;
            out.error = "cancelled";
            finish(out);
            return;
          }
          if (st) pushEvent(st, { type: "hermes.recovering", attempt });
          const hit = await pollRecoveredAnswer();
          if (hit && !settled) {
            // الرد النهائي الحقيقي من هيرمس — البفر بياخد النص الكامل
            // (بث مطلق: العميل بيستبدل الجزئي) قبل إطار done.
            if (st) replaceText(st, hit.text);
            out.text = hit.text;
            out.usage = hit.usage;
            out.ok = true;
            if (st) pushEvent(st, { type: "hermes.recovered", attempt });
            finish(out);
            return;
          }
          if (Date.now() - startedAt >= recoveryWindowMs(opts.mode)) break;
          if (attempt < RECOVERY_MAX_TRIES && !settled) await sleep(RECOVERY_POLL_MS);
        }
        if (!settled) {
          // فشل صادق قابل للتصرف — مش نجاح مزيف بنص جزئي
          out.ok = false;
          out.error = RECOVERY_TIMEOUT_ERROR;
          finish(out);
        }
      })();
    };

    /** RC6 — تحقق القبول بعد انتهاء مهلة الإرسال (30 ث): الإرسال
     *  الأول ممكن يكون قُبل فعلًا على هيرمس والرد تأخر — فلا نعيد
     *  الإرسال ولا نفشل فورًا. نُظهر حالة "قيد التنفيذ" (hermes.status
     *  — تُعرض "⏳ تم الإرسال، جارٍ التنفيذ…" أثناء البث، بلا تغيير في
     *  العميل) ونستطلع الرد النهائي عبر نفس قراءة الاسترداد حتى الحد
     *  الخارجي 120 ث من لحظة الإرسال. نجاح → نفس مسار الإنجاز العادي
     *  بالظبط؛ انتهاء الحد بلا رد → نرمي خطأ المهلة الأصلي (فشل صادق،
     *  بلا إعادة محاولة). الإلغاء أثناء التحقق يوقف فورًا. */
    const verifyAdmission = async (submitStartedAt: number, originalErr: Error): Promise<void> => {
      if (turnCancelled) throw new Error("cancelled");
      const deadline = submitStartedAt + ADMISSION_TIMEOUT_MS;
      let lastStatusAt = 0;
      for (;;) {
        if (turnCancelled) throw new Error("cancelled");
        // RC6-FIX (pause-test proof): the turn may finish via the normal
        // WS path while this loop polls (dashboard resumed) — exit at
        // once instead of polling to the deadline and throwing into a
        // settled turn.
        if (settled) return;
        const now = Date.now();
        if (now - lastStatusAt >= ADMISSION_VERIFY_STATUS_MS) {
          lastStatusAt = now;
          if (st) pushEvent(st, { type: "hermes.status", payload: { text: "تم الإرسال، جارٍ التنفيذ…" } });
          console.log("[RC6] admission verify: submit ack pending", { ms: now - submitStartedAt });
        }
        const hit = await pollRecoveredAnswer();
        if (hit && !settled) {
          // الدور شغّال فعلًا على هيرمس — ليُسجَّل turnStarted=true عند الإنجاز.
          turnStartEpoch = submitAttemptEpoch;
          if (st) replaceText(st, hit.text);
          out.text = hit.text;
          out.usage = hit.usage;
          out.ok = true;
          if (st) pushEvent(st, { type: "hermes.recovered", attempt: 1 });
          finish(out);
          return;
        }
        if (Date.now() >= deadline) throw originalErr;
        await sleep(RECOVERY_POLL_MS);
      }
    };
    verifyAdmissionRef = verifyAdmission;

    ws.onopen = async () => {
      try {
        // PROMPT3-FINAL — إلغاء وصل قبل فتح الاتصال: لا تقديم أصلًا.
        // يشمل علامة requestCancel المحلية (نافذة جلب التذكرة قبل
        // تسجيل سجل التحكم الحي، حيث لا يوجد control بعد ليضع
        // turnCancelled) — فلا يبدأ دور ملغى أصلًا على Hermes.
        if (turnCancelled || isCancelRequested(opts.assistantMessageId)) {
          out.ok = false;
          out.error = "cancelled";
          finish(out);
          return;
        }
        // VAULT-PROMPT: نعلن إننا بنعالج طلبات سيرفر→عميل — بدون الإعلان
        // ده البوابة ما بتبعتش البرومبتات خالص (كل طلب بيفشل فوراً).
        try {
          await request("client.capabilities", { server_requests: true });
        } catch { /* عقود أقدم — مش مشكلة */ }
        // 3) جلسة هيرمس: resume لو فيه خريطة · create غير كده
        if (storedSid) {
          try {
            const resumed = (await request("session.resume", {
              session_id: storedSid, source: "selena", close_on_disconnect: false,
            }, ADMISSION_TIMEOUT_MS)) as Record<string, unknown>;
            runtimeSid = (resumed?.session_id as string) || storedSid;
            out.hermesStoredSid = storedSid;
            // PROMPT3-FINAL — مستأنفة: سياق المحادثة هو تاريخ Hermes
            // نفسه؛ لا يُرسل سياق Selena (لا تكرار ولا تعارض).
            out.hermesContextMode = "resumed_hermes_history";
          } catch { /* الجلسة القديمة راحت — هنعمل واحدة جديدة */ }
        }
        if (!runtimeSid) {
          const createParams: Record<string, unknown> = {
            source: "selena",
            close_on_disconnect: false,
            title: opts.title.slice(0, 120),
            reasoning_effort: effort,
          };
          if (opts.model) {
            // T5 — المزوّد: الصريح من اختيار المستخدم (كتالوج هيرمس)
            // أو محلول من نفس الكتالوج (المزوّد الحالي أولًا، ثم أول
            // ظهور للمعرّف). مفيش حل؟ بنسيب المزوّد خالص — هيرمس بيحل
            // بنفسه (بادئة المعرف qwen/… مش مزوّد هيرمس — القدام كان
            // openrouter ثابتًا لكل الموديلات — ده التعيين الصح).
            createParams.model = opts.model;
            let provider = opts.modelProvider || null;
            if (!provider) {
              try {
                provider = resolveProviderForModel(
                  opts.model,
                  await getHermesCatalog(opts.cookie)
                );
              } catch {
                provider = null;
              }
            }
            if (provider) createParams.provider = provider;
          }
          // T4 — سجن ملفات المستخدم كـ cwd للجلسة الجديدة: الجذر من
          // GET /api/files بنفس كوكي الدور (جذر السجن للمستخدم العادي /
          // /home/selena للأدمن) — حارس هيرمس بيقبل جذر السجن نفسه.
          // أي فشل → بدون cwd (سلوك قديم).
          try {
            const filesRes = await fetchWithNamedTimeout("files-list", `${DASH_BASE()}/api/files`, {
              headers: { ...(opts.cookie ? { cookie: opts.cookie } : {}) },
            }, 10000);
            if (filesRes.ok) {
              const fj = (await filesRes.json().catch(() => null)) as { path?: string } | null;
              if (fj?.path && typeof fj.path === "string" && fj.path.startsWith("/")) {
                createParams.cwd = fj.path;
                sessionCwd = fj.path;
              }
            }
          } catch { /* بدون cwd — graceful */ }
          // BRIDGE-SWITCH (remediation) — سياق Hermes للجلسات الجديدة فقط
          // (انظر hermes-context.ts للعقد الكامل): حقل session_context
          // المعتمد من Hermes يحمل الشخصية المختصرة + ملخص المحادثة +
          // ذاكرة مرتبة بالصلة للمستخدم نفسه فقط. رسالة المستخدم لا تُمسّ.
          // عقد session_context: سجل حي فقط — لا يُورَّث للفروع، ولا
          // يُستعاد بعد إعادة تشغيل البوابة، ولا يُرسل أبدًا لجلسة
          // مستأنفة (الجلسات المستأنفة لا تصل لمسار الإنشاء هذا أصلًا،
          // فتظل بلا سياق Selena وتعتمد على نطاق مالك Hermes + كتلة
          // الحقيقة — انظر hermes-context.ts).
          // الرفض (extra=forbid) → إعادة إنشاء فورية بالمعاملات
          // القديمة تمامًا، وتسجيل الوضع — والدور يكمل لا يفشل — لكن
          // فرع الرفض هذا الآن دفاع-في-العمق فقط: session_context
          // مقبول من Hermes، فلا يُتوقع أن يشتغل إلا إن تراجع العقد.
          // تنبيه صدق: قبول البوابة للحقل لا يثبت تطبيق Hermes له
          // حيًا من جسر Selena — الإثبات الحي للجسر ما زال معلّقًا.
          let created: Record<string, unknown>;
          try {
            const contextText = await loadHermesContextText(
              {
                findSessionSummary: async (sid) =>
                  (await db.chatSession.findUnique({ where: { id: sid }, select: { summary: true } }).catch(() => null)) as { summary: string | null } | null,
                findRecentMessages: async (sid, excludeId) => {
                  const rows = await db.message.findMany({
                    where: { sessionId: sid, NOT: { id: excludeId }, status: { not: "failed" } },
                    orderBy: { createdAt: "desc" },
                    take: 12,
                    select: { role: true, content: true },
                  }).catch(() => []);
                  return rows.reverse().map((r) => ({ role: r.role, content: r.content }));
                },
                loadMemoryBlock: async (uid, q) => {
                  const { memoryContextBlock } = await import("./memory");
                  return memoryContextBlock(uid, q);
                },
              },
              {
                sessionId: opts.sessionId,
                assistantMessageId: opts.assistantMessageId,
                userId: opts.userId ?? null,
                userText: opts.userText,
                mode: opts.mode,
                personaOverride: opts.botPersona ?? null,
              },
            ).catch(() => null);
            if (contextText) {
              try {
                created = (await request("session.create", { ...createParams, session_context: contextText }, ADMISSION_TIMEOUT_MS)) as Record<string, unknown>;
                out.hermesContextMode = "session_context_probed";
                if (st) pushEvent(st, { type: "hermes.context", mode: "session_context_probed" });
                console.log(`[hermes-context] session=${opts.sessionId} mode=session_context_probed chars=${contextText.length} (gateway acceptance is not proof Hermes applied it — Selena-bridge live proof pending)`);
              } catch (probeErr) {
                if (!isExtraInputsError(probeErr)) throw probeErr;
                // P0-GATE PHASE 3 — SCOPED fail-closed, KEPT AS
                // DEFENSE-IN-DEPTH after the bridge switch: session_context
                // is accepted by Hermes, so this branch should no longer
                // fire for the context channel; it fires only if Hermes
                // ever rejects the field again (contract regression), in
                // which case the pre-switch posture applies unchanged:
                // rejection was the norm for fresh sessions (39 rejections,
                // 0 probed successes in the Phase 1 log), so aborting every
                // rejection would break all fresh chat. Only turns that ask
                // about identity / cloud accounts / calendar — the classes
                // proven to leak or overclaim in Phase 2A — are aborted
                // here, before any plain session is created and before any
                // prompt is submitted. All other turns keep the plain
                // fallback (with its warning). Resumed sessions never reach
                // this probe path and are NOT covered — see hermes-context.ts.
                if (isIdentitySensitiveTurn(opts.userText)) {
                  out.hermesContextMode = "session_context_rejected_blocked";
                  if (st) pushEvent(st, { type: "hermes.context", mode: "session_context_rejected_blocked" });
                  console.error("[hermes-context] session_context rejected by gateway (extra=forbid) — identity-sensitive turn aborted, no plain Hermes session created (P0-PRIVACY scoped fail-closed)");
                  throw new Error("تعذّر تطبيق سياق حسابك على وكيل Hermes — الدور لم يبدأ ولم تُستخدم ذاكرة عامة بدلًا من ذاكرتك. جرّب تاني لاحقًا.");
                }
                console.warn("[hermes-context] session_context rejected by gateway (extra=forbid) — retrying session.create without it");
                created = (await request("session.create", createParams, ADMISSION_TIMEOUT_MS)) as Record<string, unknown>;
                out.hermesContextMode = "session_context_rejected_fallback_plain";
                if (st) pushEvent(st, { type: "hermes.context", mode: "session_context_rejected_fallback_plain" });
              }
            } else {
              // تحميل السياق فشل (الشخصية وحدها كان يجب أن تنتج نصًا)
              // → إنشاء عادي بلا سياق، والدور يكمل.
              created = (await request("session.create", createParams, ADMISSION_TIMEOUT_MS)) as Record<string, unknown>;
              out.hermesContextMode = "context_load_failed";
            }
          } catch (err) {
            // فشل الإنشاء نفسه يُمرَّر كما هو — لا إعادة محاولة ثالثة
            // قد تنشئ جلسة مكررة، ولا إخفاء لخطأ بوابة حقيقي. (فشل
            // تحميل السياق وحده مغطى أصلًا بـ .catch(()=>null) فوق،
            // فينتهي إلى إنشاء عادي بلا سياق ووضع "none".)
            throw err;
          }
          runtimeSid = (created?.session_id as string) || null;
          out.hermesStoredSid = (created?.stored_session_id as string) || runtimeSid;
          if (!runtimeSid) throw new Error("البوابة مارجعتش جلسة");
        }
        out.hermesStoredSid = out.hermesStoredSid || storedSid;
        // (FIRST-TURN-FILELINK 2026-10-06) اكتب ربط الجلسة (hermesSid) في
        // ChatSession قبل ما الدور يبدأ — كان بيتكتب بعد الدور، فأداة
        // chat_send_file بتفشل في أول رسالة («الجلسة مش مربوطة بشات سيلينا»).
        if (out.hermesStoredSid && opts.sessionId) {
          await db.chatSession.update({
            where: { id: opts.sessionId },
            data: { hermesSid: out.hermesStoredSid },
          }).catch(() => undefined);
          // POST-LIVEFIX3 — جلسة جديدة أُنشئت وكُتب ربطها فعلًا،
          // فسجل الهجر القديم لم يعد مطلوبًا (يُستهلك الآن فقط،
          // لا قبل نجاح الإنشاء — فشل الإنشاء يُبقي الحماية).
          if (abandonedMatch && out.hermesStoredSid !== abandonedBeforeTurn?.oldSid && out.hermesStoredSid !== abandonedBeforeTurn?.oldStoredSid) {
            consumeAbandonedHermesSession(opts.sessionId);
          }
        }

        // (IMPL-20261017 · W2-A) تسجيل جسر التحكم الحي: من اللحظة دي
        // WS الدور هو سلطة توجيه الجلسة (session.resume/create) — أزرار
        // «أوقف/وجّه» في كارت التفويض بتوصل هنا عبر /selena/api/rpc.
        // وبنطلب roster مرة واحدة (إعادة توفيق بعد أي إعادة اتصال —
        // الوكلاء الجارين من دور سابق بيظهروا فورًا). دفاعي بالكامل:
        // نسخ هيرمس الأقدم مبتعرفش الميثودز دي أصلاً.
        if (runtimeSid && opts.sessionId) {
          bridgeRpcRef = {
            hermesSid: runtimeSid,
            callRpc: (method, params) => request(method, params),
          };
          liveTurnRpcs.set(opts.sessionId, bridgeRpcRef);
          void (async () => {
            try {
              const roster = (await request("subagent.list", {
                session_id: runtimeSid,
              })) as Record<string, unknown> | null;
              const subs = roster?.subagents;
              if (Array.isArray(subs) && subs.length && st) {
                pushEvent(st, { type: "hermes.subagent", event: "roster", subagents: subs });
                out.delegation = mergeDelegationRoster(out.delegation, subs);
              }
            } catch { /* بوابة أقدم/roster فاضي — مش مشكلة */ }
          })();
        }

        // T4 — تمرير المرفقات native قبل prompt.submit (attach RPCs لازم
        // تيجي قبل التثبيت — الطابور session-scoped): كل attach فاشل بيتسجل
        // وبيكمل — ميسش بيكسر الدور.
        // PROMPT3-FINAL: الفشل هنا كان يُكتفى بتحذير في سجل الخادم
        // (صمت للمستخدم)؛ الآن يُجمع في out.attachFailures ويُبث حدثًا
        // ويُلحق إشعاره بنص الدور عند النجاح (انظر generateAndPersist).
        for (const img of imageAttachs) {
          try {
            await request("image.attach_bytes", {
              session_id: runtimeSid,
              content_base64: img.dataBase64,
              filename: String(img.name || "").slice(0, 200),
            });
          } catch (err) {
            console.warn("[hermes-agent] image.attach_bytes فشل:", (err as Error)?.message ?? err);
            // LAST200 — coded + tracker marker (native attach is the
            // context stage's last step before submit).
            out.attachFailures!.push({ name: String(img.name || "صورة"), reason: codeTurnError("file-context", "context_failed", `فشل ربط الصورة الأصلي: ${String((err as Error)?.message ?? err).slice(0, 120)}`) });
            if (fst) recordFileStage(fst, "file-context", "failed", String(img.mime || ""), Math.ceil(String(img.dataBase64 || "").length * 3 / 4), "context_failed");
          }
        }
        for (const pdf of pdfAttachs) {
          try {
            // PDF-TEXT-FIRST (gateway): pdf.attach extracts the text layer and stages
            // it on the session for this submit — do NOT paste the returned `text`
            // here, it would deliver the PDF twice. `filename` names the file in the
            // staged text; `visual` stays unset (never render-all by default).
            await request("pdf.attach", {
              session_id: runtimeSid,
              content_base64: pdf.dataBase64,
              filename: String(pdf.name || "").slice(0, 200),
            });
          } catch (err) {
            console.warn("[hermes-agent] pdf.attach فشل:", (err as Error)?.message ?? err);
            out.attachFailures!.push({ name: String(pdf.name || "PDF"), reason: codeTurnError("file-context", "context_failed", `فشل ربط PDF الأصلي: ${String((err as Error)?.message ?? err).slice(0, 120)}`) });
            if (fst) recordFileStage(fst, "file-context", "failed", String(pdf.mime || ""), Math.ceil(String(pdf.dataBase64 || "").length * 3 / 4), "context_failed");
          }
        }
        if (out.attachFailures!.length && st) {
          pushEvent(st, { type: "hermes.attach_failed", failures: out.attachFailures });
        }

        // B-FIX-1 (2026-11-18 · file-blind a835f176 19:27): an attach
        // failure used to reach the USER only, as a footnote appended
        // to the finished reply — the agent never saw it while
        // generating, so it answered "send me the file" about a file
        // the user had JUST sent (a corrupt PDF pdftotext rejected:
        // "Couldn't find trailer dictionary"). Inject the failure
        // into the SUBMITTED text so the agent's own reply names the
        // failed file and asks for a re-send instead of confabulating.
        // The post-turn user notice (PROMPT3-FINAL, below) is unchanged.
        if (out.attachFailures!.length) {
          const failedNames = out.attachFailures!
            .map((f) => String(f.name || "مرفق").slice(0, 120))
            .filter(Boolean)
            .slice(0, 8);
          const attachFailureNote =
            `\n\n[ملاحظة للوكيل — ليست من المستخدم: المرفقات التالية فشل ربطها قبل هذا الدور، فمحتواها غير متاح لك إطلاقًا: ${failedNames.join("، ")}. لا تدّعِ أنك رأيتها ولا تلخّصها ولا تشرحها. أخبر المستخدم بوضوح أن الملف لم يصل سليمًا واطلب منه إعادة إرساله. لو كان الملف تالفًا فغالبًا يحتاج إعادة تنزيل أو تصدير من مصدره قبل إعادة الإرسال.]`;
          initialSubmitText += attachFailureNote;
          initialSubmitCap += attachFailureNote.length;
        }

        // 4) التقديم: chat=live (مسار سريع) · work=الوكيل الكامل
        await submitTurn(!!liveRequested);
        // WORK-TAILFIX (2026-11-02) — execution-start watch for work's
        // INITIAL agent submit: work never takes the live path, so this
        // submit had no watch at all, and an acked-but-never-admitted
        // work submit stalled toward the 900s WS guard (engine watchdog
        // is Infinity for work). Same bounded mechanism as the fallback
        // branch: one re-submit on the same session with an honest SSE
        // event, then a direct honest failure — never an unbounded wait.
        // Healthy turns resolve the watch on their first activity event
        // (or on settle/cancel), so this adds no latency to them. Chat
        // is untouched: its initial submit is the live path, whose
        // refusal already routes to the watched fallback branch.
        if (opts.mode === "work" && !settled && !turnCancelled) {
          if (await waitForFallbackTurnStart(FALLBACK_START_MS)) {
            // Started (or settled/cancelled) — normal flow continues via ws.onmessage.
          } else if (!settled && !turnCancelled) {
            if (st) pushEvent(st, { type: "hermes.initial_restart", note: "إعادة تقديم الدور على الوكيل الكامل — التقديم الأول اتأكد لكن ما بدأش تنفيذ" });
            await submitTurn(false);
            if (await waitForFallbackTurnStart(FALLBACK_START_MS)) {
              // Re-submit started — normal flow continues via ws.onmessage.
            } else if (!settled && !turnCancelled) {
              out.error = "الدور على الوكيل الكامل اتبعت مرتين لكن ما بدأش تنفيذ خلال مهلة المتابعة — جرّب تاني | Initial agent turn was submitted twice but never started executing within the follow-up window. Try again";
              finish(out);
            }
          }
        }
      } catch (err) {
        out.error = (err as Error).message || "فشل بدء الدور على هيرمس";
        finish(out);
      }
    };

    ws.onmessage = async (ev: MessageEvent) => {
      let f: WireFrame;
      try { f = JSON.parse(String(ev.data)) as WireFrame; } catch { return; }
      // VAULT-PROMPT: طلبات سيرفر→عميل (method موجود + id رقمي).
      if (typeof f.method === "string" && f.method !== "event" && f.id !== undefined) {
        if (HANDLED_PROMPTS.has(f.method)) {
          // rid عشوائي (مش id البوابة) — مفتاح الإجابة ما ينفعش يتخمّن
          const rid = "p_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
          promptResponders.set(rid, { ws, requestId: f.id });
          if (st) pushEvent(st, { type: "prompt", requestId: rid, method: f.method, params: (f.params ?? {}) as Record<string, unknown> });
        } else {
          // مفيش معالج للواجهة دي — fail fast بدل تعليق المهلة
          try { ws.send(JSON.stringify({ jsonrpc: "2.0", id: f.id, error: { code: -32601, message: "method not found" } })); } catch { /* noop */ }
        }
        return;
      }
      // ردود الطلبات (رد من غير method)
      if (typeof f.id === "number") {
        const p = pending.get(f.id);
        if (p) {
          pending.delete(f.id);
          if (f.error) p.reject(new Error(String(f.error.message ?? "خطأ من البوابة")));
          else p.resolve(f.result);
        }
        return;
      }
      // أحداث البوابة (id:null + method:"event")
      const type = f.params?.type;
      if (f.method === "event" && type) {
        const payload = f.params?.payload ?? {};
        // P0-FILEHANG — any turn-activity event proves the (fallback) turn
        // actually started executing; resolve the execution-start watch.
        // Broadcast metadata (sessions.changed / platforms.changed /
        // gateway.ready) is deliberately excluded: it is not turn activity.
        if (
          type === "message.start" ||
          type === "message.delta" ||
          type === "thinking.delta" ||
          type === "reasoning.delta" ||
          type === "tool.start" ||
          type === "tool.complete" ||
          type === "message.complete"
        ) {
          const r = fallbackWatchResolve;
          fallbackWatchResolve = null;
          r?.();
        }
        // FIX-TELEMETRY — every turn-activity event updates the
        // stream-lifecycle record (last activity, event counts, TTFT
        // on the first non-empty text delta, bounded tail). The
        // payload carries the text for deltas / the error for a
        // failed complete / the tool name for tool events — never
        // tool args (they can carry file contents / secrets).
        // Best-effort: telemetry never throws into the stream loop.
        try {
          const tp = payload as { text?: unknown; error?: unknown; status?: unknown; name?: unknown };
          const tailText =
            typeof tp.text === "string" && tp.text
              ? tp.text
              : typeof tp.error === "string" && tp.error
                ? tp.error
                : typeof tp.status === "string" && tp.status
                  ? tp.status
                  : undefined;
          recordStreamActivity(
            opts.assistantMessageId,
            type,
            tailText,
            typeof tp.name === "string" && tp.name ? tp.name : undefined,
          );
          // TRACK-C-20261118 (D1) — the same frame is turn activity for
          // the buffer too: thinking/tool/subagent frames keep the
          // stream live in isLive(), so a work turn that thinks or runs
          // tools for minutes without a text token is not healed as
          // dead. Same breadth as the telemetry above (any WS frame).
          touchStream(opts.assistantMessageId);
        } catch { /* telemetry never fails a turn */ }
        switch (type) {
          case "message.delta": {
            const txt = String((payload as { text?: unknown }).text ?? "");
            if (txt && st) appendDelta(st, txt);
            if (txt) out.text += txt;
            break;
          }
          case "thinking.delta":
          case "reasoning.delta": {
            const txt = String((payload as { text?: unknown }).text ?? "");
            if (txt) {
              out.thinking += txt;
              // T8 — بث حي لنص التفكير للواجهة (مقاطع ≤2000 حرف لكل حدث)
              // — النص الكامل بيتُرسم في moaMeta.thinking عند الإنجاز
              if (st) {
                for (let i = 0; i < txt.length; i += THINKING_CHUNK_CAP) {
                  pushEvent(st, {
                    type: "hermes.thinking",
                    text: txt.slice(i, i + THINKING_CHUNK_CAP),
                  });
                }
              }
            }
            break;
          }
          case "session.title": {
            const t = String((payload as { title?: unknown }).title ?? "").trim();
            if (t) out.titleFromHermes = t.slice(0, 120);
            break;
          }
          case "session.info": {
            const m = String((payload as { model?: unknown }).model ?? "");
            if (m) out.hermesModel = m;
            // T6 — التقاط جهد التفكير الفعلي: reasoning_effort_wire هو
            // القيمة على السلك (لو البوابة بترجعها) و reasoning_effort هو
            // الجهد الشغّال في الجلسة — دليل أي مستوى اشتغل فعلًا.
            const wireEff = String(
              (payload as { reasoning_effort_wire?: unknown }).reasoning_effort_wire ?? ""
            );
            if (wireEff) out.hermesReasoningEffort = wireEff;
            const eff = String(
              (payload as { reasoning_effort?: unknown }).reasoning_effort ?? ""
            );
            if (eff) out.hermesReasoningEffort = eff;
            break;
          }
          case "status.update": {
            // (IMPL-20261017 · W2-A) علامة اكتمال الوحدات الخلفية بتوصل
            // هنا أحيانًا (kind:"process" + display_kind) — استخراج دفاعي
            // قبل مسار الحالة العادي.
            const dComplete = delegationCompleteFromPayload(
              payload as Record<string, unknown>,
            );
            if (dComplete) {
              out.delegation = applyDelegationEvent(out.delegation, dComplete);
              if (st) pushEvent(st, dComplete);
            }
            if (st) pushEvent(st, { type: "hermes.status", payload });
            break;
          }
          case "tool.start":
          case "tool.complete": {
            // T4 — أحداث الأدوات: بث SSE للواجهة (نفس نمط hermes.status)
            // + التقاط مسارات write_file/patch لمزامنة الملفات المتولدة.
            // T8 — تراكم رقايق الأدوات (نفس عقد Message.thinking بالظبط)
            // عشان التاريخ يعرض نفس اللي شافه المستخدم حيًا.
            const tp = payload as { name?: unknown; args?: unknown };
            const tname = String(tp.name ?? "");
            const targs = tp.args ?? null;
            if (tname) {
              out.toolEvents = mergeHermesToolEvent(
                out.toolEvents,
                hermesToolEventRecord(tname, type === "tool.start" ? "start" : "complete", targs),
              );
            }
            if (st) {
              let argsTrimmed: unknown = null;
              try {
                argsTrimmed = targs == null ? null : JSON.stringify(targs).slice(0, TOOL_EVENT_ARGS_CAP);
              } catch { argsTrimmed = null; }
              pushEvent(st, {
                type: "hermes.tool",
                phase: type === "tool.start" ? "start" : "complete",
                name: tname,
                args: argsTrimmed,
              });
            }
            if (type === "tool.start" && (tname === "write_file" || tname === "patch")) {
              const p = toolArgPath(targs);
              if (p && !generatedPaths.includes(p) && generatedPaths.length < GEN_PATHS_CAP) {
                generatedPaths.push(p);
              }
            }
            break;
          }
          // ── (IMPL-20261017 · W2-A) الوكلاء الفرعيون: subagent.* ─────
          // spawn_requested (queued) → start (running) → (thinking|tool|
          // progress)* → complete (نهائية). كلها بتوصل على WS الدور نفسه
          // (sid الأب) — بنبثها SSE للكارت الحي وبراكم الحالة للترسيخ
          // (نفس نمط tool.start/tool.complete فوق بالظبط).
          case "subagent.spawn_requested":
          case "subagent.start":
          case "subagent.progress":
          case "subagent.thinking":
          case "subagent.tool":
          case "subagent.complete": {
            // FIX-TELEMETRY — delegation progress is turn activity too.
            try { recordStreamActivity(opts.assistantMessageId, type); } catch { /* telemetry never fails a turn */ }
            const se = subagentSseFromFrame(
              type.slice("subagent.".length),
              payload as Record<string, unknown>,
            );
            if (se) {
              out.delegation = applyDelegationEvent(out.delegation, se);
              if (st) pushEvent(st, se);
            }
            break;
          }
          // WORKER-C — Hermes compute-host stall watchdog (slowstart):
          // a NON-terminal, once-per-turn notice. Relayed verbatim to
          // the browser as hermes.stalled so the UI can show the turn
          // is stalled instead of the user cancelling blindly. It is
          // deliberately NOT turn activity for the fallback watch
          // (a stall notice proves nothing progressed) and it never
          // cancels or kills the turn (a resumed child completes).
          case "turn.stalled": {
            // FIX-TELEMETRY — a stall notice is turn activity too.
            try { recordStreamActivity(opts.assistantMessageId, type); } catch { /* telemetry never fails a turn */ }
            const sp = payload as { silent_s?: unknown; thinking_seen?: unknown };
            const silentS = typeof sp.silent_s === "number" ? sp.silent_s : null;
            const thinkingSeen = sp.thinking_seen === true;
            if (st) pushEvent(st, { type: "hermes.stalled", silentS, thinkingSeen, source: "hermes" });
            break;
          }
          // ASK-AND-CHOOSE (W08/F7 2026-11-15): كارت الاختيار — البوابة
          // بتنشر clarify.request (مجمّع) / clarify.settled /
          // clarify.request.cancel على خط أحداث الجلسة الحي، والـWS ده
          // بيقراه؛ بنبثها SSE للواجهة زي hermes.status بالظبط.
          case "clarify.request":
          case "clarify.settled":
          case "clarify.request.cancel": {
            if (st) pushEvent(st, { type, ...(payload as Record<string, unknown>) });
            break;
          }
          case "tool.call" as unknown:
          case "message.start":
          case "sessions.changed":
          case "platforms.changed":
          case "gateway.ready":
            break; // بيانات وصفية — مش محتاجينها للبث دلوقتي
          case "reasoning.available": {
            // (THINKING-FIX 2026-10-19) بلوك التفكير المكتمل (مزوّدين non-streaming)
            const rTxt = String((payload as { text?: unknown }).text ?? "");
            // FIX-TELEMETRY — non-streaming thinking block counts as thinking activity.
            if (rTxt) { try { recordStreamActivity(opts.assistantMessageId, type, rTxt); } catch { /* telemetry never fails a turn */ } }
            if (rTxt) {
              out.thinking += rTxt;
              if (st) {
                for (let i = 0; i < rTxt.length; i += THINKING_CHUNK_CAP) {
                  pushEvent(st, { type: "hermes.thinking", text: rTxt.slice(i, i + THINKING_CHUNK_CAP) });
                }
              }
            }
            break;
          }
          case "message.complete": {
            const p = payload as { text?: unknown; usage?: Record<string, unknown>; error?: unknown; status?: unknown };
            const txt = String(p.text ?? "");
            const errText = String(p.error ?? "");
            // PROMPT3-FINAL — اكتمال وصل بعد إلغاء: يُتجاهل كنتيجة،
            // وحارس الترسيخ سيحوّله إلى cancelled (لا done أبدًا).
            if (turnCancelled) {
              out.ok = false;
              out.error = "cancelled";
              finish(out);
              return;
            }
            // (IMPL-20261017 · W2-A) دور إشعار اكتمال التفويض الخلفي —
            // display_kind=async_delegation_complete بيوصل كرسالة مساعد
            // عادية: بنستخرج الملخص (counts/duration) دفاعيًا وبنبثه
            // للكارت قبل مسار الإنجاز العادي.
            const dCompleteMsg = delegationCompleteFromPayload(payload as Record<string, unknown>);
            if (dCompleteMsg) {
              out.delegation = applyDelegationEvent(out.delegation, dCompleteMsg);
              if (st) pushEvent(st, dCompleteMsg);
            }
            // فشل الدور (status=error أو رفض صادق بلا نص): سياسة B1 — لو
            // live اتفعل واترفض، الجلسة سليمة فبنعيد التقديم على الوكيل
            // الكامل مرة واحدة بحدث صادق للواجهة (ممنوع الفولباك الصامت).
            if (p.status === "error" || (!txt && errText)) {
              // SESSION-BUSY-20261117 — the turn never started: the gateway
              // was still holding `running` from the previous turn when this
              // submit landed (incident 2026-11-16 21:19:14: submit ACKed,
              // then message.complete arrived with error "Error: session busy"
              // after 915 ms). Wait out the backoff and re-submit the SAME
              // turn — the first attempt spent no tokens and produced nothing,
              // so this cannot double-execute. The duplicate guard is NOT
              // retried: isSessionBusyError excludes it explicitly (a duplicate
              // means the first copy is running and will deliver). Bounded by
              // the shared per-turn budget; when it is spent the turn fails
              // honestly below with the [hermes-stream:session_busy] code.
              // Same shape as the live-fallback re-submit below (submit →
              // watch for the turn actually starting → one more re-submit if
              // it never starts → honest failure).
              // C1-CLOSURE-20261117 — was isSessionBusyError(errText):
              // the incident payload carries the busy text in `text` only
              // (no `error` key), so errText was "" and this branch could
              // never fire. Test the combined text, as the P7 check and the
              // honest-failure line in this same handler already do.
              if (isSessionBusyError(errText || txt) && sessionBusyRetries < SESSION_BUSY_MAX_ATTEMPTS - 1 && !turnCancelled) {
                const busyDelay = SESSION_BUSY_RETRY_DELAYS_MS[Math.min(sessionBusyRetries, SESSION_BUSY_RETRY_DELAYS_MS.length - 1)];
                sessionBusyRetries += 1;
                if (st) pushEvent(st, { type: "hermes.status", payload: { text: "البوابة لسه بتخلص الرد اللي قبله — بحاول تاني…" } });
                await new Promise<void>((r) => setTimeout(r, busyDelay));
                if (turnCancelled) {
                  out.ok = false;
                  out.error = "cancelled";
                  finish(out);
                  return;
                }
                try {
                  await submitTurn(false);
                  if (await waitForFallbackTurnStart(FALLBACK_START_MS)) return;
                  if (settled || turnCancelled) return;
                  if (st) pushEvent(st, { type: "hermes.fallback_restart", note: "إعادة تقديم الدور على الوكيل الكامل — التقديم الأول اتأكد لكن ما بدأش تنفيذ" });
                  await submitTurn(false);
                  if (await waitForFallbackTurnStart(FALLBACK_START_MS)) return;
                  if (settled || turnCancelled) return;
                  out.error = "الدور على الوكيل الكامل اتبعت مرتين لكن ما بدأش تنفيذ خلال مهلة المتابعة — جرّب تاني | Fallback turn was submitted twice but never started executing within the follow-up window. Try again";
                  finish(out);
                  return;
                } catch { /* fall through to the honest failure below */ }
              }
              // P7 (20261004): generation-quality failures (repetition-loop
              // truncation / degenerate output) skip the live-fallback
              // re-submit. The fast path RAN and the model produced garbage;
              // re-running the same engine on the full agent adds minutes of
              // recovery chaos (observed twice: 94-99s runaway + stalled
              // re-submit that never delivered a terminal event while the SSE
              // consumer hung on heartbeats forever). Honest error now; a
              // retry starts clean.
              const generationFailure =
                /repetition loop|degenerat|truncat|متكرر|اتقطع|رد متكرر/i.test(
                  String(errText || txt));
              if (!generationFailure && liveRequested && !liveFallbackDone) {
                liveFallbackDone = true;
                if (st) pushEvent(st, { type: "hermes.live_unavailable", note: (errText || txt).slice(0, 300) || "المسار السريع مش متاح دلوقتي — الدور هيمشي على الوكيل الكامل" });
                try {
                  await submitTurn(false);
                  // P0-FILEHANG — the submit ack is shallow (no admission
                  // receipt): verify the fallback actually started. One
                  // bounded re-submit on the same session; if that also
                  // never starts, fail honestly here (this branch runs
                  // only for chat/fast, where gap recovery never attempts,
                  // so the direct finish is equivalent to the fall-through
                  // below but with an accurate error instead of the live
                  // refusal text). Never the 290s watchdog.
                  if (await waitForFallbackTurnStart(FALLBACK_START_MS)) return;
                  if (settled || turnCancelled) return;
                  if (st) pushEvent(st, { type: "hermes.fallback_restart", note: "إعادة تقديم الدور على الوكيل الكامل — التقديم الأول اتأكد لكن ما بدأش تنفيذ" });
                  await submitTurn(false);
                  if (await waitForFallbackTurnStart(FALLBACK_START_MS)) return;
                  if (settled || turnCancelled) return;
                  out.error = "الدور على الوكيل الكامل اتبعت مرتين لكن ما بدأش تنفيذ خلال مهلة المتابعة — جرّب تاني | Fallback turn was submitted twice but never started executing within the follow-up window. Try again";
                  finish(out);
                  return;
                } catch { /* بيفضل مسار الفشل تحت */ }
              }
              // POST-B5P3 (§3) — خطأ الدور مصنّف فجوة قدرة/تبعية/أداة/MCP:
              // خطة بدائل حقيقية + استكمال لنفس الجلسة — «مش قادرة»
              // عمرها ما بتبقى نهاية الدور لو فيه مسار مشروع بديل.
              if (await attemptGapRecovery("turn-error", String(errText || txt || "الدور على هيرمس فشل"))) return;
              out.error = (errText || txt || "الدور على هيرمس فشل").slice(0, 500);
              finish(out);
              return;
            }
            // P0-GATE-2B — MCP routing retry (takes precedence over generic
            // gap recovery when a server was NAMED in this turn): a final
            // text that claims the named server absent, or an mcpcalc
            // turn whose final number came from no calc tool event, or
            // (FIXDEPLOY-S) a final text that presents data AS a named
            // server's output while that server produced no tool event
            // at all, gets ONE targeted retry continuation on the SAME
            // session (tool_search evidence first, then the named tool).
            // The retry does not assert the server exists — if the search
            // genuinely shows no prefixed tool, the retry ends in an
            // honest denial quoting the search output. If the retry also
            // fails, the original failure is delivered unchanged — never
            // a hand number or a misattributed substitute presented as
            // the named server's output. (Fall-through safety: `txt`
            // still holds the original final text below, so a failed
            // retry submit restores it via the normal delivery path.)
            if (opts.mode === "work" && txt && !mcpRoutingRetryAttempted && mcpRoutingServers.length) {
              const absentServer = finalTextClaimsServerAbsence(txt, mcpRoutingServers);
              const calcUnverified =
                mcpRoutingServers.includes("mcpcalc") &&
                detectMcpcalcArithmeticRequest(opts.userText) &&
                !hasCalcToolEvent(out.toolEvents);
              const successServer = finalTextClaimsServerSuccess(txt, mcpRoutingServers);
              const successUnverified =
                successServer && !hasServerToolEvent(out.toolEvents, successServer)
                  ? successServer
                  : null;
              const retryServer =
                absentServer ?? (calcUnverified ? "mcpcalc" : null) ?? successUnverified;
              if (retryServer) {
                mcpRoutingRetryAttempted = true;
                try {
                  // Same pattern as gap recovery: clear the failed final
                  // from the live view, then continue on the same session.
                  out.text = "";
                  if (st) replaceText(st, "");
                  if (st) pushEvent(st, { type: "hermes.mcp_routing_retry", server: retryServer });
                  const continuation =
                    successUnverified && retryServer === successUnverified
                      ? buildMcpRoutingSuccessRetryContinuation(retryServer, opts.userText)
                      : buildMcpRoutingRetryContinuation(retryServer, opts.userText);
                  await submitTurn(false, continuation);
                  return;
                } catch {
                  // Retry submit failed — fall through to the generic
                  // gap-recovery check and then to normal delivery of the
                  // original final text (no silent success is possible:
                  // finish() below persists exactly what Hermes returned).
                }
              }
            }
            // POST-B5P3 (§3) — رد نهائي بيعلن غياب قدرة عند الوكيل (وضع
            // الشغل، مرة واحدة): الهدف بيتكمّل بمسار بديل مش بيموت.
            // P2 (c): الشات كمان — الرد «مفيش أداة/قدرة» ميتسلّمش للمستخدم
            // قبل بحث سجل حتمي (registry-only في الشات — بلا بحث إنترنت
            // وبلا تأليف/اكتساب). كشف متحفظ (ادعاء صريح لغياب أداة/قدرة —
            // وحدود التفويض مستثناة عمدًا) قبل التسليم العادي.
            if ((opts.mode === "work" || opts.mode === "chat") && txt && !gapRecoveryAttempted) {
              try {
                const { finalTextClaimsCapabilityGap } = await import("./hermes-gap-recovery");
                if (finalTextClaimsCapabilityGap(txt) && (await attemptGapRecovery("final-text", txt))) return;
              } catch { /* مفيش استرداد — التسليم العادي */ }
            }
            // message.complete شايل النص الكامل — لو وصلت deltas قبل كده
            // النص الكامل بياخد مكانها (مصدر الحقيقة) بدل الإضافة عليه.
            if (txt) out.text = txt;
            // B7P1 (20261002 · telemetry honesty): per-turn delta من message.complete
            // (turn_usage) هي القيمة اللي الفقاعة بتعرضها — الاستخدام التراكمي
            // للجلسة كلها (usage) هو اللي كان بيعرض على كل رسالة كأنه بتاعها
            // (وهم «247K دخل / 15K تفكير»). لو turn_usage مش موجودة (هيرمس
            // أقدم) نرجع للتراكمي زي زمان.
            const turnUsage = (p as { turn_usage?: Record<string, unknown> }).turn_usage;
            out.usage = (turnUsage && typeof turnUsage === "object"
              ? turnUsage
              : p.usage ?? null);
            out.ok = true;
            // T4 — مزامنة الملفات المتولدة (عمرها ما تفشل الدور) +
            // POST-B5P3 (§15) — التحقق الفعلي من النواتج قبل التسليم:
            // «الأداة قالت نجحت» مش دليل — صف الملف بيتفحص من مصدره
            // بالملكية (نفس عقد المحرك المحلي: result_verify + الفوتر).
            if (generatedPaths.length && opts.userId) {
              const synced = await syncGeneratedFiles({
                cookie: opts.cookie,
                sessionId: opts.sessionId,
                assistantMessageId: opts.assistantMessageId,
                userId: opts.userId,
                cwd: sessionCwd,
                paths: [...generatedPaths],
              }).catch(() => [] as Array<{ name: string; fileAssetId: string | null }>);
              if (synced.length) {
                try {
                  const { verifyArtifacts, verificationFooter } = await import("./result-verify");
                  const outcomes = await verifyArtifacts(
                    synced.map((s) => ({
                      kind: "user-file" as const,
                      ref: s.fileAssetId ?? s.name,
                      ownerId: opts.userId ?? undefined,
                      labelAr: s.name.slice(0, 60),
                    })),
                  );
                  const footer = verificationFooter(outcomes);
                  if (footer) {
                    const verifyEvent: HermesToolEventRecord = {
                      tool: "result_verify",
                      status: outcomes.every((o) => o.ok) ? "done" : "failed",
                      labelAr: "تحقق فعلي من النواتج",
                      detail: `${outcomes.filter((o) => o.ok).length}/${outcomes.length} سليم`,
                    };
                    out.toolEvents = mergeHermesToolEvent(out.toolEvents, verifyEvent);
                    if (st) pushEvent(st, { type: "tool", ...verifyEvent });
                    out.text = `${out.text}\n\n---\n\n${footer}`;
                    if (st) replaceText(st, out.text);
                    out.resultVerification = {
                      checked: outcomes.length,
                      passed: outcomes.filter((o) => o.ok).length,
                      items: outcomes.map((o) => ({ label: o.labelAr, ok: o.ok })),
                    };
                  }
                } catch {
                  // التحقق نفسه فشل — التسليم بيكمل بدون فوتر (بصدق — مش ادعاء)
                }
              }
            }
            finish(out);
            return;
          }
          default:
            break;
        }
        return;
      }
      // طلب سيرفر→عميل (توضيح/موافقة): نجاوبه بـ{} عشان الدور مش يعلق،
      // ونسجّله كحدث (شفافية كاملة في الواجهة)
      if (typeof f.id === "number" || f.id === null) {
        if (f.method && f.method !== "event") {
          if (st) pushEvent(st, { type: "hermes.request", method: f.method, params: f.params });
          try { ws.send(JSON.stringify({ jsonrpc: "2.0", id: f.id ?? 0, result: {} })); } catch { /* noop */ }
        }
      }
    };

    ws.onerror = () => {
      if (!settled) {
        // PROMPT3-FINAL — خطأ نقل بعد إلغاء: لا استرداد، إنهاء ملغى.
        if (turnCancelled) { out.ok = false; out.error = "cancelled"; finish(out); return; }
        // T7 — النقل وقع قبل message.complete: لو الدور شغّال فعلًا على
        // هيرمس → استرداد حقيقي؛ وإلا الفشل الصادق القديم.
        if (turnStartEpoch != null) { startRecovery(); return; }
        out.error = out.error || "اتصال بوابة هيرمس فشل";
        finish(out);
      }
    };
    ws.onclose = (ev: CloseEvent) => {
      if (!settled) {
        // FIX-TELEMETRY — socket died mid-turn: record the close code /
        // reason (dead provider call vs dropped socket). After settle
        // the web closes the socket itself, so only mid-turn closes
        // are recorded here.
        try { recordWsClose(opts.assistantMessageId, typeof ev?.code === "number" ? ev.code : null, typeof ev?.reason === "string" ? ev.reason : undefined); } catch { /* telemetry never fails a turn */ }
        // SESSION-ERRORS-TIMEOUTS - durable close record (see persistWsClose):
        // the in-memory entry alone never survived to the row on the Nov 16
        // AR timeouts, so the close code is written now, best-effort.
        void persistWsClose(opts.assistantMessageId, typeof ev?.code === "number" ? ev.code : null, typeof ev?.reason === "string" ? ev.reason : undefined);
        // PROMPT3-FINAL — إغلاق بعد إلغاء (وهو إغلاقنا نحن عند ضغط
        // إيقاف): لا استرداد أبدًا، وإلا عاد نص مسترد ليُرسَّخ done.
        if (turnCancelled) { out.ok = false; out.error = "cancelled"; finish(out); return; }
        // T7 — القفل قبل message.complete: النص الجزئي مفيش بيتعامل
        // كنجاح أبدًا (كان «نجاح مزيف»). الدور شغّال على هيرمس →
        // استرداد؛ الدور عمره ما بدأ → الفشل الصادق القديم.
        if (turnStartEpoch != null) { startRecovery(); return; }
        out.error = out.error || "بوابة هيرمس قفلت الاتصال قبل اكتمال الدور";
        finish(out);
      }
    };
  });
}

/** PARITY-B4-FIX (20261002): شرح عربي صادق لأخطاء مفاتيح المزودين الميتة
 *  بدل رمز HTTP غامض — المستخدم بيشوف السبب والإجراء مش «401 User not
 *  found». الدليل الخام بيتفضل مرفق للشفافية. */
export function friendlyTurnError(
  raw: string,
  ctx?: { model?: string | null; provider?: string | null }
): string {
  const msg = String(raw || "");
  const where = ctx?.provider
    ? ` عبر المزوّد «${ctx.provider}»`
    : ctx?.model
      ? ` (${ctx.model})`
      : "";
  if (/user not found/i.test(msg)) {
    return `مفتاح/حساب المزوّد مرفوض (User not found)${where} — غالبًا حساب OpenRouter قديم أو محذوف: كل الموديلات الممرّرة عبره هتفشل لحد ما المالك يستبدل المفتاح. افتح منتقي الموديلات واختر موديل من مزوّد شغّال (مثل xkiro/nvidia/nous/gemini). [${msg.slice(0, 140)}]`;
  }
  if (/invalid api key|api key not valid|incorrect api key|unauthorized/i.test(msg)) {
    return `مفتاح المزوّد غير صالح أو منتهي${where} — يحتاج تحديث من الإدارة. اختر موديل من مزوّد تاني من المنتقي مؤقتًا. [${msg.slice(0, 140)}]`;
  }
  // TEMP-ERROR-FIX (2026-11-08): رسالة مكررة أثناء دور حي — حارس
  // البوابة رفض إدراجها (مش فشل حقيقي؛ الرد الأول لسه شغال وهيوصل).
  // نص عربي صادق من غير أي دعوة لإعادة المحاولة — ده اللي بيتخزّن
  // في صف الرسالة (مكوَّد [hermes-submit:unknown]) وبيتبث للعميل.
  if (isDuplicateLiveTurnError(msg)) {
    return DUPLICATE_LIVE_TURN_AR;
  }
  // SESSION-BUSY-20261117 — the busy retries are spent and the turn never
  // started: say so honestly in Arabic (the raw text is the English gateway
  // string "Error: session busy"). The user re-sends and it lands — the
  // previous turn has wound down by then.
  if (isSessionBusyError(msg)) {
    return "البوابة كانت لسه بتخلص الرد اللي قبله — حاولت أوتوماتيك كذا مرة والرد لسه ما بدأش. ابعت رسالتك تاني دلوقتي وهتوصل.";
  }
  // POST-LIVEFIX3 — رسالة فارغة كانت تُمرَّر كما هي فتُخزَّن
  // error="" على الرسالة، ثم تقرأها المجدولة content="" + error=""
  // فتُنتج «(فشل بدون ناتج)». الفارغ الآن له نص صريح.
  return msg || "الدور فشل بدون رسالة خطأ من المزود/الجسر";
}

/** الدور الكامل عبر هيرمس: نفس شكل runTurn (رسالة مستخدم + مرفقات
 *  بيتسجلو في runTurn نفسه) — هنا بس التوليد والبث والمحاسبة. */
// (WORK-CREDIT-FALLBACK 2026-10-06 · أمر المالك) إشعار التحويل للموديلات المجانية
const FREE_SWITCH_NOTICE = "\n\n---\n🔻 **تم تحويلك للموديلات المجانية** — الموديلات المجانية أبطأ وأضعف شوية، بس بتحل في كتير من الأوقات.\n";

async function generateAndPersistViaHermesInner(args: {
  sessionId: string;
  assistantMessageId: string;
  userText: string;
  model: string | null;
  modelProvider?: string | null; // T5 — مزوّد هيرمس الصريح
  modelExplicit?: boolean; // PARITY-B4-FIX — الاختيار الصريح بيقود الدور
  // PARITY-B4 (§1): ثلاث تجارب — chat | fast | work
  mode: "chat" | "fast" | "work";
  thinking: ThinkingLevel;
  cookie: string;
  title: string;
  attachments?: Array<{ name: string; mime: string; dataBase64: string }>; // T4
  userId?: string | null; // T4 — مالك الملفات المتولدة
  botPersona?: string | null; // BOTS-ROOM MVP — bot persona for session_context
  freeFallback?: boolean; // (WORK-CREDIT-FALLBACK) المستخدم مش دافع → إشعار التحويل
  // PROMPT3-FINAL — فشل مرفقات سابق من engine (يُبلَّغ لا يُكتم).
  attachFailures?: AttachFailure[];
  // LAST200 — file-path stage tracker from engine.ts (see AgentTurnOpts).
  fileStageTracker?: FileStageTracker | null;
}): Promise<TurnOutcome | null> {
  const st = createStream(args.assistantMessageId, args.sessionId);
  pushEvent(st, { type: "turn.start", messageId: args.assistantMessageId });
  // SUBSEC-STATUS (2026-11-15) — honest "executing" signal at stream
  // creation, so the status line is already in the first state replay
  // (~0.25 s) even when the gateway stalls before first thinking
  // (27 s CX40s spikes, cold agent builds). Same event + text as the
  // RC6 admission path; the client renders it via onStatusText and
  // clears it on done (store.ts onDone sets statusText: undefined).
  // This is NOT a thinking event: it claims only that the turn was
  // submitted and is executing, which is true. A fake hermes.thinking
  // event was rejected — the ThinkingBlock badge is a real inferred
  // state (message-item.tsx), and faking it would corrupt
  // firstThinkingMs telemetry.
  pushEvent(st, { type: "hermes.status", payload: { text: "تم الإرسال، جارٍ التنفيذ…" } });
  // LAST100 — wall-time start (kept when runTurn already recorded it).
  recordTurnStart(args.assistantMessageId);
  // WORKER-C — createdAt once for every terminal write below
  // (cancel reason + response time); best-effort, never fatal.
  const finalRow = await db.message.findUnique({
    where: { id: args.assistantMessageId },
    select: { createdAt: true },
  }).catch(() => null);
  // PROMPT3-P1 (cancelled→done race, Hermes side): the Hermes WS turn
  // has NO cancel probe and NO documented Hermes-side cancel RPC in
  // this codebase (only subagent.interrupt exists, for subagents — it
  // is NOT a main-turn cancel contract and is not invented here). So a
  // user stop can only be honoured at Selena finalization: if a cancel
  // was requested, or the DB row is already "cancelled", every
  // finalization branch below must write "cancelled" — never "done" or
  // "failed". This does NOT stop Hermes itself from finishing upstream
  // (cost/effort upstream continues); it stops Selena from lying about
  // the outcome. A real Hermes-side cancel needs a Hermes protocol
  // contract (owner + Hermes side) — documented as a blocker, not faked.
  const settleAsCancelledIfRequested = async (): Promise<boolean> => {
    const requested = isCancelRequested(args.assistantMessageId);
    let rowCancelled = false;
    if (!requested) {
      const row = await db.message.findUnique({
        where: { id: args.assistantMessageId },
        select: { status: true },
      }).catch(() => null);
      rowCancelled = row?.status === "cancelled";
    }
    if (!requested && !rowCancelled) return false;
    // WORKER-C — already pinned by another path (e.g. a room-system
    // pin): never overwrite its recorded reason — just close the
    // stream and report settled.
    if (!requested && rowCancelled) {
      cancelStream(st);
      return true;
    }
    // WORKER-C — the flag is set only by the user stop path, so a
    // settle here is user-pressed; response time included.
    finishTurn(args.assistantMessageId);
    await db.message.update({
      where: { id: args.assistantMessageId },
      data: { ...cancelPinFields("user-pressed", finalRow?.createdAt ?? null), ...consumeStreamTelemetry(args.assistantMessageId, { includeTail: true }) },
    }).catch(() => undefined);
    cancelStream(st);
    clearCancel(args.assistantMessageId);
    return true;
  };
  // PROMPT3-FINAL — تثبيت cancelled بحارس حالة: يكتب cancelled فقط
  // إن كانت الرسالة ما زالت streaming/waiting، فلا يحوّل إلغاءٌ متأخرٌ
  // done إلى cancelled (اختبار: إلغاء بعد انتهاء الدور لا يغيّر done).
  const pinCancelledGuarded = async (): Promise<boolean> => {
    const row = await db.message.findUnique({
      where: { id: args.assistantMessageId },
      select: { status: true },
    }).catch(() => null);
    if (!row || !isCancellableStatus(row.status)) return false;
    // WORKER-C — user-pressed (turnCancelled is set only by the user
    // stop path) + response time.
    finishTurn(args.assistantMessageId);
    await db.message.update({
      where: { id: args.assistantMessageId },
      data: { ...cancelPinFields("user-pressed", finalRow?.createdAt ?? null), ...consumeStreamTelemetry(args.assistantMessageId, { includeTail: true }) },
    }).catch(() => undefined);
    cancelStream(st);
    clearCancel(args.assistantMessageId);
    return true;
  };
  // T7 — حاجز الإنجاز المفرد: صف الرسالة بيتقفل مرة واحدة بالظبط —
  // استرداد النقل بيرجّع نفس مسار الإنجاز العادي (مفيش مسار موازي
  // ولا ترسيخ مزدوج)، والحاجز ده بيمنع أي إعادة ترسيخ نظريًا.
  let finalized = false;
  try {
    const out = await runAgentTurnOnHermes({
      sessionId: args.sessionId,
      assistantMessageId: args.assistantMessageId,
      userText: args.userText,
      model: args.model,
      modelProvider: args.modelProvider ?? null,
      modelExplicit: args.modelExplicit === true,
      mode: args.mode,
      thinking: args.thinking,
      cookie: args.cookie,
      title: args.title,
      attachments: args.attachments,
      userId: args.userId,
      botPersona: args.botPersona ?? null,
      attachFailures: args.attachFailures,
      fileStageTracker: args.fileStageTracker ?? null,
    });

    // خريطة الجلسة + العنوان من هيرمس
    if (out.hermesStoredSid) {
      await db.chatSession.update({
        where: { id: args.sessionId },
        data: { hermesSid: out.hermesStoredSid },
      }).catch(() => undefined);
    }
    if (out.titleFromHermes) {
      await db.chatSession.update({
        where: { id: args.sessionId },
        data: { title: out.titleFromHermes },
      }).catch(() => undefined);
    }

    if (!out.ok) {
      if (finalized) return null;
      finalized = true;
      // PROMPT3-FINAL — نتيجة إلغاء صريحة (إغلاق WS بعد إيقاف):
      // تُرسَّخ cancelled بحارس الحالة فقط، لا failed أبدًا.
      if (out.error === "cancelled") {
        await pinCancelledGuarded();
        return null;
      }
      // PROMPT3-P1: a cancelled turn must not be re-reported as failed.
      if (await settleAsCancelledIfRequested()) return null;
      // PARITY-B4-FIX (20261002): خطأ المزوّد الميت بيتشرح بالعربي مع
      // الإجراء (استبدال المفتاح/اختيار مزوّد تاني) — الدليل الخام
      // بيتفضل مرفق، وmoaMeta بيسجل النص الأصلي كدليل كامل.
      // LAST100 — ROOT FIX (engine-NULL failures): this branch wrote
      // status failed with NO Message.engine (engine lived only inside
      // moaMeta JSON, which the analysis does not read as attribution),
      // and the error was a generic template. Now: coded error +
      // engine "hermes-agent" on the row itself. The stage comes from
      // turnStarted: session.create/submit never acked = hermes-submit
      // (includes the first-turn-only path), otherwise hermes-stream.
      // An empty out.error (the old 40-char fallback case) now codes
      // as [hermes-stream:unknown] instead of collapsing silently.
      // LAST200 — resolve through the file-stage tracker (a generic
      // Hermes failure after a recorded file-stage failure carries
      // the file stage), and record the executed/requested model on
      // the row itself (previously model lived only in moaMeta, so a
      // default-model failure read as model NULL in analytics).
      const rawHermesErr = out.error ?? "الدور على هيرمس فشل";
      const hermesErrClass = resolveTurnFailure(rawHermesErr, out.turnStarted ? "hermes-stream" : "hermes-submit", args.fileStageTracker ?? null);
      const friendly = codeTurnError(hermesErrClass.stage, hermesErrClass.cls, friendlyTurnError(rawHermesErr, {
        model: args.model,
        provider: args.modelProvider ?? null,
      }));
      failStream(st, friendly);
      const hermesFailWallMs = finishTurn(args.assistantMessageId);
      await db.message.update({
        where: { id: args.assistantMessageId },
        data: {
          ...codedFailureData({ stage: hermesErrClass.stage, cls: hermesErrClass.cls, message: friendly, engine: "hermes-agent", model: out.hermesModel ?? args.model }),
          // WORKER-C — response time on the failed row too.
          ...terminalTimingWithWall(hermesFailWallMs, finalRow?.createdAt ?? null),
          ...consumeStreamTelemetry(args.assistantMessageId, { includeTail: true }),
          // T5 — دليل صادق للموديل/المزوّد المطلوبين وقت الفشل (مثال:
          // رفض المزوّد نفسه — 429 رصيد — بيتسجل مع الطلب الأصلي)
          moaMeta: JSON.stringify({
            engine: "hermes-agent",
            hermesSession: out.hermesStoredSid,
            requestedModel: args.model,
            modelProvider: args.modelProvider ?? null,
            reasoningEffort: out.hermesReasoningEffort, // T6 — المستوى اللي هيرمس اعترف بيه
            error: (out.error ?? "").slice(0, 500),
            // PROMPT3-FINAL — وضع السياق + فشل المرفقات (للتدقيق).
            hermesContextMode: out.hermesContextMode ?? null,
            attachFailures: out.attachFailures?.length ? out.attachFailures : null,
            skillAuto: out.skillAuto ?? null,
            // LAST200 — Hermes-turn record carries the file-stage
            // evidence (markers only) + the machine-readable stage code.
            fileStage: fileStageSummary(args.fileStageTracker ?? null),
            stageCode: `${hermesErrClass.stage}:${hermesErrClass.cls}`,
          }),
        },
      }).catch(() => undefined);
      return null;
    }

    const meta = {
      engine: "hermes-agent",
      hermesSession: out.hermesStoredSid,
      hermesModel: out.hermesModel,
      // T6 — جهد التفكير الفعلي من session.info — دليل أي مستوى
      // تشغيل هيرمس فعلًا للجلسة (UI → route → bridge → session.create)
      reasoningEffort: out.hermesReasoningEffort,
      requestedModel: args.model,
      modelProvider: args.modelProvider ?? null,
      usage: out.usage,
      // T8 — نَص التفكير الخام (بروز) للعرض في الواجهة (كلابس «التفكير»)
      // — Message.thinking بقى مخصص لرقايق الأدوات
      thinking: out.thinking ? out.thinking.slice(0, 8000) : null,
      // POST-B5P3 (§3) — دليل استرداد فجوة القدرة الفعلي (الإشارة/
      // التصنيف/المسارات/نتائج البحث الخارجي الحقيقية) — null لو مفيش
      gapRecovery: out.gapRecovery ?? null,
      // POST-B5P3 (§15) — دليل التحقق الفعلي من النواتج — null لو مفيش
      resultVerification: out.resultVerification ?? null,
      // (IMPL-20261017 · W2-A) صورة الوكلاء الفرعيين لحظة إنجاز الدور —
      // نفس اللي الواجهة شافته حيًا (subagent.*) عشان التاريخ يعرض
      // كارت التفويض بعد إعادة التحميل. null لو الدور مافيهوش تفويض.
      delegation: out.delegation?.tasks?.length ? out.delegation : null,
      // PROMPT3-FINAL — وضع السياق الفعلي + فشل المرفقات.
      hermesContextMode: out.hermesContextMode ?? null,
      attachFailures: out.attachFailures?.length ? out.attachFailures : null,
      skillAuto: out.skillAuto ?? null,
      // LAST200 — file-stage evidence on the success record too, so
      // the next audit can measure stage reach, not just failures.
      fileStage: fileStageSummary(args.fileStageTracker ?? null),
    };
    // T5 — الموديل المنفّذ فعلًا: usage.model (مصدر الحقيقة من هيرمس)
    // → session.info → المطلوب — دليل الاستخدام مش النية.
    const usageModel =
      out.usage && typeof (out.usage as { model?: unknown }).model === "string"
        ? (out.usage as { model?: string }).model ?? null
        : null;
    const executedModel = usageModel ?? out.hermesModel ?? args.model;
    if (finalized) return null;
    finalized = true;
    // PROMPT3-P1: a cancelled turn must not be re-reported as done.
    if (await settleAsCancelledIfRequested()) return null;
    // LAST100 guard SUPERSEDED by LAST200 below: the old rule
    // counted ANY tool event or ANY delegation task as an artifact,
    // so a started-but-unfinished tool, a failed tool, a
    // gap_recover/result_verify scaffolding chip, a read/search
    // completion, or a queued subagent could all mark an empty
    // turn done. The attach-failure notice rule is unchanged: it
    // is appended only after this guard passes, so it can never
    // mask an empty model turn.
    // SESSION-AUDIT 2026-11-16 (P-H4/P-H5): sanitize BEFORE the
    // empty guard, so a reasoning-only / vocative-only reply
    // routes to the existing empty-result failure instead of
    // persisting. (No addressName in scope on this path — the
    // gateway prompt fix H1 supplies the name; this is the
    // deterministic backstop for generic address + reasoning.)
    out.text = sanitizeAssistantOutput(out.text ?? "");
    // LAST200 — DONE-EMPTY GUARD (shared rule, empty-done-guard.ts):
    // done iff real output exists: non-blank text, an attachment on
    // the message, a completed DELIVERY tool, or delegation-complete
    // marker text. Running/failed tool chips, gap_recover /
    // result_verify scaffolding, read/search completions, and bare
    // delegation tasks are NOT output. Attachment count is read
    // only when the text is blank, so normal turns pay nothing.
    // Policy: honest failed, NO automatic retry (see guard module).
    // Failure-write shape (merge of worker A + worker B): model +
    // file-stage record carried in moaMeta alongside the
    // empty-result audit.
    const blankText = !(out.text ?? "").trim();
    let attachmentCount = 0;
    if (blankText) {
      attachmentCount = await db.attachment.count({
        where: { messageId: args.assistantMessageId },
      }).catch(() => 0);
    }
    const hasRealOutput = hasRealTurnOutput({
      text: out.text ?? "",
      toolEvents: out.toolEvents ?? [],
      delegation: { completedDisplayText: out.delegation?.completed?.display_text ?? null },
      attachmentCount,
    });
    if (!hasRealOutput) {
      const emptyErr = codeTurnError("hermes-stream", "empty_result", "الدور خلص من غير ناتج نصي ولا نتيجة أداة — بيتسجل فشل بدل رسالة فاضية");
      failStream(st, emptyErr);
      const hermesEmptyWallMs = finishTurn(args.assistantMessageId);
      const emptyStage = fileStageSummary(args.fileStageTracker ?? null);
      const audit = emptyTurnAudit({
        text: out.text ?? "",
        toolEvents: out.toolEvents ?? [],
        delegation: null,
        attachmentCount,
      });
      await db.message.update({
        where: { id: args.assistantMessageId },
        data: {
          ...codedFailureData({ stage: "hermes-stream", cls: "empty_result", message: emptyErr, engine: "hermes-agent", model: out.hermesModel ?? args.model }),
          // WORKER-C — response time on the failed row too.
          ...terminalTimingWithWall(hermesEmptyWallMs, finalRow?.createdAt ?? null),
          ...consumeStreamTelemetry(args.assistantMessageId, { includeTail: true }),
          moaMeta: JSON.stringify({
            engine: "hermes-agent",
            emptyResultAudit: audit,
            ...(emptyStage ? { fileStage: emptyStage, stageCode: "hermes-stream:empty_result" } : {}),
          }),
        },
      }).catch(() => undefined);
      return null;
    }
    const hermesDoneWallMs = finishTurn(args.assistantMessageId);
    // (WORK-CREDIT-FALLBACK) إشعار التحويل في أول الرد (لو المستخدم مش دافع)
    if (args.freeFallback) {
      out.text = out.text;
      replaceText(st, out.text);
    }
    // PROMPT3-FINAL — فشل مرفق واحد يُبلَّغ للمستخدم في نص الدور
    // الناجح نفسه (فوق حدث SSE أثناء الدور)، لا بصمت ولا بكسر الدور.
    if (out.attachFailures?.length) {
      const { buildAttachFailureNotice } = await import("./hermes-context");
      const notice = buildAttachFailureNotice(out.attachFailures);
      if (notice) {
        out.text = `${out.text}\n\n---\n\n${notice}`;
        replaceText(st, out.text);
      }
    }
    // FLICKER-FIX (2026-11-09): the finalize write is the ONLY durable
    // copy of the completed text — see the retry loop below.
    const doneData = {
        content: out.text,
        status: "done",
        // WORKER-C — response time on the done row too.
        ...terminalTimingWithWall(hermesDoneWallMs, finalRow?.createdAt ?? null),
        ...consumeStreamTelemetry(args.assistantMessageId),
        // PHASE2-CONT (F1 stale-error wart): a done row must carry no
        // error string. The conversation-detail stale-stream recovery
        // can mark this row failed + error while its Hermes turn is
        // still running, and a late completion then flips status to
        // done + content while Prisma leaves the old error untouched
        // (an omitted field is never cleared). Clearing here is safe
        // precisely because this branch IS the definitive supersession:
        // it runs only after the cancel guards pass and the DONE-EMPTY
        // guard passes (non-empty text or a real artifact), and every
        // genuine failure writes through the separate failed branches
        // below — never through this branch — so no real error is
        // hidden. No status guard is added: which terminal state wins
        // a cross-invocation race is unchanged; this only makes the
        // winning done row self-consistent.
        error: null,
        engine: "hermes-agent",
        model: executedModel,
        // T8 — رقايق الأدوات بنفس عقد الواجهة بالظبط: JSON مصفوفة
        // [{tool,status,labelAr,detail}] → التاريخ بيعرض الرقايق
        // (الواجهة بتحلل Message.thinking كده)؛ null لو مفيش أدوات
        thinking: out.toolEvents.length ? JSON.stringify(out.toolEvents) : null,
        moaMeta: JSON.stringify(meta),
      };
    // FLICKER-FIX (2026-11-09): on 2026-11-08 ~23:12 UTC a DB lock storm
    // (SQLITE_BUSY "database is locked" + P1008 socket timeouts) made
    // this write fail and the .catch(()=>undefined) swallowed it — the
    // buffer still broadcast done, so the client flapped done↔streaming
    // until the row was healed to failed and the text was lost. Retry a
    // wedged DB and log loudly on final failure; never swallow silently.
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        await db.message.update({ where: { id: args.assistantMessageId }, data: doneData });
        break;
      } catch (err) {
        if (attempt === 5) {
          console.error("[hermes-agent] DONE finalize failed after 5 attempts", {
            messageId: args.assistantMessageId,
            error: String((err as Error)?.message ?? err).slice(0, 200),
          });
        } else {
          await new Promise((r) => setTimeout(r, 300 * attempt));
        }
      }
    }
    finishStream(st);
    return out;
  } catch (err) {
    if (finalized) return null; // T7 — الإنجاز حصل خلاص — مفيش فشل إضافي
    finalized = true;
    // PROMPT3-FINAL — إلغاء وصل كاستثناء: cancelled بحارس، لا failed.
    const msg0 = (err as Error).message || "";
    if (msg0 === "cancelled") {
      await pinCancelledGuarded();
      return null;
    }
    // PROMPT3-P1: a cancelled turn must not be re-reported as failed.
    if (await settleAsCancelledIfRequested()) return null;
    // LAST100 — coded error + engine attribution (same root cause as
    // the !ok branch above; the bridge throw used to write failed
    // with neither).
    // LAST200 — resolve through the file-stage tracker + record the
    // requested model (same shape as the !ok branch).
    const rawBridgeErr = (err as Error).message || "خطأ غير متوقع في جسر هيرمس";
    const bridgeErrClass = resolveTurnFailure(rawBridgeErr, "hermes-stream", args.fileStageTracker ?? null);
    const msg = codeTurnError(bridgeErrClass.stage, bridgeErrClass.cls, rawBridgeErr);
    failStream(st, msg);
    const hermesBridgeWallMs = finishTurn(args.assistantMessageId);
    const bridgeStage = fileStageSummary(args.fileStageTracker ?? null);
    await db.message.update({
      where: { id: args.assistantMessageId },
      data: {
        ...codedFailureData({ stage: bridgeErrClass.stage, cls: bridgeErrClass.cls, message: msg, engine: "hermes-agent", model: args.model }),
        ...(bridgeStage ? { moaMeta: JSON.stringify({ fileStage: bridgeStage, stageCode: `${bridgeErrClass.stage}:${bridgeErrClass.cls}` }) } : {}),
        // WORKER-C — response time on the failed row too.
        ...terminalTimingWithWall(hermesBridgeWallMs, finalRow?.createdAt ?? null),
        ...consumeStreamTelemetry(args.assistantMessageId, { includeTail: true }),
      },
    }).catch(() => undefined);
    return null;
  }
}

// RC6 — غلاف منع تكرار الإرسال (انظر INFLIGHT_HERMES_TURNS أعلاه):
// استدعاء متزامن ثانٍ لنفس رسالة المساعد ينتظر المحاولة القائمة بدل
// تقديم دور مكرر. يُمسح المفتاح عند انتهاء المحاولة (نجاح/فشل/إلغاء)
// فلا يمنع إعادة إرسال لاحقة شرعية لنفس الرسالة.
export async function generateAndPersistViaHermes(
  args: Parameters<typeof generateAndPersistViaHermesInner>[0],
): Promise<TurnOutcome | null> {
  const key = args.assistantMessageId;
  const existing = INFLIGHT_HERMES_TURNS.get(key);
  if (existing) {
    console.log("[RC6] duplicate turn invocation deduped", { assistantMessageId: key });
    return existing;
  }
  const p = generateAndPersistViaHermesInner(args);
  INFLIGHT_HERMES_TURNS.set(key, p);
  try {
    return await p;
  } finally {
    if (INFLIGHT_HERMES_TURNS.get(key) === p) INFLIGHT_HERMES_TURNS.delete(key);
  }
}
