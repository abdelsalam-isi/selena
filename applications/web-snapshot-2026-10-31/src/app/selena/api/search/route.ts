import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany, LIMITS } from "@/lib/selena/rate-limit";
import { reserveBillable, billingDeniedResponse, settleUsage } from "@/lib/selena/credits";
import { webSearch } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  // P0.6: البحث استهلاك حقيقي — auth + rate limit
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const v = rateLimit(`web:${rateKey(req, uid)}`, LIMITS.web.limit, LIMITS.web.windowMs);
  if (!v.ok) return tooMany(v);
  const body = await req.json().catch(() => ({}));
  const query = String(body.query ?? "").trim();
  if (!query) {
    return NextResponse.json({ error: { code: 400, message: "كلمات البحث مطلوبة" } }, { status: 400 });
  }
  // FIX-C2: البحث = فعل خاضع للفوترة (search — حصة محلية عدّاد أدمني)
  // بعد التحقق من المدخلات وقبل نداء المزود — 429 عند استنفاد الحصة
  const reserve = await reserveBillable({ user, req, action: "search", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  const startedAt = Date.now();
  const num = Math.min(Math.max(Number(body.num) || 6, 4), 10);
  try {
    const results = await webSearch(query.slice(0, 400), num);
    // النجاح بيفضل executed بلا تسوية — زي image-gen المرجع: صف
    // executed هو وحدة العدّ في الحصة المحلية (localQuotaUsed بيعد
    // executed|failed) — التسوية لـ succeeded كانت هتشيل الصف من
    // العدّاد فالحصة تفضل قابلة للفرض (متحقق فعليًا: 429 عند الحد).
    return NextResponse.json({ results });
  } catch (err) {
    // التسوية: فشل المزود — بيتسجل بصدق (الخصم من المنصة غير قابل
    // للاسترجاع عبر REST — نفس سلوك مسار الشات بالمنصة)
    await settleUsage(reserve.usageId, "failed", {
      errorClass: (err as Error).name?.slice(0, 80),
      latencyMs: Date.now() - startedAt,
    });
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "البحث فشل — جرّب تاني" } },
      { status: 502 }
    );
  }
}
