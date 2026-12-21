// ═══════════════════════════════════════════════════════════════════
// Credits / Quota pipeline (أمر المالك نقاط ١٧-١٨ + ٣٤) —
// authorize → reserve(consume ذري) → execute → settle → ledger/usage.
//
// المصادر الحقيقية (لا اختراع تسعير):
//   • الحصص اليومية/الأسبوعية: محرك حصص المنصة (dashboard REST
//     /api/abdelsalam/quota/check + /consume — استهلاك ذري يرفض
//     التجاوز بدون كتابة). الأنواع: chat_paid | chat_free | work |
//     image | doc. حدود قابلة للتعديل أدمنيًا من المنصة نفسها.
//   • الكريدتس (القيمة المالية): رصيد المحفظة من
//     /api/abdelsalam/quota (credits.balance) — نفس عقد المنصة:
//     موديل مدفوع + رصيد ≤ 0 → 402 type=credits_exhausted.
//   • الإجراءات اللي محرك المنصة ما بيغطيهاش (tts/asr/vision/search/
//     web_read/sandbox/live_voice): حصص يومية محلية عدّاد صفوف
//     CreditUsage بنفس الجدول — قابلة للتعديل أدمنيًا بمفاتيح
//     quota.local.* في جدول Setting.
//
// الفصل الصريح (نقطة ١٨): Daily quota ≠ Credits ≠ Entitlement —
// تلات فحوص منفصلة، وكل واحد له سبب رفض وكود HTTP مختلف:
//   entitlement → 403 · credits → 402 (credits_exhausted) · quota → 429
// ═══════════════════════════════════════════════════════════════════
import type { PlatformUser } from "./types";
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { gatewayCall } from "./gateway";
import { isProdBackend } from "./llm";

export type QuotaKind = "chat_paid" | "chat_free" | "work" | "image" | "doc";

export type BillableAction =
  | "chat"
  | "chat_paid_model"
  | "work"
  | "image"
  | "doc"
  | "vision"
  | "tts"
  | "asr"
  | "search"
  | "web_read"
  | "sandbox"
  | "live_voice";

// الأفعال المغطاة بمحرك حصص المنصة (الباقي حصص محلية)
const PLATFORM_KIND: Partial<Record<BillableAction, QuotaKind>> = {
  chat: "chat_free",
  chat_paid_model: "chat_paid",
  work: "work",
  image: "image",
  doc: "doc",
};

// ── الحصص المحلية (افتراضات متحفظة — أدمن يعدلها من Setting) ──
const LOCAL_DEFAULTS: Record<string, number> = {
  "quota.local.tts.per_day": 60,
  "quota.local.asr.per_day": 60,
  "quota.local.vision.per_day": 40,
  "quota.local.search.per_day": 60,
  "quota.local.web_read.per_day": 60,
  "quota.local.sandbox.per_day": 12,
  "quota.local.live_voice.per_day": 90,
  // (WORK-DAILY 2026-10-06 · أمر المالك) المستخدمون الجدد (مجاني):
  // «الشغل» مرة واحدة يوميًا — قابل للتعديل أدمنيًا من Setting.
  "quota.local.work.per_day": 5,
};

// ── Entitlement (نقطة ١٨ — فحص مستقل) ──
// الأفعال المقيّدة بالباقة. كل قائمة قابلة للتعديل أدمنيًا من Setting
// بمفتاح entitlement.<action>.minPlan (free | plus | pro | ultra).
const ENTITLEMENT_DEFAULTS: Record<string, string> = {
  "entitlement.chat_paid_model.minPlan": "plus",
  "entitlement.live_voice.minPlan": "free", // الوضع الحي: الباقات التجريبية بتضيفه للمجانية — قابل للتعديل أدمنيًا
  "entitlement.sandbox.minPlan": "free",
  "entitlement.work.minPlan": "free",
};

// AUDIT-C: أُضيفت "max" بين pro و ultra (كانت غائبة تمامًا، فكان
// planAtLeast("max", "plus") = (0 >= 1) = false — أي مشترك ماكس
// يُرفض من chat_paid_model بـ403 رغم أن ماكس باقة مدفوعة مقبولة في
// checkout ولها حدود في plan-limits). الترتيب الجديد pro(2) < max(3) <
// ultra(4) < boss(5) يحفظ كل مقارنات الترتيب القديمة كما هي (ultra ضد
// ultra، boss ضد ultra، إلخ) ويُدخل ماكس في موضعها الموثق بحدودها
// (أعلى من pro وأدنى من ultra) — بلا تغيير أسعار أو حصص.
// D4-COMBINED (2026-11-02) - "trial" was missing from this rank table, so
// planAtLeast("trial", "plus") was (0 >= 1) = false: a dashboard trial user
// (fresh users default to "trial" in abdelsalam.py; trial = 30 messages at
// ultra level, dashboard PLAN_RANK trial == ultra) got 403
// entitlement_required on paid-model chat the moment the 50 welcome
// messages were exhausted - although the dashboard still counted them as
// trial. Trial maps to ultra (4) on this scale, matching the dashboard
// semantics; after trial ends the dashboard reports "free" again, so the
// grant is bounded by the dashboard trial itself. This changes ONLY the
// entitlement gate (the sole PLAN_RANK consumer): other gates are "free"
// and already passed for trial. Budgets are untouched: normalizePlanId
// still maps trial -> free (v2 has no trial tier).
const PLAN_RANK: Record<string, number> = { free: 0, sid: 0, plus: 1, pro: 2, max: 3, ultra: 4, boss: 5, team: 2, trial: 4 };

