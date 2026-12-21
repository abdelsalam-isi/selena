// ═══════════════════════════════════════════════════════════════════
// daily-tokens.ts — النموذج اليومي (PLANS DAILY-TOKEN REVISION v2
// 2026-11-02 — أمر المالك ~03:38 + التصحيح ~03:42: تضخيم الباقات
// المدفوعة + ترحيل).
//
// v2 يغيّر v1 في نقطتين فقط — العدّ (مثل Claude) لم يمسّ:
// (1) ميزانيات مدفوعة مضاعفة ×2: PRO 3M / MAX 9M / ULTRA 27M —
//     محادثة 500K توكن (حقيقة أرضية من تحقيق الحرق: متوسط دور
//     الشغل 314K، و46 دورًا ≥500K، وأقصى دور 3.82M) تصبح كسرًا
//     صغيرًا من اليوم: 1/6 من يوم PRO، و1/18 من MAX، و1/54 من
//     ULTRA. FREE ثابتة 300K (المجاني ما زال لا يسع محادثة 500K
//     كاملة في يوم واحد — لكن مع البنك المرحّل (900K) يسعها).
// (2) ترحيل (ROLLOVER): غير المستهلَك من اليوم يُرحَّل تلقائيًا
//     إلى بنك المستخدم، بسقف 3× الميزانية اليومية (بنك بلا سقف
//     مرفوض: التزام تكلفة بلا حد). الاستهلاك: اليوم أولًا ثم
//     البنك. البنك لا ينجو من تخفيض الباقة: يُقصّ إلى سقف الباقة
//     الجديدة عند كل قراءة (يشمل انتهاء التجربة إلى FREE).
//
// تكلفة التغطية: الميزانية مقوّمة بالتكلفة (1 توكن = $0.04/M)
// فتكلفة أقصى استهلاك شهري = ميزانية × 30 × 0.04/1M دولار.
// بأمر المالك ~03:42 نُفذت الزيادات رغم أن MAX وULTRA تصبحان
// مدعومتيْن عند أقصى استهلاك على أساس الأسعار المترية (انظر
// التقرير §2: الدعم الصريح، لا خسارة صامتة). لكن المسار الافتراضي
// الحقيقي (Rooya باشتراك شهري ثابت — انظر التقرير §3) يجعل
// التكلفة الحدّية للتوكن ≈ 0، فأرقام الدعم هي السقف المتحفظ
// لا التكلفة المتوقعة.
//
// (1) وحدة الميزانية: 1 budget-token = $0.04 لكل مليون توكن
//     (سعر دخل DeepSeek Flash — أرخص موديل في التشكيلة). استهلاك
//     الطلب = in × (سعر الدخل / 0.04) + out × (سعر الخرج / 0.04).
//     هذا ترجمة Selena لمبدأ Claude «الموديل الأثقل يحرق أكثر في
//     الدور» — Anthropic لا تنشر معادلة وزن، فالمعادلة هنا معلنة
//     وقابلة للتدقيق، وليست منسوبة زورًا إلى Anthropic.
// (2) العدّ مثل Claude عمليًا: توكنات المزوّد المبلّغ عنها (input +
//     output) تشمل أصلًا إعادة إرسال السياق كاملًا + الملفات +
//     نتائج الأدوات، لأن هذا ما يُرسل فعلًا للمزوّد. لا عدّ رسائل.
// (3) يوم القاهرة عبر Intl (Africa/Cairo) — لا إزاحة ثابتة.
//     تصحيح مهم لملخص التكليف: القاهرة لها توقيت صيفي في 2026
//     (IANA: EET +2 شتاءً، EEST +3 صيفًا 24 أبريل – 30 أكتوبر
//     2026). منتصف الليل = 22:00 UTC شتاءً و 21:00 UTC صيفًا.
//     الكود يحوّل عبر Intl فيتعامل مع أي قاعدة IANA مستقبلية،
//     والاختبارات تثبت الحالتين بدل افتراض «لا DST».
// ═══════════════════════════════════════════════════════════════════

/** سعر الوحدة المرجعي: $ لكل مليون توكن (دخل DeepSeek Flash). */
export const BUDGET_UNIT_PRICE_PER_M = 0.04;

