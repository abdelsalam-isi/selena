import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany } from "@/lib/selena/rate-limit";
import { signLiveToken, liveTokenSecret, LIVE_TOKEN_TTL_MS } from "@/lib/selena/live-auth";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// GET /selena/api/live/token — نقطة 19 (أمر المالك): تذكرة موقّعة
// قصيرة العمر للمحرك الحي (selena-live). المستخدم المسجّل بس بياخد
// تذكرة، والتذكرة بتحمل هويته (userId) موقّعة HMAC — المحرك الحي
// بيتحقق منها وقت فتح الـsocket وبيربط كل commit بالهوية دي.
// بدون جلسة = 401. السر ناقص = 503 بصدق (مش تذكرة ضعيفة).
// ═══════════════════════════════════════════════════════════════════
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const v = rateLimit(`live-token:${rateKey(req, uid)}`, 30, 300_000);
  if (!v.ok) return tooMany(v);
  // ═══ FIX-C + نقطة ١٩: الوضع الحي = فعل خاضع للفوترة ═══
  // البوابة قبل أي تنفيذ مدفوع: entitlement (الباقة) → credits
  // (رصيد > 0 وإلا 402 credits_exhausted قبل أي صوت مدفوع) → حصة
  // live_voice المحلية (عدّاد أدمني قابل للتعديل). كل ده قبل إصدار
  // التذكرة — مفيش صوت مدفوع بدون الثلاثة.
  const { reserveBillable, billingDeniedResponse } = await import("@/lib/selena/credits");
  const reserve = await reserveBillable({ user, req, action: "live_voice", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  if (!liveTokenSecret()) {
    return NextResponse.json(
      { error: { code: 503, message: "محرك الوضع الحي غير مضبوط على السيرفر (SELENA_LIVE_TOKEN_SECRET ناقص)" } },
      { status: 503 }
    );
  }
  const exp = Date.now() + LIVE_TOKEN_TTL_MS;
  // LIVE-TRIAL-1MIN (أمر المالك 2026-11-07): علامة التجربة للعميل
  // ليقطع جلسة المحرك عند 60ث. سقف 0 ⟺ تجربة (لا سكّ ناجح آخر ممكن
  // لمستخدم سقفه 0). التذكرة نفسها قصيرة العمر أصلًا (LIVE_TOKEN_TTL_MS).
  const { isLiveTrialPlan } = await import("@/lib/selena/plan-quota");
  const { LIVE_TRIAL_SESSION_SECONDS } = await import("@/lib/selena/plans");
  const trialMinute = await isLiveTrialPlan(String(uid), user.plan);
  const trialFields = trialMinute
    ? { trialMinute: true, liveSessionSeconds: LIVE_TRIAL_SESSION_SECONDS }
    : {};
  return NextResponse.json(
    { token: signLiveToken(String(uid), exp), userId: String(uid), expiresInMs: LIVE_TOKEN_TTL_MS, ...trialFields },
    { headers: { "Cache-Control": "no-store" } }
  );
}