// ═══ WELCOME-50 (أمر المالك 2026-10-19): «اعمل لأي مستخدم يدخل المنصة
// ٥٠ رسالة ترحيبية — مفيش عليها أي ليمت أو قيود إلا إرسال الملفات بس» ═══
// كل مستخدم له ٥٠ رسالة ترحيبية (شات/سريع/شغل): بلا فحص باقة (entitlement)
// وبلا محفظة (credits) وبلا حصص (منصة/محلية) وبلا فاصل انتظار — الاستثناء
// الوحيد: إرسال الملفات (doc/المرفقات) بيتشد عليه كل البوابات زي ما هو.
// العدّ = صفوف CreditUsage بمؤشر detail="welcome" — بيبدأ من الصفر عند
// التنشيط فكل مستخدم (جديد أو قديم) بياخد الخمسين كاملة مرة واحدة.
export const WELCOME_MESSAGES = 50;
const WELCOME_ACTIONS: BillableAction[] = ["chat", "chat_paid_model", "work"];

export async function welcomeUsed(uid: string): Promise<number> {
  if (!uid) return 0;
  try {
    return await db.creditUsage.count({
      where: {
        userId: uid,
        action: { in: WELCOME_ACTIONS },
        detail: "welcome",
        status: { in: ["executed", "succeeded", "failed"] },
      },
    });
  } catch (err) {
    // BILLING-INTEGRITY FIX (2026-11-04) — FAIL-CLOSED: the old
    // "treat a counter error as not-exhausted" default made the main-chat
    // 503 branch unreachable and granted unlimited welcome turns while
    // the counter was down (repro test D). Callers must now handle the
    // throw by blocking (main chat: 503 before any session; authorize:
    // 503 denial; budget gate: 503). Never return 0 here again.
    console.warn("[plans] welcomeUsed failed — FAIL-CLOSED: throwing, caller must block");
    throw err;
  }
}

/** المتبقي من الرسايل الترحيبية للمستخدم (٥٠ → 0) */
export async function welcomeRemaining(uid: string): Promise<number> {
  return Math.max(0, WELCOME_MESSAGES - (await welcomeUsed(uid)));
}

async function settingValue(key: string): Promise<string | null> {
  try {
    const row = await db.setting.findUnique({ where: { key } });
    return row?.value ?? null;
  } catch {
    return null;
  }
}

function planAtLeast(plan: string, minPlan: string): boolean {
  return (PLAN_RANK[plan] ?? 0) >= (PLAN_RANK[minPlan] ?? 0);
}

async function entitlementCheck(user: PlatformUser, action: BillableAction): Promise<{ ok: boolean; minPlan: string; reasonAr?: string }> {
  // الأدمن/السوبر أدمن: إعفاء كامل (نفس سلوك المنصة)
  if (user.role === "admin" || user.role === "superadmin") return { ok: true, minPlan: "" };
  const def = ENTITLEMENT_DEFAULTS[`entitlement.${action}.minPlan`];
  if (!def) return { ok: true, minPlan: "" };
  const minPlan = (await settingValue(`entitlement.${action}.minPlan`)) ?? def;
  const ok = planAtLeast(user.plan ?? "free", minPlan);
  return {
    ok,
    minPlan,
    reasonAr: ok ? undefined : `الميزة دي باقتك الحالية مش بتشملها — أدنى باقة: ${minPlan}`,
  };
}

// ── Credits (نقطة ١٨ — فحص مستقل تاني) ──
// عقد المنصة: رصيد ≤ 0 + فعل مدفوع → 402 credits_exhausted.
// الرصيد من /api/abdelsalam/quota (resolveUser بيجيبه مع كل طلب) —
// null = غير معروف (المنصة ما رجعتش رصيد) → مفيش رفض ببناءً على مجهول
// (نفس fail-open بتاع المنصة) لكن بيتسجل في الاستخدام للمراجعة.
export function creditsGate(user: PlatformUser): { ok: boolean; balance: number | null } {
  if (user.role === "admin" || user.role === "superadmin") return { ok: true, balance: null };
  const bal = typeof user.credits === "number" ? user.credits : null;
  if (bal == null) return { ok: true, balance: null };
  return { ok: bal > 0, balance: bal };
}

// ── حصص المنصة (check + consume ذري) ──
interface QuotaState {
  allowed: boolean;
  used?: number;
  limit?: number;
  remaining?: number;
  period?: string;
}

async function platformQuota(
  cookie: string,
  kind: QuotaKind,
  n: number,
  mode: "check" | "consume"
): Promise<QuotaState | null> {
  // السندبوكس (معاينة بلا داشبورد): مفيش فرض حصص منصة — بيتسجل بصدق.
  if (!isProdBackend()) return null;
  try {
    const res = await gatewayCall(
      "dashboard",
      `/api/abdelsalam/quota/${mode}`,
      "POST",
      { kind, n },
      undefined,
      cookie
    );
    // fail-open مطابق لسياسة المنصة نفسها (محرك الحصص معطل/مسار غايب
    // → المفتاح يتسقط): لو المسار مش موجود (404) أو رد غير صالح →
    // null (مفيش فرض) — لكن رد صالح بـallowed:false = رفض حقيقي.
    // (drift الإنتاج: الداشبورد الحالي أقدم ومفيهوش مسارات محرك الحصص
    // — استرجاعها في مرحلة الداشبورد هي اللي بيفعّل الفرض الكامل)
    if (res.status === 404 || res.status === 405 || res.status === 503) return null;
    const d = (res.data ?? {}) as Record<string, unknown>;
    if (typeof d.allowed !== "boolean") return null;
    return {
      allowed: d.allowed === true,
      used: typeof d.used === "number" ? d.used : undefined,
      limit: typeof d.limit === "number" ? d.limit : undefined,
      remaining: typeof d.remaining === "number" ? d.remaining : undefined,
      period: typeof d.period === "string" ? d.period : undefined,
    };
  } catch {
    // فشل النداء: fail-open (مثل المنصة) لكن مسجل عبر القيمة null
    return null;
  }
}

