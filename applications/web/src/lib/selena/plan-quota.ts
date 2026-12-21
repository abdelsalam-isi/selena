// ═══════════════════════════════════════════════════════════════════
// plan-quota.ts — عدّاد الباقات الدائم + سياسة FAIL-CLOSED
// (DAILY-TOKEN REVISION v2 2026-11-02).
//
// العدّاد = صفوف CreditUsage بالفعل `plan:<surface>` ووحدات في
// quotaCharged (يبقى عبر إعادة التشغيل؛ بديل جدول PlanUsageDaily
// المقترح — انظر plans.ts). سطح "dailyBudget" هو الميزانية اليومية
// المشتركة (صفوف `plan:dailyBudget`)؛ باقي الأسطح سقوف تقنية يومية.
//
// v2 — بنك الترحيل (ROLLOVER):
// - صف Setting `plan.bank.<uid>` = { balance, lastAccruedDay }.
//   لا جداول Prisma جديدة. البنك يُحسب كسولًا (lazy) عند كل قراءة:
//   كل يوم مكتمل منذ آخر ترحيل يُرحَّل غيرُ مستهلَكه (سقف 3×
//   اليومية)، ثم يُثبَّت lastAccruedDay مع الرصيد في كتابة واحدة
//   — فلا عدّ مزدوج أبدًا: فشل التثبيت يعيد الحساب من نفس النقطة.
// - قاعدة القطع: الترحيل يغطي حتى 370 يومًا مكتملًا للوراء؛ ما
//   أقدم من ذلك يُسقط (مستخدم غائب > سنة — والبنك أصلًا مسقوف).
//   لا ترحيل رجعي لأيام ما قبل أول وصول: أول قراءة تنشئ بنكًا
//   صفريًا بمرساة أمس (lastAccruedDay = أمس) وتثبّته فورًا —
//   فيوم الوصول الأول نفسه أول يوم مؤهل للترحيل (يُرحَّل عند
//   الوصول التالي)، وأيام ما قبله لا تُحتسب أبدًا (لا مال وهمي
//   ليوم لم يوجد فيه المستخدم، ولا مكافأة رجعية عن أيام v1).
// - ترتيب الاستهلاك: اليوم أولًا ثم البنك (splitDeductPure).
// - سقف البنك يُفرض عند كل قراءة (clamp) — فيشمل تخفيض الباقة
//   وانتهاء التجربة إلى FREE دون كتابة خاصة؛ وفرع تطبيق الـ
//   pending يقصّ البنك صراحةً أيضًا.
// - أمان الفشل: فشل قراءة/كتابة البنك في بوابة ما قبل الدور →
//   unavailable (fail-closed)؛ فشل خصم البنك بعد خدمة مقبولة
//   (محاضرة/دور) → تحذير مسجّل وعجز معلن، لا إفشال لخدمة سُلّمت.
//   سباقان متزامنان قد يفقدان خصمًا واحدًا (نفس تسامح تجاوز
//   الدور الواحد الموثّق في v1) — لا خلق مال وهمي أبدًا.
//
// سياسة الفشل (كما في التصميم — تعكس fail-open القديم عمدًا):
// - خدمة بعيدة غير متاحة + عدّاد محلي سليم → العدّاد المحلي مرجع.
// - عدّاد محلي غير متاح (خطأ DB) → unavailable → المتصل يحجب
//   الإجراء برسالة صريحة (503 + QUOTA_UNAVAILABLE_AR). أبدًا
//   fail-open، أبدًا صمت، أبدًا نجاح كاذب.
// - (سابقًا: استثناء عدّ الترحيب — أُلغي في إصلاح سلامة الفوترة
//   2026-11-04: خطأ عدّ الترحيب الآن fail-closed في credits.ts.)
//
// تغيير/إلغاء/تجربة عند منتصف الليل التالي: تغيير الباقة أو
// الإلغاء لا يسري فورًا بل يُسجَّل pending ويُطبَّق عند منتصف ليل
// القاهرة التالي (دورة الاشتراك اليومية). التجربة: 7 أيام بميزانية
// MAX كاملة ثم عودة تلقائية إلى FREE، مرة واحدة لكل حساب.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import {
  capFor, effectiveCapFor, planDef, cairoDayWindow, renewalAr, overLimitMessage,
  combinedOverLimitMessage, QUOTA_UNAVAILABLE_AR,
  isUnlimitedWindow, isFreeCutoffActive, unlimitedWindowEnd, UNLIMITED_OFFER_ENDS_AR,
  LIVE_TRIAL_MINUTES, LIVE_TRIAL_USED_AR, type PlanId, type PlanSurface,
} from "./plans";
import {
  budgetTokensFor, budgetBalance, nextCairoMidnight, cairoDayKey, cairoMidnightUtc,
  bankCapFor, clampBank, accrueBankPure, splitDeductPure, rolloverNoteAr,
  TTS_MINUTE_BUDGET_TOKENS, MUSIC_GENERATION_BUDGET_TOKENS,
  LECTURE_MINUTE_BUDGET_TOKENS,
} from "./daily-tokens";

export const PLAN_USAGE_ACTION_PREFIX = "plan:";
export const DAILY_BUDGET_ACTION = "plan:dailyBudget";

function actionFor(surface: PlanSurface): string {
  return `${PLAN_USAGE_ACTION_PREFIX}${surface}`;
}

export interface PlanCheck {
  allowed: boolean;
  used: number;
  cap: number;
  remaining: number;
  period: "day";
  renewalAr: string;
  /** true = العدّاد نفسه غير متاح → المتصل يحجب برسالة الخدمة */
  unavailable?: boolean;
  messageAr?: string;
  /** حقول الميزانية المدمجة (لسطح dailyBudget فقط) */
  bank?: number;
  bankCap?: number;
  todayRemaining?: number;
  totalRemaining?: number;
  /** UNLIMITED-OFFER-20261115: النافذة سارية — السماح من العرض لا من الأرقام */
  unlimited?: boolean;
}

/** نافذة اليوم الحالي (القاهرة) — كل العدّادات يومية الآن. */
function dayWindow(now = new Date()): { start: Date; end: Date } {
  const w = cairoDayWindow(now);
  return { start: w.start, end: w.end };
}

/** مفتاح يوم القاهرة التالي/السابق (حساب تقويمي، لا Intl إضافي). */
function nextCairoDayKey(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  return cairoDayKey(new Date(Date.UTC(y, m - 1, d + 1, 12, 0, 0)));
}
function prevCairoDayKey(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  return cairoDayKey(new Date(Date.UTC(y, m - 1, d - 1, 12, 0, 0)));
}

