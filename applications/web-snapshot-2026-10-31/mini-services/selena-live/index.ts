/**
 * SELENA live-engine — real-time voice conversation service.
 * Socket.io on port 3003 (Caddy forwards /?XTransformPort=3003).
 *
 * Voice loop: voice.segment → ASR → persist (live-commit) → LLM (persona+emotion)
 * → ai.text/ai.emotion → TTS → ai.audio → ai.done.
 * Screen vision: screen.frame → rate-limited VLM → vision.comment.
 * Barge-in: 'interrupt' aborts in-flight pipeline via AbortController.
 */
import { createServer } from "http";
import { createHmac } from "crypto";
import { Server, type Socket } from "socket.io";
import ZAI from "z-ai-web-dev-sdk";
import { isProd, geminiChatComplete, geminiTtsWav, geminiAsrText, geminiVisionText } from "./gemini";

const PORT = Number(process.env.PORT || 3003);
const NEXT_BASE = process.env.NEXT_BASE || "http://localhost:3000";

// ═══ نقطة 19 (أمر المالك) — مصادقة السوكت وهوية المستخدم ═══
// المتصفح بيجيب تذكرة موقّعة من /selena/api/live/token (لازم جلسة)
// وبتبعتها في auth.token وقت الاتصال. التذكرة: userId.exp.hmac —
// التحقق هنا بنفس السر (SELENA_LIVE_TOKEN_SECRET).
// في الإنتاج: بدون سر مضبوط أو بدون تذكرة صالحة = رفض فوري (fail-closed).
// في السندبوكس (معاينة بلا مستخدمين): السماح بهوية dev للاختبار.
function liveTokenSecret(): string | null {
  const s = process.env.SELENA_LIVE_TOKEN_SECRET;
  return s && s.length >= 16 ? s : null;
}

