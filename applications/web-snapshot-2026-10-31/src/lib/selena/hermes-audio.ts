// ═══════════════════════════════════════════════════════════════════
// V36-3 — HERMES-FIRST غلاف قدرات الصوت (توحيد «رصيفان صوتيان»)
// خريطة القدرات §C: الصوت (TTS/ASR/voices) مصدره هرمس /api/audio/*.
// هذا الملف يغلّف الـendpoints الحقيقية من
// snapshot/full/hermes/hermes_cli/web_routers/audio.py + voices.py:
//
//   • GET  /api/audio/voices/grouped (voices.py) — كتالوج الأصوات العربية
//     المجمّع باللهجات (edge: ٣٢ صوتًا / ١٠ لهجات) — نفس الكاش اللي هرمس
//     بيحمله ١٠ دقايق. الرد: {ok, provider:"edge", count, dialects,
//     sample_text, groups:[{key, label_ar, label_en, voices:[…]}], providers:[…]}.
//   • POST /api/audio/speak (audio.py) — تنفيذ النطق الفعلي، بيقبل per-call
//     {text, provider?, voice?, model?} overrides (seam ‏D13-U24) — يعني أي
//     voice_id من الكتالوج بينطق من غير لمس الكونفج المخزّن. المزودات
//     المقبولة = _BUILTIN_DISPATCH (elevenlabs/openai/deepinfra/minimax/
//     xai/mistral/gemini/neutts/kittentts/piper) + "edge". الحد الأقصى
//     للنص ٢٠٠٠٠ حرف (413 بعد كده). الرد الافتراضي JSON: {ok, data_url,
//     mime_type, provider, voice?, model?, provider_requested?}.
//
// الاستراتيجية (HERMES-FIRST): هرمس هو المصدر الأول؛ أي فشل بيرجع
// null / بيرمي برسالة هرمس الحقيقية — ممنوع أي بيانات وهمية أو فولباك
// صامت. المستدعيين (voices/tts/test routes) بياخدوا قرار الفولباك
// الصريح مع تمييز المصدر (source/engine) في الرد.
//
// المصادقة: gatewayCall("dashboard") بيبعت SELENA_DASHBOARD_TOKEN
// (server-to-server) + كوكي المستخدم للتوجيه/المحاسبة — نفس نمط
// skills route.
// ═══════════════════════════════════════════════════════════════════
import { gatewayCall } from "./gateway";
import type { VoiceOptionFull } from "./voices";

// ─── أشكال ردود هرمس (مرآة web_routers/voices.py) ─────────────────
export interface HermesVoiceEntry {
  voice_id: string; // ar-EG-SalmaNeural
  locale: string; // ar-EG
  country_ar: string; // مصر
  gender: string; // Female
  gender_ar: string; // أنثى
  friendly: string; // SalmaNeural
}

export interface HermesVoiceGroup {
  key: string; // egypt | gulf | levant | iraq | yemen | maghreb | other
  label_ar: string; // عربي مصري
  label_en: string; // Egyptian
  voices: HermesVoiceEntry[];
}

export interface HermesVoiceProviderEntry {
  id: string; // edge | elevenlabs
  label_ar: string; // «Edge TTS — مجاني وفوري»
  available: boolean; // elevenlabs = false بلا مفتاح API
  count?: number;
  endpoint?: string;
}

export interface HermesGroupedVoices {
  ok: boolean;
  provider: string; // "edge"
  available: boolean;
  count: number;
  dialects: number;
  sample_text?: string;
  groups: HermesVoiceGroup[];
  providers: HermesVoiceProviderEntry[];
  error?: string;
  detail?: string;
}

/** نتيجة جلب الكتالوج — صادقة: ok:false مع سبب حقيقي (مش قايمة فاضية صامتة) */
export type HermesCatalogResult =
  | { ok: true; payload: HermesGroupedVoices }
  | { ok: false; reason: string };

// ─── كاش محلي (ذاكرة العملية بس — ممنوع middleware إضافي) ─────────
// هرمس نفسه كاشش كتالوج edge ١٠ دقايق؛ إحنا ٥ دقايق كفاية للتوحيد.
// الفشل (هرمس مش متاح) بيتكاش سالبًا ٦٠ ثانية عشان مسار النطق
// (اللي بيسأل عن عضوية الصوت قبل كل نداء) ميطرقعش على باك-إند واقع.
const CATALOG_TTL_MS = 5 * 60_000;
const CATALOG_NEG_TTL_MS = 60_000;
let catalogCache: { payload: HermesGroupedVoices | null; at: number } | null = null;

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

