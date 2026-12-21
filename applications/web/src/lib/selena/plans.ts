// ═══════════════════════════════════════════════════════════════════
// plans.ts — مصدر واحد لحقيقة الباقات (DAILY-TOKEN REVISION v2 2026-11-02).
//
// يحلّ محل النموذج الشهري القديم بالكامل:
// - الاستهلاك = ميزانية توكنات يومية واحدة مشتركة (chat + work +
//   scheduled + files + tools) تتجدد كل يوم 00:00 بتوقيت القاهرة،
//   + ترحيل: غير المستهلَك يُرحَّل إلى بنك المستخدم حتى سقف 3×
//   اليومية (v2 — أمر المالك ~03:38: "الترحيل حق المستخدم").
//   الاستهلاك: اليوم أولًا ثم البنك. لا عدّ رسائل، لا سقوف شهرية.
// - الأسعار كما هي: FREE 0 / PRO 250 / MAX 450 / ULTRA 900 ج.م/شهر
//   (الشهر هنا فترة اشتراك/فوترة فقط — الاستهلاك يومي).
// - لا يوجد "بلا حدود" في أي باقة: كل سطح له سقف عددي صريح.
// - التخزين كما قبل: Setting `plan.user.<uid>` + صفوف CreditUsage
//   + صف Setting `plan.bank.<uid>` للبنك (لا جداول Prisma جديدة —
//   node_modules المشتركة برابط رمزي يمنع توليد عميل جديد، كما
//   في التسوية القديمة).
// - يوم القاهرة والوزن والتحويلات والبنك في daily-tokens.ts.
// ═══════════════════════════════════════════════════════════════════

import { DAILY_BUDGETS, cairoDayWindow, cairoMidnightUtc, bankCapFor, rolloverNoteAr } from "./daily-tokens";

export { cairoDayKey, cairoDayWindow, renewalAr } from "./daily-tokens";

export type PlanId = "free" | "pro" | "max" | "ultra";

/**
 * أسطح القياس — سطحان فقط لهما معنى الآن:
 * - "dailyBudget": الميزانية اليومية المشتركة (كل استهلاك توكنات).
 * - أسطح تقنية (TECHNICAL): سقوف مكافحة إساءة/تخزين، ليست استهلاكًا
 *   ولا تُخصم من الميزانية. liveMinutes استحقاق فقط حتى إثبات STS.
 * (QUOTA-LOCKS-REMOVAL 2026-11-10 · أمر المالك) — سطح "uploadVolumeMb"
 * أُلغي: حجم الرفع اليومي بلا حد؛ الرفع يُحكم بسقف الطلب الواحد (200MB)
 * في محرك الحصص المركزي فقط.
 */
export type PlanSurface =
  | "dailyBudget"
  | "imageGen"
  | "videoGen"
  | "asrMinutes"
  | "scheduledRuns"
  | "sandbox"
  | "vision"
  | "search"
  | "webRead"
  | "liveMinutes";

export interface PlanDef {
  id: PlanId;
  nameAr: string;
  priceEgp: number;
  /** ميزانية توكنات / يوم (المشتركة) */
  dailyBudgetTokens: number;
  /** رسائل ترحيبية مدى الحياة (الملفات مستثناة كما اليوم) */
  welcomeMessages: number;
  // (QUOTA-LOCKS-REMOVAL 2026-11-10) — أُلغيت: maxFileMb (كان سقفًا
  // لحجم الملف حسب الباقة) و attachmentsAtOnce (كان سقف عدد مرفقات
  // الدفعة) و uploadVolumeMbPerDay (كان سقف حجم الرفع اليومي).
  // الرفع الآن بلا حد عددي/يومي؛ حارسه الوحيد سقف الطلب الواحد (200MB)
  // في محرك الحصص المركزي + SELENA_UPLOAD_MAX_BYTES في مسار الملفات.
  /** سقوف Forge التقنية (لا تُتجاوز لأي باقة فوق 30) */
  lectureSourcePagesMax: number;
  lectureLengthMinutesMax: number;
  /** سقوف تقنية يومية (لا سعر مزوّد لها في الكود — انظر التقرير) */
  imageGenPerDay: number;
  videoGenPerDay: number;
  asrMinutesPerDay: number;
  /** دقائق Live — استحقاق فقط حتى إثبات STS حيًا */
  liveMinutesPerDay: number;
  scheduledActive: number;
  scheduledRunsPerDay: number;
  sandboxPerDay: number;
  visionPerDay: number;
  searchPerDay: number;
  webReadPerDay: number;
  channels: readonly string[];
  apiKeys: number;
  seats: number;
}