// ── الحصص المحلية (عدّاد صفوف CreditUsage لليوم بتوقيت القاهرة) ──
// نافذة اليوم القاهري محسوبة بـUTC صح: يوم القاهرة X يبدأ من
// 21:00 UTC ليوم X-1 وينتهي 21:00 UTC ليوم X (UTC+3 ثابت).
// (إصلاح FIX-C2-OPS: الحساب القديم كان بيبني حدود UTC من مفتاح يوم
// القاهرة فكان بيعمل ثغرة ~٣ ساعات/يوم)
function cairoDayWindow(now = new Date()): { start: Date; end: Date } {
  const shifted = new Date(now.getTime() + 3 * 3600_000); // "الآن" بتوقيت القاهرة
  const cairoMidnightUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return {
    start: new Date(cairoMidnightUtc - 3 * 3600_000),
    end: new Date(cairoMidnightUtc + 24 * 3600_000 - 3 * 3600_000),
  };
}

// PLANS-DEPRECATED: عدّاد قديم موحّد لكل الباقات (LOCAL_DEFAULTS) —
// لم يعد يُستخدم في أي بوابة فرض (كل البوابات عبر plan-quota الآن).
// يُبقى للتوافق مع planModel (قيمته مهملة هناك) وللتقارير فقط.
export async function localQuotaUsed(uid: string, action: BillableAction): Promise<number> {
  try {
    const { start, end } = cairoDayWindow();
    return await db.creditUsage.count({
      where: {
        userId: uid,
        action,
        // الصف بيتحسب في الحصة لما يكون اتخصم فعلًا: executed (شغال/اتخصم)
        // أو succeeded/failed (اتقفل بالتسوية) — المرفوضات (denied_*)
        // ما بتهاجمش حصة. (إصلاح FIX-C2-OPS: كانت بتستبعد succeeded
        // فالتسوية بالـsweep كانت بتفرغ العدّاد)
        status: { in: ["executed", "succeeded", "failed"] },
        createdAt: { gte: start, lt: end },
      },
    });
  } catch {
    return 0;
  }
}

async function localQuotaLimit(action: BillableAction): Promise<number> {
  const key = `quota.local.${action === "chat_paid_model" ? "chat_paid" : action}.per_day`;
  const def = LOCAL_DEFAULTS[`${key}`] ?? LOCAL_DEFAULTS[`quota.local.${action}.per_day`] ?? 0;
  const raw = await settingValue(`${key}`);
  const n = raw != null ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : def;
}

// ── PLANS-FAIL-CLOSED: ربط فعل الفوترة بسطح الباقة ───────────────
// كل فعل له سطح باقة واحد في plans.ts. فحص الباقة يطبَّق دائمًا
// (فوق فحص المنصة، لا بدلًا منه): المنصة متاحة → فحصاها + فحص
// الباقة؛ المنصة غير متاحة → العدّاد المحلي هو المرجع؛ العدّاد
// المحلي غير متاح → حجب صريح 503 (أبدًا fail-open).
import type { PlanSurface } from "./plans";
import { QUOTA_UNAVAILABLE_AR } from "./plans";
// DAILY-TOKEN REVISION: chat/work/doc لم تعد أسطحًا عدّية —
// استهلاكها توكنات من الميزانية اليومية المشتركة، تُخصم بعد
// اكتمال الدور في engine.ts (chargeModelUsage) وتُفحص قبله في
// مسار الشات (dailyBudgetRemaining). هنا تبقى فقط:
// - tts → dailyBudget (المتصل يمرّر units بتوكنات الميزانية، لا
//   دقائق — انظر ttsTokensForMinutes في daily-tokens.ts).
// - باقي الأسطح → سقوف تقنية يومية (ليست استهلاكًا).
const ACTION_PLAN_SURFACE: Partial<Record<BillableAction, PlanSurface>> = {
  image: "imageGen",
  tts: "dailyBudget",
  asr: "asrMinutes",
  vision: "vision",
  search: "search",
  web_read: "webRead",
  sandbox: "sandbox",
  live_voice: "liveMinutes",
};

async function planQuotaOutcome(
  uid: string, plan: string | null | undefined, surface: PlanSurface, units: number,
  creditsBalance: number | null
): Promise<{ denied: AuthorizeOutcome | null; surface: PlanSurface }> {
  const { checkPlanQuota } = await import("./plan-quota");
  const check = await checkPlanQuota(uid, plan, surface, units);
  if (check.unavailable) {
    const usageId = await recordUsage({
      userId: uid, action: surface as unknown as BillableAction, status: "denied_quota",
      quotaUsed: 0, quotaLimit: check.cap, creditsBalance, detail: "plan-quota-unavailable (fail-closed)",
    });
    return {
      denied: {
        ok: false, httpStatus: 503, errorType: "quota_unavailable",
        messageAr: check.messageAr ?? "خدمة الحصص غير متاحة مؤقتًا",
        quota: { used: 0, limit: check.cap, remaining: 0, source: "local" },
        creditsBalance, usageId,
      },
      surface,
    };
  }
  if (!check.allowed) {
    const usageId = await recordUsage({
      userId: uid, action: surface as unknown as BillableAction, status: "denied_quota",
      quotaUsed: check.used, quotaLimit: check.cap, creditsBalance, detail: `plan ${surface}`,
    });
    return {
      denied: {
        ok: false, httpStatus: 429, errorType: "quota_exceeded",
        messageAr: check.messageAr ?? "وصلت حد باقتك",
        quota: { used: check.used, limit: check.cap, remaining: check.remaining, source: "local" },
        creditsBalance, usageId,
      },
      surface,
    };
  }
  return { denied: null, surface };
}

