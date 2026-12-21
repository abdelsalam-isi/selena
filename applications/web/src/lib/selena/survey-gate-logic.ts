// ═══════════════════════════════════════════════════════════════════
// استطلاع "شاركنا رأيك" — منطق القرار النقي (بلا أي استيراد).
// كل قرارات العرض/التأجيل/القبول هنا حتى تُختبَر وحدويًا بلا قاعدة
// بيانات وبلا Next. مسارات API ومكوّنات العميل تستدعي هذه الدوال فقط.
// ثبت 2026-11-11 (إصلاح الاستطلاع، المرحلة أ — مرشّح فقط، بلا نشر):
//   • المقارنة الرقمية بدل substr (السبب الجذري: كل createdAt عدد
//     epoch-ms، وsubstr على عدد يرجع أرقامًا تبدأ بـ"1" < "2" دائمًا).
//   • البوابة: ≥10 رسائل مستخدم + رد مساعد done واحد على الأقل + ≥24 ساعة.
//   • الفصل: Q5 لا يظهر إلا عند استخدام مستدام (مستخدم قديم حقيقي، أو
//     ≥7 أيام منذ أول جلسة)؛ وإلا تظهر Q1–Q4 فقط.
// ═══════════════════════════════════════════════════════════════════

// ── العتبات (قيم بداية؛ راجع REPORT.md) ──
export const SURVEY_MIN_USER_MESSAGES = 10;
export const SURVEY_MIN_AGE_MS = 24 * 3600 * 1000; // 24 ساعة — قيمة بداية بلا دعم مقاس (REPORT §6/N-2)
export const SURVEY_Q5_MIN_AGE_MS = 7 * 24 * 3600 * 1000; // 7 أيام للـ Q5 عند المستخدم الجديد — قيمة بداية بلا دعم مقاس
export const SURVEY_SNOOZE_DAYS = 7;
export const SURVEY_SNOOZE_MS = SURVEY_SNOOZE_DAYS * 24 * 3600 * 1000;

// قيمة حارسة في SurveyResponse.subscriptionIntent تعني "أجاب Q1–Q4 فقط
// ولم يُسأل عن الاشتراك بعد". ليست قيمة Q5 حقيقية؛ العمود يبقى NOT NULL
// فلا تغيير مخطط مطلوب. الصندوق يعرضها "لسه مجاوبش على سؤال الاشتراك".
export const SURVEY_INTENT_PENDING = "pending";
export const SURVEY_INTENT_VALUES = ["interested", "thinking", "no"] as const;
export type SurveyIntent = (typeof SURVEY_INTENT_VALUES)[number];

// ── تطبيع قيمة رقمية من SQL إلى epoch-ms ──
// Prisma 6 يعيد أعداد SQLite الصحيحة من الاستعلامات الخام BigInt، لا number.
// Number(...) يحوّل BigInt والنص الرقمي؛ Number.isFinite على BigInt خام
// ترجع false دائمًا — لذلك يمر كل شيء عبر هنا قبل أي مقارنة زمنية.
export function toEpochMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const n = Number(value);
    return value.trim() !== "" && Number.isFinite(n) ? n : null;
  }
  return null;
}

// لحظة الإطلاق المثبتة في Setting (survey.launchAt).
export const SURVEY_LAUNCH_AT_ISO = "2026-11-04T16:15:34.097Z";
export function launchAtMs(iso: string): number {
  return Date.parse(iso);
}

// ── تطبيع createdAt إلى epoch-ms داخل SQL ──
// ChatSession/Message يخزنان createdAt عددًا صحيحًا (epoch-ms) في قاعدة
// البيانات الحية؛ SurveyResponse يخزنه ISO نصيًا. هذا التعبير يحوّل
// الأشكال الثلاثة إلى epoch-ms رقميًا، فتقارن الأرقام بالأرقام — لا نصوص:
//   • عدد (integer/real) → نفسه.
//   • نص أرقام 13 خانة (epoch-ms كنص) → CAST مباشرة.
//   • نص ISO → unixepoch(..., 'subsec')*1000 (يحفظ المللي ثانية؛
//     unixepoch بلا 'subsec' يقطع الكسور فيخطئ بصفوف نفس ثانية الإطلاق).
// column: مقطع SQL للعمود كما يظهر في الاستعلام، مثلاً `"createdAt"`
// أو `"m"."createdAt"` — يُمرَّر من كود موثوق فقط، أبدًا من مدخل مستخدم.
export function createdAtMsSql(column: string): string {
  return (
    `CASE WHEN typeof(${column}) IN ('integer','real') THEN CAST(${column} AS INTEGER) ` +
    `WHEN CAST(${column} AS INTEGER) > 1000000000000 THEN CAST(${column} AS INTEGER) ` +
    `ELSE CAST(unixepoch(${column}, 'subsec') * 1000 AS INTEGER) END`
  );
}

