// ═══════════════════════════════════════════════════════════════════
// صفحة ملفاتي (📁) — FIX-B2: المصدر بقى مسار الملفات المحلي الحقيقي
// GET /selena/api/files (ownership-scoped — ملفات المستخدم نفسه من
// FileAsset) والتنزيل عبر /selena/api/files/[fileId]/download (رابط
// حقيقي بيوجّه المتصفح للسيرفر — ممنوع توست «جاري التحميل» الوهمي).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  StatCard,
  SectionCard,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
} from "./page-kit";
import { selenaApi, type MyFileEntry } from "@/lib/selena/client";
import { useSelena } from "@/lib/selena/store";
import { prefillComposer } from "../chat/composer";
import { fileConversionPrompt } from "../chat/quick-actions";

// أيقونة + وصف عربي حسب نوع الملف
function fileMeta(f: MyFileEntry): { icon: string; labelAr: string; ext: string } {
  const m = (f.mime ?? "").toLowerCase();
  const n = (f.name ?? "").toLowerCase();
  if (m === "application/pdf" || n.endsWith(".pdf"))
    return { icon: "📕", labelAr: "مستند PDF", ext: "PDF" };
  if (m.includes("word") || n.endsWith(".docx") || n.endsWith(".doc"))
    return { icon: "📝", labelAr: "مستند وورد", ext: "DOCX" };
  if (m.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg)$/.test(n))
    return { icon: "🖼️", labelAr: "صورة", ext: "PNG" };
  if (m.startsWith("audio/") || /\.(mp3|wav|ogg|m4a)$/.test(n))
    return { icon: "🎵", labelAr: "ملف صوتي", ext: "MP3" };
  if (m === "text/csv" || n.endsWith(".csv"))
    return { icon: "📊", labelAr: "جدول بيانات", ext: "CSV" };
  if (m.startsWith("video/") || /\.(mp4|mov|webm)$/.test(n))
    return { icon: "🎬", labelAr: "فيديو", ext: "MP4" };
  if (m.startsWith("text/") || /\.(txt|md)$/.test(n))
    return { icon: "📄", labelAr: "نص", ext: "TXT" };
  return { icon: "📦", labelAr: "ملف", ext: "—" };
}