// ═══════════════════════════════════════════════════════════════
// authorizeBillable — الفحوص التلاتة المنفصلة (entitlement →
// credits → quota) مع تسجيل صف الاستخدام الأولي (denied_* أو
// allowed) — يرجع كود/نوع الرفض بعقد HTTP موحّد:
//   403 entitlement · 402 credits_exhausted · 429 quota_exceeded
//   503 quota_unavailable (فشل العدّاد المحلي — fail-closed)
// ═══════════════════════════════════════════════════════════════
export interface AuthorizeInput {
  user: PlatformUser;
  req: NextRequest;
  action: BillableAction;
  /** عدد الوحدات (رسائل/صور/مرفقات) — افتراضي 1 */
  n?: number;
  /** وحدات الباقة الصريحة — لـ tts: توكنات ميزانية (دقائق ×
      TTS_MINUTE_BUDGET_TOKENS)، لا دقائق. تتجاوز قيد 1..50 الخاص
      بـ n لأن التوكنات قد تتجاوز 50 بكثير */
  units?: number;
  /** مرجع التنفيذ (رسالة/مهمة) للتسوية بعدين */
  refId?: string;
}

export interface AuthorizeOutcome {
  ok: boolean;
  httpStatus?: number;
  errorType?: string;
  messageAr?: string;
  quota?: { used?: number; limit?: number; remaining?: number; period?: string; source: "platform" | "local" | "none" | "welcome" };
  creditsBalance?: number | null;
  usageId?: string;
  /** WELCOME-50 — الدور ده رسالة ترحيبية (بلا بوابات) */
  welcome?: boolean;
}

export async function authorizeBillable(input: AuthorizeInput): Promise<AuthorizeOutcome> {
  const { user, req, action } = input;
  const n = Math.max(1, Math.min(Number(input.n) || 1, 50));
  const uid = user.authenticated && user.userId ? String(user.userId) : "dev";
  const cookie = req.headers.get("cookie") ?? "";
  const isAdmin = user.role === "admin" || user.role === "superadmin";

  // (0) WELCOME-50 — الرسايل الترحيبية بلا أي بوابات: لا باقة ولا محفظة
  // ولا حصص. doc (الملفات) مش ضمن أفعال الترحيب فبوابات الملفات كاملة.
  if (!isAdmin && WELCOME_ACTIONS.includes(action)) {
    let welcomeLeft: number;
    try {
      welcomeLeft = await welcomeRemaining(uid);
    } catch {
      // BILLING-INTEGRITY FIX — unreadable welcome counter: deny, never
      // grant a welcome turn on an unknown counter (fail-closed 503).
      return {
        ok: false,
        httpStatus: 503,
        errorType: "quota_unavailable",
        messageAr: QUOTA_UNAVAILABLE_AR,
      };
    }
    if (welcomeLeft > 0) {
      // UNLIMITED-OFFER-20261115: تجاوز الترحيب مغلق للمجاني بعد
      // النافذة — القطع يشمل رسائل الترحيب (وإلا بقي للمستخدم
      // الجديد 50 دورًا مجانيًا بعد "لا تجربة مجانية"). عند القطع
      // يُترك الشرط ليسقط للبوابات العادية أدناه فترفض برسالة
      // الاشتراك؛ الباقات المدفوعة لا تتأثر.
      const { resolveUserPlanId } = await import("./plan-quota");
      const { isFreeCutoffActive } = await import("./plans");
      const effPlan = await resolveUserPlanId(uid, user.plan);
      if (!isFreeCutoffActive(effPlan)) {
        return { ok: true, quota: { source: "welcome" }, creditsBalance: null, welcome: true };
      }
    }
  }

  // (1) entitlement
  const ent = await entitlementCheck(user, action);
  if (!ent.ok) {
    const usageId = await recordUsage({
      userId: uid,
      action,
      status: "denied_entitlement",
      detail: `minPlan=${ent.minPlan} plan=${user.plan}`,
    });
    return {
      ok: false,
      httpStatus: 403,
      errorType: "entitlement_required",
      messageAr: ent.reasonAr ?? "باقتك ما بتشملش الميزة دي",
      usageId,
    };
  }

  // (2) credits — الوضع الحي بس (تكلفة صوت حقيقية لكل استخدام)
  // ROOYA-FLAT (أمر المالك 2026-10-19): الشات/الشغل شغالين باشتراك رؤية
  // الشهري الثابت (٢٠٠٠ج · ٢٠٠ طلب/دقيقة) — محفظة الكريدتس مبقتش معناها
  // لأي رسالة شات فمفيش 402 credits_exhausted علي الشات خالص (نفس قرار
  // تعطيل بوابة المحفظة في هيرمس — selena_credits.gate_credits_submit).
  const CREDIT_GATED: BillableAction[] = ["live_voice"];
  let creditsBalance: number | null = null;
  // LIVE-TRIAL-1MIN (أمر المالك 2026-11-07): سكّ الدقيقة التجريبية
  // الواحدة يتجاوز بوابة المحفظة — وإلا ما استطاع أي مستخدم مجاني
  // برصيد 0 (وهو حال المستخدمين الجدد) استخدام الدقيقة الممنوحة له
  // أصلًا (الخط الأساسي قبل هذا التغيير كان 402 هنا). التجاوز لا
  // يمنح شيئًا فوق التجربة: فحص الباقة في الخطوة (3) أدناه لمستخدم
  // سقفه 0 هو فرع التجربة مدى الحياة في checkPlanQuota، الذي يسمح
  // بسكّ واحد فقط ويرفض كل سكّ بعده — فأي سكّ cap-0 يصل إلى هنا هو
  // التجربة نفسها. الباقات المدفوعة تحتفظ ببوابة المحفظة كما هي.
  // فشل حلّ الباقة هنا = لا تجاوز (fail-closed نحو البوابة العادية)؛
  // وفحص الباقة نفسه fail-closed عند عطل العدّاد (503).
  let liveTrialPlan = false;
  if (action === "live_voice" && !isAdmin) {
    try {
      const { isLiveTrialPlan } = await import("./plan-quota");
      liveTrialPlan = await isLiveTrialPlan(uid, user.plan);
    } catch {
      liveTrialPlan = false;
    }
  }
  if (CREDIT_GATED.includes(action) && !isAdmin && !liveTrialPlan) {
    const gate = creditsGate(user);
    creditsBalance = gate.balance;
    if (!gate.ok) {
      const usageId = await recordUsage({
        userId: uid,
        action,
        status: "denied_credits",
        creditsBalance: gate.balance ?? 0,
        detail: "wallet <= 0",
      });
      return {
        ok: false,
        httpStatus: 402,
        errorType: "credits_exhausted",
        messageAr: "رصيد الكريدتس خلص — جدّد خطتك أو اطلب شحن من الإدارة",
        creditsBalance: gate.balance,
        usageId,
      };
    }
  }

  // (3) quota — فحص المنصة (إن توفرت) + سقف الباقة الموحّد (دائمًا).
  // PLANS-FAIL-CLOSED: سقف الباقة من plans.ts يطبَّق فوق فحص المنصة،
  // وهو المرجع الوحيد عند غياب المنصة. حالة WORK-DAILY الخاصة
  // بالمجاني أُلغيت — سقوف الشغل لكل الباقات من plans.ts أدناه.
  const platformKind = PLATFORM_KIND[action] ?? null;
  let platformState: { allowed: boolean; used?: number; limit?: number; remaining?: number; period?: string } | null = null;
  if (platformKind) {
    const state = await platformQuota(cookie, platformKind, n, "check");
    if (state && !state.allowed) {
      const usageId = await recordUsage({
        userId: uid,
        action,
        status: "denied_quota",
        quotaKind: platformKind,
        quotaUsed: state.used ?? 0,
        quotaLimit: state.limit ?? 0,
        creditsBalance,
        detail: `platform ${platformKind} period=${state.period ?? "?"}`,
      });
      return {
        ok: false,
        httpStatus: 429,
        errorType: "quota_exceeded",
        messageAr: `الحصة اليومية خلصت (${state.used ?? "?"}/${state.limit ?? "?"}) — بتتجدد بكره`,
        quota: { ...state, source: "platform" },
        creditsBalance,
        usageId,
      };
    }
    platformState = state;
  }
  // سقف الباقة الموحّد (غير الأدمن): المنصة متاحة → فوقها؛ غائبة →
  // العدّاد المحلي مرجع؛ العدّاد غير متاح → 503 صريح (fail-closed).
  const surface = ACTION_PLAN_SURFACE[action];
  if (!isAdmin && surface) {
    const { resolveUserPlanId } = await import("./plan-quota");
    const effectivePlan = await resolveUserPlanId(uid, user.plan);
    const planUnits = typeof input.units === "number" && Number.isFinite(input.units) ? Math.max(1, Math.floor(input.units)) : n;
    const { denied } = await planQuotaOutcome(uid, effectivePlan, surface, planUnits, creditsBalance);
    if (denied) return denied;
  }
  return { ok: true, quota: platformState ? { ...platformState, source: "platform" } : { source: "local" }, creditsBalance };
}

