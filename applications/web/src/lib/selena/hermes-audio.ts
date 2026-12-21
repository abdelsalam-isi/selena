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
  if (!res.ok || res.truncated || !isRecord(res.data)) {
    const detail = isRecord(res.data) ? String(res.data.detail ?? "") : "";
    throw new Error(`هرمس رجّع ${res.status} للتفريغ${detail ? `: ${detail.slice(0, 160)}` : ""}`);
  }
  // AUDIT-D FIX: hermesSpeakWav يتحقق من ok:true، لكن هذا المسار لم
  // يكن يتحقق — فلو هرمس رجّع HTTP 200 مع {ok:false, error} كان
  // transcribe() يثق في "" الفارغة كأنها «صمت» ولا يسقط للسلسلة
  // المحلية أبدًا (فشل صامت يبدو نجاحًا فارغًا). الآن ok:false
  // الصريح يرمي بخطأ هرمس الحقيقي فيسقط للسلسلة كما صُمم لها،
  // بينما غياب حقل ok (توافق خلفي) لا يزال يُقبل كنتيجة.
  if (res.data.ok === false) {
    const detail = String(res.data.detail ?? res.data.error ?? "فشل التفريغ من هرمس").slice(0, 200);
    throw new Error(`هرمس رفض التفريغ: ${detail}`);
  }
  return String(res.data.transcript ?? "").trim();
}

// ─── Phase A — Idea 6: بثّ Hermes الصوتي (WebSocket) ───────────────
// المسار المتدفق الحقيقي في Hermes (web_routers/audio.py):
//   • WS /api/audio/speak-stream — نص تدريجي داخل ← PCM خام (s16le)
//     لحظة جهوز كل جملة (start/sample_rate ثم binary frames ثم end)؛
//     {stop:true} أو قطع الاتصال = barge-in.
//   • WS /api/audio/transcribe-stream — {sample_rate} ثم PCM ثنائي ثم
//     {eos:true} ← {type:"partial"} أثناء الكلام و{type:"final"}.
// الدخول: تذكرة one-use لكل سوكت من POST /api/webapp/socket-ticket
// على سطح Webapp فقط (gateway_ticket=True — المستمع :9120، لا
// الداشبورد :8000)؛ والتذكرة تُستهلك كـ ?ticket= عند الـupgrade.
// القيد المثبت (B6 — هوية، لا كود): التذكرة تتطلب جلسة Hermes
// مسجلة (request.state.session)؛ ورمز S2S المشترك للداشبورد
// (SELENA_DASHBOARD_TOKEN) لا يمنح جلسة على :9120 ولا يعمل وحده
// خلف البوابة (token_works_alone يقبله فقط إن أعطاه المستمع نفسه
// لتطبيق native). لذلك: دوال البث هنا مبنية ومختبرة ضد خادم WS
// بديل، لكنها في الإنتاج اليوم تُرجع HermesStreamUnavailable
// (التذكرة غير قابلة للسك من Selena) فيسقط المستدعي للنسخ الكاملة
// POST بملاحظة صادقة — بلا أي ادعاء بثّ. تفعيل البثّ حيًا يحتاج
// قرار مالك على الهوية (نقطة S2S لسك التذاكر في Hermes، أو جلسة
// Hermes لكل مستخدم) + بوابة SELENA_HERMES_AUDIO_STREAM=1.

export class HermesStreamUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HermesStreamUnavailable";
  }
}

/** بوابة البثّ: مغلقة افتراضيًا — لا تغيير سلوكي بلا قرار صريح. */
export function hermesAudioStreamEnabled(): boolean {
  return process.env.SELENA_HERMES_AUDIO_STREAM === "1";
}

function hermesWebappBase(): string {
  return (process.env.HERMES_WEBAPP_BASE || "http://127.0.0.1:9120").replace(/\/+$/, "");
}

function hermesWebappWsBase(): string {
  const b = hermesWebappBase();
  return b.startsWith("https://") ? "wss://" + b.slice(8) : b.startsWith("http://") ? "ws://" + b.slice(7) : b;
}

/** سك تذكرة one-use لسوكت صوتي واحد من مستمع Webapp (:9120).
 *  يرمي HermesStreamUnavailable عند أي فشل (401 بلا جلسة Hermes،
 *  404 على سطح بلا gateway_ticket، شبكة/مهلة). */