/** نافذة [start, end) ليوم قاهرة معطى (لترحيل الأيام المكتملة). */
function cairoDayWindowForKey(dayKey: string): { start: Date; end: Date } {
  return { start: cairoMidnightUtc(dayKey), end: cairoMidnightUtc(nextCairoDayKey(dayKey)) };
}

/** عدد الوحدات المستهلكة في نافذة معطاة. يرمي عند خطأ DB (عمدًا — المتصل يحوّله unavailable). */
export async function planUsedInWindow(uid: string, surface: PlanSurface, start: Date, end: Date): Promise<number> {
  const rows = await db.creditUsage.findMany({
    where: {
      userId: uid,
      action: actionFor(surface),
      status: { in: ["executed", "succeeded", "failed"] },
      createdAt: { gte: start, lt: end },
    },
    select: { quotaCharged: true },
  });
  return rows.reduce((sum, r) => sum + (r.quotaCharged || 0), 0);
}

/** توكنات الميزانية المعفاة من الخصم (سوبر أدمن/ترحيبي) في نافذة معطاة.
 *  أدوار المعفيين تُعَدّ في TokenUsageEvent (budgetPart="exempt") ولا تنشئ
 *  صف plan:dailyBudget أبدًا — فالعدّاد (planUsed) لا يراها، والسوبر أدمن
 *  يرى صفرًا رغم استهلاكه الحقيقي. تُرجع بوحدات الميزانية المرجّحة
 *  (نفس budgetTokensFor اللي استخدمها chargeModelUsage) — لا raw totalTokens.
 *  mandatory منها مُحتسب أصلًا عبر صفوف الخصم فلا يُضاف (exempt فقط).
 *  عرض فقط (planUsageSummary) — لا يمس البوابة ولا الخصم ولا البنك.
 *  يرمي عند خطأ DB (المتصل يحوّله unavailable). */
async function exemptBudgetTokensUsedInWindow(uid: string, start: Date, end: Date): Promise<number> {
  const events = await db.tokenUsageEvent.findMany({
    where: {
      userId: uid,
      budgetPart: "exempt",
      createdAt: { gte: start, lt: end },
    },
    select: { model: true, inputTokens: true, outputTokens: true, reasoningTokens: true },
  });
  let sum = 0;
  for (const e of events) {
    const { tokens } = budgetTokensFor(e.model, e.inputTokens ?? 0, (e.outputTokens ?? 0) + (e.reasoningTokens ?? 0));
    sum += tokens;
  }
  return sum;
}

/** عدد الوحدات المستهلكة في نافذة اليوم الحالي. يرمي عند خطأ DB (عمدًا — المتصل يحوّله unavailable). */
export async function planUsed(uid: string, surface: PlanSurface, now = new Date()): Promise<number> {
  const { start, end } = dayWindow(now);
  return planUsedInWindow(uid, surface, start, end);
}

// ── LIVE-TRIAL-1MIN (أمر المالك 2026-11-07) ────────────────────────
// دقيقة الوضع الحي المجانية: مرة واحدة لكل مستخدم، مدى الحياة، لا
// كل يوم. تسري فقط عندما يكون سقف باقة المستخدم 0 (FREE — بمن فيهم
// مستخدمو تجربة الداشبورد الذين يُحلّون إلى free). السجل هو عدّ
// صفوف `plan:liveMinutes` عبر كل الأيام: أول سكّ يكتب الصف، فكل
// سكّ لاحق يرى المستهلَك ≥ 1 ويُرفض. لا صف Setting جديد ولا جدول
// جديد — نفس صفوف العدّاد القائمة. الباقات المدفوعة لا تدخل هذا
// الفرع أبدًا (سقفها اليومي هو المرجع). مستخدم كان مدفوعًا ثم عاد
// إلى FREE وقد استهلك live من قبل لا يحصل على تجربة (استهلك فعلًا).
// يرمي عند خطأ DB (عمدًا — المتصل يحوّله unavailable، fail-closed).
export async function liveTrialUsed(uid: string): Promise<number> {
  const rows = await db.creditUsage.findMany({
    where: {
      userId: uid,
      action: actionFor("liveMinutes"),
      status: { in: ["executed", "succeeded", "failed"] },
    },
    select: { quotaCharged: true },
  });
  return rows.reduce((sum, r) => sum + (r.quotaCharged || 0), 0);
}

/**
 * LIVE-TRIAL-1MIN: هل أي سكّ ناجح لهذا المستخدم هو الدقيقة التجريبية؟
 * نعم عندما يكون سقف باقته الفعالة 0 — فلا سكّ ناجح آخر ممكن له.
 * تُستخدم من بوابة المحفظة (credits.ts) ومن مساري السكّ لتمييز
 * التجربة دون تمرير علامات عبر طبقات الفوترة.
 */
export async function isLiveTrialPlan(uid: string, legacyPlan?: string | null): Promise<boolean> {
  const plan = await resolveUserPlanId(uid, legacyPlan);
  return capFor(plan, "liveMinutes") === 0;
}

// ── بنك الترحيل (ROLLOVER) ─────────────────────────────────────────
/** أقصى أيام مكتملة يُرحَّل عنها عند القراءة (قاعدة قطع موثّقة). */
export const BANK_ACCRUAL_MAX_DAYS = 370;

