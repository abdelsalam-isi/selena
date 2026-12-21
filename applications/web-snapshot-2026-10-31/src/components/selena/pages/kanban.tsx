// ═══════════════════════════════════════════════════════════════════
// صفحة كانبان (📋) — لوحة مهامك. V36 (إعادة توصيل): الصفحة بتقرأ
// مهامك الحقيقية من المسار المحلي GET /selena/api/tasks — نفس عقد
// صفحة المهام (selenaApi.tasks() على جدول Task في Prisma، وعلى
// الإنتاج المسار ده بيبروكس لمحرك السوارم الحقيقي). الحالة بتتوزع
// على ٣ أعمدة: قيد الانتظار (pending/waiting/متوقفة-الرصيد) ·
// جاري التنفيذ (running/streaming بكل مراحلها) · منجزة (done) —
// والمهام الفاشلة/الملغاة بتظهر في قائمة «رصد» منفصلة تحت اللوحة
// (صادقة — مش بتتحسب منجزة). الكروت «شكلها قابل للسحب» بس ثابتة —
// مفيش مكتبة dnd هنا؛ إنشاء المهام من صفحة «المهام».
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { GripVertical } from "lucide-react";
import { selenaApi, type UiTask } from "@/lib/selena/client";
import { TaskStatusChip, isTaskRunning, timeAgoAr } from "../ui-bits";
import {
  PageFrame,
  RefreshBtn,
  StatCard,
  PageSkeleton,
  ErrorBanner,
  EmptyState,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── خريطة المحركات (نفس تسميات صفحة المهام) ─────────────────────
const ENGINE_AR: Record<string, { labelAr: string; icon: string }> = {
  swarm: { labelAr: "سوارم", icon: "🐝" },
  sequential: { labelAr: "توالي", icon: "🪜" },
  legacy: { labelAr: "وكيل", icon: "🤖" },
  file: { labelAr: "ملفات", icon: "📁" },
};

// ─── الأعمدة ──────────────────────────────────────────────────────
type ColumnId = "todo" | "doing" | "done";

const COLUMNS: { id: ColumnId; labelAr: string; dotCls: string; hint: string }[] = [
  { id: "todo", labelAr: "قيد الانتظار", dotCls: "bg-amber-300", hint: "في الطابور لسه" },
  { id: "doing", labelAr: "جاري التنفيذ", dotCls: "bg-violet-300", hint: "شغالة دلوقتي" },
  { id: "done", labelAr: "منجزة", dotCls: "bg-emerald-300", hint: "خلصت بنتيجة" },
];

// V36 — خريطة حالة المهمة الحقيقية (Prisma Task: running | done |
// failed | cancelled · + حالات السوارم عبر normalizeTask) إلى عمود:
// queued/credit (pending/waiting/متوقفة-الرصيد) → قيد الانتظار ·
// planning/executing/merging/verifying (running/streaming) → جاري
// التنفيذ · done → منجزة. failed/cancelled مش عمود — ليهم «رصد» تحت.
function columnOf(t: UiTask): ColumnId {
  switch (t.status) {
    case "done":
      return "done";
    case "queued":
    case "credit":
      return "todo";
    default:
      return "doing";
  }
}

const isFlagged = (t: UiTask): boolean => t.status === "failed" || t.status === "cancelled";

// ─── الصفحة ────────────────────────────────────────────────────────
export default function KanbanPage() {
  const [tasks, setTasks] = useState<UiTask[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  // V36 — توصيل محلي حقيقي: GET /selena/api/tasks (صفوف Task من
  // قاعدة بياناتك). مفيش platform.call/swarm ولا أي DEMO — كل مهمة
  // بتتعرض هنا حقيقية.
  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const list = await selenaApi.tasks();
        if (!alive) return;
        setTasks(list);
        setError(null);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "تعذر جلب مهامك");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  // تحديث صامت كل ١٠ ثواني بس لما يكون فيه مهام شغالة — الأعمدة
  // بتتحرك لحظيًا بدون ما تختفي (التحديث اليدوي بيعرض أي خطأ بنفسه).
  const hasRunning = (tasks ?? []).some((t) => isTaskRunning(t.status));
  useEffect(() => {
    if (!hasRunning) return;
    const id = setInterval(() => {
      void selenaApi
        .tasks()
        .then((list) => setTasks(list))
        .catch(() => undefined);
    }, 10_000);
    return () => clearInterval(id);
  }, [hasRunning]);

  const board = useMemo(() => tasks ?? [], [tasks]);
  const flagged = useMemo(() => board.filter(isFlagged), [board]);
  const byCol = (c: ColumnId) => board.filter((t) => !isFlagged(t) && columnOf(t) === c);
  const countOf = (c: ColumnId) => byCol(c).length;

  return (
    <PageFrame
      title="كانبان"
      icon="📋"
      subtitle="لوحة مهامك الحقيقية — الحالة والمحرك والوقت لكل مهمة"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* إحصائيات سريعة — غير متاحة لو مفيش داتا (V36) */}
      {tasks === null ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="مهام اللوحة" value="غير متاح" hint="من مهامك الحقيقية" />
          <StatCard label="في الانتظار" value="غير متاح" tone="warn" />
          <StatCard label="جاري التنفيذ" value="غير متاح" />
          <StatCard label="منجزة" value="غير متاح" tone="good" />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="مهام اللوحة" value={board.length} hint="من مهامك الحقيقية" />
          <StatCard label="في الانتظار" value={countOf("todo")} tone="warn" />
          <StatCard label="جاري التنفيذ" value={countOf("doing")} />
          <StatCard label="منجزة" value={countOf("done")} tone="good" />
        </div>
      )}

      {loading && tasks === null ? (
        <PageSkeleton rows={5} />
      ) : tasks === null ? (
        <EmptyState text="مهامك غير متاحة دلوقتي — جرّب التحديث من الفوق." icon="📋" />
      ) : board.length === 0 ? (
        <EmptyState
          text="مفيش مهام لسه — أنشئ مهمة من صفحة «المهام» وهيظهر هنا بحالتها الحقيقية."
          icon="📋"
        />
      ) : (
        <div className="mt-4">
          {/* اللوحة — ٣ أعمدة */}
          <div className="grid items-start gap-3 md:grid-cols-3">
            {COLUMNS.map((col) => {
              const items = byCol(col.id);
              return (
                <section
                  key={col.id}
                  aria-label={`عمود ${col.labelAr} — ${items.length} مهمة`}
                  className="flex min-h-[180px] flex-col gap-2.5 rounded-2xl border border-sl-line bg-sl-surface p-3"
                >
                  <header className="flex items-center gap-2">
                    <span aria-hidden="true" className={cn("h-2.5 w-2.5 rounded-full", col.dotCls)} />
                    <h2 className="text-sm font-extrabold text-sl-ink">{col.labelAr}</h2>
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-bold tabular-nums text-sl-dim">
                      {items.length}
                    </span>
                    <span className="ms-auto hidden text-[10px] text-sl-dim sm:block">{col.hint}</span>
                  </header>

                  {items.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-sl-line py-8">
                      <p className="text-[11px] text-sl-dim">مفيش مهام هنا</p>
                    </div>
                  ) : (
                    <ul role="list" className="flex flex-col gap-2.5">
                      {items.map((t) => {
                        const engine = t.engine ? ENGINE_AR[t.engine] : null;
                        return (
                          <li
                            key={t.id}
                            aria-label={`مهمة ${t.prompt.slice(0, 60)} في عمود ${col.labelAr}`}
                            className="group cursor-grab select-none rounded-xl border border-sl-line bg-sl-surface2 p-3 shadow-sm transition-all hover:-translate-y-0.5 hover:border-violet-400/40 active:cursor-grabbing"
                          >
                            <div className="flex items-start gap-1.5">
                              <GripVertical
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sl-dim/40 transition-colors group-hover:text-violet-300"
                                aria-hidden="true"
                              />
                              <p className="line-clamp-2 min-w-0 flex-1 text-[13px] font-bold leading-5 text-sl-ink">
                                {t.prompt}
                              </p>
                            </div>
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                              <TaskStatusChip status={t.status} className="px-2 py-0.5 text-[10px]" />
                              {engine ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-sl-dim">
                                  <span aria-hidden="true">{engine.icon}</span>
                                  {engine.labelAr}
                                </span>
                              ) : null}
                              <span className="ms-auto shrink-0 text-[10px] text-sl-dim">
                                {timeAgoAr(t.createdAt)}
                              </span>
                            </div>
                            <div className="mt-1.5 flex items-center justify-between gap-2">
                              <span dir="ltr" className="truncate font-mono text-[9px] text-sl-dim/60">
                                {t.id}
                              </span>
                              {isTaskRunning(t.status) ? (
                                <span className="sl-shimmer h-1.5 w-16 rounded-full" aria-hidden="true" />
                              ) : null}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>

          {/* رصد — المهام الفاشلة/الملغاة (صادقة، مش بتتحسب منجزة) */}
          {flagged.length > 0 ? (
            <section
              className="mt-3 rounded-2xl border border-red-400/25 bg-red-400/[0.04] p-3"
              aria-label={`رصد — ${flagged.length} مهمة فاشلة أو ملغاة`}
            >
              <header className="flex flex-wrap items-center gap-2">
                <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-red-400/70" />
                <h2 className="text-xs font-extrabold text-sl-ink">
                  رصد — فشلت أو اتلغت ({flagged.length})
                </h2>
                <span className="ms-auto text-[10px] text-sl-dim">محفوظة للتاريخ — مش بتتحسب منجزة</span>
              </header>
              <ul role="list" className="mt-2 flex flex-col gap-2">
                {flagged.map((t) => (
                  <li
                    key={t.id}
                    aria-label={`مهمة ${t.prompt.slice(0, 60)} — ${t.status === "failed" ? "فاشلة" : "ملغاة"}`}
                    className="rounded-xl border border-sl-line bg-sl-surface2 p-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="line-clamp-2 min-w-0 flex-1 text-[13px] font-bold leading-5 text-sl-ink">
                        {t.prompt}
                      </p>
                      <TaskStatusChip status={t.status} className="px-2 py-0.5 text-[10px]" />
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 text-[10px] text-sl-dim">
                      <span>{timeAgoAr(t.createdAt)}</span>
                      <span dir="ltr" className="ms-auto truncate font-mono text-sl-dim/60">
                        {t.id}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">اللوحة دي بتقرأ مهامك الحقيقية</strong> — من المسار المحلي{" "}
            <span dir="ltr" className="font-mono">GET /selena/api/tasks</span> (جدول Task في قاعدة بياناتك،
            وعلى الإنتاج بيبروكس لمحرك السوارم): كل كارت بحالته الفعلية لحظة الجلب مع محركه ووقت إنشائه.
            المهام الفاشلة/الملغاة بتتعرض في «رصد» تحت اللوحة — مش بتتحسب منجزة. التحديث بيعيد الجلب، وفيه
            تحديث تلقائي كل ١٠ ثواني لما يكون فيه مهام شغالة، وإنشاء المهام من صفحة «المهام».
          </p>
        </div>
      )}
    </PageFrame>
  );
}
