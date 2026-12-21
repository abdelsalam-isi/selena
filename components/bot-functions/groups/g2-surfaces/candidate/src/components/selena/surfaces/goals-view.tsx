// Selena :3100 — Goals surface view (G2, Function 11, candidate).
//
// OWNER ORDER 2026-11-11 ~02:36 EET: build the full functions list.
// Pure presentation + the write callbacks the page wires to
// surfaces-client (create / check-in / status change). Progress and
// pace are computed by Hermes and rendered here as a bar + a plain
// Arabic label — never a bare number without its explanation. Soft
// corners + gold accent only; no technical details on screen.

"use client";

import { useState } from "react";
import type { GoalItem } from "@/lib/selena/surfaces-client";
import {
  SurfaceCard,
  SurfaceEmpty,
  SurfaceError,
  SurfaceLoading,
  StatusPill,
  formatSurfaceDate,
} from "./surface-shell";

const STATUS_LABEL: Record<GoalItem["status"], string> = {
  active: "نشط",
  paused: "متوقف مؤقتاً",
  done: "مكتمل",
  abandoned: "ملغى",
};

const STATUS_TONE: Record<GoalItem["status"], "gold" | "muted" | "done"> = {
  active: "gold",
  paused: "muted",
  done: "done",
  abandoned: "muted",
};

const PACE_LABEL: Record<GoalItem["pace"], string> = {
  on_track: "على المسار",
  at_risk: "يحتاج انتباهاً",
  behind: "متأخر",
  unknown: "بدون موعد",
};

const CATEGORY_LABEL: Record<GoalItem["category"], string> = {
  health: "صحة",
  study: "دراسة",
  career: "عمل",
  finance: "مال",
  personal: "شخصي",
  family: "عائلة",
  other: "أخرى",
};

export function GoalsListView({
  items,
  loading,
  error,
  onRetry,
  onCheckIn,
  checkingInId,
}: {
  items: GoalItem[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onCheckIn?: (goal: GoalItem, milestoneId: string | null, note?: string) => void;
  checkingInId?: string | null;
}) {
  if (loading) return <SurfaceLoading label="جارٍ تحميل أهدافك…" />;
  if (error) return <SurfaceError text={error} onRetry={onRetry} />;
  if (!items || items.length === 0) {
    return (
      <SurfaceEmpty text="لا توجد أهداف بعد — حدّد هدفك الأول وستظهر خطته وتقدمه هنا." />
    );
  }
  return (
    <ul className="flex flex-col gap-3">
      {items.map((goal) => (
        <li key={goal.id}>
          <SurfaceCard>
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-base font-bold">{goal.title}</h2>
              <StatusPill
                label={STATUS_LABEL[goal.status]}
                tone={STATUS_TONE[goal.status]}
              />
            </div>
            <p className="mt-2 text-sm opacity-70">
              {CATEGORY_LABEL[goal.category]} · {PACE_LABEL[goal.pace]}
              {goal.target_date
                ? ` · الموعد: ${formatSurfaceDate(goal.target_date)}`
                : ""}
            </p>
            <div
              className="mt-3 h-2 w-full overflow-hidden rounded-full bg-white/10"
              role="progressbar"
              aria-valuenow={Math.round(goal.progress * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="h-full rounded-full bg-amber-400"
                style={{ width: `${Math.round(goal.progress * 100)}%` }}
              />
            </div>
            <p className="mt-2 text-xs opacity-70">
              {Math.round(goal.progress * 100)}٪ مكتمل — {goal.milestones_done} من{" "}
              {goal.milestones_total} محطة
            </p>
            {goal.milestones.length > 0 ? (
              <ul className="mt-3 flex flex-col gap-2">
                {goal.milestones.map((ms) => (
                  <li
                    key={ms.id}
                    className="flex items-center justify-between gap-3 text-sm"
                  >
                    <span className={ms.done ? "opacity-50 line-through" : ""}>
                      {ms.done ? "✓ " : ""}
                      {ms.title}
                      {ms.due ? ` · ${formatSurfaceDate(ms.due)}` : ""}
                    </span>
                    {!ms.done && goal.status === "active" && onCheckIn ? (
                      <button
                        type="button"
                        disabled={checkingInId === `${goal.id}:${ms.id}`}
                        onClick={() => onCheckIn(goal, ms.id)}
                        className="shrink-0 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs font-bold text-amber-300 disabled:opacity-50"
                      >
                        تمت
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {goal.status === "active" && onCheckIn ? (
              <CheckInForm
                goal={goal}
                onCheckIn={onCheckIn}
                busy={checkingInId === `${goal.id}:`}
              />
            ) : null}
          </SurfaceCard>
        </li>
      ))}
    </ul>
  );
}

function CheckInForm({
  goal,
  onCheckIn,
  busy,
}: {
  goal: GoalItem;
  onCheckIn: (goal: GoalItem, milestoneId: string | null, note?: string) => void;
  busy: boolean;
}) {
  const [note, setNote] = useState("");
  return (
    <form
      className="mt-3 flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onCheckIn(goal, null, note);
        setNote("");
      }}
    >
      <input
        type="text"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="سجّل تقدم اليوم…"
        aria-label="ملاحظة المتابعة"
        className="min-w-0 flex-1 rounded-full border border-white/10 bg-white/5 px-3 py-2 text-sm"
      />
      <button
        type="submit"
        disabled={busy}
        className="shrink-0 rounded-full border border-amber-400/30 bg-amber-400/10 px-4 py-2 text-sm font-bold text-amber-300 disabled:opacity-50"
      >
        سجّل
      </button>
    </form>
  );
}