/**
 * أسعار المزوّد ($/M) كما في src/lib/selena/models.ts — يجب أن
 * تطابقها حرفيًا (الاختبار يفرض ذلك). "free" = 0. null = غير
 * معروف في التشكيلة (يُعامل كأثقل وزن + سجل — fail-safe).
 */
export const MODEL_PRICES: Record<string, { inputPerM: number; outputPerM: number }> = {
  deepseek: { inputPerM: 0.04, outputPerM: 0.64 },
  muse: { inputPerM: 0.10, outputPerM: 0.20 },
  hermes: { inputPerM: 0.70, outputPerM: 0.70 },
  qwen: { inputPerM: 0.26, outputPerM: 1.56 },
  jev: { inputPerM: 0.042, outputPerM: 0 },
};

/**
 * أثقل وزن معروف لكل جهة — لموديل مجهول (fail-safe لكل جهة
 * على حدة، لا وزن واحد للطرفين):
 * - دخل: Hermes 70B: 0.70/0.04 = 17.5
 * - خرج: Qwen3.5 Plus: 1.56/0.04 = 39 (أثقل خرج في التشكيلة —
 *   أعلى من Hermes، وهذا ما كشفه الاختبار؛ وزن موحّد 17.5 كان
 *   سيُقلّل خصم الخرج المجهول).
 */
export const HIGHEST_INPUT_WEIGHT = Math.max(
  ...Object.values(MODEL_PRICES).map((p) => p.inputPerM / BUDGET_UNIT_PRICE_PER_M),
);
export const HIGHEST_OUTPUT_WEIGHT = Math.max(
  ...Object.values(MODEL_PRICES).map((p) => p.outputPerM / BUDGET_UNIT_PRICE_PER_M),
);

/**
 * حلّ معرّف موديل (id من التشكيلة أو id مزوّد أو key) إلى key
 * القياس. null = مجهول → أعلى وزن + تحذير مسجّل (أبدًا صفر).
 */
export function resolveModelKey(model: string | null | undefined): string | null {
  const m = (model ?? "").trim().toLowerCase();
  if (!m) return null;
  if (MODEL_PRICES[m]) return m;
  if (m.includes("deepseek")) return "deepseek";
  if (m.includes("hermes")) return "hermes";
  if (m.includes("muse-spark") || m === "muse") return "muse";
  if (m.includes("qwen")) return "qwen";
  if (m.includes("jev")) return "jev";
  return null;
}

/**
 * توكنات الميزانية لطلب واحد. output يشمل reasoning tokens
 * (توكنات مولّدة) — المتصل يجمعها في outputTokens. cache_* لا
 * تُضاف منفصلة: توكنات دخل المزوّد المبلّغ عنها تشملها أصلًا
 * (افتراض موثّق؛ إن كان مزوّد يستثنيها فالخصم أقل بقليل).
 * Math.ceil: لا يُخصم أبدًا أقل من التكلفة الحقيقية.
 */
export function budgetTokensFor(
  model: string | null | undefined,
  inputTokens: number,
  outputTokens: number,
): { tokens: number; modelKey: string | null; unknownModel: boolean } {
  const key = resolveModelKey(model);
  const inW = key ? MODEL_PRICES[key].inputPerM / BUDGET_UNIT_PRICE_PER_M : HIGHEST_INPUT_WEIGHT;
  const outW = key ? MODEL_PRICES[key].outputPerM / BUDGET_UNIT_PRICE_PER_M : HIGHEST_OUTPUT_WEIGHT;
  if (!key) console.warn(`[daily-budget] unknown model "${String(model ?? "").slice(0, 80)}" — charged at highest weights in=${HIGHEST_INPUT_WEIGHT} out=${HIGHEST_OUTPUT_WEIGHT}`);
  const tokens = Math.ceil(Math.max(0, inputTokens) * inW + Math.max(0, outputTokens) * outW);
  return { tokens, modelKey: key, unknownModel: !key };
}

/** الميزانية اليومية لكل باقة (budget-tokens/يوم) — v2: المدفوعة ×2. */
export const DAILY_BUDGETS = {
  free: 300_000,
  pro: 3_000_000,
  max: 9_000_000,
  ultra: 27_000_000,
} as const;

/** محادثة ثقيلة مرجعية (حقيقة أرضية من تحقيق الحرق): 500K توكن. */
export const HEAVY_CONVERSATION_TOKENS = 500_000;