export async function mintHermesSocketTicket(
  socketName: "speak-stream" | "transcribe-stream",
  cookie?: string
): Promise<string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const s2s = process.env.SELENA_DASHBOARD_TOKEN || "";
  if (s2s) headers.Authorization = `Bearer ${s2s}`;
  if (cookie) headers.Cookie = cookie;
  let res: Response;
  try {
    res = await fetch(`${hermesWebappBase()}/api/webapp/socket-ticket`, {
      method: "POST",
      headers,
      body: JSON.stringify({ socket: socketName }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (err) {
    throw new HermesStreamUnavailable(`تعذّر الوصول لمستمع Webapp لسك التذكرة: ${(err as Error).message?.slice(0, 120)}`);
  }
  if (res.status === 401) {
    throw new HermesStreamUnavailable("سك التذكرة يتطلب جلسة Hermes مسجلة (401) — رمز S2S لا يكفي (B6)");
  }
  if (res.status === 404) {
    throw new HermesStreamUnavailable("سك التذكرة غير متاح على هذا السطح (404 — gateway_ticket=False)");
  }
  if (!res.ok) {
    throw new HermesStreamUnavailable(`سك التذكرة فشل: HTTP ${res.status}`);
  }
  const j = (await res.json().catch(() => null)) as { ticket?: string } | null;
  const ticket = typeof j?.ticket === "string" ? j.ticket : "";
  if (!ticket) throw new HermesStreamUnavailable("سك التذكرة رجع بلا تذكرة");
  return ticket;
}

function wsOpen(ws: WebSocket, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new HermesStreamUnavailable("مهلة فتح سوكت Hermes الصوتي")), timeoutMs);
    ws.addEventListener("open", () => {
      clearTimeout(t);
      resolve();
    });
    ws.addEventListener("error", () => {
      clearTimeout(t);
      reject(new HermesStreamUnavailable("فشل فتح سوكت Hermes الصوتي"));
    });
  });
}

function wsBinary(data: unknown): Buffer | null {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (typeof data === "string") return null;
  return null;
}

/** نطق متدفق عبر Hermes speak-stream: نص داخل (تدريجي) ← PCM خام.
 *  يرجع مقاطع PCM + sample_rate؛ والتغليف WAV عند المستدعي
 *  (wrapPcmInWav في tts.ts). أول PCM يصل قبل اكتمال التوليد —
 *  والمستدعي يقيس TTFA من turnStart لا من هنا. */
export async function hermesSpeakStream(
  text: AsyncIterable<string> | string,
  opts: { timeoutMs?: number; onPcm?: (pcm: Buffer, atMs: number) => void; onStart?: (sampleRate: number) => void } = {},
  cookie?: string
): Promise<{ pcmChunks: Buffer[]; sampleRate: number; firstAudioMs: number | null }> {
  const startedAt = Date.now();
  const ticket = await mintHermesSocketTicket("speak-stream", cookie);
  const ws = new WebSocket(`${hermesWebappWsBase()}/api/audio/speak-stream?ticket=${encodeURIComponent(ticket)}`);
  const timeoutMs = opts.timeoutMs ?? 60000;
  const pcmChunks: Buffer[] = [];
  let sampleRate = 24000;
  let firstAudioMs: number | null = null;
  let done = false;
  let failed: Error | null = null;
  const finish = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {
        /* already closed */
      }
      reject(new HermesStreamUnavailable("مهلة بثّ النطق من Hermes"));
    }, timeoutMs);
    ws.addEventListener("message", (ev) => {
      const bin = wsBinary((ev as MessageEvent).data);
      if (bin) {
        if (firstAudioMs === null) firstAudioMs = Date.now() - startedAt;
        pcmChunks.push(bin);
        opts.onPcm?.(bin, Date.now());
        return;
      }
      try {
        const m = JSON.parse(String((ev as MessageEvent).data)) as { type?: string; sample_rate?: number };
        if (m.type === "start") {
          sampleRate = Number(m.sample_rate) || 24000;
          opts.onStart?.(sampleRate);
        } else if (m.type === "end") {
          done = true;
          clearTimeout(timer);
          resolve();
        } else if (m.type === "fallback") {
          failed = new HermesStreamUnavailable("مزود Hermes لم ينتج صوتًا للجمل (fallback)");
          clearTimeout(timer);
          reject(failed);
        }
      } catch {
        /* non-JSON frame — ignore */
      }
    });
    ws.addEventListener("close", (ev) => {
      clearTimeout(timer);
      if (done) resolve();
      else reject(failed ?? new HermesStreamUnavailable(`سوكت النطق أُغلق مبكرًا (code=${(ev as CloseEvent).code})`));
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(failed ?? new HermesStreamUnavailable("خطأ سوكت النطق"));
    });
  });
  await wsOpen(ws, 10000);
  try {
    if (typeof text === "string") {
      if (text) ws.send(JSON.stringify({ text }));
    } else {
      for await (const delta of text) {
        if (delta) ws.send(JSON.stringify({ text: delta }));
      }
    }
    ws.send(JSON.stringify({ done: true }));
  } catch (err) {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    throw new HermesStreamUnavailable(`فشل إرسال النص لسوكت النطق: ${(err as Error).message?.slice(0, 120)}`);
  }
  await finish;
  try {
    ws.close();
  } catch {
    /* ignore */
  }
  return { pcmChunks, sampleRate, firstAudioMs };
}