/** تطبيع رد هرمس الخام لأشكالنا المطبوعة (حقول ناقصة = قيم فاضية آمنة) */
function normalizeGrouped(raw: Record<string, unknown>): HermesGroupedVoices | null {
  const groupsRaw = Array.isArray(raw.groups) ? raw.groups : [];
  const groups: HermesVoiceGroup[] = [];
  for (const g of groupsRaw) {
    if (!isRecord(g)) continue;
    const voices: HermesVoiceEntry[] = [];
    for (const v of Array.isArray(g.voices) ? g.voices : []) {
      if (!isRecord(v)) continue;
      const voiceId = String(v.voice_id ?? "").trim();
      if (!voiceId) continue;
      voices.push({
        voice_id: voiceId,
        locale: String(v.locale ?? ""),
        country_ar: String(v.country_ar ?? ""),
        gender: String(v.gender ?? ""),
        gender_ar: String(v.gender_ar ?? ""),
        friendly: String(v.friendly ?? voiceId),
      });
    }
    if (!voices.length) continue;
    groups.push({
      key: String(g.key ?? `group-${groups.length + 1}`),
      label_ar: String(g.label_ar ?? "").trim(),
      label_en: String(g.label_en ?? "").trim(),
      voices,
    });
  }
  if (!groups.length) return null; // كتالوج فاضي = فشل، مش نجاح صامت
  const providersRaw = Array.isArray(raw.providers) ? raw.providers : [];
  const providers: HermesVoiceProviderEntry[] = providersRaw
    .filter(isRecord)
    .map((p) => ({
      id: String(p.id ?? "").trim(),
      label_ar: String(p.label_ar ?? p.id ?? "").trim(),
      available: Boolean(p.available),
      count: Number(p.count ?? 0) || 0,
      endpoint: typeof p.endpoint === "string" ? p.endpoint : undefined,
    }))
    .filter((p) => Boolean(p.id));
  return {
    ok: true,
    provider: String(raw.provider ?? "edge"),
    available: true,
    count: Number(raw.count ?? 0) || groups.reduce((n, g) => n + g.voices.length, 0),
    dialects: Number(raw.dialects ?? 0) || groups.length,
    sample_text: typeof raw.sample_text === "string" ? raw.sample_text : undefined,
    groups,
    providers,
  };
}

// ─── جلب كتالوج هرمس المجمّع (كاش ٥ دقايق) ────────────────────────
export async function fetchHermesGroupedVoices(cookie?: string): Promise<HermesCatalogResult> {
  const now = Date.now();
  if (
    catalogCache &&
    now - catalogCache.at <
      (catalogCache.payload ? CATALOG_TTL_MS : CATALOG_NEG_TTL_MS)
  ) {
    return catalogCache.payload
      ? { ok: true, payload: catalogCache.payload }
      : { ok: false, reason: "hermes_unreachable" };
  }
  try {
    const res = await gatewayCall(
      "dashboard",
      "/api/audio/voices/grouped",
      "GET",
      undefined,
      undefined,
      cookie ?? "",
      20000
    );
    if (res.ok && !res.truncated && isRecord(res.data)) {
      const d = res.data;
      if (d.ok === true) {
        const payload = normalizeGrouped(d);
        if (payload) {
          catalogCache = { payload, at: now };
          return { ok: true, payload };
        }
        // ok:true بس groups فاضية — مصدر غير مفهوم = فشل صادق
        catalogCache = { payload: null, at: now };
        return { ok: false, reason: "empty_catalog" };
      }
      // ok:false من هرمس نفسه (edge_list_failed…) — سبب هرمس الحقيقي
      const reason = String(d.error ?? d.detail ?? "edge_list_failed");
      catalogCache = { payload: null, at: now };
      return { ok: false, reason };
    }
    catalogCache = { payload: null, at: now };
    return { ok: false, reason: `hermes_http_${res.status}` };
  } catch {
    // شبكة/تايمآوت — هرمش متاحش أصلًا
    catalogCache = { payload: null, at: now };
    return { ok: false, reason: "hermes_unreachable" };
  }
}

// ─── الكتالوج المسطّح لقايمة أصوات المستخدمين ─────────────────────
export interface HermesVoiceCatalog {
  options: VoiceOptionFull[]; // {id: voice_id, labelAr}
  providerLabelAr: string; // «Edge TTS — مجاني وفوري»
  count: number;
  dialects: number;
  sampleText?: string;
}

/** تسمية عربية مقروءة لصوت هرمس: «SalmaNeural (مصر · أنثى)» */
export function hermesVoiceLabelAr(v: HermesVoiceEntry): string {
  const where = [v.country_ar, v.gender_ar].filter(Boolean).join(" · ");
  return where ? `${v.friendly} (${where})` : v.friendly;
}

