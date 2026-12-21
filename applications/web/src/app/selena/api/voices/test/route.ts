import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany, LIMITS } from "@/lib/selena/rate-limit";
import { reserveBillable, billingDeniedResponse, settleUsage } from "@/lib/selena/credits";
import { ttsSpeak, openrouterTtsWav, singWav, audioMime } from "@/lib/selena/tts";
import { classifyAudioError } from "@/lib/selena/audio-errors";
import { isHermesTtsProvider } from "@/lib/selena/voices";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// ═══════════════════════════════════════════════════════════════════
// POST /selena/api/voices/test — اختبار صوت/غناء من صفحة «معمل الصوت».
// كان ناقص خالص → الصفحة كانت بتاخد 404 وتبان عطلانة.
//
// kind="music" → singWav (؛ نظام الغناء المنفصل)
// غير كده       → نطق: مزود هرمس (edge/elevenlabs) عبر ttsSpeak،
//                  أو موديل OpenRouter عبر openrouterTtsWav.
// الرد: { audioBase64, mime, latencyMs, engine, noteAr? }
// ═══════════════════════════════════════════════════════════════════

const DEFAULT_TTS_TEXT = "أهلاً بيك في سيلينا — ده اختبار جودة الصوت.";
const DEFAULT_MUSIC_LYRICS = "سيلينا… بتشتغل وتنجز، ومعاك في كل خطوة";

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const v = rateLimit(`voicetest:${rateKey(req, uid)}`, LIMITS.tts.limit, LIMITS.tts.windowMs);
  if (!v.ok) return tooMany(v);

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const kind = body.kind === "music" ? "music" : "tts";
  const cookie = req.headers.get("cookie") ?? "";
  const startedAt = Date.now();

  // DAILY-TOKEN (القرار 9 محدّثًا): kind=tts يُخصم من الميزانية
  // اليومية المشتركة كما في /tts (دقائق × 30,000 توكن RATIONING).
  // kind=music يُخصم من نفس الميزانية المشتركة بمعدل تقنين ثابت
  // (150,000 توكن/اختبار — تكلفة الغناء غير مسعّرة في الكود،
  // فالمعدل تقنين معلن لا سعر تكلفة) ولا يستهلك حصة نطق منفصلة
  // لأن الحصص المنفصلة أُلغيت أصلًا. لا اختبار موسيقى مجاني.
  const isVoiceAdmin = user.role === "admin" || user.role === "superadmin";
  let reserve: Awaited<ReturnType<typeof reserveBillable>> | null = null;
  if (kind === "tts") {
    const testText = String(body.text ?? "").trim() || DEFAULT_TTS_TEXT;
    const testMinutes = Math.max(1, Math.ceil(testText.length / 800));
    const { ttsTokensForMinutes } = await import("@/lib/selena/daily-tokens");
    reserve = await reserveBillable({ user, req, action: "tts", n: 1, units: ttsTokensForMinutes(testMinutes) });
    if (!reserve.ok) {
      const denied = billingDeniedResponse(reserve);
      return NextResponse.json(denied.body, { status: denied.status });
    }
  } else if (!isVoiceAdmin) {
    const { resolveUserPlanId, reserveDailyBudget } = await import("@/lib/selena/plan-quota");
    const { MUSIC_GENERATION_BUDGET_TOKENS } = await import("@/lib/selena/daily-tokens");
    const effPlan = await resolveUserPlanId(uid, user.plan);
    const mchk = await reserveDailyBudget(uid, effPlan, MUSIC_GENERATION_BUDGET_TOKENS);
    if (mchk.unavailable) {
      return NextResponse.json(
        { error: { code: 503, type: "quota_unavailable", messageAr: mchk.messageAr } },
        { status: 503 }
      );
    }
    if (!mchk.allowed) {
      return NextResponse.json(
        { error: { code: 429, type: "quota_exceeded", messageAr: mchk.messageAr }, quota: { used: mchk.used, limit: mchk.cap, bank: mchk.bank ?? 0, bankCap: mchk.bankCap ?? 0, source: "local" } },
        { status: 429 }
      );
    }
  }

  try {
    if (kind === "music") {
      const lyrics = String(body.text ?? "").trim() || DEFAULT_MUSIC_LYRICS;
      const style = String(body.style ?? "auto").slice(0, 40);
      const r = await singWav(lyrics, style);
      return NextResponse.json({
        audioBase64: r.buf.toString("base64"),
        mime: audioMime(r.buf),
        latencyMs: Date.now() - startedAt,
        engine: r.engine,
        noteAr: r.noteAr,
      });
    }

    const text = String(body.text ?? "").trim() || DEFAULT_TTS_TEXT;
    const voice = String(body.voice ?? "").trim() || "default";
    const model = String(body.model ?? "").trim();

    if (model && !isHermesTtsProvider(model)) {
      // موديل نطق من OpenRouter — صوت المزود نفسه
      const buf = await openrouterTtsWav(model, voice, text);
      return NextResponse.json({
        audioBase64: buf.toString("base64"),
        mime: audioMime(buf),
        latencyMs: Date.now() - startedAt,
        engine: "openrouter",
        noteAr: "نطق مباشر عبر موديل OpenRouter",
      });
    }

    // مزود هرمس (edge/elevenlabs) أو صوت عام — المسار الموحّد
    const spoken = await ttsSpeak(text, voice === "default" ? "tongtong" : voice, cookie);
    return NextResponse.json({
      audioBase64: spoken.buf.toString("base64"),
      mime: spoken.mime,
      latencyMs: Date.now() - startedAt,
      engine: spoken.engine,
      // LAST100-TTS: نفس حقل الصوت الفعلي من /tts (إضافة إعلامية —
      // هذا المسار لم يكن يرجع حقل voice أصلًا فلا معنى يتغيّر).
      actualVoice: spoken.actualVoice ?? (voice === "default" ? "tongtong" : voice),
      ...(spoken.noteAr ? { noteAr: spoken.noteAr } : {}),
    });
  } catch (err) {
    // AUDIT-D FIX: تسوية الفشل + خطأ مصنّف (kind/detail) كما في /tts،
    // بدل رسالة المزود الخام — تسريب تفاصيل المزود في الرد كان
    // يختلف عن مسار TTS الرئيسي.
    if (reserve) {
      await settleUsage(reserve.usageId, "failed", {
        errorClass: (err as Error).name?.slice(0, 80),
        latencyMs: Date.now() - startedAt,
      });
    }
    const classified = classifyAudioError(err);
    return NextResponse.json(
      {
        error: {
          code: 502,
          message: classified.messageAr,
          kind: classified.kind,
          detail: ((err as Error).message ?? "اختبار الصوت فشل").slice(0, 200),
        },
      },
      { status: 502 }
    );
  }
}
