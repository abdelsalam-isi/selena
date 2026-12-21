// ═══════════════════════════════════════════════════════════════════
// تفاصيل المهمة — بث حي لأحداث السوارم (SSE) + النتيجة النهائية
// (ماركداون) + إلغاء المهمة + فتح النتيجة في الشات
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Ban, MessageSquareShare, X, Radio } from "lucide-react";
import { useSelena } from "@/lib/selena/store";
import {
  selenaApi,
  taskEventsSubscribe,
  type TaskState,
  type UiTask,
} from "@/lib/selena/client";
import { arNum, TaskStatusChip, timeAgoAr, isTaskRunning } from "../ui-bits";
import { Spinner } from "../ui-bits";
import { cn } from "@/lib/utils";

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** يحوّل حدث السوارم لسطر عربي مختصر (spec §5) */
function renderTaskEvent(ev: Record<string, unknown>): string | null {
  const type = str(ev.type);
  const role = str(ev.role) || str(ev.agent) || str(ev.name);
  const n = ev.subtasks ?? ev.count ?? ev.total ?? ev.steps;
  switch (type) {
    case "plan.ready":
      return `🧭 الخطة جاهزة — ${arNum(Number(n) || 0)} مهمة فرعية`;
    case "phase.start":
      return `▶️ بدأت مرحلة: ${str(ev.phase) || str(ev.label) || role}`;
    case "phase.done":
    case "phase.end":
      return `✔️ خلصت مرحلة: ${str(ev.phase) || str(ev.label) || role}`;
    case "agent.start":
      return `🤖 وكيل انطلق — ${role || "دور جديد"}`;
    case "agent.done":
      return `✅ وكيل خلص — ${role || "دور"}`;
    case "agent.failed":
      return `❌ وكيل فشل — ${role || "دور"}`;
    case "subtask.done":
      return `✅ مهمة فرعية اكتملت${str(ev.label) ? `: ${str(ev.label)}` : ""}`;
    case "review":
      return "🔍 مراجعة النتائج";
    case "thinkDelta":
    case "task.state":
      return null; // الحالة بتتعرض كشريحة منفصلة
    default: {
      if (str(ev.message)) return str(ev.message);
      if (type) return type;
      return null;
    }
  }
}

const STATE_MAP: Record<string, TaskState> = {
  queued: "queued",
  planning: "planning",
  executing: "executing",
  running: "executing",
  merging: "merging",
  verifying: "verifying",
  review: "verifying",
  done: "done",
  failed: "failed",
  cancelled: "cancelled",
  credit: "credit",
};

export function TaskDetail({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const storeTask = useSelena((s) => s.tasks.find((t) => t.id === taskId));
  const cancelTask = useSelena((s) => s.cancelTask);
  const newConversation = useSelena((s) => s.newConversation);
  const sendMessage = useSelena((s) => s.sendMessage);
  const setView = useSelena((s) => s.setView);
  const [fetched, setFetched] = useState<UiTask | null>(null);
  const [liveStatus, setLiveStatus] = useState<TaskState | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const feedRef = useRef<HTMLDivElement>(null);
  const task = storeTask ?? fetched;
  const status = liveStatus ?? task?.status ?? "executing";

  // fallback fetch when the task is not yet in the store list
  useEffect(() => {
    if (storeTask) return;
    let alive = true;
    void selenaApi
      .task(taskId)
      .then((t) => {
        if (alive) setFetched(t);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [storeTask, taskId]);

  // live SSE feed (remounts per task via key)
  useEffect(() => {
    const close = taskEventsSubscribe(taskId, {
      onEvent: (ev) => {
        const line = renderTaskEvent(ev);
        if (line) {
          setLines((l) => [...l.slice(-199), line]);
        }
        const state = str(ev.state) || str(ev.status);
        if (str(ev.type) === "task.state" && state && STATE_MAP[state]) {
          setLiveStatus(STATE_MAP[state]);
        }
      },
      onClose: () => {
        // the stream closed — refetch the final state + refresh the list
        void selenaApi
          .task(taskId)
          .then((t) => setFetched(t))
          .catch(() => undefined);
        void useSelena.getState().loadTasks();
      },
    });
    return close;
  }, [taskId]);

  // auto-scroll the feed
  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  if (!task) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sl-dim">
        <Spinner className="h-6 w-6 text-violet-300" />
      </div>
    );
  }

  const running = isTaskRunning(status);

  const openInChat = () => {
    const summary = task.result
      ? `📋 نتيجة مهمة «${task.prompt.slice(0, 60)}»:\n\n${task.result.slice(0, 4000)}`
      : `📋 المهمة «${task.prompt.slice(0, 60)}» لسه شغالة (${task.status}) — افتحها من صفحة المهام.`;
    newConversation();
    setView("chat");
    onClose();
    void sendMessage(summary);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-4">
      {/* رأس المهمة */}
      <div className="flex flex-col gap-2">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <TaskStatusChip status={status} />
            <p className="mt-2 line-clamp-3 text-sm font-bold leading-7 text-sl-ink">
              {task.prompt}
            </p>
            <p className="mt-1 text-[11px] text-sl-dim">{timeAgoAr(task.createdAt)}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق التفاصيل"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sl-dim hover:bg-white/10 hover:text-sl-ink"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* البث الحي */}
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-2 text-xs font-bold text-sl-dim">
          <Radio
            className={cn("h-4 w-4", running ? "animate-pulse text-cyan-300" : "text-sl-dim")}
            aria-hidden="true"
          />
          البث الحي
          {running ? <span className="text-cyan-300">· شغالة دلوقتي</span> : null}
        </p>
        <div
          ref={feedRef}
          className="slim-scroll max-h-96 min-h-28 overflow-y-auto rounded-2xl border border-sl-line bg-[#0a0e18] p-3"
          role="log"
          aria-label="أحداث المهمة الحية"
        >
          {lines.length === 0 ? (
            <p className="p-2 text-xs leading-6 text-sl-dim">
              {running ? "في انتظار أحداث المهمة…" : "مفيش أحداث مسجلة للمهمة دي."}
            </p>
          ) : (
            lines.map((l, i) => (
              <p key={i} className="animate-fade-in px-1 py-1 text-xs leading-6 text-sl-ink/90">
                {l}
              </p>
            ))
          )}
        </div>
      </div>

      {/* النتيجة */}
      {task.result ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-bold text-sl-dim">النتيجة النهائية</p>
          <div className="slim-scroll selena-md max-h-[38dvh] overflow-y-auto rounded-2xl border border-sl-line bg-sl-surface p-4 text-sm">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{task.result}</ReactMarkdown>
          </div>
        </div>
      ) : null}

      {/* الأزرار */}
      <div className="mt-auto flex flex-wrap gap-2 pb-1">
        {running ? (
          <button
            type="button"
            onClick={() => void cancelTask(task.id)}
            className="flex h-11 items-center gap-2 rounded-xl border border-red-400/30 bg-red-400/10 px-4 text-sm font-bold text-red-300 transition-colors hover:bg-red-400/20"
            aria-label="إلغاء المهمة"
          >
            <Ban className="h-4 w-4" aria-hidden="true" />
            إلغاء المهمة
          </button>
        ) : null}
        <button
          type="button"
          onClick={openInChat}
          className="flex h-11 items-center gap-2 rounded-xl border border-sl-line bg-sl-surface px-4 text-sm font-bold text-sl-ink transition-colors hover:bg-sl-surface2"
          aria-label="فتح في الشات"
        >
          <MessageSquareShare className="h-4 w-4" aria-hidden="true" />
          فتح في الشات
        </button>
      </div>
    </div>
  );
}
