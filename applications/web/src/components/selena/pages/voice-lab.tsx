// ═══════════════════════════════════════════════════════════════════
// معمل الصوت (voice-lab 🔊) — V27: صفحة مقارنة فعلية لكل مزودين الصوت:
// «راجع كل الـProviders المتاحة عبر OpenRouter اللي بتقدم خدمات صوت —
// اعرض المزود والموديلات والأصوات، اسمح بإدخال نص تجريبي وشغّله،
// اعرض النتيجة واللاتنسي والأخطاء، وسمح بإعادة الاختبار — عشان أقدر
// أقارن بنفسي: أفضل صوت مصري/وضوح/طبيعية/لاتنسي/مزود/موديل/صوت».
// + تاب الغناء والموسيقى (موديلات Lyria — مش جوه النطق الكلامي!).
// + تاب التفريغ الصوتي (asr.transcribe).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioLines, Check, Copy, Flame, Mic, Music4, Play, Square, Timer, Wand2, Loader2, Zap, AlertTriangle,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { selenaApi, blobToBase64, type VoiceProviderUi } from "@/lib/selena/client";
import { PageFrame, SectionCard } from "./page-kit";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Spinner, arNum } from "../ui-bits";
import { cn } from "@/lib/utils";

const SAMPLE_TEXT =
  "أهلًا بيكي في معمل الصوت! أنا سيلينا — والصوت اللي بتسمعه ده اتولّد دلوقتي من بوابة الوسائط الحقيقية.";

const MUSIC_SAMPLE = "الصبح نور و أمل\nيوم جديد بيبتسم\nيا جميل اتفائل بالخير\nالدنيا كلها فرح و همه";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

// ─── نتيجة اختبار واحد ────────────────────────────────────────────
interface TestResult {
  key: string; // model|voice
  audioSrc?: string;
  mime?: string;
  latencyMs?: number;
  engine?: string;
  noteAr?: string;
  error?: string;
  at: number;
}