// ── التصنيف الخالص ──
// true = الاستخدام قبل الإطلاق فعلًا. بديل رقمي مباشر عن
// substr(createdAt,1,19) < '2026-11-04T16:15:34' الذي كان true لكل صف.
export function isPreLaunchUsage(createdAtMs: number, launchEpochMs: number): boolean {
  return Number.isFinite(createdAtMs) && Number.isFinite(launchEpochMs) && createdAtMs < launchEpochMs;
}

// ── قرار العرض (status) ──
export type SurveyVariant = "full" | "satisfaction" | "intent_followup";
export type SurveyReason =
  | "completed"
  | "snoozed"
  | "defer_after_failure"
  | "gated"
  | "awaiting_intent"
  | "prior"
  | "sustained"
  | "satisfaction";

export type GateInput = {
  completed: boolean;
  /** كان له استخدام حقيقي قبل الإطلاق (جلسة أو رسالة، بالمقارنة الرقمية). */
  hasPriorUsage: boolean;
  userMessageCount: number;
  /** وُجد رد مساعد واحد على الأقل بحالة done. */
  hasDoneReply: boolean;
  /** العمر بالمللي ثانية منذ أول جلسة؛ null = بلا جلسات. */
  firstSessionAgeMs: number | null;
  /** حالة آخر رد مساعد في أحدث جلسة: done | failed | cancelled | null (لا رد بعد). */
  lastTurnStatus: "done" | "failed" | "cancelled" | null;
  /** نهاية التأجيل (epoch-ms) إن وُجد؛ null = بلا تأجيل. */
  snoozedUntilMs: number | null;
  /** أجاب Q1–Q4 فقط من قبل (صف subscriptionIntent = pending). */
  hasSatisfactionOnly: boolean;
  nowMs: number;
};

export type GateDecision = {
  show: boolean;
  reason: SurveyReason;
  variant: SurveyVariant | null;
  completed: boolean;
  userMessageCount: number;
  gating: {
    hasPriorUsage: boolean;
    hasDoneReply: boolean;
    firstSessionAgeMs: number | null;
    lastTurnStatus: GateInput["lastTurnStatus"];
    snoozedUntilMs: number | null;
    hasSatisfactionOnly: boolean;
    /** قضبان البوابة غير المستوفاة (فارغة عند الاستيفاء). */
    missing: string[];
  };
};

function usageMissing(g: GateInput): string[] {
  const missing: string[] = [];
  if (g.userMessageCount < SURVEY_MIN_USER_MESSAGES) missing.push("min_messages");
  if (!g.hasDoneReply) missing.push("done_reply");
  if (g.firstSessionAgeMs === null || g.firstSessionAgeMs < SURVEY_MIN_AGE_MS) missing.push("min_age_24h");
  return missing;
}

/** Q5 مسموح؟ استخدام مستدام: تاريخ قبل الإطلاق، أو ≥7 أيام منذ أول جلسة. */
function intentAllowed(g: GateInput): boolean {
  return g.hasPriorUsage || (g.firstSessionAgeMs !== null && g.firstSessionAgeMs >= SURVEY_Q5_MIN_AGE_MS);
}

export function evaluateSurveyGate(g: GateInput): GateDecision {
  const base = {
    completed: g.completed,
    userMessageCount: g.userMessageCount,
    gating: {
      hasPriorUsage: g.hasPriorUsage,
      hasDoneReply: g.hasDoneReply,
      firstSessionAgeMs: g.firstSessionAgeMs,
      lastTurnStatus: g.lastTurnStatus,
      snoozedUntilMs: g.snoozedUntilMs,
      hasSatisfactionOnly: g.hasSatisfactionOnly,
      missing: [] as string[],
    },
  };
  if (g.completed) {
    return { ...base, show: false, reason: "completed", variant: null };
  }
  if (g.snoozedUntilMs !== null && g.snoozedUntilMs > g.nowMs) {
    return { ...base, show: false, reason: "snoozed", variant: null };
  }
  // لا نسأل عن أي شيء بعد دور فاشل/ملغًى مباشرة (Q5 على وجه الخصوص).
  // "جزئيًا" (Q2) لا إشارة خادمية لها — لا صفوف Task ولا isTask —
  // فالفحص يغطي failed/cancelled فقط (راجع REPORT.md).
  if (g.lastTurnStatus === "failed" || g.lastTurnStatus === "cancelled") {
    return { ...base, show: false, reason: "defer_after_failure", variant: null };
  }
  const missing = usageMissing(g);
  if (missing.length > 0) {
    return { ...base, show: false, reason: "gated", variant: null, gating: { ...base.gating, missing } };
  }
  // أجاب Q1–Q4 من قبل: لا يبقى إلا سؤال الاشتراك، وعند بلوغ نافذة Q5 فقط.
  if (g.hasSatisfactionOnly) {
    if (!intentAllowed(g)) {
      return {
        ...base,
        show: false,
        reason: "awaiting_intent",
        variant: null,
        gating: { ...base.gating, missing: ["intent_window"] },
      };
    }
    return { ...base, show: true, reason: "sustained", variant: "intent_followup" };
  }
  if (intentAllowed(g)) {
    return { ...base, show: true, reason: g.hasPriorUsage ? "prior" : "sustained", variant: "full" };
  }
  return { ...base, show: true, reason: "satisfaction", variant: "satisfaction" };
}

