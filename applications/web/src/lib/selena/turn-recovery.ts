// ═══════════════════════════════════════════════════════════════════
// Turn Recovery — شفاء الدورات المقطوعة (إصلاح «توقف الـAgent» الجذري):
// الدور بيتنفذ detached على السيرفر (void generateAndPersist) — لو
// الخدمة اترستارتت أو العملية اتقتلت والدور شغال، الرسالة بتفضل
// status="streaming" في الداتابيز للأبد، وكان مسار /chat بيرفض أي
// رسالة جديدة بـ409 «فيه رد لسه بيولد» → المحادثة تتقفل نهائيًا
// والوكيل «يتوقف تمامًا» — والمستخدم لما يقوله «كمل» مفيش استجابة.
//
// الحل: أي رسالة streaming بدون stream حي في الذاكرة (أو ساكتة أكتر
// من 5 دقايق) = الدور مات مع العملية → بيتعلم "failed" بملاحظة
// استرداد واضحة، والمحادثة بترجع تقبل رسائل فورًا. السياق محفوظ
// خلاص في الداتابيز فـ«كمّلي» بيكمل من آخر نقطة فعلًا.
//
// ── R1 (restart-churn fix, candidate) ───────────────────────────────
// المشكلة اللي بيحلها R1: الجيتواي كان بيتعملها restart 15–29 مرة/يوم
// (نوفمبر 5–10)، والـdrain بتاع الإيقاف كان 0 ثانية — الدور الحي كان
// بيموت مع العملية، وبعد 120 ثانية healStuckStreams كان بيفشّل الصف.
// ده هو سبب 88 من 171 صف خطأ (F1).
//
// R1 بيضيف ساقين:
//  (أ) الجيتواي دلوقتي بيكتب سجل انقطاع دائم لكل دور ميقدرش يخلّص
//      قبل انتهاء نافذة الإيقاف (gateway-interrupted-turns.jsonl —
//      شوف candidate/gateway/restart_drain_v2.py)،
//  (ب) هنا: الصف اللي ليه سجل انقطاع حيّ مبيتفشّلش أبدًا ومبيحرقش
//      محاولة استرجاع طول ما الجيتواي لسه واقع — الاسترجاع بيستنى
//      جيل جيتواي صحي (heartbeat طازج) وبيتعمل مرة واحدة بس.
// القاعدة الجديدة: سجل انقطاع حيّ = الدور «هيُسترجع» مش «ميت».
//
// المطابقة بمفتاح الجلسة (M3): الجيتواي مش بيحمل web Message.id
// أبدًا (prompt.submit بيبعت session_id=hermesSid بس، و
// inbound_message_id بتاع الجيتواي هو id المنصة مش id صف الويب) —
// فالسجل بيتطابق على session_key عن طريق ChatSession.hermesSid
// (467 من 479 قيمة حيّة بتطابق sessions.id في state.db). المطابقة
// على message_id لسه موجودة كاحتياطي لو الجيتواي وصّلها يومًا ما.
//
// حد الشفاء والجيتواي واقع (M4): الصف اللي ملوش سجل حيّ بيتفشّل
// بعد 24 ساعة حتى لو الجيتواي مرجعش — جيتواي ميرجعش أبدًا مينفعش
// يعلّق المحادثات للأبد. الصف اللي ليه سجل حيّ محمي لحد ما السجل
// يبقى بايت (24 ساعة برضه)، وبعدها بيرجع للمسار العادي.
//
// M7: الحماية دي للقابل للاسترجاع بس — مش لأي سجل حيّ. قبل M7،
// الصف اللي ليه سجل حيّ كان بيتفشّل أول ما resume_after يعدّي
// والجيتواي يبقى صحي، حتى لو السجل لسه قابل للاسترجاع (count 1،
// محاولات باقية) — والـchat routes بتنادي heal من غير recover،
// فرسالة مستخدم في النافذة بين resume_after ونبضة الـsweep الجاية
// (30 ثانية) كانت بتقتل الدور اللي R1 موجود عشانه. دلوقتي: سجل
// حيّ قابل للاسترجاع (interrupt_count < 3 AND فيه parentMessageId
// AND waitCount < MAX_INTERRUPT_RESUMES) بيحمي الصف لحد ما السجل
// يبقى بايت؛ السجل المستنفد بس (count >= 3 OR waitCount >= 2 OR
// مفيش parentMessageId) بيتفشّل — الاسترجاع مينفعش يعمله أبدًا.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import { getStream, createStream } from "./buffer";
import { hasPendingDelegation } from "./recovery-guards"; // D-gemini-429
import { promises as fs } from "fs";
import path from "path";
// TRACK-C-20261118 — recovery-activity registry (never heal/resume a
// turn whose T7 recovery loop is running), timeout policy (recovery
// error text + late window), late-final row picker, named fetch.
import { isRecoveryActive } from "./recovery-active";
import { LATE_RECOVERY_MAX_AGE_MS, RECOVERY_TIMEOUT_ERROR } from "./timeout-policy";
import { selectLateFinalRow } from "./late-final-row";
import { fetchWithNamedTimeout } from "./fetch-timeout";
import { terminalTimingFields } from "./cancel-reason";
// LAST100 — stuck-stream healing is a turn-failure write path too.

