// ═══════════════════════════════════════════════════════════════════
// V2-BUILD — فيديوهات الشرح 🎬: إنشاء شغلانة فيديو من ملف مملوك أو نص
// ملصوق، ومتابعة حالتها باستطلاع كل ٢٠ ثانية (٦٠ بعد ١٠ دقائق) مع إيقاف
// الاستطلاع عند إخفاء الصفحة. لا يوجد بث طويل ولا cron — الشغلانة تأخذ
// دقائق وforge لا يدعم الإلغاء عن بُعد: زر «إيقاف المتابعة» سيلينا فقط،
// ومكتوب عليه ذلك صراحة. الناتج MP4 جاهز + صوتي + SRT + ملخص PDF —
// مخرجات مسطحة، لا تراكيب Remotion قابلة للتحرير (forge لا يستخدم
// Remotion أصلًا: HTML → Chromium → ffmpeg). لا يُعرض معرّف forge ولا
// مساراته أبدًا — كل الروابط نسخ مملوكة في generated/.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/hooks/use-toast";
import { PageFrame, RefreshBtn, SectionCard, PageSkeleton, ErrorBanner, EmptyState } from "./page-kit";
import { selenaApi, type MyFileEntry } from "@/lib/selena/client";
import { useSelena } from "@/lib/selena/store";

const VOICES = ["nadine", "tabitha", "bram", "gareth", "noelle", "meredith", "sabrina", "lucian", "weston", "vincent"];

interface VideoJobOut {
  id: string;
  sourceName: string;
  title: string | null;
  voice: string;
  quizSize: number | null;
  state: string;
  stage: string | null;
  step: string | null;
  progress: number;
  durationSec: number | null;
  sizeBytes: number | null;
  error: string | null;
  detail: string | null;
  errorKind: string | null;
  truncated: boolean;
  truncatedNote: string | null;
  stale: boolean;
  createdAt: string;
  artifacts: { kind: string; downloadUrl: string }[];
}

const STAGE_AR: Record<string, string> = {
  extract: "قراءة المحاضرة",
  script: "كتابة سيناريو الشرح",
  outline: "تجهيز المقدمة والملخص",
  quiz: "تجهيز أسئلة المراجعة",
  render: "توليد المقاطع",
  assemble: "تجميع الفيديو النهائي",
  done: "خلص",
  error: "فشل",
};