// ═══════════════════════════════════════════════════════════════
// reserveBillable — الخصم الذري قبل التنفيذ (reservation):
// للأنواع المنصة: consume ذري (يرفض بدون كتابة لو هيتجاوز).
// للمحلية: تحويل صف الاستخدام لـ executed (العدّاد نفسه).
// ═══════════════════════════════════════════════════════════════
export async function reserveBillable(input: AuthorizeInput): Promise<AuthorizeOutcome & { usageId?: string }> {
  const { user, req, action } = input;
  const n = Math.max(1, Math.min(Number(input.n) || 1, 50));
  const uid = user.authenticated && user.userId ? String(user.userId) : "dev";
  const cookie = req.headers.get("cookie") ?? "";
  const isAdmin = user.role === "admin" || user.role === "superadmin";

  // authorize أولًا (تلات فحوص)
  const auth = await authorizeBillable(input);
  if (!auth.ok) return auth;

  // WELCOME-50 — الرسالة الترحيبية: بلا خصم حصص أصلًا (لا منصة ولا
  // محلي) — بتتسجل صف executed بمؤشر detail="welcome" وهو نفسه عدّاد
  // الترحيب، فبلا أي أثر علي الحصص اليومية العادية.
  if (auth.welcome) {
    const usageId = await recordUsage({
      userId: uid,
      action,
      status: "executed",
      quotaKind: null,
      quotaCharged: 0,
      refId: input.refId,
      creditsBalance: null,
      detail: "welcome",
    });
    return { ...auth, usageId };
  }

  const platformKind = PLATFORM_KIND[action] ?? null;
  // PLANS-FAIL-CLOSED: استهلاك الباقة أولًا (قبل المنصة) — فشل العدّاد
  // المحلي هنا يحجب الدور قبل أي خصم منصة (503 صريح، لا دور يبدأ).
  // رفض المنصة بعدها (سباق) يهدر وحدة باقة واحدة فقط — اتجاه متحفظ
  // (لا يمنح أبدًا أكثر من السقف).
  const planUnits = typeof input.units === "number" && Number.isFinite(input.units) ? Math.max(1, Math.floor(input.units)) : n;
  const planSurface = ACTION_PLAN_SURFACE[action];
  if (!isAdmin && planSurface) {
    const { resolveUserPlanId, consumePlanQuota } = await import("./plan-quota");
    const effPlan = await resolveUserPlanId(uid, user.plan);
    const planOk = await consumePlanQuota(uid, planSurface, planUnits, effPlan).then(() => true).catch(() => false);
    if (!planOk) {
      return {
        ok: false, httpStatus: 503, errorType: "quota_unavailable",
        messageAr: "خدمة الحصص غير متاحة مؤقتًا — لا يمكن بدء إجراء جديد حتى تعود، ولن يُخصم منك شيء عن هذه المحاولة. جرّب بعد قليل.",
        quota: { used: 0, limit: 0, remaining: 0, source: "local" },
        creditsBalance: auth.creditsBalance,
      };
    }
  }
  if (platformKind && isProdBackend() && !isAdmin) {
    // الخصم الذري من المنصة — لو رفض (سباق مع طلب تاني) → 429.
    // لو المسار معطل/غايب (drift) → العدّاد المحلي أعلاه هو المرجع
    // (كان fail-open؛ الآن الاستهلاك المحلي تم فعلًا قبل هذا السطر).
    const consumed = await platformQuota(cookie, platformKind, n, "consume");
    if (consumed && !consumed.allowed) {
      const usageId = await recordUsage({
        userId: uid,
        action,
        status: "denied_quota",
        quotaKind: platformKind,
        quotaUsed: consumed.used ?? 0,
        quotaLimit: consumed.limit ?? 0,
        detail: `platform-race ${platformKind}`,
      });
      return {
        ok: false,
        httpStatus: 429,
        errorType: "quota_exceeded",
        messageAr: "الحصة اليومية خلصت — بتتجدد بكره",
        quota: { ...consumed, source: "platform" },
        usageId,
      };
    }
    const usageId = await recordUsage({
      userId: uid,
      action,
      status: "executed",
      quotaKind: platformKind,
      quotaCharged: consumed ? n : 0,
      refId: input.refId,
      creditsBalance: auth.creditsBalance,
      detail: consumed ? undefined : "platform-quota-unavailable (plan-fallback consumed)",
    });
    return { ...auth, usageId };
  }

  // محلية / سندبوكس: سجل التنفيذ (العدّاد المحلي = صفوف executed)
  const usageId = await recordUsage({
    userId: uid,
    action,
    status: "executed",
    quotaKind: platformKind,
    quotaCharged: platformKind ? n : 0,
    refId: input.refId,
    creditsBalance: auth.creditsBalance,
  });
  return { ...auth, usageId };
}