const STALE_STREAM_MS = 5 * 60 * 1000; // ساكت 5 دقايق = ميت (أدوات الترمنال 60ث + تفكير عميق)

// P0GATE-2E (applied Phase 3): لا تعالج أي دور قبل أن يمر عليه 120 ثانية — نفس أرضية مسار
// تفاصيل المحادثة. بلا أرضية، أي نسخة ثانية من سيلينا تشارك نفس الداتابيز
// تعلّم أدوار النسخة الأولى الحية "failed" خلال نبضة واحدة (30 ثانية)،
// لأن البفر الحي موجود في ذاكرة النسخة الأخرى فقط، لا هنا.
// Tradeoff accepted: genuine stuck-turn healing is delayed by up to 2 min;
// live-turn false marking is eliminated. Production is single-process, so
// this is dormant there — but it is exactly the F1 wart inflicted on
// healthy turns by any multi-instance deployment.
const HEAL_MIN_AGE_MS = 120_000;

// ── R1: سجلات الانقطاع + صحة الجيتواي (قراءة ملفات فقط — بلا endpoint جديد) ──
// الجيتواي والويب على نفس الهوست، فالويب بيقرأ الملفات دي مباشرة.
// HERMES_HOME ممكن تتظبط من البيئة؛ الافتراضي هو مسار السيرفر الحي.
const HERMES_HOME = process.env.HERMES_HOME || "/home/selena/.hermes";
const INTERRUPT_RECORDS_FILE = path.join(HERMES_HOME, "logs", "gateway-interrupted-turns.jsonl");
const GATEWAY_HEARTBEAT_FILE = path.join(HERMES_HOME, "state", "gateway.heartbeat");
// الـheartbeat بيتكتب كل 30 ثانية من loop task؛ أطزج من 90 ثانية = جيل حي.
// (3× الفاصل — نفس منطق الـwatchdog بتاع الجيتواي.)
const HEARTBEAT_FRESH_MS = 90_000;
// سجل انقطاع أقدم من كده يعتبر بايت — الصف بيرجع للمسار العادي
// (استرجاع بمحاولاته، وبعدها شفاء صريح). بيمنع صف معلّق للأبد.
const INTERRUPT_RECORD_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// M4: والجيتواي واقع، صف streaming ملوش سجل انقطاع حيّ بيتفشّل
// بعد المدة دي — نفس الـ24 ساعة بتاعة السجل، عشان الساقين ليهم
// نفس الحد. صف أصغر من كده بيستنى الجيتواي يرجع (ممكن يكون دور
// مقطوع بيستنى استرجاع). اختيار 24 ساعة مش اعتباطي: بيساوي عمر
// السجل الأقصى، فأي صف محمي بسجل ليه نهاية معروفة برضه.
const HEAL_MAX_AGE_WHILE_GATEWAY_DOWN_MS = 24 * 60 * 60 * 1000;
// m12: سجل الانقطاع ملوش rotation — اقرأ آخر 256KB بس (وآخر
// 5000 سطر جواها)، عشان الـsweep ميتقلش مع شهور الـchurn.
const INTERRUPT_RECORD_TAIL_BYTES = 256 * 1024;
const MAX_INTERRUPT_RECORD_LINES = 5000;
// أقصى محاولات استرجاع للدور الواحد (P2، موجود من الأول). M7
// بيستخدمه في healStuckStreams برضه: الصف اللي محاولاته خلصت
// (waitCount >= 2) سجله مستنفد وبيتفشّل بدل ما يتحمي.
const MAX_INTERRUPT_RESUMES = 2;

type InterruptRecord = {
  session_key: string;
  turn_token: string;
  message_id: string;
  started_at: number;
  interrupted_at: number;
  generation_pid: number;
  reason: string;
  resume_after: number; // epoch seconds — متسترجعش قبلها
  interrupt_count: number;
};