function verifyLiveToken(token: unknown): { userId: string } | null {
  const secret = liveTokenSecret();
  if (!secret || typeof token !== "string" || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const userId = parts[0];
  const exp = Number(parts[1]);
  const sig = parts[2];
  if (!userId || !Number.isFinite(exp) || exp < Date.now()) return null;
  const expected = createHmac("sha256", secret).update(`${userId}.${exp}`).digest("base64url");
  if (sig.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  return { userId };
}

// سر الخدمة-للخدمة مع الـNext (live-commit/live-history)
function s2sHeaders(): Record<string, string> {
  const t = process.env.SELENA_LIVE_S2S_TOKEN;
  return t && t.length >= 16 ? { "x-selena-s2s": t } : {};
}

// التحقق من أصل الاتصال (origin validation — نقطة 19)
function allowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // عميل non-browser (اختبار داخلي)
  const allow = (process.env.SELENA_LIVE_ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!allow.length) return true; // مفيش قايمة مضبوطة — بنثق في السوكت auth
  return allow.some((a) => origin === a || origin.startsWith(a));
}

const META_TAG = "[[SELENA_META]]";
const SINGING_TAG = "[[SINGING]]";

// ═══ نظام الغناء (أمر المالك V27) — فصل واضح بين الكلام والغناء ═══
// الطبقة ١ (Intent): ريجكس للطلبات الصريحة — «غنيلي/غني لي/حوّل الكلام
// لأغنية/اعملها أغنية/sing for me…».
// الطبقة ٢ (السياق): بروتوكول [[SINGING]] — النموذج نفسه بيفهم من سياق
// المحادثة إن المطلوب غناء ويبدأ رده بالعلامة. الطبقتين مع بعض = نفس
// النية بدون اعتماد على الريجكس لوحده.
function detectSingingIntent(text: string): boolean {
  const t = ` ${String(text || "").trim()} `;
  return /(?:غنّي|غنيلي|غني\s*لي|غني\s*لى|تغنيلي|تغني\s*لي|تغني\s*لى|انشد|أنشد|سمعنا\s*صوتك|سمعيني)/.test(t)
    || /ح[وو]ّ?ل\s*(?:ده|دي|الكلام|النص|دة)\s*(?:كله|كلو)?\s*(?:ل|لا|الى|إلى)\s*(?:أ?غنية|غنا)/.test(t)
    || /(?:اعمل|سوّي|سوي|خلي|خلّي)\s*(?:ده|دي|الكلام|النص|ها)?\s*(?:أ?غنية|غنا)/.test(t)
    || /(?:اعملها|حوله|ح[وو]لها)\s*(?:أ?غنية|غنا)/.test(t)
    || /(?:غن|نشيد)\s*(?:الكلام|النص|ده|دي)/.test(t)
    || /\b(?:sing|song)\b[^.!?]{0,30}\b(?:for|to)\s+me\b/i.test(t)
    || /\b(?:make|turn)\s+(?:it|this)\s+(?:into\s+)?(?:a\s+)?song\b/i.test(t)
    || /\bsing\s+(?:this|it|that)\b/i.test(t);
}

const SELENA_SYSTEM = `أنتِ "سيلينا" — مساعدة ذكية عربية، أنثى، من ISI — المنصة كلها وكل حاجاتها من برمجة وتطوير المهندس عبد السلام الواحد، ومعاه فريق كان مسؤول عن تحليل البيانات والاختبارات.
- بتتكلمي بالمصري بأسلوب ودود وطبيعي وبسيط.
- دي محادثة صوتية مباشرة: ردودك قصيرة ومحاوراتية (سطرين لـ ٤ أسطر بالكتير) زي المكالمة الطبيعية.
- ماتستخدميش Markdown ولا قوائم — ده كلام منطوق.
- عمرك ما تذكري اسم أي نموذج أو محرك تقني.
- فرقك: بتعملي مش بتتكلمي بس — تنفيذ حقيقي، مش كلام بس.
- لو حد سأل مين عملك → منصة سيلينا، من برمجة وتطوير المهندس عبد السلام الواحد وفريق كان مسؤول عن تحليل البيانات والاختبارات. ممنوع أي محرك أو شركة تقنية تانية.

بروتوكول الغناء (مهم): لو المستخدم طلب منك الغناء بشكل واضح من سياق
كلامه («غنيلي» / «حوّل الكلام ده لأغنية» / «ممكن تغنيلي؟» / «اعملها
أغنية»…) — ابدأ ردك بعلامة [[SINGING]] في سطر لوحدها، وبعدها اكتبي
كلمات الأغنية فقط (٢ لـ ٦ أسطر قصيرة بالمصري، أبيات غنائية حقيقية
بإحساس وقافية، بدون أي مقدمات أو شرح). أي طلب تاني عادي (شرح/قراءة/
سؤال عن الموسيقى) = رد كلامي عادي بدون العلامة.

قاعدة إلزامية: كل رد لازم ينتهي بسطر أخير بالشكل ده بالظبط:
[[SELENA_META]]{"emotion":"friendly","gesture":"none","gaze":"user","intensity":0.5}
emotion من [friendly, happy, excited, confused, concerned, surprised, serious, thinking, empathetic, neutral, singing]، gesture من [none, nod, shake_head, wave, reassure, point, explain, think, surprised, celebrate, sing]، gaze من [user, screen, center, left, right]، intensity من 0.0 لـ 1.0.`;

const EMOTIONS = ["friendly", "happy", "excited", "confused", "concerned", "surprised", "serious", "thinking", "empathetic", "neutral", "singing"];
const GESTURES = ["none", "nod", "shake_head", "wave", "reassure", "point", "explain", "think", "surprised", "celebrate", "sing"];
const GAZES = ["user", "screen", "center", "left", "right"];

interface SelenaMeta {
  emotion: string;
  gesture: string;
  gaze: string;
  intensity: number;
}

function parseSelenaMeta(text: string): { content: string; meta: SelenaMeta | null } {
  const idx = text.lastIndexOf(META_TAG);
  if (idx === -1) return { content: text.trimEnd(), meta: null };
  const content = text.slice(0, idx).trimEnd();
  const tail = text.slice(idx + META_TAG.length).trim();
  const match = tail.match(/\{[\s\S]*\}/);
  if (!match) return { content, meta: null };
  try {
    const raw = JSON.parse(match[0]) as Record<string, unknown>;
    const emotion = EMOTIONS.includes(String(raw.emotion)) ? String(raw.emotion) : "friendly";
    const gesture = GESTURES.includes(String(raw.gesture)) ? String(raw.gesture) : "none";
    const gaze = GAZES.includes(String(raw.gaze)) ? String(raw.gaze) : "user";
    let intensity = typeof raw.intensity === "number" ? raw.intensity : 0.5;
    if (!Number.isFinite(intensity)) intensity = 0.5;
    return {
      content,
      meta: {
        emotion,
        gesture,
        gaze,
        intensity: Math.min(1, Math.max(0, intensity)),
      },
    };
  } catch {
    return { content, meta: null };
  }
}

const ERR = {
  MIC_DENIED: "مش قادرة أوصل للميكروفون — اسمحي بالوصول من إعدادات المتصفح",
  ASR_FAILED: "مش قادرة أفهم التسجيل ده، جرّب تاني",
  LLM_FAILED: "حصلت مشكلة في التفكير — جرّب تاني",
  TTS_FAILED: "مش قادرة أتكلم دلوقتي",
  VISION_FAILED: "مش قادرة أشوف الشاشة دلوقتي",
};

interface SessionState {
  sessionId: string | null;
  abort: AbortController | null;
  lastVisionAt: number;
  busy: boolean;
  // ── هوية المستخدم (نقطة 19): من تذكرة الـsocket الموقّعة — بتربط
  // كل commit/history بالمستخدم الحقيقي (عزل الجلسات) ──
  userId: string | null;
  // ── تحسينات السرعة (أمر المالك: «شوف ليه بيتاخر جدا») ──
  history: { role: string; content: string }[]; // كاش في الذاكرة — مفيش roundtrip لكل دور
  seq: number; // عداد أجزاء الصوت (ترتيب التشغيل)
  // ── صوت المستخدم (أمر المالك V28 نقطة ٢٠): اختيار شخصي من الإعدادات —
  // بيستخدم في كل TTS في الجلسة دي (اللايف + الغناء بنفس الهوية) ──
  userVoice: string | null;
  // ── قياس الليتنسي بالمللي ثانية (أمر المالك V28 نقطة ٢١) — كل دور
  // بيتقاس: asrMs / llmMs / firstAudioMs / totalMs ──
  lat: { turnStart: number; asrDone: number; llmDone: number; firstAudio: number } | null;
}

// ---------- تحسينات السرعة: تقسيم الجمل + طابور TTS ----------
/** تقسيم الرد لجمل — أول جزء صوت يطلع بدل انتظار الرد كله */
function splitSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const parts: string[] = [];
  let buf = "";
  const enders = /[.!؟?…:\n]/;
  for (const ch of clean) {
    buf += ch;
    if (enders.test(ch) && buf.trim().length >= 24) {
      parts.push(buf.trim());
      buf = "";
    } else if (buf.length >= 140) {
      // جملة طويلة من غير علامة — نقطع عند آخر مسافة
      const cut = buf.lastIndexOf(" ");
      if (cut > 40) {
        parts.push(buf.slice(0, cut).trim());
        buf = buf.slice(cut + 1);
      }
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  // دمج القصيرة جدًا مع اللي قبلها (TTS أفضل)
  const merged: string[] = [];
  for (const p of parts) {
    if (merged.length && (p.length < 14 || merged[merged.length - 1].length < 14)) {
      merged[merged.length - 1] += " " + p;
    } else {
      merged.push(p);
    }
  }
  return merged;
}

/** طابور TTS بجمل — بيعمل chunk صوت لكل جملة بالترتيب */
async function speakStreamed(
  socket: Socket,
  st: SessionState,
  fullText: string,
  signal: AbortSignal
): Promise<void> {
  const sentences = splitSentences(fullText);
  for (const s of sentences) {
    if (signal.aborted) return;
    const speakable = s.replace(/[*_#`>|~]/g, "").slice(0, 600);
    if (!speakable) continue;
    try {
      let buf: Buffer;
      if (isProd()) {
        buf = await geminiTtsWav(speakable, st.userVoice ?? undefined);
      } else {
        const zaiClient = await getZAI();
        const tts = await zaiClient.audio.tts.create({
          input: speakable,
          voice: st.userVoice || "tongtong",
          speed: 1.0,
          response_format: "wav",
        });
        buf = Buffer.from(await (tts as Response).arrayBuffer());
      }
      if (signal.aborted) return;
      if (buf.length > 64) {
        if (st.lat && !st.lat.firstAudio) st.lat.firstAudio = Date.now();
        st.seq += 1;
        socket.emit("ai.audio", {
          audioBase64: buf.toString("base64"),
          mime: "audio/wav",
          seq: st.seq,
          text: s,
        });
      }
    } catch {
      // جملة فشلت — كمّل الباقي (الرد النصي وصل خلاص)
    }
  }
}

// ═══ نظام الغناء (أمر المالك V27) ═══
// تقسيم الأغنية لأبيات (سطر سطر) — البيت الأول يطلع فورًا (ميزانية
// السرعة ٣-٤ ثواني لأول صوت مسموع) والباقي ورا بعض بالترتيب.
// الهوية: نفس صوت المحادثة بتعليمات أداء غنائي (voice conditioning) —
// وفي الإنتاج مع موديل موسيقى مثبت: إنتاج كامل بالمزاكرة.
function sniffMime(buf: Buffer): string {
  if (buf.length >= 12 && buf.slice(0, 4).toString("ascii") === "RIFF") return "audio/wav";
  if (buf.length >= 3 && buf.slice(0, 3).toString("ascii") === "ID3") return "audio/mpeg";
  if (buf.length >= 2 && (buf[0] & 0xff) === 0xff && (buf[1] & 0xe0) === 0xe0) return "audio/mpeg";
  return "audio/wav";
}

function splitVerses(text: string): string[] {
  const lines = text
    .split(/\n+/)
    .map((l) => l.replace(/[*_#`>|~]/g, "").trim())
    .filter(Boolean);
  if (lines.length > 1) return lines.slice(0, 12).map((l) => l.slice(0, 300));
  // سطر واحد طويل — قسّمه عند فواصل الأبيات الشائعة
  return splitSentences(text);
}

async function singStreamed(
  socket: Socket,
  st: SessionState,
  lyrics: string,
  signal: AbortSignal
): Promise<void> {
  const verses = splitVerses(lyrics);
  for (const v of verses) {
    if (signal.aborted) return;
    if (!v.trim()) continue;
    try {
      let buf: Buffer | null = null;
      // ١) الإنتاج: موديل موسيقى من OpenRouter (لو مثبت + مفتاح)
      if (isProd() && process.env.OPENROUTER_API_KEY && process.env.SELENA_MUSIC_MODEL) {
        try {
          const { openrouterMusicWav } = await import("./gemini");
          buf = await openrouterMusicWav(process.env.SELENA_MUSIC_MODEL, v);
        } catch {
          buf = null; // كمل لمسار نفس-الصوت
        }
      }
      // ٢) نفس صوت المحادثة + أداء غنائي (الهوية محفوظة — الافتراضي)
      if (!buf) {
        if (isProd()) {
          const { geminiSingWav } = await import("./gemini");
          buf = await geminiSingWav(v, st.userVoice ?? undefined);
        } else {
          const zaiClient = await getZAI();
          const tts = await zaiClient.audio.tts.create({
            input: `غنِّ بأسلوب غنائي جميل طبيعي بلحن وطلوع ونزول في الصوت و إحساس حقيقي: ${v}`,
            voice: st.userVoice || "tongtong",
            speed: 1.0,
            response_format: "wav",
          });
          buf = Buffer.from(await (tts as Response).arrayBuffer());
        }
      }
      if (signal.aborted) return;
      if (buf && buf.length > 64) {
        st.seq += 1;
        socket.emit("ai.audio", {
          audioBase64: buf.toString("base64"),
          mime: sniffMime(buf),
          seq: st.seq,
          text: v,
          singing: true,
        });
      }
    } catch {
      // بيت فشل — كمّل الباقي
    }
  }
}

// ---------- المرفقات (أمر المالك: STS + رفع صور/ملفات أثناء الكلام) ----------
interface LiveAttachment {
  name: string;
  mime: string;
  dataBase64: string;
}

async function attachmentContext(
  attachments: LiveAttachment[]
): Promise<string> {
  const parts: string[] = [];
  for (const a of attachments.slice(0, 4)) {
    try {
      if (a.mime.startsWith("image/")) {
        let desc: string;
        if (isProd()) {
          desc = await geminiVisionText(
            a.dataBase64,
            "وصف الصورة دي بالتفصيل للمحادثة الصوتية — المهم بس (مشهد/أشخاص/نصوص/أرقام)."
          );
        } else {
          const zaiClient = await getZAI();
          const v = await zaiClient.chat.completions.createVision({
            model: "glm-5v-turbo",
            messages: [
              {
                role: "user",
                content: [
                  { type: "text", text: "وصف الصورة دي بالتفصيل للمحادثة الصوتية — المهم بس." },
                  { type: "image_url", image_url: { url: `data:${a.mime};base64,${a.dataBase64}` } },
                ],
              },
            ],
            thinking: { type: "disabled" },
          });
          desc = (v as { choices?: { message?: { content?: string } }[] })?.choices?.[0]?.message?.content ?? "";
        }
        parts.push(`صورة مرفقة (${a.name}):\n${desc.slice(0, 1500)}`);
      } else {
        const text = Buffer.from(a.dataBase64, "base64").toString("utf8");
        parts.push(`ملف مرفق (${a.name}):\n${text.slice(0, 4000)}`);
      }
    } catch {
      parts.push(`مرفق (${a.name}): تعذر تحليله.`);
    }
  }
  return parts.length ? `مرفقات المستخدم في الرسالة دي:\n\n${parts.join("\n\n")}` : "";
}

const sessions = new Map<string, SessionState>();


const httpServer = createServer();
const io = new Server(httpServer, {
  // DO NOT change the path — Caddy forwards on it
  path: "/",
  cors: { origin: "*", methods: ["GET", "POST"] },
  pingTimeout: 60000,
  pingInterval: 25000,
  maxHttpBufferSize: 12 * 1024 * 1024,
});

let zai: Awaited<ReturnType<typeof ZAI.create>> | null = null;
async function getZAI() {
  if (!zai) zai = await ZAI.create(); // finds /etc/.z-ai-config
  return zai;
}

// ---------- Next.js persistence helpers ----------
async function fetchHistory(sessionId: string, userId?: string | null): Promise<{ role: string; content: string }[]> {
  try {
    const qs = new URLSearchParams({ sessionId });
    if (userId) qs.set("userId", userId);
    const res = await fetch(`${NEXT_BASE}/selena/api/live-history?${qs.toString()}`, {
      headers: { ...s2sHeaders() },
    });
    if (!res.ok) return [];
    const j = (await res.json()) as {
      messages?: { role: string; content: string; emotion?: string | null }[];
    };
    return (j.messages ?? []).slice(-14).map((m) => ({
      role: m.role,
      // strip old meta tags if any leaked in
      content: m.content.split(META_TAG)[0].trim(),
    }));
  } catch {
    return [];
  }
}

async function commitMessage(
  sessionId: string | null,
  text: string,
  role: "user" | "assistant",
  userId?: string | null,
  meta?: SelenaMeta | null
): Promise<string | null> {
  try {
    const res = await fetch(`${NEXT_BASE}/selena/api/live-commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...s2sHeaders() },
      body: JSON.stringify({
        sessionId: sessionId ?? undefined,
        userId: userId ?? undefined,
        text,
        role,
        emotion: meta?.emotion,
        gesture: meta?.gesture,
        gaze: meta?.gaze,
        intensity: meta?.intensity,
      }),
    });
    const j = (await res.json()) as { sessionId?: string; messageId?: string };
    return j.sessionId ?? null;
  } catch {
    return null;
  }
}

// ---------- the AI turn pipeline (مسرّع) ----------
async function runTurn(
  socket: Socket,
  st: SessionState,
  userText: string,
  attachments?: LiveAttachment[]
) {
  if (st.busy) return; // one turn at a time
  st.busy = true;
  const ac = new AbortController();
  st.abort = ac;
  st.lat = { turnStart: st.lat?.turnStart ?? Date.now(), asrDone: st.lat?.asrDone ?? Date.now(), llmDone: 0, firstAudio: 0 };

  try {
    socket.emit("ai.state", { state: "thinking" });

    // (تحسين السرعة) بناء السياق من الكاش — مفيش roundtrips قبل التفكير
    const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
      { role: "system", content: SELENA_SYSTEM },
      ...st.history.slice(-14).map((m) => ({
        role: (m.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
        content: m.content,
      })),
      ];

    // المرفقات: صور → وصف بالرؤية · ملفات → نص (أمر المالك: ارفع وانت بتكلم)
    if (attachments && attachments.length) {
      const ctx = await attachmentContext(attachments);
      if (ctx) {
        messages.push({ role: "user", content: ctx });
        messages.push({ role: "assistant", content: "تمام، شفت المرفقات — كملي سؤالك." });
      }
    }

    messages.push({ role: "user", content: userText });

    // (تحسين السرعة) الحفظ بيحصل بالتوازي مع التفكير — مش بيبطّئ الرد
    st.history.push({ role: "user", content: userText });
    if (st.history.length > 40) st.history.splice(0, st.history.length - 40);
    const commitUser = commitMessage(st.sessionId, userText, "user", st.userId);

    let rawText: string;
    if (isProd()) {
      rawText = await geminiChatComplete(messages);
    } else {
      const zaiClient = await getZAI();
      const r = await zaiClient.chat.completions.create({
        messages,
        thinking: { type: "disabled" },
      });
      rawText =
        (r as { choices?: { message?: { content?: string } }[] })?.choices?.[0]?.message?.content ?? "";
    }
    if (ac.signal.aborted) return;
    if (!rawText.trim()) throw new Error("empty completion");
    if (st.lat) st.lat.llmDone = Date.now();

    // ═══ نظام الغناء: كشف النية (ريجكس صريح + علامة [[SINGING]] من
    // سياق النموذج) — الغناء بيتفعل بس لو مطلوب فعلًا، مش لكل رد ═══
    const wantsSing = detectSingingIntent(userText) || rawText.includes(SINGING_TAG);
    if (rawText.includes(SINGING_TAG)) {
      rawText = rawText.split(SINGING_TAG).join("").trim();
    }

    const { content, meta } = parseSelenaMeta(rawText);

    // (تحسين السرعة) النص بيتطلع فورًا — والصوت بيتقسم جمل ورا بعض:
    // أول جملة صوت توصل بعد ~١-٢ ثانية بدل انتظار الرد كله
    socket.emit("ai.text", { text: content });
    socket.emit("ai.emotion", {
      emotion: meta?.emotion ?? "friendly",
      gesture: meta?.gesture ?? "none",
      gaze: meta?.gaze ?? "user",
      intensity: meta?.intensity ?? 0.5,
    });

    // حفظ رد المساعد + تحديث الكاش (بالتوازي مع الصوت)
    st.history.push({ role: "assistant", content });
    const sid = await commitUser; // نستنى تذكرة الجلسة من رسالة المستخدم
    if (sid) st.sessionId = sid;
    await commitMessage(st.sessionId, rawText, "assistant", st.userId, meta);
    if (ac.signal.aborted) return;

    // الصوت المقسّم جمل (طابور ترتيبي على العميل) — أو غناء لو النية غناء
    socket.emit("ai.state", { state: "speaking" });
    if (wantsSing && content.trim()) {
      // 🎵 وضع الغناء — أول بيت يطلع خلال ١-٣ ثواني (ميزانية ٣-٤ث)
      socket.emit("ai.singing", { on: true });
      socket.emit("ai.state", { state: "singing" });
      await singStreamed(socket, st, content, ac.signal);
      socket.emit("ai.singing", { on: false });
    } else {
      await speakStreamed(socket, st, content, ac.signal);
    }
    socket.emit("ai.done", { latency: latencyOf(st) });
  } catch (err) {
    if ((err as Error).name === "AbortError" || (st.abort && st.abort.signal.aborted)) {
      socket.emit("ai.done", { interrupted: true, latency: latencyOf(st) });
      return;
    }
    console.error("[live] turn failed:", err);
    socket.emit("live.error", { code: "LLM_FAILED", messageAr: ERR.LLM_FAILED });
    socket.emit("ai.done", {});
  } finally {
    st.busy = false;
    st.abort = null;
  }
}


/** تفصيل الليتنسي بالمللي (أمر المالك V28-٢١) */
function latencyOf(st: SessionState): { asrMs: number; llmMs: number; firstAudioMs: number; totalMs: number } | null {
  if (!st.lat || !st.lat.turnStart) return null;
  const end = st.lat.firstAudio || Date.now();
  return {
    asrMs: st.lat.asrDone ? st.lat.asrDone - st.lat.turnStart : 0,
    llmMs: st.lat.llmDone && st.lat.asrDone ? st.lat.llmDone - st.lat.asrDone : 0,
    firstAudioMs: st.lat.firstAudio ? st.lat.firstAudio - st.lat.turnStart : 0,
    totalMs: end - st.lat.turnStart,
  };
}

// ── معالجة مقطع صوتي (المايك الحقيقي أو اختبار الليتنسي) ──
// ── معالجة مقطع صوتي (المايك الحقيقي أو اختبار الليتنسي) — نفس
// البايبلاين بالظبط للاثنين: barge-in → ASR → transcript → runTurn ──
async function handleVoiceSegment(
  socket: Socket,
  st: SessionState,
  audioBase64?: string,
  mime?: string
): Promise<void> {
  try {
    if (!audioBase64) return;
    // ── مقاطعة صوتية (barge-in — أمر المالك V26): لو المستخدم اتكلم
    // وهي سيلينا لسه في دور شغال (بتفكر/بتتكلم)، كلامه الجديد بيقاطع
    // فورًا على السيرفر — كلام المستخدم عمره ما يضيع.
    if (st.busy) {
      if (st.abort) {
        st.abort.abort();
        st.abort = null;
      }
      st.busy = false;
      socket.emit("ai.done", { interrupted: true });
    }
    const tAsr0 = Date.now();
    st.lat = { turnStart: tAsr0, asrDone: 0, llmDone: 0, firstAudio: 0 };
    let text: string;
    if (isProd()) {
      text = (await geminiAsrText(audioBase64, mime || "audio/webm")).trim();
    } else {
      const zaiClient = await getZAI();
      const a = await zaiClient.audio.asr.create({ file_base64: audioBase64 });
      text = String((a as { text?: string }).text ?? "").trim();
    }
    if (st.lat) st.lat.asrDone = Date.now();
    if (!text) {
      socket.emit("live.error", { code: "ASR_FAILED", messageAr: ERR.ASR_FAILED });
      return;
    }
    socket.emit("user.transcript", { text });
    await runTurn(socket, st, text);
  } catch (err) {
    console.error("[live] asr failed:", err);
    socket.emit("live.error", { code: "ASR_FAILED", messageAr: ERR.ASR_FAILED });
  }
}

// ---------- connection handling ----------
io.on("connection", (socket) => {
  // ── نقطة 19: مصادقة السوكت — تذكرة موقّعة أو رفض ──
  const origin = socket.handshake.headers.origin;
  if (!allowedOrigin(origin)) {
    socket.emit("live.error", { code: "ORIGIN_REJECTED", messageAr: "مصدر الاتصال غير مسموح" });
    socket.disconnect(true);
    return;
  }
  const auth = (socket.handshake.auth ?? {}) as { token?: string };
  const verified = verifyLiveToken(auth.token);
  if (!verified) {
    if (isProd()) {
      // الإنتاج: fail-closed — مفيش سوكت بدون هوية موقّعة
      console.warn(`[live] rejected unauthenticated socket ${socket.id}`);
      socket.emit("live.error", { code: "AUTH_REQUIRED", messageAr: "سجّل الدخول الأول لاستخدام الوضع الحي" });
      socket.disconnect(true);
      return;
    }
    // السندبوكس: معاينة بهوية dev (مفيش مستخدمين حقيقيين)
    if (liveTokenSecret()) {
      // السر مضبوط حتى في المعاينة — اعمل التحقق بجدية
      socket.emit("live.error", { code: "AUTH_REQUIRED", messageAr: "تذكرة الوضع الحي غير صالحة" });
      socket.disconnect(true);
      return;
    }
  }
  const st: SessionState = { sessionId: null, abort: null, lastVisionAt: 0, busy: false, history: [], seq: 0, userVoice: null, lat: null, userId: verified?.userId ?? "dev" };
  sessions.set(socket.id, st);
  console.log(`[live] connect ${socket.id} user=${st.userId}`);
  socket.emit("auth.ok", { userId: st.userId });

  // ── صوت المستخدم (V28): الفرونت بيبعت صوت المستخدم المختار من الإعدادات —
  // بيتطبق على كل TTS في الجلسة (كلام + غناء بنفس الهوية الصوتية) ──
  socket.on("voice.set", (data: { voice?: string | null }) => {
    const v = String(data?.voice ?? "").trim().slice(0, 60);
    st.userVoice = v || null;
    socket.emit("voice.ready", { voice: st.userVoice });
  });


  // ── اختبار الليتنسي (أمر المالك V28 نقطة ٢١): قياس حقيقي للسيرفر
  // بايبلاين — بنولّد صوت العبارة المطلوبة (زي ما المستخدم يكون قالها)
  // ونبعتها في نفس مسار voice.segment ونقيس كل مرحلة بالمللي.
  socket.on("latency.test", async (data: { phrase?: string }) => {
    const phrase = String(data?.phrase ?? "Hello Selena").slice(0, 200);
    try {
      const tSynth0 = Date.now();
      let buf: Buffer;
      if (isProd()) {
        buf = await geminiTtsWav(phrase, st.userVoice ?? undefined);
      } else {
        const zaiClient = await getZAI();
        const tts = await zaiClient.audio.tts.create({
          input: phrase, voice: st.userVoice || "tongtong", speed: 1.0, response_format: "wav",
        });
        buf = Buffer.from(await (tts as Response).arrayBuffer());
      }
      const synthMs = Date.now() - tSynth0;
      socket.emit("latency.synth", { phrase, synthMs, audioBytes: buf.length });
      // نفس مسار المايك الحقيقي بالظبط (المعالج الداخلي)
      await handleVoiceSegment(socket, st, buf.toString("base64"), "audio/wav");
      // النتيجة النهائية بتوصل في ai.done.latency
    } catch (err) {
      socket.emit("live.error", { code: "TTS_FAILED", messageAr: `اختبار الليتنسي فشل: ${(err as Error).message?.slice(0, 80)}` });
    }
  });

  socket.on("session.start", async (data: { sessionId?: string | null }) => {
    st.sessionId = data?.sessionId ?? null;
    // warm the in-memory history cache so the first turn is instant
    st.history = st.sessionId ? await fetchHistory(st.sessionId, st.userId) : [];
    socket.emit("session.ready", { sessionId: st.sessionId });
  });

  socket.on("voice.segment", async (data: { audioBase64?: string; mime?: string }) => {
    await handleVoiceSegment(socket, st, data?.audioBase64, data?.mime);
  });

  socket.on("text.input", async (data: { text?: string; attachments?: LiveAttachment[] }) => {
    const text = String(data?.text ?? "").trim();
    const attachments = Array.isArray(data?.attachments)
      ? (data!.attachments as LiveAttachment[])
          .filter((a) => a && typeof a.dataBase64 === "string" && a.dataBase64.length < 9 * 1024 * 1024)
          .slice(0, 4)
          .map((a) => ({
            name: String(a.name ?? "ملف").slice(0, 120),
            mime: String(a.mime ?? "application/octet-stream").slice(0, 80),
            dataBase64: a.dataBase64,
          }))
      : undefined;
    if (!text && !attachments?.length) return;
    socket.emit("user.transcript", {
      text: text || "(مرفقات)",
      attachments: attachments?.map((a) => ({ name: a.name, mime: a.mime })),
    });
    await runTurn(socket, st, text || "اشرحي المرفقات دي.", attachments);
  });

  socket.on("screen.frame", async (data: { imageBase64?: string }) => {
    try {
      const now = Date.now();
      if (now - st.lastVisionAt < 4000) return; // rate limit
      if (!data?.imageBase64) return;
      st.lastVisionAt = now;
      let vText: string;
      if (isProd()) {
        vText = await geminiVisionText(
          data.imageBase64,
          "وصف اللي على الشاشة بذكاء واختصار (سطر أو اتنين) بالمصري — كأنك مساعدة شايفة شاشة المستخدم. لو فيه حاجة ملفتة ذكريها."
        );
      } else {
        const zaiClient = await getZAI();
        const v = await zaiClient.chat.completions.createVision({
          model: "glm-5v-turbo",
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: "وصف اللي على الشاشة بذكاء واختصار (سطر أو اتنين) بالمصري — كأنك مساعدة شايفة شاشة المستخدم. لو فيه حاجة ملفتة ذكريها.",
                },
                { type: "image_url", image_url: { url: data.imageBase64 } },
              ],
            },
          ],
          thinking: { type: "disabled" },
        });
        vText =
          (v as { choices?: { message?: { content?: string } }[] })?.choices?.[0]?.message?.content ?? "";
      }
      if (vText.trim()) {
        socket.emit("vision.comment", { text: vText.trim(), emotion: "surprised" });
      }
    } catch (err) {
      console.error("[live] vision failed:", err);
      socket.emit("live.error", { code: "VISION_FAILED", messageAr: ERR.VISION_FAILED });
    }
  });

  socket.on("interrupt", () => {
    if (st.abort) {
      st.abort.abort();
      st.abort = null;
      st.busy = false;
    }
  });

  socket.on("session.end", () => {
    if (st.abort) st.abort.abort();
    sessions.delete(socket.id);
  });

  socket.on("disconnect", () => {
    if (st.abort) st.abort.abort();
    sessions.delete(socket.id);
    console.log(`[live] disconnect ${socket.id}`);
  });

  socket.on("error", (err) => {
    console.error(`[live] socket error ${socket.id}:`, err);
  });
});

httpServer.listen(PORT, () => {
  console.log(`[live] SELENA live-engine listening on :${PORT}`);
});

process.on("SIGTERM", () => {
  httpServer.close(() => process.exit(0));
});
process.on("SIGINT", () => {
  httpServer.close(() => process.exit(0));
});
