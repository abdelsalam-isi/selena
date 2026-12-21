// ═══════════════════════════════════════════════════════════════════
// صفحة «بانى الجدول» 🏋️ (أمر المالك نقاط 58-64) — جدول تمارين رياضي
// حقيقي محفوظ في الداتابيز: حتى ٥ أيام (تابات مستقلة)، بنك تمارين
// مزروع seed (٤٨ تمرين عربي/إنجليزي) ببحث فعلي، ترقيم seqId بيكمل
// بعد أعلى رقم موجود (مش reset)، تعديل sets×reps×راحة inline، حذف،
// تصدير نصي للجدول، وزرار «خلّي سيلينا تعمللي الجدول» بيبعت مهمة
// حقيقية للمحرك في شات الشغل (prefillComposer) — ممنوع أي توليد fake
// في الواجهة. مفيش بيانات demo — فاضي = فاضي بأمانة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Loader2, Plus, Trash2, Search, ClipboardCopy, Sparkles, Dumbbell,
  CalendarPlus, Check, X,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, PageSkeleton,
  ErrorBanner, EmptyState,
} from "./page-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { useSelena } from "@/lib/selena/store";
import { prefillComposer } from "@/components/selena/chat/composer";

// ─── عقد الـAPI (مطابق للـroutes) ─────────────────────────────────
interface WorkoutExercise {
  id: string;
  dayIndex: number;
  orderInDay: number;
  seqId: number;
  name: string;
  muscle: string;
  equipment: string;
  level: string;
  sets: number;
  reps: number;
  restSec: number;
  createdAt: string;
}

interface WorkoutPlan {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  exercises: WorkoutExercise[];
}

interface BankExercise {
  id: string;
  name: string;
  nameEn: string;
  muscle: string;
  muscleEn: string;
  equipment: string;
  equipmentEn: string;
  level: string;
  description: string;
}

const MAX_DAYS = 5;

/** شارة مستوى الصعوبة (ثيم المنصة — صفر أزرق) */
function LevelBadge({ level }: { level: string }) {
  const cls =
    level === "مبتدئ"
      ? "bg-emerald-400/15 text-emerald-300"
      : level === "متقدم"
        ? "bg-violet-400/15 text-violet-300"
        : "bg-amber-400/15 text-amber-300";
  return <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", cls)}>{level}</span>;
}

