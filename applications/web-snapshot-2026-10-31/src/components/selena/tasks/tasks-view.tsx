// ═══════════════════════════════════════════════════════════════════
// صفحة المهام التقليدية (أمر المالك) — قايمة المهام + إنشاء مهمة +
// التفاصيل الحية (SSE) في لوحة جانبية للمكتب وشيت سفلي للموبايل
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useState } from "react";
import { ClipboardList, Plus, Bot, ChevronLeft } from "lucide-react";
import { useSelena } from "@/lib/selena/store";
import { arNum, EmptyState, TaskStatusChip, timeAgoAr, isTaskRunning } from "../ui-bits";
import { NewTaskDialog } from "./new-task-dialog";
import { TaskDetail } from "./task-detail";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

const ENGINE_AR: Record<string, { label: string; icon: string }> = {
  swarm: { label: "سوارم", icon: "🐝" },
  sequential: { label: "توالي", icon: "🪜" },
  legacy: { label: "وكيل", icon: "🤖" },
  file: { label: "ملفات", icon: "📁" },
};

function TaskRow({ id }: { id: string }) {
  const task = useSelena((s) => s.tasks.find((t) => t.id === id));
  const activeTaskId = useSelena((s) => s.activeTaskId);
  const selectTask = useSelena((s) => s.selectTask);
  if (!task) return null;
  const engine = task.engine ? ENGINE_AR[task.engine] : null;
  const active = activeTaskId === task.id;
  return (
    <button
      type="button"
      onClick={() => selectTask(task.id)}
      aria-label={`تفاصيل مهمة: ${task.prompt.slice(0, 50)}`}
      className={cn(
        "flex w-full flex-col gap-2 rounded-2xl border px-4 py-3.5 text-start transition-colors",
        active
          ? "border-violet-400/50 bg-sl-surface2"
          : "border-sl-line bg-sl-surface hover:border-violet-400/30 hover:bg-sl-surface2/60"
      )}
    >
      <span className="flex w-full flex-wrap items-center gap-2">
        <TaskStatusChip status={task.status} />
        {engine ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-sl-line px-2.5 py-1 text-[11px] font-semibold text-sl-dim">
            <span aria-hidden="true">{engine.icon}</span>
            {engine.label}
          </span>
        ) : null}
        <span className="ms-auto text-[11px] text-sl-dim">{timeAgoAr(task.createdAt)}</span>
      </span>
      <span className="line-clamp-2 text-sm font-semibold leading-7 text-sl-ink">
        {task.prompt}
      </span>
      {isTaskRunning(task.status) ? (
        <span className="sl-shimmer h-1.5 w-full rounded-full" aria-hidden="true" />
      ) : null}
    </button>
  );
}

export function TasksView() {
  const tasks = useSelena((s) => s.tasks);
  const tasksLoading = useSelena((s) => s.tasksLoading);
  const loadTasks = useSelena((s) => s.loadTasks);
  const activeTaskId = useSelena((s) => s.activeTaskId);
  const selectTask = useSelena((s) => s.selectTask);
  const [dialogOpen, setDialogOpen] = useState(false);
  const isMobile = useIsMobile();

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const runningCount = tasks.filter((t) => isTaskRunning(t.status)).length;

  return (
    <div className="flex h-full min-h-0">
      {/* قايمة المهام */}
      <div className="slim-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pb-8">
          {/* رأس الصفحة */}
          <div className="flex flex-wrap items-center gap-3 pb-4 pt-2">
            <h2 className="text-2xl font-extrabold text-sl-ink">المهام</h2>
            <span className="rounded-full border border-sl-line bg-sl-surface px-2.5 py-1 text-xs font-bold text-sl-dim">
              {arNum(tasks.length)}
              {runningCount > 0 ? (
                <span className="text-cyan-300"> · {arNum(runningCount)} شغالة</span>
              ) : null}
            </span>
            <button
              type="button"
              onClick={() => setDialogOpen(true)}
              className="sl-grad-bg ms-auto flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-bold text-white shadow-[0_4px_20px_var(--sl-glow)] transition-transform hover:scale-[1.02]"
              aria-label="مهمة جديدة"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              مهمة جديدة
            </button>
          </div>

          {tasksLoading && tasks.length === 0 ? (
            <div className="flex flex-col gap-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-24 rounded-2xl bg-white/5" />
              ))}
            </div>
          ) : tasks.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="مفيش مهام لسه"
              subtitle="ابدأ مهمة جديدة — سيلينا هتحط خطة وتنفذها بخطوات وكيل حقيقية."
              action={
                <button
                  type="button"
                  onClick={() => setDialogOpen(true)}
                  className="sl-grad-bg mt-1 flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-bold text-white"
                >
                  <Bot className="h-4 w-4" aria-hidden="true" />
                  مهمة جديدة
                </button>
              }
            />
          ) : (
            <div className="flex flex-col gap-3">
              {tasks.map((t) => (
                <TaskRow key={t.id} id={t.id} />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* لوحة التفاصيل — جانبية للمكتب */}
      {activeTaskId && !isMobile ? (
        <aside className="hidden w-[420px] shrink-0 border-s border-sl-line md:block">
          <TaskDetail key={activeTaskId} taskId={activeTaskId} onClose={() => selectTask(null)} />
        </aside>
      ) : null}

      {/* شيت سفلي للموبايل */}
      <Sheet
        open={!!activeTaskId && isMobile}
        onOpenChange={(o) => {
          if (!o) selectTask(null);
        }}
      >
        <SheetContent
          side="bottom"
          className="slim-scroll max-h-[88dvh] overflow-y-auto border-sl-line bg-sl-bg p-0"
        >
          <SheetHeader className="px-4 pt-4 pb-0">
            <SheetTitle className="flex items-center gap-2 text-base text-sl-ink">
              <ChevronLeft className="h-4 w-4 text-sl-dim" aria-hidden="true" />
              تفاصيل المهمة
            </SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
            {activeTaskId ? (
              <TaskDetail key={activeTaskId} taskId={activeTaskId} onClose={() => selectTask(null)} />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>

      <NewTaskDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </div>
  );
}
