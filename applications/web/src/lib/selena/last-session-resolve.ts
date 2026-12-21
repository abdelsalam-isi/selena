// ═══════════════════════════════════════════════════════════════════
// استعادة آخر جلسة — المنطق النقي (PROMPT3-FINAL / الملحق 4، البند 5)
// Pure module: لا DB ولا window ولا fetch — قابل للاختبار الوحدوي.
// طبقة DB في last-session.ts تستدعي هذه الدوال بعد التحقق من الملكية.
//
// مصدر الحقيقة: سجل آخر جلسة في قاعدة البيانات (Setting لكل مستخدم:
// last-session.<userId>) — لا localStorage وحده، ولا "أول محادثة في
// القائمة" كبديل صامت. localStorage كان يحفظ الثيم فقط؛ أما اختيار
// المحادثة فكان boot() يختار أول محادثة في الوضع الحالي، أي أن
// "الاستعادة" كانت في الحقيقة "افتح الأحدث" — ولو حذف المستخدم آخر
// محادثة، كان يُفتح غيرها تلقائيًا دون إذن.
//
// قرارات التعارض (موثقة، لا ضمنية):
//  D1 — رابط مباشر صالح (conversation موجود ومملوك) يفوز على السجل.
//  D2 — رابط مباشر لمحادثة مفقودة/غير مملوكة يُتجاهل مع سبب، ويُستخدم
//       السجل بدل كسر الإقلاع أو فتح صفحة فارغة.
//  D3 — سجل موجود لكن محادثته محذوفة → مسودة فارغة، لا "المحادثة
//       الأقدم التالية" — فتح محادثة قديمة بالخطأ هو العطل المطلوب
//       منعه. (الاستنتاج من الأحدث مسموح فقط عند غياب السجل أصلًا،
//       أي مستخدم قديم قبل وجود السجل، ويُوسم source=derived.)
//  D4 — مهمة منتهية (done/failed/cancelled) أثناء الغياب لا تُستعاد
//       كمهمة نشطة؛ تُحفظ كـ lastTaskId/lastTaskStatus للعرض فقط.
//  D5 — Live لا يُستعاد أبدًا مع بدء تسجيل: liveAutoStart=false دائمًا،
//       وفتح صفحة "live" يعرض بطاقة إجراء تتطلب ضغطة (سلوك قائم).
//  D6 — تعدد الأجهزة: آخر كتابة (بتوقيت السيرفر) تفوز؛ deviceId
//       يُحفظ للتشخيص فقط ولا يرجّح جهازًا على آخر.
//  D7 — فشل الاستعادة (DB/JSON تالف) = مسودة + سبب، لا حظر للإقلاع.
// ═══════════════════════════════════════════════════════════════════

export type SessionMode = "chat" | "fast" | "work" | "live";
export type SessionView = "chat" | "tasks";

export interface LastSessionRecord {
  version: 1;
  conversationId: string | null;
  mode: SessionMode;
  /** وضع الشات الأساسي تحت Live (live ليس chatMode في المتجر). */
  chatMode: "chat" | "fast" | "work";
  view: SessionView;
  page: string | null;
  activeTaskId: string | null;
  lastTaskId: string | null;
  lastTaskStatus: string | null;
  deviceId: string | null;
  updatedAt: string;
}

export interface RestoreTarget {
  conversationId: string | null;
  mode: SessionMode;
  chatMode: "chat" | "fast" | "work";
  view: SessionView;
  page: string | null;
  activeTaskId: string | null;
  lastTaskId: string | null;
  lastTaskStatus: string | null;
  /** true دائمًا — لا بدء تسجيل تلقائي في Live. */
  liveAutoStart: false;
  liveWasOpen: boolean;
}

export type RestoreSource = "deeplink" | "record" | "derived" | "draft" | "failed";