export const PLANS: Record<PlanId, PlanDef> = {
  free: {
    id: "free", nameAr: "البداية", priceEgp: 0,
    dailyBudgetTokens: DAILY_BUDGETS.free, welcomeMessages: 50,
    lectureSourcePagesMax: 10, lectureLengthMinutesMax: 5,
    imageGenPerDay: 1, videoGenPerDay: 0, asrMinutesPerDay: 10,
    liveMinutesPerDay: 0, scheduledActive: 3, scheduledRunsPerDay: 5,
    sandboxPerDay: 2, visionPerDay: 5, searchPerDay: 10, webReadPerDay: 10,
    channels: ["web", "telegram"], apiKeys: 0, seats: 1,
  },
  pro: {
    id: "pro", nameAr: "برو", priceEgp: 250,
    dailyBudgetTokens: DAILY_BUDGETS.pro, welcomeMessages: 50,
    lectureSourcePagesMax: 20, lectureLengthMinutesMax: 10,
    imageGenPerDay: 5, videoGenPerDay: 1, asrMinutesPerDay: 30,
    liveMinutesPerDay: 10, scheduledActive: 10, scheduledRunsPerDay: 20,
    sandboxPerDay: 12, visionPerDay: 20, searchPerDay: 40, webReadPerDay: 40,
    channels: ["web", "telegram"], apiKeys: 0, seats: 1,
  },
  max: {
    id: "max", nameAr: "ماكس", priceEgp: 450,
    dailyBudgetTokens: DAILY_BUDGETS.max, welcomeMessages: 50,
    lectureSourcePagesMax: 30, lectureLengthMinutesMax: 20,
    imageGenPerDay: 15, videoGenPerDay: 2, asrMinutesPerDay: 60,
    liveMinutesPerDay: 30, scheduledActive: 30, scheduledRunsPerDay: 60,
    sandboxPerDay: 30, visionPerDay: 50, searchPerDay: 100, webReadPerDay: 100,
    channels: ["web", "telegram", "whatsapp"], apiKeys: 0, seats: 1,
  },
  ultra: {
    id: "ultra", nameAr: "ألترا", priceEgp: 900,
    dailyBudgetTokens: DAILY_BUDGETS.ultra, welcomeMessages: 50,
    lectureSourcePagesMax: 30, lectureLengthMinutesMax: 30,
    imageGenPerDay: 40, videoGenPerDay: 5, asrMinutesPerDay: 120,
    liveMinutesPerDay: 90, scheduledActive: 100, scheduledRunsPerDay: 200,
    sandboxPerDay: 100, visionPerDay: 150, searchPerDay: 300, webReadPerDay: 300,
    channels: ["web", "telegram", "whatsapp"], apiKeys: 1, seats: 1,
  },
};

/** خريطة القطع: plus→PRO، boss/team→ULTRA (كما في التصميم القديم). */
export function normalizePlanId(raw?: string | null): PlanId {
  const p = (raw ?? "").toLowerCase().trim();
  if (p === "pro" || p === "plus") return "pro";
  if (p === "max") return "max";
  if (p === "ultra" || p === "boss" || p === "team") return "ultra";
  return "free";
}

export function planDef(plan?: string | null): PlanDef {
  return PLANS[normalizePlanId(plan)];
}

