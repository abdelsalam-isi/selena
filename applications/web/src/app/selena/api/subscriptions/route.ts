import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// PLANS: باقات المعاينة = نفس القيم الحقيقية من plans.ts (لا سعر
// ديمو — القرار 4 + التصميم §ب-10: Max حقيقية بـ 450 ج.م، والمعاينة
// تعرض الأسعار الحقيقية مع شارة معاينة). لا "غير محدود" في أي نص
// (التصميم §ب-1/3). مسار الإنتاج أدناه لم يتغير: فشل المصدريْن
// الحقيقيين = قائمة فارغة + source "unavailable" (أبدًا ديمو).
import { PLANS, OFFER_50, isOffer50Active, offer50PriceEgp, type PlanId } from "@/lib/selena/plans";
const arDigits = (n: number) => String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
// DAILY-TOKEN v2: ميزانية يومية مشتركة تتجدد 00:00 بتوقيت القاهرة
// وتُرحَّل حتى 3× اليومية. "شهريًا" هنا فترة اشتراك/فوترة فقط —
// الاستهلاك يومي + ترحيل. الأرقام: توكنات الميزانية + أدوار
// قياسية تقريبية (2000 دخل + 500 خرج على DeepSeek = 10,000 توكن/دور).
const DEMO_PLANS = (Object.values(PLANS)).map((d) => ({
  id: d.id,
  nameAr: d.id === "free" ? "المجانية" : d.nameAr,
  priceAr: `${arDigits(d.priceEgp)} ج.م / شهريًا (اشتراك — الاستهلاك يتجدد يوميًا)`,
  featuresAr:
    d.id === "free"
      ? ["٣٠٠ ألف توكن ميزانية يومية (نحو ٣٠ محادثة قياسية)", "غير المستهلَك يُرحَّل لرصيدك حتى ٩٠٠ ألف توكن — تتجدد 00:00 بتوقيت القاهرة", "محاضرة فيديو حتى ٥ دقائق بسعر ٢٥٠ ألف توكن", "٣ مهام مجدولة نشطة"]
      : d.id === "pro"
        ? ["٣ ملايين توكن ميزانية يومية (نحو ٣٠٠ محادثة قياسية)", "غير المستهلَك يُرحَّل لرصيدك حتى ٩ ملايين توكن — تتجدد 00:00 بتوقيت القاهرة", "محاضرة فيديو حتى ١٠ دقائق بسعر ٥٠٠ ألف توكن", "١٠ مهام مجدولة نشطة"]
        : d.id === "max"
          ? ["٩ ملايين توكن ميزانية يومية (نحو ٩٠٠ محادثة قياسية)", "غير المستهلَك يُرحَّل لرصيدك حتى ٢٧ مليون توكن — تتجدد 00:00 بتوقيت القاهرة", "WhatsApp", "محاضرة فيديو حتى ٢٠ دقيقة بسعر مليون توكن"]
          : ["٢٧ مليون توكن ميزانية يومية (نحو ٢٧٠٠ محادثة قياسية)", "غير المستهلَك يُرحَّل لرصيدك حتى ٨١ مليون توكن — تتجدد 00:00 بتوقيت القاهرة", "أعلى سقوف للاستخدام الثقيل", "مفتاح API واحد"],
  current: false,
}));

const PLAN_LABELS: Record<string, string> = {
  free: "المجانية",
  plus: "بلس",
  pro: "برو",
  max: "ماكس", // AUDIT-C: كانت غائبة — مستخدم ماكس كان يرى "max" خامًا
  ultra: "ألترا",
  boss: "بوس",
  team: "الفريق",
};

