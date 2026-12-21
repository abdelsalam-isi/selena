// ═══════════════════════════════════════════════════════════════════
// صفحة المهام المجدولة (⏰) — أمر المالك V28 (نقطة ٤): مهمة = أمر
// بيتنفذ فعليًا بالوكيل حسب جدولة (كل X دقيقة / يوميًا / أسبوعيًا /
// شهريًا). داتا حقيقية ١٠٠٪ من /selena/api/scheduled-tasks — إنشاء ·
// تعديل · تفعيل/إيقاف · تشغيل فوري (لحد ٤ دقايق) · حذف · جلسة المهمة.
// مفيش أي بيانات demo — فاضي = فاضي بأمانة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
  Loader2, Play, Pencil, Trash2, ExternalLink, Timer, CalendarClock,
  ChevronDown, ChevronUp, Plus, MessageSquareText, Wrench, Clock,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, PageSkeleton,
  ErrorBanner, EmptyState,
} from "./page-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

// ─── عقد الـAPI (مطابق لـ GET /selena/api/scheduled-tasks) ────────
interface ScheduledTask {
  id: string;
  name: string;
  prompt: string;
  mode: string; // chat | work
  scheduleKind: string; // interval | daily | weekly | monthly
  intervalMinutes: number | null;
  atTime: string | null;
  atDays: string | null;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: string | null; // ok | failed | running
  lastResult: string | null;
  runCount: number;
  failCount: number;
  nextRunAt: string | null;
  createdAt: string;
  sessionUrl: string;
}

// ─── أدوات عربية ─────────────────────────────────────────────────
const rtf = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });

function relTimeAr(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const diffSec = Math.round((t - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 2592000) return rtf.format(Math.round(diffSec / 86400), "day");
  return rtf.format(Math.round(diffSec / 2592000), "month");
}

/** أسماء أيام الأسبوع — قيم JS الحقيقية (الأحد=0 … السبت=6) */
const WEEK_DAYS_AR: Record<number, string> = {
  0: "الأحد",
  1: "الاثنين",
  2: "الثلاثاء",
  3: "الأربعاء",
  4: "الخميس",
  5: "الجمعة",
  6: "السبت",
};
/** ترتيب العرض العربي: السبت..الجمعة (القيم بتفضل أرقام JS الصحيحة) */
const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];

function daysAr(atDays: string | null | undefined): string {
  if (!atDays) return "—";
  const names = atDays
    .split(",")
    .map((d) => WEEK_DAYS_AR[Number(d.trim())])
    .filter(Boolean);
  return names.length ? names.join(" و") : "—";
}

/** وصف الجدولة بالعربي من شكل المهمة الفعلي */
function scheduleAr(t: ScheduledTask): string {
  switch (t.scheduleKind) {
    case "once":
      return t.atTime ? `مرة واحدة الساعة ${t.atTime}` : `مرة واحدة بعد ${t.intervalMinutes ?? 5} دقيقة`;
    case "interval":
      return `كل ${t.intervalMinutes ?? 60} دقيقة`;
    case "daily":
      return `يوميًا ${t.atTime ?? "--:--"}`;
    case "weekly":
      return `أسبوعيًا: ${daysAr(t.atDays)} ${t.atTime ?? "--:--"}`;
    case "monthly":
      return `شهريًا: أيام ${t.atDays ?? "—"} الساعة ${t.atTime ?? "--:--"}`;
    default:
      return t.scheduleKind;
  }
}

/** شارة آخر تشغيل (عربية) */
function LastStatusBadge({ status }: { status: string | null }) {
  if (!status) {
    return (
      <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim">
        لم يعمل بعد
      </span>
    );
  }
  const map: Record<string, { ar: string; cls: string }> = {
    ok: { ar: "آخر تشغيل: نجح ✓", cls: "bg-emerald-400/15 text-emerald-300" },
    failed: { ar: "آخر تشغيل: فشل", cls: "bg-red-400/15 text-red-300" },
    running: { ar: "جارٍ التنفيذ…", cls: "bg-violet-400/15 text-violet-300" },
  };
  const m = map[status] ?? { ar: status, cls: "bg-white/10 text-sl-dim" };
  return <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", m.cls)}>{m.ar}</span>;
}

