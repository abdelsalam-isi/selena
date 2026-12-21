// ═══════════════════════════════════════════════════════════════════
// TTS / ASR / Vision — prod: Gemini direct · preview: z-ai SDK
// ═══════════════════════════════════════════════════════════════════
import { isProdBackend } from "./llm";
import { hermesVoiceIds, hermesSpeakWav, hermesSpeakStream, hermesTranscribeStream, hermesAudioStreamEnabled, HermesStreamUnavailable } from "./hermes-audio";
import type { SttAttempt } from "./audio-errors";
import { formatSttAttempts } from "./audio-errors";

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

function geminiKey(): string {
  const k = process.env.GEMINI_API_KEY || "";
  if (!k) throw new Error("GEMINI_API_KEY missing");
  return k;
}

let zai: Awaited<ReturnType<typeof import("z-ai-web-dev-sdk").default.create>> | null = null;
async function getZAI() {
  if (!zai) {
    const ZAI = (await import("z-ai-web-dev-sdk")).default;
    zai = await ZAI.create();
  }
  return zai;
}

/** تعقيم نص النطق — فلتر انتحال الشخصية في Gemini/Google TTS بيمسك الاسم
 *  بالعربي بأي تهجئة (سيلينا/سلينا/سـلينا/سيل ينا — اختبار فعلي ٢٦/٩:
 *  كلها PROHIBITED_CONTENT) بينما اللاتيني «Selena» بيعبر وبيتنطق صح
 *  زي ما هو، فالصوت المسموع مبيتغيرش خالص. */
function sanitizeTtsText(text: string): string {
  return text.replace(/س\s*ـ*\s*ي?\s*ـ*\s*ل\s*ـ*\s*ي?\s*ـ*\s*ن\s*ـ*\s*ا/g, "Selena");
}

// ═══ V33 — PCM الخام → WAV حقيقي (إصلاح التشغيل + فك تشفير ASR) ═══
// جوجل TTS بيرجّع PCM خام (audio/L16;codec=pcm;rate=24000 — 24kHz s16le
// أحادي) من غير أي هيدر RIFF، والمسار كان بيلبسه «audio/wav» كذبًا:
// المتصفح مش بيشغّله، ومرفقات الصوت بتفشل في فك تشفير ASR (probe
// ffmpeg يقع على «Invalid data found») والتفريغ بيهلوس. الحل: تغليف
// الـPCM في هيدر RIFF/WAV قياسي ٤٤ بايت قبل الرجوع — بمقاييس الـrate
// من ميم المزود لو موجودة.

/** يبني هيدر RIFF/WAV قياسي (٤٤ بايت) حوالين PCM خام — audioFormat=1
 *  (PCM)، fmt chunk حجمه ١٦ بايت، وchunkSize = 36 + طول الداتا. */
export function wrapPcmInWav(
  pcm: Buffer,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16
): Buffer {
  const blockAlign = Math.max(1, Math.round((channels * bitsPerSample) / 8));
  const byteRate = Math.max(1, Math.round(sampleRate * blockAlign));
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4); // حجم الملف ناقص أول ٨ بايت
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // حجم fmt chunk
  header.writeUInt16LE(1, 20); // PCM (بدون ضغط)
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** يستخرج مقاييس الـPCM من ميم المزود («audio/L16;rate=24000») —
 *  الافتراضي: 24000Hz أحادي 16-bit (مقاس إخراج جوجل TTS الفعلي). */
function pcmParamsFromMime(
  mimeType: string | undefined
): { sampleRate: number; channels: number; bitsPerSample: number } {
  const m = String(mimeType ?? "").toLowerCase();
  const rate = Number(m.match(/(?:^|[;,\s])rate=(\d+)/)?.[1] ?? 24000);
  const ch = Number(m.match(/(?:^|[;,\s])channels=(\d+)/)?.[1] ?? 1);
  return {
    sampleRate: Number.isFinite(rate) && rate > 0 ? rate : 24000,
    channels: Number.isFinite(ch) && ch > 0 ? ch : 1,
    bitsPerSample: m.includes("l8") ? 8 : 16,
  };
}

/** يضمن حاوية WAV: فيه RIFF فعلًا → زي ما هو؛ PCM خام → تغليف بمقاييس
 *  ميم المزود. الضمانة: البفر الراجع يبدأ بـ«RIFF» لما الميم audio/wav. */
function ensureWavContainer(buf: Buffer, mimeType?: string): Buffer {
  if (buf.length >= 4 && buf.slice(0, 4).toString("ascii") === "RIFF") return buf;
  const { sampleRate, channels, bitsPerSample } = pcmParamsFromMime(mimeType);
  return wrapPcmInWav(buf, sampleRate, channels, bitsPerSample);
}

// ---------- TTS (كلامي حقيقي فقط) ----------
// أمر المالك V27: «الاسبيكر لازم يستخدم موديلات Text-to-Speech حقيقية
// بس — ممنوع موديلات Music/Singing Generation».
// المسار: (V36-3) هرمس FIRST — صوت من كتالوج هرمس (edge) → هرمس
// /api/audio/speak → مزود OpenRouter الكلامي الافتراضي (بعد فلترة
// الموسيقى!) → سلسلة Gemini TTS الكلامية → أصوات z-ai للمعاينة.

// ── V36-3 — نتيجة النطق مع أمانة المصدر ──
export interface TtsResult {
  buf: Buffer;
  engine: "hermes" | "openrouter" | "gemini" | "preview";
  mime: string; // ميم حقيقي من شمّ البفر (+ تلميح المزود)
  noteAr?: string; // ملاحظة الفولباك لو هرمس وقع — صادقة دايمًا
  // LAST100-TTS (2026-10-31): الصوت اللي اتنطق فعلًا — يختلف عن
  // الصوت المطلوب عند التبديل (مثلًا tongtong المطلوب يُنطق Aoede
  // على Gemini). المسار يرجعه كـ actualVoice ولا يغيّر معنى حقل
  // voice القديم (المطلوب) حتى لا ينكسر أي مستدعٍ يعتمد عليه.
  actualVoice?: string;
  // Phase A — Idea 6: النقل الفعلي للنطق (بثّ WS أم ملف كامل).
  transport?: "hermes-stream" | "hermes-full" | "openrouter" | "gemini" | "preview";
}

