// ═══════════════════════════════════════════════════════════════════
// المكتبة — شبكة عناصر الوسائط (صور/ملفات/صوت/ملاحظات) مع تحميل كسول
// للصور من /selena/api/library/{id} وأفعال: تحميل · نسخ · حذف
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useState } from "react";
import { Download, Copy, Trash2, Library as LibraryIcon, FileText, Music, StickyNote } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { selenaApi, type LibraryItem } from "@/lib/selena/client";
import { EmptyState, Spinner, timeAgoAr } from "../ui-bits";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";

// data-URL cache across mounts
const thumbCache = new Map<string, string | null>();

function ItemCard({ item, onDelete }: { item: LibraryItem; onDelete: (id: string) => void }) {
  const [thumb, setThumb] = useState<string | null | undefined>(
    thumbCache.get(item.id)
  );

  useEffect(() => {
    if (thumb !== undefined) return;
    let alive = true;
    void selenaApi.libraryItemData(item.id).then((url) => {
      thumbCache.set(item.id, url);
      if (alive) setThumb(url);
    });
    return () => {
      alive = false;
    };
  }, [item.id, thumb]);

  const isImage = item.type === "image" || (item.mime ?? "").startsWith("image/");
  const isAudio = item.type === "audio" || (item.mime ?? "").startsWith("audio/");

  // V28 — تنزيل موثّق بالملكية: العناصر اللي عندها fileId (أصل دايم على
  // الـfilesystem) بتتنزّل من مسار المصادقة المُتحقّق — والعناصر القديمة
  // (بـdataBase64 بس) بتتنزّل من مسار المكتبة المحقّق، والباقي بالداتا-URL
  const fileHref = item.fileId
    ? `/selena/api/files/${encodeURIComponent(item.fileId)}/download`
    : item.id
      ? `/selena/api/library/${encodeURIComponent(item.id)}/download`
      : null;

  const download = () => {
    if (fileHref) {
      // مسار مصادق (fileId أو library id) — التنزيل بيتحقق من الملكية سيرفر-سايد
      const a = document.createElement("a");
      a.href = fileHref;
      a.download = item.name || "selena";
      a.click();
      return;
    }
    if (!thumb) return;
    const a = document.createElement("a");
    a.href = thumb;
    a.download = item.name || "selena";
    a.click();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(thumb ?? item.name);
      toast({ title: "اتنسخ ✓" });
    } catch {
      toast({ title: "النسخ مش متاح في المتصفح ده", variant: "destructive" });
    }
  };

  return (
    <div className="group/card flex flex-col overflow-hidden rounded-2xl border border-sl-line bg-sl-surface">
      <div className="relative flex h-36 items-center justify-center bg-[#080d18]">
        {isImage ? (
          thumb ? (
            <img src={thumb} alt={item.name} className="h-full w-full object-cover" loading="lazy" />
          ) : (
            <Spinner className="h-6 w-6 text-violet-300" />
          )
        ) : (
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/5 text-sl-dim">
            {isAudio ? (
              <Music className="h-7 w-7" aria-hidden="true" />
            ) : item.type === "note" ? (
              <StickyNote className="h-7 w-7" aria-hidden="true" />
            ) : (
              <FileText className="h-7 w-7" aria-hidden="true" />
            )}
          </span>
        )}

        {/* أفعال hover */}
        <div className="absolute inset-x-0 bottom-0 flex justify-center gap-1.5 bg-gradient-to-t from-black/70 to-transparent p-2 opacity-0 transition-opacity group-hover/card:opacity-100 focus-within:opacity-100">
          {fileHref ? (
            <a
              href={fileHref}
              download
              aria-label={`تنزيل ${item.name}`}
              title="تنزيل الملف الأصلي"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-sm hover:bg-white/20"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
            </a>
          ) : (
            <button
              type="button"
              onClick={download}
              aria-label={`تحميل ${item.name}`}
              disabled={!thumb}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-sm hover:bg-white/20 disabled:opacity-40"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void copy()}
            aria-label={`نسخ ${item.name}`}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur-sm hover:bg-white/20"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onDelete(item.id)}
            aria-label={`حذف ${item.name}`}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-red-500/25 text-red-200 backdrop-blur-sm hover:bg-red-500/40"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="flex flex-col gap-0.5 px-3 py-2.5">
        <p className="truncate text-xs font-bold text-sl-ink">{item.name}</p>
        <p className="flex items-center gap-1.5 text-[10px] text-sl-dim">
          {timeAgoAr(item.createdAt)}
          {item.origin === "generated" ? (
            <span className="rounded-full bg-violet-400/15 px-1.5 py-0.5 text-[9px] font-bold text-violet-300">متولد ✨</span>
          ) : item.origin === "upload" ? (
            <span className="rounded-full bg-cyan-400/15 px-1.5 py-0.5 text-[9px] font-bold text-cyan-300">رفعك</span>
          ) : null}
        </p>
      </div>
    </div>
  );
}

export function LibraryView({ open }: { open: boolean }) {
  const [items, setItems] = useState<LibraryItem[] | null>(null);

  // نحمّل المكتبة عند فتح اللوحة بس — بيانات طازجة كل فتح (القديمة
  // بتفضل ظاهرة لحد ما الجديدة توصل — من غير وميض skeleton)
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void selenaApi.library().then((list) => {
      if (alive) setItems(list);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  const remove = async (id: string) => {
    try {
      await selenaApi.deleteLibraryItem(id);
      thumbCache.delete(id);
      setItems((list) => (list ?? []).filter((i) => i.id !== id));
    } catch {
      toast({ title: "تعذر حذف العنصر", variant: "destructive" });
    }
  };

  return (
    <SheetContent
      side="right"
      className="slim-scroll w-full overflow-y-auto border-sl-line bg-sl-bg p-0 sm:max-w-xl"
    >
      <SheetHeader className="px-4 pt-4 pb-2">
        <SheetTitle className="text-base text-sl-ink">المكتبة</SheetTitle>
      </SheetHeader>
      <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {items === null ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-48 rounded-2xl bg-white/5" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={LibraryIcon}
            title="مكتبتك فاضية"
            subtitle="مكتبتك فاضية — الصور اللي بتولدها هتظهر هنا."
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {items.map((i) => (
              <ItemCard key={i.id} item={i} onDelete={(id) => void remove(id)} />
            ))}
          </div>
        )}
      </div>
    </SheetContent>
  );
}
