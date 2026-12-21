// ═══════════════════════════════════════════════════════════════════
// (IMPL-20261017 · W2-A) كارت التفويض — الوكلاء الفرعيون الحيون داخل
// الشات. لما موديل هيرمس يستدعي delegate_task أثناء الدور، الجسر بيبثّ
// أحداث subagent.* على SSE (hermes.subagent) والمتجر بيحدّث حالة
// التفويض على الرسالة — الكارت ده بيعرضها حية: حالة كل وكيل فرعي،
// أدواته، مدته، تكلفته، + تحكم حقيقي (أوقف/وجّه) راكب على WS الدور
// نفسه عبر /selena/api/rpc (subagent.interrupt/steer).
//
// عقد الحالات (W1-K §11.3): queued → running → completed | failed |
// error | timeout | interrupted | stalled. الإيقاف تعاوني — النتيجة
// الجزئية بتتسلم. التوجيه بيوصل مع أقرب نتيجة أداة (مش بيقطع الجاري).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useState } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  Clock,
  Loader2,
  Navigation,
  OctagonX,
  Square,
  X,
} from "lucide-react";
import type { DelegationChild, DelegationChildStatus } from "@/lib/selena/hermes-tool-labels";
import { DELEGATION_TERMINAL, delegationHasLive } from "@/lib/selena/hermes-tool-labels";
import type { UiMessage } from "@/lib/selena/client";
import { useSelena } from "@/lib/selena/store";
import { arNum } from "../ui-bits";
import { cn } from "@/lib/utils";

// ── حالات الوكيل الفرعي → نقطة/أيقونة + تسمية عربية (عقد W2-A بالظبط:
// queued=slate · running=cyan نابض · completed=✓ أخضر · failed/error=X
// أحمر · timeout/interrupted/stalled=ساعة/إيقاف كهرماني) ──
const CHILD_STATUS: Record<DelegationChildStatus, { labelAr: string }> = {
  queued: { labelAr: "في الطابور" },
  running: { labelAr: "شغّال" },
  completed: { labelAr: "تمّ" },
  failed: { labelAr: "فشل" },
  error: { labelAr: "خطأ" },
  timeout: { labelAr: "انتهت مهلته" },
  interrupted: { labelAr: "اتوقف" },
  stalled: { labelAr: "واقف صامت" },
};

function ChildStatusDot({ status }: { status: DelegationChildStatus }) {
  if (status === "running") {
    return <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300" aria-label="شغّال" />;
  }
  if (status === "queued") {
    return <span className="h-1.5 w-1.5 rounded-full bg-slate-300" aria-label="في الطابور" />;
  }
  if (status === "completed") {
    return <Check className="h-3 w-3 text-emerald-300" aria-label="تمّ" />;
  }
  if (status === "failed" || status === "error") {
    return <X className="h-3 w-3 text-red-300" aria-label={CHILD_STATUS[status].labelAr} />;
  }
  if (status === "timeout" || status === "stalled") {
    return <Clock className="h-3 w-3 text-amber-300" aria-label={CHILD_STATUS[status].labelAr} />;
  }
  // interrupted — مربع الإيقاف (Stop) بالكهرماني
  return <Square className="h-3 w-3 text-amber-300" aria-label="اتوقف" />;
}

/** المدة بالعربي: ثواني · دقيقة:ثانية لما تطول. */
function durationAr(ms?: number): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${arNum(s)} ث`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${arNum(m)}د ${arNum(r)}ث` : `${arNum(m)}د`;
}

/** صف وكيل فرعي واحد: نقطة الحالة + الهدف (٦٠ حرف) + الموديل +
 *  المدة + عدد الأدوات + أزرار التحكم (أوقف/وجّه). */
