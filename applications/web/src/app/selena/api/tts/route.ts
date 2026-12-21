import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany, LIMITS } from "@/lib/selena/rate-limit";
import { reserveBillable, billingDeniedResponse, settleUsage } from "@/lib/selena/credits";
import { ttsSpeak } from "@/lib/selena/tts";
import { getUserVoiceList } from "@/lib/selena/voices";
import { classifyAudioError } from "@/lib/selena/audio-errors";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// POST — نطق نص بصوت (زرار السبيكر تحت الرسائل + أي معاينة):
// V36-3 HERMES-FIRST: الصوت بيتنفّذ عبر هرمس POST /api/audio/speak لما
// يكون من كتالوج هرمس (edge) — والفولباك (OpenRouter المثبت → Gemini →
// معاينة) بملاحظة engine/noteAr صادقة في الرد.
// V28: لو مفيش voice في الطلب → صوت المستخدم الشخصي من الإعدادات
// (voice.user.<uid>) → لو مفيش → افتراضي المنصة من الكتالوج الموحد.
export async function POST(req: NextRequest) {
  // P0.6: مفيش TTS مدفوع للمجهول — auth + rate limit قبل أي نداء مزود
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const v = rateLimit(`tts:${rateKey(req, uid)}`, LIMITS.tts.limit, LIMITS.tts.windowMs);
  if (!v.ok) return tooMany(v);
  const body = await req.json().catch(() => ({}));
  const text = String(body.text ?? "").trim();
  if (!text) {
    return NextResponse.json({ error: { code: 400, message: "النص مطلوب" } }, { status: 400 });
  }
  // DAILY-TOKEN: النطق يُخصم من الميزانية اليومية المشتركة —
  // 800 حرف ≈ دقيقة، والدقيقة = 30,000 توكن (RATIONING — المسار
  // الافتراضي edge بتكلفة حدّية ~0$؛ انظر daily-tokens.ts).
  // 429 عند نفاد الميزانية. units هنا توكنات، لا دقائق.
  const ttsMinutes = Math.max(1, Math.ceil(text.length / 800));
  const { ttsTokensForMinutes } = await import("@/lib/selena/daily-tokens");
  const reserve = await reserveBillable({ user, req, action: "tts", n: 1, units: ttsTokensForMinutes(ttsMinutes) });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  const startedAt = Date.now();
  let voice = String(body.voice ?? "").slice(0, 60);
  if (!voice || voice === "default") {
    const uid = user.authenticated ? ownerFilterUserId(user) : null;
    if (uid) {
      try {
        const row = await db.setting.findUnique({
          where: { key: `voice.user.${String(uid).replace(/[^a-zA-Z0-9_-]/g, "")}` },
        });
        const parsed = row?.value ? (JSON.parse(row.value) as { ttsVoice?: string }) : null;
        if (parsed?.ttsVoice) voice = parsed.ttsVoice;
      } catch { /* fallback للافتراضي */ }
    }
  }
  if (!voice) {
    // V36-3: افتراضي المنصة من الكتالوج الموحد (هرمس أولًا) — نفس
    // القايمة اللي المستخدم شايفها في إعدادات الصوت. آخر حاجة "tongtong"
    // (توافق المعاينة القديمة) لو مفيش كتالوج خالص.
    const list = await getUserVoiceList(req.headers.get("cookie") ?? "").catch(() => null);
    voice = list?.defaultVoice ?? list?.voices[0]?.id ?? "tongtong";
  }
  const cookie = req.headers.get("cookie") ?? "";
  try {
    const spoken = await ttsSpeak(text, voice, cookie);
    // النجاح بيفضل executed بلا تسوية — زي image-gen المرجع: صف
    // executed هو وحدة العدّ في الحصة المحلية (localQuotaUsed بيعد
    // executed|failed) — التسوية لـ succeeded كانت هتشيل الصف من
    // العدّاد فالحصة تفضل قابلة للفرض (متحقق فعليًا: 429 عند الحد).
    // LAST100-TTS (2026-10-31): حقل voice = الصوت المطلوب (كما كان —
    // لا يُغيَّر معناه صامتًا حتى لا ينكسر مستدعٍ يعتمد عليه)، و
    // actualVoice = الصوت اللي اتنطق فعلًا من ttsSpeak. قبل الإصلاح
    // كان الرد يقول voice=tongtong بينما النطق الفعلي Aoede على
    // Gemini (مثبت من geminiVoiceName: tongtong ليست من أصوات Gemini
    // الجاهزة → Aoede، وnoteAr وحده كان يصرّح بالبديل).
    return NextResponse.json({
      audioBase64: spoken.buf.toString("base64"),
      mime: spoken.mime,
      voice,
      actualVoice: spoken.actualVoice ?? voice,
      engine: spoken.engine, // V36-3 — أمانة المصدر (hermes/openrouter/gemini/preview)
      ...(spoken.noteAr ? { noteAr: spoken.noteAr } : {}),
    });
  } catch (err) {
    // التسوية: فشل المزود — بيتسجل بصدق (الخصم من المنصة غير قابل
    // للاسترجاع عبر REST — نفس سلوك مسار الشات بالمنصة)
    await settleUsage(reserve.usageId, "failed", {
      errorClass: (err as Error).name?.slice(0, 80),
      latencyMs: Date.now() - startedAt,
    });
    // PROMPT3-FINAL — خطأ مصنّف بدل 502 عامة: النوع (kind) + رسالة
    // عربية مميزة لكل نوع، والرسالة الأصلية في detail للتشخيص.
    // (التوجيه واختيار الصوت والكود 502 لم يتغيروا.)
    const classified = classifyAudioError(err);
    return NextResponse.json(
      {
        error: {
          code: 502,
          message: classified.messageAr,
          kind: classified.kind,
          detail: ((err as Error).message ?? "النطق فشل").slice(0, 200),
        },
      },
      { status: 502 }
    );
  }
}
