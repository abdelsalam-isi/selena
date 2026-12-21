// ═══════════════════════════════════════════════════════════════════
// عميل واجهة سيلينا — typed fetch wrapper + SSE subscriptions
// كل النداءات تحت /selena/api (العقد الكامل في FRONTEND-SPEC §10)
// ═══════════════════════════════════════════════════════════════════
import type { PlatformUser, RosterModel } from "./types";
import {
  hermesStatusText,
  hermesToolEventRecord,
  normalizeDelegationSnapshot,
  type DelegationState,
  type SubagentSseEvent,
} from "./hermes-tool-labels";
import {
  normalizeSupervisorChild,
  normalizeSupervisorEvent,
  normalizeSupervisorResult,
  normalizeSupervisorRun,
  normalizeSupervisorTokens,
  type SupervisorChild,
  type SupervisorChildResult,
  type SupervisorEventRow,
  type SupervisorRun,
  type SupervisorTokens,
} from "./supervisor-tasks";

const BASE = "/selena/api";

export const IS_PROD_BACKEND = process.env.NEXT_PUBLIC_SELENA_BACKEND === "prod";

// ─── errors ───────────────────────────────────────────────────────
export class SelenaApiError extends Error {
  code: number;
  status: number;
  // PROMPT3-FINAL — نوع الخطأ المصنّف من السيرفر (audio-errors.ts)
  // — حقل إضافي اختياري، لا يغيّر أي عقد قائم (message/code/status كما هي).
  kind?: string;
  constructor(message: string, code = 0, status = 0, kind?: string) {
    super(message);
    this.name = "SelenaApiError";
    this.code = code;
    this.status = status;
    if (kind) this.kind = kind;
  }
}

// ─── shared frontend types (built on the backend contract) ────────
export type RosterEntry = RosterModel & { unlocked: boolean };

export interface ConversationSummary {
  id: string;
  title: string;
  pinned: boolean;
  mode: string; // chat | work | live
  updatedAt: string;
}

export interface ToolEventUi {
  tool: string;
  status: "running" | "done" | "failed";
  labelAr: string;
  detail?: string;
}

export interface UiAttachment {
  name: string;
  mime: string;
  dataUrl?: string;
  fileId?: string;
}

export type MessageStatus = "done" | "streaming" | "waiting" | "failed" | "cancelled" | "queued";

export interface UiUsage {
  input?: number;
  output?: number;
  reasoning?: number;
  total?: number;
  model?: string;
}

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: MessageStatus;
  error?: string;
  model?: string | null;
  createdAt: string;
  attachments: UiAttachment[];
  toolEvents: ToolEventUi[];
  emotion?: string | null;
  // T8 — نَص التفكير الخام (بروز هيرمس): حي من hermes.thinking SSE +
  // مُرسّخ من moaMeta.thinking عبر الـAPI — بيتعرض في كلابس «التفكير»
  thinkingText?: string;
  // T8 — الاستخدام الحقيقي من هيرمس (moaMeta.usage) — سطر ⚡ بعد الرد
  usage?: UiUsage | null;
  // T8 — استرداد النقل: الدور شغال على هيرمس والجسر بناستنى النقل
  recovering?: boolean;
  recoveringAttempt?: number;
  // WORKER-C (last200 §10 item 4) — stall state: true once a stall
  // signal arrived for this still-streaming turn (hermes.stalled from
  // the Hermes watchdog, or the client silence timer). Cleared on the
  // next activity (delta/thinking) or at terminal state. Rendered by
  // StallBanner in message-item.tsx; never set on terminal messages.
  stalled?: boolean;
  stalledSilentS?: number;
  stalledSource?: "hermes" | "client-silence";
  // T8 — نص حالة هيرمس العابر (status.update) — سطر ⏳ أثناء البث
  statusText?: string;
  // TEMP-ERROR-FIX (2026-11-08): الرسالة دي مكررة لدور حي — إشعار
  // هادي مش خطأ أحمر، ومن غير زر إعادة محاولة.
  duplicateOfLiveTurn?: boolean;
  // (IMPL-20261017 · W2-A) حالة الوكلاء الفرعيين (subagent.* عبر جسر
  // هيرمس) — حية من SSE (hermes.subagent) + مُرسّخة من moaMeta.delegation
  // عبر الـAPI: كارت التفويض بيتعرض من هنا.
  delegation?: DelegationState | null;
  // V29-PET — لحظة انتهاء الرد فعليًا (بتتسجل محليًا من SSE عند onDone
  // فقط — مش من السيرفر) عشان حالة البتكس «خلص! 🎉» خلال آخر ٦٠ ثانية
  doneAt?: string;
  // Track 5 — threading: رد المساعد مربوط برسالة المستخدم اللي بدأته
  // (parentMessageId من السيرفر)، ورد المستخدم الصريح على رسالة معينة
  // (replyToMessageId). status "queued" = رسالة مؤجلة في طابور المحادثة.
  parentMessageId?: string | null;
  replyToMessageId?: string | null;
  // MMWAIT-20261115 — حالة الانتظار الحية (بتتحدث من pollQueuedTurn
  // عبر /chat/queue): رقمها في الطابور + منقضي + تقدير تقريبي للبدء.
  // كلها اختيارية — غيابها = الشارة الثابتة القديمة بلا أرقام.
  queuePosition?: number;
  queueElapsedMs?: number;
  queueEtaMs?: number | null;
  // SURVEY-REPLY-TO-CHAT — رسالة رد فريق سيلينا على الاستطلاع: بتظهر
  // في الشات كرسالة عائمة ولها زرار «رد» يرجّع الرد لخيط الاستطلاع.
  surveyReply?: boolean;
}

// EXECUTION-R3: F6 pagination metadata for one conversation load.
export interface ConversationDetail {
  messages: UiMessage[];
  total: number;
  truncated: boolean;
}

export type TaskState =
  | "queued" | "planning" | "executing" | "merging" | "verifying"
  | "done" | "failed" | "cancelled" | "credit";

export interface UiTask {
  id: string;
  prompt: string;
  engine: string | null;
  models: string[];
  status: TaskState;
  rawStatus: string;
  result: string | null;
  createdAt: string;
  doneAt?: string | null;
}

export interface RpcParamInfo {
  name: string;
  type: "string" | "number" | "boolean" | "object" | "array";
  required: boolean;
  descriptionAr: string;
}

export interface RpcMethodInfo {
  name: string;
  labelAr: string;
  group: string;
  icon: string;
  descriptionAr: string;
  params: RpcParamInfo[];
  resultKind: "text" | "json" | "image" | "audio";
}

export interface TaskEngineInfo {
  id: string;
  labelAr: string;
  icon: string;
  descriptionAr: string;
}

export interface Capabilities {
  methods: RpcMethodInfo[];
  capabilities: number;
  taskEngines: TaskEngineInfo[];
  platformPages: number;
  backendMode: "prod" | "preview";
}

export interface PlatformPageInfo {
  id: string;
  labelAr: string;
  icon: string;
  group: "user" | "admin";
  kind: string;
  backend?: { service: string; path: string; method: string };
  localAction?: string;
}

export interface LibraryItem {
  id: string;
  fileId?: string | null; // V28 — الأصل على الـfilesystem (تنزيل موثّق بالملكية)
  type: string;
  name: string;
  origin?: string; // upload | generated | chat | live
  mime?: string | null;
  size?: number | null;
  createdAt: string;
}

export interface SelenaSettings {
  lang: string;
  voice: string;
  chatModel: string | null;
  workModel?: string | null; // موديل شات الشغل (السوبر أدمن بس)
  // T5 — مزوّد هيرمس المختار من كتالوج هيرمس الحقيقي (slug أو null)
  chatModelProvider?: string | null;
  workModelProvider?: string | null;
  workMode?: boolean;
  // PARITY-B4 (§1): تجربة الشات المستخدمة — chat (كامل) | fast (سريع)
  chatKind?: "chat" | "fast";
  thinking?: boolean;
  thinkingLevel?: ThinkingLevel; // V26 — زرار التفكير جوه الصندوق
  theme?: string | null; // FIX-B2 — ثيم الواجهة per-user (كتالوج الثيمات)
}

// ─── T5 — كتالوج هيرمس الحقيقي (GET /selena/api/models) ─────────
export interface HermesCatalogModelUi {
  id: string;
  provider: string; // slug المزوّد
  reasoning: boolean;
  fast: boolean;
  free: boolean;
  priced: { input: string; output: string } | null;
  featured: boolean;
  available: boolean;
  reason?: "provider_unauthenticated" | "plan" | null;
}

export interface HermesCatalogProviderUi {
  slug: string;
  name: string;
  authenticated: boolean;
  isCurrent: boolean;
  count: number;
  models: HermesCatalogModelUi[];
}

export interface HermesCatalogUi {
  fetchedAt: string;
  totalModels: number;
  providers: HermesCatalogProviderUi[];
  current: { model: string | null; provider: string | null };
}

// V26 — مستويات التفكير · PARITY-RESET: القيم الحقيقية الثمانية بتاعة
// هيرمس (agent.reasoning_effort) — none = مقفول، مفيش مستويات مخترعة.
export type ThinkingLevel =
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "ultra";

export const THINKING_LEVELS: readonly ThinkingLevel[] = [
  "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra",
];

// FIX-B2 — ملف من مساحة المستخدم (GET /selena/api/files — ownership-scoped)
export interface MyFileEntry {
  id: string;
  name: string;
  mime: string;
  size: number;
  category: string; // uploads | generated | library | downloads
  origin: string;
  createdAt: string;
  // PROMPT3-FINAL — عقد الملفات الموحّد (إضافي، اختياري للتوافق).
  status?: string;
  ready?: boolean;
  extraction?: string;
  extractionError?: string;
  conversationId?: string;
}