/** اقرأ سجلات الانقطاع (best-effort — ملف مش موجود = مفيش سجلات).
 *  m12: اقرأ آخر 256KB بس من الملف (أول سطر مقصوص بيتساب)، وآخر
 *  5000 سطر جواها — الملف ملوش rotation، والـsweep مينفعش يقرأ
 *  ملف بيكبر للأبد كل مرة. */
async function readInterruptRecords(): Promise<InterruptRecord[]> {
  let text: string;
  try {
    const handle = await fs.open(INTERRUPT_RECORDS_FILE, "r");
    try {
      const st = await handle.stat();
      const start = Math.max(0, st.size - INTERRUPT_RECORD_TAIL_BYTES);
      const buf = Buffer.alloc(st.size - start);
      await handle.read(buf, 0, buf.length, start);
      text = buf.toString("utf-8");
      if (start > 0) text = text.slice(text.indexOf("\n") + 1); // سطر مقصوص
    } finally {
      await handle.close();
    }
  } catch {
    return [];
  }
  const out: InterruptRecord[] = [];
  for (const line of text.split("\n").slice(-MAX_INTERRUPT_RECORD_LINES)) {
    const t = line.trim();
    if (!t) continue;
    try {
      const r = JSON.parse(t) as InterruptRecord;
      if (typeof r.session_key === "string" && typeof r.interrupted_at === "number") out.push(r);
    } catch {
      continue; // سطر بايظ — اتخطاه، متكسرش الـsweep
    }
  }
  return out;
}

/** خريطة ChatSession.id → hermesSid للجلسات المطلوبة (M3).
 *  hermesSid هو الربط بين صف الويب وجلسة Hermes (sessions.id في
 *  state.db) — بيه بنطابق سجل الانقطاع على الصف. */
async function hermesSidBySession(sessionIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!sessionIds.length) return map;
  try {
    const rows = await db.chatSession.findMany({
      where: { id: { in: [...new Set(sessionIds)] } },
      select: { id: true, hermesSid: true },
    });
    for (const r of rows) if (r.hermesSid) map.set(r.id, r.hermesSid);
  } catch {
    // DB مش متاح — الخريطة فاضية، والمطابقة على session_key مش هتشتغل
    // في الـsweep ده (السجلات نفسها لسه بتتحسب في بوابة الجيتواي).
  }
  return map;
}

/** هل فيه جيل جيتواي حي دلوقتي؟ (heartbeat طازج). */
async function isGatewayHealthy(): Promise<boolean> {
  try {
    const st = await fs.stat(GATEWAY_HEARTBEAT_FILE);
    return Date.now() - st.mtimeMs < HEARTBEAT_FRESH_MS;
  } catch {
    return false; // مفيش heartbeat = الجيتواي واقع أو لسه بيبوت
  }
}

// -- SESSION-ERRORS-TIMEOUTS (2026-11-17): heartbeat-stall alert --
// Nov 16, 20:47 + 20:53 (AR timeouts): the gateway process was alive and
// serving others, but its heartbeat file went stale (>90 s) - the R1
// skip lines in the web log were the only trace, and nobody was told.
// The per-session WS drop itself left no close code either (the socket
// went silent - no close frame - so there was nothing to record; the
// 15-min guard fired instead). This check turns a stale heartbeat into
// an alert instead of waiting for user-visible failures.
// Threshold 120 s (mapping section 1c: mtime > 120 s -> alert); the 90 s
// "fresh" bar for isGatewayHealthy is unchanged, and the 15-min
// recovery window is unchanged. Logging is throttled (10 min) so the
// 30 s scheduler sweep cannot spam during a long stall; the RETURN
// value is never throttled (callers/tests always see the live state).
// Called from the scheduler sweep only - healStuckStreams also runs on
// user chat routes, where an alert per message would be noise.
const HEARTBEAT_STALL_MS = 120_000;
const HEARTBEAT_ALERT_MIN_INTERVAL_MS = 10 * 60 * 1000;
let lastHeartbeatStallAlertAt = 0;

export type GatewayHeartbeatStall = {
  stalled: boolean;
  ageMs: number | null; // null = heartbeat file missing entirely
  reason: "fresh" | "stale" | "missing";
};