// ─── صف التمرين داخل جدول اليوم (تعديل inline) ───────────────────
function ExerciseRow({
  ex, onSave, saving, onDelete, deleting,
}: {
  ex: WorkoutExercise;
  onSave: (ex: WorkoutExercise, patch: { sets: number; reps: number; restSec: number }) => void;
  saving: boolean;
  onDelete: (ex: WorkoutExercise) => void;
  deleting: boolean;
}) {
  const [sets, setSets] = useState(String(ex.sets));
  const [reps, setReps] = useState(String(ex.reps));
  const [rest, setRest] = useState(String(ex.restSec));

  const num = (v: string) => Number(v.replace(/[^\d]/g, "")) || 0;
  const dirty =
    num(sets) !== ex.sets || num(reps) !== ex.reps || num(rest) !== ex.restSec;

  const reset = () => {
    setSets(String(ex.sets));
    setReps(String(ex.reps));
    setRest(String(ex.restSec));
  };

  return (
    <li className="rounded-2xl border border-sl-line bg-sl-surface p-3">
      {/* الرأس: الرقم + الاسم + البيانات */}
      <div className="flex items-start gap-2.5">
        <span
          dir="ltr"
          className="flex h-9 min-w-[52px] shrink-0 items-center justify-center rounded-xl bg-violet-400/15 px-2 text-sm font-extrabold tabular-nums text-violet-300"
          aria-label={`رقم التمرين ${ex.seqId}`}
        >
          #{ex.seqId}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-extrabold leading-6 text-sl-ink">{ex.name}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
              {ex.muscle}
            </span>
            <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim">
              {ex.equipment}
            </span>
            <LevelBadge level={ex.level} />
          </div>
        </div>
        {/* حذف */}
        <button
          type="button"
          disabled={deleting || saving}
          onClick={() => onDelete(ex)}
          aria-label={`حذف تمرين ${ex.name}`}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-red-300/40 text-red-200 transition-colors hover:bg-red-400/10 disabled:opacity-50"
        >
          {deleting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* التعديل inline: مجموعات × تكرارات + راحة */}
      <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-sl-line/60 pt-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ex.id}-sets`} className="text-[10px] font-bold text-sl-dim">مجموعات</label>
          <Input
            id={`${ex.id}-sets`}
            dir="ltr"
            inputMode="numeric"
            value={sets}
            onChange={(e) => setSets(e.target.value.replace(/[^\d]/g, "").slice(0, 2))}
            disabled={saving || deleting}
            className="h-10 w-16 bg-sl-surface2 text-center tabular-nums"
          />
        </div>
        <span aria-hidden="true" className="pb-2.5 text-sm font-bold text-sl-dim">×</span>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ex.id}-reps`} className="text-[10px] font-bold text-sl-dim">تكرارات</label>
          <Input
            id={`${ex.id}-reps`}
            dir="ltr"
            inputMode="numeric"
            value={reps}
            onChange={(e) => setReps(e.target.value.replace(/[^\d]/g, "").slice(0, 3))}
            disabled={saving || deleting}
            className="h-10 w-16 bg-sl-surface2 text-center tabular-nums"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ex.id}-rest`} className="text-[10px] font-bold text-sl-dim">راحة (ثانية)</label>
          <Input
            id={`${ex.id}-rest`}
            dir="ltr"
            inputMode="numeric"
            value={rest}
            onChange={(e) => setRest(e.target.value.replace(/[^\d]/g, "").slice(0, 3))}
            disabled={saving || deleting}
            className="h-10 w-20 bg-sl-surface2 text-center tabular-nums"
          />
        </div>
        {dirty ? (
          <div className="flex items-center gap-1.5 pb-0.5">
            <button
              type="button"
              disabled={saving || deleting || num(sets) < 1 || num(reps) < 1}
              onClick={() => onSave(ex, { sets: num(sets), reps: num(reps), restSec: num(rest) })}
              aria-label={`حفظ تعديل ${ex.name}`}
              className="flex h-10 items-center gap-1.5 rounded-xl bg-emerald-400/90 px-3 text-xs font-extrabold text-black transition-colors hover:bg-emerald-400 disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Check className="h-4 w-4" aria-hidden="true" />
              )}
              حفظ
            </button>
            <button
              type="button"
              disabled={saving || deleting}
              onClick={reset}
              aria-label={`إلغاء تعديل ${ex.name}`}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
    </li>
  );
}

// ─── ديالوج بنك التمارين (بحث فعلي + scroll بكل الوسائل) ─────────
function BankDialog({
  open, onOpenChange, bank, day, adding, onConfirm,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  bank: BankExercise[];
  day: number;
  adding: boolean;
  onConfirm: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [muscleFilter, setMuscleFilter] = useState<string>("الكل");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const searchRef = useRef<HTMLInputElement>(null);

  // التنضيف بيحصل حدثيًا عند أي إغلاق (زرار/ESC/الخلفية/بعد الإضافة) —
  // المرة الجاية الديالوج يتفتح نضيف وبلاش state فاضية مفاجئة
  const reset = useCallback(() => {
    setSelected(new Set());
    setSearch("");
    setMuscleFilter("الكل");
  }, []);

  useEffect(() => {
    if (open) {
      // تركيز البحث أول ما يتفتح — البحث الفعلي هو الأساس
      const t = setTimeout(() => searchRef.current?.focus(), 120);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [open]);

  const muscles = useMemo(() => {
    const set = new Set(bank.map((b) => b.muscle));
    return ["الكل", ...[...set]];
  }, [bank]);

  // البحث الفعلي (live filtering): اسم/عضلة/معدات — عربي وإنجليزي
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bank.filter((b) => {
      if (muscleFilter !== "الكل" && b.muscle !== muscleFilter) return false;
      if (!q) return true;
      return [b.name, b.nameEn, b.muscle, b.muscleEn, b.equipment, b.equipmentEn]
        .some((f) => f.toLowerCase().includes(q));
    });
  }, [bank, search, muscleFilter]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="gap-3 rounded-2xl border-sl-line bg-sl-surface p-4 text-sl-ink sm:max-w-lg sm:p-5"
      >
        <DialogHeader className="text-start">
          <DialogTitle className="flex items-center gap-2 text-base font-extrabold text-sl-ink">
            <Dumbbell className="h-5 w-5 text-violet-300" aria-hidden="true" />
            بنك التمارين — لليوم {day}
          </DialogTitle>
          <DialogDescription className="text-xs leading-5 text-sl-dim">
            ابحث بالاسم أو العضلة أو المعدات (عربي/إنجليزي) — علّم على اللي تحبه واضيفه لجدول اليوم.
          </DialogDescription>
        </DialogHeader>

        {/* البحث الفعلي */}
        <div className="relative">
          <Search className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
          <Input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="مثال: صدر · Bench · دمبل · بطن…"
            className="h-11 bg-sl-surface2 pe-10"
            aria-label="ابحث في بنك التمارين"
          />
        </div>

        {/* فلتر المجموعة العضلية */}
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="فلتر المجموعة العضلية">
          {muscles.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={muscleFilter === m}
              onClick={() => setMuscleFilter(m)}
              className={cn(
                "h-10 rounded-full border px-3.5 text-xs font-bold transition-colors",
                muscleFilter === m
                  ? "border-violet-400/60 bg-violet-400/15 text-violet-200"
                  : "border-sl-line bg-sl-surface2 text-sl-dim hover:text-sl-ink"
              )}
            >
              {m}
            </button>
          ))}
        </div>

        {/* القايمة — سكرول بكل الوسائل (touch/mouse/wheel/trackpad) */}
        <div className="slim-scroll max-h-96 overflow-y-auto" role="region" aria-label="قايمة تمارين بنك التمارين">
          {filtered.length === 0 ? (
            <EmptyState icon="🔍" text={`مفيش نتيجة للبحث «${search}» — جرّب كلمة تانية أو شيل الفلتر.`} />
          ) : (
            <ul className="flex flex-col gap-1.5 py-1">
              {filtered.map((b) => {
                const on = selected.has(b.id);
                return (
                  <li key={b.id}>
                    <label
                      htmlFor={`bank-${b.id}`}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors",
                        on ? "border-violet-400/50 bg-violet-400/10" : "border-sl-line/60 bg-sl-surface2 hover:border-violet-400/25"
                      )}
                    >
                      <Checkbox
                        id={`bank-${b.id}`}
                        checked={on}
                        onCheckedChange={() => toggle(b.id)}
                        className="mt-1 data-[state=checked]:bg-violet-500 data-[state=checked]:border-violet-500"
                        aria-label={`اختيار ${b.name}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="text-sm font-extrabold text-sl-ink">{b.name}</span>
                          <span dir="ltr" className="font-mono text-[11px] text-sl-dim">{b.nameEn}</span>
                        </span>
                        <span className="mt-1 block text-[11px] leading-5 text-sl-dim">{b.description}</span>
                        <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">{b.muscle}</span>
                          <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold text-sl-dim">{b.equipment}</span>
                          <LevelBadge level={b.level} />
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* التذييل: عدد المحدد + تم */}
        <div className="flex items-center justify-between gap-3 border-t border-sl-line/60 pt-3">
          <p className="text-xs font-bold text-sl-dim">
            {selected.size > 0 ? `${selected.size} تمرين معلّم` : `البنك: ${bank.length} تمرين · معروض ${filtered.length}`}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              disabled={adding || selected.size === 0}
              onClick={() => {
                reset();
                onOpenChange(false);
              }}
              className="h-11 rounded-xl border-sl-line bg-transparent px-4 text-xs font-bold text-sl-dim hover:bg-white/10 hover:text-sl-ink"
            >
              رجوع
            </Button>
            <Button
              disabled={adding || selected.size === 0}
              onClick={() => {
                const ids = [...selected];
                reset();
                onConfirm(ids);
              }}
              className="h-11 gap-1.5 rounded-xl px-5 text-xs font-extrabold sl-grad-bg text-white hover:opacity-90"
              aria-label={`أضف ${selected.size} تمرين لليوم ${day}`}
            >
              {adding ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  بيضافوا…
                </>
              ) : (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  تم · أضف {selected.size > 0 ? selected.size : ""} للجدول
                </>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function WorkoutPage() {
  const [plan, setPlan] = useState<WorkoutPlan | null>(null);
  const [bank, setBank] = useState<BankExercise[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // الأيام (تابات 1..5) + اليوم النشط
  const [dayCount, setDayCount] = useState(1);
  const [activeDay, setActiveDay] = useState(1);

  // عمليات
  const [bankOpen, setBankOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [removingDay, setRemovingDay] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [creatingPlan, setCreatingPlan] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/selena/api/workout", { cache: "no-store", credentials: "include" });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(d.error?.message ?? `فشل النداء (${res.status})`);
      }
      const d = (await res.json()) as { plan?: WorkoutPlan | null; bank?: BankExercise[] };
      const p = d.plan ?? null;
      setPlan(p);
      setBank(Array.isArray(d.bank) ? d.bank : []);
      // عدد الأيام بيتحسب من أعلى يوم فيه تمارين (مش reset غير مطلوب)
      const maxDay = p ? p.exercises.reduce((m, e) => Math.max(m, e.dayIndex), 0) : 0;
      setDayCount(Math.min(MAX_DAYS, Math.max(1, maxDay)));
      setActiveDay((cur) => (cur <= Math.min(MAX_DAYS, Math.max(1, maxDay)) ? cur : 1));
    } catch (err) {
      setPlan(null);
      setError((err as Error).message ?? "تعذر تحميل الجدول");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const exercises = useMemo(() => plan?.exercises ?? [], [plan]);
  const dayExercises = useMemo(
    () => exercises.filter((e) => e.dayIndex === activeDay),
    [exercises, activeDay]
  );
  const usedDays = useMemo(
    () => new Set(exercises.map((e) => e.dayIndex)).size,
    [exercises]
  );

  // ── إضافة من البنك لليوم النشط (state بيفضل محفوظ — مش reset) ───
  const addFromBank = async (ids: string[]) => {
    if (adding || ids.length === 0) return;
    setAdding(true);
    try {
      const res = await fetch("/selena/api/workout/exercise", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          dayIndex: activeDay,
          exercises: ids.map((bankId) => ({ bankId })),
        }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        exercises?: WorkoutExercise[];
        planId?: string;
        planTitle?: string;
        messageAr?: string;
        error?: { message?: string };
      };
      if (!res.ok || !Array.isArray(d.exercises)) {
        toast({
          title: "تعذر إضافة التمارين",
          description: d.error?.message ?? `فشل النداء (${res.status})`,
          variant: "destructive",
        });
        return;
      }
      // دمج محلي فوري: نستبدل تمارين اليوم بالرد الكامل المرتّب ونسيب الباقي
      // (لو دي أول إضافة — الخطة بتنعمل على السيرفر — نبنيلها state محلي فورًا
      // عشان الترجمعة ترجع لتاب اليوم الصح وهي مليانة، مش state فاضية)
      const now = new Date().toISOString();
      const dayRows = d.exercises!;
      setPlan((prev) =>
        prev && prev.id === d.planId
          ? {
              ...prev,
              updatedAt: now,
              exercises: [
                ...prev.exercises.filter((e) => e.dayIndex !== activeDay),
                ...dayRows,
              ].sort((a, b) => a.dayIndex - b.dayIndex || a.orderInDay - b.orderInDay),
            }
          : {
              id: d.planId ?? "",
              title: d.planTitle ?? "خطة التمارين",
              createdAt: now,
              updatedAt: now,
              exercises: dayRows,
            }
      );
      // لو التابات مش مفتوحة لحد اليوم ده — افتحها (مش reset)
      setDayCount((c) => Math.max(c, Math.min(MAX_DAYS, activeDay)));
      setBankOpen(false);
      toast({ title: "اتضافوا لجدول اليوم 💪", description: d.messageAr ?? "" });
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setAdding(false);
    }
  };

  // ── حفظ تعديل inline (sets/reps/rest) ───────────────────────────
  const saveExercise = async (
    ex: WorkoutExercise,
    patch: { sets: number; reps: number; restSec: number }
  ) => {
    if (savingId) return;
    setSavingId(ex.id);
    try {
      const res = await fetch(`/selena/api/workout/exercise/${encodeURIComponent(ex.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(patch),
      });
      const d = (await res.json().catch(() => ({}))) as { messageAr?: string; error?: { message?: string } };
      if (!res.ok) {
        toast({ title: "تعذر حفظ التعديل", description: d.error?.message ?? `فشل النداء (${res.status})`, variant: "destructive" });
        return;
      }
      setPlan((prev) =>
        prev
          ? { ...prev, exercises: prev.exercises.map((e) => (e.id === ex.id ? { ...e, ...patch } : e)) }
          : prev
      );
      toast({ title: `تمرين #${ex.seqId} اتعدّل ✓`, description: d.messageAr ?? "" });
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setSavingId(null);
    }
  };

  // ── حذف تمرين ───────────────────────────────────────────────────
  const deleteExercise = async (ex: WorkoutExercise) => {
    if (deletingId) return;
    setDeletingId(ex.id);
    try {
      const res = await fetch(`/selena/api/workout/exercise/${encodeURIComponent(ex.id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const d = (await res.json().catch(() => ({}))) as { deleted?: boolean; messageAr?: string; error?: { message?: string } };
      if (!res.ok || !d.deleted) {
        toast({ title: "تعذر حذف التمرين", description: d.error?.message ?? `فشل النداء (${res.status})`, variant: "destructive" });
        return;
      }
      setPlan((prev) =>
        prev ? { ...prev, exercises: prev.exercises.filter((e) => e.id !== ex.id) } : prev
      );
      toast({ title: `تمرين #${ex.seqId} اتمسح`, description: d.messageAr ?? "" });
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setDeletingId(null);
    }
  };

  // ── إضافة/حذف أيام (١..٥) ──────────────────────────────────────
  const addDay = () => {
    if (dayCount >= MAX_DAYS) return;
    const next = dayCount + 1;
    setDayCount(next);
    setActiveDay(next);
  };

  // حذف يوم: نمسح تمارينه (لو فيه) وبعدين نزحّق الأيام الأعلى لتحت
  const removeDay = async (day: number) => {
    if (removingDay) return;
    const dayItems = exercises.filter((e) => e.dayIndex === day);
    if (dayItems.length === 0) {
      // يوم فاضي — بنقفل التاب بس من غير أي نداء
      setDayCount((c) => Math.max(1, c - 1));
      setActiveDay((cur) => Math.max(1, Math.min(cur, dayCount - 1)));
      return;
    }
    setRemovingDay(true);
    try {
      // ١) مسح تمارين اليوم
      for (const ex of dayItems) {
        const res = await fetch(`/selena/api/workout/exercise/${encodeURIComponent(ex.id)}`, {
          method: "DELETE",
          credentials: "include",
        });
        if (!res.ok) {
          const d = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
          throw new Error(d.error?.message ?? `فشل حذف تمرين #${ex.seqId} (${res.status})`);
        }
      }
      // ٢) زحزحة الأيام الأعلى لتحت (PATCH dayIndex)
      const higher = exercises.filter((e) => e.dayIndex > day);
      for (const ex of higher) {
        await fetch(`/selena/api/workout/exercise/${encodeURIComponent(ex.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ dayIndex: ex.dayIndex - 1 }),
        }).catch(() => undefined);
      }
      setDayCount((c) => Math.max(1, c - 1));
      setActiveDay(day > 1 ? day - 1 : 1);
      await load();
      toast({ title: `اليوم ${day} اتمسح`, description: `${dayItems.length} تمرين اتفضلوا محذوفين` });
    } catch (err) {
      toast({ title: "تعذر مسح اليوم", description: (err as Error).message, variant: "destructive" });
      await load();
    } finally {
      setRemovingDay(false);
    }
  };

  // ── خطة جديدة (تسمية) ──────────────────────────────────────────
  const createPlan = async () => {
    if (creatingPlan) return;
    setCreatingPlan(true);
    try {
      const res = await fetch("/selena/api/workout/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ title: newTitle.trim() || undefined }),
      });
      const d = (await res.json().catch(() => ({}))) as { plan?: WorkoutPlan; messageAr?: string; error?: { message?: string } };
      if (!res.ok || !d.plan) {
        toast({ title: "تعذر إنشاء الخطة", description: d.error?.message ?? `فشل النداء (${res.status})`, variant: "destructive" });
        return;
      }
      setPlan({ ...d.plan!, exercises: [] });
      setDayCount(1);
      setActiveDay(1);
      setNewTitle("");
      toast({ title: "الخطة الجديدة جاهزة ✅", description: d.messageAr ?? "" });
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setCreatingPlan(false);
    }
  };

  // ── تصدير نسخة نصية (clipboard) ────────────────────────────────
  const exportText = async () => {
    if (exporting || exercises.length === 0) return;
    setExporting(true);
    try {
      const lines: string[] = [`🏋️ ${plan?.title ?? "خطة التمارين"} — بانى الجدول`, ""];
      for (let d = 1; d <= MAX_DAYS; d++) {
        const items = exercises.filter((e) => e.dayIndex === d);
        if (items.length === 0) continue;
        lines.push(`— اليوم ${d} (${items.length} تمرين) —`);
        for (const e of items) {
          lines.push(`#${e.seqId} ${e.name} · ${e.sets}×${e.reps} · راحة ${e.restSec}ث (${e.muscle} · ${e.equipment})`);
        }
        lines.push("");
      }
      lines.push(`إجمالي: ${exercises.length} تمرين في ${usedDays} يوم تدريب`);
      const text = lines.join("\n");

      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        // fallback للنسخ القديم (متصفحات من غير Clipboard API)
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      }
      if (ok) {
        toast({ title: "الجدول اتنسخ 📋", description: `${exercises.length} تمرين — الصقه في أي مكان` });
      } else {
        toast({ title: "المتصفح رفض النسخ", description: "جرّب تاني أو انسخه يدوي", variant: "destructive" });
      }
    } finally {
      setExporting(false);
    }
  };

  // ── خلّي سيلينا تعمللي الجدول (نقطة 64) ─────────────────────────
  // مهمة حقيقية للمحرك في شات الشغل — ممنوع توليد جدول fake من الفرونت.
  const askSelena = () => {
    const ctx =
      plan && exercises.length > 0
        ? `الجدول الحالي عندي فيه ${exercises.length} تمرين في ${usedDays} يوم — اقتراحاتك تناسب مستوى مبتدئ/متوسط في الجيم.`
        : "مستوايا مبتدئ/متوسط وأدرب في الجيم.";
    const msg =
      `اعملي لي جدول تمارين رياضي متكامل (لحد ${Math.max(dayCount, 3)} أيام تدريب في الأسبوع): ` +
      `قسّميه مجموعات عضلية (صدر/ظهر/أكتاف/ذراعين/رجلين/بطن)، ولكل تمرين حددي عدد المجموعات × التكرارات ووقت الراحة بالثواني، ` +
      `ورتّبي التمارين بترتيب تنفيذ حقيقي في الجيم. ${ctx}`;
    void useSelena.getState().setChatMode?.("work");
    useSelena.getState().closePage();
    prefillComposer(msg);
    toast({
      title: "سيلينا هتبني لك الجدول في شات الشغل 💪",
      description: "النداء جاهز في صندوق الكتابة — دوس إرسال",
    });
  };

  const days = Array.from({ length: dayCount }, (_, i) => i + 1);
  const canRemoveDay = dayCount > 1;

  return (
    <PageFrame
      title="بانى الجدول"
      icon="🏋️"
      subtitle="ابنِ جدول تمارينك يوم بيوم — من بنك تمارين حقيقي، محفوظ في حسابك"
      actions={<RefreshBtn onClick={() => void load()} loading={loading} />}
    >
      {error ? (
        <ErrorBanner error={error} onRetry={() => void load()} />
      ) : loading && plan === null ? (
        <PageSkeleton rows={6} />
      ) : (
        <>
          {/* إحصائيات */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StatCard label="تمارين خطتك" value={exercises.length} hint={plan ? plan.title : "لسه من غير خطة"} />
            <StatCard label="أيام التدريب" value={usedDays} tone={usedDays > 0 ? "good" : "warn"} hint={`من ${dayCount} تاب مفتوح`} />
            <StatCard label="بنك التمارين" value={bank.length} hint="تمرين جاهز بالبحث" />
          </div>

          {/* تابات الأيام (١..٥) — جنب بعض أو تحت بعض حسب الشاشة */}
          <SectionCard
            title="أيام التدريب"
            desc={`لحد ${MAX_DAYS} أيام — كل يوم مستقل بجدوله. دلوقتي على اليوم ${activeDay}.`}
            actions={
              <button
                type="button"
                onClick={addDay}
                disabled={dayCount >= MAX_DAYS}
                title={dayCount >= MAX_DAYS ? `الحد الأقصى ${MAX_DAYS} أيام` : "ضيف يوم تدريب"}
                aria-label="إضافة يوم تدريب"
                className="flex h-11 items-center gap-1.5 rounded-xl border border-violet-400/40 px-3.5 text-xs font-bold text-violet-300 transition-colors hover:bg-violet-400/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                يوم
              </button>
            }
          >
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="أيام التدريب">
              {days.map((d) => {
                const count = exercises.filter((e) => e.dayIndex === d).length;
                const active = activeDay === d;
                return (
                  <button
                    key={d}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveDay(d)}
                    className={cn(
                      "flex h-11 min-w-[96px] flex-1 items-center justify-center gap-2 rounded-xl border text-xs font-extrabold transition-colors sm:flex-none sm:px-5",
                      active
                        ? "border-transparent sl-grad-bg text-white"
                        : "border-sl-line bg-sl-surface2 text-sl-dim hover:text-sl-ink"
                    )}
                  >
                    اليوم {d}
                    {count > 0 ? (
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                          active ? "bg-black/25 text-white" : "bg-white/10 text-sl-dim"
                        )}
                      >
                        {count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {/* جدول اليوم النشط */}
            <div className="mt-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-sl-ink">
                  جدول اليوم {activeDay}
                  <span className="ms-2 text-xs font-bold text-sl-dim">· {dayExercises.length} تمرين</span>
                </h3>
                <div className="flex items-center gap-2">
                  {/* مسح اليوم (بتأكيد) */}
                  {canRemoveDay ? (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <button
                          type="button"
                          disabled={removingDay}
                          className="flex h-11 items-center gap-1.5 rounded-xl border border-red-300/40 px-3.5 text-xs font-bold text-red-200 transition-colors hover:bg-red-400/10 disabled:opacity-50"
                          aria-label={`مسح تاب اليوم ${activeDay}`}
                        >
                          {removingDay ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          )}
                          امسح اليوم
                        </button>
                      </AlertDialogTrigger>
                      <AlertDialogContent className="rounded-2xl border-sl-line bg-sl-surface text-sl-ink sm:max-w-sm">
                        <AlertDialogHeader className="text-start">
                          <AlertDialogTitle className="text-base font-extrabold text-sl-ink">
                            تمسح تاب «اليوم {activeDay}»؟
                          </AlertDialogTitle>
                          <AlertDialogDescription className="text-xs leading-5 text-sl-dim">
                            {dayExercises.length > 0
                              ? `${dayExercises.length} تمرين في اليوم ده هيتمسحوا نهائيًا، والأيام اللي بعده هتنزل تاب.`
                              : "اليوم فاضي — هيتقفل التاب بس من غير حذف أي تمارين."}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter className="gap-2">
                          <AlertDialogCancel className="h-11 rounded-xl border-sl-line bg-transparent text-xs font-bold text-sl-dim hover:bg-white/10 hover:text-sl-ink">
                            إلغاء
                          </AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => void removeDay(activeDay)}
                            className="h-11 rounded-xl bg-red-500/80 text-xs font-bold text-white hover:bg-red-500"
                          >
                            أيوه، امسحه
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  ) : null}
                  {/* إضافة من البنك */}
                  <Button
                    onClick={() => setBankOpen(true)}
                    className="h-11 gap-1.5 rounded-xl px-4 text-xs font-extrabold sl-grad-bg text-white hover:opacity-90"
                    aria-label={`أضف تمارين لليوم ${activeDay} من بنك التمارين`}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    أضف من بنك التمارين
                  </Button>
                </div>
              </div>

              {dayExercises.length === 0 ? (
                <EmptyState
                  icon="🏋️"
                  text={`اليوم ${activeDay} فاضي — افتح بنك التمارين واختار تمارينك (بيبدأ الترقيم من آخر رقم في خطتك).`}
                />
              ) : (
                <ul className="flex flex-col gap-2.5">
                  {dayExercises.map((ex) => (
                    <ExerciseRow
                      key={ex.id}
                      ex={ex}
                      onSave={(e, patch) => void saveExercise(e, patch)}
                      saving={savingId === ex.id}
                      onDelete={(e) => void deleteExercise(e)}
                      deleting={deletingId === ex.id}
                    />
                  ))}
                </ul>
              )}
            </div>
          </SectionCard>

          {/* سيلينا تبني الجدول + التصدير النصي */}
          <SectionCard
            title="الجدول الذكي"
            desc="سيب التخطيط لسيلينا في شات الشغل — أو صدّر جدولك الحالي كنص تنسخه أي مكان"
          >
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <Button
                onClick={askSelena}
                className="h-12 w-full gap-2 rounded-xl bg-emerald-400/90 text-sm font-extrabold text-black transition-colors hover:bg-emerald-400 sm:flex-1"
                aria-label="خلّي سيلينا تعمللي الجدول في شات الشغل"
              >
                <Sparkles className="h-5 w-5" aria-hidden="true" />
                خلّي سيلينا تعمللي الجدول
              </Button>
              <Button
                variant="outline"
                disabled={exporting || exercises.length === 0}
                onClick={() => void exportText()}
                className="h-12 w-full gap-2 rounded-xl border-sl-line bg-transparent px-5 text-sm font-bold text-sl-dim hover:bg-white/10 hover:text-sl-ink sm:w-auto"
                aria-label="تصدير نسخة نصية من الجدول للحافظة"
              >
                {exporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ClipboardCopy className="h-4 w-4" aria-hidden="true" />
                )}
                صدّر نسخة نصية
              </Button>
            </div>
          </SectionCard>

          {/* خطة جديدة */}
          <SectionCard
            title="خطة جديدة"
            desc="ابدأ خطة من الصفر باسم جديد — الخطط القديمة بتفضل محفوظة في حسابك"
          >
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="flex-1">
                <label htmlFor="new-plan-title" className="sr-only">
                  اسم الخطة الجديدة
                </label>
                <Input
                  id="new-plan-title"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder={`اسم الخطة (مثال: تضخيم ${new Date().getFullYear()})`}
                  className="h-11 bg-sl-surface2"
                  maxLength={120}
                />
              </div>
              <Button
                variant="outline"
                disabled={creatingPlan}
                onClick={() => void createPlan()}
                className="h-11 gap-1.5 rounded-xl border-violet-400/40 bg-transparent px-5 text-xs font-bold text-violet-300 hover:bg-violet-400/10"
                aria-label="إنشاء خطة جديدة"
              >
                {creatingPlan ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CalendarPlus className="h-4 w-4" aria-hidden="true" />
                )}
                أنشئ الخطة
              </Button>
            </div>
            {plan ? (
              <p className="mt-3 text-[11px] leading-5 text-sl-dim">
                خطتك الحالية: <strong className="text-sl-ink">{plan.title}</strong> · {exercises.length} تمرين ·
                آخر تحديث {new Date(plan.updatedAt).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" })}
              </p>
            ) : (
              <p className="mt-3 text-[11px] leading-5 text-sl-dim">
                لسه من غير خطة — أول تمرين تضيفه بيتعمل معاه خطة تلقائيًا باسمك.
              </p>
            )}
          </SectionCard>

          {/* إزاي بيشتغل */}
          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">إزاي بيشتغل؟</strong> الجدول محفوظ فعليًا في حسابك (مش في المتصفح) —
            أرقام التمارين (#) بيكمل بعد آخر رقم في خطتك: لو آخر تمرين رقمه ٧، الجديد بيكون ٨، وحتى لو مسحت رقمًا
            الترقيم مش بيرجع لورا. زرار «خلّي سيلينا تعمللي الجدول» بيبعت طلب حقيقي لسيلينا في شات الشغل —
            وهي اللي تصمم لك الجدول.
          </p>
        </>
      )}

      {/* ديالوج بنك التمارين */}
      <BankDialog
        open={bankOpen}
        onOpenChange={setBankOpen}
        bank={bank}
        day={activeDay}
        adding={adding}
        onConfirm={(ids) => void addFromBank(ids)}
      />
    </PageFrame>
  );
}