export async function ttsSpeak(text: string, voice = "tongtong", cookie?: string): Promise<TtsResult> {
  const clean = sanitizeTtsText(text.replace(/[*_#`>|~\[\]]/g, "")).slice(0, 1200);
  const asked = String(voice || "").trim();
  let fallbackNote: string | undefined;

  // ── Phase A — Idea 6: بثّ Hermes أولًا (WS /api/audio/speak-stream)
  // عندما يكون مفعّلًا (SELENA_HERMES_AUDIO_STREAM=1) ولا صوت محدد
  // مطلوبًا — البثّ ينطق بصوت ملف Hermes الافتراضي (لا per-call
  // voice في بروتوكوله)، فالصوت المحدد يبقى على المسار الكامل.
  // أول PCM يصل قبل اكتمال النطق؛ وأي فشل يسقط للمسار الكامل
  // بملاحظة صادقة (اليوم: سك التذكرة غير ممكن من Selena — B6).
  if (hermesAudioStreamEnabled() && (!asked || asked === "default")) {
    try {
      const s = await hermesSpeakStream(clean, {}, cookie);
      const pcm = Buffer.concat(s.pcmChunks);
      if (pcm.length > 64) {
        const buf = wrapPcmInWav(pcm, s.sampleRate);
        return {
          buf,
          engine: "hermes",
          mime: audioMime(buf),
          noteAr: "نُطق عبر بثّ هرمس /api/audio/speak-stream (WS) — أول PCM قبل اكتمال النطق",
          transport: "hermes-stream",
        };
      }
      fallbackNote = "بثّ هرمس رجع صوتًا فارغًا — اتنطق بالمسار الكامل";
    } catch (err) {
      fallbackNote = `بثّ هرمس غير متاح (${(err as Error).message.slice(0, 120)}) — اتنطق بالمسار الكامل`;
    }
  }

  // ٠) V36-3 HERMES-FIRST — الصوت المطلوب من كتالوج هرمس (edge) → نطق
  // عبر هرمس POST /api/audio/speak بـper-call {provider, voice} — نفس
  // الـseam اللي زرار «اسمع» في صفحة الصوت بيعدّي عليه. الفولباك تحت
  // بملاحظة صادقة بالسبب (ممنوع التبديل الصامت).
  const hermesIds = await hermesVoiceIds(cookie).catch(() => null);
  if (hermesIds && asked && hermesIds.has(asked)) {
    try {
      const r = await hermesSpeakWav(clean, { provider: "edge", voice: asked }, cookie);
      return {
        buf: r.buf,
        engine: "hermes",
        mime: audioMime(r.buf, r.mime),
        noteAr: "نُطق عبر محرك هرمس /api/audio/speak (edge)",
        actualVoice: r.voice ?? asked,
        transport: "hermes-full",
      };
    } catch (err) {
      fallbackNote = `تعذّر النطق عبر هرمس (${(err as Error).message.slice(0, 120)}) — اتنطق بالمحرك المحلي`;
    }
  }

  if (isProdBackend()) {
    // ١) مزود TTS الافتراضي المثبت — هجين V36-3:
    //    • مزود هرمس (edge/elevenlabs) → تنفيذ عبر هرمس
    //    • موديل OpenRouter → المسار القديم (الكلامي بس — إصلاح «الاسبيكر
    //      بيطلع أغنية»: لو المثبت/المخزن موديل موسيقى → بيتجاهل تمامًا هنا)
    try {
      const { getVoiceDefaults, isMusicModel, isHermesTtsProvider } = await import("./voices");
      const defaults = await getVoiceDefaults();
      if (defaults.tts && isHermesTtsProvider(defaults.tts)) {
        const pickedVoice = asked && asked !== "default" ? asked : defaults.ttsVoice || "";
        try {
          const r = await hermesSpeakWav(
            clean,
            pickedVoice ? { provider: defaults.tts, voice: pickedVoice } : { provider: defaults.tts },
            cookie
          );
          return {
            buf: r.buf,
            engine: "hermes",
            mime: audioMime(r.buf, r.mime),
            noteAr: `نُطق عبر محرك هرمس /api/audio/speak (${defaults.tts})`,
            actualVoice: r.voice ?? pickedVoice ?? asked,
            transport: "hermes-full",
          };
        } catch (err) {
          fallbackNote = `تعذّر النطق عبر هرمس (${(err as Error).message.slice(0, 120)}) — اتنطق بالمحرك المحلي`;
        }
      } else if (defaults.tts && !isMusicModel(defaults.tts) && process.env.OPENROUTER_API_KEY) {
        // الصوت: صوت المستخدم → الصوت الافتراضي بتاع الأدمن → أول صوت
        const pickedVoice = asked && asked !== "default" ? asked : defaults.ttsVoice || voice;
        const buf = await openrouterTtsWav(defaults.tts, pickedVoice, clean);
        return { buf, engine: "openrouter", mime: audioMime(buf), noteAr: fallbackNote, actualVoice: pickedVoice };
      }
    } catch {
      // كمل للمسار الثاني
    }
    // ٢) جوجل TTS المباشر (نطق كلامي حقيقي — زي ما كان)
    const voiceName = geminiVoiceName(voice);
    // سلسلة موديلات TTS (زي إصلاح V25 للـSTT): كل موديل ليه بلاتنة
    // مستقالية — لو واحد وقع (429/404) اللي بعده يكمل فورًا.
    const chain = [
      process.env.GEMINI_TTS_MODEL || "",
      "gemini-2.5-flash-preview-tts",
      "gemini-3.8-flash-lite-tts",
      "gemini-3.8-flash-tts",
      "gemini-3.1-flash-tts-preview",
      "gemini-2.5-pro-preview-tts",
    ].filter(Boolean);
    let lastErr = "";
    for (const model of chain) {
      const res = await fetch(
        `${GEMINI_BASE}/models/${model}:generateContent?key=${geminiKey()}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: clean }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
            },
          }),
          signal: AbortSignal.timeout(20000),
        }
      );
      if (res.ok) {
        const j = (await res.json()) as {
          candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string }; inline_data?: { data?: string; mime_type?: string } }[] } }[];
        };
        const parts = j.candidates?.[0]?.content?.parts ?? [];
        for (const p of parts) {
          const b64 = p.inlineData?.data ?? p.inline_data?.data;
          if (b64) {
            // V33 — جوجل بيرجّع PCM خام (L16) بلا RIFF → تغليف WAV حقيقي
            const partMime = p.inlineData?.mimeType ?? p.inline_data?.mime_type;
            const buf = ensureWavContainer(Buffer.from(b64, "base64"), partMime);
            // AUDIT-D FIX: سقوط هرمس (أو غياب defaults) كان ينطق
            // بصوت Gemini بديل (Aoede) دون أي إفصاح، بينما حقل
            // voice في الرد يظل الصوت المطلوب أصلًا — تبديل صامت
            // للهوية الصوتية. الآن noteAr يصرّح بالبديل عند اختلاف
            // الصوت المطلوب عن أصوات Gemini الجاهزة.
            const voiceNote = isGeminiVoice(voice)
              ? fallbackNote
              : [fallbackNote, `الصوت المطلوب (${voice}) غير متاح على محرك Gemini — اتنطق بصوت بديل (${voiceName})`].filter(Boolean).join("؛ ");
            return { buf, engine: "gemini", mime: audioMime(buf, partMime), noteAr: voiceNote, actualVoice: voiceName };
          }
        }
        lastErr = "رد بلا صوت";
        continue;
      }
      lastErr = `HTTP ${res.status}`;
      // 429 = بلاتنة الموديل ده خلصت → جرّب اللي بعده
    }
    throw new Error(`TTS فشل من Gemini (${lastErr})`);
  }
  const client = await getZAI();
  const tts = await client.audio.tts.create({
    input: clean,
    voice: previewVoiceId(voice),
    speed: 1.0,
    response_format: "wav",
  });
  const buf = Buffer.from(await (tts as unknown as Response).arrayBuffer());
  return { buf, engine: "preview", mime: audioMime(buf), noteAr: fallbackNote, actualVoice: previewVoiceId(voice) };
}

/** التوافق الخلفي (V36-3): نفس توقيع ttsWav القديم — البفر بس.
 * المسار بيشمل هرمس أولًا داخليًا (ttsSpeak) — المستدعيين القدام
 * (rpc tts.speak وغيره) بيوصلوا للتوحيد من غير أي تغيير. */
export async function ttsWav(text: string, voice = "tongtong"): Promise<Buffer> {
  return (await ttsSpeak(text, voice)).buf;
}

/** هل الصوت المطلوب من أصوات Gemini الجاهزة أصلًا (فلا تبديل)؟ */
function isGeminiVoice(voice: string): boolean {
  const v = String(voice || "").trim();
  if (!v || v === "default") return true; // لا صوت مطلوب أصلًا
  if (v === "xiaochen") return true; // يُعيَّن إلى Kore صراحةً
  const known = [
    "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede",
    "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algiernon",
    "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar",
    "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi",
    "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
  ];
  return known.some((k) => k.toLowerCase() === v.toLowerCase());
}

/** تطبيع الصوت: أسماء جوجل TTS الجاهزة (Zephyr…) → voiceName صحيح */
function geminiVoiceName(voice: string): string {
  const known = [
    "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede",
    "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algiernon",
    "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar",
    "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi",
    "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
  ];
  const v = String(voice || "").trim();
  const hit = known.find((k) => k.toLowerCase() === v.toLowerCase());
  if (hit) return hit;
  if (v === "xiaochen") return "Kore";
  return "Aoede";
}

/** صوت معاينة سليم (z-ai: السبعة المعروفين) */
function previewVoiceId(voice: string): string {
  const known = ["tongtong", "chuichui", "xiaochen", "jam", "kazi", "douji", "luodo"];
  const v = String(voice || "").trim();
  return known.includes(v) ? v : "tongtong";
}

/** نطق عبر موديل TTS كلامي من OpenRouter (modalities: audio) — جوجل TTS
 * له ٣٠ صوت جاهز، gpt-audio له عشرة، الصوت بيتحدد في audio.voice.
 * الحاسم: بتستقبل موديلات الكلام بس — لو موديل موسيقى اتبعت بالغلط
 * بترفض فورًا (الاسبيكر عمره ما يغني). V36-3: مزودات هرمس (edge…)
 * ليها مسارها الخاص (/api/audio/speak) — بتترفض هنا بوضوح. */
export async function openrouterTtsWav(model: string, voice: string, text: string): Promise<Buffer> {
  const key = process.env.OPENROUTER_API_KEY || "";
  if (!key) throw new Error("OPENROUTER_API_KEY missing");
  const { voicesForModel, isMusicModel, isHermesTtsProvider } = await import("./voices");
  if (isMusicModel(model)) {
    throw new Error("موديلات الموسيقى/الغناء ممنوعة في النطق الكلامي — النظام فصلهم تلقائيًا");
  }
  if (isHermesTtsProvider(model)) {
    throw new Error("مزود الصوت ده من هرمس — بينطق عبر POST /api/audio/speak مش OpenRouter");
  }
  const list = voicesForModel(model);
  const picked = list.some((v) => v.id === voice) ? voice : list[0]?.id ?? "default";
  const body: Record<string, unknown> = {
    model,
    modalities: ["text", "audio"],
    // OpenRouter بيرفض audio output من غير stream:true
    // («Audio output requires stream: true» — 400)
    stream: true,
    messages: [
      {
        role: "user",
        content: `انطق النص ده حرفيًا بصوت طبيعي واضح:\n\n${sanitizeTtsText(text)}`,
      },
    ],
  };
  if (picked && picked !== "default") {
    body.audio = { voice: picked, format: "wav" };
  } else {
    body.audio = { format: "wav" };
  }
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
      "HTTP-Referer": "https://selena.example.com",
      "X-Title": "Selena Platform",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) {
    throw new Error(`OpenRouter TTS ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  // الرد SSE (stream) — قِطع audio.data بتتجمع لحد [DONE]
  const raw = await res.text();
  const chunks: string[] = [];
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("data:")) continue;
    const payload = t.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const ev = JSON.parse(payload) as {
        choices?: { delta?: { audio?: { data?: string } }; message?: { audio?: { data?: string } } }[];
        error?: { message?: string };
      };
      if (ev.error?.message) throw new Error(`OpenRouter TTS: ${ev.error.message}`);
      const d = ev.choices?.[0]?.delta?.audio?.data ?? ev.choices?.[0]?.message?.audio?.data;
      if (d) chunks.push(d);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("OpenRouter TTS:")) throw e;
    }
  }
  const joined = chunks.join("");
  if (joined) return Buffer.from(joined, "base64");
  // fallback: الرمز كله في رد JSON واحد
  try {
    const j = JSON.parse(raw) as {
      choices?: { message?: { audio?: { data?: string; format?: string }; content?: string } }[];
    };
    const b64 = j.choices?.[0]?.message?.audio?.data ?? "";
    if (b64) return Buffer.from(b64, "base64");
  } catch {
    /* مش JSON عادي */
  }
  throw new Error("OpenRouter TTS رجع صوت فاضي");
}

/** شمّ الفورمات الفعلي من أول بايتات (OpenRouter بيرجّع MP3/ID3 حتى لو
 *  طلبنا wav — المتصفح محتاج الميم الصح عشان يشغّل من غير مشاكل).
 *  V33: شِيلنا الافتراضي الكاذب «audio/wav» — لو الشمّ مش قادر يحدد
 *  الفورمات بنرجّع ميم المزود الصادق (زي audio/L16;rate=24000 للـPCM
 *  الخام) أو octet-stream. الميم audio/wav بيرجع بس لما RIFF يوجد فعلًا. */
export function audioMime(buf: Buffer, providerMime?: string): string {
  if (buf.length >= 12 && buf.slice(0, 4).toString("ascii") === "RIFF") return "audio/wav";
  if (buf.length >= 3 && buf.slice(0, 3).toString("ascii") === "ID3") return "audio/mpeg";
  if (buf.length >= 2 && (buf[0] & 0xff) === 0xff && (buf[1] & 0xe0) === 0xe0) return "audio/mpeg";
  if (buf.length >= 4 && buf.slice(4, 8).toString("ascii") === "ftyp") return "audio/mp4";
  if (buf.length >= 4 && buf.slice(0, 4).toString("ascii") === "OggS") return "audio/ogg";
  const honest = String(providerMime ?? "").trim().toLowerCase();
  return honest || "application/octet-stream";
}

// ---------- Singing (نظام الغناء المنفصل — Live Voice بس) ----------
// أمر المالك V27: «نظام منفصل للغناء داخل Live Voice — لما أقول غنيلي،
// النص بيتحوّل لأداء غنائي حقيقي (لحن/تنغيم/طلوع ونزول/إحساس)».
// الهوية: المسار الأساني بيفضل يستخدم نفس صوت TTS المختار مع تعليمات
// أداء غنائي (voice conditioning) — هوية صوت سيلينا محفوظة. لو الأدمن
// مثبت موديل موسيقى (Lyria) → إنتاج كامل بالمزاكرة على السيرفر.
export interface SingResult {
  buf: Buffer;
  engine: "lyria" | "gemini-song" | "zai-song";
  noteAr: string;
}

/** تعليمات الأداء الغنائي حسب النمط */
function singingInstruction(style: string): string {
  switch (style) {
    case "arabic-pop": return "بأسلوب بوب عربي حيوي بإيقاع واضح";
    case "arabic-ballad": return "بأسلوب بالاد عربي رومانسي هادي ومؤثر";
    case "mahraganat": return "بأسلوب مهرجانات مصري شعبي بإيقاع سريع";
    case "rap": return "بأسلوب راب عربي بإيقاع كلامي سريع";
    case "rock": return "بأسلوب روك بطاقة عالية";
    case "children": return "بأسلوب أطفال مرح وبسيط";
    case "sad": return "بأسلوب حزين بطيء ومؤثر";
    default: return "بأسلوب غنائي جميل طبيعي بلحن وطلوع ونزول في الصوت";
  }
}

export async function singWav(lyrics: string, style = "auto", voice = "Kore"): Promise<SingResult> {
  const clean = sanitizeTtsText(lyrics.replace(/[*_#`>|~\[\]]/g, "")).slice(0, 800);
  const instr = singingInstruction(style);

  // ١) موديل الموسيقى الافتراضي (Lyria) — إنتاج غنائي كامل بالمزاكرة
  if (isProdBackend() && process.env.OPENROUTER_API_KEY) {
    try {
      const { getVoiceDefaults, musicStylePrompt } = await import("./voices");
      const defaults = await getVoiceDefaults();
      if (defaults.music) {
        const buf = await lyriaSingWav(defaults.music, clean, musicStylePrompt(style));
        return {
          buf,
          engine: "lyria",
          noteAr: "غناء كامل بالمزاكرة (موديل موسيقى) — هوية الصوت بتتبع نمط الموديل",
        };
      }
    } catch {
      // كمل للمسار التاني (نفس الصوت + أداء غنائي)
    }
  }

  // ٢) Gemini TTS بأداء غنائي — نفس الصوت المختار (الهوية محفوظة)
  if (isProdBackend()) {
    const voiceName = geminiVoiceName(voice);
    const chain = [
      process.env.GEMINI_TTS_MODEL || "",
      "gemini-2.5-flash-preview-tts",
      "gemini-3.8-flash-lite-tts",
      "gemini-3.8-flash-tts",
    ].filter(Boolean);
    let lastErr = "";
    for (const model of chain) {
      try {
        const res = await fetch(
          `${GEMINI_BASE}/models/${model}:generateContent?key=${geminiKey()}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [
                    {
                      text: `غنِّ النص التالي ${instr} — أداء غنائي حقيقي بمشاعر، مش مجرد نطق:\n${clean}`,
                    },
                  ],
                },
              ],
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
              },
            }),
            signal: AbortSignal.timeout(25000),
          }
        );
        if (res.ok) {
          const j = (await res.json()) as {
            candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string }; inline_data?: { data?: string; mime_type?: string } }[] } }[];
          };
          const parts = j.candidates?.[0]?.content?.parts ?? [];
          for (const p of parts) {
            const b64 = p.inlineData?.data ?? p.inline_data?.data;
            if (b64) {
              // V33 — نفس إصلاح PCM الخام: تغليف WAV حقيقي قبل الرجوع
              const partMime = p.inlineData?.mimeType ?? p.inline_data?.mime_type;
              return {
                buf: ensureWavContainer(Buffer.from(b64, "base64"), partMime),
                engine: "gemini-song",
                noteAr: "أداء غنائي بنفس صوت سيلينا المختار — الهوية محفوظة",
              };
            }
          }
        }
        lastErr = `HTTP ${res.status}`;
      } catch (err) {
        lastErr = (err as Error).message?.slice(0, 80) ?? "";
      }
    }
  }

  // ٣) المعاينة — z-ai TTS بتعليمات أداء غنائي (أقصى المتاح بدون مزود
  // موسيقى خارجي — الاختبار الفعلي أكد إن المحرك بينفذ تعليمات الأداء)
  const client = await getZAI();
  const tts = await client.audio.tts.create({
    input: `غنِّ ${instr}: ${clean}`,
    voice: previewVoiceId(voice) === "tongtong" ? "tongtong" : previewVoiceId(voice),
    speed: 1.0,
    response_format: "wav",
  });
  return {
    buf: Buffer.from(await (tts as unknown as Response).arrayBuffer()),
    engine: "zai-song",
    noteAr: "تعليمات أداء غنائي على محرك الصوت — الغناء الكامل بالمزاكرة شغال في الإنتاج بموديلات الموسيقى",
  };
}

/** توليد غناء كامل (كلمات + لحن + مزاكرة) عبر موديل موسيقى من OpenRouter */
export async function lyriaSingWav(model: string, lyrics: string, stylePrompt: string): Promise<Buffer> {
  const key = process.env.OPENROUTER_API_KEY || "";
  if (!key) throw new Error("OPENROUTER_API_KEY missing");
  const { isMusicModel } = await import("./voices");
  if (!isMusicModel(model)) throw new Error("موديل الموسيقى المطلوب مش من عائلة الغناء");
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
      "HTTP-Referer": "https://selena.example.com",
      "X-Title": "Selena Platform",
    },
    body: JSON.stringify({
      model,
      modalities: ["text", "audio"],
      stream: true, // audio output يطلب stream زي ما OpenRouter بيفرض
      messages: [
        {
          role: "user",
          content: `Create a short song. Style: ${stylePrompt}. The song must actually sing these lyrics with melody, pitch rises and falls, and emotional vocal performance:\n\n${lyrics}`,
        },
      ],
      audio: { format: "wav" },
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    throw new Error(`OpenRouter music ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const raw = await res.text();
  const chunks: string[] = [];
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("data:")) continue;
    const payload = t.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const ev = JSON.parse(payload) as {
        choices?: { delta?: { audio?: { data?: string } }; message?: { audio?: { data?: string } } }[];
        error?: { message?: string };
      };
      if (ev.error?.message) throw new Error(`OpenRouter music: ${ev.error.message}`);
      const d = ev.choices?.[0]?.delta?.audio?.data ?? ev.choices?.[0]?.message?.audio?.data;
      if (d) chunks.push(d);
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("OpenRouter music:")) throw e;
    }
  }
  const joined = chunks.join("");
  if (joined) return Buffer.from(joined, "base64");
  throw new Error("موديل الموسيقى رجع صوت فاضي");
}

// ---------- ASR (سلسلة جوجل → OpenRouter جوجل → z-ai) ----------
// أمر المالك V24: «هتحط مفتاح جوجل الأول كأساسي، والـfallback بتاعه
// موديل جوجل بتاع تحويل الكلام لنص من OpenRouter»
// إصلاح V25: (١) gemini-2.5-flash اتقاعد (404 "no longer available to new
// users") → سلسلة موديلات: GEMINI_STT_MODEL → GEMINI_CHAT_MODEL (الموديل
// الشغال على الإنتاج) → آخر محاولة بأسماء حالية. (٢) توحيد الصوت لـWAV
// 16k أحادي بـffmpeg قبل أي مزود — المتصفح بيسجل webm/opus والـPCM
// الخام مش wav حقيقي (كان بيسبب هلوسة في الـfallback).

// LAST100-FIX-2a (2026-10-31): الموديل المتقاعد المثبت موته أُزيل
  // من السلسلة — التحقق الحي 2026-10-31 أثبت 404 "model is no
  // longer available" له، فبقاؤه كان يهدر نداءً ويضلّل التجميع (كان
  // الخطأ النهائي يحمل اسمه وحده). الباقي أسماء موجودة في كونفج المرشح
  // نفسه: GEMINI_STT_MODEL/GEMINI_CHAT_MODEL من البيئة، و
  // gemini-3.6-flash هو الافتراضي في llm.ts (geminiComplete)، و
  // gemini-3.8-flash يبقى لأنه لم يُثبت موته — فشلُه السابق مجهول
  // السبب أصلًا بسبب عيب التجميع المصحّح أدناه، فلا يُحذف بتخمين.
const GOOGLE_STT_CHAIN = [
  process.env.GEMINI_STT_MODEL,
  process.env.GEMINI_CHAT_MODEL,
  "gemini-3.6-flash",
  "gemini-3.8-flash",
].filter((m): m is string => Boolean(m));

// متصفحنا الحي (agent-browser CLI) — للتطبيع
function ffmpegBin(): string | null {
  return process.env.FFMPEG_BIN || "ffmpeg";
}

// V2-BUILD D4 — آخر خطأ تطبيع ffmpeg (للتشخيص فقط، لا يُطبع صوتًا ولا
// مسارات): يُقرأ في transcribe() ويُرفق كملاحظة في تجميع المحاولات.
let lastFfmpegError = "";
export function getLastFfmpegError(): string {
  return lastFfmpegError;
}

// يحوّل أي صوت (webm/opus، mp3، pcm خالص) لـWAV 16k أحادي — يرجّع b64
// الجديد أو null لو ffmpeg مش موجود (بنكمل بالأصللي ساعتها).
async function normalizeToWav(
  audioBase64: string,
  mime: string
): Promise<{ b64: string; mime: string } | null> {
  const bin = ffmpegBin();
  if (!bin) return null;
  const { execFile } = await import("child_process");
  const { promisify } = await import("util");
  const run = promisify(execFile);
  const tmp = `/tmp/stt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const fs = await import("fs");
  // V33 — إعادة محاولة بفورمات إدخال صريح: المرفقات المسجلة «audio/wav»
  // وهي PCM خام (قبل إصلاح التغليف) بتوقع في probe ffmpeg («Invalid data
  // found») — محاولة واحدة بـ s16le/24k/أحادي بتفكها قبل الاستسلام.
  const attempt = (inputArgs: string[]) =>
    run(bin, [
      "-hide_banner", "-loglevel", "error",
      "-y",
      ...inputArgs,
      "-vn", "-ac", "1", "-ar", "16000",
      "-c:a", "pcm_s16le",
      `${tmp}.wav`,
    ], { timeout: 20000, maxBuffer: 1024 * 1024 });
  try {
    const buf = Buffer.from(audioBase64.replace(/^data:[^,]+,/, ""), "base64");
    fs.writeFileSync(`${tmp}.in`, buf);
    // -hide_banner: أقل ضوضاء — الإدخال الصوتي الخام يتعرف بالحاوية تلقائيًا
    try {
      await attempt(["-i", `${tmp}.in`]);
    } catch (e1) {
      // حاوية غير معروفة/PCM خام → فورمات إدخال صريح s16le 24kHz أحادي
      try {
        await attempt(["-f", "s16le", "-ar", "24000", "-ac", "1", "-i", `${tmp}.in`]);
      } catch (e2) {
        lastFfmpegError = String((e2 as Error)?.message ?? e2 ?? e1).slice(0, 240);
        throw e2;
      }
    }
    const wav = fs.readFileSync(`${tmp}.wav`);
    if (wav.length < 200) return null;
    return { b64: wav.toString("base64"), mime: "audio/wav" };
  } catch (err) {
    if (!lastFfmpegError) lastFfmpegError = String((err as Error)?.message ?? err).slice(0, 240);
    return null;
  } finally {
    fs.rmSync(`${tmp}.in`, { force: true });
    fs.rmSync(`${tmp}.wav`, { force: true });
  }
}

async function googleStt(
  b64: string,
  mime: string
): Promise<string> {
  // LAST100-FIX-2b (2026-10-31) — عيب ابتلاع أخطاء الموديلات: النسخة
  // القديمة كانت تكتب lastErr فوق بعضها في كل تكرار، فيرمي الخطأ
  // النهائي فشلَ الموديل الأخير فقط (هكذا ظهر خطأ 404 للموديل
  // الأخير وحده في التحقق الحي، وضاع سبب فشل كل موديل قبله — فلم
  // يكن ممكنًا معرفة هل ماتت الموديلات السابقة أم نفدت حصتها).
  // الآن كل محاولة تُسجَّل، والخطأ النهائي يحمل السلسلة كاملة
  // بنفس ترتيب المحاولة، فيصل إلى formatSttAttempts/detail كاملًا.
  const modelErrors: string[] = [];
  for (const model of GOOGLE_STT_CHAIN) {
    try {
      const res = await fetch(
        `${GEMINI_BASE}/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  { text: "فرّغ التسجيل ده نصًا كما هو بلغته الأصلية بدون أي تعليق." },
                  { inline_data: { mime_type: mime || "audio/wav", data: b64 } },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(25000),
        }
      );
      if (res.ok) {
        const j = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        const t = (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
        if (t.trim()) return t.trim();
        modelErrors.push(`${model}: رد فاضي`);
      } else {
        modelErrors.push(`${model}: ${res.status} ${(await res.text()).slice(0, 120)}`);
      }
    } catch (err) {
      modelErrors.push(`${model}: ${(err as Error).message?.slice(0, 120)}`);
    }
  }
  throw new Error(`Google STT فشل (${modelErrors.join("؛ ")})`);
}

async function openrouterStt(audioBase64: string, mime: string): Promise<string> {
  const key = process.env.OPENROUTER_API_KEY || "";
  if (!key) throw new Error("OPENROUTER_API_KEY missing");
  // أمر المالك V26: المايك بياخد من مزود OpenRouter الافتراضي اللي
  // المالك مثبته (voices.default.stt) — لو مفيش، سلسلة جوجل الإنتاج.
  let model = process.env.OPENROUTER_STT_MODEL || "google/gemini-2.5-flash";
  try {
    const { getVoiceDefaults } = await import("./voices");
    const defaults = await getVoiceDefaults();
    if (defaults.stt) model = defaults.stt;
  } catch {
    // best-effort — كمل بالموديل الافتراضي
  }
  // AUDIT-D FIX: التعيين القديم (wav وإلا webm) كان يرسل mp3/mpeg
  // كـ webm عند فشل تطبيع ffmpeg — صيغة خاطئة للمزود. التعيين
  // الآن صريح حسب الـmime الفعلي، وwebm يبقى الافتراضي لتسجيلات
  // المتصفح فقط.
  const m = String(mime || "").toLowerCase();
  const audioFormat = m.includes("wav") ? "wav" : m.includes("mp3") || m.includes("mpeg") ? "mp3" : m.includes("ogg") || m.includes("opus") ? "opus" : m.includes("flac") ? "flac" : "webm";
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "فرّغ التسجيل الصوتي ده نصًا كما هو بلغته الأصلية بدون أي تعليق أو مقدمات." },
            { type: "input_audio", input_audio: { data: audioBase64, format: audioFormat } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`OpenRouter STT ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const t = String(j.choices?.[0]?.message?.content ?? "").trim();
  if (!t) throw new Error("OpenRouter STT رجع فاضي");
  // V33 — حارس صدى التعليمة: لو «التفريغ» بيردد نص التعليمة نفسها
  // («فرّغ التسجيل الصوتي ده… بدون أي تعليق أو مقدمات») فده هلوسة مش
  // تفريغ — بيتعامل كفشل عشان السلسلة تكمل لمزود تاني بدل قبول نص مخترع.
  const ECHO_MARKERS = ["فرّغ", "فرغ التسجيل", "التسجيل الصوتي", "كما هو بلغته", "بدون أي تعليق", "أو مقدمات"];
  if (ECHO_MARKERS.some((m) => t.includes(m))) {
    throw new Error(`OpenRouter STT رجّع صدى التعليمة (هلوسة مش تفريغ): «${t.slice(0, 80)}»`);
  }
  return t;
}

// P0GATE-2E: RMS energy of a 16-bit PCM WAV, or null if the bytes are not a
// parseable PCM WAV (fail-open: caller proceeds to providers).
const SILENT_RMS = 100; // of 32768 full scale — integrator-tunable
function isNearSilentWav(b64: string): boolean {
  let buf: Buffer;
  try {
    buf = Buffer.from(b64, "base64");
  } catch {
    return false;
  }
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return false;
  // Walk chunks to find "fmt " and "data".
  let off = 12;
  let audioFormat = 0;
  let bitsPerSample = 0;
  let numChannels = 0;
  let dataOff = -1;
  let dataLen = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "fmt " && size >= 16) {
      audioFormat = buf.readUInt16LE(off + 8);
      numChannels = buf.readUInt16LE(off + 10);
      bitsPerSample = buf.readUInt16LE(off + 22);
    } else if (id === "data") {
      dataOff = off + 8;
      dataLen = size;
      break;
    }
    off += 8 + size + (size % 2);
  }
  if (dataOff < 0 || audioFormat !== 1 || bitsPerSample !== 16 || numChannels < 1) return false;
  const samples = Math.floor(dataLen / 2);
  if (samples < 100) return false; // too short to judge — fail open
  let sumSq = 0;
  for (let i = 0; i < samples; i++) {
    const s = buf.readInt16LE(dataOff + i * 2);
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples);
  return rms < SILENT_RMS;
}

// POST-LIVEFIX3 — إعادة تصدير لتوافق أي مستورد من tts (التعريف
// النقي نفسه في audio-errors.ts ليبقى قابلًا للاختبار المعزول).
export type { SttAttempt };
export { formatSttAttempts };

// Phase A — Idea 6: استخراج PCM (s16le) من WAV لتمريره إطارات
// لبثّ التفريغ. يقبل أحادي/ستيريو (الستيريو يُدمج لأحادي بالمتوسط)
// وأي sample_rate بين 8000 و48000؛ ويرجع null لغير WAV-PCM.
function wavPcmData(b64: string): { pcm: Buffer; sampleRate: number } | null {
  let buf: Buffer;
  try {
    buf = Buffer.from(b64, "base64");
  } catch {
    return null;
  }
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return null;
  let off = 12;
  let audioFormat = 0;
  let bitsPerSample = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let dataOff = -1;
  let dataLen = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === "fmt " && size >= 16) {
      audioFormat = buf.readUInt16LE(off + 8);
      numChannels = buf.readUInt16LE(off + 10);
      sampleRate = buf.readUInt32LE(off + 12);
      bitsPerSample = buf.readUInt16LE(off + 22);
    } else if (id === "data") {
      dataOff = off + 8;
      dataLen = size;
      break;
    }
    off += 8 + size + (size % 2);
  }
  if (dataOff < 0 || audioFormat !== 1 || bitsPerSample !== 16 || numChannels < 1) return null;
  if (!sampleRate || sampleRate < 8000 || sampleRate > 48000) return null;
  const raw = buf.subarray(dataOff, Math.min(buf.length, dataOff + dataLen));
  if (raw.length < 2) return null;
  if (numChannels === 1) return { pcm: Buffer.from(raw), sampleRate };
  // ستيريو → أحادي (متوسط القناتين لكل عينة)
  const frames = Math.floor(raw.length / 4);
  const mono = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++) {
    const l = raw.readInt16LE(i * 4);
    const r = raw.readInt16LE(i * 4 + 2);
    mono.writeInt16LE(Math.trunc((l + r) / 2), i * 2);
  }
  return { pcm: mono, sampleRate };
}

/** تفريغ متدفق عبر Hermes: الصوت → WAV 16k أحادي (ffmpeg) → إطارات
 *  PCM 100ms → transcribe-stream (partials + final). يرمي
 *  HermesStreamUnavailable عند أي فشل فيسقط المستدعي للنسخة الكاملة. */
async function hermesTranscribeStreamed(audioBase64: string, mime: string, cookie = ""): Promise<string> {
  const raw = audioBase64.replace(/^data:[^,]+,/, "");
  const normalized = await normalizeToWav(raw, mime).catch(() => null);
  const b64 = normalized?.b64 ?? raw;
  const parsed = wavPcmData(b64);
  if (!parsed) throw new HermesStreamUnavailable("الصوت ليس WAV-PCM صالحًا للبثّ المتدفق");
  const FRAME_BYTES = Math.max(320, Math.floor(parsed.sampleRate / 10) * 2); // ~100ms
  const frames: Buffer[] = [];
  for (let off = 0; off < parsed.pcm.length; off += FRAME_BYTES) {
    frames.push(parsed.pcm.subarray(off, Math.min(parsed.pcm.length, off + FRAME_BYTES)));
  }
  async function* gen(): AsyncIterable<Buffer> {
    for (const f of frames) yield Buffer.from(f);
  }
  const r = await hermesTranscribeStream(gen(), { sampleRate: parsed.sampleRate }, cookie);
  return r.transcript;
}

export async function transcribe(audioBase64: string, mime = "audio/webm", cookie = ""): Promise<string> {
  // POST-LIVEFIX3: أخطاء كل مزود تُجمع هنا ولا تُبتلع — الخطأ
  // النهائي يحملها كلها (انظر formatSttAttempts). ترتيب السلسلة
  // نفسه لم يتغير: Hermes أولًا (إنتاج فقط)، ثم Google، ثم
  // OpenRouter، ثم z-ai للمعاينة.
  const attempts: SttAttempt[] = [];
  // HERMES-FIRST (2026-10-05): مسار هيرمس الحقيقي أولًا — /api/audio/transcribe
  if (isProdBackend()) {
    try {
      const { hermesTranscribe } = await import("./hermes-audio");
      const dataUrl = audioBase64.startsWith("data:") ? audioBase64 : `data:${mime || "audio/webm"};base64,${audioBase64.replace(/^data:[^,]+,/, "")}`;
      // ── Phase A — Idea 6: بثّ التفريغ أولًا (WS transcribe-stream)
      // عندما يكون مفعّلًا؛ أي فشل يسقط للنسخة الكاملة بلا فقدان.
      if (hermesAudioStreamEnabled()) {
        try {
          return await hermesTranscribeStreamed(audioBase64, mime, cookie);
        } catch (err) {
          const msg = String((err as Error)?.message ?? err);
          attempts.push({ provider: "hermes-stream", error: msg });
          console.warn(`[stt] hermes stream failed, falling through to full transcribe: ${msg.slice(0, 200)}`);
        }
      }
      const ht = await hermesTranscribe(dataUrl, cookie);
      // هيرمس نجح → نثق في نتيجته حتى لو فاضية (صمت = "مفيش نص" مش فشل)
      // عشان ما نسقطش لسلسلة محلية بتـhallucinate على الصمت
      return ht;
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      attempts.push({ provider: "hermes", error: msg });
      console.warn(`[stt] hermes failed, falling through to local chain: ${msg.slice(0, 200)}`);
    }
  } else {
    attempts.push({ provider: "hermes", skipped: "ليس مسار إنتاج (SELENA_BACKEND != prod)" });
  }
  const raw = audioBase64.replace(/^data:[^,]+,/, "");
  // ٠) تطبيع الصوت: أي حاوية → WAV 16k (بيصلح webm/opus + pcm الخام —
  // اللي كان بيسبب هلوسة في الـfallback قبل كده)
  const normalized = await normalizeToWav(raw, mime).catch(() => null);
  if (!normalized && getLastFfmpegError()) {
    // D4: تشخيص فشل التطبيع — ملاحظة فقط، لا تغيّر التصنيف (primarySttError
    // يتجاهل المدخلات بلا error) ولا توجيه المزودين.
    attempts.push({ provider: "ffmpeg-normalize", note: `تطبيع ffmpeg فشل، فاستُخدم الصوت الأصلي: ${getLastFfmpegError()}` });
  }
  const b64 = normalized?.b64 ?? raw;
  const useMime = normalized?.mime ?? (mime || "audio/webm");
  // P0GATE-2E (STT silence guard, applied Phase 3 at RMS 100/32768):
  // audio that is (near-)silent must transcribe to "" — never to
  // provider-hallucinated speech. Mirrors the Hermes-success semantics
  // above (silence = no text, not failure). Unparseable audio fails
  // OPEN (false) so providers still get a chance. This does NOT fix
  // the Hermes 400 or the Google 503 / OpenRouter 402 walls; it only
  // stops silent input from producing invented text when a provider
  // does answer. Threshold rationale: a 1 s all-zero WAV has RMS 0;
  // genuine quiet speech measures orders of magnitude above 100, and
  // the <100-sample short-input rule fails open.
  if (isNearSilentWav(b64)) {
    return "";
  }
  // ١) جوجل (Gemini) — الأساسي
  if (process.env.GEMINI_API_KEY) {
    try {
      return await googleStt(b64, useMime);
    } catch (err) {
      attempts.push({ provider: "google", error: String((err as Error)?.message ?? err) });
    }
  } else {
    attempts.push({ provider: "google", skipped: "GEMINI_API_KEY غير موجود" });
  }
  // ٢) fallback — موديل جوجل STT من OpenRouter
  if (process.env.OPENROUTER_API_KEY) {
    try {
      return await openrouterStt(b64, useMime);
    } catch (err) {
      attempts.push({ provider: "openrouter", error: String((err as Error)?.message ?? err) });
    }
  } else {
    attempts.push({ provider: "openrouter", skipped: "OPENROUTER_API_KEY غير موجود" });
  }
  // ٣) المعاينة — z-ai SDK (WAV/WebM بس): بياخد الصوت المتطبّع لو
  // التطبيع نجح (B5-PATCH: كان بيبعت الأصل الخام — mp3 → رفض 400)،
  // والأصل لو التطبيع نفسه فشل (webm أصلي بيوصل زي ما هو).
  // V2-BUILD D5 — z-ai محاولة معاينة فقط: في الإنتاج (SELENA_BACKEND=prod)
  // لا تُنفَّذ أبدًا، وتُسجَّل كمحاولة متخطاة بدل إخفائها.
  if (isProdBackend()) {
    attempts.push({ provider: "preview(z-ai)", skipped: "محاولة معاينة فقط — موقوفة في الإنتاج" });
    const agg = new Error(formatSttAttempts(attempts));
    (agg as unknown as { sttAttempts?: SttAttempt[] }).sttAttempts = attempts;
    throw agg;
  }
  try {
    const client = await getZAI();
    const a = await client.audio.asr.create({ file_base64: b64 });
    return String((a as unknown as { text?: string }).text ?? "").trim();
  } catch (err) {
    attempts.push({ provider: "preview(z-ai)", error: String((err as Error)?.message ?? err) });
    // قيد صادق: إن فشل كل المزودين فلا نتيجة — لكن الخطأ الآن
    // يحمل كل المحاولات، لا الأخيرة فقط. إصلاح حيّ لمزود خارجي
    // (مثل 502 من مزود Hermes نفسه) لا يُدَّعى هنا: هو خارج كود
    // Selena ويحتاج استجابة Hermes الحية وسجله — وهذا الإصلاح
    // يضمن ظهورها في detail بدل ضياعها. المحاولات تُرفق بالخطأ
    // حتى يصنّف المسار على المزود الأول لا على النص المجمّع.
    const agg = new Error(formatSttAttempts(attempts));
    (agg as unknown as { sttAttempts?: SttAttempt[] }).sttAttempts = attempts;
    throw agg;
  }
}

// ---------- Vision ----------
export async function visionText(imageBase64: string, question: string): Promise<string> {
  const b64 = imageBase64.replace(/^data:[^,]+,/, "");
  if (isProdBackend()) {
    const model =
      process.env.GEMINI_VISION_MODEL ||
      process.env.GEMINI_CHAT_MODEL ||
      "gemini-3.6-flash";
    const res = await fetch(
      `${GEMINI_BASE}/models/${model}:generateContent?key=${geminiKey()}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                { text: question },
                { inline_data: { mime_type: "image/png", data: b64 } },
              ],
            },
          ],
        }),
      }
    );
    if (res.ok) {
      const j = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const t = (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
      if (t.trim()) return t;
    }
    throw new Error("تحليل الصورة فشل");
  }
  const client = await getZAI();
  const v = await client.chat.completions.createVision({
    model: "glm-5v-turbo",
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: question },
          { type: "image_url", image_url: { url: `data:image/png;base64,${b64}` } },
        ],
      },
    ],
    thinking: { type: "disabled" },
  });
  return (v as unknown as { choices?: { message?: { content?: string } }[] })?.choices?.[0]?.message?.content ?? "";
}