export async function checkGatewayHeartbeatStall(heartbeatFile: string = GATEWAY_HEARTBEAT_FILE): Promise<GatewayHeartbeatStall> {
  let ageMs: number | null = null;
  try {
    const st = await fs.stat(heartbeatFile);
    ageMs = Date.now() - st.mtimeMs;
  } catch {
    if (Date.now() - lastHeartbeatStallAlertAt >= HEARTBEAT_ALERT_MIN_INTERVAL_MS) {
      lastHeartbeatStallAlertAt = Date.now();
      console.error("[turn-recovery][HEARTBEAT-STALL] gateway heartbeat file missing - gateway not writing heartbeats; check journalctl -u hermes-gateway", {
        stalled: true, ageMs: null, reason: "missing",
      });
    }
    return { stalled: true, ageMs: null, reason: "missing" };
  }
  if (ageMs <= HEARTBEAT_STALL_MS) return { stalled: false, ageMs, reason: "fresh" };
  if (Date.now() - lastHeartbeatStallAlertAt >= HEARTBEAT_ALERT_MIN_INTERVAL_MS) {
    lastHeartbeatStallAlertAt = Date.now();
    console.error("[turn-recovery][HEARTBEAT-STALL] gateway heartbeat stale - gateway event loop may be stalled while WS turns still run; check journalctl -u hermes-gateway", {
      ageMs,
      thresholdMs: HEARTBEAT_STALL_MS,
    });
  }
  return { stalled: true, ageMs, reason: "stale" };
}

/** سجل الانقطاع المطابق لصف ويب معيّن، لو موجود ولسه صالح.
 *  المطابقة الأساسية على session_key عن طريق hermesSid بتاع الجلسة
 *  (M3 — الجيتواي مش بيحمل web Message.id)؛ المطابقة على message_id
 *  احتياطي بس، لو سجل جه فيه message_id حقيقي يومًا ما. */
function recordFor(
  records: InterruptRecord[],
  messageId: string,
  hermesSid: string | null,
): InterruptRecord | null {
  const now = Date.now();
  const live = (r: InterruptRecord) =>
    now - r.interrupted_at * 1000 <= INTERRUPT_RECORD_MAX_AGE_MS;
  if (hermesSid) {
    const r = records.find((x) => x.session_key === hermesSid);
    if (r && live(r)) return r;
  }
  const byMsg = records.find((x) => x.message_id && x.message_id === messageId);
  if (byMsg && live(byMsg)) return byMsg;
  return null;
}

/** هل الرسالة الـstreaming دي لسه شغالة فعلًا في الذاكرة؟ */
function isLive(messageId: string): boolean {
  // TRACK-C-20261118 (D1/D3) — a turn inside its T7 recovery loop is
  // alive on Hermes by definition (the loop exists because the turn is
  // still running there). The heal and the P2 resume must never touch
  // it, even if the buffer went quiet on text: F2's row was healed
  // mid-recovery and its follow-ups got context-free fast replies.
  if (isRecoveryActive(messageId)) return true;
  const st = getStream(messageId);
  if (!st) return false; // مفيش بافر → العملية اللي كانت بتكمل ماتت
  if (st.status !== "streaming") return false;
  return Date.now() - st.updatedAt < STALE_STREAM_MS;
}

/**
 * شفاء الرسائل المعلّقة في جلسة (أو كل الجلسات لو sessionId=null).
 * بترجع عدد الرسائل اللي اتعالجت. آمنة للنداء المتكرر.
 *
 * R1: صف ليه سجل انقطاع حيّ مبيتفشّلش هنا أبدًا — الدور ده «هيُسترجع»
 * مش «ميت»، والاسترجاع مسؤولية recoverInterruptedTurns. بيتفشّل بس
 * لو السجل بايت، أو السجل مستنفد (M7: محاولات الاسترجاع خلصت أو
 * مفيش parentMessageId أو interrupt_count >= 3 — يعني الاسترجاع
 * مينفعش يعمله أبدًا، حتى والجيتواي واقع).
 * M4: والجيتواي واقع، الصف اللي ملوش سجل حيّ بيتفشّل بعد 24 ساعة
 * (HEAL_MAX_AGE_WHILE_GATEWAY_DOWN_MS) — جيتواي ميرجعش أبدًا مينفعش
 * يعلّق المحادثة للأبد. الصف المحمي بسجل حيّ قابل للاسترجاع ليه
 * نهاية برضه: السجل بيبقى بايت بعد 24 ساعة.
 */