/** عدد محادثات 500K التي يسعها يوم الباقة (للعرض والتبرير). */
export function heavyConversationsPerDay(plan: string | null | undefined): number {
  const b = DAILY_BUDGETS[(plan as keyof typeof DAILY_BUDGETS) ?? "free"] ?? DAILY_BUDGETS.free;
  return Math.floor(b / HEAVY_CONVERSATION_TOKENS);
}

// ── بنك الترحيل (ROLLOVER) ─────────────────────────────────────────
// سقف البنك = 3× الميزانية اليومية. لماذا 3 وليس بلا سقف؟
// - بنك بلا سقف = التزام تكلفة بلا حد: مستخدم يدّخر شهورًا ثم
//   يحرق في يوم واحد ما يعادل ميزانيات شهر كامل.
// - 3× يكفي المعنى المقصود ("حقي كمستخدم"): غياب 3 أيام ثم يوم
//   ثقيل، أو محادثة 500K مدّخرة، دون أن يفتح ثغرة تكلفة.
// - أسوأ حالة ليوم واحد = يوم + بنك كامل = 4× اليومية (محدودة
//   ومعلنة)؛ وأسوأ شهر = 33× اليومية (30 يوم دخل + بنك كامل داخل
//   به الشهر) — لا أكثر، لأن البنك لا يخلق دخلًا جديدًا بل ينقل
//   الدخل عبر الزمن فقط (متوسط الحرق طويل المدى ≤ اليومية).
export const BANK_CAP_MULTIPLE = 3;

/** سقف بنك الترحيل لباقة (توكنات). */
export function bankCapFor(plan: string | null | undefined): number {
  const b = DAILY_BUDGETS[(plan as keyof typeof DAILY_BUDGETS) ?? "free"] ?? DAILY_BUDGETS.free;
  return BANK_CAP_MULTIPLE * b;
}

/** أقصى استهلاك في يوم واحد (يوم + بنك كامل). */
export function maxSingleDayTokens(plan: string | null | undefined): number {
  const b = DAILY_BUDGETS[(plan as keyof typeof DAILY_BUDGETS) ?? "free"] ?? DAILY_BUDGETS.free;
  return b + bankCapFor(plan);
}

/** قصّ رصيد بنك إلى سقف الباقة الحالية (يُفرض عند كل قراءة —
//  يشمل تخفيض الباقة وانتهاء التجربة إلى FREE دون كتابة خاصة). */
export function clampBank(balance: number, cap: number): number {
  return Math.min(Math.max(0, Math.floor(balance)), Math.max(0, cap));
}

/**
 * ترحيل نقي (بلا DB — للاختبار ولحساب plan-quota): أيام مكتملة
 * سابقة، كل يوم باستهلاكه. يرجع الرصيد الجديد + ما رُحّل فعلًا.
//  ملاحظة: أيام باستهلاك أعلى من اليومية لا تسحب من البنك (السحب
//  يتم عند الخصم، لا عند الترحيل) — غير المستهلَك فقط يترحّل.
 */
export function accrueBankPure(
  balance: number,
  cap: number,
  dailyBudget: number,
  usedByDay: number[],
): { balance: number; accrued: number } {
  let b = clampBank(balance, cap);
  let accrued = 0;
  for (const used of usedByDay) {
    if (b >= cap) break;
    const unused = Math.max(0, dailyBudget - Math.max(0, used));
    const add = Math.min(unused, cap - b);
    b += add;
    accrued += add;
  }
  return { balance: b, accrued };
}

/**
 * تقسيم خصم نقي: اليوم أولًا ثم البنك (ترتيب الاستهلاك المعلن).
//  يرجع الجزأين + العجز (سباق فقط — البوابة فحصت الإجمالي قبله).
 */
export function splitDeductPure(
  todayRemaining: number,
  bank: number,
  tokens: number,
): { todayPart: number; bankPart: number; shortfall: number } {
  const t = Math.max(0, tokens);
  const todayPart = Math.min(t, Math.max(0, todayRemaining));
  const rest = t - todayPart;
  const bankPart = Math.min(rest, Math.max(0, bank));
  return { todayPart, bankPart, shortfall: rest - bankPart };
}