// ═══════════════════════════════════════════════════════════════
// V32 — AI Capability Parity: حجز الحصة لأدوات الوكيلة نفسها.
// نفس التلات فحوص + نفس صفوف CreditUsage + نفس العدّاد المحلي اللي
// بتستخدمه مسارات المستخدم — الأداة اللي بتناديها الوكيلة جوه الدور
// بتدفع من نفس الحصة اليومية اللي بيدفع منها زرار الواجهة.
// (V31 كان فيها ثغرة: image_generate/web_search/web_read/vision_describe
// من جوه الشات كانت بتعدي بلا أي حجز — دي الإصلاح الجذري.)
// الفرق الوحيد عن المسار: مفيش NextRequest — الباقة/الدور بيتوصلا من
// سياق الدور، وحصص المنصة بتتحاول بالكوكي لو موجود (المهام المجدولة
// بلا كوكي → fail-open موثق بصدق quotaCharged=0).
// ═══════════════════════════════════════════════════════════════
export interface ToolBillingUser {
  userId: string;
  plan?: string | null;
  role?: string | null;
  credits?: number | null;
}

export async function reserveToolUsage(opts: {
  user: ToolBillingUser;
  action: BillableAction;
  n?: number;
  cookie?: string;
  refId?: string;
}): Promise<AuthorizeOutcome & { usageId?: string }> {
  const n = Math.max(1, Math.min(Number(opts.n) || 1, 50));
  const uid = String(opts.user.userId || "dev").slice(0, 64);
  const cookie = opts.cookie ?? "";
  const isAdmin = opts.user.role === "admin" || opts.user.role === "superadmin";
  const pseudo: PlatformUser = {
    authenticated: true,
    userId: uid,
    displayName: "",
    role: String(opts.user.role ?? "user"),
    plan: String(opts.user.plan ?? "free"),
    paying: false,
    credits: typeof opts.user.credits === "number" ? opts.user.credits : null,
  } as unknown as PlatformUser;

  // (1) entitlement — نفس الجدول الأدمني
  const ent = await entitlementCheck(pseudo, opts.action);
  if (!ent.ok) {
    const usageId = await recordUsage({
      userId: uid,
      action: opts.action,
      status: "denied_entitlement",
      detail: `tool minPlan=${ent.minPlan} plan=${pseudo.plan}`,
    });
    return {
      ok: false,
      httpStatus: 403,
      errorType: "entitlement_required",
      messageAr: ent.reasonAr ?? "باقتك ما بتشملش الميزة دي",
      usageId,
    };
  }

  // (2) credits — الوضع الحي بس (ROOYA-FLAT: محفظة الشات متعطلة —
  // نفس قرار authorizeBillable أعلاه؛ أدوات الوكيلة مش رسايل ترحيبية)
  const CREDIT_GATED: BillableAction[] = ["live_voice"];
  let creditsBalance: number | null = null;
  if (CREDIT_GATED.includes(opts.action) && !isAdmin) {
    const bal = typeof pseudo.credits === "number" ? pseudo.credits : null;
    creditsBalance = bal;
    if (bal != null && bal <= 0) {
      const usageId = await recordUsage({
        userId: uid,
        action: opts.action,
        status: "denied_credits",
        creditsBalance: bal,
        detail: "tool wallet <= 0",
      });
      return {
        ok: false,
        httpStatus: 402,
        errorType: "credits_exhausted",
        messageAr: "رصيد الكريدتس خلص — جدّد خطتك أو اطلب شحن من الإدارة",
        creditsBalance: bal,
        usageId,
      };
    }
  }

  // (3) quota — منصة (بالإنتاج + كوكي) أو محلية (عدّاد صفوف CreditUsage)
  const platformKind = PLATFORM_KIND[opts.action] ?? null;
  if (platformKind && isProdBackend() && cookie) {
    const state = await platformQuota(cookie, platformKind, n, "check");
    if (state && !state.allowed) {
      const usageId = await recordUsage({
        userId: uid,
        action: opts.action,
        status: "denied_quota",
        quotaKind: platformKind,
        quotaUsed: state.used ?? 0,
        quotaLimit: state.limit ?? 0,
        creditsBalance,
        detail: `tool platform ${platformKind}`,
      });
      return {
        ok: false,
        httpStatus: 429,
        errorType: "quota_exceeded",
        messageAr: `الحصة اليومية خلصت (${state.used ?? "?"}/${state.limit ?? "?"}) — بتتجدد بكره`,
        quota: { ...state, source: "platform" },
        creditsBalance,
        usageId,
      };
    }
    const consumed = await platformQuota(cookie, platformKind, n, "consume");
    if (consumed && !consumed.allowed) {
      const usageId = await recordUsage({
        userId: uid,
        action: opts.action,
        status: "denied_quota",
        quotaKind: platformKind,
        quotaUsed: consumed.used ?? 0,
        quotaLimit: consumed.limit ?? 0,
        detail: `tool platform-race ${platformKind}`,
      });
      return {
        ok: false,
        httpStatus: 429,
        errorType: "quota_exceeded",
        messageAr: "الحصة اليومية خلصت — بتتجدد بكره",
        quota: { ...consumed, source: "platform" },
        usageId,
      };
    }
    const usageId = await recordUsage({
      userId: uid,
      action: opts.action,
      status: "executed",
      quotaKind: platformKind,
      quotaCharged: consumed ? n : 0,
      refId: opts.refId,
      creditsBalance,
      detail: consumed ? undefined : "tool platform-quota-no-cookie (fail-open موثق)",
    });
    return { ok: true, quota: { source: "platform" }, creditsBalance, usageId };
  }
  if (platformKind && isProdBackend() && !cookie) {
    // PLANS-FAIL-CLOSED: مهمة مجدولة بلا كوكي → العدّاد المحلي مرجع
    // (كان fail-open موثقًا؛ الآن يُفحص سقف الباقة ويُستهلك منه).
    const surface0 = ACTION_PLAN_SURFACE[opts.action];
    if (!isAdmin && surface0) {
      const { resolveUserPlanId, checkPlanQuota, consumePlanQuota } = await import("./plan-quota");
      const eff0 = await resolveUserPlanId(uid, pseudo.plan);
      const check0 = await checkPlanQuota(uid, eff0, surface0, n);
      if (check0.unavailable || !check0.allowed) {
        const usageId = await recordUsage({
          userId: uid, action: opts.action, status: "denied_quota", quotaKind: null,
          quotaUsed: check0.used, quotaLimit: check0.cap, creditsBalance,
          detail: "tool plan-fallback (no cookie)",
        });
        return {
          ok: false,
          httpStatus: check0.unavailable ? 503 : 429,
          errorType: check0.unavailable ? "quota_unavailable" : "quota_exceeded",
          messageAr: check0.messageAr ?? "وصلت حد باقتك",
          quota: { used: check0.used, limit: check0.cap, remaining: check0.remaining, source: "local" },
          creditsBalance, usageId,
        };
      }
      const consumed0 = await consumePlanQuota(uid, surface0, n, eff0).then(() => true).catch(() => false);
      if (!consumed0) {
        return {
          ok: false, httpStatus: 503, errorType: "quota_unavailable",
          messageAr: "خدمة الحصص غير متاحة مؤقتًا — لا يمكن بدء إجراء جديد حتى تعود، ولن يُخصم منك شيء عن هذه المحاولة. جرّب بعد قليل.",
          creditsBalance,
        };
      }
    }
    const usageId = await recordUsage({
      userId: uid,
      action: opts.action,
      status: "executed",
      quotaKind: platformKind,
      quotaCharged: 0,
      refId: opts.refId,
      creditsBalance,
      detail: "tool plan-fallback (no cookie)",
    });
    return { ok: true, quota: { source: "local" }, creditsBalance, usageId };
  }

  // محلية (tts/asr/vision/search/web_read/sandbox/live_voice): سقف الباقة
  if (!isAdmin) {
    const surface1 = ACTION_PLAN_SURFACE[opts.action];
    if (surface1) {
      const { resolveUserPlanId, checkPlanQuota, consumePlanQuota } = await import("./plan-quota");
      const eff1 = await resolveUserPlanId(uid, pseudo.plan);
      const check1 = await checkPlanQuota(uid, eff1, surface1, n);
      if (check1.unavailable || !check1.allowed) {
        const usageId = await recordUsage({
          userId: uid, action: opts.action, status: "denied_quota", quotaKind: null,
          quotaUsed: check1.used, quotaLimit: check1.cap, creditsBalance,
          detail: `tool plan ${opts.action}`,
        });
        return {
          ok: false,
          httpStatus: check1.unavailable ? 503 : 429,
          errorType: check1.unavailable ? "quota_unavailable" : "quota_exceeded",
          messageAr: check1.messageAr ?? "وصلت حد باقتك",
          quota: { used: check1.used, limit: check1.cap, remaining: check1.remaining, source: "local" },
          creditsBalance, usageId,
        };
      }
      const consumed1 = await consumePlanQuota(uid, surface1, n, eff1).then(() => true).catch(() => false);
      if (!consumed1) {
        return {
          ok: false, httpStatus: 503, errorType: "quota_unavailable",
          messageAr: "خدمة الحصص غير متاحة مؤقتًا — لا يمكن بدء إجراء جديد حتى تعود، ولن يُخصم منك شيء عن هذه المحاولة. جرّب بعد قليل.",
          creditsBalance,
        };
      }
    }
  }
  const usageId = await recordUsage({
    userId: uid,
    action: opts.action,
    status: "executed",
    refId: opts.refId,
    creditsBalance,
    detail: "ai-tool",
  });
  return { ok: true, quota: { source: "local" }, creditsBalance, usageId };
}