export async function healStuckStreams(sessionId?: string): Promise<number> {
  const where = {
    role: "assistant" as const,
    status: "streaming" as const,
    ...(sessionId ? { sessionId } : {}),
  };
  const stuck = await db.message.findMany({ where, select: { id: true, sessionId: true, createdAt: true, engine: true, waitCount: true, parentMessageId: true, moaMeta: true } }).catch(() => [] as { id: string; sessionId: string; createdAt: Date; engine: string | null; waitCount: number; parentMessageId: string | null; moaMeta: string | null }[]);
  const records = await readInterruptRecords();
  const gatewayHealthy = await isGatewayHealthy();
  const sidMap = await hermesSidBySession(stuck.map((m) => m.sessionId));
  let healed = 0;
  for (const m of stuck) {
    if (isLive(m.id)) continue; // لسه شغالة بجد — متلمسهاش
    if (Date.now() - m.createdAt.getTime() < HEAL_MIN_AGE_MS) continue; // لسه صغير — ممكن يكون دور حي في عملية تانية
    // FLICKER-FIX (2026-11-09): the live buffer already finished this
    // turn — its finalize write failed under DB lock, so the row is
    // still streaming with empty content. The buffer is the source of
    // truth: persist the completed text as done instead of failing it.
    // (البفر محلي، فده آمن حتى والجيتواي واقع — عشان كده الفرع ده
    // قبل بوابة الجيتواي.)
    const doneSt = getStream(m.id);
    if (doneSt?.status === "done") {
      const doneText = doneSt.text.split("[[SELENA_META]]")[0].trim();
      if (doneText) {
        await db.message
          .update({
            where: { id: m.id },
            data: { status: "done", content: doneText, error: null, engine: m.engine ?? "hermes-agent" },
          })
          .catch(() => undefined);
        healed += 1;
        continue;
      }
    }
    // D-gemini-429 (2026-11-18, session 805342c9): a streaming row whose
    // moaMeta shows an async delegation still queued/running is NOT an
    // interrupted turn — its Hermes parent completed and the subagent
    // result is still coming (the row stays streaming with no live WS
    // buffer while the delegation runs, e.g. after the user closes the
    // tab). Healing it as failed — or resuming it on the local engine
    // (Gemini free tier) — clobbers a healthy turn with a bogus
    // [provider:quota] failure. Skip while the delegation is young
    // (2h bound in the guard); older rows still heal normally, so a
    // silently-dead delegation fails honestly instead of hanging.
    if (hasPendingDelegation(m.moaMeta, m.createdAt.getTime())) {
      console.log("[turn-recovery][D-gemini-429] skipping heal for delegation-pending turn", { id: m.id });
      continue;
    }
    // R1: سجل انقطاع حيّ = متلمسش الصف قبل resume_after — حتى والجيتواي
    // صحي، الاسترجاع لسه مستني دوره (الجيل الجديد بيبوت). بعد
    // resume_after، recoverInterruptedTurns عنده فرصة يسترجع؛ الصف
    // بيوصل للشفاء الصريح هنا بس لو سجله مستنفد (M7).
    // M4: والجيتواي واقع، السجل الحيّ القابل للاسترجاع بيحمي الصف
    // برضه (الاسترجاع مستنيه) — بس الحماية دي محدودة بعمر السجل
    // (24 ساعة). صف ملوش سجل حيّ بيتفشّل بعد 24 ساعة حتى والجيتواي
    // واقع، عشان جيتواي ميرجعش أبدًا ميعلّقش المحادثة للأبد (409).
    const rec = recordFor(records, m.id, sidMap.get(m.sessionId) ?? null);
    if (rec && Date.now() / 1000 < rec.resume_after) {
      console.log("[turn-recovery][R1] skipping heal for interrupted turn (before resume_after)", {
        id: m.id, resumeAfter: rec.resume_after, interruptCount: rec.interrupt_count,
      });
      continue;
    }
    // M7: سجل حيّ قابل للاسترجاع = متلمسش الصف لحد ما السجل يبقى
    // بايت (24 ساعة، recordFor بيرجّع null بعدها فالصف بيرجع
    // للمسار العادي). القابل للاسترجاع = interrupt_count < 3 AND
    // فيه parentMessageId (الاسترجاع بيولّد الرد منها) AND
    // waitCount < MAX_INTERRUPT_RESUMES (محاولة باقية). من غير
    // الشرط ده، الـchat routes (بتنادي heal من غير recover) كانت
    // بتفشّل الدور في النافذة بين resume_after ونبضة الـsweep
    // الجاية (30 ثانية) — حتى والجيتواي صحي. السجل المستنفد بس
    // (count >= 3 OR waitCount >= 2 OR مفيش parentMessageId)
    // بيوصل للشفاء الصريح تحت — الاسترجاع مينفعش يعمله أبدًا،
    // فحمايته (حتى والجيتواي واقع) كانت هتعلّق المحادثة على الفاضي.
    // d3: فرع الـcount >= 3 هنا defence-in-depth بس — في التدفق
    // الحقيقي الـcount مبيوصلش 3 أبدًا (التوكن بيتجدد مع كل resume،
    // وboot recovery بيمسح الـmarker)، والـbackstop الفعّال
    // الـ3-strike هو restart_failure_counts بتاع الجيتواي
    // (session-keyed auto-suspend).
    const resumable =
      rec !== null &&
      rec.interrupt_count < 3 &&
      m.parentMessageId !== null &&
      m.waitCount < MAX_INTERRUPT_RESUMES;
    if (rec && resumable) {
      console.log("[turn-recovery][R1][M7] skipping heal for resumable interrupted turn (live record, attempts left)", {
        id: m.id, interruptCount: rec.interrupt_count, waitCount: m.waitCount,
      });
      continue;
    }
    // M4: والجيتواي واقع وملوش سجل حيّ (السجل المستنفد اتصرف فيه
    // فوق — بيتفشّل — والسجل الحيّ القابل للاسترجاع اتخطى فوق)،
    // الصف الصغير بيستنى الجيتواي يرجع (ممكن يكون دور مقطوع
    // بيستنى استرجاع من غير ما الجيتواي يسجّله).
    if (!rec && !gatewayHealthy && Date.now() - m.createdAt.getTime() <= HEAL_MAX_AGE_WHILE_GATEWAY_DOWN_MS) {
      console.log("[turn-recovery][R1] gateway down (no fresh heartbeat) — skipping heal for young row without a live record", {
        id: m.id,
      });
      continue;
    }
    // Measurement (was the [recovery:unknown] code on the row): the
    // code now lives in the server log only, never in the UI.
    console.error("[turn-recovery] healed stuck stream as failed (recovery:unknown)", { id: m.id });
    // LAST200 — this write used to leave Message.engine NULL, which is
    // exactly how stuck-turn failures fed the engine-NULL count. The
    // executing engine of a dead turn is unknowable, so it is recorded
    // explicitly as "unknown" (never a real engine name) when the row
    // does not already carry one — explicit unknown, not missing data.
    await db.message
      .update({
        where: { id: m.id },
        data: {
          status: "failed",
          // FLICKER-FIX (2026-11-09): plain Arabic only — no
          // [recovery:unknown] code, no "restart" wording, no
          // "type كمّلي" instruction. The code stays in server logs
          // (see the console.error below) for measurement.
          error: "انقطع الاتصال لحظة — جرّب تاني",
          engine: m.engine ?? "unknown",
        },
      })
      .catch(() => undefined);
    healed += 1;
  }
  return healed;
}