/** السقف العددي لسطح ما — لا يوجد null ولا "بلا حدود" هنا. */
export function capFor(plan: string | null | undefined, surface: PlanSurface): number {
  const d = planDef(plan);
  switch (surface) {
    case "dailyBudget": return d.dailyBudgetTokens;
    case "imageGen": return d.imageGenPerDay;
    case "videoGen": return d.videoGenPerDay;
    case "asrMinutes": return d.asrMinutesPerDay;
    case "liveMinutes": return d.liveMinutesPerDay;
    case "scheduledRuns": return d.scheduledRunsPerDay;
    case "sandbox": return d.sandboxPerDay;
    case "vision": return d.visionPerDay;
    case "search": return d.searchPerDay;
    case "webRead": return d.webReadPerDay;
  }
}

/** كل الأسطح يومية الآن — لا سطح شهري في النموذج الجديد. */
export function surfacePeriod(_surface: PlanSurface): "day" {
  return "day";
}

export const SURFACE_AR: Record<PlanSurface, string> = {
  dailyBudget: "توكنات الميزانية اليومية",
  imageGen: "توليد الصور",
  videoGen: "توليد الفيديو",
  asrMinutes: "التفريغ الصوتي",
  liveMinutes: "الصوت الحي",
  scheduledRuns: "تنفيذات المهام المجدولة",
  sandbox: "تشغيل البيئة المعزولة",
  vision: "تحليل الصور",
  search: "البحث",
  webRead: "قراءة الويب",
};

/** هل السطح سقف تقني (ليس استهلاكًا من الميزانية)؟ */
export function isTechnicalSurface(surface: PlanSurface): boolean {
  return surface !== "dailyBudget";
}

/** نافذة [start, end) ليوم القاهرة الحالي — لعدّ صفوف CreditUsage. */
export function cairoWindow(now = new Date()): { start: Date; end: Date } {
  const w = cairoDayWindow(now);
  return { start: w.start, end: w.end };
}

/** رسالة فشل خدمة الحصص المزدوج (FAIL-CLOSED — كما في التصميم). */
export const QUOTA_UNAVAILABLE_AR =
  "خدمة الحصص غير متاحة مؤقتًا — لا يمكن بدء إجراء جديد حتى تعود، ولن يُخصم منك شيء عن هذه المحاولة. جرّب بعد قليل.";

// ═══════════════════════════════════════════════════════════════════
// LIVE-TRIAL-1MIN (أمر المالك 2026-11-07: "ادي لكل مستخدم دقيقة" +
// "واحده بس") — دقيقة وضع حي مجانية واحدة لكل مستخدم، مرة واحدة
// في العمر، لا كل يوم. القرار (وموضع التنفيذ في plan-quota.ts):
// - سقف FREE اليومي liveMinutesPerDay يبقى 0 في PLANS — رفعه إلى 1
//   كان سيجدّد الدقيقة كل يوم ("دقيقة يوميًا")، وهذا عكس "واحده بس"
//   وعكس "محجوب حتى الترقية" في الأمر.
// - بدلًا منه: أي مستخدم باقةُ سقفه 0 (FREE — بمن فيهم مستخدمو
//   تجربة الداشبورد الذين يُحلّون إلى free) يحصل على دقيقة واحدة
//   مدى الحياة؛ سجلّها عدّ صفوف `plan:liveMinutes` عبر كل الأيام.
// - الباقات المدفوعة لا يمسّها شيء: سقوفها اليومية (10/30/90) كما هي.
// ═══════════════════════════════════════════════════════════════════
/** الدقيقة التجريبية الواحدة (مرة واحدة لكل مستخدم). */
export const LIVE_TRIAL_MINUTES = 1;
/** مدة جلسة الدقيقة التجريبية (ثوانٍ) — القطع من جهة العميل. */
export const LIVE_TRIAL_SESSION_SECONDS = 60;
/** رسالة بلغة المستخدم فقط (بلا أكواد/أرقام حالة) عند استهلاك الدقيقة. */
export const LIVE_TRIAL_USED_AR =
  "خلصت دقيقتك المجانية في الوضع الحي — دقيقة واحدة لكل مستخدم. للمتابعة في الوضع الحي، افتح صفحة الاشتراكات واختر باقة مدفوعة.";

