// ═══════════════════════════════════════════════════════════════════
// نظام الأصوات من OpenRouter — النسخة المفصولة (أمر المالك V27):
// «الاسبيكر داخل الشات لازم يستخدم موديلات Text-to-Speech حقيقية بس —
// ممنوع موديلات Music/Singing Generation جوه الاسبيكر العادي» +
// «نظام منفصل للغناء داخل Live Voice» + «صفحة اختبار أقدر أقارن فيها
// بنفسي كل المزودين والموديلات والأصوات» + «إعدادات أدمن للمزود
// والموديل والصوت الافتراضي» + «المستخدم يختار صوته من أصوات مزود
// الأدمن الافتراضي».
//
// التصنيف الصريح (إصلاح السبب الجذري لـ«الاسبيكر بيطلع أغنية»):
//  - kind "tts"    → نطق كلامي حقيقي (gpt-audio / gemini-*-tts…) — للاسبيكر
//  - kind "stt"    → تفريغ صوتي (بيقبل audio input) — للمايك
//  - kind "music"  → توليد موسيقى/غناء (عيلة Lyria…) — لنظام الغناء بس!
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import { fetchCatalog } from "./openrouter";
import { isProdBackend } from "./llm";

// V36-3 — HERMES-FIRST (توحيد «رصيفان صوتيان»): كتالوج أصوات
// المستخدمين بقى من هرمس /api/audio/voices/grouped (edge) والنطق عبر
// هرمس POST /api/audio/speak — قايمة OpenRouter تحت (مفصولة tts/stt/music)
// بقت (أ) مصدر أقسام المايك/الغناء اللي هرمس ما عندهوش كتالوج ليهم، و(ب)
// الفولباك الصادق لما هرمس يقع، بعلامة engine في كل رد.

export interface VoiceOptionFull {
  id: string;
  labelAr: string;
}

export type AudioKind = "tts" | "stt" | "music";

// ─── V36-3 — مزودات النطق اللي هرمس بيعرضها في كتالوجه المجمّع ────
// (web_routers/voices.py: providers=[edge(متاح), elevenlabs(محتاج مفتاح)])
// أي موديل من دي ليه مساره الخاص في التنفيذ: POST /api/audio/speak
// بـper-call provider/voice override — مش مسار OpenRouter.
export const HERMES_TTS_PROVIDER_IDS: readonly string[] = ["edge", "elevenlabs"];

export function isHermesTtsProvider(id: string): boolean {
  return HERMES_TTS_PROVIDER_IDS.includes(String(id || "").trim().toLowerCase());
}

export interface AudioProvider {
  id: string; // OpenRouter model id
  name: string;
  provider: string;
  kind: AudioKind; // tts = نطق كلامي · stt = تفريغ · music = موسيقى/غناء
  contextLength: number;
  inputCost: string; // $/M
  outputCost: string; // $/M
  free: boolean;
  voiceCount: number;
  canSing: boolean; // بيقدر يغنّي (لنظام الغناء في اللايف)
}

export interface VoiceDefaults {
  tts: string | null; // default TTS model id (كلامي بس!)
  ttsVoice: string | null; // الصوت الافتراضي للموديل الكلامي
  stt: string | null; // default STT model id
  music: string | null; // موديل الموسيقى/الغناء (لنظام الغناء في اللايف)
}

const DEFAULTS_KEY = "voices.defaults";
const PREVIEW_PROVIDER_ID = "preview/selena";

// ─── هل الموديل ده بتوليد موسيقى/غناء؟ (الفلتر الحاسم) ─────────────
// عيلة Lyria كلها (lyria-2/lyria-3/lyria-realtime…) + عائلات الغناء
// (suno/udio/song/music) = موسيقى، مش نطق كلامي.
// مهم: المطابقة بحدود فواصل (^|[/._-]) — عشان «audio» مبيتلبسش غلط
// لأنه بيحتوي «udio» (اصطدام حقيقي اتصلح بعد اختبار فعلي).
export function isMusicModel(modelId: string): boolean {
  return /(^|[/._-])(lyria|music(?:lm|gen|ai)?|suno|udio|song|ria)([/._-]|$)/i.test(String(modelId || ""));
}

// ─── أصوات Gemini TTS الجاهزة (٣٠ صوت — لموديلات جوجل الكلامية فقط) ───
export const GEMINI_TTS_VOICES: string[] = [
  "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede",
  "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algiernon",
  "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar",
  "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi",
  "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
];

// ─── أصوات المعاينة (z-ai sandbox) ────────────────────────────────
export const PREVIEW_VOICES: VoiceOptionFull[] = [
  { id: "tongtong", labelAr: "تونجتونج — دافئ وواضح" },
  { id: "chuichui", labelAr: "تشويتشوي — حيوي" },
  { id: "xiaochen", labelAr: "شياو تشن — هادئ" },
  { id: "jam", labelAr: "جام — أنيق" },
  { id: "kazi", labelAr: "كازي — واضح" },
  { id: "douji", labelAr: "دوجي — طبيعي" },
  { id: "luodo", labelAr: "لودو — معبّر" },
];

