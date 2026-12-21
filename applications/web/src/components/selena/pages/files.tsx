// ═══════════════════════════════════════════════════════════════════
// صفحة الملفات (🗂) — V36-6c: مدير ملفات حقيقي بمصدرين:
//   • الإنتاج: مساحة ملفات هرمس (GET /api/files عبر /selena/api/admin/
//     files) — تنقل حقيقي داخل المجلدات (?path=)، تنزيل ببروكسي
//     (kind=hermes&path=)، ومسح بأكشن أدمني مؤكد.
//   • السندبوكس / fallback الإنتاج: التجميع من قاعدة بيانات المنصة
//     (مرفقات الشات + مكتبة المستخدم) زي ما هو.
// الأخطاء صادقة: data=null + ErrorBanner — ممنوع الـDemo الوهمي.
// V36: الخطأ (زي 403 لغير الأدمن) = ErrorBanner صادق + توجيه المستخدم
// العادي لصفحة «ملفاتي» الشخصية.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FolderTree,
  FileText,
  FileImage,
  FileArchive,
  FileCode2,
  Music,
  Download,
  Trash2,
  HardDrive,
  FolderOpen,
  ArrowUp,
  type LucideIcon,
  FolderPlus,
  Upload,
  Eye,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  PreviewNote,
  EmptyState,
  PageSkeleton,
  ErrorBanner,
  PageLinkBtn,
} from "./page-kit";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// ─── الأنواع ──────────────────────────────────────────────────────
interface FolderItem {
  id: string;
  nameAr: string;
  icon: string;
}
interface FileItem {
  id: string;
  name: string;
  folderId: string;
  size: number;
  mime: string;
  updated: string;
  origin?: string; // chat-attachment | upload | generated | hermes
  path?: string; // للمصدر الهرمسي: المسار الكامل (تنزيل/مسح)
}
interface DirItem {
  name: string;
  path: string;
}
interface FilesPayload {
  preview?: boolean;
  source?: string; // "hermes" | "database"
  hermesError?: string;
  hermes?: { path: string; parent: string | null; root: string | null };
  dirs?: DirItem[];
  folders: FolderItem[];
  files: FileItem[];
  storage?: { usedBytes: number; totalBytes: number } | null;
  stats?: Record<string, number>;
}

// ─── المصدر الحقيقي — نداء صادق بلا أي داتا وهمية ─────────────────
function useAdminFiles() {
  const [data, setData] = useState<FilesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  // مسار هرمس الحالي ("" = الجذر) — للتنقل بين المجلدات
  const [path, setPath] = useState("");

  const load = useCallback(async (dirPath: string) => {
    setLoading(true);
    setError(null);
    try {
      const url = dirPath
        ? `/selena/api/admin/files?path=${encodeURIComponent(dirPath)}`
        : "/selena/api/admin/files";
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as FilesPayload;
        setPreview(Boolean(d.preview));
        setData({
          ...d,
          folders: Array.isArray(d.folders) ? d.folders : [],
          files: Array.isArray(d.files) ? d.files : [],
          dirs: Array.isArray(d.dirs) ? d.dirs : [],
        });
      } else {
        // V36-6c: الفشل = خطأ صادق — مفيش Demo بيتمسك مكان الداتا
        const e = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        setError(e.error?.message ?? `تعذر جلب الملفات (${res.status})`);
        setData(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر الاتصال");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(path);
  }, [load, path]);

  /** تنقل هرمسي: مجلد فرعي أو رجوع لفوق (null = الجذر) */
  const navigate = useCallback((dirPath: string | null) => {
    setPath(dirPath ?? "");
  }, []);

  const refresh = useCallback(() => {
    void load(path);
  }, [load, path]);

  return { data, loading, error, preview, refresh, path, navigate };
}

// ─── أدوات مساعدة ─────────────────────────────────────────────────
function fmtSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 بايت";
  if (bytes < 1024) return `${bytes} بايت`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} ك.ب`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} م.ب`;
  return `${(mb / 1024).toFixed(2)} ج.ب`;
}