/** رد نصي موحّد لأدوات الوكيلة عند الرفض (بدل HTTP — النتيجة بترجع للموديل) */
export function toolDeniedMessageAr(outcome: AuthorizeOutcome): string {
  return `${outcome.messageAr ?? "مرفوض"}${
    outcome.quota && typeof outcome.quota.used === "number"
      ? ` (استهلاك اليوم: ${outcome.quota.used}/${outcome.quota.limit ?? "?"})`
      : ""
  }`;
}

// ═══════════════════════════════════════════════════════════════
// V32 — ملخص استهلاك اليوم (نافذة القاهرة) لأداة account_usage:
// نفس العدّاد المحلي + نفس الحدود الأدمنية — أرقام حقيقية من CreditUsage.
// ═══════════════════════════════════════════════════════════════
export async function localUsageSummary(
  uid: string
): Promise<Array<{ action: string; labelAr: string; used: number; limit: number | null }>> {
  const ACTIONS: Array<{ action: BillableAction; labelAr: string }> = [
    { action: "asr", labelAr: "تفريغ الصوت" },
    { action: "vision", labelAr: "تحليل الصور" },
    { action: "search", labelAr: "البحث" },
    { action: "web_read", labelAr: "قراءة الصفحات" },
    { action: "image", labelAr: "توليد الصور" },
    { action: "sandbox", labelAr: "الساندبوكس" },
  ];
  const out: Array<{ action: string; labelAr: string; used: number; limit: number | null }> = [];
  const pq = await import("./plan-quota");
  const plansMod = await import("./plans");
  const effPlan = await pq.resolveUserPlanId(uid).catch(() => "free" as const);
  // الميزانية اليومية أولًا (الشات/الشغل/النطق كلها منها).
  try {
    const used = await pq.dailyBudgetUsed(uid);
    out.push({ action: "dailyBudget", labelAr: "الميزانية اليومية (توكنات)", used, limit: plansMod.capFor(effPlan, "dailyBudget") });
  } catch {
    out.push({ action: "dailyBudget", labelAr: "الميزانية اليومية (توكنات)", used: -1, limit: plansMod.capFor(effPlan, "dailyBudget") });
  }
  for (const a of ACTIONS) {
    try {
      const surface = ACTION_PLAN_SURFACE[a.action];
      if (!surface) continue;
      const used = await pq.planUsed(uid, surface);
      const limit = plansMod.capFor(effPlan, surface);
      out.push({ action: a.action, labelAr: a.labelAr, used, limit });
    } catch {
      // عدّ واحد يفشل مش بيوقف الباقي
    }
  }
  return out;
}

