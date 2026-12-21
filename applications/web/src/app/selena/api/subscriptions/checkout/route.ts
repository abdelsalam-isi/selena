import { NextRequest, NextResponse } from "next/server";
import { resolveUser, setDevPlan } from "@/lib/selena/auth";
import { gatewayCall } from "@/lib/selena/gateway";
import { isProdBackend } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";

// POST — الاشتراك في باقة (أمر المالك: «بتفتح ليه الاشتراكات انه يشترك»)
// الإنتاج: نداء الدفع الحقيقي على الداشبورد → رابط الدفع.
// السندبوكس: ترقية حقيقية للجلسة (الباقة تتغير والتشكيلة تتفتح فعلًا —
// اختبار حقيقي للربط بدل رسالة «ده شكل تجريبي»).
export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { planId?: string };
  const planId = String(body.planId ?? "").trim();
  if (!planId) {
    return NextResponse.json({ error: { code: 400, message: "اختر باقة الأول" } }, { status: 400 });
  }
  // تحقق من صحة الباقة (إصلاح Ultra V27): القبول بالباقات المعروفة
  // فقط — ورسالة عربية واضحة بدل «الاشتراك غير متاح» الغامضة
  // IMPL-A1 (2026-10-18): أُضيف «max» (كان ساقطة → 400 لمشتري ماكس)
  const KNOWN_PLANS = new Set(["plus", "pro", "max", "ultra", "boss", "team"]);
  if (!KNOWN_PLANS.has(planId)) {
    return NextResponse.json(
      {
        error: {
          code: 400,
          message: `الباقة «${planId}» مش من باقات المنصة — المتاح: بلس / برو / ماكس / ألترا / بوس / الفريق`,
        },
      },
      { status: 400 }
    );
  }

  if (!isProdBackend()) {
    // معاينة — ترقية فعلية في جلسة السندبوكس (الباقة تتغير والتشكيلة تتفتح)
    await setDevPlan(planId);
    return NextResponse.json({
      ok: true,
      mode: "preview",
      plan: planId,
      messageAr: `تم تفعيل باقة ${planId} في جلسة المعاينة — التشكيلة والمميزات اتفتحت فعلًا.`,
    });
  }

  // الإنتاج — الدفع الحقيقي (BILLMAN-1: نداء مباشر لـ selena-billing على
  // :8087 — المسارات عنده على الجذر؛ :8000 مش بيوصل لخدمة الدفع)
  // IMPL-A1 (2026-10-18): اتشال بلوك مطابقة الكتالوج عبر /direct/plans —
  // المسار ده مش موجود في selena-billing أصلًا (كان بيفشل دايمًا ويُبتلع
  // بصمت = نداء ميت في كل طلب). الـID بيتساب زي ما هو والخدمة نفسها
  // بترجع خطأها الحقيقي (plan_not_found) لو الباقة مش في الكتالوج.
  const cookie = req.headers.get("cookie") ?? "";
  const billingPlanId = planId;
  try {
    const res = await gatewayCall(
      "billing",
      "/direct/order",
      "POST",
      { planId: billingPlanId, cycle: "monthly" },
      undefined,
      cookie
    );
    const data = (res.data ?? {}) as Record<string, unknown>;
    const paymentUrl =
      typeof data.checkoutUrl === "string" ? data.checkoutUrl :
      typeof data.paymentUrl === "string" ? data.paymentUrl :
      typeof data.url === "string" ? data.url :
      typeof data.checkout_url === "string" ? data.checkout_url : null;
    if (res.ok && paymentUrl) {
      return NextResponse.json({ ok: true, mode: "prod", plan: planId, paymentUrl });
    }
    // الخطأ الحقيقي من خدمة الدفع — بيوصل زي ما هو (بدل رسالة غامضة)
    const errMsg =
      typeof data.error === "string" ? data.error :
      typeof (data.error as Record<string, unknown>)?.message === "string" ? String((data.error as Record<string, unknown>).message) :
      typeof data.message === "string" ? data.message : null;
    return NextResponse.json(
      {
        error: {
          code: 502,
          message: errMsg ? `خدمة الدفع رفضت: ${errMsg.slice(0, 200)}` : "تعذر بدء الدفع — جرّب تاني أو كمّل بالتحويل اليدوي (وصل الدفع)",
        },
      },
      { status: 502 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "تعذر الوصول لخدمة الدفع — كمّل بالتحويل اليدوي (وصل الدفع)" } },
      { status: 502 }
    );
  }
}