// ═══ تاب مقارنة مزودين النطق (TTS الكلامي) ═══════════════════════
function TtsCompareLab() {
  const [text, setText] = useState("");
  const [providers, setProviders] = useState<{ tts: VoiceProviderUi[]; music: VoiceProviderUi[] } | null>(null);
  // V36-3 — أمانة المصدر: هرمس أولًا، وOpenRouter فولباك صادق معلَن
  const [catSource, setCatSource] = useState<{ source: "hermes" | "fallback"; fallbackReason?: string } | null>(null);
  const [voicesCache, setVoicesCache] = useState<Record<string, { id: string; labelAr: string }[]>>({});
  const [selectedVoice, setSelectedVoice] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, TestResult>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await selenaApi.voices();
      setProviders({ tts: r.providers.tts, music: r.providers.music });
      setCatSource({ source: r.source, fallbackReason: r.fallbackReason });
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "تعذر جلب المزودين");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const getVoices = useCallback(async (modelId: string) => {
    if (voicesCache[modelId]) return voicesCache[modelId];
    try {
      const vs = await selenaApi.voicesFor(modelId);
      setVoicesCache((c) => ({ ...c, [modelId]: vs }));
      return vs;
    } catch {
      return [];
    }
  }, [voicesCache]);

  useEffect(() => {
    // حمّل أصوات كل المزودين الكلاميين مرة واحدة
    if (providers?.tts?.length) {
      for (const p of providers.tts) void getVoices(p.id);
    }
  }, [providers, getVoices]);

  const runTest = async (p: VoiceProviderUi) => {
    const voice = selectedVoice[p.id] ?? "default";
    const key = `${p.id}|${voice}`;
    setTesting(key);
    setResults((r) => ({ ...r, [key]: { key, at: Date.now() } }));
    try {
      const res = await selenaApi.voiceTest({ model: p.id, voice, text: text.trim() || SAMPLE_TEXT });
      if (!res.audioBase64) throw new Error("المزود رجع صوت فاضي");
      setResults((r) => ({
        ...r,
        [key]: {
          key,
          audioSrc: `data:${res.mime || "audio/wav"};base64,${res.audioBase64}`,
          mime: res.mime,
          latencyMs: res.latencyMs,
          engine: res.engine,
          noteAr: res.noteAr,
          at: Date.now(),
        },
      }));
    } catch (e) {
      setResults((r) => ({
        ...r,
        [key]: { key, error: e instanceof Error ? e.message.slice(0, 200) : "فشل", at: Date.now() },
      }));
    } finally {
      setTesting(null);
    }
  };

  // جدول المقارنة — اللي اتفحص بنرتبهم باللاتنسي (الأسرع الأول)
  const tested = Object.values(results).filter((r) => r.audioSrc || r.error);
  const ranked = tested
    .filter((r) => r.latencyMs != null && r.audioSrc)
    .sort((a, b) => (a.latencyMs ?? 0) - (b.latencyMs ?? 0));

  return (
    <div className="flex flex-col gap-3">
      <SectionCard title="نص الاختبار — اكتب اللي عايز تسمعه من كل المزودين">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          maxLength={400}
          aria-label="نص اختبار الأصوات"
          placeholder={SAMPLE_TEXT}
          className="slim-scroll w-full resize-none rounded-2xl border border-sl-line bg-sl-bg p-3 text-[15px] leading-8 text-sl-ink placeholder:text-sl-dim focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/50"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => setText(SAMPLE_TEXT)}
            aria-label="نص جاهز للاختبار"
            className="h-10 gap-1.5 rounded-2xl border-sl-line bg-sl-surface2 text-xs font-bold text-sl-dim hover:text-sl-ink"
          >
            <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
            نص جاهز
          </Button>
          {text.trim() ? (
            <Button
              variant="outline"
              onClick={() => setText("")}
              className="h-10 rounded-2xl border-sl-line bg-sl-surface2 text-xs font-bold text-sl-dim hover:text-sl-ink"
              aria-label="تفريغ النص"
            >
              تفريغ
            </Button>
          ) : null}
          <p className="text-[11px] text-sl-dim">
            نفس النص بيتبعت لكل مزود — قارن الصوت والوضوح والطبيعية واللاتنسي بنفسك
          </p>
        </div>
      </SectionCard>

      {/* المزودين الكلاميين — الكتالوج الموحّد (هرمس أولًا — V36-3) */}
      <SectionCard
        title={catSource?.source === "hermes" ? "مزودين النطق الكلامي (هرمس /api/audio)" : "مزودين النطق الكلامي على OpenRouter"}
        desc={
          catSource?.source === "hermes"
            ? "كتالوج هرمس الموحّد — edge مجاني وفوري (لهجات عربية) وElevenLabs. اختبر واسمع بنفسك — التنفيذ عبر POST /api/audio/speak"
            : catSource?.source === "fallback"
              ? `هرمس مش متاح دلوقتي — قايمة OpenRouter (فولباك صادق${catSource.fallbackReason ? `: ${catSource.fallbackReason}` : ""})`
              : "موديلات Text-to-Speech الحقيقية بس — موديلات الموسيقى/الغناء مفصولة في تاب الغناء"
        }
      >
        {!loaded ? (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-sl-dim">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            بيجيب المزودين من الكتالوج الموحّد…
          </div>
        ) : err ? (
          <p className="rounded-xl border border-red-400/25 bg-red-400/5 px-3 py-2.5 text-xs text-red-300">{err}</p>
        ) : (
          <div className="flex flex-col gap-2">
            {(providers?.tts ?? []).map((p) => {
              const voices = voicesCache[p.id] ?? [];
              const voice = selectedVoice[p.id] ?? "default";
              const key = `${p.id}|${voice}`;
              const res = results[key];
              return (
                <div key={p.id} className="rounded-2xl border border-sl-line bg-sl-surface2 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-sl-ink">{p.name}</p>
                      <p className="truncate text-[10px] text-sl-dim" dir="ltr">{p.id}</p>
                    </div>
                    {p.free ? (
                      <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[9px] font-bold text-emerald-300">مجاني</span>
                    ) : null}
                    {p.source === "hermes" ? (
                      <span className="rounded-full bg-cyan-400/15 px-2 py-0.5 text-[9px] font-bold text-cyan-300">هرمس</span>
                    ) : null}
                    {p.available === false ? (
                      <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[9px] font-bold text-amber-300">يتطلب مفتاح API</span>
                    ) : null}
                    <span className="text-[10px] text-sl-dim" dir="ltr">
                      دخل {p.inputCost} · خرج {p.outputCost}
                    </span>
                    <button
                      type="button"
                      onClick={() => void runTest(p)}
                      disabled={testing === key}
                      aria-label={`اختبار ${p.name}`}
                      className="flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[11px] font-bold sl-grad-bg text-white transition-opacity hover:opacity-90 disabled:opacity-40"
                    >
                      {testing === key ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
                      اختبر + اسمع
                    </button>
                  </div>

                  {/* أصوات الموديل */}
                  {voices.length > 1 ? (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold text-sl-dim">الأصوات ({voices.length}):</span>
                      <select
                        value={voice}
                        onChange={(e) => setSelectedVoice((s) => ({ ...s, [p.id]: e.target.value }))}
                        aria-label={`اختيار صوت ${p.name}`}
                        className="h-8 rounded-lg border border-sl-line bg-sl-bg px-2 text-[11px] text-sl-ink"
                      >
                        {voices.map((v) => (
                          <option key={v.id} value={v.id}>{v.labelAr}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          const idx = voices.findIndex((v) => v.id === voice);
                          const next = voices[(idx + 1) % voices.length];
                          if (next) setSelectedVoice((s) => ({ ...s, [p.id]: next.id }));
                        }}
                        className="rounded-full border border-sl-line px-2 py-1 text-[10px] font-bold text-sl-dim hover:text-violet-300"
                        aria-label="الصوت التالي"
                      >
                        التالي ↻
                      </button>
                    </div>
                  ) : null}

                  {/* نتيجة الاختبار */}
                  {res ? (
                    <div className="mt-2.5 rounded-xl border border-sl-line bg-black/20 p-2.5">
                      {res.error ? (
                        <p className="flex items-start gap-1.5 text-[11px] leading-5 text-red-300">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          {res.error}
                        </p>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-center gap-2 text-[10px] text-sl-dim">
                            {res.latencyMs != null ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/15 px-2 py-0.5 font-bold text-emerald-300">
                                <Timer className="h-3 w-3" aria-hidden="true" />
                                {(res.latencyMs / 1000).toFixed(1)} ثانية
                              </span>
                            ) : null}
                            {res.mime ? (
                              <span dir="ltr" className="rounded-md bg-black/30 px-1.5 py-0.5 font-mono">{res.mime}</span>
                            ) : null}
                            {res.engine ? (
                              <span dir="ltr" className="rounded-md bg-black/30 px-1.5 py-0.5 font-mono">{res.engine}</span>
                            ) : null}
                          </div>
                          <audio key={res.audioSrc} controls src={res.audioSrc} className="mt-1.5 w-full" aria-label={`صوت ${p.name}`} />
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
            {!providers?.tts?.length ? (
              <p className="py-4 text-center text-xs text-sl-dim">مفيش مزودين نطق كلامي في الكتالوج حاليًا</p>
            ) : null}
          </div>
        )}
      </SectionCard>

      {/* جدول المقارنة المرتّب */}
      {ranked.length >= 1 ? (
        <SectionCard title="المقارنة — الأسرع الأول (من اللي اختبرته فعليًا)">
          <ol className="flex flex-col gap-1.5">
            {ranked.map((r, i) => {
              const [modelId, voice] = r.key.split("|");
              return (
                <li key={r.key} className="flex items-center gap-2 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2 text-xs">
                  <span
                    className={cn(
                      "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold",
                      i === 0 ? "bg-amber-400/20 text-amber-300" : "bg-white/10 text-sl-dim"
                    )}
                    aria-label={`المركز ${i + 1}`}
                  >
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-bold text-sl-ink" dir="ltr">{modelId}</span>
                  {voice && voice !== "default" ? (
                    <span className="rounded-md bg-black/30 px-1.5 py-0.5 font-mono text-[10px] text-sl-dim" dir="ltr">{voice}</span>
                  ) : null}
                  <span className="shrink-0 font-bold tabular-nums text-emerald-300" dir="ltr">
                    {((r.latencyMs ?? 0) / 1000).toFixed(1)}s
                  </span>
                </li>
              );
            })}
          </ol>
        </SectionCard>
      ) : null}
    </div>
  );
}

// ═══ تاب الغناء والموسيقى (موديلات Lyria — مفصولة عن النطق) ══════
function SingingLab() {
  const [lyrics, setLyrics] = useState("");
  const [style, setStyle] = useState("auto");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [providers, setProviders] = useState<VoiceProviderUi[]>([]);

  useEffect(() => {
    void (async () => {
      try {
        const r = await selenaApi.voices();
        setProviders(r.providers.music);
      } catch {
        /* الكتالوج مش متاح */
      }
    })();
  }, []);

  const STYLES = [
    { id: "auto", labelAr: "تلقائي" },
    { id: "arabic-pop", labelAr: "بوب عربي" },
    { id: "arabic-ballad", labelAr: "رومانسي هادي" },
    { id: "mahraganat", labelAr: "مهرجانات" },
    { id: "rap", labelAr: "راب عربي" },
    { id: "rock", labelAr: "روك" },
    { id: "children", labelAr: "أطفال" },
    { id: "sad", labelAr: "حزين" },
  ];

  const runTest = async () => {
    if (busy) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await selenaApi.voiceTest({
        text: lyrics.trim() || MUSIC_SAMPLE,
        kind: "music",
        style,
      });
      if (!res.audioBase64) throw new Error("رجع صوت فاضي");
      setResult({
        key: "sing",
        audioSrc: `data:${res.mime || "audio/wav"};base64,${res.audioBase64}`,
        mime: res.mime,
        latencyMs: res.latencyMs,
        engine: res.engine,
        noteAr: res.noteAr,
        at: Date.now(),
      });
    } catch (e) {
      setResult({ key: "sing", error: e instanceof Error ? e.message.slice(0, 220) : "فشل", at: Date.now() });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <SectionCard title="كلمات الأغنية — اكتب اللي عايز سيلينا تغنيه" desc="في الوضع الحي قول «غنيلي» وهي تولّد الكلمات وتغنيها — هنا بتكتبها بنفسك للاختبار">
        <textarea
          value={lyrics}
          onChange={(e) => setLyrics(e.target.value)}
          rows={4}
          maxLength={800}
          aria-label="كلمات الأغنية للاختبار"
          placeholder={MUSIC_SAMPLE}
          className="slim-scroll w-full resize-none rounded-2xl border border-sl-line bg-sl-bg p-3 text-[15px] leading-8 text-sl-ink placeholder:text-sl-dim focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50"
        />
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold text-sl-dim">النمط:</span>
          {STYLES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStyle(s.id)}
              aria-pressed={style === s.id}
              className={cn(
                "rounded-full px-2.5 py-1 text-[10px] font-bold transition-colors",
                style === s.id ? "bg-amber-400/20 text-amber-300" : "border border-sl-line text-sl-dim hover:text-amber-200"
              )}
            >
              {s.labelAr}
            </button>
          ))}
        </div>
        <Button
          onClick={() => void runTest()}
          disabled={busy}
          aria-label="اختبار الغناء"
          className="mt-3 h-11 w-full gap-2 rounded-2xl text-sm font-bold"
        >
          {busy ? <Spinner /> : <Music4 className="h-4 w-4" aria-hidden="true" />}
          {busy ? "بيتولّد الغناء…" : "غنّيها 🎵"}
        </Button>
        {result ? (
          <div className="mt-3 rounded-2xl border border-amber-400/30 bg-amber-400/5 p-3">
            {result.error ? (
              <p className="flex items-start gap-1.5 text-[11px] leading-5 text-red-300">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {result.error}
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 text-[10px] text-sl-dim">
                  {result.latencyMs != null ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/15 px-2 py-0.5 font-bold text-emerald-300">
                      <Timer className="h-3 w-3" aria-hidden="true" />
                      {(result.latencyMs / 1000).toFixed(1)} ثانية
                    </span>
                  ) : null}
                  {result.engine ? (
                    <span dir="ltr" className="rounded-md bg-black/30 px-1.5 py-0.5 font-mono">{result.engine}</span>
                  ) : null}
                </div>
                {result.noteAr ? <p className="mt-1 text-[10px] leading-5 text-sl-dim">{result.noteAr}</p> : null}
                <audio key={result.audioSrc} controls src={result.audioSrc} className="mt-1.5 w-full" aria-label="الغناء المولّد" />
              </>
            )}
          </div>
        ) : null}
      </SectionCard>

      <SectionCard title="موديلات الموسيقى/الغناء المتاحة (مفصولة عن النطق الكلامي)">
        <p className="mb-2 text-[11px] leading-5 text-sl-dim">
          دي عائلة Lyria — بتولّد موسيقى وغناء كامل بالمزاكرة. بتشتغل في نظام الغناء في الوضع الحي
          (قول «غنيلي») ومش بتستخدم في زرار الاسبيكر العادي أبدًا. التنفيذ على مسار سيلينا الخاص —
          هرمس ما عندهوش قدرة غناء (HERMES_TTS_GAP).
        </p>
        <div className="flex flex-col gap-1.5">
          {providers.map((p) => (
            <div key={p.id} className="flex items-center gap-2 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2">
              <Flame className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-sl-ink">{p.name}</p>
                <p className="truncate text-[10px] text-sl-dim" dir="ltr">{p.id}</p>
              </div>
              {p.free ? (
                <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[9px] font-bold text-emerald-300">مجاني</span>
              ) : null}
            </div>
          ))}
          {!providers.length ? (
            <p className="py-3 text-center text-xs text-sl-dim">مفيش موديلات موسيقى في الكتالوج حاليًا</p>
          ) : null}
        </div>
      </SectionCard>
    </div>
  );
}

// ─── تاب التفريغ الصوتي (asr.transcribe) ──────────────────────────
function AsrLab() {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const recRef = useRef<MediaRecorder | null>(null);

  useEffect(() => {
    if (!recording) return;
    setSeconds(0);
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl]
  );

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        recRef.current = null;
        setRecording(false);
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        if (blob.size < 1200) {
          toast({
            title: "التسجيل قصير جدًا",
            description: "دوس تسجيل واتكلم ثانية أو اتنين الأول",
            variant: "destructive",
          });
          return;
        }
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPreviewUrl(URL.createObjectURL(blob));
        setTranscribing(true);
        try {
          const audioBase64 = await blobToBase64(blob);
          const res = (await selenaApi.rpc("asr.transcribe", { audioBase64, mime: blob.type || "audio/webm" })) as { text?: unknown };
          const text = typeof res?.text === "string" ? res.text.trim() : "";
          // V2-BUILD D8 — تنبيه واجهة فقط عند التفريغ الفارغ: لا يغيّر قاعدة
          // «هرمس الفارغ = صمت» في transcribe()، بل يخبر المستخدم أن التسجيل
          // لم يحمل كلامًا واضحًا بدل عرض سطر فارغ كأنه نجاح.
          if (!text) {
            toast({ title: "التفريغ رجع فاضي", description: "التسجيل مفيهوش كلام واضح — جرّب تسجيل أوضح وأطول، أو اتكلم أقرب للميكروفون", variant: "destructive" });
            setTranscript("");
            return;
          }
          setTranscript(text);
          setCopied(false);
        } catch (err) {
          toast({
            title: "التفريغ الصوتي فشل",
            description: err instanceof Error ? err.message : "جرّب تاني",
            variant: "destructive",
          });
        } finally {
          setTranscribing(false);
        }
      };
      recRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      toast({
        title: "الميكروفون مش متاح",
        description: "اسمح بالوصول للميك من المتصفح الأول",
        variant: "destructive",
      });
    }
  };

  const stopRecording = () => {
    const rec = recRef.current;
    if (!rec || rec.state === "inactive") {
      setRecording(false);
      return;
    }
    rec.stop();
  };

  const copyTranscript = async () => {
    if (!transcript) return;
    try {
      await navigator.clipboard.writeText(transcript);
      setCopied(true);
      toast({ title: "النص اتنسخ 📋" });
    } catch {
      toast({ title: "النسخ فشل", description: "حدّد النص وانسخه يدوي", variant: "destructive" });
    }
  };

  return (
    <SectionCard title="سجّل صوتك وسيلينا تفرّغه نصًا">
      <div className="flex flex-col items-center gap-3 py-4">
        {recording ? (
          <button
            type="button"
            aria-label="إيقاف التسجيل والتفريغ"
            onClick={stopRecording}
            className="relative flex h-16 w-16 items-center justify-center rounded-full bg-red-500/90 text-white transition-transform hover:scale-105"
          >
            <span className="sl-pulse-ring absolute inset-0 rounded-full bg-red-500/50" aria-hidden="true" />
            <Square className="h-6 w-6" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            aria-label="بدء التسجيل الصوتي"
            onClick={() => void startRecording()}
            disabled={transcribing}
            className={cn(
              "flex h-16 w-16 items-center justify-center rounded-full text-white transition-all",
              transcribing
                ? "bg-white/10 text-sl-dim"
                : "sl-grad-bg shadow-[0_0_28px_var(--sl-glow)] hover:scale-105"
            )}
          >
            {transcribing ? <Spinner className="h-6 w-6" /> : <Mic className="h-7 w-7" aria-hidden="true" />}
          </button>
        )}
        <p className="text-xs font-bold text-sl-dim" aria-live="polite">
          {recording
            ? `بيسجّل — ${arNum(pad2(Math.floor(seconds / 60)))}:${arNum(pad2(seconds % 60))} · دوس عشان توقف`
            : transcribing
              ? "بيتفرّغ التسجيل على بوابة asr.transcribe…"
              : "دوس الميك واتكلم — التسجيل في المتصفح والتفريغ على البوابة"}
        </p>
      </div>

      {previewUrl && !recording ? (
        <div className="rounded-2xl border border-sl-line bg-sl-surface2 p-3">
          <p className="mb-2 text-[11px] font-bold text-sl-dim">اسمع تسجيلك</p>
          <audio controls src={previewUrl} className="w-full" aria-label="معاينة التسجيل الصوتي" />
        </div>
      ) : null}

      {transcript ? (
        <div className="mt-3 rounded-2xl border border-emerald-400/25 bg-emerald-400/5 p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-2 text-xs font-bold text-sl-dim">
              <AudioLines className="h-4 w-4 text-emerald-300" aria-hidden="true" />
              التفريغ
            </p>
            <button
              type="button"
              onClick={() => void copyTranscript()}
              aria-label="نسخ نص التفريغ"
              className="flex h-9 items-center gap-1.5 rounded-full border border-sl-line px-3 text-[11px] font-bold text-sl-dim transition-colors hover:border-emerald-400/40 hover:text-emerald-300"
            >
              {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
              {copied ? "اتنسخ" : "نسخ"}
            </button>
          </div>
          <p dir="auto" className="mt-2 whitespace-pre-wrap break-words text-base font-semibold leading-8 text-sl-ink">
            {transcript}
          </p>
        </div>
      ) : null}
    </SectionCard>
  );
}

// ─── الصفحة ────────────────────────────────────────────────────────
export default function VoiceLabPage() {
  const [tab, setTab] = useState("compare");
  return (
    <PageFrame
      title="معمل الأصوات — مقارنة المزودين"
      icon="🔊"
      subtitle="قارن مزودين النطق الكلامي والأصوات واللاتنسي بنفسك — واختبر الغناء والتفريغ"
    >
      <Tabs value={tab} onValueChange={setTab} className="mt-1">
        <TabsList className="h-12 w-full rounded-2xl border border-sl-line bg-sl-surface2 p-1">
          <TabsTrigger
            value="compare"
            className="h-10 gap-1.5 rounded-xl text-xs font-bold text-sl-dim data-[state=active]:bg-white/10 data-[state=active]:text-sl-ink"
          >
            <Zap className="h-4 w-4" aria-hidden="true" />
            مقارنة النطق
          </TabsTrigger>
          <TabsTrigger
            value="singing"
            className="h-10 gap-1.5 rounded-xl text-xs font-bold text-sl-dim data-[state=active]:bg-white/10 data-[state=active]:text-sl-ink"
          >
            <Music4 className="h-4 w-4" aria-hidden="true" />
            الغناء 🎵
          </TabsTrigger>
          <TabsTrigger
            value="asr"
            className="h-10 gap-1.5 rounded-xl text-xs font-bold text-sl-dim data-[state=active]:bg-white/10 data-[state=active]:text-sl-ink"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
            تفريغ صوتي
          </TabsTrigger>
        </TabsList>
        <TabsContent value="compare" className="mt-2">
          <TtsCompareLab />
        </TabsContent>
        <TabsContent value="singing" className="mt-2">
          <SingingLab />
        </TabsContent>
        <TabsContent value="asr" className="mt-2">
          <AsrLab />
        </TabsContent>
      </Tabs>

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">معمل الأصوات</strong> صفحة اختبار فعلية: «مقارنة النطق» بتعرض مزودين الصوت من
        الكتالوج الموحّد (هرمس <span dir="ltr" className="mx-1 rounded-md bg-black/30 px-1.5 py-0.5 font-mono text-[10px]">/api/audio</span> أولًا —
        وOpenRouter فولباك صادق معلَن لو هرمش متاح) بالأسعار والأصوات وتقيس اللاتنسي الحقيقي لكل اختبار — قارن واختار
        الأفضل بنفسك. «الغناء» لنظام الوضع الحي على مسار سيلينا الخاص (موديلات الموسيقى مفصولة تمامًا عن النطق — هرمس
        ما عندهوش قدرة غناء). «تفريغ صوتي» بينادي
        <span dir="ltr" className="mx-1 rounded-md bg-black/30 px-1.5 py-0.5 font-mono text-[10px]">asr.transcribe</span>
        بتسجيل الميكروفون.
      </p>
    </PageFrame>
  );
}
