// Selena :3100 — Ideas surface view (G2 completed, candidate).
//
// OWNER ORDER 2026-11-11 ~02:36 EET: build the full functions list —
// the earlier "build-or-not" decision is answered. The build button
// below calls POST /v1/surfaces/ideas/{id}/build (W39 reserved it as
// spec; G2 built the Hermes endpoint). Hermes may still answer 403
// approval_required until the Sentinel approval channel is wired in;
// the page surfaces that as plain Arabic. The button is offered only
// for proposed/accepted ideas; building/done states show progress or
// the artifact link. Fix-round: proposed ideas also offer "اقبل الفكرة"
// (POST .../accept) and declined ideas offer "أعد اقتراحها"
// (POST .../re-propose), so the full state machine is exercisable
// from the UI. Pure presentation + the write calls; no filesystem
// access, no backend logic in the web tree.

"use client";

import Link from "next/link";
import type { IdeaItem } from "@/lib/selena/surfaces-client";
import {
  SurfaceCard,
  SurfaceEmpty,
  SurfaceError,
  SurfaceLoading,
  StatusPill,
  formatSurfaceDate,
} from "./surface-shell";

const STATUS_LABEL: Record<IdeaItem["status"], string> = {
  proposed: "مقترحة",
  accepted: "مقبولة",
  building: "قيد البناء",
  done: "تم بناؤها",
  declined: "مرفوضة",
};

const STATUS_TONE: Record<
  IdeaItem["status"],
  "gold" | "muted" | "done"
> = {
  proposed: "muted",
  accepted: "gold",
  building: "gold",
  done: "done",
  declined: "muted",
};

const EFFORT_LABEL: Record<NonNullable<IdeaItem["effort"]>, string> = {
  small: "جهد صغير",
  medium: "جهد متوسط",
  large: "جهد كبير",
};

export function IdeasListView({
  items,
  loading,
  error,
  onRetry,
  onBuild,
  buildingId,
  buildError,
  onAccept,
  onRePropose,
  actionId,
  actionError,
}: {
  items: IdeaItem[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** Called when the user picks an idea to build. */
  onBuild?: (id: string) => void;
  buildingId?: string | null;
  buildError?: string | null;
  /** Called when the user accepts a proposed idea. */
  onAccept?: (id: string) => void;
  /** Called when the user re-proposes a declined idea. */
  onRePropose?: (id: string) => void;
  actionId?: string | null;
  actionError?: string | null;
}) {
  if (loading) return <SurfaceLoading label="جارٍ تحميل الأفكار…" />;
  if (error) return <SurfaceError text={error} onRetry={onRetry} />;
  if (!items || items.length === 0) {
    return (
      <SurfaceEmpty text="لا توجد أفكار بعد — اقتراحات الوكيل تظهر هنا." />
    );
  }
  return (
    <ul className="flex flex-col gap-3">
      {items.map((item) => (
        <li key={item.id}>
          <SurfaceCard>
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-base font-bold">{item.title}</h2>
              <StatusPill
                label={STATUS_LABEL[item.status]}
                tone={STATUS_TONE[item.status]}
              />
            </div>
            <p className="mt-2 text-sm opacity-70">{item.rationale}</p>
            <p className="mt-3 text-xs opacity-50">
              {formatSurfaceDate(item.created_at)}
              {item.effort ? ` · ${EFFORT_LABEL[item.effort]}` : ""}
            </p>
            {item.built_artifact_id ? (
              <Link
                href={`/selena/artifacts/${encodeURIComponent(item.built_artifact_id)}`}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-amber-300"
              >
                عرض المصنوع
              </Link>
            ) : null}
            {(item.status === "proposed" || item.status === "accepted") &&
            onBuild ? (
              <button
                type="button"
                onClick={() => onBuild(item.id)}
                disabled={buildingId === item.id}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-amber-300 disabled:opacity-50"
              >
                {buildingId === item.id ? "جارٍ البناء…" : "ابنِ هذه الفكرة"}
              </button>
            ) : null}
            {item.status === "proposed" && onAccept ? (
              <button
                type="button"
                onClick={() => onAccept(item.id)}
                className="mt-3 ml-2 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-amber-300"
              >
                اقبل الفكرة
              </button>
            ) : null}
            {item.status === "declined" && onRePropose ? (
              <button
                type="button"
                onClick={() => onRePropose(item.id)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-amber-300"
              >
                أعد اقتراحها
              </button>
            ) : null}
            {item.status === "building" ? (
              <p className="mt-3 text-xs opacity-70">جارٍ بناء هذه الفكرة…</p>
            ) : null}
            {actionError && actionId === item.id ? (
              <p className="mt-3 text-xs text-amber-300" role="alert">
                {actionError}
              </p>
            ) : null}
            {buildError && buildingId === item.id ? (
              <p className="mt-3 text-xs text-amber-300" role="alert">
                {buildError}
              </p>
            ) : null}
          </SurfaceCard>
        </li>
      ))}
    </ul>
  );
}
