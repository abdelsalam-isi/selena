import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany } from "@/lib/selena/rate-limit";
import { mintLiveEphemeralToken } from "@/lib/selena/gemini-live";

export const dynamic = "force-dynamic";

// ═══════════════════════════════════════════════════════════════════
// GET /selena/api/live/ephemeral — توكن Gemini Live مؤقت (candidate-only).
// المستخدم المسجّل فقط يأخذ توكنًا أحادي الاستخدام (uses=1، انتهاء
// 30 دقيقة، نافذة بدء جلسة 60 ثانية) مقفولًا بإعداد سيلينا (موديل +
// تعليمات + AUDIO فقط + بلا أدوات) — انظر gemini-live.ts.
// fail-closed: غير مسجّل = 401، مفتاح Gemini غير مهيأ = 503، فشل سكّ
// التوكن = 502 مع رسالة صادقة. المفتاح الرئيسي لا يُعاد ولا يُسجَّل
// أبدًا؛ التوكن نفسه لا يُسجَّل في أي سجل (يُعاد في جسم الرد فقط مع
// no-store). بوابة الفوترة live_voice نفسها المطبقة على مسار token
// القديم — لا صوت مدفوع بلا حجز.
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
  const v = rateLimit(`live-ephemeral:${rateKey(req, uid)}`, 20, 300_000);
  if (!v.ok) return tooMany(v);
  const { reserveBillable, billingDeniedResponse } = await import("@/lib/selena/credits");
  const reserve = await reserveBillable({ user, req, action: "live_voice", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  // LIVE-TRIAL-1MIN (أمر المالك 2026-11-07): سكّ التجربة يسكّ توكنًا
  // قصير العمر (60ث كلام + 30ث مهلة إعداد = 90ث) بدل 30 دقيقة،
  // ويعيد علامة للعميل ليقطع الجلسة عند 60ث. سقف 0 ⟺ تجربة: لا سكّ
  // ناجح آخر ممكن لمستخدم سقفه 0.
  const { isLiveTrialPlan } = await import("@/lib/selena/plan-quota");
  const { LIVE_TRIAL_SESSION_SECONDS } = await import("@/lib/selena/plans");
  const trialMinute = await isLiveTrialPlan(String(uid), user.plan);
  const trialFields = trialMinute
    ? { trialMinute: true, liveSessionSeconds: LIVE_TRIAL_SESSION_SECONDS }
    : {};
  if (!process.env.GEMINI_API_KEY) {
    return NextResponse.json(
      { error: { code: 503, message: "خدمة الصوت المباشر غير مضبوطة على السيرفر (GEMINI_API_KEY ناقص)" } },
      { status: 503 }
    );
  }
  try {
    const minted = await mintLiveEphemeralToken(
      process.env.GEMINI_API_KEY,
      trialMinute ? { trialSeconds: LIVE_TRIAL_SESSION_SECONDS + 30 } : undefined,
    );
    if (!minted) {
      return NextResponse.json(
        { error: { code: 502, message: "تعذر سكّ التوكن المؤقت من مزود الصوت — جرّب تاني" } },
        { status: 502 }
      );
    }
    return NextResponse.json({ ...minted, ...trialFields }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(
      { error: { code: 502, message: "تعذر سكّ التوكن المؤقت من مزود الصوت — جرّب تاني" } },
      { status: 502 }
    );
  }
}