export default function VideoLecturesPage() {
  const takeVideoPrefill = useSelena((s) => s.takeVideoPrefill);
  const [jobs, setJobs] = useState<VideoJobOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<MyFileEntry[]>([]);
  const [sourceFileId, setSourceFileId] = useState("");
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [voice, setVoice] = useState("noelle");
  const [quizSize, setQuizSize] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [polling, setPolling] = useState<Record<string, boolean>>({});
  const pollTimers = useRef<Record<string, ReturnType<typeof setInterval>>>({});

  const loadJobs = useCallback(async () => {
    try {
      const res = await fetch("/selena/api/video-lectures", { cache: "no-store", credentials: "include" });
      if (!res.ok) throw new Error(`القائمة غير متاحة (${res.status})`);
      const j = (await res.json()) as { jobs?: VideoJobOut[] };
      setJobs(Array.isArray(j.jobs) ? j.jobs : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر جلب شغلاناتك");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadFiles = useCallback(async () => {
    try {
      const list = await selenaApi.myFiles();
      setFiles(list.filter((f) => {
        const n = (f.name ?? "").toLowerCase();
        const m = (f.mime ?? "").toLowerCase();
        return m === "application/pdf" || n.endsWith(".pdf") || n.endsWith(".docx") || n.endsWith(".pptx") || n.endsWith(".txt") || n.endsWith(".md") || m.startsWith("text/");
      }));
    } catch {
      setFiles([]);
    }
  }, []);

  useEffect(() => {
    void loadJobs();
    void loadFiles();
  }, [loadJobs, loadFiles]);

  // تعبئة من ملفاتي: «حوّل لفيديو شرح» على صف PDF/نص (تُؤخذ مرة واحدة)
  useEffect(() => {
    const pre = takeVideoPrefill();
    if (pre?.fileId) {
      setSourceFileId(pre.fileId);
      setText("");
      toast({ title: "الملف جاهز للتحويل", description: pre.fileName });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pollOne = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/selena/api/video-lectures/${id}`, { cache: "no-store", credentials: "include" });
      if (!res.ok) return;
      const j = (await res.json()) as { job?: VideoJobOut };
      if (j.job) {
        setJobs((prev) => prev.map((x) => (x.id === id ? j.job as VideoJobOut : x)));
        if (["done", "error", "cancelled"].includes(j.job.state)) {
          if (pollTimers.current[id]) { clearInterval(pollTimers.current[id]); delete pollTimers.current[id]; }
          setPolling((p) => ({ ...p, [id]: false }));
        }
      }
    } catch {
      // الاستطلاع التالي يعيد المحاولة — لا توست مزعج كل ٢٠ ثانية
    }
  }, []);

  const startPolling = useCallback((id: string) => {
    if (pollTimers.current[id]) return;
    setPolling((p) => ({ ...p, [id]: true }));
    let elapsed = 0;
    pollTimers.current[id] = setInterval(() => {
      if (document.hidden) return;
      elapsed += 20;
      void pollOne(id);
      if (elapsed >= 600) {
        // بعد ١٠ دقائق: إبطاء إلى ٦٠ ثانية
        if (pollTimers.current[id]) clearInterval(pollTimers.current[id]);
        pollTimers.current[id] = setInterval(() => { if (!document.hidden) void pollOne(id); }, 60000);
      }
    }, 20000);
    void pollOne(id);
  }, [pollOne]);

  useEffect(() => {
    // استئناف الاستطلاع للشغلانات الجارية عند فتح الصفحة
    for (const j of jobs) {
      if ((j.state === "queued" || j.state === "running") && !pollTimers.current[j.id]) startPolling(j.id);
    }
    return () => {
      for (const t of Object.values(pollTimers.current)) clearInterval(t);
      pollTimers.current = {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs.length]);

  useEffect(() => {
    const onVis = () => {
      if (!document.hidden) {
        for (const j of jobs) {
          if ((j.state === "queued" || j.state === "running") && !pollTimers.current[j.id]) startPolling(j.id);
        }
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [jobs, startPolling]);

  const submit = async () => {
    if (!sourceFileId && !text.trim()) {
      toast({ title: "اختار ملفًا أو الصق نصًا", variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/selena/api/video-lectures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          sourceFileId: sourceFileId || undefined,
          text: sourceFileId ? undefined : text.trim(),
          title: title.trim() || undefined,
          voice,
          quizSize: quizSize ? Number(quizSize) : undefined,
        }),
      });
      const j = (await res.json()) as { job?: VideoJobOut; error?: { message?: string } };
      if (!res.ok) throw new Error(j.error?.message ?? `الإرسال فشل (${res.status})`);
      if (j.job) {
        setJobs((prev) => [j.job as VideoJobOut, ...prev]);
        startPolling(j.job.id);
        toast({ title: "الشغلانة اتبعتت ✓", description: "المتابعة كل ٢٠ ثانية — الفيديو بياخد دقائق" });
      }
    } catch (err) {
      toast({ title: "إرسال الشغلانة فشل", description: err instanceof Error ? err.message : "جرّب تاني", variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const act = async (id: string, action: "resume" | "cancel" | "delete") => {
    try {
      const method = action === "delete" ? "DELETE" : "POST";
      const res = await fetch(`/selena/api/video-lectures/${id}${action === "delete" ? "" : `/${action}`}`, {
        method, credentials: "include",
      });
      const j = (await res.json()) as { job?: VideoJobOut; note?: string; error?: { message?: string } };
      if (!res.ok) throw new Error(j.error?.message ?? `الفعل فشل (${res.status})`);
      if (action === "delete") {
        if (pollTimers.current[id]) { clearInterval(pollTimers.current[id]); delete pollTimers.current[id]; }
        setJobs((prev) => prev.filter((x) => x.id !== id));
        toast({ title: "اتحذفت ✓", description: "سجل الشغلانة ونسخها المملوكة اتحذفوا" });
      } else {
        if (j.job) setJobs((prev) => prev.map((x) => (x.id === id ? j.job as VideoJobOut : x)));
        if (action === "cancel") {
          if (pollTimers.current[id]) { clearInterval(pollTimers.current[id]); delete pollTimers.current[id]; }
          setPolling((p) => ({ ...p, [id]: false }));
        } else {
          startPolling(id);
        }
        toast({ title: action === "cancel" ? "تم إيقاف المتابعة" : "الاستئناف اتبعت ✓", description: j.note ?? undefined });
      }
    } catch (err) {
      toast({ title: "الفعل فشل", description: err instanceof Error ? err.message : "جرّب تاني", variant: "destructive" });
    }
  };

  const fmtSize = (b: number | null) => (b == null ? "—" : b < 1024 * 1024 ? `${(b / 1024).toFixed(0)} ك.ب` : `${(b / (1024 * 1024)).toFixed(1)} م.ب`);
  const fmtDur = (s: number | null) => (s == null ? "—" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")} دقيقة`);

  return (
    <PageFrame
      title="فيديوهات الشرح"
      icon="🎬"
      subtitle="حوّل محاضرة (PDF حتى ٣٠ صفحة، أو نص) لفيديو شرح منرّق بصوت عربي — المخرج MP4 + صوتي + ملخص PDF (وملف SRT عند توفّره)"
      actions={<RefreshBtn onClick={loadJobs} loading={loading} />}
    >
      <SectionCard title="شغلانة جديدة" desc="من ملف مملوك (PDF يُرسل بمساره، وورد/عروض/نصوص يُستخرج نصها) أو نص ملصوق. لا يوجد حد مشاهد (max_scenes) — forge يتجاهله أصلًا فلا نعرضه.">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-xs font-bold text-sl-ink">
            <span>من ملفك (اختياري — أو الصق نصًا بالأسفل)</span>
            <select value={sourceFileId} onChange={(e) => setSourceFileId(e.target.value)} className="h-11 rounded-xl border border-sl-line bg-sl-bg px-3 text-sm text-sl-ink">
              <option value="">— اختار ملفًا —</option>
              {files.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-bold text-sl-ink">
            <span>أو نص المحاضرة (ملصوق)</span>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} placeholder="الصق نص المحاضرة هنا… (الحد: ٤٠ مقطعًا ≈ ٢٨ ألف حرف — ما بعد الحد يُقتطع بتنبيه صريح)" className="rounded-xl border border-sl-line bg-sl-bg px-3 py-2 text-sm font-normal text-sl-ink" />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1 text-xs font-bold text-sl-ink">
              <span>عنوان (اختياري)</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثال: شرح الخلية" className="h-11 rounded-xl border border-sl-line bg-sl-bg px-3 text-sm font-normal text-sl-ink" />
            </label>
            <label className="flex flex-col gap-1 text-xs font-bold text-sl-ink">
              <span>صوت النطق (HeyGen Voice Turbo عبر OpenRouter — كما هو، بلا بديل)</span>
              <select value={voice} onChange={(e) => setVoice(e.target.value)} className="h-11 rounded-xl border border-sl-line bg-sl-bg px-3 text-sm text-sl-ink">
                {VOICES.map((v) => (<option key={v} value={v}>{v}{v === "noelle" ? " (الافتراضي)" : ""}</option>))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs font-bold text-sl-ink">
              <span>حجم الاختبار (٣–١٠، اختياري)</span>
              <input type="number" min={3} max={10} value={quizSize} onChange={(e) => setQuizSize(e.target.value)} placeholder="٥" className="h-11 rounded-xl border border-sl-line bg-sl-bg px-3 text-sm font-normal text-sl-ink" />
            </label>
          </div>
          <button type="button" disabled={submitting} onClick={() => void submit()} className="flex h-12 items-center justify-center rounded-xl px-4 text-sm font-extrabold text-white transition-opacity hover:opacity-90 disabled:opacity-50 sl-grad-bg">
            {submitting ? "بيتبعت…" : "🎬 ابدأ فيديو الشرح"}
          </button>
          <p className="text-[11px] leading-5 text-sl-dim">
            تنبيه صادق: النطق يعتمد على حصة HeyGen المجانية اليومية — إن نفدت، الشغلانة تفشل بخطأ صريح
            (لا فيديو صامت أبدًا) ويمكن استئنافها بعد تجديد الحصة. والخدمة لا تدعم الإلغاء عن بُعد.
          </p>
        </div>
      </SectionCard>

      <SectionCard title="شغلاناتي" desc="الأحدث أولًا — الاستطلاع كل ٢٠ ثانية أثناء التشغيل ويتوقف عند إخفاء الصفحة.">
        {loading && !jobs.length ? <PageSkeleton rows={4} /> : error ? (
          <ErrorBanner error={error} onRetry={loadJobs} />
        ) : jobs.length === 0 ? (
          <EmptyState text="لسه مفيش فيديوهات — ابدأ شغلانة من النموذج فوق، أو من «حوّل لفيديو شرح» على صف في ملفاتي." icon="🎬" />
        ) : (
          <div className="flex flex-col gap-3">
            {jobs.map((j) => {
              const video = j.artifacts.find((a) => a.kind === "video");
              const poster = j.artifacts.find((a) => a.kind === "poster");
              return (
                <article key={j.id} className="rounded-2xl border border-sl-line bg-sl-bg p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-sl-ink">{j.title || j.sourceName}</p>
                      <p className="mt-0.5 text-[11px] text-sl-dim">
                        {j.state === "done" ? "✅ خلص" : j.state === "error" ? "❌ فشل" : j.state === "cancelled" ? "⏹ متابعة موقوفة" : `⏳ ${STAGE_AR[j.stage ?? ""] ?? j.step ?? "جارٍ التنفيذ"}`}
                        {j.stale ? " · الحالة المحفوظة (الخدمة غير متاحة الآن)" : ""}
                        {polling[j.id] ? " · بيتم الاستطلاع…" : ""}
                      </p>
                    </div>
                    <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim tabular-nums">{j.progress}٪</span>
                  </div>
                  {j.state !== "done" && j.state !== "cancelled" ? (
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
                      <div className="h-full sl-grad-bg transition-all" style={{ width: `${j.progress}%` }} />
                    </div>
                  ) : null}
                  {j.step ? <p className="mt-2 text-[11px] leading-5 text-sl-dim">{j.step}</p> : null}
                  {j.detail && j.state === "done" ? <p className="mt-1 text-[11px] leading-5 text-emerald-200">{j.detail}</p> : null}
                  {j.error ? (
                    <p role="alert" className="mt-2 rounded-xl border border-red-400/25 bg-red-400/5 p-2.5 text-[11px] leading-5 text-red-200">
                      {j.error}
                      {j.errorKind === "quota" ? " (فشل نطق/حصة — جرّب الاستئناف بعد تجديد الحصة)" : ""}
                    </p>
                  ) : null}
                  {j.truncatedNote ? <p className="mt-1 text-[11px] leading-5 text-amber-200">⚠️ {j.truncatedNote}</p> : null}
                  <p className="mt-2 text-[11px] text-sl-dim">
                    المدة: {fmtDur(j.durationSec)} · الحجم: {fmtSize(j.sizeBytes)} · الصوت: {j.voice}
                    {j.quizSize ? ` · اختبار: ${j.quizSize}` : ""}
                  </p>
                  {j.state === "done" && video ? (
                    <div className="mt-3">
                      <video controls preload="metadata" poster={poster?.downloadUrl} className="w-full rounded-xl bg-black" src={video.downloadUrl} />
                    </div>
                  ) : null}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {j.artifacts.map((a) => (
                      <a key={a.kind} href={a.downloadUrl} target={a.kind === "video" || a.kind === "companion" || a.kind === "poster" ? "_blank" : undefined} rel="noopener noreferrer" className="flex h-10 items-center rounded-xl border border-sl-line px-3 text-[11px] font-bold text-sl-ink hover:bg-white/5">
                        {a.kind === "video" ? "⬇ فيديو MP4" : a.kind === "poster" ? "🖼 البوستر" : a.kind === "srt" ? "⬇ ترجمة SRT" : a.kind === "mp3" ? "⬇ الصوت MP3" : "⬇ ملخص PDF"}
                      </a>
                    ))}
                    {j.state === "queued" || j.state === "running" ? (
                      <>
                        {!polling[j.id] ? (
                          <button type="button" onClick={() => startPolling(j.id)} className="flex h-10 items-center rounded-xl border border-sl-line px-3 text-[11px] font-bold text-sl-ink hover:bg-white/5">▶ استئناف المتابعة</button>
                        ) : null}
                        <button type="button" onClick={() => void act(j.id, "cancel")} className="flex h-10 items-center rounded-xl border border-amber-400/30 px-3 text-[11px] font-bold text-amber-200 hover:bg-amber-400/10" title="إيقاف المتابعة — خدمة الفيديو قد تكمل الشغلانة في الخلفية لأنها لا تدعم الإلغاء عن بُعد">
                          ⏹ إيقاف المتابعة (سيلينا فقط)
                        </button>
                      </>
                    ) : null}
                    {j.state === "error" ? (
                      <button type="button" onClick={() => void act(j.id, "resume")} className="flex h-10 items-center rounded-xl border border-emerald-400/30 px-3 text-[11px] font-bold text-emerald-200 hover:bg-emerald-400/10">↻ استئناف من آخر نقطة</button>
                    ) : null}
                    <button type="button" onClick={() => void act(j.id, "delete")} className="flex h-10 items-center rounded-xl border border-red-400/30 px-3 text-[11px] font-bold text-red-300 hover:bg-red-400/10">🗑 حذف السجل ونسخه</button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </SectionCard>
    </PageFrame>
  );
}
