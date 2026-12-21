import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany, LIMITS } from "@/lib/selena/rate-limit";
import { reserveBillable, billingDeniedResponse, settleUsage } from "@/lib/selena/credits";
import { webRead } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST — المتصفح: فتح رابط وقراءة محتواه (من السيرفر — الإصلاح)
export async function POST(req: NextRequest) {
  // P0.6: قراءة الويب استهلاك حقيقي — auth + rate limit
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
  const url = String(body.url ?? "").trim();
  if (!/^https?:\/\//.test(url)) {
    return NextResponse.json({ error: { code: 400, message: "الرابط لازم يبدأ بـ http(s)" } }, { status: 400 });
  }
  // FIX-C2: قراءة الويب = فعل خاضع للفوترة (web_read — حصة محلية عدّاد
  // أدمني) بعد التحقق من المدخلات وقبل أي فتح رابط — 429 عند الاستنفاد
  const reserve = await reserveBillable({ user, req, action: "web_read", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  const startedAt = Date.now();
  try {
    const page = await webRead(url.slice(0, 800));
    // النجاح بيفضل executed بلا تسوية — زي image-gen المرجع: صف
    // executed هو وحدة العدّ في الحصة المحلية (localQuotaUsed بيعد
    // executed|failed) — التسوية لـ succeeded كانت هتشيل الصف من
    // العدّاد فالحصة تفضل قابلة للفرض (متحقق فعليًا: 429 عند الحد).
    return NextResponse.json(page);
  } catch (err) {
    // التسوية: فشل فتح الصفحة — بيتسجل بصدق للاسترداد اليدوي/المراجعة
    await settleUsage(reserve.usageId, "failed", {
      errorClass: (err as Error).name?.slice(0, 80),
      latencyMs: Date.now() - startedAt,
    });
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "مش قادرة أفتح الصفحة دي" } },
      { status: 502 }
    );
  }
}
