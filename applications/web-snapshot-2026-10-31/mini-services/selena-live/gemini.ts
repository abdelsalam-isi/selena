// ============ Gemini adapter for the live-engine (production mode) ============
// Active ONLY when SELENA_BACKEND=prod + GEMINI_API_KEY are set.
// Sandbox keeps the z-ai-web-dev-sdk path untouched.
const BASE = "https://generativelanguage.googleapis.com/v1beta";

export function isProd(): boolean {
  return process.env.SELENA_BACKEND === "prod" && !!process.env.GEMINI_API_KEY;
}

function key(): string {
  const k = process.env.GEMINI_API_KEY || "";
  if (!k) throw new Error("GEMINI_API_KEY missing");
  return k;
}

const CHAT_MODEL = process.env.GEMINI_CHAT_MODEL || "gemini-3.6-flash";
const TTS_MODEL = process.env.GEMINI_TTS_MODEL || "gemini-2.5-flash-preview-tts";
const TTS_VOICE = process.env.GEMINI_TTS_VOICE || "Kore";

// ── أصوات Gemini الجاهزة (الحقيقية من المزود) — اختيار المستخدم (V28) ──
const GEMINI_VOICES = [
  "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede",
  "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algieba",
  "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar",
  "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achirda", "Zubenelgenubi",
  "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
];
export function geminiVoices(): string[] {
  return GEMINI_VOICES;
}
function validGeminiVoice(v?: string): string {
  const s = String(v ?? "").trim();
  return GEMINI_VOICES.includes(s) ? s : TTS_VOICE;
}
const CHAT_FALLBACKS = ["gemini-3.5-flash", "gemini-3.1-flash-lite", "gemini-3.6-flash"];

/** pick a non-quota-blocked chat model (cached 2 min) */
let liveModel: string | null = null;
let liveModelAt = 0;
async function pickModel(): Promise<string> {
  if (liveModel && Date.now() - liveModelAt < 120_000) return liveModel;
  const chain = [CHAT_MODEL, ...CHAT_FALLBACKS.filter((m) => m !== CHAT_MODEL)];
  for (const m of chain) {
    try {
      const res = await fetch(`${BASE}/models/${m}:generateContent?key=${key()}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "ping" }] }], generationConfig: { maxOutputTokens: 1 } }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        liveModel = m;
        liveModelAt = Date.now();
        return m;
      }
    } catch {
      continue;
    }
  }
  return CHAT_MODEL;
}

interface GResp {
  candidates?: { content?: { parts?: { text?: string; inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } }[] } }[];
  error?: { message?: string };
}

async function gpost(model: string, body: unknown): Promise<GResp> {
  const res = await fetch(`${BASE}/models/${model}:generateContent?key=${key()}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const json = (await res.json().catch(() => ({}))) as GResp;
  if (!res.ok) throw new Error(json?.error?.message || `gemini ${model} HTTP ${res.status}`);
  return json;
}

function text(res: GResp): string {
  return (res.candidates?.[0]?.content?.parts ?? [])
    .map((p) => (typeof p.text === "string" ? p.text : ""))
    .join("")
    .trim();
}

/** LLM turn — same contract as zai.chat.completions.create → choices[0].message.content */
export async function geminiChatComplete(
  messages: { role: string; content: string }[]
): Promise<string> {
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
  const model = await pickModel();
  const res = await gpost(model, {
    contents,
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    generationConfig: { maxOutputTokens: 1024, temperature: 0.85 },
  });
  return text(res);
}

/** TTS → WAV buffer (same contract as zai.audio.tts.create wav) —
 * voice = صوت المستخدم المختار (V28) أو الافتراضي */
export async function geminiTtsWav(input: string, voice?: string): Promise<Buffer> {
  const res = await gpost(TTS_MODEL, {
    contents: [{ role: "user", parts: [{ text: `اقرأي النص التالي بصوت أنثى دافئ وطبيعي:\n${input}` }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: validGeminiVoice(voice) } } },
    },
  });
  return ttsWavFrom(res);
}

/** 🎵 أداء غنائي (نظام الغناء V27) — نفس الصوت المختار + تعليمات غناء:
 * لحن وطلوع ونزول وإحساس حقيقي. هوية صوت سيلينا محفوظة. */
export async function geminiSingWav(verse: string, voice?: string): Promise<Buffer> {
  const res = await gpost(TTS_MODEL, {
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `غنِّ البيت التالي بأسلوب غنائي جميل طبيعي — بلحن وطلوع ونزول في الصوت وإحساس غنائي حقيقي (مش مجرد نطق):\n${verse}`,
          },
        ],
      },
    ],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: validGeminiVoice(voice) } } },
    },
  });
  return ttsWavFrom(res);
}

