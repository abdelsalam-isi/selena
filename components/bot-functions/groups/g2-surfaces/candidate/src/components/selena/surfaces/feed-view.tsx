// Selena :3100 — Feed surface view (G2 completed, candidate).
//
// OWNER ORDER 2026-11-11 ~02:36 EET: build the full functions list.
// G2 addition: tapping an unread item marks it read via
// POST /v1/surfaces/feed/{id}/read (Hermes tracks read state; W39 was
// display-only). Links out to the item's source (new tab, noopener);
// nothing is fetched, executed, or written from here beyond that call.

"use client";

import type { FeedItem } from "@/lib/selena/surfaces-client";
import {
  SurfaceCard,
  SurfaceEmpty,
  SurfaceError,
  SurfaceLoading,
  StatusPill,
  formatSurfaceDate,
} from "./surface-shell";

const KIND_LABEL: Record<FeedItem["kind"], string> = {
  digest: "ملخص",
  alert: "تنبيه",
  summary: "خلاصة",
};

export function FeedListView({
  items,
  loading,
  error,
  onRetry,
  onMarkRead,
}: {
  items: FeedItem[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** Called when the user taps an unread item. */
  onMarkRead?: (id: string) => void;
}) {
  if (loading) return <SurfaceLoading label="جارٍ تحميل آخر الأخبار…" />;
  if (error) return <SurfaceError text={error} onRetry={onRetry} />;
  if (!items || items.length === 0) {
    return <SurfaceEmpty text="لا توجد منشورات بعد." />;
  }
  return (
    <ul className="flex flex-col gap-3">
      {items.map((item) => (
        <li key={item.id}>
          <SurfaceCard>
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-base font-bold">{item.title}</h2>
              <StatusPill
                label={KIND_LABEL[item.kind]}
                tone={item.kind === "alert" ? "gold" : "muted"}
              />
            </div>
            <p className="mt-2 text-sm opacity-70">{item.summary}</p>
            <p className="mt-3 text-xs opacity-50">
              {item.source_name} · {formatSurfaceDate(item.published_at)}
            </p>
            {item.source_url ? (
              <a
                href={item.source_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-amber-300"
              >
                فتح المصدر
              </a>
            ) : null}
            {!item.read && onMarkRead ? (
              <button
                type="button"
                onClick={() => onMarkRead(item.id)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs font-bold opacity-70"
              >
                تمت قراءته
              </button>
            ) : null}
          </SurfaceCard>
        </li>
      ))}
    </ul>
  );
}