function relTimeAr(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t) || t <= 0) return "—";
  const diffSec = Math.round((t - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 2592000) return rtf.format(Math.round(diffSec / 86400), "day");
  return rtf.format(Math.round(diffSec / 2592000), "month");
}

function fileVisual(mime: string): { Icon: LucideIcon; tone: string; labelAr: string } {
  if (mime.startsWith("image/")) return { Icon: FileImage, tone: "text-violet-300", labelAr: "صورة" };
  if (mime.startsWith("audio/")) return { Icon: Music, tone: "text-amber-300", labelAr: "صوت" };
  if (mime.startsWith("video/")) return { Icon: FileImage, tone: "text-cyan-300", labelAr: "فيديو" };
  if (mime.includes("gzip") || mime.includes("zip") || mime.includes("tar")) return { Icon: FileArchive, tone: "text-emerald-300", labelAr: "أرشيف" };
  if (mime.includes("json") || mime.includes("csv")) return { Icon: FileCode2, tone: "text-cyan-300", labelAr: "بيانات" };
  if (mime.includes("pdf")) return { Icon: FileText, tone: "text-rose-300", labelAr: "مستند" };
  return { Icon: FileText, tone: "text-sl-dim", labelAr: "ملف" };
}

/** رابط التنزيل الصحيح حسب مصدر الصف — B7P1: مسارات حقيقية بس.
 * صفوف هرمس مالها مسار تنزيل (مفيش إندبوينت قراءة على البوابة) —
 * بترجع "" والزرار ما بيظهرش ليها (بدل اللينك الميت 404). */