export async function hermesVoiceCatalog(cookie?: string): Promise<HermesVoiceCatalog | null> {
  const r = await fetchHermesGroupedVoices(cookie);
  if (!r.ok) return null;
  const options: VoiceOptionFull[] = r.payload.groups.flatMap((g) =>
    g.voices.map((v) => ({ id: v.voice_id, labelAr: hermesVoiceLabelAr(v) }))
  );
  const primary = r.payload.providers.find((p) => p.available && p.id === "edge");
  return {
    options,
    providerLabelAr: primary?.label_ar || "Edge TTS (هرمس) — مجاني وفوري",
    count: r.payload.count,
    dialects: r.payload.dialects,
    sampleText: r.payload.sample_text,
  };
}

/** قايمة الأصوات المسطّحة (voice_id فقط) — للطباعة/الاختيار */
export async function hermesVoiceOptions(cookie?: string): Promise<VoiceOptionFull[]> {
  const cat = await hermesVoiceCatalog(cookie);
  return cat ? cat.options : [];
}

/** مجموعة أعضوية الأصوات — فحص سريع قبل توجيه النطق لهرمس (كاش ٥ دقايق) */
export async function hermesVoiceIds(cookie?: string): Promise<Set<string> | null> {
  const r = await fetchHermesGroupedVoices(cookie);
  if (!r.ok) return null; // null = هرمش متاح — المستدعي يكمل المسار القديم
  return new Set(r.payload.groups.flatMap((g) => g.voices.map((v) => v.voice_id)));
}

// ─── تنفيذ النطق عبر هرمس: POST /api/audio/speak ──────────────────
export interface HermesSpeakResult {
  buf: Buffer;
  mime: string; // ميم هرمس الصادق (شمّ الفورمات بيحصل عند المستدعي)
  provider: string;
  voice?: string;
}

/**
 * نطق نص عبر هرمس /api/audio/speak (الرد الافتراضي JSON — بنتجنب
 * ?format=audio عمدًا: gatewayCall بيقرأ الرد كنص JSON، والبايتات الخام
 * هتتكسر؛ الـdata_url base64 بيعبر سليم).
 *
 * بيرمي Error برسالة هرمس الحقيقية عند أي فشل (شبكة/4xx/5xx/رد بلا صوت)
 * — المستدعي هو اللي بياخد قرار الفولباك الصريح مع تمييز المصدر.
 */
export async function hermesSpeakWav(
  text: string,
  opts: { provider?: string; voice?: string; model?: string },
  cookie?: string
): Promise<HermesSpeakResult> {
  const clean = String(text ?? "").trim();
  if (!clean) throw new Error("النص مطلوب للنطق");
  const body: Record<string, string> = { text: clean };
  if (opts.provider) body.provider = String(opts.provider).trim().toLowerCase();
  if (opts.voice) body.voice = String(opts.voice).trim();
  if (opts.model) body.model = String(opts.model).trim();

  const res = await gatewayCall(
    "dashboard",
    "/api/audio/speak",
    "POST",
    body,
    { format: "json" },
    cookie ?? "",
    60000
  );
  if (!res.ok || res.truncated || !isRecord(res.data)) {
    const detail = isRecord(res.data) ? String(res.data.detail ?? "") : "";
    throw new Error(
      `هرمس رجّع ${res.status} للنطق${detail ? `: ${detail.slice(0, 160)}` : ""}`
    );
  }
  const d = res.data;
  if (d.ok !== true) {
    throw new Error(String(d.detail ?? d.error ?? "فشل توليد الصوت من هرمس").slice(0, 200));
  }
  const dataUrl = String(d.data_url ?? "");
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || comma < 0) {
    throw new Error("هرمس رجّع رد نطق من غير صوت (data_url ناقص)");
  }
  const b64 = dataUrl.slice(comma + 1);
  if (!b64) throw new Error("هرمس رجّع صوت فاضي");
  return {
    buf: Buffer.from(b64, "base64"),
    mime: String(d.mime_type ?? "").trim(),
    provider: String(d.provider ?? "").trim(),
    voice: typeof d.voice === "string" && d.voice ? d.voice : undefined,
  };
}

/** HERMES-FIRST (2026-10-05): تحويل صوت→نص عبر مسار هيرمس الحقيقي /api/audio/transcribe.
 *  العقد: {data_url: "data:<mime>;base64,..."} → {ok, transcript, provider}. */
export async function hermesTranscribe(dataUrl: string, cookie?: string): Promise<string> {
  const res = await gatewayCall("dashboard", "/api/audio/transcribe", "POST", { data_url: dataUrl }, undefined, cookie ?? "", 60000);
  if (!res.ok || !isRecord(res.data)) {
    const detail = isRecord(res.data) ? String(res.data.detail ?? "") : "";
    throw new Error(`هرمس رجّع ${res.status} للتفريغ${detail ? `: ${detail.slice(0, 160)}` : ""}`);
  }
  return String(res.data.transcript ?? "").trim();
}