function formatSize(bytes?: number): string {
  if (bytes == null || Number.isNaN(Number(bytes))) return "—";
  const b = Number(bytes);
  if (b < 1024) return `${b} بايت`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} ك.ب`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} م.ب`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(1)} ج.ب`;
}

function formatDate(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" });
}

const CATEGORY_AR: Record<string, string> = {
  uploads: "مرفوع",
  generated: "مولَّد",
  library: "مكتبة",
  downloads: "تنزيلات",
};

export default function MyFilesPage() {
  const openPage = useSelena((s) => s.openPage);
  const closePage = useSelena((s) => s.closePage);
  const setChatMode = useSelena((s) => s.setChatMode);
  const setVideoPrefill = useSelena((s) => s.setVideoPrefill);
  const [files, setFiles] = useState<MyFileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // القائمة الحقيقية من مسار الملفات المحلي (ownership-scoped)
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await selenaApi.myFiles();
      setFiles(list);
    } catch (err) {
      setError((err as Error).message ?? "تعذر جلب ملفاتك — جرّب تاني");
      setFiles([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const totalSize = files.reduce((acc, f) => acc + (Number(f.size) || 0), 0);
  const images = files.filter((f) => fileMeta(f).ext === "PNG").length;
  const docs = files.length - images;

  return (
    <PageFrame
      title="ملفاتي"
      icon="📁"
      subtitle="ملفات مساحتك — كل اللي رفعته وولّدته على السيرفر"
      actions={<RefreshBtn onClick={() => void load()} loading={loading} />}
    >
      {error ? <ErrorBanner error={error} onRetry={() => void load()} /> : null}
      {loading && files.length === 0 ? (
        <PageSkeleton rows={6} />
      ) : (
        <>
          {/* إحصائيات */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="عدد الملفات" value={files.length} tone="good" hint="من مساحتك على السيرفر" />
            <StatCard label="الحجم الكلي" value={formatSize(totalSize)} />
            <StatCard label="صور" value={images} />
            <StatCard label="مستندات ووسائط" value={docs} />
          </div>

          {/* شبكة الملفات */}
          <SectionCard title={`ملفاتك (${files.length})`}>
            {files.length === 0 ? (
              <EmptyState
                text="مفيش ملفات في مساحتك لسه — ارفع ملف من الشات أو ولّد صورة/صوت وهيظهر هنا."
                icon="📁"
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {files.map((f) => {
                  const meta = fileMeta(f);
                  return (
                    <div
                      key={f.id}
                      className="flex flex-col gap-3 rounded-2xl border border-sl-line bg-sl-surface2 p-4 transition-colors hover:border-violet-400/40"
                    >
                      <div className="flex items-start gap-3">
                        <span aria-hidden="true" className="text-3xl leading-none">
                          {meta.icon}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-extrabold text-sl-ink" title={f.name}>
                            {f.name}
                          </p>
                          <p className="mt-0.5 text-[11px] text-sl-dim">
                            {meta.labelAr} · {formatSize(f.size)}
                            {f.category && CATEGORY_AR[f.category] ? ` · ${CATEGORY_AR[f.category]}` : ""}
                          </p>
                        </div>
                        <span className="shrink-0 rounded-full bg-white/5 px-2.5 py-1 text-[10px] font-bold text-sl-dim">
                          {meta.ext}
                        </span>
                      </div>
                      <p className="text-[11px] text-sl-dim">{formatDate(f.createdAt)}</p>
                      {/* تنزيل حقيقي — رابط مباشر لمسار التنزيل الآمن
                          (ملكية + بدون كشف مسارات داخلية) */}
                      {/* V2-BUILD — أفعال حقيقية على الملف المملوك: فيديو
                          شرح (صفحة فيديوهات الشرح مع تعبئة) + تحويل لماركداون/
                          صورة عبر دور شغل (التنفيذ داخل دور هرمس، لا نداء مباشر) */}
                      {(() => {
                        const n = (f.name ?? "").toLowerCase();
                        const m = (f.mime ?? "").toLowerCase();
                        const lectureOk = m === "application/pdf" || n.endsWith(".pdf") || n.endsWith(".docx") || n.endsWith(".pptx") || n.endsWith(".txt") || n.endsWith(".md") || m.startsWith("text/");
                        const htmlOk = n.endsWith(".html") || n.endsWith(".htm") || m.includes("html");
                        if (!lectureOk && !htmlOk) return null;
                        return (
                          <div className="flex flex-wrap items-center gap-2">
                            {lectureOk ? (
                              <button
                                type="button"
                                onClick={() => { setVideoPrefill({ fileId: f.id, fileName: f.name }); openPage("video-lectures"); }}
                                aria-label={`حوّل ${f.name} لفيديو شرح`}
                                className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-violet-400/40 px-3 text-xs font-bold text-violet-200 transition-colors hover:bg-violet-400/10"
                              >
                                🎬 حوّل لفيديو شرح
                              </button>
                            ) : null}
                            {lectureOk ? (
                              <button
                                type="button"
                                onClick={() => { closePage(); void setChatMode("work"); prefillComposer(fileConversionPrompt(f.name, "file2markdown")); }}
                                aria-label={`حوّل ${f.name} لماركداون`}
                                className="flex h-11 items-center justify-center gap-2 rounded-xl border border-sl-line px-3 text-xs font-bold text-sl-dim transition-colors hover:bg-white/5 hover:text-sl-ink"
                              >
                                📄 لماركداون
                              </button>
                            ) : null}
                            {htmlOk ? (
                              <button
                                type="button"
                                onClick={() => { closePage(); void setChatMode("work"); prefillComposer(fileConversionPrompt(f.name, "html2img")); }}
                                aria-label={`حوّل ${f.name} لصورة`}
                                className="flex h-11 items-center justify-center gap-2 rounded-xl border border-sl-line px-3 text-xs font-bold text-sl-dim transition-colors hover:bg-white/5 hover:text-sl-ink"
                              >
                                🖼 لصورة
                              </button>
                            ) : null}
                          </div>
                        );
                      })()}
                      <div className="flex items-center gap-2">
                        <a
                          href={`/selena/api/files/${encodeURIComponent(f.id)}/download`}
                          aria-label={`تحميل ${f.name}`}
                          className="flex h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-sl-line text-xs font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:bg-white/10 hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
                        >
                          <Download className="h-4 w-4" aria-hidden="true" />
                          تحميل
                        </a>
                        <a
                          href={`/selena/api/files/${encodeURIComponent(f.id)}/raw`}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`فتح ${f.name}`}
                          className="flex h-11 items-center justify-center gap-2 rounded-xl border border-sl-line px-3 text-xs font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:bg-white/10 hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
                        >
                          <ExternalLink className="h-4 w-4" aria-hidden="true" />
                          فتح
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">الملفات دي جايّة منين؟</strong> من مساحتك الخاصة على
            السيرفر (<span dir="ltr" className="font-mono">GET /selena/api/files</span>) — كل صورة أو
            صوت أو مستند بترفعه أو تولّده بيتخزن في مساحتك ويظهر هنا تلقائيًا. زر «تحميل» بينزّل
            الملف فعليًا من مسار التنزيل الآمن (<span dir="ltr" className="font-mono">/selena/api/files/:id/download</span>)
            — والملفات معزولة: محدش يشوف ملفات غيره.
          </p>
        </>
      )}
    </PageFrame>
  );
}