// ─── شكل النموذج (إنشاء/تعديل) ───────────────────────────────────
type Kind = "once" | "interval" | "daily" | "weekly" | "monthly";
interface TaskFormState {
  name: string;
  prompt: string;
  mode: "chat" | "work";
  scheduleKind: Kind;
  intervalMinutes: string;
  atTime: string;
  atDays: string;
}

const emptyForm: TaskFormState = {
  name: "",
  prompt: "",
  mode: "chat",
  scheduleKind: "once",
  intervalMinutes: "10",
  atTime: "09:00",
  atDays: "",
};

function formOfTask(t: ScheduledTask): TaskFormState {
  return {
    name: t.name,
    prompt: t.prompt,
    mode: t.mode === "work" ? "work" : "chat",
    scheduleKind: (["once", "interval", "daily", "weekly", "monthly"] as const).includes(t.scheduleKind as Kind)
      ? (t.scheduleKind as Kind)
      : "interval",
    intervalMinutes: String(t.intervalMinutes ?? 60),
    atTime: t.atTime ?? "09:00",
    atDays: t.atDays ?? "",
  };
}

const KIND_LABELS: Record<Kind, string> = {
  once: "مرة واحدة (تذكير)",
  interval: "كل X دقيقة",
  daily: "يوميًا في وقت",
  weekly: "أسبوعيًا",
  monthly: "شهريًا",
};

/** تبديل يوم أسبوعي في نص الأيام */
function toggleWeekDay(atDays: string, day: number): string {
  const set = new Set(
    atDays.split(",").map((d) => d.trim()).filter((d) => d !== "").map(Number)
  );
  if (set.has(day)) set.delete(day);
  else set.add(day);
  return [...set].sort((a, b) => a - b).join(",");
}