// ═══════════════════════════════════════════════════════════════════
// UNLIMITED-OFFER-20261115 (أمر المالك 2026-11-15 ~00:54 EET):
// كل شيء بلا حدود حتى نهاية 18 نوفمبر 2026 (بتوقيت القاهرة)، ثم
// لا تجربة مجانية إطلاقًا. نهاية النافذة = بداية يوم القاهرة
// 2026-11-19 (== 2026-11-18 22:00 UTC في توقيت الشتاء EET؛
// التوقيت الصيفي المصري انتهى 30 أكتوبر 2026). تُحسب عبر
// cairoMidnightUtc (Intl/Africa/Cairo) — أبدًا بإزاحة UTC ثابتة.
// DAILY_BUDGETS لا تُمسّ: تبقى سجل الفوترة؛ النافذة والصفر المجاني
// بعدها يُطبَّقان عند البوابات فقط، وينتهي العرض من نفسه (لا حاجة
// لنشر ثانٍ لإنهائه — بعد الحد تعود قواعد الميزانية/السماح كما كانت،
// ما عدا الباقة المجانية فهي صفر).
// ═══════════════════════════════════════════════════════════════════
/** يوم القاهرة الذي يبدأ عنده انتهاء العرض (أول يوم بلا عرض). */
export const UNLIMITED_OFFER_END_DAY = "2026-11-19";
/** نص نهاية العرض للواجهة. */
export const UNLIMITED_OFFER_ENDS_AR = "18 نوفمبر 2026";
/** لحظة انتهاء العرض (UTC). */
export function unlimitedWindowEnd(): Date {
  return cairoMidnightUtc(UNLIMITED_OFFER_END_DAY);
}
/** هل نافذة العرض سارية الآن؟ */
export function isUnlimitedWindow(now = new Date()): boolean {
  return now.getTime() < unlimitedWindowEnd().getTime();
}
/** بعد النافذة، الباقة المجانية صفر: لا تجربة مجانية من أي نوع. */
export function isFreeCutoffActive(plan: string | null | undefined, now = new Date()): boolean {
  return !isUnlimitedWindow(now) && normalizePlanId(plan) === "free";
}
/** السقف الفعلي لسطح: صفر للمجاني بعد النافذة، وإلا سقف الباقة. */
export function effectiveCapFor(plan: string | null | undefined, surface: PlanSurface, now = new Date()): number {
  if (isFreeCutoffActive(plan, now)) return 0;
  return capFor(plan, surface);
}

/**
 * رسالة تجاوز الحد: سطح + مستهلَك/سقف + وقت تجديد + تلميح ترقية
 * حقيقي — إلا ULTRA: "سقوفك هي الأعلى — ستتجدد في [الوقت]".
 * ملاحظة للميزانية (v2): غير المستهلَك يُرحَّل للبنك — لا
 * use-it-or-lose-it بعد الآن (انظر rolloverNoteAr).
 */
export function overLimitMessage(
  plan: string | null | undefined,
  surface: PlanSurface,
  used: number,
  cap: number,
): string {
  const def = planDef(plan);
  const surfaceAr = SURFACE_AR[surface];
  const renewal = "غدًا 00:00 بتوقيت القاهرة";
  const unit = surface === "asrMinutes" || surface === "liveMinutes"
    ? " دقيقة"
    : surface === "dailyBudget"
      ? " توكن"
      : "";
  const rollover = surface === "dailyBudget" ? ` ${rolloverNoteAr(plan)}` : "";
  if (def.id === "ultra") {
    return `وصلت حد ${surfaceAr} لباقتك (${used} من ${cap}${unit}). سقوفك هي الأعلى — ستتجدد في ${renewal}.${rollover}`;
  }
  const next = def.id === "free" ? "برو" : def.id === "pro" ? "ماكس" : "ألترا";
  return `وصلت حد ${surfaceAr} الـيومي لباقتك (${used} من ${cap}${unit}). ستتجدد في ${renewal}.${rollover} للترقية إلى ${next}، افتح صفحة الاشتراكات واختر الباقة ثم أكمل الطلب اليدوي (تحويل + وصل).`;
}