export interface RestoreDecision {
  target: RestoreTarget;
  source: RestoreSource;
  /** سبب/أسباب بشرية قصيرة للتشخيص (لا تُعرض كخطأ للمستخدم إلا عند الحاجة). */
  reasons: string[];
  /** هل خالف الرابط المباشر السجل؟ (للعرض/السجل فقط). */
  conflict: string | null;
}

const MODES: SessionMode[] = ["chat", "fast", "work", "live"];
const CHAT_MODES: Array<"chat" | "fast" | "work"> = ["chat", "fast", "work"];
const VIEWS: SessionView[] = ["chat", "tasks"];

function cleanId(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^[A-Za-z0-9_-]{1,80}$/.test(s) ? s : null;
}

function cleanPage(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().slice(0, 120);
  return s ? s : null;
}

/** تحقق صارم من سجل خام (JSON من DB أو من العميل): تالف = null. */
export function validateRecord(input: unknown): { record: LastSessionRecord | null; problems: string[] } {
  const problems: string[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { record: null, problems: ["record_not_object"] };
  }
  const r = input as Record<string, unknown>;
  const mode: SessionMode = MODES.includes(r.mode as SessionMode) ? (r.mode as SessionMode) : "work";
  if (r.mode !== mode) problems.push("mode_defaulted_to_work");
  const chatMode = CHAT_MODES.includes(r.chatMode as "chat" | "fast" | "work")
    ? (r.chatMode as "chat" | "fast" | "work")
    : mode === "live" || mode === "chat" || mode === "fast"
      ? mode === "live"
        ? "work"
        : (mode as "chat" | "fast")
      : "work";
  const view: SessionView = VIEWS.includes(r.view as SessionView) ? (r.view as SessionView) : "chat";
  const conversationId = r.conversationId == null ? null : cleanId(r.conversationId);
  if (r.conversationId != null && conversationId === null) problems.push("conversation_id_invalid");
  const activeTaskId = r.activeTaskId == null ? null : cleanId(r.activeTaskId);
  const lastTaskId = r.lastTaskId == null ? null : cleanId(r.lastTaskId);
  const lastTaskStatus =
    typeof r.lastTaskStatus === "string" && r.lastTaskStatus ? r.lastTaskStatus.slice(0, 30) : null;
  return {
    record: {
      version: 1,
      conversationId,
      mode,
      chatMode,
      view,
      page: cleanPage(r.page),
      activeTaskId,
      lastTaskId,
      lastTaskStatus,
      deviceId: typeof r.deviceId === "string" ? r.deviceId.slice(0, 80) : null,
      updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : new Date(0).toISOString(),
    },
    problems,
  };
}

export interface DeepLink {
  conversationId: string | null;
  view: SessionView | null;
  page: string | null;
}

/** تحليل رابط مباشر من query string — بلا window (يُمرَّر النص). */
export function parseDeepLink(search: string): DeepLink {
  try {
    const q = new URLSearchParams(String(search || "").replace(/^\?/, ""));
    const viewRaw = q.get("view");
    return {
      conversationId: cleanId(q.get("conversation")),
      view: viewRaw === "chat" || viewRaw === "tasks" ? viewRaw : null,
      page: cleanPage(q.get("page")),
    };
  } catch {
    return { conversationId: null, view: null, page: null };
  }
}

function draftTarget(): RestoreTarget {
  return {
    conversationId: null,
    mode: "work",
    chatMode: "work",
    view: "chat",
    page: null,
    activeTaskId: null,
    lastTaskId: null,
    lastTaskStatus: null,
    liveAutoStart: false,
    liveWasOpen: false,
  };
}

export interface ResolveInput {
  record: LastSessionRecord | null;
  /** محادثة مستنتجة عند غياب السجل فقط (مستخدم قديم) — null = لا يوجد. */
  derivedConversation: { id: string; mode: SessionMode } | null;
  deepLink: DeepLink | null;
  /** تحقق الملكية/الوجود — يزوّدها المتصل بعد قراءة DB. */
  conversationExists: (id: string) => boolean;
  conversationMode: (id: string) => SessionMode | null;
  taskRunning: (id: string) => boolean;
  taskStatus: (id: string) => string | null;
}