// ── التأجيل ──
export function snoozeUntilFrom(nowMs: number, days: number = SURVEY_SNOOZE_DAYS): number {
  return nowMs + days * 24 * 3600 * 1000;
}

// يوم UTC (YYYY-MM-DD) لمفتاح منع تكرار الانطباع في اليوم الواحد.
export function impressionDay(iso: string): string {
  return iso.slice(0, 10);
}

// ── هل دور شغال الآن؟ (بوابة العميل) ──
// أي رسالة مساعد بحالة streaming أو waiting في أي محادثة = الدور شغال؛
// المودال لا يفتح إطلاقًا في هذه الحالة (يُؤجَّل حتى انتهاء الدور).
export function isTurnInFlight(
  messages: Record<string, { role?: string; status?: string }[] | undefined>,
): boolean {
  for (const list of Object.values(messages ?? {})) {
    for (const m of list ?? []) {
      if (m?.role === "assistant" && (m.status === "streaming" || m.status === "waiting")) return true;
    }
  }
  return false;
}

// ── تحقق جسم الإرسال (submit) ──
// يقبل ثلاثة أشكال فقط:
//   full: Q1–Q4 + Q5 (كلها) — كالسابق تمامًا.
//   satisfaction_only: Q1–Q4 وQ5 غائب/فارغ — يُنشئ صفًا بقيمة pending.
//   intent_only: Q5 وحده — يُكمل صفًا معلّقًا (pending) فقط؛ المسار
//     يرفضه إن لم يوجد صف معلّق (409/400 حسب الحالة).
// أي مزيج آخر (مثلاً Q5 بلا Q1، أو Q1–Q3 فقط) → 400.
export type SubmitKind = "full" | "satisfaction_only" | "intent_only";

export type SubmitValidation =
  | {
      ok: true;
      kind: SubmitKind;
      benefited: string;
      taskDone: string;
      hadProblem: string;
      problemText: string | null;
      testimonial: string | null;
      subscriptionIntent: string | null;
    }
  | { ok: false; message: string };

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!t) return null;
  return t.slice(0, max);
};

function pick(v: unknown, allowed: readonly string[]): string | null {
  return typeof v === "string" && (allowed as readonly string[]).includes(v) ? v : null;
}

export function validateSurveySubmit(body: Record<string, unknown>): SubmitValidation {
  const benefited = pick(body.benefited, ["yes", "no"]);
  const taskDone = pick(body.taskDone, ["yes", "no", "partial"]);
  const hadProblem = pick(body.hadProblem, ["yes", "no"]);
  const testimonialAnswer = pick(body.testimonialAnswer, ["yes", "no"]);
  const subscriptionIntent = pick(body.subscriptionIntent, SURVEY_INTENT_VALUES);
  const q5Present = body.subscriptionIntent !== undefined && body.subscriptionIntent !== null && body.subscriptionIntent !== "";
  const q14Present = benefited !== null || taskDone !== null || hadProblem !== null || testimonialAnswer !== null;

  // Q5 وحده: إكمال المتابعة فقط.
  if (!q14Present) {
    if (subscriptionIntent) {
      return {
        ok: true,
        kind: "intent_only",
        benefited: "",
        taskDone: "",
        hadProblem: "",
        problemText: null,
        testimonial: null,
        subscriptionIntent,
      };
    }
    return { ok: false, message: "لازم تجاوب على كل الأسئلة عشان تبعت رأيك" };
  }

  // Q1–Q4 (مع Q5 أو بدونه): الأربعة إجبارية كما السابق.
  if (!benefited || !taskDone || !hadProblem || !testimonialAnswer) {
    return { ok: false, message: "لازم تجاوب على كل الأسئلة عشان تبعت رأيك" };
  }
  let problemText: string | null = null;
  if (hadProblem === "yes") {
    problemText = clean(body.problemText, 2000);
    if (!problemText) {
      return { ok: false, message: "اكتب المشكلة اللي واجهتك عشان نقدر نساعدك" };
    }
  }
  let testimonial: string | null = null;
  if (testimonialAnswer === "yes") {
    testimonial = clean(body.testimonial, 2000);
    if (!testimonial) {
      return { ok: false, message: "اكتب كلامك الحلو عن سيلينا" };
    }
  }
  if (subscriptionIntent) {
    return {
      ok: true,
      kind: "full",
      benefited,
      taskDone,
      hadProblem,
      problemText,
      testimonial,
      subscriptionIntent,
    };
  }
  if (q5Present) {
    // قيمة Q5 غير صالحة (مثلاً "maybe") — تُرفض بدل تجاهلها صامتًا.
    return { ok: false, message: "لازم تجاوب على كل الأسئلة عشان تبعت رأيك" };
  }
  return {
    ok: true,
    kind: "satisfaction_only",
    benefited,
    taskDone,
    hadProblem,
    problemText,
    testimonial,
    subscriptionIntent: null,
  };
}