// ── TRACK-C-20261118 (D3): late delivery ────────────────────────────
// F2: the server turn finished 8.8 min AFTER the client's recovery
// window gave up, and its final text sat in Hermes session messages,
// undelivered. When the user comes back and sends the next message in
// that session (the recovery error itself tells them to reopen / retry),
// the chat route calls this with the request cookie: for each row in
// this session that failed with RECOVERY_TIMEOUT_ERROR and is
// younger than LATE_RECOVERY_MAX_AGE_MS, poll Hermes for the turn's
// final row and, if it exists now, flip the failed row to done with
// the recovered text — the same semantics as in-turn recovery
// succeeding, just later. Read-only on Hermes (one REST GET per row,
// 6 s each, best-effort); one idempotent row update per delivery.
// Never re-submits, never invents text.
// MATCHING (B1 fix, 2026-11-18): the `error` column stores the CODED
// form — the failure-write path (hermes-agent.ts → codeTurnError →
// codedFailureData) prepends `[hermes-stream:timeout] ` before
// storing, so exact equality against the bare text matched ZERO
// current rows. The query matches with `endsWith` instead: it selects
// both the coded rows current live code writes and legacy bare rows
// (pre-LAST100 coding, 2026-10-31). The bare text is 118 chars of
// distinctive Arabic — no other timeout message ends with it (verified
// live 2026-11-18: the only other `[hermes-stream:timeout]` rows are
// `The operation was aborted due to timeout`, 11 rows, none matching).
// The pure form of the same rule is matchesRecoveryTimeoutError in
// timeout-policy.ts (tested in timeout-policy.test.ts).
// Attribution guard: the failed turn's final row must fall inside its
// own window — after its start, before the next gateway turn's start in
// this session. A later gateway turn's final row must never be delivered
// as this turn's reply, and a failed-then-healed turn that finishes on
// the server after the next gateway turn started is a safe miss (its
// final lands outside the window). Phase 1 fast replies do not bound
// the window: they never touch Hermes, so F2's confused Phase 1
// follow-ups don't prevent the real guide from arriving.
const DASH_BASE = () => process.env.SELENA_API_BASE || "http://127.0.0.1:8000";