// ─── أنماط الغناء ( لنظام Singing Mode في اللايف) ──────────────────
// بتتحول لبرومبت أسلوبي على موديل الغناء/التلحين — مش أصوات.
export const MUSIC_STYLES: VoiceOptionFull[] = [
  { id: "auto", labelAr: "تلقائي — حسب جو الكلام" },
  { id: "arabic-pop", labelAr: "بوب عربي — إيقاع حيوي" },
  { id: "arabic-ballad", labelAr: "رومانسي هادي — بالاد" },
  { id: "mahraganat", labelAr: "مهرجانات — إيقاع شعبي سريع" },
  { id: "rap", labelAr: "راب عربي — إيقاع كلامي" },
  { id: "rock", labelAr: "روك — طاقة عالية" },
  { id: "children", labelAr: "أطفال — مرح وبسيط" },
  { id: "sad", labelAr: "حزين — بطيء ومؤثر" },
];

export function musicStylePrompt(styleId: string): string {
  switch (styleId) {
    case "arabic-pop": return "modern Arabic pop song, catchy melody, upbeat";
    case "arabic-ballad": return "slow emotional Arabic ballad, warm strings";
    case "mahraganat": return "Egyptian mahraganat shaabi style, fast street beat";
    case "rap": return "Arabic rap flow, strong beat";
    case "rock": return "energetic rock song, guitars and drums";
    case "children": return "playful children song, simple happy melody";
    case "sad": return "sad slow song, melancholic melody";
    default: return "natural pleasant song melody";
  }
}

// ─── جلب المزودين الصوتيين من كتالوج OpenRouter (مصنّفين) ──────────
export async function getAudioProviders(): Promise<AudioProvider[]> {
  const cat = await fetchCatalog();
  const out: AudioProvider[] = [];
  for (const m of cat) {
    const audioIn = m.modalities.includes("audio");
    const audioOut = m.outputModalities.includes("audio");
    if (!audioIn && !audioOut) continue;
    const music = isMusicModel(m.id);
    const kind: AudioKind = music ? "music" : audioOut ? "tts" : "stt";
    const voices = voicesForModel(m.id);
    out.push({
      id: m.id,
      name: m.name,
      provider: m.provider,
      kind,
      contextLength: m.contextLength,
      inputCost: m.inputCost,
      outputCost: m.outputCost,
      free: m.free,
      voiceCount: voices.length,
      canSing: music || /gpt-audio|tts/i.test(m.id),
    });
  }
  return out;
}

/** أصوات موديل معين — كلامي: أصوات جاهزة · موسيقى: أنماط غناء */
export function voicesForModel(modelId: string): VoiceOptionFull[] {
  const id = String(modelId || "");
  // موديلات الموسيقى/الغناء: بتتقاد بالأنماط مش الأصوات
  if (isMusicModel(id)) {
    return MUSIC_STYLES;
  }
  // موديلات جوجل الكلامية (tts/audio بلا lyria) = ٣٠ صوت جاهز
  if (/^google\/.*(tts|audio)/i.test(id) && !isMusicModel(id)) {
    return GEMINI_TTS_VOICES.map((v) => ({ id: v.toLowerCase(), labelAr: v }));
  }
  if (/^openai\/.*(audio|gpt-audio|tts)/i.test(id)) {
    // أصوات OpenAI الجاهزة (alloy ورفاقه)
    return ["Alloy", "Echo", "Fable", "Onyx", "Nova", "Shimmer", "Coral", "Verse", "Ballad", "Sage"].map((v) => ({
      id: v.toLowerCase(),
      labelAr: v,
    }));
  }
  return [{ id: "default", labelAr: "الصوت الافتراضي للموديل" }];
}

// ─── الافتراضيات (الأدمن بيثبتها) — جدول Setting ─────────────────
// إصلاح ذاتي: لو القيمة المخزنة (قبل الفصل) كانت موديل موسيقى في tts
// → بتتعامل كأنها مش موجودة (بترجع null) — الاسبيكر بيرجع للنطق
// الكلامي الحقيقي فورًا بدون أي تدخل يدوي.
export async function getVoiceDefaults(): Promise<VoiceDefaults> {
  const row = await db.setting.findUnique({ where: { key: DEFAULTS_KEY } }).catch(() => null);
  if (!row?.value) return { tts: null, ttsVoice: null, stt: null, music: null };
  try {
    const parsed = JSON.parse(row.value) as Partial<VoiceDefaults>;
    let tts = typeof parsed.tts === "string" ? parsed.tts : null;
    // إصلاح ذاتي للقيم القديمة: موديل موسيقى مثبت كـtts → تجاهل
    if (tts && isMusicModel(tts)) tts = null;
    const ttsVoice = typeof parsed.ttsVoice === "string" ? parsed.ttsVoice : null;
    let music = typeof parsed.music === "string" ? parsed.music : null;
    if (music && !isMusicModel(music)) music = null;
    return { tts, ttsVoice, stt: typeof parsed.stt === "string" ? parsed.stt : null, music };
  } catch {
    return { tts: null, ttsVoice: null, stt: null, music: null };
  }
}