/** نص الترحيل للمستخدم (سقف بنكه). */
export function rolloverNoteAr(plan: string | null | undefined): string {
  return `غير المستهلَك من ميزانيتك اليومية يُرحَّل تلقائيًا لرصيدك حتى ${bankCapFor(plan).toLocaleString("en-US")} توكن، وتقدر تستخدمه في أي يوم تاني.`;
}

/** الدور القياسي: 2000 دخل + 500 خرج على DeepSeek = 10,000. */
export const STANDARD_TURN_TOKENS = 10_000;

/** عدد الأدوار القياسية اليومية لكل باقة (للعرض فقط). */
export function standardTurnsPerDay(plan: string): number {
  const b = DAILY_BUDGETS[(plan as keyof typeof DAILY_BUDGETS) ?? "free"] ?? DAILY_BUDGETS.free;
  return Math.floor(b / STANDARD_TURN_TOKENS);
}

// ── يوم القاهرة عبر Intl ────────────────────────────────────────────

const CAIRO_TZ = "Africa/Cairo";

const cairoPartsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: CAIRO_TZ, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

export function cairoDayParts(date: Date): { y: number; m: number; d: number } {
  const parts = cairoPartsFmt.formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: get("year"), m: get("month"), d: get("day") };
}

/** مفتاح يوم القاهرة YYYY-MM-DD للّحظة المعطاة. */
export function cairoDayKey(date = new Date()): string {
  const { y, m, d } = cairoDayParts(date);
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** إزاحة القاهرة (بالمللي ثانية) عند لحظة UTC معطاة، عبر Intl. */
function cairoOffsetMs(utcDate: Date): number {
  const parts = cairoPartsFmt.formatToParts(utcDate);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(utcDate.getTime() / 1000) * 1000;
}

/**
 * لحظة UTC لمنتصف ليل يوم قاهرة معطى (YYYY-MM-DD). تكرار حتى
 * يستقر (يوم الانتقال الصيفي يبدأ 00:00 بالتوقيت الجديد — التكرار
 * يلتقطه؛ عادة يستقر من أول محاولة).
 */
export function cairoMidnightUtc(cairoDay: string): Date {
  const [y, m, d] = cairoDay.split("-").map(Number);
  let guess = new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
  for (let i = 0; i < 4; i++) {
    const midnight = new Date(guess.getTime() - cairoOffsetMs(guess));
    if (cairoDayKey(midnight) === cairoDay) return midnight;
    guess = midnight;
  }
  return guess;
}

/** نافذة [start, end) ليوم القاهرة الحالي — لعدّ صفوف CreditUsage. */
export function cairoDayWindow(now = new Date()): { start: Date; end: Date; dayKey: string } {
  const dayKey = cairoDayKey(now);
  const start = cairoMidnightUtc(dayKey);
  const [y, m, d] = dayKey.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1, 12, 0, 0));
  const end = cairoMidnightUtc(cairoDayKey(next));
  return { start, end, dayKey };
}

/** لحظة التجديد القادمة = منتصف ليل القاهرة التالي. */
export function nextCairoMidnight(now = new Date()): Date {
  return cairoDayWindow(now).end;
}

/** نص التجديد للمستخدم (دائمًا يومي الآن). */
export function renewalAr(): string {
  return "غدًا 00:00 بتوقيت القاهرة";
}

// ── تحويلات الأسطح إلى توكنات ───────────────────────────────────────
// كل تحويل موسوم: COST (من سعر مزوّد حقيقي) أو RATIONING (تقنين
// لأن التكلفة الحدّية ~0 اليوم — ليس سعر تكلفة، ولا يُعرض كذلك).

/**
 * النطق: RATIONING. المسار الافتراضي edge عبر Hermes بتكلفة حدّية
 * ~0$ (لا سعر منشور في الكود؛ elevenlabs يحتاج مفتاحًا وسعره غير
 * موجود في الكود فلا يُبنى عليه سعر). المعدل يحفظ سقف FREE القديم
 * بالضبط: 300,000 / 30,000 = 10 دقائق/يوم كما كان. v2: PRO 100
 * دقيقة/يوم، MAX 300، ULTRA 900 (معادلات تقنين، ليست تكلفة).
 */
