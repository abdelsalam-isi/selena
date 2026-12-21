// ═══════════════════════════════════════════════════════════════════
// المهام الحية (tasks-monitor 📡) — مراقب مهام السوارم في الوقت
// الحقيقي: tasks.list RPC للقايمة، ولو دوست على مهمة بنجيب تفاصيلها
// بـ tasks.status + بنشترك في بث SSE الحي (taskEventsSubscribe)
// بأحداث مونوسبيس بتتحدث لحظيًا + النتيجة النهائية.
// V35 §34: قايمة فاضية = حالة فراغ صادقة («مفيش مهام دلوقتي»)،
// وفشل البوابة = توست خطأ — مفيش مهام مفبركة بتتعرض كأنها حية أبدًا.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Radio } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { selenaApi, taskEventsSubscribe, type TaskState } from "@/lib/selena/client";
import { PageFrame, RefreshBtn, SectionCard, StatCard, PageSkeleton, EmptyState } from "./page-kit";
import { TaskStatusChip, isTaskRunning, timeAgoAr, arNum, Spinner } from "../ui-bits";
import { cn } from "@/lib/utils";

// ─── أنواع ─────────────────────────────────────────────────────────
interface LiveTask {
  id: string;
  prompt: string;
  engine: string | null;
  status: string;
  createdAt: string;
  result: string | null;
}

interface EvLine {
  t: string;
  line: string;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

// ─── خرائط الحالة والمحركات ────────────────────────────────────────
const STATE_MAP: Record<string, TaskState> = {
  queued: "queued",
  pending: "queued",
  waiting: "queued",
  planning: "planning",
  executing: "executing",
  running: "executing",
  merging: "merging",
  verifying: "verifying",
  review: "verifying",
  done: "done",
  complete: "done",
  completed: "done",
  success: "done",
  failed: "failed",
  error: "failed",
  cancelled: "cancelled",
  canceled: "cancelled",
  aborted: "cancelled",
  credit: "credit",
  halted: "credit",
};

function toTaskState(s: string): TaskState {
  return STATE_MAP[s.toLowerCase()] ?? "executing";
}

const ENGINES: Record<string, { labelAr: string; icon: string }> = {
  swarm: { labelAr: "سوارم", icon: "🐝" },
  sequential: { labelAr: "توالي", icon: "🪜" },
  legacy: { labelAr: "وكيل", icon: "🤖" },
  file: { labelAr: "ملفات", icon: "📁" },
};

function EngineBadge({ engine }: { engine: string | null }) {
  const e = engine
    ? ENGINES[engine.toLowerCase()] ?? { labelAr: engine, icon: "⚙️" }
    : { labelAr: "غير محدد", icon: "⚙️" };
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim">
      <span aria-hidden="true">{e.icon}</span>
      {e.labelAr}
    </span>
  );
}

// ─── تطبيع مهمة سوارم خام (أشكال متعددة من المحرك) ────────────────
function normalizeListTask(t: Record<string, unknown>): LiveTask | null {
  const id = str(t.id ?? t.taskId ?? t.task_id ?? t.uuid);
  const prompt = str(t.prompt ?? t.goal ?? t.message ?? t.labelAr ?? t.label ?? t.title ?? t.name);
  if (!id || !prompt) return null;
  const resultRaw = t.result ?? t.finalReport ?? t.final_report ?? t.final;
  return {
    id,
    prompt,
    engine: t.engine != null ? String(t.engine) : null,
    status: (str(t.status ?? t.state) || "running").toLowerCase(),
    createdAt: str(t.createdAt ?? t.created_at ?? t.created ?? t.timestamp) || new Date().toISOString(),
    result: typeof resultRaw === "string" && resultRaw.trim() ? resultRaw : null,
  };
}

function extractTasks(res: unknown): Record<string, unknown>[] {
  // تحصين ضد شكل الباك-إند: بنشيل العناصر الفاضية/البدائية من أي مصفوفة
  const clean = (arr: unknown[]): Record<string, unknown>[] =>
    arr.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object");
  if (Array.isArray(res)) return clean(res);
  if (res && typeof res === "object") {
    const d = res as Record<string, unknown>;
    for (const key of ["tasks", "items", "data", "rows"]) {
      if (Array.isArray(d[key])) return clean(d[key] as unknown[]);
    }
    const anyArr = Object.values(d).find((v) => Array.isArray(v));
    if (anyArr) return clean(anyArr as unknown[]);
  }
  return [];
}