export async function saveVoiceDefaults(patch: Partial<VoiceDefaults>): Promise<VoiceDefaults> {
  const current = await getVoiceDefaults();
  let tts = patch.tts === undefined ? current.tts : patch.tts === null || patch.tts === "" ? null : String(patch.tts).slice(0, 160);
  // حاسم: موديل موسيقى ممنوع يبقى مزود نطق كلامي — بيترفض هنا
  if (tts && isMusicModel(tts)) {
    throw new Error("موديلات الموسيقى/الغناء ممنوعة للنطق الكلامي — ثبتها في تبويب الغناء والموسيقى");
  }
  let ttsVoice =
    patch.ttsVoice === undefined ? current.ttsVoice : patch.ttsVoice === null || patch.ttsVoice === "" ? null : String(patch.ttsVoice).slice(0, 80);
  // الصوت لازم يكون من أصوات الموديل المثبت (لو مثبت موديل)
  // V36-3: مزود هرمس (edge/elevenlabs) — أصواته من كتالوج هرمس الحي
  // (بيتحقق منها في الـroute قبل ما يوصل هنا)؛ الفحص الساكن بتاع
  // OpenRouter هنا بيتخطى لمزودي هرمس بس.
  if (ttsVoice && tts && !isHermesTtsProvider(tts)) {
    const allowed = voicesForModel(tts).map((v) => v.id.toLowerCase());
    if (!allowed.includes(ttsVoice.toLowerCase())) ttsVoice = null;
  }
  if (ttsVoice && !tts) ttsVoice = null;
  const stt = patch.stt === undefined ? current.stt : patch.stt === null || patch.stt === "" ? null : String(patch.stt).slice(0, 160);
  let music = patch.music === undefined ? current.music : patch.music === null || patch.music === "" ? null : String(patch.music).slice(0, 160);
  if (music && !isMusicModel(music)) {
    throw new Error("الموديل ده مش موديل موسيقى/غناء — الغناء محتاج موديل من عائلة الموسيقى");
  }
  const next: VoiceDefaults = { tts, ttsVoice, stt, music };
  await db.setting.upsert({
    where: { key: DEFAULTS_KEY },
    update: { value: JSON.stringify(next) },
    create: { key: DEFAULTS_KEY, value: JSON.stringify(next) },
  });
  return next;
}

// ─── قائمة الأصوات الظاهرة لكل المستخدمين ─────────────────────────
// V36-3 HERMES-FIRST: هرمس /api/audio/voices/grouped هو المصدر الأول —
// نفس الكتالوج اللي صفحة «الصوت» بتقراه، وكل voice_id مرجع ده بينطق
// فعليًا عبر هرمس POST /api/audio/speak من غير أي لمس للكونفج.
// لو هرمس مش متاح → المسار القديم (OpenRouter المثبت / أصوات المعاينة)
// بعلامة engine صادقة — عمرنا ما بنرجّع كتالوج هرمش موجود كأنه حي.
export type UserVoiceListEngine = "hermes" | "openrouter" | "preview";

export async function getUserVoiceList(cookie?: string): Promise<{
  voices: VoiceOptionFull[];
  provider: { id: string; name: string } | null;
  defaultVoice: string | null;
  engine: UserVoiceListEngine;
}> {
  try {
    // استيراد ديناميكي: hermes-audio بيستورد الثوابت من هنا — كده مفيش
    // استيراد دائري على مستوى الموديول
    const { hermesVoiceCatalog } = await import("./hermes-audio");
    const cat = await hermesVoiceCatalog(cookie);
    if (cat && cat.options.length > 0) {
      const defaults = await getVoiceDefaults();
      const defaultVoice =
        defaults.ttsVoice && cat.options.some((v) => v.id === defaults.ttsVoice)
          ? defaults.ttsVoice
          : null;
      return {
        voices: cat.options,
        provider: { id: "edge", name: cat.providerLabelAr },
        defaultVoice,
        engine: "hermes",
      };
    }
  } catch {
    // هرمس وقع → الفولباك الصادق تحت (بعلامة engine غير hermes)
  }
  if (isProdBackend()) {
    const defaults = await getVoiceDefaults();
    if (defaults.tts) {
      const cat = await fetchCatalog().catch(() => []);
      const m = cat.find((c) => c.id === defaults.tts);
      return {
        voices: voicesForModel(defaults.tts),
        provider: { id: defaults.tts, name: m?.name ?? defaults.tts },
        defaultVoice: defaults.ttsVoice,
        engine: "openrouter",
      };
    }
    return { voices: PREVIEW_VOICES, provider: null, defaultVoice: null, engine: "preview" };
  }
  return {
    voices: PREVIEW_VOICES,
    provider: { id: PREVIEW_PROVIDER_ID, name: "سيلينا (معاينة)" },
    defaultVoice: "tongtong",
    engine: "preview",
  };
}