export const THINKING_LEVELS_AR: Record<ThinkingLevel, string> = {
  none: "مطفي",
  minimal: "أدنى",
  low: "خفيف",
  medium: "متوسط",
  high: "عالي",
  xhigh: "أعلى",
  max: "أقصى",
  ultra: "فائق",
};

export interface VoiceOption {
  id: string;
  labelAr: string;
}

// ── V29-PET — بروفايل البتكس في الشات (per-user — نقطة ٤٠) ─────────
export interface PetProfileUi {
  userId: string;
  petId: string;
  petType: string;
  name: string;
  personality: string;
  voice: string; // "" = صوت المستخدم نفسه (voice-settings على السيرفر)
  mood: string;
  state: string;
  enabled: boolean; // «شغّل البتكس في الشات»
  soundEnabled: boolean; // «صوت البتكس» (أصوات قصيرة TTS)
  settings: Record<string, unknown>;
  exists: boolean; // الصف موجود في الداتابيز (المستخدم لمس الإعدادات)
}

// V29-PET — حدث بتكس على خط SSE بتاع الرسالة الشغالة (type:"pet" —
// نفس خط الأحداث — الـTUI يشترك فيه لاحقًا والواجهة تسجّل آخر حالة)
export interface PetSseEvent {
  type: "pet";
  event: string; // PET_STATE_CHANGED | PET_MOOD_CHANGED | PET_SPEAK_START | PET_SPEAK_END
  petId: string;
  userId: string;
  state: string;
  mood?: string;
  text?: string;
  ts: number;
}

// ── مزودين الصوت — موحّدين على هرمس (V36-3: tts من هرمس /api/audio،
// stt/music من OpenRouter بعلامة مصدر لكل قسم) ─
export interface VoiceProviderUi {
  id: string;
  name: string;
  provider: string;
  kind: "tts" | "stt" | "music"; // tts = نطق كلامي · stt = تفريغ · music = غناء/موسيقى
  contextLength: number;
  inputCost: string;
  outputCost: string;
  free: boolean;
  voiceCount: number;
  canSing?: boolean;
  source?: "hermes" | "openrouter"; // V36-3 — مصدر القسم (أمانة العرض)
  available?: boolean; // V36-3 — متاح فعلاً؟ (elevenlabs بلا مفتاح = false)
}

// ── الافتراضيات المثبتة من الأدمن (موديل + صوت لكل اتجاه) ────────
export interface VoiceDefaultsUi {
  tts: string | null;
  ttsVoice: string | null;
  stt: string | null;
  music: string | null;
}

// ── V36-3 — أمانة مصدر الكتالوج الموحد ──
export interface VoiceCatalogSource {
  source: "hermes" | "fallback";
  sections?: { tts?: string; stt?: string; music?: string; voices?: string };
  fallbackReason?: string;
}

// ─── كتالوج OpenRouter + MoA (أمر المالك V24) ─────────────────────
export interface OpenRouterCatalogModel {
  id: string;
  name: string;
  provider: string;
  contextLength: number;
  inputCost: string;
  outputCost: string;
  free: boolean;
  modalities: string[];
  description: string;
}

export interface CustomModelEntry {
  id: string;
  name: string;
  provider: string;
  contextWindow: string;
  inputCost: string;
  outputCost: string;
  tested: boolean;
}

export interface MoaConfigUi {
  enabled: boolean;
  planner: string | null;
  executor: string | null;
  verifier: string | null;
}

// ─── low-level fetch ──────────────────────────────────────────────
async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        ...(init?.body && !(init.body instanceof FormData)
          ? { "Content-Type": "application/json" }
          : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new SelenaApiError("مفيش اتصال بالسيرفر — جرّب تاني", -1, 0);
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const errObj = (data as { error?: { code?: number; message?: string; messageAr?: string; kind?: string } } | null)?.error;
    // CLIENTFIX (2026-11-04) — prefer the server's friendly Arabic sentence
    // (messageAr) when present; fall back to message; never surface a status
    // number to the user (standing no-technical-details rule). Machine
    // fields (code/status/kind) below are UNCHANGED — API contract intact.
    const friendly =
      typeof errObj?.messageAr === "string" && errObj.messageAr
        ? errObj.messageAr
        : typeof errObj?.message === "string" && errObj.message
          ? errObj.message
          : "فشل الطلب — جرّب تاني";
    throw new SelenaApiError(
      friendly,
      typeof errObj?.code === "number" ? errObj.code : res.status,
      res.status,
      typeof errObj?.kind === "string" ? errObj.kind : undefined
    );
  }
  return data as T;
}

// defensive array/object normalizer (backend built in parallel —
// accept both `T[]` and `{key: T[]}` shapes)
function listOf<T>(data: unknown, key: string): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") {
    const v = (data as Record<string, unknown>)[key];
    if (Array.isArray(v)) return v as T[];
    const alt = Object.values(data).find((x) => Array.isArray(x));
    if (alt) return alt as T[];
  }
  return [];
}

// ─── normalizers ──────────────────────────────────────────────────
function normalizeAttachment(a: Record<string, unknown>): UiAttachment {
  const mime = typeof a.mime === "string" ? a.mime : "application/octet-stream";
  const name = typeof a.name === "string" ? a.name : "ملف";
  const fileId = typeof a.fileId === "string" && a.fileId ? a.fileId : undefined;
  let dataUrl: string | undefined;
  if (typeof a.dataUrl === "string" && a.dataUrl) dataUrl = a.dataUrl;
  else if (typeof a.url === "string" && a.url) dataUrl = a.url;
  else if (typeof a.dataBase64 === "string" && a.dataBase64) {
    dataUrl = `data:${mime};base64,${a.dataBase64}`;
  }
  return { name, mime, dataUrl, fileId };
}