/** 🎵 غناء كامل بالمزاكرة عبر موديل موسيقى من OpenRouter (Lyria…) */
export async function openrouterMusicWav(model: string, verse: string): Promise<Buffer> {
  const key = process.env.OPENROUTER_API_KEY || "";
  if (!key) throw new Error("OPENROUTER_API_KEY missing");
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
      stream: true, // OpenRouter يفرض stream للصوت
      messages: [
        {
          role: "user",
          content: `Create a short song verse. The song must actually sing these lyrics with melody, pitch rises and falls, and emotional vocal performance:\n\n${verse}`,
        },
      ],
      audio: { format: "wav" },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`openrouter music ${res.status}`);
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
      };
      const d = ev.choices?.[0]?.delta?.audio?.data ?? ev.choices?.[0]?.message?.audio?.data;
      if (d) chunks.push(d);
    } catch { /* skip */ }
  }
  const joined = chunks.join("");
  if (!joined) throw new Error("openrouter music empty");
  // MP3/ID3 محتمل — نرجعه زي ما هو والعميل بيشمّه بالميم
  return Buffer.from(joined, "base64");
}

/** استخراج WAV من رد Gemini TTS (PCM → هيدر WAV) */
function ttsWavFrom(res: GResp): Buffer {
  const parts = res.candidates?.[0]?.content?.parts ?? [];
  const audio = parts.find((p) => p.inlineData?.data || p.inline_data?.data);
  const b64 = audio?.inlineData?.data ?? audio?.inline_data?.data;
  if (!b64) throw new Error("gemini tts returned no audio");
  const mime = audio?.inlineData?.mimeType ?? audio?.inline_data?.mime_type ?? "audio/L16;rate=24000";
  const sampleRate = Number(mime.match(/rate=(\d+)/)?.[1] || 24000);
  const pcm = Buffer.from(b64, "base64");
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** ASR — same contract as zai.audio.asr.create → { text } */
export async function geminiAsrText(audioBase64: string, mime = "audio/webm"): Promise<string> {
  // V25: توحيد الصوت لـWAV 16k قبل جوجل — المتصفح بيسجل webm/opus وجوجل
  // أضمن مع WAV (اختبار حقيقي على الإنتاج: wav ✓ دايمًا). لو ffmpeg مش
  // موجود بنكمل بالأصللي.
  let b64 = audioBase64;
  let useMime = mime || "audio/webm";
  try {
    const { execFile } = await import("child_process");
    const { promisify } = await import("util");
    const fs = await import("fs");
    const run = promisify(execFile);
    const tmp = `/tmp/live-stt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    fs.writeFileSync(`${tmp}.in`, Buffer.from(audioBase64, "base64"));
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", `${tmp}.in`, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", `${tmp}.wav`], { timeout: 15000 });
    const wav = fs.readFileSync(`${tmp}.wav`);
    fs.rmSync(`${tmp}.in`, { force: true });
    fs.rmSync(`${tmp}.wav`, { force: true });
    if (wav.length > 200) {
      b64 = wav.toString("base64");
      useMime = "audio/wav";
    }
  } catch {
    // كمل بالأصللي — جوجل بيقبل webm في مواضع كتير
  }
  const models = [await pickModel(), CHAT_MODEL];
  let lastErr: unknown = null;
  for (const model of [...new Set(models)]) {
    try {
      const res = await gpost(model, {
        contents: [
          {
            role: "user",
            parts: [
              { inline_data: { mime_type: useMime, data: b64 } },
              { text: "انسخ النص المنطوق في التسجيل ده حرفيًا بلغته الأصلية (غالبًا عربي مصري). رجّع النص بس من غير أي تعليق." },
            ],
          },
        ],
      });
      const t = text(res);
      if (t) return t;
      lastErr = new Error(`${model}: رد فاضي`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("gemini asr failed");
}

/** VLM — same contract as zai createVision → choices[0].message.content */
export async function geminiVisionText(imageBase64: string, prompt: string): Promise<string> {
  let mime = "image/png";
  let b64 = imageBase64;
  if (imageBase64.startsWith("data:")) {
    const comma = imageBase64.indexOf(",");
    mime = imageBase64.slice(5, comma).split(";")[0] || "image/png";
    b64 = imageBase64.slice(comma + 1);
  }
  const model = await pickModel();
  const res = await gpost(model, {
    contents: [{ role: "user", parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: b64 } }] }],
  });
  return text(res);
}