export const TTS_MINUTE_BUDGET_TOKENS = 30_000;
export const TTS_MINUTE_KIND = "RATIONING" as const;

/**
 * اختبار موسيقى (singWav): RATIONING — تكلفة الغناء غير مسعّرة
 * في الكود إطلاقًا. المعدل يحفظ سقف FREE القديم بالضبط:
 * 300,000 / 150,000 = اختباران/يوم كما كان. v2: PRO 20، MAX 60،
 * ULTRA 180 معادل توليد/يوم.
 */
export const MUSIC_GENERATION_BUDGET_TOKENS = 150_000;
export const MUSIC_GENERATION_KIND = "RATIONING" as const;

/**
 * محاضرة فيديو: RATIONING — القيد الحقيقي هو حصة HeyGen
 * المجانية اليومية الخارجية (~1000 وحدة/يوم على مستوى المنصة،
 * ووحدات المحاضرة الواحدة غير موثّقة في الكود فلا يُخترع
 * معدّل وحدات). السعر هنا لكل دقيقة خرج، والمحاضرة تُخصم عند
 * قبول Forge بسقف طول باقتك × المعدل (سعر ثابت معلن للمحاضرة).
 * FREE: محاضرة 5 دقائق = 250,000 (83% من يومها) — المحاضرة
 * قرار يومي ثقيل للمجاني، كما يجب أن تكون. v2: محاضرة PRO
 * 10 دقائق = 500,000 (1/6 يومها)، MAX 20 دقيقة = 1,000,000
 * (1/9 يومها)، ULTRA 30 دقيقة = 1,500,000 (1/18 يومها).
 */
export const LECTURE_MINUTE_BUDGET_TOKENS = 50_000;
export const LECTURE_MINUTE_KIND = "RATIONING" as const;

/** سعر محاضرة كاملة عند سقف طول الباقة (دقائق). */
export function lectureFlatTokens(lengthMinutesMax: number): number {
  return LECTURE_MINUTE_BUDGET_TOKENS * Math.max(1, lengthMinutesMax);
}

/** تكلفة النطق لعدد دقائق (800 حرف ≈ دقيقة — نفس القياس القديم). */
export function ttsTokensForMinutes(minutes: number): number {
  return TTS_MINUTE_BUDGET_TOKENS * Math.max(1, Math.ceil(minutes));
}

/** ملخص رصيد للعرض: مستهلَك/سقف/متبقّي + لحظة التجديد. */
export function budgetBalance(used: number, budget: number, now = new Date()): {
  used: number; budget: number; remaining: number; resetAt: string; resetAr: string;
} {
  return {
    used,
    budget,
    remaining: Math.max(0, budget - used),
    resetAt: nextCairoMidnight(now).toISOString(),
    resetAr: renewalAr(),
  };
}

/**
 * تكلفة التغطية القصوى: الميزانية كلها × $0.04/M — بُنيت
 * الميزانية على التكلفة فالتكلفة القصوى محدودة بالبناء نفسه.
 * (budget × 0.04 / 1M دولار؛ × 50 = جنيه بافتراض FX.)
 * هذه تكلفة اليوم الواحد عند أقصى استهلاك.
 */
export function maxUseCostEgp(budget: number, fxEgpPerUsd = 50): number {
  return (budget * BUDGET_UNIT_PRICE_PER_M) / 1_000_000 * fxEgpPerUsd;
}

/**
 * تكلفة أقصى استهلاك شهري (30 يوم دخل يومي كامل، بلا بنك).
 * هامش الباقة = السعر − هذه القيمة (سالب = دعم صريح).
 */
export function monthlyMaxUseCostEgp(budget: number, fxEgpPerUsd = 50): number {
  return maxUseCostEgp(budget, fxEgpPerUsd) * 30;
}

/**
 * تكلفة أسوأ شهر مع بنك ممتلئ (33× اليومية: 30 يوم دخل + بنك
 * كامل داخل به الشهر). البنك لا يرفع متوسط الحرق طويل المدى،
 * لكن هذه هي القيمة القصوى المطلقة لشهر واحد.
 */
export function maxBankMonthCostEgp(budget: number, fxEgpPerUsd = 50): number {
  return maxUseCostEgp(budget, fxEgpPerUsd) * (30 + BANK_CAP_MULTIPLE);
}
