import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany, LIMITS } from "@/lib/selena/rate-limit";
import { reserveBillable, billingDeniedResponse, settleUsage } from "@/lib/selena/credits";
import { dailyAllow, dailyCapFor, planDenied } from "@/lib/selena/plan-limits";
import { generateImage } from "@/lib/selena/llm";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const SIZES = new Set(["1024x1024", "1344x768", "768x1344", "864x1152", "1152x864", "1440x720", "720x1440"]);

// POST — توليد صورة (Gemini image model في الإنتاج — إصلاح server error)
export async function POST(req: NextRequest) {
  // P0.6: توليد الصور استهلاك مدفوع — auth + rate limit قبل المزود
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const v = rateLimit(`img:${rateKey(req, uid)}`, LIMITS.imageGen.limit, LIMITS.imageGen.windowMs);
  if (!v.ok) return tooMany(v);
  // PLAN-LIMITS (أمر المالك 2026-10-07): حد توليد الصور اليومي حسب الباقة
  // (برو ممنوع · ماكس ١/يوم · ألترا ٤/يوم) — free/مجهور مالوش سقف معلن.
  const imgCap = dailyCapFor(user.plan, "imageGenPerDay");
  const imgGate = dailyAllow(uid, "imagegen", imgCap);
  if (!imgGate.ok) return planDenied("توليد الصور", imgCap, user.plan);
  const body = await req.json().catch(() => ({}));
  const prompt = String(body.prompt ?? "").trim();
  if (!prompt) {
    return NextResponse.json({ error: { code: 400, message: "وصف الصورة مطلوب" } }, { status: 400 });
  }
  // FIX-C: توليد الصور = فعل خاضع للفوترة (image يومي بمحرك المنصة)
  // قبل نداء المزود — 429 عند استنفاد الحصة
  const reserve = await reserveBillable({ user, req, action: "image", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  const startedAt = Date.now();
  const size = SIZES.has(String(body.size)) ? String(body.size) : "1024x1024";
  const cookie = req.headers.get("cookie") ?? "";
  try {
    const img = await generateImage(prompt.slice(0, 2000), size, cookie);
    // احفظها في مكتبة المستخدم تلقائيًا (V27 — مربوطة بحسابه مع العزل)
    await db.libraryItem
      .create({
        data: {
          userId: uid,
          origin: "generated",
          type: "image",
          name: prompt.slice(0, 60) || "صورة مولّدة",
          mime: img.mime,
          size: Math.ceil((img.base64.length * 3) / 4),
          dataBase64: img.base64,
          meta: JSON.stringify({ provider: img.provider, size }),
        },
      })
      .catch(() => undefined);
    return NextResponse.json({ imageBase64: img.base64, mime: img.mime, provider: img.provider });
  } catch (err) {
    // التسوية: فشل المزود — بيتسجل بصدق (الخصم من المنصة غير قابل
    // للاسترجاع عبر REST — نفس سلوك مسار الشات بالمنصة)
    await settleUsage(reserve.usageId, "failed", {
      errorClass: (err as Error).name?.slice(0, 80),
      latencyMs: Date.now() - startedAt,
    });
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "توليد الصورة فشل — جرّب وصف مختلف" } },
      { status: 502 }
    );
  }
}