/**
 * رسالة نفاد الميزانية + البنك معًا (بوابات الشات/المحاضرات):
 * اليوم استُنفد والبنك فارغ — لا دور حتى منتصف الليل التالي.
 */
/**
 * UX-429-MESSAGE (2026-11-04) — owner order: on budget exhaustion show a
 * friendly sentence, never an error-style message. Plan-aware: the caller
 * resolves the plan server-side (resolveUserPlanId) before calling here.
 * CORRECTION 2026-11-07 (supersedes the 2026-11-04 free wording): free
 * exhaustion now reads "الباقة المجانية لحد اليوم خلص، لو حابب تكمل معانا
 * اشترك" — the upsell sentence the chat banner + usage page show with the
 * اشترك button. Every other resolved plan (pro/max/ultra) — and any
 * never-resolved raw value — keeps the identical sentence WITHOUT المجاني.
 * Numeric arguments
 * are kept for signature compatibility with all existing callers.
 * QUOTA_UNAVAILABLE_AR (503 outage text) is intentionally untouched.
 */
export function combinedOverLimitMessage(
  plan: string | null | undefined,
  _todayUsed: number,
  _budget: number,
  _bank: number,
): string {
  const raw = (plan ?? "").toLowerCase().trim();
  if (raw === "free") return "الباقة المجانية لحد اليوم خلص، لو حابب تكمل معانا اشترك";
  return "رصيدك خلص، اشحن أو استنى لبكرا لنفس الحصة";
}

/** تلميح الترقية للواجهة: null لـ ULTRA (لا زر ترقية — أعلى سقوف). */
export function upgradeHint(plan: string | null | undefined): string | null {
  const def = planDef(plan);
  if (def.id === "ultra") return null;
  return def.id === "free" ? "pro" : def.id === "pro" ? "max" : "ultra";
}

// ═══════════════════════════════════════════════════════════════════
// OFFER-50 (أمر المالك 2026-11-15 ~00:54 EET): خصم 50% على PRO/MAX/
// ULTRA لأول 20 مشترك بس، لحد نهاية 18 نوفمبر 2026 بتوقيت القاهرة
// (= 2026-11-18T22:00:00Z). هذا الملف ليس مصدر السعر الحي — السعر
// الحي يأتي من selena-billing /plans/public (وهو وحده الذي يملك عدّاد
// الـ20)؛ هذه الثوابت للمعاينة (DEMO_PLANS) وللعرض فقط، وبنفس نهاية
// النافذة. PLANS نفسها لا تتغير: الكتالوج يبقى 250/450/900. FREE
// لا يمسّه شيء (0).
// ═══════════════════════════════════════════════════════════════════
export const OFFER_50: {
  id: string;
  discountPct: number;
  cap: number;
  /** نهاية النافذة — نهاية 18 نوفمبر 2026 بتوقيت القاهرة. */
  endsAtIso: string;
  endsAtAr: string;
  planIds: readonly PlanId[];
} = {
  id: "offer-50-first20",
  discountPct: 50,
  cap: 20,
  endsAtIso: "2026-11-18T22:00:00.000Z",
  endsAtAr: "نهاية 18 نوفمبر 2026",
  planIds: ["pro", "max", "ultra"],
};

export function isOffer50Active(now: Date = new Date()): boolean {
  return now.getTime() < Date.parse(OFFER_50.endsAtIso);
}

/** السعر بعد خصم 50% — null للـFREE أو خارج الخطط أو بعد انتهاء النافذة. */
export function offer50PriceEgp(planId: PlanId, now: Date = new Date()): number | null {
  if (!OFFER_50.planIds.includes(planId)) return null;
  if (!isOffer50Active(now)) return null;
  return Math.round((PLANS[planId].priceEgp * (100 - OFFER_50.discountPct)) / 100);
}
