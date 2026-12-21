import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { rateLimit, rateKey, tooMany, LIMITS } from "@/lib/selena/rate-limit";
import { ttsSpeak, openrouterTtsWav, singWav, audioMime } from "@/lib/selena/tts";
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
      ...(spoken.noteAr ? { noteAr: spoken.noteAr } : {}),
    });
  } catch (err) {
    return NextResponse.json(
      { error: { code: 502, message: (err as Error).message ?? "اختبار الصوت فشل" } },
      { status: 502 }
    );
  }
}