// ─── سطر حدث مونوسبيس (للبريد الحي) ───────────────────────────────
function formatEventLine(ev: Record<string, unknown> | null | undefined): string {
  // تحصين ضد حدث فاضي/بدائي من بث SSE
  if (!ev || typeof ev !== "object") return "event";
  const type = str(ev.type ?? ev.event) || "event";
  const role = str(ev.role ?? ev.agent ?? ev.name);
  const msg = str(ev.message ?? ev.detail ?? ev.label);
  const n = ev.subtasks ?? ev.count ?? ev.total ?? ev.steps;
  const parts: string[] = [type];
  if (role) parts.push(`role=${role}`);
  if (typeof n === "number") parts.push(`n=${n}`);
  if (msg) parts.push(msg);
  if (parts.length > 1) return parts.join("  ·  ");
  try {
    return JSON.stringify(ev);
  } catch {
    return type;
  }
}

// ─── تفاصيل مهمة: tasks.status + بث SSE حي ────────────────────────
function TaskMonitorDetail({ task, onBack }: { task: LiveTask; onBack: () => void }) {
  const [liveStatus, setLiveStatus] = useState<TaskState | null>(null);
  const [result, setResult] = useState<string | null>(task.result);
  const [lines, setLines] = useState<EvLine[]>([]);
  const [detailErr, setDetailErr] = useState<string | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(true);
  const [streamClosed, setStreamClosed] = useState(false);
  const feedRef = useRef<HTMLDivElement>(null);

  // تفاصيل المهمة من محرك السوارم (tasks.status RPC)
  useEffect(() => {
    let alive = true;
    setLoadingDetail(true);
    setDetailErr(null);
    (async () => {
      try {
        const res = (await selenaApi.rpc("tasks.status", { taskId: task.id })) as unknown;
        if (!alive) return;
        const d = (res ?? {}) as Record<string, unknown>;
        const s = str(d.status ?? d.state).toLowerCase();
        if (s) setLiveStatus(toTaskState(s));
        const r = d.finalReport ?? d.final_report ?? d.result;
        if (typeof r === "string" && r.trim()) setResult(r);
      } catch (err) {
        if (!alive) return;
        setDetailErr(err instanceof Error ? err.message : "تعذر جلب تفاصيل المهمة");
        toast({
          title: "تفاصيل المهمة مش متاحة",
          description: "البث الحي شغال على أي حال — الحالة من الكارت",
          variant: "destructive",
        });
      } finally {
        if (alive) setLoadingDetail(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [task.id]);

  // الاشتراك في بث الأحداث الحي (SSE)
  useEffect(() => {
    setLines([]);
    setStreamClosed(false);
    const close = taskEventsSubscribe(task.id, {
      onEvent: (ev) => {
        setLines((l) => [
          ...l.slice(-199),
          { t: new Date().toLocaleTimeString("en-GB"), line: formatEventLine(ev) },
        ]);
        const state = str(ev.state ?? ev.status);
        if (str(ev.type) === "task.state" && state) setLiveStatus(toTaskState(state));
      },
      onClose: () => {
        // البث قفل — نجيب الحالة والنتيجة النهائية من المحرك
        setStreamClosed(true);
        void selenaApi
          .rpc("tasks.status", { taskId: task.id })
          .then((res) => {
            const d = (res ?? {}) as Record<string, unknown>;
            const s = str(d.status ?? d.state).toLowerCase();
            if (s) setLiveStatus(toTaskState(s));
            const r = d.finalReport ?? d.final_report ?? d.result;
            if (typeof r === "string" && r.trim()) setResult(r);
          })
          .catch(() => undefined);
      },
    });
    return close;
  }, [task.id]);

  // تمرير تلقائي لأحدث حدث
  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const state = liveStatus ?? toTaskState(task.status);
  const running = isTaskRunning(state);

  return (
    <div className="flex flex-col gap-4">
      {/* رأس التفاصيل */}
      <div className="rounded-2xl border border-sl-line bg-sl-surface p-4">
        <div className="flex items-start gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="رجوع لقايمة المهام"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
          >
            <ArrowRight className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <TaskStatusChip status={state} />
              <EngineBadge engine={task.engine} />
              <span dir="ltr" className="truncate rounded-md bg-black/30 px-1.5 py-0.5 font-mono text-[10px] text-sl-dim">
                {task.id}
              </span>
            </div>
            <p className="mt-2 break-words text-sm font-bold leading-7 text-sl-ink">{task.prompt}</p>
            <p className="mt-1 text-[11px] text-sl-dim">{timeAgoAr(task.createdAt)}</p>
            {loadingDetail ? (
              <p className="mt-2 flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
                <Spinner className="h-3 w-3 text-violet-300" />
                بيجيب تفاصيل المهمة من المحرك…
              </p>
            ) : null}
            {detailErr && !loadingDetail ? (
              <p className="mt-2 rounded-xl border border-amber-300/25 bg-amber-300/10 px-3 py-1.5 text-[11px] font-semibold text-amber-200">
                تفاصيل المحرك مش متاحة: {detailErr}
              </p>
            ) : null}
          </div>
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
          {running ? <span className="text-cyan-300">· شغالة دلوقتي</span> : streamClosed ? <span>· البث خلص</span> : null}
          {lines.length ? <span className="ms-auto tabular-nums">{arNum(lines.length)} حدث</span> : null}
        </p>
        <div
          ref={feedRef}
          dir="ltr"
          className="slim-scroll max-h-96 min-h-28 overflow-y-auto rounded-2xl border border-sl-line bg-[#0a0e18] p-3"
          role="log"
          aria-label="أحداث المهمة الحية"
        >
          {lines.length === 0 ? (
            <p className="p-2 text-xs leading-6 text-sl-dim">
              {running ? "في انتظار أحداث المهمة…" : "مفيش أحداث وصلت للمهمة دي."}
            </p>
          ) : (
            lines.map((l, i) => (
              <p key={i} className="animate-fade-in px-1 py-0.5 font-mono text-[11px] leading-5 text-sl-ink/80">
                <span className="text-sl-dim/60">{l.t}</span>{"  "}
                {l.line}
              </p>
            ))
          )}
        </div>
      </div>

      {/* النتيجة النهائية */}
      {result ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-bold text-sl-dim">النتيجة النهائية</p>
          <pre
            dir="auto"
            className="slim-scroll max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-2xl border border-sl-line bg-sl-surface p-4 font-sans text-sm leading-7 text-sl-ink"
          >
            {result}
          </pre>
        </div>
      ) : null}
    </div>
  );
}

// ─── الصفحة ────────────────────────────────────────────────────────
export default function TasksMonitorPage() {
  const [tasks, setTasks] = useState<LiveTask[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<LiveTask | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = (await selenaApi.rpc("tasks.list", {})) as unknown;
      const list = extractTasks(res)
        .map(normalizeListTask)
        .filter((t): t is LiveTask => t !== null);
      // V35 §34 — قايمة فاضية = حالة فراغ صادقة (مش خطأ ومش ديمو)
      setTasks(list);
    } catch (err) {
      // فشل البوابة = توست خطأ صادق — مفيش مهام مفبركة بتتعرض كأنها حية
      setTasks([]);
      toast({
        title: "مش قادرة أوصل لمحرك المهام",
        description: err instanceof Error ? err.message : "مفيش مهام معروضة حاليًا — جرّب تاني",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const list = tasks ?? [];
  const runningCount = list.filter((t) => isTaskRunning(toTaskState(t.status))).length;
  const doneCount = list.filter((t) => toTaskState(t.status) === "done").length;
  const failedCount = list.filter((t) => ["failed", "cancelled", "credit"].includes(toTaskState(t.status))).length;

  return (
    <PageFrame
      title="المهام الحية"
      icon="📡"
      subtitle="مراقبة مهام السوارم لحظيًا — أحداث حية + نتائج نهائية"
      actions={
        <RefreshBtn
          onClick={() => {
            setSelected(null);
            void load();
          }}
          loading={loading}
        />
      }
    >
      {selected ? (
        <TaskMonitorDetail task={selected} onBack={() => setSelected(null)} />
      ) : (
        <>
          {/* إحصائيات */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="المهام" value={list.length} hint="من محرك السوارم" />
            <StatCard label="شغالة" value={runningCount} tone="default" />
            <StatCard label="مكتملة" value={doneCount} tone="good" />
            <StatCard label="متوقفة" value={failedCount} tone={failedCount ? "bad" : "default"} hint="فشلت/ملغاة" />
          </div>

          {/* القايمة */}
          <SectionCard title="المهام — دوس على أي مهمة تشوف بثها الحي">
            {loading && !tasks ? (
              <PageSkeleton rows={4} />
            ) : list.length === 0 ? (
              <EmptyState
                icon="📡"
                text="مفيش مهام دلوقتي — شغّل مهمة من صفحة المهام أو من الشات وهتظهر هنا لحظيًا."
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {list.map((t) => {
                  const st = toTaskState(t.status);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelected(t)}
                      aria-label={`تفاصيل المهمة: ${t.prompt.slice(0, 50)}`}
                      className="flex min-h-11 flex-col gap-2 rounded-2xl border border-sl-line bg-sl-surface2 p-4 text-start transition-colors hover:border-violet-400/40 hover:bg-white/[0.06]"
                    >
                      <p className="line-clamp-2 text-sm font-bold leading-7 text-sl-ink">{t.prompt}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <TaskStatusChip status={st} />
                        <EngineBadge engine={t.engine} />
                        <span className="ms-auto text-[11px] text-sl-dim">{timeAgoAr(t.createdAt)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">المهام الحية</strong> بتقرأ من
            <span dir="ltr" className="mx-1 rounded-md bg-black/30 px-1.5 py-0.5 font-mono text-[10px]">tasks.list</span>
            وبتشترك في بث أحداث كل مهمة لحظيًا (SSE) — الوكلاء بيطيروا، المراحل بتخلص، والنتيجة النهائية بتظهر
            هنا من غير ما تفتح صفحة المهام التقليدية.
          </p>
        </>
      )}
    </PageFrame>
  );
}