// ═══════════════════════════════════════════════════════════════
// settleUsage — التسوية بعد التنفيذ (نجاح/فشل) — المرجع
// (messageId/taskId) بيتقفل من حالة المصدر الحقيقي. خصم المنصة
// غير قابل للاسترجاع عبر REST (نفس سلوك مسار الشات بالمنصة نفسها)
// والفشل بيتسجل بصدق للاسترداد اليدوي/المراجعة.
// ═══════════════════════════════════════════════════════════════
export async function settleUsage(
  usageId: string | undefined,
  status: "succeeded" | "failed",
  extra: { errorClass?: string; latencyMs?: number } = {}
): Promise<void> {
  if (!usageId) return;
  try {
    await db.creditUsage.update({
      where: { id: usageId },
      data: {
        status: status === "failed" ? "failed" : "succeeded",
        errorClass: extra.errorClass?.slice(0, 80) ?? null,
        latencyMs: extra.latencyMs ?? null,
        settledAt: new Date(),
      },
    });
  } catch {
    // تسوية أفضل-جهد — الصف نفسه هو سجل الاستخدام
  }
}

// ── ledger/usage recording (نقطة ٣٤ — مراقبية بدون أسرار) ──
interface RecordUsageInput {
  userId: string;
  action: BillableAction;
  status: string;
  quotaKind?: QuotaKind | null;
  quotaCharged?: number;
  quotaUsed?: number;
  quotaLimit?: number;
  creditsBalance?: number | null;
  refId?: string;
  detail?: string;
}
async function recordUsage(x: RecordUsageInput): Promise<string | undefined> {
  try {
    const row = await db.creditUsage.create({
      data: {
        userId: x.userId.slice(0, 64),
        action: x.action,
        quotaKind: x.quotaKind ?? null,
        quotaCharged: x.quotaCharged ?? 0,
        quotaUsed: x.quotaUsed ?? null,
        quotaLimit: x.quotaLimit ?? null,
        creditsBalance: typeof x.creditsBalance === "number" ? x.creditsBalance : null,
        status: x.status.slice(0, 32),
        messageId: x.refId?.slice(0, 64) ?? null,
        detail: x.detail?.slice(0, 200) ?? null,
      },
    });
    return row.id;
  } catch {
    return undefined;
  }
}

/** رد HTTP موحّد للرفض (عقد المنصة للـ402) */
export function billingDeniedResponse(outcome: AuthorizeOutcome): {
  status: number;
  body: Record<string, unknown>;
} {
  return {
    status: outcome.httpStatus ?? 403,
    body: {
      error: {
        code: outcome.httpStatus ?? 403,
        type: outcome.errorType ?? "billing_denied",
        messageAr: outcome.messageAr ?? "مرفوض",
      },
      quota: outcome.quota ?? undefined,
      balance: outcome.creditsBalance ?? undefined,
    },
  };
}