function downloadHref(f: FileItem): string {
  if (f.origin === "hermes") {
    return "";
  }
  if (f.origin === "chat-attachment") {
    return `/selena/api/admin/files/download?kind=attachment&id=${encodeURIComponent(f.id)}`;
  }
  return `/selena/api/admin/files/download?kind=library&id=${encodeURIComponent(f.id)}`;
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function FilesPage() {
  const [activeFolder, setActiveFolder] = useState<string | "all">("all");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewData, setPreviewData] = useState<{ path: string; content: string } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement | null>(null);

  const { data, loading, error, preview, refresh, path, navigate } = useAdminFiles();

  const isHermes = data?.source === "hermes";
  const folders = useMemo(
    () =>
      Array.isArray(data?.folders)
        ? data.folders.filter((f) => Boolean(f) && typeof f === "object")
        : [],
    [data]
  );
  const files = useMemo(
    () =>
      (Array.isArray(data?.files) ? data.files : [])
        .filter((f) => Boolean(f) && typeof f === "object")
        .map((f) => ({
          ...f,
          name: typeof f.name === "string" ? f.name : "ملف",
          mime: typeof f.mime === "string" ? f.mime : "",
          size: typeof f.size === "number" && Number.isFinite(f.size) ? f.size : 0,
        })),
    [data]
  );
  const dirs = useMemo(
    () => (Array.isArray(data?.dirs) ? data.dirs.filter((d) => d && d.name && d.path) : []),
    [data]
  );
  const storage = data?.storage ?? null;

  const foldersWithStats = useMemo(
    () =>
      folders.map((f) => {
        const own = files.filter((x) => x.folderId === f.id);
        return { ...f, count: own.length, bytes: own.reduce((a, x) => a + x.size, 0) };
      }),
    [folders, files]
  );

  const visible = useMemo(() => {
    if (isHermes) return files; // هرمس: قائمة المجلد الحالي كما هي
    const list = activeFolder === "all" ? files : files.filter((x) => x.folderId === activeFolder);
    return [...list].sort((a, b) => (a.updated < b.updated ? 1 : -1));
  }, [files, activeFolder, isHermes]);

  const totalBytes = files.reduce((a, x) => a + x.size, 0);
  const usedPct =
    storage && storage.totalBytes > 0
      ? Math.min(100, Math.round((storage.usedBytes / storage.totalBytes) * 100))
      : null;

  // ── مسح ملف هرمسي (أكشن أدمني حقيقي بتأكيد) ──────────────────────
  const deleteHermesFile = async (f: FileItem) => {
    if (!f.path || deleting) return;
    const ok = window.confirm(`متأكد إنك عايز تمسح «${f.name}» من مساحة هرمس نهائيًا؟ الفعل مش بيرجع تاني.`);
    if (!ok) return;
    setDeleting(f.id);
    try {
      const res = await fetch("/selena/api/admin/files", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ kind: "hermes", path: f.path }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        preview?: boolean;
        messageAr?: string;
        error?: { message?: string };
      };
      if (d.preview) {
        toast({ title: "وضع معاينة — مفيش مسح", description: d.messageAr ?? "المسح بيتنفذ على الإنتاج بس." });
        return;
      }
      if (!res.ok || !d.ok) {
        toast({
          title: "المسح فشل",
          description: d.error?.message ?? `HTTP ${res.status}`,
          variant: "destructive",
        });
        return;
      }
      toast({ title: `اتمسح ${f.name} فعليًا من مساحة هرمس ✓` });
      refresh();
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setDeleting(null);
    }
  };

  // ── مسح عنصر مكتبة محلي (كما كان) ────────────────────────────────
  const deleteLibraryFile = async (f: FileItem) => {
    if (deleting) return;
    setDeleting(f.id);
    try {
      const res = await fetch(`/selena/api/library/${encodeURIComponent(f.id)}`, { method: "DELETE" });
      if (res.ok) {
        toast({ title: `اتمسح ${f.name} فعليًا ✓` });
        refresh();
      } else {
        const e = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        toast({ title: "المسح فشل", description: e.error?.message ?? `HTTP ${res.status}`, variant: "destructive" });
      }
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setDeleting(null);
    }
  };

  const onDelete = (f: FileItem) => {
    if (f.origin === "hermes") {
      void deleteHermesFile(f);
      return;
    }
    if (f.origin === "chat-attachment") {
      toast({
        title: "مرفق محادثة",
        description: "مرفقات الشات بتتمسح مع رسالتها من جوه المحادثة نفسها — هنا عرض وتنظيم بس",
      });
      return;
    }
    void deleteLibraryFile(f);
  };

  const activeFolderName =
    activeFolder === "all" ? "كل الملفات" : folders.find((f) => f.id === activeFolder)?.nameAr ?? "مجلد";

  // ═══ PARITY (2026-10-05): قراءة/إنشاء مجلد/رفع — من هيرمس ═══
  const createFolder = useCallback(async () => {
    const name = folderName.trim();
    if (!name) return;
    setBusyAction("mkdir");
    try {
      const full = path ? `${path.replace(/\/$/, "")}/${name}` : name;
      const res = await fetch("/selena/api/admin/files/mkdir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: full }) });
      if (!res.ok) throw new Error(String(((await res.json().catch(() => ({}))) as { error?: { message?: string } })?.error?.message ?? `فشل (${res.status})`));
      setNewFolderOpen(false); setFolderName(""); refresh();
    } catch (e) { alert((e as Error).message); } finally { setBusyAction(null); }
  }, [folderName, path, refresh]);

  const uploadFiles = useCallback(async (fl: FileList | null) => {
    if (!fl || !fl.length) return;
    setBusyAction("upload");
    try {
      for (const f of Array.from(fl)) {
        const form = new FormData();
        form.append("path", path);
        form.append("overwrite", "true");
        form.append("file", f, f.name);
        const res = await fetch("/selena/api/admin/files/upload", { method: "POST", body: form });
        if (!res.ok) throw new Error(String(((await res.json().catch(() => ({}))) as { error?: { message?: string } })?.error?.message ?? `فشل رفع ${f.name}`));
      }
      refresh();
    } catch (e) { alert((e as Error).message); } finally { setBusyAction(null); }
  }, [path, refresh]);

  const openPreview = useCallback(async (p: string) => {
    setBusyAction("read");
    try {
      const res = await fetch(`/selena/api/admin/files/read?path=${encodeURIComponent(p)}`);
      if (!res.ok) throw new Error(String(((await res.json().catch(() => ({}))) as { error?: { message?: string } })?.error?.message ?? `فشل (${res.status})`));
      const d = (await res.json()) as { content?: string };
      setPreviewData({ path: p, content: String(d.content ?? "") });
      setPreviewOpen(true);
    } catch (e) { alert((e as Error).message); } finally { setBusyAction(null); }
  }, []);

  return (
    <PageFrame
      title="الملفات"
      icon="🗂"
      subtitle={
        isHermes
          ? "مدير ملفات مساحة هرمس — تنقل حقيقي بين المجلدات، تنزيل ومسح بأكشن أدمني"
          : "مدير ملفات المنصة — المرفقات والمكتبة في مكان واحد"
      }
      actions={
        <div className="flex items-center gap-1.5">
          <input ref={uploadRef} type="file" multiple className="hidden" onChange={(e) => { void uploadFiles(e.target.files); e.target.value = ""; }} />
          <button type="button" onClick={() => uploadRef.current?.click()} disabled={busyAction === "upload"} className="flex h-10 items-center gap-1.5 rounded-full border border-sl-line px-3 text-xs font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50">
            <Upload className="h-4 w-4" aria-hidden="true" />{busyAction === "upload" ? "بيرفع..." : "رفع"}
          </button>
          <button type="button" onClick={() => setNewFolderOpen(true)} disabled={busyAction === "mkdir"} className="flex h-10 items-center gap-1.5 rounded-full border border-sl-line px-3 text-xs font-bold text-sl-ink hover:bg-white/10 disabled:opacity-50">
            <FolderPlus className="h-4 w-4" aria-hidden="true" />{`مجلد جديد`}
          </button>
          <RefreshBtn onClick={refresh} loading={loading} />
        </div>
      }
    >
      <PreviewNote show={preview} />

      {error && !data ? (
        <div className="mb-3">
          <ErrorBanner error={error} onRetry={refresh} />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sl-line bg-sl-surface p-3">
            <p className="text-xs leading-6 text-sl-dim">
              الصفحة دي للإدارة — ملفاتك الشخصية (مرفقات شاتك + مكتبتك) في صفحة «ملفاتي».
            </p>
            <PageLinkBtn pageId="myfiles" label="افتح ملفاتي" />
          </div>
        </div>
      ) : loading && !data ? (
        <PageSkeleton rows={6} />
      ) : !data ? (
        <EmptyState text="مفيش بيانات ملفات راجعة — حدّث الصفحة." icon="🗂" />
      ) : (
        <>
          {/* تحذير أمين لو هرمس فشل واتجمّع من الداتابيز بدلًا منه (إنتاج) */}
          {data.hermesError ? (
            <div className="mb-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4 text-xs font-bold leading-6 text-amber-200">
              {data.hermesError}
            </div>
          ) : null}

          {/* بطاقات التخزين */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="عدد الملفات" value={files.length} hint={isHermes ? "في المجلد الحالي" : "في كل المجلدات"} />
            <StatCard label="المجلدات" value={isHermes ? dirs.length : folders.length} />
            <StatCard label="حجم الملفات" value={fmtSize(totalBytes)} hint="مجموع الملفات المعروضة" />
            <StatCard
              label="المساحة المستخدمة"
              value={storage && (storage.totalBytes > 0 || storage.usedBytes > 0) ? fmtSize(storage.usedBytes) : "—"}
              hint={
                storage && storage.totalBytes
                  ? `من ${fmtSize(storage.totalBytes)} إجمالي`
                  : storage && storage.usedBytes > 0
                    ? "قاعدة البيانات على القرص"
                    : isHermes
                      ? "غير متاحة من مساحة هرمس"
                      : undefined
              }
              tone={usedPct != null && usedPct > 85 ? "warn" : "default"}
            />
          </div>

          {/* شريط الاستهلاك (مصدر الداتابيز بس — هرمس ما بيرجعش سعة) */}
          {usedPct != null ? (
            <div className="mt-3 rounded-2xl border border-sl-line bg-sl-surface p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-xs font-bold text-sl-dim">
                  <HardDrive className="h-4 w-4 text-violet-300" aria-hidden="true" />
                  استهلاك التخزين
                </p>
                <p className="font-mono text-[11px] tabular-nums text-sl-dim" dir="ltr">
                  {usedPct}%
                </p>
              </div>
              <div
                className="mt-2 h-2 overflow-hidden rounded-full bg-white/10"
                role="progressbar"
                aria-label="نسبة استهلاك التخزين"
                aria-valuenow={usedPct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="sl-grad-bg h-full rounded-full" style={{ width: `${usedPct}%` }} />
              </div>
            </div>
          ) : null}

          {/* ═══ مصدر هرمس: تنقل + قايمة المجلد الحالي ═══ */}
          {isHermes ? (
            <section
              aria-label="ملفات مساحة هرمس"
              className="mt-4 min-w-0 rounded-2xl border border-sl-line bg-sl-surface p-3"
            >
              {/* شريط التنقل: الجذر + المسار الحالي + زر الرجوع */}
              <div className="mb-2 flex flex-wrap items-center gap-2 border-b border-sl-line/60 px-1 pb-2">
                <button
                  type="button"
                  onClick={() => navigate(null)}
                  aria-current={path === "" ? "page" : undefined}
                  className={cn(
                    "flex h-11 items-center gap-1.5 rounded-full border px-4 text-xs font-bold transition-colors",
                    path === ""
                      ? "border-violet-400/60 bg-violet-400/10 text-sl-ink"
                      : "border-sl-line bg-sl-surface2 text-sl-dim hover:bg-white/5 hover:text-sl-ink"
                  )}
                >
                  <FolderTree className="h-4 w-4" aria-hidden="true" />
                  جذر مساحة هرمس
                </button>
                {path ? (
                  <span dir="ltr" className="min-w-0 flex-1 truncate rounded-lg bg-black/30 px-2.5 py-2 font-mono text-[11px] text-sl-dim" title={path}>
                    {path}
                  </span>
                ) : (
                  <span className="flex-1 text-[11px] font-bold text-sl-dim">المجلد الجذري</span>
                )}
                {data.hermes?.parent ? (
                  <button
                    type="button"
                    onClick={() => navigate(data.hermes?.parent ?? null)}
                    className="flex h-11 items-center gap-1.5 rounded-full border border-sl-line bg-sl-surface2 px-4 text-xs font-bold text-sl-dim transition-colors hover:bg-white/5 hover:text-sl-ink"
                    aria-label="ارجع للمجلد الأعلى"
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    لأعلى
                  </button>
                ) : null}
              </div>

              {/* المجلدات الفرعية */}
              {dirs.length > 0 ? (
                <ul className="mb-2 grid gap-1.5 sm:grid-cols-2">
                  {dirs.map((d) => (
                    <li key={d.path}>
                      <button
                        type="button"
                        onClick={() => navigate(d.path)}
                        className="flex w-full items-center gap-2.5 rounded-xl border border-sl-line/70 bg-sl-surface2 p-2.5 text-start transition-colors hover:border-violet-400/30"
                        aria-label={`افتح مجلد ${d.name}`}
                      >
                        <FolderOpen className="h-5 w-5 shrink-0 text-violet-300" aria-hidden="true" />
                        <span dir="ltr" className="min-w-0 flex-1 truncate text-sm font-bold text-sl-ink">
                          {d.name}
                        </span>
                        <span className="shrink-0 text-[10px] font-bold text-sl-dim">مجلد</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}

              {/* الملفات */}
              {visible.length === 0 ? (
                <EmptyState text="المجلد ده فاضي — مفيش ملفات أو مجلدات فرعية." icon="🗂" />
              ) : (
                <ul className="space-y-1.5">
                  {visible.map((f) => {
                    const v = fileVisual(f.mime);
                    return (
                      <li
                        key={f.id}
                        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-sl-line/70 bg-sl-surface2 p-2.5 transition-colors hover:border-violet-400/30 sm:grid-cols-[minmax(0,1fr)_80px_112px_104px_112px]"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <v.Icon className={cn("h-5 w-5 shrink-0", v.tone)} aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-sl-ink" dir="ltr" title={f.name}>
                              {f.name}
                            </p>
                            <p className="mt-0.5 flex items-center gap-1.5 text-[10px] text-sl-dim sm:hidden">
                              <span className="rounded-full bg-violet-400/15 px-1.5 py-0.5 font-bold text-violet-300">من مساحة هرمس</span>
                              {v.labelAr} · {fmtSize(f.size)} · {relTimeAr(f.updated)}
                            </p>
                            <p className="mt-0.5 hidden items-center gap-1.5 text-[10px] text-sl-dim sm:flex">
                              <span className="rounded-full bg-violet-400/15 px-1.5 py-0.5 font-bold text-violet-300">من مساحة هرمس</span>
                            </p>
                          </div>
                        </div>
                        <span className="hidden shrink-0 text-xs font-bold tabular-nums text-sl-dim sm:block">
                          {fmtSize(f.size)}
                        </span>
                        <span className="hidden shrink-0 font-mono text-[10px] text-sl-dim sm:block" dir="ltr">
                          {f.mime}
                        </span>
                        <span className="hidden shrink-0 text-[11px] font-semibold text-sl-dim sm:block">
                          {relTimeAr(f.updated)}
                        </span>
                        <div className="flex items-center justify-end gap-1.5">
                          {downloadHref(f) ? (
                            <a
                              href={downloadHref(f)}
                              aria-label={`تحميل الملف ${f.name}`}
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:border-emerald-400/40 hover:text-emerald-300 focus-visible:outline-2 focus-visible:outline-violet-400"
                            >
                              <Download className="h-4 w-4" aria-hidden="true" />
                            </a>
                          ) : (
                            <span
                              title="ملف من مساحة هرمس — عرض من هنا (مفيش تنزيل)"
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-sl-line/60 text-sl-dim/40"
                            >
                              <Download className="h-4 w-4" aria-hidden="true" />
                            </span>
                          )}
                          <button
                            type="button"
                            aria-label={`مسح الملف ${f.name}`}
                            disabled={deleting === f.id}
                            onClick={() => onDelete(f)}
                            title="مسح نهائي من مساحة هرمس (بتأكيد)"
                            className="flex h-11 w-11 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:border-red-400/40 hover:text-red-300 focus-visible:outline-2 focus-visible:outline-violet-400 disabled:opacity-50"
                          >
                            <Trash2 className={cn("h-4 w-4", deleting === f.id && "animate-pulse")} aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ) : (
            /* ═══ مصدر الداتابيز: شجرة المجلدات + جدول الملفات (كما كان) ═══ */
            <div className="mt-4 grid gap-4 lg:grid-cols-[230px_minmax(0,1fr)]">
              <nav
                aria-label="مجلدات الملفات"
                className="h-fit rounded-2xl border border-sl-line bg-sl-surface p-2"
              >
                <p className="flex items-center gap-2 px-2 pb-2 pt-1 text-[11px] font-extrabold text-sl-dim">
                  <FolderTree className="h-4 w-4" aria-hidden="true" />
                  ملفات المنصة
                </p>
                <ul className="space-y-1">
                  <li>
                    <button
                      type="button"
                      onClick={() => setActiveFolder("all")}
                      aria-pressed={activeFolder === "all"}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-xl px-2.5 py-2.5 text-start text-sm font-bold transition-colors",
                        activeFolder === "all"
                          ? "bg-violet-400/10 text-sl-ink"
                          : "text-sl-dim hover:bg-white/5 hover:text-sl-ink"
                      )}
                    >
                      <span aria-hidden="true" className="text-base">🗂</span>
                      <span className="min-w-0 flex-1 truncate">كل الملفات</span>
                      <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-sl-dim">
                        {files.length}
                      </span>
                    </button>
                  </li>
                  {foldersWithStats.map((f) => (
                    <li key={f.id} className="ps-3">
                      <button
                        type="button"
                        onClick={() => setActiveFolder(f.id)}
                        aria-pressed={activeFolder === f.id}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-xl px-2.5 py-2.5 text-start text-sm font-bold transition-colors",
                          activeFolder === f.id
                            ? "bg-violet-400/10 text-sl-ink"
                            : "text-sl-dim hover:bg-white/5 hover:text-sl-ink"
                        )}
                      >
                        <span aria-hidden="true" className="text-base">{f.icon}</span>
                        <span className="min-w-0 flex-1 truncate">{f.nameAr}</span>
                        <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-sl-dim">
                          {f.count}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="px-2 pb-1 pt-3 text-[10px] leading-4 text-sl-dim">
                  الحجم الكلي {fmtSize(totalBytes)} — إدارة الملفات الكاملة (رفع/إعادة تسمية) بتتفتح من لوحة الأدمن على الإنتاج.
                </p>
              </nav>

              <section
                aria-label={`ملفات ${activeFolderName}`}
                className="min-w-0 rounded-2xl border border-sl-line bg-sl-surface p-3"
              >
                <div className="mb-2 flex items-center justify-between gap-2 px-1">
                  <h2 className="text-sm font-extrabold text-sl-ink">{activeFolderName}</h2>
                  <span className="text-[11px] font-bold tabular-nums text-sl-dim">
                    {visible.length} ملف · {fmtSize(visible.reduce((a, x) => a + x.size, 0))}
                  </span>
                </div>

                <div
                  className="hidden grid-cols-[minmax(0,1fr)_80px_112px_104px_112px] gap-2 px-2 pb-1 text-[11px] font-extrabold text-sl-dim sm:grid"
                  aria-hidden="true"
                >
                  <span>الاسم</span>
                  <span>الحجم</span>
                  <span>النوع</span>
                  <span>آخر تحديث</span>
                  <span className="text-end">إجراءات</span>
                </div>

                {visible.length === 0 ? (
                  <EmptyState text="المجلد ده فاضي — مفيش ملفات متطابقة مع الفلتر الحالي." icon="🗂" />
                ) : (
                  <ul className="space-y-1.5">
                    {visible.map((f) => {
                      const v = fileVisual(f.mime);
                      return (
                        <li
                          key={f.id}
                          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-sl-line/70 bg-sl-surface2 p-2.5 transition-colors hover:border-violet-400/30 sm:grid-cols-[minmax(0,1fr)_80px_112px_104px_112px]"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <v.Icon className={cn("h-5 w-5 shrink-0", v.tone)} aria-hidden="true" />
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-sl-ink" dir="ltr" title={f.name}>
                                {f.name}
                              </p>
                              <p className="mt-0.5 truncate text-[10px] text-sl-dim sm:hidden">
                                {v.labelAr} · {fmtSize(f.size)} · {relTimeAr(f.updated)}
                              </p>
                            </div>
                          </div>
                          <span className="hidden shrink-0 text-xs font-bold tabular-nums text-sl-dim sm:block">
                            {fmtSize(f.size)}
                          </span>
                          <span className="hidden shrink-0 font-mono text-[10px] text-sl-dim sm:block" dir="ltr">
                            {f.mime}
                          </span>
                          <span className="hidden shrink-0 text-[11px] font-semibold text-sl-dim sm:block">
                            {relTimeAr(f.updated)}
                          </span>
                          <div className="flex items-center justify-end gap-1.5">
                            {downloadHref(f) ? (
                            <a
                              href={downloadHref(f)}
                              aria-label={`تحميل الملف ${f.name}`}
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:border-emerald-400/40 hover:text-emerald-300 focus-visible:outline-2 focus-visible:outline-violet-400"
                            >
                              <Download className="h-4 w-4" aria-hidden="true" />
                            </a>
                            ) : (
                            <span
                              title="ملف من مساحة هرمس — عرض من هنا (مفيش تنزيل)"
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-sl-line/60 text-sl-dim/40"
                            >
                              <Download className="h-4 w-4" aria-hidden="true" />
                            </span>
                            )}
                            {f.path ? (
                              <button
                                type="button"
                                aria-label={`معاينة الملف ${f.name}`}
                                disabled={busyAction === "read"}
                                onClick={() => void openPreview(String(f.path))}
                                className="flex h-11 w-11 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300 focus-visible:outline-2 focus-visible:outline-violet-400 disabled:opacity-50"
                              >
                                <Eye className="h-4 w-4" aria-hidden="true" />
                              </button>
                            ) : null}
                            <button
                              type="button"
                              aria-label={`مسح الملف ${f.name}`}
                              disabled={deleting === f.id}
                              onClick={() => onDelete(f)}
                              className="flex h-11 w-11 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:border-red-400/40 hover:text-red-300 focus-visible:outline-2 focus-visible:outline-violet-400 disabled:opacity-50"
                            >
                              <Trash2 className={cn("h-4 w-4", deleting === f.id && "animate-pulse")} aria-hidden="true" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          )}

          {/* شرح */}
          <SectionCard title="إيه اللي بيتخزن هنا؟">
            <p className="text-xs leading-6 text-sl-dim">
              {isHermes ? (
                <>
                  المعروض ده محتوى <strong className="text-sl-ink">مساحة ملفات هرمس</strong> الفعلية على
                  السيرفر — نفس الملفات اللي محرك هرمس وداشبورده بيشتغلوا عليها. التنزيل بيتم عبر
                  بروكسي أدمني (كوكي جلستك بيتحوّل)، والمسح أكشن حقيقي بتأكيد وهرمس بيفضّل حراسة
                  المسارات الحساسة بنفسه.
                </>
              ) : (
                <>
                  ملفات المنصة من قاعدة بياناتها: <strong className="text-sl-ink">مرفقات المحادثات</strong> و
                  <strong className="text-sl-ink"> مكتبة المستخدمين</strong> (الرفع + المتولد بالذكاء
                  الاصطناعي). المساحة محسوبة من ملف القاعدة على القرص.
                </>
              )}
            </p>
          </SectionCard>
        </>
      )}
      {/* PARITY: مجلد جديد */}
      <Dialog open={newFolderOpen} onOpenChange={setNewFolderOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{`مجلد جديد`}</DialogTitle>
            <DialogDescription>{`هيتعمل جوه المجلد الحالي: ${path || "/"}`}</DialogDescription>
          </DialogHeader>
          <Input value={folderName} onChange={(e) => setFolderName(e.target.value)} placeholder={`اسم المجلد`} className="h-11 bg-sl-surface2" />
          <DialogFooter>
            <button type="button" onClick={() => void createFolder()} disabled={busyAction === "mkdir"} className="h-11 rounded-2xl bg-violet-500/80 px-4 text-sm font-bold text-white hover:bg-violet-500 disabled:opacity-50">
              {busyAction === "mkdir" ? "بيعمل..." : "اعمل المجلد"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* PARITY: معاينة محتوى ملف */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="truncate">{previewData?.path ?? ""}</DialogTitle>
            <DialogDescription>{`محتوى الملف من هيرمس`}</DialogDescription>
          </DialogHeader>
          <pre dir="ltr" className="slim-scroll max-h-[60vh] overflow-auto rounded-xl bg-black/40 p-3 text-[11px] leading-5 text-sl-ink">{previewData?.content ?? ""}</pre>
        </DialogContent>
      </Dialog>

    </PageFrame>
  );
}