export async function deliverLateRecoveredTurns(sessionId: string, cookie: string): Promise<number> {
  const cutoff = new Date(Date.now() - LATE_RECOVERY_MAX_AGE_MS);
  const failed = await db.message
    .findMany({
      where: {
        sessionId,
        role: "assistant",
        status: "failed",
        error: { endsWith: RECOVERY_TIMEOUT_ERROR },
        createdAt: { gte: cutoff },
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, createdAt: true },
    })
    .catch(() => [] as { id: string; createdAt: Date }[]);
  if (!failed.length) return 0;
  const session = await db.chatSession
    .findUnique({ where: { id: sessionId }, select: { hermesSid: true } })
    .catch(() => null);
  const sid = session?.hermesSid ?? null;
  if (!sid) return 0;
  let delivered = 0;
  for (const row of failed) {
    try {
      // Upper bound of this turn's window: the next gateway turn's
      // start in this session (engine "hermes-agent"), if any.
      const nextGateway = await db.message
        .findFirst({
          where: {
            sessionId,
            role: "assistant",
            engine: "hermes-agent",
            createdAt: { gt: row.createdAt },
          },
          orderBy: { createdAt: "asc" },
          select: { createdAt: true },
        })
        .catch(() => null);
      const endEpoch = nextGateway ? nextGateway.createdAt.getTime() / 1000 : null;
      const res = await fetchWithNamedTimeout(
        "late-recovery-messages",
        `${DASH_BASE()}/api/sessions/${encodeURIComponent(sid)}/messages?order=latest&limit=10`,
        { headers: { ...(cookie ? { cookie } : {}) } },
        6_000,
      ).catch(() => null);
      if (!res || !res.ok) continue;
      const j = (await res.json().catch(() => null)) as { messages?: unknown[] } | null;
      const msgs = Array.isArray(j?.messages) ? j!.messages! : [];
      const turnStartEpoch = row.createdAt.getTime() / 1000;
      const hit = selectLateFinalRow(msgs, turnStartEpoch, endEpoch);
      if (!hit) continue;
      const now = new Date();
      const t = terminalTimingFields(row.createdAt, now);
      await db.message
        .update({
          where: { id: row.id },
          data: {
            status: "done",
            content: hit.content,
            error: null,
            completedAt: t.completedAt,
            responseMs: t.responseMs,
          },
        })
        .catch(() => undefined);
      console.log("[turn-recovery][late] delivered late final for recovery-timeout row", { id: row.id });
      delivered += 1;
    } catch {
      // One row's failure never blocks the rest — next message retries.
      continue;
    }
  }
  return delivered;
}

// ── P2: استرجاع الدورات المقطوعة بإعادة التشغيل ──────────────────────
// A streaming assistant row with no live buffer + age > HEAL_MIN_AGE_MS
// means its process died mid-turn (restart/OOM/crash). Instead of only
// failing it (old behavior — user had to press Retry), claim it
// (atomic waitCount increment, capped) and re-run the generation on
// the SAME row via engine.resumeInterruptedTurn. Called from the
// scheduler sweep and at boot — same pattern as V29/V30 waiting
// recovery. Runs detached: the claim + buffer creation are awaited
// (fast), the long generation is fire-and-forget. A row whose attempts
// are exhausted falls through to healStuckStreams → failed, honestly.
//
// R1: متجرِّبش استرجاع والجيتواي واقع — كل محاولة فاشلة كانت بتحرق
// من الحد (2) وتسيب الصف يتفشّل. دلوقتي: لو فيه سجل انقطاع، استنى
// resume_after + heartbeat طازج. لو مفيش سجل (دور مات من غير ما
// الجيتواي يسجّله — زي قتل compute_host من الداشبورد)، جرّب زي قبل
// كده بس بشرط الجيتواي يكون صحي — الاسترجاع نفسه محتاج جيتواي حي.
// (MAX_INTERRUPT_RESUMES معرّف فوق مع باقي ثوابت R1 — M7 بيستخدمه
// في healStuckStreams برضه.)

