import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// ─── باقات المعاينة ───
const DEMO_PLANS = [
  { id: "free", nameAr: "المجانية", priceAr: "٠ ج.م / شهريًا", featuresAr: ["التدوير الذكي للموديلات", "محادثات غير محدودة", "الوضع الحي (صوت)", "بحث ومتصفح"], current: true },
  { id: "plus", nameAr: "بلس", priceAr: "٩٩ ج.م / شهريًا", featuresAr: ["تشكيلة الموديلات المدفوعة", "مهام سوارم موسّعة", "مكتبة أكبر", "أولوية في الذروة"], current: false },
  { id: "pro", nameAr: "برو", priceAr: "١٩٩ ج.م / شهريًا", featuresAr: ["كل ميزات بلس", "مهام متوازية أكتر", "استوديو الوسائط الكامل", "دعم أولوية"], current: false },
  { id: "ultra", nameAr: "ألترا", priceAr: "٣٩٩ ج.م / شهريًا", featuresAr: ["كل القدرات مفتوحة", "أقصى حدود استخدام", "MoA كامل بشات الشغل", "دعم مباشر"], current: false },
];

const PLAN_LABELS: Record<string, string> = {
  free: "المجانية",
  plus: "بلس",
  pro: "برو",
  ultra: "ألترا",
  boss: "بوس",
  team: "الفريق",
};

// GET — باقات الاشتراك + حالة المستخدم الحالية
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  const plan = user.plan ?? "free";

  if (!isProdBackend()) {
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
      plans: DEMO_PLANS.map((p) => ({ ...p, current: p.id === plan })),
    });
  }

  const cookie = req.headers.get("cookie") ?? "";
  // V34 — الباقات الحقيقية من خدمة الفوترة نفسها (/plans/public —
  // متاح لكل المستخدمين بدون كوكي أدمن). قبل كده المسار كان بينادي
  // /api/admin/plans (أدمن-بوابة) → كل مستخدم عادي كان بيشوف باقات
  // ديمو بأسعار غلط (٩٩/١٩٩/٣٩٩ ج.م) مش أسعار الفوترة الحقيقية ($2/$4).
  // الداشبورد الأدمن بيتجرب بعدها كخط تانية، والديمو آخر حاجة معلنة.
  let plans = DEMO_PLANS.map((p) => ({ ...p, current: p.id === plan }));
  let source: "demo" | "platform" = "demo";
  try {
    const res = await gatewayCall("billing", "/plans/public", "GET");
    if (res.ok && res.data && typeof res.data === "object" && !Array.isArray(res.data)) {
      const d = res.data as Record<string, unknown>;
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
        }));
      if (mapped.length) {
        plans = mapped;
        source = "platform";
      }
    }
  } catch { /* نكمل بمحاولة الداشبورد تحت */ }
  if (source === "demo") {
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
  });
}