function bankKey(uid: string): string {
  return `plan.bank.${String(uid).replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

export interface BankState {
  balance: number;
  cap: number;
  lastAccruedDay: string;
}

async function writeBank(uid: string, balance: number, lastAccruedDay: string): Promise<void> {
  const key = bankKey(uid);
  const value = JSON.stringify({ balance, lastAccruedDay });
  await db.setting.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
}

/**
 * قراءة البنك مع ترحيل كسول للأيام المكتملة. يرمي عند خطأ DB
 * (المتصل يحوّله unavailable — fail-closed). فشل تثبيت الترحيل
 * لا يضاعف: lastAccruedDay لا يتقدم إلا مع رصيد يشمل الترحيل.
 */
export async function getBank(uid: string, plan: string | null | undefined, now = new Date()): Promise<BankState> {
  const cap = bankCapFor(plan);
  const today = cairoDayKey(now);
  const row = await db.setting.findUnique({ where: { key: bankKey(uid) } }).catch(() => null);
  let balance = 0;
  let lastAccrued: string | null = null;
  if (!row?.value) {
    // صف جديد: المرساة = أمس (أي يوم ≤ أمس غير مؤهل — لا ترحيل
    // رجعي ولا مال وهمي ليوم لم يوجد فيه المستخدم). يُثبَّت فورًا:
    // بلا تثبيت، وصول اليوم التالي لن يجد صفًا فيعيد التهيئة
    // ويضيع ترحيل اليوم الأول. فشل التثبيت → تحذير، والوصول
    // التالي يعيد المحاولة (لا مال يُخلق من الفشل).
    lastAccrued = prevCairoDayKey(today);
    try {
      await writeBank(uid, 0, lastAccrued);
    } catch (err) {
      console.warn(`[rollover] bank init persist failed (uid=${String(uid).slice(0, 12)}): ${String((err as Error)?.message ?? err).slice(0, 120)}`);
    }
    return { balance: 0, cap, lastAccruedDay: lastAccrued };
  }
  try {
    const parsed = JSON.parse(row.value) as { balance?: unknown; lastAccruedDay?: unknown };
    balance = clampBank(typeof parsed.balance === "number" ? parsed.balance : 0, cap);
    lastAccrued = typeof parsed.lastAccruedDay === "string" && parsed.lastAccruedDay ? parsed.lastAccruedDay : prevCairoDayKey(today);
  } catch {
    // صف بنك تالف → صفر متحفظ (لا مال وهمي أبدًا) + مرساة أمس + تثبيت
    console.warn(`[rollover] corrupt bank row (uid=${String(uid).slice(0, 12)}) — treated as zero`);
    lastAccrued = prevCairoDayKey(today);
    try {
      await writeBank(uid, 0, lastAccrued);
    } catch { /* أفضل-جهد */ }
    return { balance: 0, cap, lastAccruedDay: lastAccrued };
  }
  if (lastAccrued < today) {
    const days: string[] = [];
    let d = nextCairoDayKey(lastAccrued);
    while (d < today && days.length < BANK_ACCRUAL_MAX_DAYS) {
      days.push(d);
      d = nextCairoDayKey(d);
    }
    const budget = capFor(plan, "dailyBudget");
    const usedByDay: number[] = [];
    for (const day of days) {
      const w = cairoDayWindowForKey(day);
      usedByDay.push(await planUsedInWindow(uid, "dailyBudget", w.start, w.end));
    }
    const accrued = accrueBankPure(balance, cap, budget, usedByDay);
    balance = accrued.balance;
    const newLast = prevCairoDayKey(today);
    try {
      await writeBank(uid, balance, newLast);
    } catch (err) {
      console.warn(`[rollover] bank persist failed (uid=${String(uid).slice(0, 12)}) — accrual recomputed next access: ${String((err as Error)?.message ?? err).slice(0, 120)}`);
    }
    lastAccrued = newLast;
  }
  return { balance: clampBank(balance, cap), cap, lastAccruedDay: lastAccrued };
}

/** قصّ بنك مستخدم إلى سقف باقته الحالية (أفضل-جهد — عند تطبيق pending). */
export async function clampBankToPlan(uid: string, plan: string | null | undefined): Promise<void> {
  const cap = bankCapFor(plan);
  try {
    const row = await db.setting.findUnique({ where: { key: bankKey(uid) } }).catch(() => null);
    if (!row?.value) return;
    const parsed = JSON.parse(row.value) as { balance?: unknown; lastAccruedDay?: unknown };
    const balance = clampBank(typeof parsed.balance === "number" ? parsed.balance : 0, cap);
    const lastAccrued = typeof parsed.lastAccruedDay === "string" && parsed.lastAccruedDay ? parsed.lastAccruedDay : cairoDayKey();
    if (balance !== parsed.balance) {
      await writeBank(uid, balance, lastAccrued).catch(() => undefined);
    }
  } catch { /* أفضل-جهد: القصّ عند القراءة يغطي الباقي */ }
}

/** خصم جزء من البنك (يقرأ طازجًا؛ يقصّ إلى سقف الباقة الحالية أولًا؛ لا يخلق رصيدًا أبدًا). يرجع ما خُصم فعلًا. */
async function decrementBank(uid: string, part: number, cap: number): Promise<number> {
  if (part <= 0) return 0;
  const key = bankKey(uid);
  const row = await db.setting.findUnique({ where: { key } }).catch(() => null);
  if (!row?.value) return 0;
  let balance = 0;
  let lastAccrued = cairoDayKey();
  try {
    const parsed = JSON.parse(row.value) as { balance?: unknown; lastAccruedDay?: unknown };
    balance = clampBank(typeof parsed.balance === "number" ? parsed.balance : 0, cap);
    lastAccrued = typeof parsed.lastAccruedDay === "string" && parsed.lastAccruedDay ? parsed.lastAccruedDay : lastAccrued;
  } catch { return 0; }
  const actual = Math.min(part, balance);
  if (actual <= 0) return 0;
  await writeBank(uid, balance - actual, lastAccrued);
  return actual;
}

/** الميزانية المدمجة: اليوم + البنك. يرمي عند خطأ DB (fail-closed عند المتصل). */
export interface CombinedBudget {
  usedToday: number;
  budget: number;
  todayRemaining: number;
  bank: number;
  bankCap: number;
  totalRemaining: number;
  totalAvailable: number;
  resetAt: string;
  /** UNLIMITED-OFFER-20261115: النافذة سارية — البوابات تسمح رغم الأرقام. */
  unlimited: boolean;
  /** UNLIMITED-OFFER-20261115: القطع المجاني بعد النافذة سارٍ (الميزانية صفر). */
  freeCutoff: boolean;
}

export async function combinedBudget(
  uid: string,
  plan: string | null | undefined,
  now = new Date(),
): Promise<CombinedBudget> {
  const budget = capFor(plan, "dailyBudget");
  const usedToday = await dailyBudgetUsed(uid, now);
  const bank = await getBank(uid, plan, now);
  const todayRemaining = Math.max(0, budget - usedToday);
  // UNLIMITED-OFFER-20261115:
  // - داخل النافذة: الأرقام حقيقية (العدّ مستمر — العرض يرفع
  //   البوابة لا العدّ)، والسماح تقرره علامة unlimited عند المتصلين.
  // - بعد النافذة والمجاني: الميزانية صفر والبنك لا ينقذها —
  //   totalRemaining = 0 رغم رصيد البنك المخزّن (يبقى محفوظًا؛ إن
  //   اشترك لاحقًا عاد صالحًا عبر قصّ البنك لسقف باقته الجديدة).
  //   الباقات المدفوعة لا يمسّها شيء هنا.
  const unlimited = isUnlimitedWindow(now);
  const freeCutoff = isFreeCutoffActive(plan, now);
  return {
    usedToday,
    budget: freeCutoff ? 0 : budget,
    todayRemaining: freeCutoff ? 0 : todayRemaining,
    bank: bank.balance,
    bankCap: bank.cap,
    totalRemaining: freeCutoff ? 0 : todayRemaining + bank.balance,
    totalAvailable: freeCutoff ? 0 : budget + bank.balance,
    resetAt: nextCairoMidnight(now).toISOString(),
    unlimited,
    freeCutoff,
  };
}

/** خصم مدمج: اليوم أولًا ثم البنك. يرمي عند فشل صف اليوم (قبل لمس البنك)؛ عجز البنك يُرجع لا يُرمى. */
export interface DeductResult {
  todayPart: number;
  bankPart: number;
  shortfall: number;
}

export async function deductCombined(
  uid: string,
  plan: string | null | undefined,
  tokens: number,
  now = new Date(),
): Promise<DeductResult> {
  const c = await combinedBudget(uid, plan, now);
  const split = splitDeductPure(c.todayRemaining, c.bank, tokens);
  if (split.todayPart > 0) {
    await consumePlanQuotaRow(uid, "dailyBudget", split.todayPart);
  }
  let bankActual = 0;
  if (split.bankPart > 0) {
    try {
      bankActual = await decrementBank(uid, split.bankPart, c.bankCap);
    } catch (err) {
      console.warn(`[rollover] bank decrement failed (uid=${String(uid).slice(0, 12)}, part=${split.bankPart}): ${String((err as Error)?.message ?? err).slice(0, 120)}`);
    }
  }
  return {
    todayPart: split.todayPart,
    bankPart: bankActual,
    shortfall: split.shortfall + (split.bankPart - bankActual),
  };
}

/** إنشاء صف استهلاك خام (يفصل اليوم عن البنك لتجنب التكرار). */
async function consumePlanQuotaRow(uid: string, surface: PlanSurface, units: number): Promise<void> {
  await db.creditUsage.create({
    data: {
      userId: uid.slice(0, 64),
      action: actionFor(surface),
      quotaCharged: Math.max(0, Math.floor(units)),
      status: "executed",
      detail: "plan-quota",
    },
  });
}

/** توكنات الميزانية المستهلكة اليوم. */
export async function dailyBudgetUsed(uid: string, now = new Date()): Promise<number> {
  return planUsed(uid, "dailyBudget", now);
}

/** فحص بلا استهلاك. لا يرمي أبدًا — خطأ DB يرجع unavailable. لسطح dailyBudget: بوابة مدمجة (اليوم + البنك). */
export async function checkPlanQuota(
  uid: string,
  plan: string | null | undefined,
  surface: PlanSurface,
  units = 1,
): Promise<PlanCheck> {
  if (surface === "dailyBudget") {
    const cap = effectiveCapFor(plan, "dailyBudget");
    // UNLIMITED-OFFER-20261115: النافذة تُفحص قبل العدّاد — عطل
    // العدّاد داخلها لا يحجب (العرض غير مشروط)، وبعدها المجاني صفر
    // عبر combinedBudget (totalRemaining = 0) فيُرفض تلقائيًا هنا.
    const windowActive = isUnlimitedWindow();
    try {
      const c = await combinedBudget(uid, plan);
      const allowed = c.unlimited || c.totalRemaining >= units;
      return {
        allowed,
        used: c.usedToday,
        cap: c.budget,
        remaining: c.totalRemaining,
        period: "day",
        renewalAr: renewalAr(),
        messageAr: allowed ? undefined : combinedOverLimitMessage(plan, c.usedToday, c.budget, c.bank),
        bank: c.bank,
        bankCap: c.bankCap,
        todayRemaining: c.todayRemaining,
        totalRemaining: c.totalRemaining,
        unlimited: c.unlimited,
      };
    } catch {
      if (windowActive) {
        // عدّاد غير مقروء داخل النافذة: سماح مع استهلاك مجهول
        // (صفر هنا = "غير معروف" لا "صفر حقيقي" — العدّ بعد الدور
        // يسجّل الاستهلاك الحقيقي حين يعود العدّاد).
        return {
          allowed: true, used: 0, cap, remaining: 0, period: "day",
          renewalAr: renewalAr(), unlimited: true,
        };
      }
      return {
        allowed: false, used: 0, cap, remaining: 0, period: "day",
        renewalAr: renewalAr(), unavailable: true, messageAr: QUOTA_UNAVAILABLE_AR,
      };
    }
  }
  const cap = effectiveCapFor(plan, surface);
  // LIVE-TRIAL-1MIN: سقف 0 لسطح liveMinutes يعني أن الدقيقة اليومية
  // غير موجودة أصلًا — فيدخل فرع التجربة مدى الحياة بدلًا من المنطق
  // اليومي (الذي كان سيرفض أي سكّ: 0+1 <= 0 = خطأ). السقوف المدفوعة
  // (> 0) تستمر على المنطق اليومي أدناه بلا أي تغيير.
  if (surface === "liveMinutes" && cap === 0) {
    // UNLIMITED-OFFER-20261115: داخل النافذة الدقيقة بلا حد؛ بعدها
    // التجربة مقطوعة للمجاني (isFreeCutoffActive) حتى لو لم
    // تُستهلك من قبل — "لا تجربة مجانية" تعني ذلك حرفيًا.
    // ملاحظة: cap === 0 هنا يعني plan مجاني (أو غير معروف يُحلّ
    // إلى مجاني) — ففحص القطع على plan نفسه كافٍ.
    const windowActive = isUnlimitedWindow();
    try {
      const usedAllTime = await liveTrialUsed(uid);
      const allowed = windowActive || (!isFreeCutoffActive(plan) && usedAllTime + units <= LIVE_TRIAL_MINUTES);
      return {
        allowed,
        used: usedAllTime,
        cap: LIVE_TRIAL_MINUTES,
        remaining: Math.max(0, LIVE_TRIAL_MINUTES - usedAllTime),
        period: "day",
        renewalAr: renewalAr(),
        messageAr: allowed ? undefined : LIVE_TRIAL_USED_AR,
        unlimited: windowActive,
      };
    } catch {
      if (windowActive) {
        return {
          allowed: true, used: 0, cap: LIVE_TRIAL_MINUTES, remaining: 0, period: "day",
          renewalAr: renewalAr(), unlimited: true,
        };
      }
      return {
        allowed: false, used: 0, cap: LIVE_TRIAL_MINUTES, remaining: 0, period: "day",
        renewalAr: renewalAr(), unavailable: true, messageAr: QUOTA_UNAVAILABLE_AR,
      };
    }
  }
  try {
    const used = await planUsed(uid, surface);
    // UNLIMITED-OFFER-20261115: داخل النافذة كل الأسطح التقنية بلا
    // حد؛ بعدها cap الفعلي صفر للمجاني (effectiveCapFor أعلاه)
    // فيُرفض أي استهلاك جديد — "الباقة المجانية صفر" على كل الأسطح.
    const windowActive = isUnlimitedWindow();
    const allowed = windowActive || used + units <= cap;
    return {
      allowed,
      used,
      cap,
      remaining: Math.max(0, cap - used),
      period: "day",
      renewalAr: renewalAr(),
      messageAr: allowed ? undefined : overLimitMessage(plan, surface, used, cap),
      unlimited: windowActive,
    };
  } catch {
    if (isUnlimitedWindow()) {
      return {
        allowed: true, used: 0, cap, remaining: 0, period: "day",
        renewalAr: renewalAr(), unlimited: true,
      };
    }
    return {
      allowed: false, used: 0, cap, remaining: 0, period: "day",
      renewalAr: renewalAr(), unavailable: true, messageAr: QUOTA_UNAVAILABLE_AR,
    };
  }
}

/**
 * فحص الميزانية اليومية: هل المتبقّي (اليوم + البنك) > 0 (بوابة
 * ما قبل الدور)؟ `remaining` هنا إجمالي — بوابات الشات/المحاضرات
 * القائمة (`remaining <= 0`) تعمل تلقائيًا على الإجمالي.
 */
export async function dailyBudgetRemaining(
  uid: string,
  plan: string | null | undefined,
): Promise<{ used: number; budget: number; remaining: number; unavailable?: boolean; bank?: number; bankCap?: number; todayRemaining?: number; totalRemaining?: number; unlimited?: boolean }> {
  const budget = capFor(plan, "dailyBudget");
  try {
    const c = await combinedBudget(uid, plan);
    return { used: c.usedToday, budget: c.budget, remaining: c.totalRemaining, bank: c.bank, bankCap: c.bankCap, todayRemaining: c.todayRemaining, totalRemaining: c.totalRemaining, unlimited: c.unlimited };
  } catch {
    // UNLIMITED-OFFER-20261115: عدّاد غير مقروء داخل النافذة لا
    // يحجب — المتصل يفحص unlimited قبل remaining (انظر chat route
    // و budget-gate). remaining هنا 0 = "غير معروف".
    if (isUnlimitedWindow()) {
      return { used: 0, budget, remaining: 0, unlimited: true };
    }
    return { used: 0, budget, remaining: 0, unavailable: true };
  }
}

/** حلّ باقة للبنك عند غيابها (أفضل-جهد؛ الفشل → free — والخصم نفسه سيرمي عند عطل DB). */
async function resolvePlanForBank(uid: string, plan?: string | null): Promise<string> {
  if (plan) return plan;
  try {
    return await resolveUserPlanId(uid);
  } catch {
    return "free";
  }
}

/** استهلاك وحدات (بعد نجاح الفعل أو عند الحجز — حسب المتصل). يرمي عند خطأ DB. لسطح dailyBudget: خصم مدمج (اليوم ثم البنك). */
export async function consumePlanQuota(uid: string, surface: PlanSurface, units = 1, plan?: string | null): Promise<void> {
  if (surface === "dailyBudget") {
    const effPlan = await resolvePlanForBank(uid, plan);
    await deductCombined(uid, effPlan, units);
    return;
  }
  await consumePlanQuotaRow(uid, surface, units);
}

/** استهلاك توكنات من الميزانية المدمجة (يرمي عند خطأ صف اليوم؛ عجز البنك يُرجع). */
export async function consumeDailyBudget(uid: string, tokens: number, detail = "daily-budget", plan?: string | null): Promise<DeductResult> {
  const effPlan = await resolvePlanForBank(uid, plan);
  return deductCombined(uid, effPlan, tokens);
}

/** فحص + استهلاك ذري بالمعنى العملي (فحص ثم إنشاء صف). لسطح dailyBudget: بوابة وخصم مدمجان. */
export async function reservePlanQuota(
  uid: string,
  plan: string | null | undefined,
  surface: PlanSurface,
  units = 1,
): Promise<PlanCheck> {
  if (surface === "dailyBudget") {
    return reserveDailyBudget(uid, plan, units);
  }
  const check = await checkPlanQuota(uid, plan, surface, units);
  if (!check.allowed) return check;
  try {
    await consumePlanQuota(uid, surface, units, plan);
  } catch {
    return {
      ...check, allowed: false, unavailable: true, messageAr: QUOTA_UNAVAILABLE_AR,
    };
  }
  return { ...check, used: check.used + units, remaining: Math.max(0, check.cap - check.used - units) };
}

/** حجز توكنات ميزانية (TTS/موسيقى/محاضرة): بوابة مدمجة ثم خصم مدمج. */
export async function reserveDailyBudget(
  uid: string,
  plan: string | null | undefined,
  tokens: number,
): Promise<PlanCheck> {
  const cap = effectiveCapFor(plan, "dailyBudget");
  let c: CombinedBudget;
  try {
    c = await combinedBudget(uid, plan);
  } catch {
    // UNLIMITED-OFFER-20261115: عدّاد غير مقروء داخل النافذة لا
    // يحجب الحجز — الحجز بلا خصم حينها (الخصم بعد الخدمة يسجّل
    // الاستهلاك حين يعود العدّاد).
    if (isUnlimitedWindow()) {
      return {
        allowed: true, used: 0, cap, remaining: 0, period: "day",
        renewalAr: renewalAr(), unlimited: true,
      };
    }
    return {
      allowed: false, used: 0, cap, remaining: 0, period: "day",
      renewalAr: renewalAr(), unavailable: true, messageAr: QUOTA_UNAVAILABLE_AR,
    };
  }
  // UNLIMITED-OFFER-20261115: داخل النافذة لا فحص للمتبقّي (الخصم
  // أدناه أفضل-جهد: يخصم ما أمكن من اليوم/البنك، والعجز لا يرفض).
  // بعدها المجاني totalRemaining = 0 فيُرفض تلقائيًا هنا.
  if (!c.unlimited && c.totalRemaining < tokens) {
    return {
      allowed: false, used: c.usedToday, cap: c.budget, remaining: c.totalRemaining, period: "day",
      renewalAr: renewalAr(), messageAr: combinedOverLimitMessage(plan, c.usedToday, c.budget, c.bank),
      bank: c.bank, bankCap: c.bankCap, todayRemaining: c.todayRemaining, totalRemaining: c.totalRemaining,
      unlimited: c.unlimited,
    };
  }
  try {
    const d = await deductCombined(uid, plan, tokens);
    const charged = d.todayPart + d.bankPart;
    if (d.shortfall > 0) {
      console.warn(`[rollover] reserve shortfall (uid=${String(uid).slice(0, 12)}, tokens=${tokens}, shortfall=${d.shortfall}) — race only, gate had passed`);
    }
    const after = await combinedBudget(uid, plan).catch(() => null);
    return {
      allowed: true, used: c.usedToday + d.todayPart, cap: c.budget,
      remaining: after ? after.totalRemaining : Math.max(0, c.totalRemaining - charged),
      period: "day", renewalAr: renewalAr(),
      bank: after ? after.bank : Math.max(0, c.bank - d.bankPart),
      bankCap: c.bankCap, todayRemaining: after ? after.todayRemaining : Math.max(0, c.todayRemaining - d.todayPart),
      totalRemaining: after ? after.totalRemaining : Math.max(0, c.totalRemaining - charged),
      unlimited: c.unlimited,
    };
  } catch {
    return {
      allowed: false, used: c.usedToday, cap: c.budget, remaining: c.totalRemaining, period: "day",
      renewalAr: renewalAr(), unavailable: true, messageAr: QUOTA_UNAVAILABLE_AR,
      bank: c.bank, bankCap: c.bankCap, todayRemaining: c.todayRemaining, totalRemaining: c.totalRemaining,
    };
  }
}

// ── خصم دور موديل بعد اكتماله (محرك engine.ts) ──────────────────────
export interface ModelUsageCharge {
  charged: boolean;
  tokens: number;
  modelKey: string | null;
  unknownModel: boolean;
  skipped?: string;
  /** عجز خصم البنك بعد خدمة سُلّمت (سباق فقط) — يُحذَّر ولا يُفشل الدور */
  bankShortfall?: number;
  /** true = سُجّلت توكنات الدور الحقيقية في TokenUsageEvent (العدّ) */
  counted?: boolean;
  /** true = الدور عُدّ ولم يُخصم (معفي: سوبر أدمن/ترحيبي) */
  exempt?: boolean;
}

/**
 * خصم دور مكتمل من الميزانية المشتركة — نقطة القياس الوحيدة
 * للدور (chat/work/scheduled كلها تمرّ عبر engine.runTurn).
 * - بلا usage (مسار محلي بلا توكنات مبلّغ عنها) → لا خصم، ويُسجَّل
 *   السبب (فجوة موثّقة، لا رقم مخترع).
 * - فشل DB بعد اكتمال الدور → لا يُفشل الدور أبدًا (الدور سُلّم
 *   فعلًا)؛ يُسجَّل تحذير. البوابة المسبقة تمنع بدء دور جديد عند
 *   نفاد الميزانية، ودور واحد قيد التنفيذ قد يتجاوز السقف (تجاوز
 *   بدور واحد — ثم تُحجب الأدوار التالية).
 * - idempotent برسالة: نفس messageId لا يُخصم مرتين (Setting
 *   `budget.charged.<messageId>`).
 * - العدّ أولًا (2026-11-07): توكنات المزوّد الحقيقية للدور تُسجَّل في
 *   TokenUsageEvent قبل الخصم وبمعزل عنه — فالدور المعفي من الخصم
 *   (سوبر أدمن/ترحيبي) يُعَدّ كغيره، والخصم المُقَصَّص (اليوم+البنك)
 *   لا يُخفي التوكنات الحقيقية. `deduct: false` يلغي الخصم فقط.
 */
export async function chargeModelUsage(
  uid: string,
  usage: {
    model?: string | null;
    inputTokens?: number | null;
    outputTokens?: number | null;
    reasoningTokens?: number | null;
  },
  messageId?: string | null,
  opts?: { deduct?: boolean },
): Promise<ModelUsageCharge> {
  const inTok = usage.inputTokens ?? null;
  const outTok = usage.outputTokens ?? null;
  if (inTok == null && outTok == null) {
    return { charged: false, tokens: 0, modelKey: null, unknownModel: false, skipped: "no-provider-usage" };
  }
  // reasoning = توكنات مولّدة → تُجمع مع الخرج (مثل Claude: الخرج
  // المولّد كله يُحسب).
  const output = (outTok ?? 0) + (usage.reasoningTokens ?? 0);
  const { tokens, modelKey, unknownModel } = budgetTokensFor(usage.model, inTok ?? 0, output);
  if (tokens <= 0) {
    return { charged: false, tokens: 0, modelKey, unknownModel, skipped: "zero-tokens" };
  }
  // ترتيب مقصود: الخصم أولًا ثم العلامة. علامة قبل الخصم كانت
  // ستجعل فشل الخصم "دورًا مجانيًا دائمًا" (إعادة الشحن محجوبة).
  // الثمن المقابل (موت العملية بين الخصم والعلامة) نادر، واتجاهه
  // متحفظ (خصم مكرر محتمل، لا دور مجاني).
  if (messageId) {
    const key = `budget.charged.${String(messageId).replace(/[^a-zA-Z0-9_-]/g, "")}`;
    try {
      const existing = await db.setting.findUnique({ where: { key } }).catch(() => null);
      if (existing) return { charged: false, tokens: 0, modelKey, unknownModel, skipped: "already-charged" };
    } catch { /* فحص العلامة أفضل-جهد */ }
  }
  // TOKEN-COUNTING (2026-11-07): سجّل توكنات المزوّد الحقيقية للدور في
  // TokenUsageEvent قبل الخصم وبمعزل عنه — فالخصم مُقَصَّص (اليوم ثم
  // البنك) ويُسقط الفائض بصمت، بينما العدّ يجب أن يرى التوكنات كاملة.
  // الدور المعفي من الخصم (deduct: false — سوبر أدمن/ترحيبي) يُعَدّ
  // تمامًا كغيره؛ فشل كتابة العدّ يُحذَّر ولا يُفشل الدور المُسلَّم.
  const deduct = opts?.deduct !== false;
  let counted = false;
  try {
    await db.tokenUsageEvent.create({
      data: {
        userId: uid.slice(0, 64),
        action: "work",
        model: usage.model ?? null,
        inputTokens: inTok ?? 0,
        outputTokens: outTok ?? 0,
        reasoningTokens: usage.reasoningTokens ?? 0,
        totalTokens: (inTok ?? 0) + (outTok ?? 0) + (usage.reasoningTokens ?? 0),
        status: "settled",
        settledAt: new Date(),
        budgetPart: deduct ? "mandatory" : "exempt",
        messageId: messageId ?? null,
      },
    });
    counted = true;
  } catch (err) {
    console.warn(`[daily-budget] token-count write failed (uid=${String(uid).slice(0, 12)}, messageId=${String(messageId ?? "").slice(0, 12)}) — turn already delivered: ${String((err as Error)?.message ?? err).slice(0, 120)}`);
  }
  let bankShortfall: number | undefined;
  if (deduct) {
    try {
      const d = await consumeDailyBudget(uid, tokens, "model-turn");
      if (d.shortfall > 0) {
        bankShortfall = d.shortfall;
        console.warn(`[daily-budget] bank shortfall after delivery (uid=${String(uid).slice(0, 12)}, tokens=${tokens}, shortfall=${d.shortfall}) — turn already delivered, race only`);
      }
    } catch (err) {
      console.warn(`[daily-budget] charge failed after delivery (uid=${String(uid).slice(0, 12)}, tokens=${tokens}) — turn already delivered: ${String((err as Error)?.message ?? err).slice(0, 120)}`);
      return { charged: false, tokens, modelKey, unknownModel, skipped: "charge-db-failed", counted };
    }
  }
  if (messageId) {
    const key = `budget.charged.${String(messageId).replace(/[^a-zA-Z0-9_-]/g, "")}`;
    await db.setting.create({ data: { key, value: JSON.stringify({ uid, tokens, modelKey, ...(deduct ? {} : { exempt: true }), at: new Date().toISOString() }) } }).catch(() => undefined);
  }
  return { charged: deduct, tokens, modelKey, unknownModel, counted, ...(deduct ? {} : { exempt: true }), ...(bankShortfall ? { bankShortfall } : {}) };
}

// ── باقة المستخدم (Setting `plan.user.<uid>`) ──────────────────────
export interface StoredUserPlan {
  planId: PlanId;
  source: string;
  startedAt: string;
  /** نهاية فترة التجربة/الدورة (null = مفتوح حتى تغيير/إلغاء) */
  currentPeriodEnd: string | null;
  priceEgpSnapshot: number;
  /** تغيير معلّق يسري عند منتصف ليل القاهرة التالي */
  pendingPlanId?: PlanId | null;
  pendingEffectiveAt?: string | null;
  /** مصدر التغيير المعلّق: upgrade | downgrade | cancel | trial */
  pendingSource?: string | null;
}

export function userPlanKey(uid: string): string {
  return `plan.user.${String(uid).replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

function trialUsedKey(uid: string): string {
  return `plan.trial.used.${String(uid).replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

/**
 * باقة المستخدم الفعالة: تعيين مخزّن (غير منتهٍ) وإلا باقة الهوية
 * القديمة بعد التطبيع. قواعد التطبيق:
 * - pending بلغ موعد سريانه → يصبح الحالي (ويُثبَّت كتابةً أفضل-جهد).
 * - تجربة منتهية → FREE (لا تجديد تلقائي، لا تحويل مدفوع).
 */
export async function resolveUserPlanId(
  uid: string | null | undefined,
  legacyPlan?: string | null,
): Promise<PlanId> {
  if (uid) {
    try {
      const row = await db.setting.findUnique({ where: { key: userPlanKey(uid) } });
      if (row?.value) {
        const parsed = JSON.parse(row.value) as StoredUserPlan;
        const now = Date.now();
        if (parsed?.pendingPlanId && parsed.pendingEffectiveAt && new Date(parsed.pendingEffectiveAt).getTime() <= now) {
          const applied: StoredUserPlan = {
            ...parsed,
            planId: parsed.pendingPlanId,
            pendingPlanId: null,
            pendingEffectiveAt: null,
            pendingSource: null,
            startedAt: parsed.pendingEffectiveAt,
          };
          await db.setting.update({ where: { key: userPlanKey(uid) }, data: { value: JSON.stringify(applied) } }).catch(() => undefined);
          // v2: تطبيق التغيير يقصّ البنك إلى سقف الباقة الجديدة فورًا
          // (والقصّ عند القراءة يغطي أي حالة لم تصلها هذه الكتابة).
          await clampBankToPlan(uid, parsed.pendingPlanId).catch(() => undefined);
          return applied.planId;
        }
        if (parsed?.planId && (parsed.planId === "free" || parsed.planId === "pro" || parsed.planId === "max" || parsed.planId === "ultra")) {
          if (!parsed.currentPeriodEnd || new Date(parsed.currentPeriodEnd).getTime() > now) {
            return parsed.planId;
          }
          // انتهت (تجربة) → FREE
          return "free";
        }
      }
    } catch {
      /* تعيين غير مقروء → تطبيع الهوية القديمة (هوية الباقة ليست العدّاد؛ العدّاد نفسه fail-closed) */
    }
  }
  const { normalizePlanId } = await import("./plans");
  return normalizePlanId(legacyPlan);
}

/** تعيين فوري لباقة (مسار الإدارة/القطع — مع سجل تدقيق). */
export async function setUserPlan(
  uid: string,
  planId: PlanId,
  source: string,
  adminId?: string,
): Promise<StoredUserPlan> {
  const def = planDef(planId);
  const stored: StoredUserPlan = {
    planId,
    source,
    startedAt: new Date().toISOString(),
    currentPeriodEnd: null,
    priceEgpSnapshot: def.priceEgp,
    pendingPlanId: null,
    pendingEffectiveAt: null,
    pendingSource: null,
  };
  const before = await db.setting.findUnique({ where: { key: userPlanKey(uid) } }).catch(() => null);
  await db.setting.upsert({
    where: { key: userPlanKey(uid) },
    create: { key: userPlanKey(uid), value: JSON.stringify(stored) },
    update: { value: JSON.stringify(stored) },
  });
  await recordAdminAudit(adminId ?? "system", "plan.assign", "user", uid, before?.value ?? null, JSON.stringify(stored)).catch(() => undefined);
  return stored;
}

/**
 * تغيير باقة يسري عند منتصف ليل القاهرة التالي (ترقية/تخفيض) —
 * المستخدم لا يُحرم مما دفعه قبل منتصف الليل، ولا يحصل على سقوف
 * أعلى قبل سريانها. يرجع لحظة السريان.
 */
export async function requestPlanChange(
  uid: string,
  planId: PlanId,
  source: "upgrade" | "downgrade",
  adminId?: string,
): Promise<{ effectiveAt: string; current: PlanId }> {
  const current = await resolveUserPlanId(uid);
  const effectiveAt = nextCairoMidnight().toISOString();
  const before = await db.setting.findUnique({ where: { key: userPlanKey(uid) } }).catch(() => null);
  const parsed = before?.value ? (JSON.parse(before.value) as StoredUserPlan) : null;
  const stored: StoredUserPlan = {
    planId: parsed?.planId ?? current,
    source: parsed?.source ?? "manual",
    startedAt: parsed?.startedAt ?? new Date().toISOString(),
    currentPeriodEnd: parsed?.currentPeriodEnd ?? null,
    priceEgpSnapshot: parsed?.priceEgpSnapshot ?? planDef(current).priceEgp,
    pendingPlanId: planId,
    pendingEffectiveAt: effectiveAt,
    pendingSource: source,
  };
  await db.setting.upsert({
    where: { key: userPlanKey(uid) },
    create: { key: userPlanKey(uid), value: JSON.stringify(stored) },
    update: { value: JSON.stringify(stored) },
  });
  await recordAdminAudit(adminId ?? "system", `plan.${source}-at-reset`, "user", uid, before?.value ?? null, JSON.stringify(stored)).catch(() => undefined);
  return { effectiveAt, current };
}

/** إلغاء يسري عند منتصف الليل التالي (عودة إلى FREE — بياناته محفوظة). */
export async function cancelPlanAtReset(uid: string, adminId?: string): Promise<{ effectiveAt: string }> {
  const r = await requestPlanChange(uid, "free", "downgrade", adminId);
  await recordAdminAudit(adminId ?? "system", "plan.cancel-at-reset", "user", uid, null, JSON.stringify(r)).catch(() => undefined);
  return { effectiveAt: r.effectiveAt };
}

/**
 * تجربة MAX: 7 أيام بميزانية MAX كاملة، ثم عودة تلقائية إلى FREE،
 * مرة واحدة لكل حساب (لا تحويل تلقائي لمدفوع — الدفع يدوي أصلًا).
 * محاولة ثانية → مرفوضة صراحة (لا تجربة ثانية صامتة).
 */
export async function grantMaxTasting(uid: string): Promise<{ ok: boolean; endsAt?: string; reason?: string }> {
  const usedRow = await db.setting.findUnique({ where: { key: trialUsedKey(uid) } }).catch(() => null);
  if (usedRow) return { ok: false, reason: "trial-already-used" };
  const endsAt = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
  const stored: StoredUserPlan = {
    planId: "max",
    source: "trial",
    startedAt: new Date().toISOString(),
    currentPeriodEnd: endsAt,
    priceEgpSnapshot: 0,
    pendingPlanId: null,
    pendingEffectiveAt: null,
    pendingSource: null,
  };
  await db.setting.upsert({
    where: { key: userPlanKey(uid) },
    create: { key: userPlanKey(uid), value: JSON.stringify(stored) },
    update: { value: JSON.stringify(stored) },
  });
  await db.setting.upsert({
    where: { key: trialUsedKey(uid) },
    create: { key: trialUsedKey(uid), value: JSON.stringify({ grantedAt: new Date().toISOString(), endsAt }) },
    update: { value: JSON.stringify({ grantedAt: new Date().toISOString(), endsAt }) },
  });
  return { ok: true, endsAt };
}

/** سجل تدقيق إداري (بديل جدول AdminAudit المقترح — صف Setting لكل حدث). */
export async function recordAdminAudit(
  adminId: string,
  action: string,
  targetType: string,
  targetId: string,
  beforeJson: string | null,
  afterJson: string | null,
): Promise<void> {
  const key = `admin.audit.${Date.now()}.${Math.random().toString(36).slice(2, 10)}`;
  await db.setting.create({
    data: {
      key,
      value: JSON.stringify({ adminId, action, targetType, targetId, beforeJson, afterJson, createdAt: new Date().toISOString() }),
    },
  });
}

/** عدد المهام المجدولة النشطة للمستخدم. يرمي عند خطأ DB. */
export async function activeScheduledCount(uid: string): Promise<number> {
  return db.scheduledTask.count({ where: { userId: uid, enabled: true } });
}

/** ملخص استهلاك للواجهة: الميزانية اليومية + البنك المرحّل + السقوف التقنية + التحويلات. */
export async function planUsageSummary(uid: string, plan: string | null | undefined) {
  // UNLIMITED-OFFER-20261115: السقف المعروض هو الفعلي — صفر للمجاني
  // بعد النافذة (effectiveCapFor)، والسقف الحقيقي للباقة داخلها.
  const budget = effectiveCapFor(plan, "dailyBudget");
  let combined: CombinedBudget | null = null;
  try {
    combined = await combinedBudget(uid, plan);
  } catch { /* combined = null = عدّاد غير متاح — الواجهة تعرضه كذلك */ }
  // SUPERADMIN-COUNT (2026-11-08): أدوار المعفيين من الخصم (سوبر أدمن/
  // ترحيبي) تُعَدّ في TokenUsageEvent ولا تنشئ صف plan:dailyBudget، فالعدّاد
  // كان يراها صفرًا. أضِفها لعرض الميزانية اليومية فقط — البوابة والخصم
  // والبنك بلا مساس (فشل القراءة هنا يسقط للإجمالي الأساسي فقط، لا يفشل
  // الملخص كله).
  let usedToday = combined ? combined.usedToday : 0;
  if (combined) {
    try {
      const { start, end } = dayWindow();
      usedToday += await exemptBudgetTokensUsedInWindow(uid, start, end);
    } catch (err) {
      console.warn(`[plan-usage] exempt-count read failed (uid=${String(uid).slice(0, 12)}) — showing base used only: ${String((err as Error)?.message ?? err).slice(0, 120)}`);
    }
  }
  const balance = combined ? budgetBalance(usedToday, budget) : null;
  // (QUOTA-LOCKS-REMOVAL 2026-11-10) — "uploadVolumeMb" أُلغي من العرض:
  // حجم الرفع اليومي بلا حد، فلا صفّ له في ملخص الاستخدام.
  const technical: PlanSurface[] = ["imageGen", "videoGen", "asrMinutes", "scheduledRuns", "sandbox", "vision", "search", "webRead"];
  const technicalOut: { surface: PlanSurface; used: number; cap: number; period: "day"; renewalAr: string }[] = [];
  for (const s of technical) {
    try {
      const u = await planUsed(uid, s);
      technicalOut.push({ surface: s, used: u, cap: effectiveCapFor(plan, s), period: "day", renewalAr: renewalAr() });
    } catch {
      technicalOut.push({ surface: s, used: -1, cap: effectiveCapFor(plan, s), period: "day", renewalAr: renewalAr() });
    }
  }
  return {
    // UNLIMITED-OFFER-20261115: بيانات الشارة للواجهة — active داخل
    // النافذة فقط؛ endsAt لحظة الانتهاء UTC، endsAr نصها العربي.
    // خارج النافذة active=false والواجهة تعرض الأرقام الفعلية فقط.
    unlimited: {
      active: isUnlimitedWindow(),
      endsAt: unlimitedWindowEnd().toISOString(),
      endsAr: UNLIMITED_OFFER_ENDS_AR,
    },
    dailyBudget: balance ?? { used: -1, budget, remaining: -1, resetAt: nextCairoMidnight().toISOString(), resetAr: renewalAr() },
    bank: combined
      ? { bank: combined.bank, bankCap: combined.bankCap, totalRemaining: combined.totalRemaining, totalAvailable: combined.totalAvailable, resetAt: combined.resetAt, resetAr: renewalAr() }
      : { bank: -1, bankCap: bankCapFor(plan), totalRemaining: -1, totalAvailable: -1, resetAt: nextCairoMidnight().toISOString(), resetAr: renewalAr() },
    usage: technicalOut,
    conversions: {
      ttsMinuteTokens: TTS_MINUTE_BUDGET_TOKENS,
      musicGenerationTokens: MUSIC_GENERATION_BUDGET_TOKENS,
      lectureMinuteTokens: LECTURE_MINUTE_BUDGET_TOKENS,
    },
    rolloverAr: rolloverNoteAr(plan),
  };
}