// GET — باقات الاشتراك + حالة المستخدم الحالية
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  const plan = user.plan ?? "free";

  if (!isProdBackend()) {
    // OFFER-50 — المعاينة تعرض نفس الخصم (من plans.ts المحلي)؛ العدّاد
    // الحقيقي (claimed/remaining) ملك selena-billing في الإنتاج فقط،
    // فالمعاينة تعرض claimed/remaining بقيمة null (بلا عدّاد وهمي).
    const demoOfferActive = isOffer50Active();
    const demoPlans = DEMO_PLANS.map((p) => {
      const disc = demoOfferActive ? offer50PriceEgp(p.id as PlanId) : null;
      if (disc == null) return { ...p, current: p.id === plan };
      return {
        ...p,
        current: p.id === plan,
        priceAr: `${arDigits(disc)} ج.م / شهريًا (اشتراك — الاستهلاك يتجدد يوميًا)`,
        originalPriceAr: p.priceAr,
        offerPriceEgp: disc,
      };
    });
    return NextResponse.json({
      preview: true,
      // FIX-B3: مصدر الباقات معلّن بصدق — السندبوكس بيعرض باقات تجريبية
      source: "demo",
      plan,
      planLabelAr: PLAN_LABELS[plan] ?? plan,
      paying: user.paying,
      credits: user.credits ?? null,
      usesLeft: user.usesLeft ?? null,
      dailyLeft: user.dailyLeft ?? null,
      plans: demoPlans,
      offer: {
        id: OFFER_50.id,
        active: demoOfferActive,
        windowActive: demoOfferActive,
        discountPct: OFFER_50.discountPct,
        cap: OFFER_50.cap,
        claimed: null,
        remaining: null,
        endsAt: OFFER_50.endsAtIso,
        endsAtAr: OFFER_50.endsAtAr,
        reason: demoOfferActive ? null : "expired",
      },
    });
  }

  const cookie = req.headers.get("cookie") ?? "";
  // V34 — الباقات الحقيقية من خدمة الفوترة نفسها (/plans/public —
  // متاح لكل المستخدمين بدون كوكي أدمن). قبل كده المسار كان بينادي
  // /api/admin/plans (أدمن-بوابة) → كل مستخدم عادي كان بيشوف باقات
  // ديمو بأسعار غلط (٩٩/١٩٩/٣٩٩ ج.م) مش أسعار الفوترة الحقيقية ($2/$4).
  // الداشبورد الأدمن بيتجرب بعدها كخط تانية.
  // SIDEBAR-AUDIT (2026-11-01، أمر المالك: لا بيانات وهمية): لو فشل
  // المصدران الحقيقيان معًا، المسار يعيد قائمة فارغة + source
  // "unavailable" (حالة فراغ صادقة) بدل باقات الديمو القديمة — الديمو
  // باقٍ فقط في مسار المعاينة (غير الإنتاج) مع شارة معلنة.
  let plans: { id: string; nameAr: string; priceAr: string; featuresAr: string[]; current: boolean; originalPriceAr?: string | null; offerPriceEgp?: number | null }[] = [];
  let source: "demo" | "platform" | "unavailable" = "unavailable";
  // OFFER-50 — ملخص العرض من الفوترة (مالكة العدّاد)؛ يمرّر للصفحة كما هو.
  let offer: Record<string, unknown> | null = null;
  try {
    const res = await gatewayCall("billing", "/plans/public", "GET");
    if (res.ok && res.data && typeof res.data === "object" && !Array.isArray(res.data)) {
      const d = res.data as Record<string, unknown>;
      if (d.offer && typeof d.offer === "object" && !Array.isArray(d.offer)) {
        offer = d.offer as Record<string, unknown>;
      }
      const rows = (Array.isArray(d.plans) ? d.plans : Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : []) as Record<string, unknown>[];
      const mapped = rows
        .filter((r) => r && (r.id || r.name || r.nameAr))
        .slice(0, 8)
        .map((r) => ({
          id: String(r.id ?? r.slug ?? r.name ?? ""),
          nameAr: String(r.nameAr ?? r.name_ar ?? r.title ?? r.name ?? "باقة"),
          // أمر المالك 2026-10-19: اشتراكات شهرية بس — مفيش عرض سنوي نهائيًا
          priceAr: String(r.priceAr ?? r.price_ar ?? r.priceMonthly ?? r.price ?? "—"),
          featuresAr: Array.isArray(r.featuresAr)
            ? r.featuresAr.map(String).slice(0, 20)
            : Array.isArray(r.features) ? r.features.map(String).slice(0, 20) : [],
          current: String(r.id ?? r.name ?? "") === plan,
          // OFFER-50 — السعر الأصلي قبل الخصم (من /plans/public)؛ بدونه
          // الصفحة تعرض السعر كما هو بلا شارة خصم.
          originalPriceAr: typeof r.priceMonthlyOriginal === "string" ? r.priceMonthlyOriginal : null,
          offerPriceEgp: typeof r.offerPriceEgp === "number" ? r.offerPriceEgp : null,
        }));
      if (mapped.length) {
        plans = mapped;
        source = "platform";
      }
    }
  } catch { /* نكمل بمحاولة الداشبورد تحت */ }
  // SIDEBAR-AUDIT-FIX-2 — شرط الرجوع للداشبورد كان «demo» فأصبح
  // ميتًا بعد تغيير القيمة الابتدائية إلى «unavailable» (إصلاح
  // §12): مصدر الداشبورد الثاني لم يكن يُجرَّب أبدًا. الشرط الصحيح
  // هو «unavailable» (الفوترة لم تُنتج باقات) — فيُجرَّب الداشبورد،
  // وإن فشل هو أيضًا تُعاد القائمة الفارغة الصادقة.
  if (source === "unavailable") {
    try {
      const res = await gatewayCall("dashboard", "/api/admin/plans", "GET", undefined, undefined, cookie);
      if (res.ok && Array.isArray(res.data)) {
        const rows = res.data as Record<string, unknown>[];
        const mapped = rows
          .filter((r) => r && (r.id || r.name))
          .slice(0, 8)
          .map((r) => ({
            id: String(r.id ?? r.slug ?? r.name ?? ""),
            nameAr: String(r.name_ar ?? r.nameAr ?? r.title ?? r.name ?? "باقة"),
            priceAr: String(r.price ?? r.price_ar ?? r.priceAr ?? "—"),
            featuresAr: Array.isArray(r.features) ? r.features.map(String).slice(0, 20) : [],
            current: String(r.id ?? r.name ?? "") === plan,
          }));
        if (mapped.length) {
          plans = mapped;
          source = "platform";
        }
      }
    } catch { /* fallback demo — معلن بصدق تحت */ }
  }

  return NextResponse.json({
    preview: false,
    source,
    plan,
    planLabelAr: PLAN_LABELS[plan] ?? plan,
    paying: user.paying,
    credits: user.credits ?? null,
    usesLeft: user.usesLeft ?? null,
    dailyLeft: user.dailyLeft ?? null,
    plans,
    // OFFER-50 — null لو الفوترة لم تُرجع ملخصًا (مسار الداشبورد الاحتياطي
    // بلا عرض — لا نعرض عرضًا بلا عدّاد حقيقي).
    offer,
  });
}