function normalizeMessage(m: Record<string, unknown>): UiMessage {
  const role = m.role === "assistant" ? "assistant" : "user";
  const rawStatus = typeof m.status === "string" ? m.status : "done";
  const status: MessageStatus =
    rawStatus === "streaming"
      ? "streaming"
      : rawStatus === "waiting"
        ? "waiting"
        : rawStatus === "cancelled"
          ? "cancelled"
          : rawStatus === "failed"
            ? "failed"
            : rawStatus === "queued"
              ? "queued"
              : "done";
  const toolEvents: ToolEventUi[] = [];
  if (typeof m.thinking === "string" && m.thinking) {
    try {
      const parsed = JSON.parse(m.thinking) as unknown;
      if (Array.isArray(parsed)) {
        for (const ev of parsed) {
          const e = ev as Record<string, unknown>;
          if (e && typeof e.tool === "string" && typeof e.labelAr === "string") {
            toolEvents.push({
              tool: String(e.tool),
              status: (e.status === "running" ? "running" : e.status === "failed" ? "failed" : "done"),
              labelAr: String(e.labelAr),
              detail: typeof e.detail === "string" ? e.detail : undefined,
            });
          }
        }
      }
    } catch {
      // thinking field wasn't a tool-event array — ignore
    }
  }
  // ── تنظيف المحتوى: بلاكات الـmeta والنتائج الخام لأدوات — بيتشالت من العرض ──
  // (صفوف قديمة كانت بتتخزن قبل الفصل + أي تسريب مستقبلي)
  const visible = String(m.content ?? "")
    // meta block: [[SELENA_META]]{...} حتى نهاية السطر/النص
    .replace(/\[\[SELENA_META\]\][^\n]*/g, "")
    // tool-result blocks (raw old format): [[TOOL_RESULT]] (...) حتى حد واضح
    .replace(/\[\[TOOL_RESULT\]\]\s*\([^)]*\)\s*[\s\S]*?(?=\n\n|\n\[\[|$)/g, "")
    .replace(/\[\[TOOL_RESULT\]\][^\n]*/g, "")
    // أسطر الأدوات الخام من البروتوكول
    .replace(/\[\[SELENA_TOOL\]\][^\n]*/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // T8 — الاستخدام الحقيقي من هيرمس (أرقام بحراسة Number()) + نَص
  // التفكير المُرسّخ — من حقول الـAPI الجديدة (usage/thinkingText)
  let usage: UiUsage | null = null;
  const mu = m.usage;
  if (mu && typeof mu === "object" && !Array.isArray(mu)) {
    const num = (v: unknown): number | undefined => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    usage = {
      input: num((mu as Record<string, unknown>).input_tokens) ?? num((mu as Record<string, unknown>).input),
      output: num((mu as Record<string, unknown>).output_tokens) ?? num((mu as Record<string, unknown>).output),
      reasoning:
        num((mu as Record<string, unknown>).reasoning_tokens) ?? num((mu as Record<string, unknown>).reasoning),
      total: num((mu as Record<string, unknown>).total_tokens) ?? num((mu as Record<string, unknown>).total),
      model:
        typeof (mu as Record<string, unknown>).model === "string"
          ? ((mu as Record<string, unknown>).model as string)
          : undefined,
    };
    if (
      usage.input == null &&
      usage.output == null &&
      usage.reasoning == null &&
      usage.total == null
    ) {
      usage = null;
    }
  }
  const thinkingText =
    typeof m.thinkingText === "string" && m.thinkingText ? m.thinkingText : undefined;
  // (IMPL-20261017 · W2-A) ترطيب كارت التفويض من التاريخ (moaMeta.
  // delegation عبر الـAPI) — null لو الرسالة مالهاش وكلاء فرعيين
  const delegation = normalizeDelegationSnapshot(m.delegation);
  return {
    id: typeof m.id === "string" ? m.id : crypto.randomUUID(),
    role,
    content: visible,
    status,
    error: typeof m.error === "string" ? m.error : undefined,
    model: typeof m.model === "string" ? m.model : null,
    createdAt: typeof m.createdAt === "string" ? m.createdAt : new Date().toISOString(),
    attachments: listOf<Record<string, unknown>>(m.attachments, "attachments").map(normalizeAttachment),
    toolEvents,
    emotion: typeof m.emotion === "string" ? m.emotion : null,
    thinkingText,
    usage,
    delegation,
    // Track 5 — threading (نصي حر من السيرفر — IDs فقط، بلا محتوى إضافي)
    parentMessageId: typeof m.parentMessageId === "string" ? m.parentMessageId : null,
    replyToMessageId: typeof m.replyToMessageId === "string" ? m.replyToMessageId : null,
    surveyReply: m.surveyReply === true,
  };
}

export function normalizeTask(t: Record<string, unknown>): UiTask {
  const raw = typeof t.status === "string" ? t.status.toLowerCase() : "running";
  let st: TaskState = "executing";
  if (raw === "done" || raw === "complete" || raw === "completed" || raw === "success") st = "done";
  else if (raw === "failed" || raw === "error") st = "failed";
  else if (raw === "cancelled" || raw === "canceled" || raw === "aborted") st = "cancelled";
  else if (raw === "queued" || raw === "pending" || raw === "waiting") st = "queued";
  else if (raw === "planning") st = "planning";
  else if (raw === "merging" || raw === "merge") st = "merging";
  else if (raw === "verifying" || raw === "review") st = "verifying";
  else if (raw === "credit" || raw === "halted" || raw === "budget") st = "credit";
  let models: string[] = [];
  if (typeof t.models === "string" && t.models) {
    try {
      const p = JSON.parse(t.models) as unknown;
      if (Array.isArray(p)) models = p.map(String);
    } catch {
      // not JSON — ignore
    }
  } else if (Array.isArray(t.models)) {
    models = (t.models as unknown[]).map(String);
  }
  return {
    id: typeof t.id === "string" ? t.id : crypto.randomUUID(),
    prompt: typeof t.prompt === "string" ? t.prompt : typeof t.goal === "string" ? String(t.goal) : "مهمة",
    engine: typeof t.engine === "string" ? t.engine : null,
    models,
    status: st,
    rawStatus: raw,
    result: typeof t.result === "string" ? t.result : typeof t.final === "string" ? String(t.final) : null,
    createdAt: typeof t.createdAt === "string" ? t.createdAt : new Date().toISOString(),
    doneAt: typeof t.doneAt === "string" ? t.doneAt : null,
  };
}

function normalizeCapabilities(data: unknown): Capabilities {
  const d = (data ?? {}) as Record<string, unknown>;
  const methods = listOf<Record<string, unknown>>(d.methods, "methods").map((m) => ({
    name: String(m.name ?? ""),
    labelAr: String(m.labelAr ?? m.name ?? ""),
    group: String(m.group ?? "rpc"),
    icon: typeof m.icon === "string" ? m.icon : "🔧",
    descriptionAr: String(m.descriptionAr ?? ""),
    params: listOf<Record<string, unknown>>(m.params, "params").map((p) => ({
      name: String(p.name ?? ""),
      type: (["string", "number", "boolean", "object", "array"].includes(String(p.type))
        ? String(p.type)
        : "string") as RpcParamInfo["type"],
      required: Boolean(p.required),
      descriptionAr: String(p.descriptionAr ?? ""),
    })),
    resultKind: (["text", "json", "image", "audio"].includes(String(m.resultKind))
      ? String(m.resultKind)
      : "json") as RpcMethodInfo["resultKind"],
  }));
  const engines = listOf<Record<string, unknown>>(d.taskEngines, "taskEngines").map((e) => ({
    id: String(e.id ?? ""),
    labelAr: String(e.labelAr ?? e.id ?? ""),
    icon: typeof e.icon === "string" ? e.icon : "🔧",
    descriptionAr: String(e.descriptionAr ?? ""),
  }));
  return {
    methods,
    capabilities: Number(d.capabilities) || methods.length,
    taskEngines: engines,
    platformPages: Number(d.platformPages) || 0,
    backendMode: d.backendMode === "prod" ? "prod" : "preview",
  };
}

function normalizeSettings(data: unknown): { settings: SelenaSettings; voices: VoiceOption[] } {
  const d = (data ?? {}) as Record<string, unknown>;
  const s = (d.settings ?? d) as Record<string, unknown>;
  const voices = listOf<Record<string, unknown>>(d.voices, "voices").map((v) => ({
    id: String(v.id ?? ""),
    labelAr: String(v.labelAr ?? v.id ?? ""),
  }));
  const level = String(s.thinkingLevel ?? "none");
  const providerSlug = (v: unknown): string | null =>
    typeof v === "string" && /^[a-z0-9-]{1,40}$/.test(v) ? v : null;
  return {
    settings: {
      lang: typeof s.lang === "string" ? s.lang : "ar",
      voice: typeof s.voice === "string" ? s.voice : "tongtong",
      chatModel: typeof s.chatModel === "string" && s.chatModel ? s.chatModel : null,
      workModel: typeof s.workModel === "string" && s.workModel ? s.workModel : null,
      chatModelProvider: providerSlug(s.chatModelProvider),
      workModelProvider: providerSlug(s.workModelProvider),
      workMode: typeof s.workMode === "boolean" ? s.workMode : undefined,
      thinking: Boolean(s.thinking),
      thinkingLevel: (THINKING_LEVELS as string[]).includes(level) ? (level as ThinkingLevel) : "none",
      theme: typeof s.theme === "string" && s.theme ? s.theme.slice(0, 40) : null,
    },
    voices: voices.length
      ? voices
      : [
          { id: "tongtong", labelAr: "صوت سيلينا الأساسي" },
          { id: "xiaochen", labelAr: "صوت هادئ" },
        ],
  };
}

// ─── the API surface ──────────────────────────────────────────────
export const selenaApi = {
  me: () => req<PlatformUser>("/auth/me"),

  logout: () =>
    req<{ ok?: boolean }>("/auth/logout", { method: "POST" }).catch(() => ({ ok: true })),

  models: async (): Promise<{
    roster: RosterEntry[];
    paying: boolean;
    plan: string;
    // T5 — كتالوج هيرمس الحقيقي (null = البوابة مش متاحة — عرض صادق)
    catalog: HermesCatalogUi | null;
  }> => {
    try {
      const data = await req<unknown>("/models");
      const d = (data ?? {}) as Record<string, unknown>;
      const paying = Boolean(d.paying);
      const roster = listOf<Record<string, unknown>>(d.roster, "roster").map((m) => ({
        id: typeof m.id === "string" ? m.id : "",
        key: String(m.key ?? m.id ?? ""),
        name: String(m.name ?? ""),
        provider: String(m.provider ?? ""),
        contextWindow: String(m.contextWindow ?? ""),
        inputCost: String(m.inputCost ?? "—"),
        outputCost: String(m.outputCost ?? "—"),
        roleAr: String(m.roleAr ?? ""),
        must: Boolean(m.must),
        badge: (m.badge === "back" || m.badge === "new" ? m.badge : null) as "back" | "new" | null,
        paidOnly: Boolean(m.paidOnly),
        // الباك-إند بيبعت unlocked محسوبة من الباقة؛ لو سبها نحسبها
        // احنا من paidOnly + paying (الدافعين يفتحوا التشكيلة كلها)
        unlocked:
          typeof m.unlocked === "boolean"
            ? m.unlocked
            : !m.paidOnly || paying,
      }));
      // T5 — كتالوج هيرمس (hermesCatalog:true من الباك-إند بس — لا تزوير)
      let catalog: HermesCatalogUi | null = null;
      if (d.hermesCatalog === true) {
        const cur = (d.current ?? {}) as Record<string, unknown>;
        const providers = listOf<Record<string, unknown>>(d.providers, "providers").map((p) => {
          const models = listOf<Record<string, unknown>>(p.models, "models").map(
            (m): HermesCatalogModelUi => ({
            id: String(m.id ?? ""),
            provider: String(m.provider ?? p.slug ?? ""),
            reasoning: Boolean(m.reasoning),
            fast: Boolean(m.fast),
            free: Boolean(m.free),
            priced:
              m.priced && typeof m.priced === "object"
                ? {
                    input: String((m.priced as Record<string, unknown>).input ?? "—"),
                    output: String((m.priced as Record<string, unknown>).output ?? "—"),
                  }
                : null,
            featured: Boolean(m.featured),
            available: m.available === true,
            reason:
              m.reason === "provider_unauthenticated" || m.reason === "plan"
                ? m.reason
                : null,
          }));
          return {
            slug: String(p.slug ?? ""),
            name: String(p.name ?? p.slug ?? ""),
            authenticated: p.authenticated === true,
            isCurrent: p.isCurrent === true,
            count: Number(p.count ?? models.length) || models.length,
            models,
          };
        });
        if (providers.length) {
          catalog = {
            fetchedAt: String(d.fetchedAt ?? ""),
            totalModels: Number(d.totalModels ?? 0) || 0,
            providers,
            current: {
              model: typeof cur.model === "string" ? cur.model : null,
              provider: typeof cur.provider === "string" ? cur.provider : null,
            },
          };
        }
      }
      return {
        roster,
        paying,
        plan: String(d.plan ?? "free"),
        catalog,
      };
    } catch {
      return { roster: [], paying: false, plan: "free", catalog: null };
    }
  },

  conversations: async (): Promise<ConversationSummary[]> => {
    try {
      const data = await req<unknown>("/conversations");
      return listOf<Record<string, unknown>>(data, "conversations")
        .map((c) => ({
          id: String(c.id ?? ""),
          title: String(c.title ?? "محادثة جديدة"),
          pinned: Boolean(c.pinned),
          mode: String(c.mode ?? "chat"),
          updatedAt: typeof c.updatedAt === "string" ? c.updatedAt : new Date().toISOString(),
        }))
        .filter((c) => c.id)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    } catch {
      return [];
    }
  },

  conversation: async (id: string): Promise<UiMessage[]> => {
    const data = await req<unknown>(`/conversations/${encodeURIComponent(id)}`);
    const d = (data ?? {}) as Record<string, unknown>;
    return listOf<Record<string, unknown>>(d.messages ?? d, "messages").map(normalizeMessage);
  },

  // EXECUTION-R3: same endpoint as conversation(), but keeps the F6
  // pagination metadata (total/truncated) instead of discarding it, so
  // the UI can warn when only the newest messages are shown. The old
  // conversation() is kept unchanged for compatibility; only the store
  // paths that render a conversation use this one. Defensive defaults:
  // unknown total → messages.length (no banner), truncated also derived
  // from total > shown so a missing flag cannot hide a real cut.
  conversationDetail: async (id: string): Promise<ConversationDetail> => {
    const data = await req<unknown>(`/conversations/${encodeURIComponent(id)}`);
    const d = (data ?? {}) as Record<string, unknown>;
    const messages = listOf<Record<string, unknown>>(d.messages ?? d, "messages").map(normalizeMessage);
    const totalRaw = d.total;
    const total =
      typeof totalRaw === "number" && Number.isFinite(totalRaw) ? totalRaw : messages.length;
    const truncated = d.truncated === true || total > messages.length;
    return { messages, total, truncated };
  },

  // V29 — إلغاء مهمة شغالة/منتظرة (زرار الإيقاف جنب الرسالة)
  cancelRun: (messageId: string): Promise<{ result: "cancelled" | "requested"; messageAr: string }> =>
    req<{ result: "cancelled" | "requested"; messageAr: string }>(
      `/chat/${encodeURIComponent(messageId)}/cancel`,
      { method: "POST" }
    ),

  renameConversation: (id: string, title: string) =>
    req<unknown>(`/conversations/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    }),

  pinConversation: (id: string, pinned: boolean) =>
    req<unknown>(`/conversations/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ pinned }),
    }),

  deleteConversation: (id: string) =>
    req<unknown>(`/conversations/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // ── جلسات هيرمس الحقيقية (T2-BUILD-SESSIONS — صفحة «جلساتي») ──
  // فتح جلسة هيرمس كمحادثة سيلينا (مع تعبئة الرسائل)
  sessionsOpen: (id: string): Promise<{ conversationId: string; created: boolean; messageCount?: number }> =>
    req<{ conversationId: string; created: boolean; messageCount?: number }>(
      `/sessions/${encodeURIComponent(id)}/open`,
      { method: "POST" }
    ),

  // تعديل جلسة هيرمس (عنوان/أرشفة/تثبيت) — وكيل عبر سيرفر سيلينا
  sessionPatch: (id: string, body: { title?: string; archived?: boolean; pinned?: boolean }) =>
    req<unknown>(`/sessions/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  // حذف جلسة هيرمس + فك ارتباط المحادثات المحلية (من غير مسحها)
  sessionDelete: (id: string): Promise<{ ok?: boolean; unlinked?: number }> =>
    req<{ ok?: boolean; unlinked?: number }>(`/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),

  // W2-B (تحديث أكتوبر-١٥) — ضغط سياق جلسة هيرمس يدويًا
  // (session.compress عبر الوكيل: رد هرمس زي ما هو — status/lock_held…)
  sessionCompress: (
    id: string,
    body?: { focusTopic?: string }
  ): Promise<{ ok?: boolean; result?: Record<string, unknown> }> =>
    req<{ ok?: boolean; result?: Record<string, unknown> }>("/sessions/compress", {
      method: "POST",
      body: JSON.stringify({
        sessionId: id,
        ...(body?.focusTopic?.trim() ? { focusTopic: body.focusTopic.trim() } : {}),
      }),
    }),

  // ── وكيل القايمة/الرسائل المباشر (T2-FIX-SESSIONS-ROUTES) ──
  // قائمة جلسات هيرمس (snake_case زي ما بترجع البوابة: {sessions,total,…})
  sessionsList: (params?: {
    limit?: number;
    offset?: number;
    order?: "created" | "recent";
    source?: string;
    archived?: "exclude" | "only" | "include";
    q?: string;
  }): Promise<{ sessions?: unknown[]; total?: number; limit?: number; offset?: number }> => {
    const qs = new URLSearchParams();
    const p = params ?? {};
    if (typeof p.limit === "number" && Number.isFinite(p.limit)) qs.set("limit", String(p.limit));
    if (typeof p.offset === "number" && Number.isFinite(p.offset)) qs.set("offset", String(p.offset));
    if (p.order === "recent" || p.order === "created") qs.set("order", p.order);
    if (typeof p.source === "string" && p.source) qs.set("source", p.source);
    if (p.archived === "only" || p.archived === "include" || p.archived === "exclude") {
      qs.set("archived", p.archived);
    }
    if (typeof p.q === "string" && p.q.trim()) qs.set("q", p.q.trim().slice(0, 120));
    const suffix = qs.toString();
    return req<{ sessions?: unknown[]; total?: number; limit?: number; offset?: number }>(
      `/sessions${suffix ? `?${suffix}` : ""}`
    );
  },

  // رسائل جلسة هيرمس (snake_case: {session_id, messages, pagination})
  sessionMessages: (
    id: string,
    params?: { limit?: number; offset?: number; order?: "oldest" | "latest" }
  ): Promise<{ session_id?: string; messages?: unknown[]; pagination?: Record<string, unknown> }> => {
    const qs = new URLSearchParams();
    const p = params ?? {};
    if (typeof p.limit === "number" && Number.isFinite(p.limit)) qs.set("limit", String(p.limit));
    if (typeof p.offset === "number" && Number.isFinite(p.offset)) qs.set("offset", String(p.offset));
    if (p.order === "oldest" || p.order === "latest") qs.set("order", p.order);
    const suffix = qs.toString();
    return req<{ session_id?: string; messages?: unknown[]; pagination?: Record<string, unknown> }>(
      `/sessions/${encodeURIComponent(id)}/messages${suffix ? `?${suffix}` : ""}`
    );
  },

  chat: (body: {
    sessionId?: string | null;
    message: string;
    model?: string | null;
    // T5 — مزوّد هيرمس المختار مع الموديل (كتالوج هيرمس الحقيقي)
    modelProvider?: string | null;
    // PARITY-B4 (§1): ثلاث تجارب — chat (مساعد كامل) | fast (ردود سريعة)
    // | work (شات الشغل بكل القدرات)
    mode?: "chat" | "fast" | "work";
    thinking?: ThinkingLevel;
    attachments?: { name: string; mime: string; dataBase64: string }[];
    // V35 (§8) — ملفات مكتبة مختارة صراحةً: نطاق مهمة المستخدم هو
    // الملفات دي بس (IDs بملكية محققة على السيرفر — مش أسماء).
    fileIds?: string[];
    // Track 5 — رد صريح على رسالة معينة (threading)
    replyToMessageId?: string | null;
  }) =>
    req<{
      messageId: string;
      sessionId?: string;
      // Track 5 — 202 queued: الدور لم يبدأ بعد (طابور المحادثة)
      queued?: boolean;
      queueId?: string;
      queuePosition?: number;
      // MMWAIT-20261115 — id صف رسالة المستخدم المحفوظ عند الإدخال.
      userMessageId?: string | null;
      dependsOn?: string[];
      dependencyReason?: string;
      isFast?: boolean;
      // WELCOME-50 (أمر المالك 2026-10-19): الرسالة دي ترحيبية —
      // بتبقى موجودة بس لما الدور عدّي من رسايل الترحيب (بلا قيود).
      welcome?: { total: number; remaining: number };
    }>("/chat", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // Track 5 — حالة طابور المحادثة (للمتابعة بعد 202 queued + إظهار
  // خطأ التشغيل المؤجل). بلا أي بيانات حساسة — IDs وحالات فقط.
  queueStatus: async (sessionId: string): Promise<{
    items: {
      queueId: string;
      status: string;
      position: number;
      isFast: boolean;
      lastError?: string;
      assistantMessageId?: string;
      // MMWAIT-20261115 — موضع/منقضي/تقدير من السيرفر + id الصف المحفوظ.
      userMessageId?: string | null;
      elapsedMs?: number;
      etaMs?: number | null;
    }[];
  }> => {
    try {
      const data = await req<unknown>(`/chat/queue?sessionId=${encodeURIComponent(sessionId)}`);
      const d = (data ?? {}) as Record<string, unknown>;
      const items = Array.isArray(d.items) ? (d.items as Record<string, unknown>[]) : [];
      return {
        items: items.map((i) => ({
          queueId: String(i.queueId ?? ""),
          status: String(i.status ?? ""),
          position: typeof i.position === "number" ? i.position : 0,
          isFast: Boolean(i.isFast),
          lastError: typeof i.lastError === "string" ? i.lastError : undefined,
          assistantMessageId:
            typeof i.assistantMessageId === "string" ? i.assistantMessageId : undefined,
          userMessageId:
            typeof i.userMessageId === "string" ? i.userMessageId : undefined,
          elapsedMs: typeof i.elapsedMs === "number" ? i.elapsedMs : undefined,
          etaMs: typeof i.etaMs === "number" ? i.etaMs : undefined,
        })),
      };
    } catch {
      return { items: [] };
    }
  },

  // ── الأصوات — الكتالوج الموحد (V36-3: هرمس أولًا) ──
  voices: async (): Promise<{
    providers: { tts: VoiceProviderUi[]; stt: VoiceProviderUi[]; music: VoiceProviderUi[] };
    defaults: VoiceDefaultsUi;
    voices: VoiceOption[];
    provider: { id: string; name: string } | null;
    defaultVoice: string | null;
    source: "hermes" | "fallback";
    sections?: { tts?: string; stt?: string; music?: string; voices?: string };
    fallbackReason?: string;
  }> => {
    const data = await req<unknown>("/voices");
    const d = (data ?? {}) as Record<string, unknown>;
    const p = (d.providers ?? {}) as Record<string, unknown>;
    const mapList = (arr: unknown): VoiceProviderUi[] =>
      listOf<Record<string, unknown>>(arr, "providers").map((m) => ({
        id: String(m.id ?? ""),
        name: String(m.name ?? m.id ?? ""),
        provider: String(m.provider ?? ""),
        kind: m.kind === "tts" ? "tts" : m.kind === "music" ? "music" : "stt",
        contextLength: Number(m.contextLength ?? 0) || 0,
        inputCost: String(m.inputCost ?? "—"),
        outputCost: String(m.outputCost ?? "—"),
        free: Boolean(m.free),
        voiceCount: Number(m.voiceCount ?? 0) || 0,
        canSing: Boolean(m.canSing),
        source: m.source === "hermes" || m.provider === "hermes" ? "hermes" : "openrouter",
        available: typeof m.available === "boolean" ? m.available : undefined,
      }));
    const def = (d.defaults ?? {}) as Record<string, unknown>;
    const list = listOf<Record<string, unknown>>(d.voices, "voices").map((v) => ({
      id: String(v.id ?? ""),
      labelAr: String(v.labelAr ?? v.id ?? ""),
    }));
    const prov = (d.provider ?? null) as Record<string, unknown> | null;
    const sections = (d.sections ?? undefined) as VoiceCatalogSource["sections"] | undefined;
    return {
      providers: { tts: mapList(p.tts), stt: mapList(p.stt), music: mapList(p.music) },
      defaults: {
        tts: typeof def.tts === "string" ? def.tts : null,
        ttsVoice: typeof def.ttsVoice === "string" ? def.ttsVoice : null,
        stt: typeof def.stt === "string" ? def.stt : null,
        music: typeof def.music === "string" ? def.music : null,
      },
      voices: list,
      provider: prov ? { id: String(prov.id ?? ""), name: String(prov.name ?? "") } : null,
      defaultVoice: typeof d.defaultVoice === "string" ? d.defaultVoice : null,
      source: d.source === "hermes" ? "hermes" : "fallback",
      sections,
      fallbackReason: typeof d.fallbackReason === "string" ? d.fallbackReason : undefined,
    };
  },

  voicesFor: async (modelId: string): Promise<VoiceOption[]> => {
    const data = await req<unknown>(`/voices?voicesFor=${encodeURIComponent(modelId)}`);
    const d = (data ?? {}) as Record<string, unknown>;
    return listOf<Record<string, unknown>>(d.voices, "voices").map((v) => ({
      id: String(v.id ?? ""),
      labelAr: String(v.labelAr ?? v.id ?? ""),
    }));
  },

  voiceTest: async (body: {
    text?: string;
    voice?: string;
    model?: string;
    kind?: "tts" | "music";
    style?: string;
  }): Promise<{ audioBase64: string; mime: string; latencyMs?: number; engine?: string; noteAr?: string }> => {
    const data = await req<Record<string, unknown>>("/voices/test", {
      method: "POST",
      body: JSON.stringify(body),
    });
    const e = (data?.error ?? null) as Record<string, unknown> | null;
    if (e && typeof e.message === "string") throw new Error(e.message);
    return {
      audioBase64: typeof data?.audioBase64 === "string" ? data.audioBase64 : "",
      mime: typeof data?.mime === "string" && data.mime ? data.mime : "audio/wav",
      latencyMs: typeof data?.latencyMs === "number" ? data.latencyMs : undefined,
      engine: typeof data?.engine === "string" ? data.engine : undefined,
      noteAr: typeof data?.noteAr === "string" ? data.noteAr : undefined,
    };
  },

  // نطق نص (زرار الصوت تحت الرسائل) — بالصوت المختار
  rpcTts: async (text: string, voice: string): Promise<{ audioBase64: string; mime: string }> => {
    const data = await req<{ audioBase64?: string; mime?: string }>("/tts", {
      method: "POST",
      body: JSON.stringify({ text, voice }),
    });
    return {
      audioBase64: typeof data?.audioBase64 === "string" ? data.audioBase64 : "",
      mime: typeof data?.mime === "string" && data.mime ? data.mime : "audio/wav",
    };
  },

  voiceDefaults: (body: { tts?: string | null; ttsVoice?: string | null; stt?: string | null; music?: string | null }) =>
    req<unknown>("/voices", { method: "POST", body: JSON.stringify(body) }),

  // ── موديلات الفئات (مجانين/مدفوعين/شغل موحد — أمر المالك V26) ──
  planModels: async (): Promise<{ freeUser: string | null; paidUser: string | null; workUser: string | null }> => {
    const data = await req<unknown>("/models/plan-models");
    const d = (data ?? {}) as Record<string, unknown>;
    return {
      freeUser: typeof d.freeUser === "string" && d.freeUser ? d.freeUser : null,
      paidUser: typeof d.paidUser === "string" && d.paidUser ? d.paidUser : null,
      workUser: typeof d.workUser === "string" && d.workUser ? d.workUser : null,
    };
  },

  savePlanModels: (body: { freeUser?: string | null; paidUser?: string | null; workUser?: string | null }) =>
    req<unknown>("/models/plan-models", { method: "POST", body: JSON.stringify(body) }),

  transcribe: async (blob: Blob): Promise<string> => {
    const fd = new FormData();
    fd.append("audio", blob, "voice.webm");
    try {
      const data = await req<{ text?: string }>("/transcribe", { method: "POST", body: fd });
      return typeof data?.text === "string" ? data.text : "";
    } catch (err) {
      // AUDIT-SYNTHESIS: retry as JSON only on a transport failure
      // (SelenaApiError status 0 = no server response). A server error
      // (e.g. provider failure that already consumed quota) must NOT be
      // retried, or one user action consumes quota twice.
      if ((err as SelenaApiError)?.status !== 0) throw err;
      // fallback contract: JSON base64 body
      const b64 = await blobToBase64(blob);
      const data = await req<{ text?: string }>("/transcribe", {
        method: "POST",
        body: JSON.stringify({ audioBase64: b64, mime: blob.type || "audio/webm" }),
      });
      return typeof data?.text === "string" ? data.text : "";
    }
  },

  settings: async (): Promise<{ settings: SelenaSettings; voices: VoiceOption[] }> => {
    try {
      return normalizeSettings(await req<unknown>("/settings"));
    } catch {
      return normalizeSettings(null);
    }
  },

  saveSettings: (patch: Partial<SelenaSettings>) =>
    req<unknown>("/settings", { method: "PATCH", body: JSON.stringify(patch) }),

  // B5-PATCH (٥) — إظهار الصفحات للمستخدمين (سوبر أدمن)
  pageVisibility: async (): Promise<{ hidden: string[]; superadmin: boolean }> => {
    const d = await req<unknown>("/pages-visibility");
    const o = (d ?? {}) as Record<string, unknown>;
    return {
      hidden: Array.isArray(o.hidden)
        ? o.hidden.filter((x): x is string => typeof x === "string")
        : [],
      superadmin: o.superadmin === true,
    };
  },

  setPageHidden: async (pageId: string, hidden: boolean): Promise<{ hidden: string[] }> => {
    const d = await req<unknown>("/pages-visibility", {
      method: "PUT",
      body: JSON.stringify({ pageId, hidden }),
    });
    const o = (d ?? {}) as Record<string, unknown>;
    return {
      hidden: Array.isArray(o.hidden)
        ? o.hidden.filter((x): x is string => typeof x === "string")
        : [],
    };
  },

  // FIX-B2 — إرسال طلب دفع يدوي حقيقي (PaymentOrder) من صفحة الشحن
  submitManualOrder: (body: {
    planId: string;
    cycle: "monthly" | "yearly";
    phone: string;
    senderName: string;
    amount: number;
    proofImage: string; // data URL (png/jpeg/webp)
    transferRef?: string; // SUBFIX-20261117 — رقم عملية فودافون كاش (اختياري)
  }) =>
    req<{ ok?: boolean; orderId?: string; messageAr?: string; mode?: string }>(
      "/subscriptions/submit",
      { method: "POST", body: JSON.stringify(body) }
    ),

  // (UPLOAD-POLICY 2026-10-05 · أمر المالك) رفع ملف واحد لمساحة المستخدم
  // عبر /selena/api/files — بيستهلك حصة الرفع (نوع/حجم/يومي) ويرجّع
  // fileId (FileAsset) اللي بيتستخدم بعد كده في الرسالة/المكتبة.
  uploadFile: async (body: {
    name: string;
    mime: string;
    dataBase64: string;
    category?: string;
    origin?: string;
    meta?: Record<string, unknown>;
    conversationId?: string;
  }): Promise<{ id: string; name: string; mime: string; size: number; downloadUrl: string; quota?: unknown; status?: string; ready?: boolean; extraction?: string }> => {
    const r = await req<{ file?: unknown; quota?: unknown }>("/files", {
      method: "POST",
      body: JSON.stringify(body),
    });
    const f = (r?.file ?? {}) as Record<string, unknown>;
    return {
      id: String(f.id ?? ""),
      name: String(f.name ?? body.name),
      mime: String(f.mime ?? body.mime),
      size: typeof f.size === "number" ? f.size : 0,
      downloadUrl: String(f.downloadUrl ?? ""),
      quota: r?.quota,
      status: typeof f.status === "string" ? f.status : undefined,
      ready: typeof f.ready === "boolean" ? f.ready : undefined,
      extraction: typeof f.extraction === "string" ? f.extraction : undefined,
    };
  },

  // PROMPT3-FINAL — حالة ملف واحد (عقد الملفات الموحّد) بلا بايتات.
  fileStatus: async (fileId: string): Promise<Record<string, unknown> | null> => {
    try {
      const d = await req<{ file?: unknown }>(`/files/${encodeURIComponent(fileId)}`);
      return (d?.file ?? null) as Record<string, unknown> | null;
    } catch {
      return null;
    }
  },

  // PROMPT3-FINAL — استعادة آخر جلسة (مصدر DB، لا localStorage وحده).
  // الفشل هنا لا يكسر الإقلاع: المتجر يتعامل مع null كمسودة.
  lastSession: async (deepLinkSearch?: string): Promise<{
    target: { conversationId: string | null; mode: string; chatMode: string; view: string; page: string | null; activeTaskId: string | null; lastTaskId: string | null; lastTaskStatus: string | null; liveAutoStart: boolean; liveWasOpen: boolean };
    source: string;
    reasons: string[];
    conflict: string | null;
    recordPresent: boolean;
  } | null> => {
    try {
      const suffix = deepLinkSearch ? `?${deepLinkSearch.replace(/^\?/, "")}` : "";
      const d = await req<Record<string, unknown>>(`/last-session${suffix}`);
      const t = (d.target ?? {}) as Record<string, unknown>;
      return {
        target: {
          conversationId: typeof t.conversationId === "string" ? t.conversationId : null,
          mode: typeof t.mode === "string" ? t.mode : "work",
          chatMode: typeof t.chatMode === "string" ? t.chatMode : "work",
          view: typeof t.view === "string" ? t.view : "chat",
          page: typeof t.page === "string" ? t.page : null,
          activeTaskId: typeof t.activeTaskId === "string" ? t.activeTaskId : null,
          lastTaskId: typeof t.lastTaskId === "string" ? t.lastTaskId : null,
          lastTaskStatus: typeof t.lastTaskStatus === "string" ? t.lastTaskStatus : null,
          liveAutoStart: false,
          liveWasOpen: t.liveWasOpen === true,
        },
        source: typeof d.source === "string" ? d.source : "failed",
        reasons: Array.isArray(d.reasons) ? (d.reasons as string[]) : [],
        conflict: typeof d.conflict === "string" ? d.conflict : null,
        recordPresent: d.recordPresent === true,
      };
    } catch {
      return null;
    }
  },

  saveLastSession: (patch: Record<string, unknown>): Promise<unknown> =>
    req<unknown>("/last-session", { method: "PUT", body: JSON.stringify(patch) }).catch(() => null),

  clearLastSession: (): Promise<unknown> =>
    req<unknown>("/last-session", { method: "DELETE" }).catch(() => null),

  // FIX-B2 — ملفاتي: قائمة ملفات المستخدم الحقيقية (ownership-scoped)
  myFiles: async (): Promise<MyFileEntry[]> => {
    const data = await req<unknown>("/files");
    const d = (data ?? {}) as Record<string, unknown>;
    return listOf<Record<string, unknown>>(d.files, "files")
      .map((f) => ({
        id: String(f.id ?? ""),
        name: String(f.name ?? "ملف"),
        mime: typeof f.mime === "string" ? f.mime : "application/octet-stream",
        size: typeof f.size === "number" ? f.size : 0,
        category: typeof f.category === "string" ? f.category : "",
        origin: typeof f.origin === "string" ? f.origin : "",
        createdAt: typeof f.createdAt === "string" ? f.createdAt : new Date().toISOString(),
        status: typeof f.status === "string" ? f.status : undefined,
        ready: typeof f.ready === "boolean" ? f.ready : undefined,
        extraction: typeof f.extraction === "string" ? f.extraction : undefined,
        extractionError: typeof f.extractionError === "string" ? f.extractionError : undefined,
        conversationId: typeof f.conversationId === "string" ? f.conversationId : undefined,
      }))
      .filter((f) => f.id);
  },

  capabilities: async (): Promise<Capabilities> => {
    try {
      return normalizeCapabilities(await req<unknown>("/capabilities"));
    } catch {
      return {
        methods: [],
        capabilities: 0,
        taskEngines: [],
        platformPages: 0,
        backendMode: "preview",
      };
    }
  },

  rpc: (method: string, params: Record<string, unknown>) =>
    req<unknown>("/rpc", { method: "POST", body: JSON.stringify({ method, params }) }),

  // V29-PET — بروفايل البتكس في الشات (per-user من resolveUser)
  petProfile: async (): Promise<PetProfileUi> => {
    const d = (await req<unknown>("/pet-profile")) as Record<string, unknown>;
    return {
      userId: String(d?.userId ?? ""),
      petId: String(d?.petId ?? "neko-sleepy"),
      petType: String(d?.petType ?? "cat"),
      name: String(d?.name ?? ""),
      personality: String(d?.personality ?? "ودودة"),
      voice: String(d?.voice ?? ""),
      mood: String(d?.mood ?? "idle"),
      state: String(d?.state ?? "idle"),
      enabled: Boolean(d?.enabled),
      soundEnabled: Boolean(d?.soundEnabled),
      settings:
        d?.settings && typeof d.settings === "object" && !Array.isArray(d.settings)
          ? (d.settings as Record<string, unknown>)
          : {},
      exists: Boolean(d?.exists),
    };
  },

  savePetProfile: async (patch: Partial<PetProfileUi>): Promise<PetProfileUi> => {
    const d = (await req<unknown>("/pet-profile", {
      method: "PUT",
      body: JSON.stringify(patch),
    })) as Record<string, unknown>;
    return {
      userId: String(d?.userId ?? ""),
      petId: String(d?.petId ?? "neko-sleepy"),
      petType: String(d?.petType ?? "cat"),
      name: String(d?.name ?? ""),
      personality: String(d?.personality ?? "ودودة"),
      voice: String(d?.voice ?? ""),
      mood: String(d?.mood ?? "idle"),
      state: String(d?.state ?? "idle"),
      enabled: Boolean(d?.enabled),
      soundEnabled: Boolean(d?.soundEnabled),
      settings:
        d?.settings && typeof d.settings === "object" && !Array.isArray(d.settings)
          ? (d.settings as Record<string, unknown>)
          : {},
      exists: Boolean(d?.exists),
    };
  },

  library: async (): Promise<LibraryItem[]> => {
    try {
      const data = await req<unknown>("/library");
      return listOf<Record<string, unknown>>(data, "items")
        .map((i) => ({
          id: String(i.id ?? ""),
          fileId: typeof i.fileId === "string" && i.fileId ? i.fileId : null,
          type: String(i.type ?? "file"),
          name: String(i.name ?? ""),
          origin: typeof i.origin === "string" ? i.origin : undefined,
          mime: typeof i.mime === "string" ? i.mime : null,
          size: typeof i.size === "number" ? i.size : null,
          createdAt: typeof i.createdAt === "string" ? i.createdAt : new Date().toISOString(),
        }))
        .filter((i) => i.id);
    } catch {
      return [];
    }
  },

  libraryItemData: async (id: string): Promise<string | null> => {
    try {
      const data = await req<Record<string, unknown>>(
        `/library/${encodeURIComponent(id)}`
      );
      const d = data ?? {};
      if (typeof d.dataUrl === "string" && d.dataUrl) return d.dataUrl;
      if (typeof d.url === "string" && d.url) return d.url;
      if (typeof d.dataBase64 === "string" && d.dataBase64) {
        const mime = typeof d.mime === "string" ? d.mime : "image/png";
        return `data:${mime};base64,${d.dataBase64}`;
      }
      return null;
    } catch {
      return null;
    }
  },

  deleteLibraryItem: (id: string) =>
    req<unknown>(`/library/${encodeURIComponent(id)}`, { method: "DELETE" }),

  tasks: async (): Promise<UiTask[]> => {
    try {
      const data = await req<unknown>("/tasks");
      return listOf<Record<string, unknown>>(data, "tasks")
        .map(normalizeTask)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    } catch {
      return [];
    }
  },

  task: async (id: string): Promise<UiTask> => {
    const data = await req<unknown>(`/tasks/${encodeURIComponent(id)}`);
    const d = (data ?? {}) as Record<string, unknown>;
    return normalizeTask((d.task ?? d) as Record<string, unknown>);
  },

  createTask: (body: { goal: string; engine: string; models?: string[] }) =>
    req<{ id?: string; taskId?: string }>("/tasks", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  cancelTask: (id: string) =>
    req<unknown>(`/tasks/${encodeURIComponent(id)}/cancel`, { method: "POST" }),

  // ─── Phase 4 (Selena like Muse) C-5 — مهام المشرف / الأبناء ─────
  // كل النداءات تمر عبر المسار الرفيع /selena/api/muse-tasks (المصادقة
  // هناك، والمالك يُستنتج من الجلسة على السيرفر) — العميل لا يرسل أي
  // معرّف مالك أبدًا، فلا يمكن لعرض مستخدم أن يطال مهام مستخدم آخر.
  // GET ?run_id=: أبناء التشغيل · GET ?id=: مهمة واحدة ·
  // GET ?id=&view=result|events|tokens: النتيجة / الأحداث (after_id) /
  // الرموز · POST ?id=&action=message: توجيه · POST ?id=&action=cancel:
  // إلغاء تعاوني.
  supervisorRuns: async (): Promise<SupervisorRun[]> => {
    try {
      const data = await req<unknown>("/muse-tasks");
      return listOf<Record<string, unknown>>(data, "runs")
        .map(normalizeSupervisorRun)
        .filter((r): r is SupervisorRun => r !== null);
    } catch {
      return [];
    }
  },

  supervisorChildren: async (runId: string): Promise<SupervisorChild[]> => {
    try {
      const data = await req<unknown>(`/muse-tasks?run_id=${encodeURIComponent(runId)}`);
      return listOf<Record<string, unknown>>(data, "children")
        .map(normalizeSupervisorChild)
        .filter((c): c is SupervisorChild => c !== null);
    } catch {
      return [];
    }
  },

  supervisorChild: async (id: string): Promise<SupervisorChild | null> => {
    try {
      const data = await req<unknown>(`/muse-tasks?id=${encodeURIComponent(id)}`);
      const d = (data ?? {}) as Record<string, unknown>;
      return normalizeSupervisorChild((d.task ?? d) as Record<string, unknown>);
    } catch {
      return null;
    }
  },

  supervisorChildResult: async (id: string): Promise<SupervisorChildResult | null> => {
    try {
      const data = await req<unknown>(`/muse-tasks?id=${encodeURIComponent(id)}&view=result`);
      return normalizeSupervisorResult(data);
    } catch {
      return null;
    }
  },

  supervisorChildEvents: async (
    id: string,
    afterId = 0
  ): Promise<{ events: SupervisorEventRow[]; lastId: number }> => {
    try {
      const data = await req<unknown>(
        `/muse-tasks?id=${encodeURIComponent(id)}&view=events&after_id=${afterId}`
      );
      const events = listOf<Record<string, unknown>>(data, "events")
        .map(normalizeSupervisorEvent)
        .filter((e): e is SupervisorEventRow => e !== null);
      return { events, lastId: events.reduce((m, e) => Math.max(m, e.id), afterId) };
    } catch {
      return { events: [], lastId: afterId };
    }
  },

  supervisorChildTokens: async (id: string): Promise<SupervisorTokens | null> => {
    try {
      const data = await req<unknown>(`/muse-tasks?id=${encodeURIComponent(id)}&view=tokens`);
      return normalizeSupervisorTokens(data);
    } catch {
      return null;
    }
  },

  supervisorSendMessage: (id: string, message: string) =>
    req<unknown>(`/muse-tasks?id=${encodeURIComponent(id)}&action=message`, {
      method: "POST",
      body: JSON.stringify({ message }),
    }),

  supervisorCancelChild: (id: string, reason = "") =>
    req<unknown>(`/muse-tasks?id=${encodeURIComponent(id)}&action=cancel`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),

  // ─── V35 (§24): الاقتراحات الذكية — مولّدة من سياق المحادثة الفعلي ───
  suggestions: (sessionId: string, messageId: string) =>
    req<{ suggestions: string[]; cached?: boolean }>("/suggestions", {
      method: "POST",
      body: JSON.stringify({ sessionId, messageId }),
    }),

  // ─── كتالوج OpenRouter (أمر المالك V24): كل الموديلات + بحث + تيست ───
  modelCatalog: async (q: string, onlyFree: boolean): Promise<{ models: OpenRouterCatalogModel[]; total: number }> => {
    try {
      const data = await req<unknown>(
        `/models/catalog?q=${encodeURIComponent(q)}${onlyFree ? "&free=1" : ""}`
      );
      const d = (data ?? {}) as Record<string, unknown>;
      const models = listOf<Record<string, unknown>>(d.models, "models").map((m) => ({
        id: String(m.id ?? ""),
        name: String(m.name ?? ""),
        provider: String(m.provider ?? ""),
        contextLength: Number(m.contextLength ?? 0),
        inputCost: String(m.inputCost ?? "—"),
        outputCost: String(m.outputCost ?? "—"),
        free: Boolean(m.free),
        modalities: Array.isArray(m.modalities) ? (m.modalities as unknown[]).map(String) : [],
        description: String(m.description ?? ""),
      }));
      return { models, total: Number(d.total) || models.length };
    } catch (err) {
      throw new SelenaApiError(
        err instanceof SelenaApiError ? err.message : "تعذر جلب الكتالوج",
        -1,
        0
      );
    }
  },

  modelTest: (id: string) =>
    req<{
      ok: boolean;
      latencyMs: number;
      model: string;
      name: string;
      provider: string;
      reply: string;
      mode: string;
      error?: string;
    }>("/models/test", {
      method: "POST",
      body: JSON.stringify({ id }),
    }),

  customModels: async (): Promise<CustomModelEntry[]> => {
    try {
      const data = await req<unknown>("/models/custom");
      const d = (data ?? {}) as Record<string, unknown>;
      return listOf<Record<string, unknown>>(d.models, "models").map((m) => ({
        id: String(m.id ?? ""),
        name: String(m.name ?? ""),
        provider: String(m.provider ?? ""),
        contextWindow: String(m.contextWindow ?? "—"),
        inputCost: String(m.inputCost ?? "—"),
        outputCost: String(m.outputCost ?? "—"),
        tested: Boolean(m.tested),
      }));
    } catch {
      return [];
    }
  },

  addCustomModel: (body: { id: string; name?: string; provider?: string; contextWindow?: string; inputCost?: string; outputCost?: string; tested?: boolean }) =>
    req<{ models: unknown }>("/models/custom", { method: "POST", body: JSON.stringify(body) }),

  removeCustomModel: (id: string) =>
    req<unknown>(`/models/custom?id=${encodeURIComponent(id)}`, { method: "DELETE" }),

  moa: async (): Promise<MoaConfigUi> => {
    try {
      const data = await req<unknown>("/moa");
      const d = (data ?? {}) as Record<string, unknown>;
      const m = (d.moa ?? {}) as Record<string, unknown>;
      return {
        enabled: typeof m.enabled === "boolean" ? m.enabled : true,
        planner: typeof m.planner === "string" ? m.planner : null,
        executor: typeof m.executor === "string" ? m.executor : null,
        verifier: typeof m.verifier === "string" ? m.verifier : null,
      };
    } catch {
      return { enabled: true, planner: null, executor: null, verifier: null };
    }
  },

  saveMoa: (patch: Partial<MoaConfigUi>) =>
    req<{ moa: MoaConfigUi }>("/moa", { method: "PATCH", body: JSON.stringify(patch) }),
};

// ─── helpers ──────────────────────────────────────────────────────
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result ?? "");
      resolve(result.includes(",") ? result.slice(result.indexOf(",") + 1) : result);
    };
    reader.onerror = () => reject(new Error("فشل قراءة التسجيل"));
    reader.readAsDataURL(blob);
  });
}

// ─── chat SSE (spec §4) ───────────────────────────────────────────
export interface ChatSseHandlers {
  onState?: (s: { status: string; text: string; events: string[] }) => void;
  onDelta?: (text: string) => void;
  onToolEvent?: (ev: ToolEventUi) => void;
  onReset?: () => void;
  // V29 — حالة الانتظار والاستئناف (المؤشر بيفضل ظاهر)
  onWaiting?: (reason?: string) => void;
  onResumed?: () => void;
  // V29-PET — أحداث البتكس على نفس خط الأحداث (type:"pet") — اختيارية:
  // الواجهة اللي مش مهتمة بتتجاهلها، والـTUI يشترك فيها لاحقًا
  onPetEvent?: (ev: PetSseEvent) => void;
  // T8 — أحداث هيرمس الحية (بث حقيقي — مش رسوم وهمية): الاشتراك أصلًا
  // مرتبط بـmessageId واحد فالهاندلز بتوصل للمتجر بالرسالة الصح
  onHermesToolEvent?: (ev: ToolEventUi) => void; // hermes.tool {phase,name,args}
  onThinkingDelta?: (text: string) => void; // hermes.thinking {text}
  onRecovering?: (attempt: number) => void; // hermes.recovering {attempt}
  onRecovered?: (attempt: number) => void; // hermes.recovered {attempt}
  onStatusText?: (text: string) => void; // hermes.status {payload}
  // WORKER-C — stall signal (last200 §10 item 4): hermes.stalled from
  // the Hermes compute-host watchdog, or the client silence timer
  // below when no SSE activity arrives for stallSilenceMs. Non-terminal
  // in both cases — the turn is still running, not cancelled.
  onStalled?: (info: {
    silentS: number;
    thinkingSeen: boolean;
    source: "hermes" | "client-silence";
  }) => void;
  // Test/override only: silence threshold for the client timer
  // (default 75_000 ms, matching the Hermes watchdog default).
  stallSilenceMs?: number;
  // (IMPL-20261017 · W2-A) أحداث الوكلاء الفرعيين الحية: spawn/start/
  // tool/progress/thinking/complete + roster (توفيق إعادة الاتصال) +
  // delegation_complete (علامة اكتمال الوحدات الخلفية)
  onSubagentEvent?: (ev: SubagentSseEvent) => void; // hermes.subagent {…}
  // VAULT-PROMPT (2026-10-07): برومبت سيرفر→عميل (خزنة/كود/إلخ)
  onPrompt?: (p: { requestId: string; method: string; params: Record<string, unknown> }) => void;
  // ASK-AND-CHOOSE (W08/F7 2026-11-15): كارت الاختيار سيرفر→عميل
  // (clarify.request / clarify.settled / clarify.request.cancel).
  onClarifyRequest?: (raw: unknown) => void;
  onClarifySettled?: (raw: unknown) => void;
  onClarifyCancelled?: (raw: unknown) => void;
  onDone?: (text: string) => void;
  onFailed?: (error: string) => void;
  onDisconnect?: () => void;
}

export function sseSubscribe(messageId: string, h: ChatSseHandlers): () => void {
  let closed = false;
  const es = new EventSource(
    `/selena/api/chat/stream?messageId=${encodeURIComponent(messageId)}`
  );
  // WORKER-C — client silence timer (last200 §10 item 4): the
  // browser-side equivalent of the Hermes stall watchdog. Every SSE
  // frame touches lastActivityMs; if a still-open turn goes quiet
  // for stallSilenceMs (default 75 s, the Hermes watchdog default),
  // onStalled fires ONCE with source "client-silence" — observed
  // silence only, never a claim that the child is wedged. A later
  // activity frame re-arms the timer (touch resets the flag), so a
  // resume-then-stall-again still surfaces. Terminal frames close
  // the subscription and clear the timer.
  let lastActivityMs = Date.now();
  let stallNotified = false;
  const stallThresholdMs =
    typeof h.stallSilenceMs === "number" && Number.isFinite(h.stallSilenceMs) && h.stallSilenceMs > 0
      ? h.stallSilenceMs
      : 75_000;
  const touch = () => {
    lastActivityMs = Date.now();
    stallNotified = false;
  };
  const stallTimer = setInterval(() => {
    if (closed || stallNotified) return;
    const silentMs = Date.now() - lastActivityMs;
    if (silentMs >= stallThresholdMs) {
      stallNotified = true;
      h.onStalled?.({
        silentS: Math.round(silentMs / 1000),
        thinkingSeen: false,
        source: "client-silence",
      });
    }
  }, 1000);
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(stallTimer);
    es.close();
  };
  const safeParse = (data: string): Record<string, unknown> => {
    try {
      return (JSON.parse(data) ?? {}) as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  es.addEventListener("state", (ev) => {
    touch();
    const d = safeParse((ev as MessageEvent<string>).data);
    h.onState?.({
      status: String(d.status ?? "streaming"),
      text: String(d.text ?? ""),
      events: Array.isArray(d.events) ? (d.events as unknown[]).map(String) : [],
    });
  });
  es.addEventListener("delta", (ev) => {
    touch();
    const d = safeParse((ev as MessageEvent<string>).data);
    h.onDelta?.(String(d.text ?? ""));
  });
  es.addEventListener("event", (ev) => {
    touch();
    const d = safeParse((ev as MessageEvent<string>).data);
    if (d.type === "tool" && typeof d.labelAr === "string") {
      h.onToolEvent?.({
        tool: String(d.tool ?? ""),
        status: d.status === "running" ? "running" : d.status === "failed" ? "failed" : "done",
        labelAr: String(d.labelAr),
        detail: typeof d.detail === "string" ? d.detail : undefined,
      });
    }
    // tool-round reset — the model re-answers after tool results
    if (d.type === "reset") h.onReset?.();
    // V29-PET — أحداث البتكس (TUI-ready) على نفس خط الأحداث: بتتمرر
    // لهاندلر اختياري — الواجهة اللي مش مهتمة بتتجاهلها تلقائيًا
    if (d.type === "pet" && typeof d.event === "string") {
      h.onPetEvent?.({
        type: "pet",
        event: d.event,
        petId: String(d.petId ?? ""),
        userId: String(d.userId ?? ""),
        state: String(d.state ?? ""),
        mood: typeof d.mood === "string" ? d.mood : undefined,
        text: typeof d.text === "string" ? d.text : undefined,
        ts: typeof d.ts === "number" ? d.ts : Date.now(),
      });
    }
    // T8 — أحداث هيرمس الحية: أدوات (رقايق حية + تسميات عربية مشتركة
    // مع الجسر/الترسيخ) · تفكير حي · استرداد · حالة عابرة
    if (d.type === "hermes.tool" && typeof d.name === "string") {
      h.onHermesToolEvent?.(
        hermesToolEventRecord(
          d.name,
          d.phase === "start" ? "start" : "complete",
          d.args,
        ),
      );
    }
    if (d.type === "hermes.thinking" && typeof d.text === "string" && d.text) {
      h.onThinkingDelta?.(d.text);
    }
    if (d.type === "hermes.recovering") {
      const attempt = typeof d.attempt === "number" ? d.attempt : 1;
      h.onRecovering?.(attempt);
    }
    if (d.type === "hermes.recovered") {
      const attempt = typeof d.attempt === "number" ? d.attempt : 0;
      h.onRecovered?.(attempt);
    }
    if (d.type === "hermes.status") {
      const text = hermesStatusText(d.payload);
      if (text) h.onStatusText?.(text);
    }
    // WORKER-C — Hermes stall relay (see hermes-agent.ts turn.stalled):
    // non-terminal; the timer must not override the authoritative
    // signal, so this also spends the timer's one notification.
    if (d.type === "hermes.stalled") {
      stallNotified = true;
      h.onStalled?.({
        silentS: typeof d.silentS === "number" ? d.silentS : 0,
        thinkingSeen: d.thinkingSeen === true,
        source: "hermes",
      });
    }
    // (IMPL-20261017 · W2-A) الوكلاء الفرعيون: بنبني الحدث الدفاعي من
    // الـJSON الخام (كل الحقول اختيارية — الردّيوسر في المتجر بيطبّع)
    if (d.type === "hermes.subagent" && typeof d.event === "string" && d.event) {
      const ev: SubagentSseEvent = { type: "hermes.subagent", event: d.event as SubagentSseEvent["event"] };
      for (const k of [
        "subagent_id", "parent_id", "delegation_id", "goal", "model", "status",
        "tool_name", "tool_preview", "exit_reason", "error", "summary", "display_text",
      ] as const) {
        const v = d[k as keyof typeof d];
        if (typeof v === "string" && v) (ev as unknown as Record<string, unknown>)[k] = v;
      }
      for (const k of [
        "depth", "task_index", "task_count", "tool_count", "api_calls", "cost_usd",
        "input_tokens", "output_tokens", "duration_seconds", "duration_ms",
        "completed_count", "failed_count",
      ] as const) {
        const v = d[k as keyof typeof d];
        const n = typeof v === "number" ? v : Number(v);
        if (Number.isFinite(n)) (ev as unknown as Record<string, unknown>)[k] = n;
      }
      if (Array.isArray(d.subagents)) ev.subagents = d.subagents;
      h.onSubagentEvent?.(ev);
    }
    // VAULT-PROMPT (2026-10-07)
    if (d.type === "prompt" && typeof d.requestId === "string") {
      h.onPrompt?.({
        requestId: d.requestId,
        method: String(d.method ?? ""),
        params: (d.params ?? {}) as Record<string, unknown>,
      });
    }
    // ASK-AND-CHOOSE (W08/F7 2026-11-15): كارت الاختيار — البوابة
    // بتبعت clarify.request (مجمّع: requestId + كل الأسئلة + parkId)
    // على نفس خط الـSSE؛ clarify.settled / clarify.request.cancel
    // بيقفّلوا الكارت لو لسه مفتوح.
    if (d.type === "clarify.request") {
      h.onClarifyRequest?.(d);
    }
    if (d.type === "clarify.settled") {
      h.onClarifySettled?.(d);
    }
    if (d.type === "clarify.request.cancel") {
      h.onClarifyCancelled?.(d);
    }
  });
  // V29 — WAITING: المهمة شغالة في الخلفية (المؤشر بيفضل ظاهر)
  es.addEventListener("waiting", (ev) => {
    touch();
    const d = safeParse((ev as MessageEvent<string>).data);
    h.onWaiting?.(typeof d.reason === "string" ? d.reason : undefined);
  });
  // V29 — RESUMED: الدور رجع شغال (كمّلت لوحدي)
  es.addEventListener("resumed", () => {
    touch();
    h.onResumed?.();
  });
  // V29 — CANCELLED: إلغاء المستخدم (حالة نهائية — بنفس معاملة done)
  es.addEventListener("cancelled", (ev) => {
    touch();
    const d = safeParse((ev as MessageEvent<string>).data);
    h.onDone?.(String(d.text ?? ""));
    close();
  });
  es.addEventListener("done", (ev) => {
    touch();
    const d = safeParse((ev as MessageEvent<string>).data);
    h.onDone?.(String(d.text ?? ""));
    close();
  });
  es.addEventListener("failed", (ev) => {
    touch();
    const d = safeParse((ev as MessageEvent<string>).data);
    h.onFailed?.(String(d.error ?? "فشل التوليد"));
    close();
  });
  es.onerror = () => {
    // stream dropped — either finished server-side or network error;
    // the store decides whether to refetch or retry
    h.onDisconnect?.();
    close();
  };
  return close;
}

// ─── task SSE (spec §5) ───────────────────────────────────────────
export interface TaskSseHandlers {
  onEvent?: (ev: Record<string, unknown>) => void;
  onClose?: () => void;
}

export function taskEventsSubscribe(taskId: string, h: TaskSseHandlers): () => void {
  let closed = false;
  const es = new EventSource(`/selena/api/tasks/${encodeURIComponent(taskId)}/events`);
  const close = () => {
    if (closed) return;
    closed = true;
    es.close();
  };
  const handle = (data: string) => {
    try {
      const parsed = JSON.parse(data) as unknown;
      const ev =
        typeof parsed === "object" && parsed !== null
          ? (parsed as Record<string, unknown>)
          : { type: String(parsed) };
      h.onEvent?.(ev);
    } catch {
      // ignore malformed frames
    }
  };
  es.onmessage = (ev) => handle(ev.data);
  // some backends emit named SSE events — accept the common ones
  for (const name of ["event", "state", "log", "done"]) {
    es.addEventListener(name, (ev) => {
      const d = (ev as MessageEvent<string>).data;
      if (name === "done") {
        h.onClose?.();
        close();
        return;
      }
      handle(d);
    });
  }
  es.onerror = () => {
    // server closed the stream (task finished) or network issue
    h.onClose?.();
    close();
  };
  return close;
}
