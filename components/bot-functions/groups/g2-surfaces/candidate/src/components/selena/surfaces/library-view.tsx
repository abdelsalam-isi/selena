// Selena :3100 — Library surface view (G2, Function 12, candidate).
//
// OWNER ORDER 2026-11-11 ~02:36 EET: build the full functions list.
// Renders the per-user collection index (documents/media/files +
// goals/ideas as notes). Search + kind filter call listLibrary; the
// index is derived by Hermes from the caller's own workspace — files
// are never moved or copied here. Pure presentation + search state.

"use client";

import type { LibraryEntry, LibraryKind } from "@/lib/selena/surfaces-client";
import {
  SurfaceCard,
  SurfaceEmpty,
  SurfaceError,
  SurfaceLoading,
  StatusPill,
  formatSurfaceDate,
} from "./surface-shell";

const KIND_LABEL: Record<LibraryKind, string> = {
  document: "مستند",
  image: "صورة",
  audio: "صوت",
  video: "فيديو",
  file: "ملف",
  artifact: "مصنوع",
  note: "ملاحظة",
};

const KIND_FILTERS: { value: LibraryKind | null; label: string }[] = [
  { value: null, label: "الكل" },
  { value: "document", label: "مستندات" },
  { value: "image", label: "صور" },
  { value: "audio", label: "صوت" },
  { value: "video", label: "فيديو" },
  { value: "note", label: "ملاحظات" },
];

export function LibraryListView({
  items,
  loading,
  error,
  onRetry,
  query,
  onQueryChange,
  kind,
  onKindChange,
}: {
  items: LibraryEntry[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  query: string;
  onQueryChange: (q: string) => void;
  kind: LibraryKind | null;
  onKindChange: (k: LibraryKind | null) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <input
        type="search"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder="ابحث في مكتبتك…"
        aria-label="ابحث في المكتبة"
        className="w-full rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm"
      />
      <div className="flex flex-wrap gap-2" role="group" aria-label="تصفية حسب النوع">
        {KIND_FILTERS.map((f) => (
          <button
            key={f.label}
            type="button"
            onClick={() => onKindChange(f.value)}
            aria-pressed={kind === f.value}
            className={
              kind === f.value
                ? "rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-amber-300"
                : "rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-bold opacity-70"
            }
          >
            {f.label}
          </button>
        ))}
      </div>
      {loading ? (
        <SurfaceLoading label="جارٍ تحميل مكتبتك…" />
      ) : error ? (
        <SurfaceError text={error} onRetry={onRetry} />
      ) : !items || items.length === 0 ? (
        <SurfaceEmpty text="مكتبتك فارغة — الملفات والمستندات التي تجمعها تظهر هنا." />
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((entry) => (
            <li key={entry.id}>
              <SurfaceCard>
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-base font-bold">{entry.title}</h2>
                  <StatusPill label={KIND_LABEL[entry.kind]} tone="gold" />
                </div>
                <p className="mt-2 text-sm opacity-70">
                  {entry.source} · {formatSurfaceDate(entry.created_at)}
                  {entry.size_bytes !== null
                    ? ` · ${(entry.size_bytes / 1024).toFixed(0)} ك.ب`
                    : ""}
                </p>
                {entry.tags.length > 0 ? (
                  <p className="mt-2 text-xs opacity-50">
                    {entry.tags.map((t) => `#${t}`).join(" ")}
                  </p>
                ) : null}
              </SurfaceCard>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