/** نموذج المهمة — يُستخدم في الإنشاء والتعديل بنفس الحقول */
function TaskForm({
  initial, busy, submitLabel, onSubmit,
}: {
  initial: TaskFormState;
  busy: boolean;
  submitLabel: string;
  onSubmit: (state: TaskFormState) => void;
}) {
  const [f, setF] = useState<TaskFormState>(initial);
  // معرّف فريد لكل نسخة نموذج — النموذج بيتعرض مرتين في نفس الوقت
  // (الإنشاء + ديالوج التعديل) فـid ثابت هيكسر ربط الـlabel
  const uid = useId();

  const set = <K extends keyof TaskFormState>(k: K, v: TaskFormState[K]) =>
    setF((prev) => ({ ...prev, [k]: v }));

  const canSubmit =
    f.name.trim().length > 0 &&
    f.prompt.trim().length > 0 &&
    (f.scheduleKind === "once"
      ? Number(f.intervalMinutes) >= 1 || /^\d{1,2}:\d{2}$/.test(f.atTime)
      : f.scheduleKind !== "interval" || Number(f.intervalMinutes) >= 1) &&
    (f.scheduleKind === "interval" || f.scheduleKind === "once" || /^\d{1,2}:\d{2}$/.test(f.atTime)) &&
    (f.scheduleKind !== "monthly" || /^[\d,\s]+$/.test(f.atDays.trim()));

  return (
    <div className="flex flex-col gap-4">
      {/* الاسم */}
      <div className="flex flex-col gap-2">
        <label htmlFor={`${uid}-name`} className="text-xs font-bold text-sl-dim">
          اسم المهمة *
        </label>
        <Input
          id={`${uid}-name`}
          value={f.name}
          onChange={(e) => set("name", e.target.value)}
          placeholder="مثال: تقرير الصباح"
          className="h-11 bg-sl-surface2"
          aria-required="true"
        />
      </div>

      {/* الأمر */}
      <div className="flex flex-col gap-2">
        <label htmlFor={`${uid}-prompt`} className="text-xs font-bold text-sl-dim">
          الأمر اللي بيتنفذ (سيلينا بتنفذه فعليًا) *
        </label>
        <Textarea
          id={`${uid}-prompt`}
          value={f.prompt}
          onChange={(e) => set("prompt", e.target.value)}
          placeholder="مثال: اعملي ملخص أخبار التقنية النهاردة في ٣ نقاط"
          className="min-h-[88px] bg-sl-surface2 leading-6"
          aria-required="true"
        />
      </div>

      {/* الوضع */}
      <div className="flex flex-col gap-2">
        <span className="text-xs font-bold text-sl-dim">الوضع</span>
        <div className="flex overflow-hidden rounded-xl border border-sl-line" role="group" aria-label="وضع المهمة">
          {(["chat", "work"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={f.mode === m}
              onClick={() => set("mode", m)}
              className={cn(
                "flex h-11 flex-1 items-center justify-center gap-1.5 text-xs font-bold transition-colors",
                f.mode === m ? "sl-grad-bg text-white" : "bg-sl-surface2 text-sl-dim hover:text-sl-ink"
              )}
            >
              {m === "chat" ? (
                <MessageSquareText className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Wrench className="h-4 w-4" aria-hidden="true" />
              )}
              {m === "chat" ? "شات (سريع)" : "شغل (وكيل بأدوات)"}
            </button>
          ))}
        </div>
      </div>

      {/* نوع الجدولة */}
      <div className="flex flex-col gap-2">
        <span className="text-xs font-bold text-sl-dim">الجدولة</span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(Object.keys(KIND_LABELS) as Kind[]).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={f.scheduleKind === k}
              onClick={() => set("scheduleKind", k)}
              className={cn(
                "h-11 rounded-xl border text-xs font-bold transition-colors",
                f.scheduleKind === k
                  ? "border-violet-400/60 bg-violet-400/15 text-violet-200"
                  : "border-sl-line bg-sl-surface2 text-sl-dim hover:text-sl-ink"
              )}
            >
              {KIND_LABELS[k]}
            </button>
          ))}
        </div>
      </div>

      {/* حقول الجدولة حسب النوع */}
      {f.scheduleKind === "interval" || f.scheduleKind === "once" ? (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${uid}-interval`} className="text-xs font-bold text-sl-dim">
            {f.scheduleKind === "once" ? "بعد كام دقيقة؟ (١ – ٤٣٢٠٠)" : "كل كام دقيقة؟ (١ – ٤٣٢٠٠)"}
          </label>
          <Input
            id={`${uid}-interval`}
            dir="ltr"
            inputMode="numeric"
            value={f.intervalMinutes}
            onChange={(e) => set("intervalMinutes", e.target.value.replace(/[^\d]/g, ""))}
            placeholder={f.scheduleKind === "once" ? "10" : "60"}
            className="h-11 bg-sl-surface2 text-start tabular-nums"
            aria-required="true"
          />
          {f.scheduleKind === "once" && (
            <div className="flex flex-col gap-2">
              <label htmlFor={`${uid}-oncetime`} className="text-xs font-bold text-sl-dim">
                أو الساعة المحددة (اختياري — HH:MM)
              </label>
              <input
                id={`${uid}-oncetime`}
                dir="ltr"
                value={f.atTime}
                onChange={(e) => set("atTime", e.target.value.replace(/[^\d:]/g, ""))}
                placeholder="09:00"
                className="h-11 rounded-xl border border-white/10 bg-sl-surface2 px-3 text-sm tabular-nums outline-none focus:border-sl-accent"
              />
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <label htmlFor={`${uid}-time`} className="text-xs font-bold text-sl-dim">
              الساعة (HH:MM)
            </label>
            <input
              id={`${uid}-time`}
              type="time"
              dir="ltr"
              value={f.atTime}
              onChange={(e) => set("atTime", e.target.value)}
              className="h-11 w-full rounded-xl border border-sl-line bg-sl-surface2 px-3 text-start text-sm text-sl-ink"
              aria-required="true"
            />
          </div>
          {f.scheduleKind === "weekly" ? (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-bold text-sl-dim">أيام الأسبوع</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="أيام الأسبوع">
                {WEEK_ORDER.map((d) => {
                  const on = f.atDays.split(",").map((x) => Number(x.trim())).includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      onClick={() => set("atDays", toggleWeekDay(f.atDays, d))}
                      className={cn(
                        "h-11 min-w-[72px] rounded-xl border text-xs font-bold transition-colors",
                        on
                          ? "border-emerald-400/50 bg-emerald-400/15 text-emerald-300"
                          : "border-sl-line bg-sl-surface2 text-sl-dim hover:text-sl-ink"
                      )}
                    >
                      {WEEK_DAYS_AR[d]}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
          {f.scheduleKind === "monthly" ? (
            <div className="flex flex-col gap-2">
              <label htmlFor={`${uid}-mdays`} className="text-xs font-bold text-sl-dim">
                أيام الشهر (مفصولة بفاصلة — مثال 1,15)
              </label>
              <Input
                id={`${uid}-mdays`}
                dir="ltr"
                inputMode="numeric"
                value={f.atDays}
                onChange={(e) => set("atDays", e.target.value.replace(/[^\d,\s]/g, ""))}
                placeholder="1,15"
                className="h-11 bg-sl-surface2 text-start tabular-nums"
                aria-required="true"
              />
            </div>
          ) : null}
        </div>
      )}

      <Button
        disabled={busy || !canSubmit}
        onClick={() => onSubmit(f)}
        className="h-12 w-full gap-1.5 text-sm font-extrabold sl-grad-bg text-white hover:opacity-90"
      >
        {busy ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            بيتم الحفظ…
          </>
        ) : (
          <>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {submitLabel}
          </>
        )}
      </Button>
    </div>
  );
}

// ─── كارت المهمة ──────────────────────────────────────────────────
function TaskCard({
  task, expanded, onToggleExpand, onRun, running, onEdit, onDelete, deleting, onFlipEnabled, flipping,
}: {
  task: ScheduledTask;
  expanded: boolean;
  onToggleExpand: () => void;
  onRun: () => void;
  running: boolean;
  onEdit: () => void;
  onDelete: () => void;
  deleting: boolean;
  onFlipEnabled: () => void;
  flipping: boolean;
}) {
  return (
    <section
      aria-label={`مهمة ${task.name}`}
      className={cn(
        "rounded-2xl border bg-sl-surface p-4 transition-colors",
        task.enabled ? "border-sl-line hover:border-violet-400/30" : "border-sl-line/60 opacity-80"
      )}
    >
      {/* الرأس: الاسم + شارة آخر تشغيل */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-sl-ink">
            <Timer className={cn("h-4 w-4 shrink-0", task.mode === "work" ? "text-amber-300" : "text-violet-300")} aria-hidden="true" />
            {task.name}
          </h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <LastStatusBadge status={task.lastStatus} />
            <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", task.mode === "work" ? "bg-amber-400/15 text-amber-300" : "bg-violet-400/15 text-violet-300")}>
              {task.mode === "work" ? "شغل" : "شات"}
            </span>
            <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim">
              {task.runCount} تشغيل
            </span>
            {task.failCount > 0 ? (
              <span className="rounded-full bg-red-400/15 px-2.5 py-0.5 text-[11px] font-bold text-red-300">
                {task.failCount} فشل
              </span>
            ) : null}
          </div>
        </div>
        {/* مفتاح التفعيل */}
        <div className="flex shrink-0 items-center gap-2">
          <span className={cn("text-[11px] font-bold", task.enabled ? "text-emerald-300" : "text-sl-dim")}>
            {task.enabled ? "مفعّلة" : "متوقفة"}
          </span>
          <Switch
            checked={task.enabled}
            disabled={flipping}
            onCheckedChange={onFlipEnabled}
            aria-label={task.enabled ? `إيقاف مهمة ${task.name}` : `تفعيل مهمة ${task.name}`}
          />
        </div>
      </div>

      {/* الأمر (مقتطع — يتمدد) */}
      <p className={cn("mt-3 text-xs leading-6 text-sl-dim", !expanded && "line-clamp-2")}>
        {task.prompt}
      </p>

      {/* الجدولة والتوقيتات */}
      <div className="mt-3 flex flex-col gap-1.5 text-[11px]">
        <p className="flex items-center gap-1.5 font-bold text-emerald-300">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {scheduleAr(task)}
        </p>
        <p className="flex items-center gap-1.5 text-sl-dim">
          <CalendarClock className="h-3.5 w-3.5 shrink-0 text-violet-300" aria-hidden="true" />
          التشغيل القادم: <span className="font-bold text-sl-ink">{relTimeAr(task.nextRunAt)}</span>
        </p>
        <p className="text-sl-dim">
          آخر تشغيل: <span className="font-bold text-sl-ink">{relTimeAr(task.lastRunAt)}</span>
        </p>
      </div>

      {/* الأزرار */}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-sl-line/60 pt-3">
        <Button
          disabled={running || deleting || flipping}
          onClick={onRun}
          className="h-11 gap-1.5 rounded-xl px-4 text-xs font-extrabold sl-grad-bg text-white hover:opacity-90"
          aria-label={`شغّل ${task.name} الآن`}
        >
          {running ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              شغالة… لحد ٤ دقايق
            </>
          ) : (
            <>
              <Play className="h-4 w-4" aria-hidden="true" />
              شغّلها الآن
            </>
          )}
        </Button>
        <Button
          variant="outline"
          disabled={running || deleting}
          onClick={onEdit}
          className="h-11 gap-1.5 rounded-xl border-sl-line bg-transparent px-4 text-xs font-bold text-sl-dim hover:bg-white/10 hover:text-sl-ink"
          aria-label={`تعديل مهمة ${task.name}`}
        >
          <Pencil className="h-4 w-4" aria-hidden="true" />
          تعديل
        </Button>
        <a
          href={task.sessionUrl}
          className="flex h-11 items-center gap-1.5 rounded-xl border border-sl-line px-4 text-xs font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
          aria-label={`افتح جلسة مهمة ${task.name}`}
        >
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          افتح جلسة المهمة
        </a>
        {/* حذف بتأكيد */}
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <button
              type="button"
              disabled={running || deleting}
              className="flex h-11 items-center gap-1.5 rounded-xl border border-red-300/40 px-4 text-xs font-bold text-red-200 transition-colors hover:bg-red-400/10 disabled:opacity-50"
              aria-label={`حذف مهمة ${task.name}`}
            >
              {deleting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              )}
              حذف
            </button>
          </AlertDialogTrigger>
          <AlertDialogContent className="rounded-2xl border-sl-line bg-sl-surface text-sl-ink sm:max-w-sm">
            <AlertDialogHeader className="text-start">
              <AlertDialogTitle className="text-base font-extrabold text-sl-ink">
                تمسح «{task.name}»؟
              </AlertDialogTitle>
              <AlertDialogDescription className="text-xs leading-5 text-sl-dim">
                المهمة هتتوقف وتمسح من جدولك. سجل التشغيل السابق بيفضل محفوظ في جلسة المهمة.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="gap-2">
              <AlertDialogCancel className="h-11 rounded-xl border-sl-line bg-transparent text-xs font-bold text-sl-dim hover:bg-white/10 hover:text-sl-ink">
                إلغاء
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={onDelete}
                className="h-11 rounded-xl bg-red-500/80 text-xs font-bold text-white hover:bg-red-500"
              >
                أيوه، امسحها
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          className="ms-auto flex h-11 items-center gap-1 rounded-xl px-3 text-xs font-bold text-sl-dim transition-colors hover:text-sl-ink"
          aria-label={expanded ? `طيّ تفاصيل ${task.name}` : `توسيع تفاصيل ${task.name}`}
        >
          {expanded ? (
            <>
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
              طيّ
            </>
          ) : (
            <>
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
              التفاصيل
            </>
          )}
        </button>
      </div>

      {/* ناتج آخر تشغيل (قابل للتوسيع) */}
      {expanded ? (
        <div className="mt-3 rounded-2xl border border-sl-line bg-sl-surface2 p-3">
          <p className="mb-2 text-[11px] font-bold text-sl-dim">الأمر كامل:</p>
          <p className="whitespace-pre-wrap text-xs leading-6 text-sl-ink">{task.prompt}</p>
          <p className="mb-2 mt-3 text-[11px] font-bold text-sl-dim">ناتج آخر تشغيل:</p>
          <pre
            dir="auto"
            className="slim-scroll max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl bg-black/40 p-3 font-mono text-[11px] leading-5 text-emerald-100"
          >
            {task.lastResult ?? "لسه مفيش ناتج — المهمة لسه مجتش."}
          </pre>
          <p className="mt-2 text-[10px] text-sl-dim">
            اتعملت: {new Date(task.createdAt).toLocaleDateString("ar-EG", { dateStyle: "medium" })}
          </p>
        </div>
      ) : null}
    </section>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function ScheduledPage() {
  const [tasks, setTasks] = useState<ScheduledTask[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // حالات العمليات
  const [creating, setCreating] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [flippingId, setFlippingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<ScheduledTask | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/selena/api/scheduled-tasks", {
        cache: "no-store",
        credentials: "include",
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(d.error?.message ?? `فشل النداء (${res.status})`);
      }
      const d = (await res.json()) as { tasks?: ScheduledTask[] };
      setTasks(Array.isArray(d.tasks) ? d.tasks : []);
    } catch (err) {
      setTasks(null);
      setError((err as Error).message ?? "تعذر تحميل المهام");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // ── إنشاء مهمة ──────────────────────────────────────────────────
  const createTask = async (f: TaskFormState) => {
    if (creating) return;
    setCreating(true);
    try {
      const res = await fetch("/selena/api/scheduled-tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: f.name.trim(),
          prompt: f.prompt.trim(),
          mode: f.mode,
          scheduleKind: f.scheduleKind,
          intervalMinutes: Number(f.intervalMinutes) || (f.scheduleKind === "once" ? 5 : 60),
          atTime: f.scheduleKind === "interval" ? undefined : f.atTime || undefined,
          atDays: f.scheduleKind === "weekly" || f.scheduleKind === "monthly" ? f.atDays.trim() : undefined,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { messageAr?: string; error?: { message?: string } };
      if (!res.ok) {
        toast({ title: "تعذر إنشاء المهمة", description: d.error?.message ?? `فشل النداء (${res.status})`, variant: "destructive" });
        return;
      }
      toast({ title: "المهمة اتعملت ✅", description: d.messageAr ?? "" });
      await load();
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setCreating(false);
    }
  };

  // ── تعديل مهمة ──────────────────────────────────────────────────
  const saveEdit = async (f: TaskFormState) => {
    if (!editing || savingEdit) return;
    setSavingEdit(true);
    try {
      const res = await fetch(`/selena/api/scheduled-tasks/${encodeURIComponent(editing.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: f.name.trim(),
          prompt: f.prompt.trim(),
          mode: f.mode,
          scheduleKind: f.scheduleKind,
          intervalMinutes: Number(f.intervalMinutes) || (f.scheduleKind === "once" ? 5 : 60),
          atTime: f.scheduleKind === "interval" ? undefined : f.atTime || undefined,
          atDays: f.scheduleKind === "weekly" || f.scheduleKind === "monthly" ? f.atDays.trim() : undefined,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { messageAr?: string; error?: { message?: string } };
      if (!res.ok) {
        toast({ title: "تعذر تعديل المهمة", description: d.error?.message ?? `فشل النداء (${res.status})`, variant: "destructive" });
        return;
      }
      toast({ title: "المهمة اتعدّلت ✅", description: d.messageAr ?? "" });
      setEditing(null);
      await load();
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setSavingEdit(false);
    }
  };

  // ── تفعيل/إيقاف ─────────────────────────────────────────────────
  const flipEnabled = async (t: ScheduledTask) => {
    if (flippingId || runningId === t.id) return;
    setFlippingId(t.id);
    try {
      const res = await fetch(`/selena/api/scheduled-tasks/${encodeURIComponent(t.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ enabled: !t.enabled }),
      });
      const d = (await res.json().catch(() => ({}))) as { messageAr?: string; error?: { message?: string } };
      if (!res.ok) {
        toast({ title: "تعذر تغيير حالة المهمة", description: d.error?.message ?? `فشل النداء (${res.status})`, variant: "destructive" });
        return;
      }
      toast({ title: t.enabled ? "المهمة اتوقفت" : "المهمة اتفعّلت", description: d.messageAr ?? "" });
      await load();
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setFlippingId(null);
    }
  };

  // ── تشغيل فوري (لحد ٤ دقايق) ────────────────────────────────────
  const runNow = async (t: ScheduledTask) => {
    if (runningId) return;
    setRunningId(t.id);
    try {
      const res = await fetch(`/selena/api/scheduled-tasks/${encodeURIComponent(t.id)}`, {
        method: "POST",
        credentials: "include",
      });
      const d = (await res.json().catch(() => ({}))) as {
        ran?: boolean; messageAr?: string; error?: { message?: string } | string;
      };
      const serverErr = typeof d.error === "string" ? d.error : d.error?.message;
      if (!res.ok) {
        toast({ title: "التشغيل الفوري فشل", description: serverErr ?? `فشل النداء (${res.status})`, variant: "destructive" });
        await load();
        return;
      }
      toast({
        title: d.ran ? "المهمة اتنفذت فعليًا ✅" : "المهمة رجعت فشل",
        description: d.messageAr ?? serverErr ?? "",
        variant: d.ran ? "default" : "destructive",
      });
      // بعد التشغيل: حدّث القايمة وافتح ناتج المهمة تلقائيًا
      await load();
      setExpanded((prev) => new Set(prev).add(t.id));
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setRunningId(null);
    }
  };

  // ── حذف ─────────────────────────────────────────────────────────
  const deleteTask = async (t: ScheduledTask) => {
    if (deletingId) return;
    setDeletingId(t.id);
    try {
      const res = await fetch(`/selena/api/scheduled-tasks/${encodeURIComponent(t.id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const d = (await res.json().catch(() => ({}))) as { deleted?: boolean; error?: { message?: string } };
      if (!res.ok || !d.deleted) {
        toast({ title: "تعذر حذف المهمة", description: d.error?.message ?? `فشل النداء (${res.status})`, variant: "destructive" });
        return;
      }
      toast({ title: `المهمة «${t.name}» اتمسحت`, description: "سجل التشغيل بيفضل في جلسة المهمة" });
      setExpanded((prev) => {
        const next = new Set(prev);
        next.delete(t.id);
        return next;
      });
      await load();
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setDeletingId(null);
    }
  };

  const list = useMemo(() => tasks ?? [], [tasks]);
  const stats = useMemo(() => {
    const active = list.filter((t) => t.enabled).length;
    const okCount = list.filter((t) => t.lastStatus === "ok").length;
    const failed = list.filter((t) => t.lastStatus === "failed").length;
    const totalFails = list.reduce((acc, t) => acc + (t.failCount ?? 0), 0);
    return { active, okCount, failed, totalFails };
  }, [list]);

  const toggleExpand = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <PageFrame
      title="المهام المجدولة"
      icon="⏰"
      subtitle="قول لسيلينا أمر مرة — وهي تنفذه بنفسها على الجدولة اللي تحددها"
      actions={<RefreshBtn onClick={() => void load()} loading={loading} />}
    >
      {error ? (
        <ErrorBanner error={error} onRetry={() => void load()} />
      ) : loading && tasks === null ? (
        <PageSkeleton rows={6} />
      ) : (
        <>
          {/* إحصائيات */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="عدد المهام" value={list.length} hint="مسجلة باسمك" />
            <StatCard label="النشطة" value={stats.active} tone={stats.active > 0 ? "good" : "warn"} />
            <StatCard label="آخر تشغيل ناجح" value={stats.okCount} tone="good" hint="مهام آخرها نجح" />
            <StatCard
              label="فشل"
              value={stats.failed}
              tone={stats.failed > 0 ? "bad" : "default"}
              hint={stats.totalFails > 0 ? `إجمالي مرات الفشل: ${stats.totalFails}` : undefined}
            />
          </div>

          {/* نموذج الإنشاء */}
          <SectionCard
            title="مهمة جديدة"
            desc="الاسم + الأمر + الجدولة — والتنفيذ فعلي بالوكيل حسب الوضع"
          >
            <TaskForm initial={emptyForm} busy={creating} submitLabel="إنشاء المهمة" onSubmit={(f) => void createTask(f)} />
          </SectionCard>

          {/* قايمة المهام */}
          <SectionCard title={`مهامك (${list.length})`}>
            {list.length === 0 ? (
              <EmptyState
                icon="⏰"
                text="مفيش مهام مجدولة لسه — اعمل أول مهمة فوق وسيب الباقي على سيلينا."
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {list.map((t) => (
                  <li key={t.id}>
                    <TaskCard
                      task={t}
                      expanded={expanded.has(t.id)}
                      onToggleExpand={() => toggleExpand(t.id)}
                      onRun={() => void runNow(t)}
                      running={runningId === t.id}
                      onEdit={() => setEditing(t)}
                      onDelete={() => void deleteTask(t)}
                      deleting={deletingId === t.id}
                      onFlipEnabled={() => void flipEnabled(t)}
                      flipping={flippingId === t.id}
                    />
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">إزاي بتشتغل؟</strong> كل مهمة بتتنفذ فعليًا بالوكيل في
            وقتها — الناتج بيتحفظ في <strong className="text-sl-ink">جلسة المهمة</strong> (تفتحها من
            زرار «افتح جلسة المهمة») وبيظهر هنا في «ناتج آخر تشغيل». زرار «شغّلها الآن» بينفذ فورًا
            وممكن ياخد لحد ٤ دقايق في مهام الشغل.
          </p>
        </>
      )}

      {/* ديالوج التعديل */}
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent
          showCloseButton={false}
          className="gap-3 rounded-2xl border-sl-line bg-sl-surface p-4 text-sl-ink sm:max-w-lg sm:p-5"
        >
          <DialogHeader className="text-start">
            <DialogTitle className="text-base font-extrabold text-sl-ink">
              ✏️ تعديل المهمة{editing ? ` — ${editing.name}` : ""}
            </DialogTitle>
            <DialogDescription className="text-xs leading-5 text-sl-dim">
              عدّل الأمر أو الجدولة — التشغيل القادم هيتحسب تاني تلقائيًا.
            </DialogDescription>
          </DialogHeader>
          <div className="slim-scroll max-h-[65vh] overflow-y-auto">
            {editing ? (
              <TaskForm
                key={editing.id}
                initial={formOfTask(editing)}
                busy={savingEdit}
                submitLabel="حفظ التعديلات"
                onSubmit={(f) => void saveEdit(f)}
              />
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </PageFrame>
  );
}