export function resolveRestoreTarget(input: ResolveInput): RestoreDecision {
  const { record, deepLink } = input;
  const reasons: string[] = [];
  let conflict: string | null = null;

  // ── الرابط المباشر أولًا (D1/D2) ──
  if (deepLink?.conversationId) {
    if (input.conversationExists(deepLink.conversationId)) {
      const mode = input.conversationMode(deepLink.conversationId) ?? "work";
      const target: RestoreTarget = {
        conversationId: deepLink.conversationId,
        mode,
        chatMode: mode === "live" ? "work" : mode,
        view: deepLink.view ?? "chat",
        page: deepLink.page ?? null,
        activeTaskId: null,
        lastTaskId: null,
        lastTaskStatus: null,
        liveAutoStart: false,
        liveWasOpen: mode === "live",
      };
      if (record && record.conversationId !== deepLink.conversationId) {
        conflict = "deeplink_overrides_record";
        reasons.push("deeplink_overrides_record");
      }
      // مهمة السجل لا تُنقل لرابط مباشر لمحادثة أخرى: نطاق مختلف.
      return { target, source: "deeplink", reasons, conflict };
    }
    conflict = "deeplink_conversation_missing";
    reasons.push("deeplink_conversation_missing_fallback_to_record");
  }

  // ── السجل (D3/D4/D5) ──
  if (record) {
    let conversationId = record.conversationId;
    if (conversationId && !input.conversationExists(conversationId)) {
      // D3: محذوفة → مسودة، لا محادثة قديمة بديلة.
      reasons.push("recorded_conversation_deleted_fallback_to_draft");
      conversationId = null;
    }
    let activeTaskId = record.activeTaskId;
    let lastTaskStatus = record.lastTaskStatus;
    if (activeTaskId && !input.taskRunning(activeTaskId)) {
      const st = input.taskStatus(activeTaskId) ?? "ended";
      reasons.push("recorded_task_ended_not_restored_as_active");
      lastTaskStatus = st;
      activeTaskId = null;
    }
    const target: RestoreTarget = {
      conversationId,
      mode: record.mode,
      chatMode: record.chatMode,
      view: deepLink?.view ?? record.view,
      page: deepLink?.page ?? record.page,
      activeTaskId,
      lastTaskId: record.lastTaskId ?? record.activeTaskId,
      lastTaskStatus,
      liveAutoStart: false,
      liveWasOpen: record.mode === "live",
    };
    return { target, source: "record", reasons, conflict };
  }

  // ── غياب السجل: استنتاج من الأحدث (ترحيل فقط) أو مسودة ──
  if (input.derivedConversation) {
    const d = input.derivedConversation;
    return {
      target: {
        conversationId: d.id,
        mode: d.mode,
        chatMode: d.mode === "live" ? "work" : d.mode,
        view: "chat",
        // Deep link page survives here too (see draft branch below).
        page: deepLink?.page ?? null,
        activeTaskId: null,
        lastTaskId: null,
        lastTaskStatus: null,
        liveAutoStart: false,
        liveWasOpen: d.mode === "live",
      },
      source: "derived",
      reasons: ["no_record_derived_from_latest"],
      conflict,
    };
  }
  // Deep link page survives even for a fresh user with no record: a link
  // like ?page=subscriptions must land on that page, not the default work
  // page. (2026-11-07 subscribe-upsell: the Webapp "اشترك" flow deep-links
  // here; before this fix the draft branch hardcoded page: null.)
  return {
    target: { ...draftTarget(), page: deepLink?.page ?? null },
    source: "draft",
    reasons: ["no_record_no_conversations"],
    conflict,
  };
}