export async function recoverInterruptedTurns(): Promise<number> {
  const stuck = await db.message
    .findMany({
      where: { role: "assistant", status: "streaming" },
      select: { id: true, sessionId: true, createdAt: true, waitCount: true, parentMessageId: true, moaMeta: true },
    })
    .catch(
      () =>
        [] as {
          id: string;
          sessionId: string;
          createdAt: Date;
          waitCount: number;
          parentMessageId: string | null;
          moaMeta: string | null;
        }[]
    );
  const records = await readInterruptRecords();
  const gatewayHealthy = await isGatewayHealthy();
  const sidMap = await hermesSidBySession(stuck.map((m) => m.sessionId));
  let resumed = 0;
  for (const m of stuck) {
    if (isLive(m.id)) continue; // لسه شغالة بجد — متلمسهاش
    if (Date.now() - m.createdAt.getTime() < HEAL_MIN_AGE_MS) continue; // لسه صغير — ممكن يكون دور حي في عملية تانية
    if (!m.parentMessageId) continue; // مفيش رسالة مستخدم يُعاد توليد الرد منها — الشفاء العادي يفشلها
    // D-gemini-429 (2026-11-18, session 805342c9): same guard as the
    // heal below — a delegation-pending row is a healthy turn awaiting
    // its subagent, not an interrupted one. Resuming it locally burns
    // one of the 2 resume attempts AND re-runs the whole turn on the
    // local engine, whose Gemini free tier was exhausted → the healthy
    // row was overwritten as failed [provider:quota].
    if (hasPendingDelegation(m.moaMeta, m.createdAt.getTime())) {
      console.log("[turn-recovery][D-gemini-429] skipping resume for delegation-pending turn", { id: m.id });
      continue;
    }
    // R1: سجل انقطاع = استنى دوره. متستهلكش محاولة قبل resume_after،
    // ومتستهلكش محاولة والجيتواي واقع (الاسترجاع هيفشل حتمًا).
    // المطابقة على session_key عن طريق hermesSid (M3).
    const rec = recordFor(records, m.id, sidMap.get(m.sessionId) ?? null);
    const nowSec = Date.now() / 1000;
    if (rec) {
      if (nowSec < rec.resume_after) continue; // لسه بدري — الجيل الجديد بيبوت
      // d3: فرع الـcount >= 3 ده defence-in-depth بس، مش الـbackstop
      // الفعّال — في التدفق الحقيقي الـcount مبيوصلش 3 أبدًا (توكن
      // الدور بيتجدد مع كل resume: mark_turn_active، وboot recovery
      // بيمسح الـmarker)، فكل انقطاع لنفس الدور المنطقي بيتكتب count 1.
      // الـ3-strike الفعّال هو restart_failure_counts بتاع الجيتواي
      // (session-keyed auto-suspend، run_shutdown.py). من غير إعادة
      // تصميم للعدّ — الفرع ده بيتساب زي ما هو كحماية احتياطية.
      if (rec.interrupt_count >= 3) continue; // الجيتواي علّق الجلسة — الشفاء الصريح هيتصرف
    }
    if (!gatewayHealthy) continue; // الجيتواي واقع — الاسترجاع دلوقتي هيحرق محاولة على الفاضي
    // Claim ذري: زوّد عدّاد المحاولات — لو صف تاني سبقك، تخطّى.
    const claimed = await db.message
      .updateMany({
        where: { id: m.id, status: "streaming", waitCount: { lt: MAX_INTERRUPT_RESUMES } },
        data: { waitCount: { increment: 1 } },
      })
      .catch(() => ({ count: 0 }));
    if (claimed.count !== 1) continue; // خلصت المحاولات — الشفاء العادي يفشلها
    // البفر بيتعمل هنا فورًا (قبل أي await طويل) عشان شفاء الـstreaming
    // في نفس النبضة يشوف الدور حي ويتخطاه.
    let st = getStream(m.id);
    if (!st) st = createStream(m.id, m.sessionId);
    st.text = "";
    st.full = "";
    const { resumeInterruptedTurn } = await import("./engine");
    void resumeInterruptedTurn(m.id).catch((e) => {
      console.error("[P2-interrupt] فشل استكمال الدور المقطوع:", (e as Error)?.message ?? e);
    });
    resumed += 1;
  }
  return resumed;
}
