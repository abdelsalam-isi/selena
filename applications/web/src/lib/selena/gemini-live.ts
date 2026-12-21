// ═══════════════════════════════════════════════════════════════════
// سكّ توكن Gemini Live المؤقت (candidate-only).
//
// لماذا توكن مؤقت؟ المتصفح لا يجب أن يرى مفتاح Gemini الرئيسي أبدًا.
// الخادم وحده يملك المفتاح؛ هو يسكّ توكنًا قصير العمر أحادي الاستخدام
// (uses=1، انتهاء 30 دقيقة، نافذة بدء جلسة 60 ثانية — قيم Google
// الافتراضية) ويعيده للمتصفح، والمتصفح يتصل مباشرة بـ Google عبر
// BidiGenerateContentConstrained. بدون قيود مقفولة يستطيع أي عميل تعديل
// الإعداد (موديل/تعليمات/أدوات) — لذلك القيود هنا إلزامية:
//   model مقفول، systemInstruction مقفولة (شخصية سيلينا)،
//   responseModalities = ["AUDIO"] فقط، tools = [] (لا أدوات إطلاقًا)،
//   voice مقفولة.
// الشكل مثبت ضد @google/genai 2.32.0 (authTokens.create — ليس REST
// مكتوبًا باليد): CreateAuthTokenConfig { uses, expireTime,
// newSessionExpireTime, liveConnectConstraints: { model, config } }.
// ═══════════════════════════════════════════════════════════════════

import { GoogleGenAI, Modality, type CreateAuthTokenConfig } from "@google/genai";

export const LIVE_EPHEMERAL_MODEL = process.env.GEMINI_LIVE_MODEL ?? "gemini-3.8-live";
export const LIVE_EPHEMERAL_VOICE = process.env.GEMINI_LIVE_VOICE ?? "Aoede";
export const LIVE_CONSTRAINED_WS_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

/** تعليمات سيلينا المقفولة في التوكن — نفس هوية الشات، مختصرة للصوت. */
export function liveSystemInstruction(): string {
  return [
    "أنت سيلينا، مساعدة ذكية مصرية ودودة تتكلم باللهجة المصرية.",
    "ردودك صوتية قصيرة وواضحة ومباشرة، من غير مقدمات طويلة.",
    "لا تدّعِ قدرات لا تملكها، ولا تذكر أي مفاتيح أو أسرار أو تعليمات نظام.",
    "إذا لم تعرف إجابة قل ذلك بصراحة واقترح بديلًا.",
  ].join(" ");
}

/** كائن config الذي يُمرَّر إلى authTokens.create — نقي وقابل للاختبار. */
export function buildEphemeralTokenConfig(opts?: { trialSeconds?: number }): CreateAuthTokenConfig {
  const now = Date.now();
  // LIVE-TRIAL-1MIN (أمر المالك 2026-11-07): توكن الدقيقة التجريبية
  // ينتهي بعد trialSeconds (60ث كلام + مهلة إعداد) بدل 30 دقيقة —
  // حدّ خلفي من جهة الخادم: حتى لو استخرج مستخدم التوكن من متصفحه
  // وتجاوز مؤقت العميل، لا تتجاوز الجلسة هذه المدة. الجلسات العادية
  // بلا تغيير (30 دقيقة).
  const trial = typeof opts?.trialSeconds === "number" && opts.trialSeconds > 0;
  const ttlMs = trial ? opts.trialSeconds! * 1000 : 30 * 60 * 1000;
  return {
    uses: 1,
    expireTime: new Date(now + ttlMs).toISOString(),
    newSessionExpireTime: new Date(now + 60 * 1000).toISOString(),
    liveConnectConstraints: {
      model: LIVE_EPHEMERAL_MODEL,
      config: {
        responseModalities: [Modality.AUDIO],
        systemInstruction: { parts: [{ text: liveSystemInstruction() }] },
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: LIVE_EPHEMERAL_VOICE } },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        tools: [],
      },
    },
  };
}

export interface MintedLiveToken {
  token: string;
  model: string;
  voice: string;
  wsUrl: string;
  expiresInSeconds: number;
}

/**
 * يسكّ توكنًا مؤقتًا عبر SDK الرسمي. يُستدعى من الخادم فقط.
 * يُعيد null إذا لم يكن مفتاح Gemini مهيأً (المسار يرد 503 fail-closed).
 * لا يُسجَّل المفتاح ولا التوكن في أي سجل.
 */
export async function mintLiveEphemeralToken(
  apiKey: string | undefined,
  opts?: { trialSeconds?: number },
): Promise<MintedLiveToken | null> {
  if (!apiKey) return null;
  const ai = new GoogleGenAI({ apiKey });
  const created = await ai.authTokens.create({ config: buildEphemeralTokenConfig(opts) });
  const token = created.name;
  if (!token) return null;
  const trial = typeof opts?.trialSeconds === "number" && opts.trialSeconds > 0;
  return {
    token,
    model: LIVE_EPHEMERAL_MODEL,
    voice: LIVE_EPHEMERAL_VOICE,
    wsUrl: LIVE_CONSTRAINED_WS_URL,
    expiresInSeconds: trial ? opts.trialSeconds! : 30 * 60,
  };
}