function DelegationChildRow({
  child,
  convKey,
  stopPending,
  onStop,
}: {
  child: DelegationChild;
  convKey: string;
  stopPending: boolean;
  onStop: (subagentId: string) => void;
}) {
  const subagentSteer = useSelena((s) => s.subagentSteer);
  const [steerOpen, setSteerOpen] = useState(false);
  const [steerText, setSteerText] = useState("");
  const [steerPending, setSteerPending] = useState(false);

  const terminal = DELEGATION_TERMINAL.has(child.status);
  const steerDisabled =
    terminal || steerPending || child.accepting_steer === false;
  const stopDisabled = terminal || stopPending;

  const goal =
    child.goal.length > 60 ? `${child.goal.slice(0, 57)}…` : child.goal || "مهمة فرعية";

  const sendSteer = async () => {
    const text = steerText.trim();
    if (!text || steerPending) return;
    setSteerPending(true);
    const ok = await subagentSteer(convKey, child.subagent_id, text);
    setSteerPending(false);
    if (ok) {
      setSteerText("");
      setSteerOpen(false);
    }
  };

  return (
    <div className="flex flex-col gap-1 rounded-lg border border-sl-line bg-sl-surface2 px-2 py-1.5">
      <div className="flex items-center gap-2">
        <ChildStatusDot status={child.status} />
        <span
          className="min-w-0 max-w-[16rem] truncate text-xs font-semibold text-sl-ink"
          title={`${child.goal}${child.error ? ` — ${child.error}` : ""}`}
        >
          {goal}
        </span>
        {child.model ? (
          <span dir="ltr" className="hidden max-w-[8rem] truncate text-[10px] text-sl-dim sm:inline">
            {child.model}
          </span>
        ) : null}
        <span className="flex flex-wrap items-center gap-1.5 text-[10px] text-sl-dim">
          {child.tool_count != null ? (
            <span title="عدد الأدوات">
              🛠️ {arNum(child.tool_count)}
            </span>
          ) : null}
          {child.duration_ms ? <span title="المدة">⏱️ {durationAr(child.duration_ms)}</span> : null}
          {child.cost_usd != null ? (
            <span dir="ltr" title="التكلفة التقديرية">
              ${child.cost_usd.toFixed(3)}
            </span>
          ) : null}
        </span>
        {/* أزرار التحكم — تختفي نهائيًا لما الوكيل يخلص */}
        {!terminal ? (
          <span className="flex flex-grow items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setSteerOpen((v) => !v)}
              disabled={steerDisabled}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-md border border-sl-line px-1.5 text-[10px] font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-200",
                steerDisabled && "opacity-40"
              )}
              aria-label={child.accepting_steer === false ? "الوكيل مش بيستقبل توجيه" : "توجيه الوكيل الفرعي"}
              title={child.accepting_steer === false ? "مش بيستقبل توجيه دلوقتي" : "وجّه"}
            >
              <Navigation className="h-3 w-3" aria-hidden="true" />
              وجّه
            </button>
            <button
              type="button"
              onClick={() => onStop(child.subagent_id)}
              disabled={stopDisabled}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-md border border-sl-line px-1.5 text-[10px] font-bold text-sl-dim transition-colors hover:border-red-400/40 hover:text-red-300",
                stopDisabled && "opacity-40"
              )}
              aria-label="إيقاف الوكيل الفرعي"
              title="أوقف (النتيجة الجزئية بتتسلم)"
            >
              {stopPending ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <OctagonX className="h-3 w-3" aria-hidden="true" />
              )}
              {stopPending ? "…" : "أوقف"}
            </button>
          </span>
        ) : child.status !== "completed" ? (
          // دليل الفشل السبب — سطر واحد مقطوع
          child.error ? (
            <span className="max-w-[12rem] truncate text-[10px] text-red-300/80" title={child.error}>
              ⚠ {child.error}
            </span>
          ) : null
        ) : null}
      </div>
      {/* التوجيه في الطابور؟ شارة صادقة (queued ≠ وصل — W1-K §11.4) */}
      {child.steerQueued && !terminal ? (
        <span className="text-[10px] font-semibold text-violet-200">
          🧭 التوجيه في الطابور — بيتسلم مع أقرب نتيجة أداة
        </span>
      ) : null}
      {/* حقل التوجيه المضمّن */}
      {steerOpen && !terminal ? (
        <div className="flex items-center gap-1.5">
          <input
            value={steerText}
            onChange={(e) => setSteerText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void sendSteer();
              }
              if (e.key === "Escape") setSteerOpen(false);
            }}
            disabled={steerPending || child.accepting_steer === false}
            placeholder="اكتب التصحيح للوكيل الفرعي…"
            className="h-7 w-full min-w-0 rounded-md border border-sl-line bg-sl-surface px-2 text-xs text-sl-ink placeholder:text-sl-dim/70 focus-visible:outline-2 focus-visible:outline-violet-400"
            dir="auto"
            aria-label="نص توجيه الوكيل الفرعي"
          />
          <button
            type="button"
            onClick={() => void sendSteer()}
            disabled={steerPending || !steerText.trim()}
            className={cn(
              "inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-violet-400/30 bg-violet-400/10 px-2 text-[10px] font-bold text-violet-200 transition-colors hover:bg-violet-400/20",
              (steerPending || !steerText.trim()) && "opacity-40"
            )}
            aria-label="إرسال التوجيه"
          >
            {steerPending ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Navigation className="h-3 w-3" aria-hidden="true" />}
            {steerPending ? "…" : "ابعت"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** الكارت الكامل — بيتعمل جوه message-item بعد رقايق الأدوات. آمن
 *  ضد الفراغ: مفيش مهام → مفيش عرض خالص. */
export function DelegationCard({ msg, convKey }: { msg: UiMessage; convKey: string }) {
  const subagentStop = useSelena((s) => s.subagentStop);
  const [open, setOpen] = useState(true);
  const [stopPendingId, setStopPendingId] = useState<string | null>(null);
  const [stopAllPending, setStopAllPending] = useState(false);

  const delegation = msg.delegation;
  const tasks = delegation?.tasks;
  // empty-safe: مفيش وكلاء → ولا عنصر
  if (!delegation || !tasks || !tasks.length) return null;

  const live = delegationHasLive(tasks);
  const done = tasks.filter((t) => t.status === "completed").length;
  const failed = tasks.filter((t) =>
    t.status === "failed" || t.status === "error" || t.status === "timeout"
  ).length;
  const totalCost = tasks.reduce(
    (acc, t) => (typeof t.cost_usd === "number" ? acc + t.cost_usd : acc),
    0
  );
  const hasCost = tasks.some((t) => typeof t.cost_usd === "number");

  const stopOne = async (subagentId: string) => {
    if (stopPendingId) return;
    setStopPendingId(subagentId);
    await subagentStop(convKey, subagentId);
    setStopPendingId(null);
  };

  const stopAll = async () => {
    if (stopAllPending) return;
    setStopAllPending(true);
    const liveOnes = tasks.filter((t) => !DELEGATION_TERMINAL.has(t.status));
    // متتابعة مش متوازية — سلسلة إيقاف مهذية على نفس الجسر
    for (const t of liveOnes) {
      await subagentStop(convKey, t.subagent_id);
    }
    setStopAllPending(false);
  };

  return (
    <div className="mb-2 w-full rounded-xl border border-sl-line bg-sl-surface p-2">
      {/* الرأس: عنوان قابل للطي + مؤشر حياة + أوقف الكل */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full px-1 py-0.5 text-xs font-bold text-sl-dim transition-colors hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
          aria-expanded={open}
          aria-label={open ? "إخفاء الوكلاء الفرعيين" : "عرض الوكلاء الفرعيين"}
        >
          <ChevronDown
            className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")}
            aria-hidden="true"
          />
          <Bot className="h-3.5 w-3.5" aria-hidden="true" />
          وكلاء فرعيون ({arNum(tasks.length)})
          {live ? (
            <span className="ms-1 inline-flex items-center gap-1 text-[10px] text-cyan-200">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-300" aria-hidden="true" />
              شغالين
            </span>
          ) : (
            <span className="ms-1 text-[10px] text-sl-dim">
              {failed
                ? `${arNum(done)} تمّ · ${arNum(failed)} فشل`
                : delegation.completed?.completed_count != null
                  ? `${arNum(delegation.completed.completed_count)}/${arNum(delegation.completed.task_count ?? tasks.length)} تمّ`
                  : "خلصوا"}
            </span>
          )}
        </button>
        {/* إجمالي التكلفة التقديرية في الرأس لما تتقصد (عقد W2-A) */}
        {hasCost ? (
          <span
            dir="ltr"
            className="text-[10px] font-semibold text-sl-dim"
            title="إجمالي التكلفة التقديرية للوكلاء الفرعيين"
          >
            💰 ${totalCost.toFixed(3)}
          </span>
        ) : null}
        {live ? (
          <button
            type="button"
            onClick={() => void stopAll()}
            disabled={stopAllPending}
            className={cn(
              "ms-auto inline-flex h-6 items-center gap-1 rounded-md border border-sl-line px-1.5 text-[10px] font-bold text-sl-dim transition-colors hover:border-red-400/40 hover:text-red-300",
              stopAllPending && "opacity-50"
            )}
            aria-label="إيقاف كل الوكلاء الفرعيين"
            title="أوقف الكل (تعاوني — النتائج الجزئية بتتسلم)"
          >
            {stopAllPending ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <OctagonX className="h-3 w-3" aria-hidden="true" />
            )}
            {stopAllPending ? "…" : "أوقف الكل"}
          </button>
        ) : null}
      </div>

      {/* الصفوف */}
      {open ? (
        <div className="mt-1.5 flex flex-col gap-1.5">
          {tasks.map((t) => (
            <DelegationChildRow
              key={t.subagent_id}
              child={t}
              convKey={convKey}
              stopPending={stopPendingId === t.subagent_id}
              onStop={(sid) => void stopOne(sid)}
            />
          ))}
          {/* الفوتر: ملخص اكتمال الوحدات الخلفية (التكلفة الإجمالية في الرأس فوق) */}
          {delegation.completed ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-sl-line px-1 pt-1.5 text-[10px] text-sl-dim">
              <span title={delegation.completed.display_text ?? undefined}>
                {delegation.completed.completed_count != null
                  ? `اكتملت ${arNum(delegation.completed.completed_count)} من ${arNum(delegation.completed.task_count ?? tasks.length)}`
                  : "المهام الخلفية اكتملت"}
                {delegation.completed.failed_count
                  ? ` · فشلت ${arNum(delegation.completed.failed_count)}`
                  : ""}
                {delegation.completed.duration_seconds != null
                  ? ` · استغرقت ${durationAr(delegation.completed.duration_seconds * 1000)}`
                  : ""}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
