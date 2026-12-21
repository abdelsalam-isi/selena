import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId, forwardCookie } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany, LIMITS } from "@/lib/selena/rate-limit";
import { reserveBillable, billingDeniedResponse, settleUsage } from "@/lib/selena/credits";
import { transcribe } from "@/lib/selena/tts";
import { classifyAudioError, primarySttError } from "@/lib/selena/audio-errors";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// POST — يقبل FormData (audio blob) أو JSON {audioBase64}
export async function POST(req: NextRequest) {
  // P0.6: التفريغ استهلاك مدفوع — كان بلا auth خالص
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const v = rateLimit(`asr:${rateKey(req, uid)}`, LIMITS.transcribe.limit, LIMITS.transcribe.windowMs);
  if (!v.ok) return tooMany(v);
  const ct = req.headers.get("content-type") ?? "";
  let b64 = "";
  let mime = "audio/webm";
  if (ct.includes("multipart/form-data")) {
    const fd = await req.formData().catch(() => null);
    const file = fd?.get("audio") ?? fd?.get("file");
    if (file instanceof File) {
      mime = file.type || "audio/webm";
      const buf = Buffer.from(await file.arrayBuffer());
      if (buf.length > 14 * 1024 * 1024) {
        return NextResponse.json({ error: { code: 413, message: "التسجيل كبير أوي" } }, { status: 413 });
      }
      b64 = buf.toString("base64");
    }
  } else {
    const body = await req.json().catch(() => ({}));
    b64 = String(body.audioBase64 ?? "");
    if (typeof body.mime === "string") mime = body.mime;
  }
  if (!b64) {
    return NextResponse.json({ error: { code: 400, message: "مفيش صوت في الطلب" } }, { status: 400 });
  }
  // FIX-C2: التفريغ = فعل خاضع للفوترة (asr — حصة محلية عدّاد أدمني)
  // بعد التحقق من المدخلات وقبل نداء المزود — 429 عند استنفاد الحصة
  const reserve = await reserveBillable({ user, req, action: "asr", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  const startedAt = Date.now();
  try {
    const cookie = forwardCookie(req);
    const text = await transcribe(b64, mime, cookie);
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
    // PROMPT3-FINAL — خطأ مصنّف بدل 502 عامة (كما في مسار TTS).
    // POST-LIVEFIX3 — التصنيف على خطأ المزود الأول الفعلي، لا على
    // النص المجمّع (الذي قد يحمل 429 لمزود لاحق فيُضلّل التصنيف)؛
    // أما detail فيحمل السلسلة كاملة.
    const sttAttempts = (err as { sttAttempts?: import("@/lib/selena/audio-errors").SttAttempt[] })?.sttAttempts;
    const primaryErr = sttAttempts ? primarySttError(sttAttempts) : null;
    const classified = classifyAudioError(primaryErr ? new Error(primaryErr) : err);
    return NextResponse.json(
      {
        error: {
          code: 502,
          message: classified.messageAr,
          kind: classified.kind,
          // POST-LIVEFIX3: 600 لا 200 — خطأ STT النهائي الآن يحمل
          // كل المزودين، وتقطيعه عند 200 كان سيقصّ ذيل السلسلة.
          detail: ((err as Error).message ?? "التفريغ فشل").slice(0, 600),
        },
      },
      { status: 502 }
    );
  }
}
