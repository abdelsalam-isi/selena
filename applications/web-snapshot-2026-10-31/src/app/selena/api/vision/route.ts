import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany, LIMITS } from "@/lib/selena/rate-limit";
import { reserveBillable, billingDeniedResponse, settleUsage } from "@/lib/selena/credits";
import { visionText } from "@/lib/selena/tts";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  // P0.6: الرؤية استهلاك مدفوع — auth + rate limit
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const v = rateLimit(`vision:${rateKey(req, uid)}`, LIMITS.vision.limit, LIMITS.vision.windowMs);
  if (!v.ok) return tooMany(v);
  const body = await req.json().catch(() => ({}));
  const b64 = String(body.imageBase64 ?? "").replace(/^data:[^,]+,/, "");
  if (!b64) {
    return NextResponse.json({ error: { code: 400, message: "الصورة مطلوبة" } }, { status: 400 });
  }
  if (b64.length > 12 * 1024 * 1024) {
    return NextResponse.json({ error: { code: 413, message: "الصورة كبيرة أوي" } }, { status: 413 });
  }
  const question =
    typeof body.question === "string" && body.question.trim()
      ? body.question.trim().slice(0, 1000)
      : "وصف الصورة دي بالتفصيل بالعربي.";
  // FIX-C2: الرؤية = فعل خاضع للفوترة (vision — حصة محلية عدّاد أدمني)
  // بعد التحقق من المدخلات وقبل نداء المزود — 429 عند استنفاد الحصة
  const reserve = await reserveBillable({ user, req, action: "vision", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  const startedAt = Date.now();
  try {
    const text = await visionText(b64, question);
    // النجاح بيفضل executed بلا تسوية — زي image-gen المرجع: صف
    // executed هو وحدة العدّ في الحصة المحلية (localQuotaUsed بيعد
    // executed|failed) — التسوية لـ succeeded كانت هتشيل الصف من
    // العدّاد فالحصة تفضل قابلة للفرض (متحقق فعليًا: 429 عند الحد).
    return NextResponse.json({ text });
  } catch (err) {
    // التسوية: فشل المزود — بيتسجل بصدق (الخصم من المنصة غير قابل
    // للاسترجاع عبر REST — نفس سلوك مسار الشات بالمنصة)
    await settleUsage(reserve.usageId, "failed", {
      errorClass: (err as Error).name?.slice(0, 80),
      latencyMs: Date.now() - startedAt,
    });
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "تحليل الصورة فشل" } },
      { status: 502 }
    );
  }
}