/** تفريغ متدفق عبر Hermes transcribe-stream: إطارات PCM (s16le
 *  أحادي) داخل ← partials أثناء الكلام + نص نهائي. */
export async function hermesTranscribeStream(
  pcmFrames: AsyncIterable<Buffer>,
  opts: { sampleRate?: number; timeoutMs?: number; onPartial?: (text: string) => void } = {},
  cookie?: string
): Promise<{ transcript: string; provider: string }> {
  const ticket = await mintHermesSocketTicket("transcribe-stream", cookie);
  const ws = new WebSocket(`${hermesWebappWsBase()}/api/audio/transcribe-stream?ticket=${encodeURIComponent(ticket)}`);
  const timeoutMs = opts.timeoutMs ?? 60000;
  const sampleRate = opts.sampleRate ?? 16000;
  let transcript = "";
  let provider = "";
  let done = false;
  let failed: Error | null = null;
  const finish = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {
        /* already closed */
      }
      reject(new HermesStreamUnavailable("مهلة بثّ التفريغ من Hermes"));
    }, timeoutMs);
    ws.addEventListener("message", (ev) => {
      try {
        const m = JSON.parse(String((ev as MessageEvent).data)) as {
          type?: string;
          text?: string;
          transcript?: string;
          provider?: string;
          message?: string;
        };
        if (m.type === "partial" && typeof m.text === "string") opts.onPartial?.(m.text);
        else if (m.type === "final") {
          transcript = String(m.transcript ?? "");
          provider = String(m.provider ?? "");
          done = true;
          clearTimeout(timer);
          resolve();
        } else if (m.type === "error") {
          failed = new HermesStreamUnavailable(`Hermes رفض التفريغ المتدفق: ${String(m.message ?? "transcription failed").slice(0, 160)}`);
          clearTimeout(timer);
          reject(failed);
        }
      } catch {
        /* non-JSON frame — ignore */
      }
    });
    ws.addEventListener("close", (ev) => {
      clearTimeout(timer);
      if (done) resolve();
      else reject(failed ?? new HermesStreamUnavailable(`سوكت التفريغ أُغلق مبكرًا (code=${(ev as CloseEvent).code})`));
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(failed ?? new HermesStreamUnavailable("خطأ سوكت التفريغ"));
    });
  });
  await wsOpen(ws, 10000);
  try {
    ws.send(JSON.stringify({ sample_rate: sampleRate }));
    for await (const frame of pcmFrames) {
      if (frame.length) ws.send(frame);
    }
    ws.send(JSON.stringify({ eos: true }));
  } catch (err) {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    throw new HermesStreamUnavailable(`فشل إرسال الصوت لسوكت التفريغ: ${(err as Error).message?.slice(0, 120)}`);
  }
  await finish;
  try {
    ws.close();
  } catch {
    /* ignore */
  }
  return { transcript: transcript.trim(), provider };
}
