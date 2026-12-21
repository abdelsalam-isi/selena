"use client";

import { CheckCircle2, Loader2, Circle, Briefcase } from "lucide-react";
import { Progress } from "@/components/ui/progress";

export interface TaskStepState {
  id: string;
  label: string;
  ord: number;
  state: "done" | "running" | "pending";
  progress: number;
}

export interface TaskState {
  id: string;
  prompt: string;
  status: "running" | "done" | "failed";
  result: string | null;
  elapsedMs: number;
  totalMs: number;
  overallProgress: number;
  steps: TaskStepState[];
}

/**
 * كارت المهمة — المهمة بتاخد وقت حقيقي (20–45 ثانية) بخطوات مرئية،
 * وبتخلص بنتيجة بتتحفظ في المحادثة.
 */
export function TaskCard({ task }: { task: TaskState }) {
  const done = task.status === "done";
  const elapsedSec = Math.round(task.elapsedMs / 1000);
  const totalSec = Math.max(1, Math.round(task.totalMs / 1000));

  return (
    <div className="animate-msg-in flex items-start gap-2.5" dir="rtl">
      <span
        className={`mt-1 flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full ${
          done ? "bg-emerald-50" : "bg-[#eef2fd]"
        }`}
        aria-hidden="true"
      >
        {done ? (
          <CheckCircle2 className="h-5 w-5 text-emerald-500" />
        ) : (
          <Briefcase className="h-4.5 w-4.5 text-[#3b62d6]" />
        )}
      </span>

      <div className="min-w-0 flex-1 rounded-2xl border border-black/[0.06] bg-white/75 p-4 shadow-[0_2px_10px_rgba(25,60,110,0.07)] backdrop-blur-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {done ? (
              <span className="text-[15px] font-bold text-[#0d7a4f]">تمت المهمة</span>
            ) : (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-[#3b62d6]" aria-hidden="true" />
                <span className="text-[15px] font-bold text-[#202124]">المهمة قيد التنفيذ</span>
              </>
            )}
          </div>
          <span className="text-[11.5px] tabular-nums text-[#9aa6b5]" dir="ltr">
            {Math.min(elapsedSec, totalSec)}s / {totalSec}s
          </span>
        </div>

        <Progress
          value={Math.round(task.overallProgress * 100)}
          className="mt-3 h-1.5 [&>div]:bg-gradient-to-r [&>div]:from-[#3b82f6] [&>div]:to-[#8b5cf6]"
          aria-label="تقدم المهمة"
        />

        <ol className="mt-3.5 space-y-2.5">
          {task.steps.map((s) => (
            <li key={s.id} className="flex items-center gap-2.5">
              {s.state === "done" ? (
                <CheckCircle2 className="h-[18px] w-[18px] shrink-0 text-emerald-500" aria-hidden="true" />
              ) : s.state === "running" ? (
                <Loader2 className="h-[18px] w-[18px] shrink-0 animate-spin text-[#3b62d6]" aria-hidden="true" />
              ) : (
                <Circle className="h-[18px] w-[18px] shrink-0 text-[#c9d4e2]" aria-hidden="true" />
              )}
              <span
                className={`text-[13.5px] leading-6 ${
                  s.state === "running"
                    ? "font-semibold text-[#202124]"
                    : s.state === "done"
                      ? "text-[#425977]"
                      : "text-[#9aa6b5]"
                }`}
              >
                {s.label}
              </span>
            </li>
          ))}
        </ol>

        {!done && (
          <p className="mt-3 border-t border-black/[0.05] pt-2.5 text-[11.5px] text-[#9aa6b5]">
            المهمة بتشتغل فعليًا في الخلفية — تقدر تسيب الصفحة وترجع، النتيجة محفوظة.
          </p>
        )}
      </div>
    </div>
  );
}
