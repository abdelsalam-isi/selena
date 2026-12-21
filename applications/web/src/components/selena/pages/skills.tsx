// ═══════════════════════════════════════════════════════════════════
// صفحة المهارات 🎯 (V26-9): أي مستخدم مسجّل يقدر يعلّم سيلينا مهارة.
// الداتا من المسار المحلي /selena/api/skills (fetch مباشر — بدون
// client.ts): الإنتاج: كتالوج داشبورد المنصة؛ المعاينة: مهارات
// المستخدمين المعلّمة من Setting.
//
// FIX-B3 (نقطة ٢٥ — ممنوع الأرقام الثابتة): الأعداد كلها من رد
// الـAPI بس — مفيش أي fallback رقمي في الواجهة.
//
// V28: جدول جرد فعلي + قسم «مهارات الوكيل الفعلية» من manifest
// السيرفر الحقيقي (GET /selena/api/sandbox).
//
// V36-1 (P1 — HERMES-FIRST): قسم «معرض المهارات (Hub)» فوق معرض
// هرمس الحقيقي: قراءات GET لكل المستخدمين وأفعال POST للأدمن بس.
//
// PARITY-B4 (Task 2-b — FULL DEEP PARITY مع SkillsPage هيرمس):
// • P0-2 هبوط المعرض: «الأكثر شعبية» (featured من /hub/sources)
//   شبكة كروت فوق صندوق البحث — بتظهر قبل أي بحث فعلاً (بدل
//   EmptyState الكاذبة)، وشارات «مثبّتة» مزروعة من sources.installed.
// • P0-3 أمانة الـ300: «حمّل المزيد (＋٣٠٠)» على دفعات offset —
//   والدفعة الكاملة معناها «وفيه المزيد» مش إجمالي مُختلق؛ العدد
//   الحقيقي بيتعرف لما آخر دفعة ترجع أقل من الحد.
// • P1-4 عارض SKILL.md: 👁 لكل صف كتالوج (كل المستخدمين) عبر
//   الممرّ المحلي GET /selena/api/skills?skill_content=<name> →
//   هرمس GET /api/skills/content (مش admin-gated).
// • P1-5 حصيلة الخطورة: رقاقات severity_counts ملونة (حرجة/عالية/
//   متوسطة/منخفضة) + «رأي ثانٍ (Tier-1)» قابل للطي.
// • P1-6 ميتا البحث: رقاقات source_counts + «تم في X ث».
// • P1-7 الاستخدام والمنشأ: «استُخدمت N مرة» + شارة (مدمجة/من
//   المعرض/موكيل) على صفوف الكتالوج — مش بيتشالوا في normSkill.
// • P2-8 تصنيفات + ترتيب: رقاقات أفقية (الكل + بدون تصنيف) وترتيب
//   الاسم/الأكثر استخدامًا (من جهة العميل).
// • P2-9 تفعيل/إيقاف (أدمن بس): PUT /api/skills/toggle عبر
//   usePlatformAction — تحديث متفائل + ردّ صادق عند الفشل.
// • P2-10 حوار تفاصيل موحّد: تبويبان «اقرأ SKILL.md» / «فحص
//   الأمان» + شارة الثقة + المستودع رابط خارجي.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ChevronDown, Download, ExternalLink, Eye, FileText, GraduationCap, Loader2,
  PackageCheck, Search, ShieldCheck, Sparkles, Trash2, X,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import {
  PageFrame, RefreshBtn, SectionCard, NumOrUnavailable, DataRow,
  PreviewNote, PageSkeleton, EmptyState, ErrorBanner,
  usePlatformData, usePlatformAction,
} from "./page-kit";
import { useAgentTools, AgentToolsSection } from "./agent-tools";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { rankedSearch } from "@/lib/selena/skill-match";

// ─── الأشكال (مرآة مسار /selena/api/skills) ───────────────────────
interface SkillItem {
  id?: string;
  name: string;
  description?: string;
  category?: string;
  enabled?: boolean;
  mine?: boolean;
  trigger?: string;
  /** PARITY-B4 (P1-7): مرات الاستخدام الفعلية من هرمس */
  usage?: number;
  /** PARITY-B4 (P1-7): المنشأ — مدمجة/من المعرض/موكيل */
  provenance?: "hub" | "bundled" | "agent";
}

interface SkillsStats { total: number | null; active: number | null; userTaught: number | null }

/** PARITY-B4 (P0-3): ميتا الدفعة — أساس «حمّل المزيد» الصادق */
interface SkillsBatch { offset: number; count: number; limit: number; hasMore: boolean }

interface SkillsPayload {
  preview?: boolean;
  fallback?: boolean;
  skills?: SkillItem[];
  stats?: SkillsStats;
  batch?: SkillsBatch;
  /** جسم خطأ المسار المحلي (مش موجود في الرد الناجح) */
  error?: { code?: number; message?: string };
}

const arNum = (n: number): string => n.toLocaleString("ar-EG");

/** تنسيق طابع زمني لآخر تحديث ناجح */
const arTime = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
};

// حجم الدفعة الواحدة من الكتالوج (حد الـgateway الأصلي)
const BATCH = 300;

// شارات التصنيف — ألوان ضمن عائلة الثيم (بدون أزرق/إنديجو)
const CATEGORY_CLS: Record<string, string> = {
  "تعليم": "bg-teal-400/15 text-teal-300",
  "معلومات": "bg-cyan-400/15 text-cyan-300",
  "تقنية": "bg-violet-400/15 text-violet-300",
  "تحليلي": "bg-amber-400/15 text-amber-300",
  "كتابة": "bg-rose-400/15 text-rose-300",
  "وسائط": "bg-fuchsia-400/15 text-fuchsia-300",
  "لغوي": "bg-emerald-400/15 text-emerald-300",
  "سيلينا": "bg-emerald-400/15 text-emerald-300",
};
const catCls = (c?: string) => (c ? (CATEGORY_CLS[c] ?? "bg-white/10 text-sl-dim") : "bg-white/10 text-sl-dim");

// PARITY-B4 (P1-7): المنشأ → تسمية + لون عربي
const PROV_AR: Record<string, string> = {
  bundled: "مدمجة",
  hub: "من المعرض",
  agent: "موكيل",
};
const PROV_CLS: Record<string, string> = {
  bundled: "bg-white/10 text-sl-dim",
  hub: "bg-violet-400/15 text-violet-300",
  agent: "bg-teal-400/15 text-teal-300",
};

// ─── تحصين ردود المسار المحلي (شكل الباك-إند مش مضمون) ───────────
function guardSkills(d: SkillsPayload | null): SkillItem[] {
  const raw = d?.skills;
  const list = Array.isArray(raw) ? raw : [];
  return list.filter(
    (s): s is SkillItem =>
      Boolean(s) && typeof s === "object" && typeof (s as SkillItem).name === "string" && Boolean((s as SkillItem).name.trim())
  );
}

function guardBatch(d: SkillsPayload | null): SkillsBatch | null {
  const b = d?.batch;
  if (!b || typeof b !== "object") return null;
  const offset = typeof b.offset === "number" && Number.isFinite(b.offset) ? b.offset : null;
  const count = typeof b.count === "number" && Number.isFinite(b.count) ? b.count : null;
  if (offset == null || count == null) return null;
  return {
    offset,
    count,
    limit: typeof b.limit === "number" && Number.isFinite(b.limit) ? b.limit : BATCH,
    hasMore: b.hasMore === true,
  };
}

function normStats(d: SkillsPayload | null): SkillsStats | null {
  const s = d?.stats;
  if (!s || typeof s !== "object") return null;
  const num = (v: unknown): number | null =>
    typeof v === "number" && Number.isFinite(v) ? v : null;
  if (!d || d.fallback) return { total: null, active: null, userTaught: num(s.userTaught) };
  return { total: num(s.total), active: num(s.active), userTaught: num(s.userTaught) };
}

const skillKey = (s: SkillItem): string => s.name.trim().toLowerCase();

/** دمج دفعة جديدة في المعروض (مفتاح = الاسم) — بدون تكرار */
function mergeSkills(prev: SkillItem[], incoming: SkillItem[]): SkillItem[] {
  if (incoming.length === 0) return prev;
  const byKey = new Map(prev.map((s) => [skillKey(s), s]));
  for (const s of incoming) {
    if (!byKey.has(skillKey(s))) byKey.set(skillKey(s), s);
  }
  return [...byKey.values()];
}

// ─── صف كتالوج (P1-7 + P1-4 + P2-9) ──────────────────────────────
function SkillRow({
  s, onDelete, deleting, onToggle, toggling, onView,
}: {
  s: SkillItem;
  onDelete?: (s: SkillItem) => void;
  deleting?: boolean;
  onToggle?: (s: SkillItem) => void;
  toggling?: boolean;
  onView?: (s: SkillItem) => void;
}) {
  const enabled = s.enabled !== false;
  const prov = s.provenance ? PROV_AR[s.provenance] : null;
  const provCls = s.provenance ? PROV_CLS[s.provenance] : null;
  return (
    <div className="flex items-start justify-between gap-3 border-b border-sl-line/60 py-3 last:border-0">
      <div className="flex min-w-0 items-start gap-3">
        <span aria-hidden="true" className="mt-0.5 text-xl leading-none">
          {s.mine ? "🎓" : "🎯"}
        </span>
        <div className="min-w-0">
          <p dir="auto" className="text-sm font-extrabold text-sl-ink">{s.name}</p>
          {s.description ? (
            <p dir="auto" className="mt-0.5 break-words text-xs leading-5 text-sl-dim">{s.description}</p>
          ) : null}
          {s.mine && s.trigger ? (
            <p dir="auto" className="mt-1 break-words rounded-lg bg-white/5 px-2 py-1 text-[11px] leading-4 text-sl-dim">
              تنشغل لما تقول: <span className="font-bold text-sl-ink">{s.trigger}</span>
            </p>
          ) : null}
          {/* PARITY-B4 (P1-7): الاستخدام + المنشأ — من هرمس زي ما هو */}
          {typeof s.usage === "number" && s.usage > 0 ? (
            <p className="mt-1 text-[10px] font-semibold text-sl-dim tabular-nums">
              استُخدمت {arNum(s.usage)} مرة
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {s.mine ? (
            <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
              علّمتها أنت
            </span>
          ) : null}
          {s.category ? (
            <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", catCls(s.category))}>
              {s.category}
            </span>
          ) : null}
          {!s.mine && prov && provCls ? (
            <span className={cn("rounded-full px-2.5 py-0.5 text-[10px] font-bold", provCls)}>
              {prov}
            </span>
          ) : null}
          {!onToggle ? (
            // V2-BUILD: لغير الأدمن المفتاح يعرض حالة قراءة فقط — لا يبدو
            // قابلًا للنقر (التفعيل/الإيقاف إجراء أدمن في هرمس نفسه).
            <span
              role="img"
              aria-label={enabled ? "مهارة مفعّلة (قراءة فقط)" : "مهارة متوقفة (قراءة فقط)"}
              title="حالة المهارة — التفعيل/الإيقاف للأدمن بس"
              className={cn(
                "relative h-7 w-12 shrink-0 rounded-full border",
                enabled ? "border-emerald-400/40 bg-emerald-400/25" : "border-sl-line bg-white/10"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-1/2 size-5 -translate-y-1/2 rounded-full bg-white/70",
                  enabled ? "start-6" : "start-1"
                )}
              />
            </span>
          ) : (
            // PARITY-B4 (P2-9): مفتاح تفعيل/إيقاف — أدمن بس (الصفحة
            // بتمرره للمشرفين فقط؛ هرمس بيتحقق من الإدارة كمان)
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={`${enabled ? "إيقاف" : "تفعيل"} مهارة ${s.name}`}
              title={enabled ? "فعّالة — اضغط للإيقاف (للمشرفين)" : "متوقفة — اضغط للتفعيل (للمشرفين)"}
              onClick={() => onToggle(s)}
              disabled={toggling}
              className={cn(
                "relative h-7 w-12 shrink-0 rounded-full border transition-colors disabled:opacity-50",
                enabled ? "border-emerald-400/40 bg-emerald-400/25" : "border-sl-line bg-white/10"
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-1/2 size-5 -translate-y-1/2 rounded-full bg-white transition-all",
                  enabled ? "start-6" : "start-1"
                )}
              />
              {toggling ? (
                <Loader2 className="absolute inset-0 m-auto h-3.5 w-3.5 animate-spin text-sl-ink" aria-hidden="true" />
              ) : null}
            </button>
          )}
          {!onToggle ? (
            <span className={cn(
              "rounded-full px-2.5 py-0.5 text-[11px] font-bold",
              enabled ? "bg-emerald-400/15 text-emerald-300" : "bg-amber-400/15 text-amber-300"
            )}>
              {enabled ? "فعّالة (قراءة فقط)" : "متوقفة (قراءة فقط)"}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          {onView ? (
            <button
              type="button"
              onClick={() => onView(s)}
              aria-label={`عرض ملف SKILL.md لمهارة ${s.name}`}
              title="عرض SKILL.md (محتوى المهارة من هرمس)"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
          {s.mine && onDelete ? (
            <button
              type="button"
              onClick={() => onDelete(s)}
              disabled={deleting}
              aria-label={`حذف مهارة ${s.name} اللي علّمتها`}
              title="حذف مهارتك"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-red-400/30 text-red-300 transition-colors hover:bg-red-400/10 focus-visible:outline-2 focus-visible:outline-red-400 disabled:opacity-50"
            >
              {deleting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ─── رقاقة تصنيف (P2-8) ───────────────────────────────────────────
function CategoryChip({
  label, count, active, onClick,
}: {
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-xs font-bold transition-colors",
        active
          ? "border-violet-400/50 bg-violet-400/15 text-violet-200"
          : "border-sl-line text-sl-dim hover:bg-white/5 hover:text-sl-ink"
      )}
    >
      <span>{label}</span>
      {typeof count === "number" ? (
        <span className="text-[10px] font-bold tabular-nums opacity-70">({arNum(count)})</span>
      ) : null}
    </button>
  );
}

// ─── PARITY-B4 (P1-4): عارض SKILL.md لمهارة مثبتة ─────────────────
// جلب حقيقي عبر الممرّ المحلي GET /selena/api/skills?skill_content=
// <name> → هرمس GET /api/skills/content (كل المستخدمين). 404 →
// «المهارة دي ملهاش SKILL.md» بأمانة — ممنوع أي تمثيل.
function SkillContentDialog({
  skill, onOpenChange,
}: {
  skill: SkillItem;
  onOpenChange: (open: boolean) => void;
}) {
  const [state, setState] = useState<{ loading: boolean; error: string | null; content: string; path: string }>({
    loading: true,
    error: null,
    content: "",
    path: "",
  });
  const [tick, setTick] = useState(0);

  // إعادة المحاولة بترجّع حالة التحميل من متجر الحدث (مش داخل
  // الـeffect — عشان lint الـset-state-in-effect)؛ الجلب نفسه
  // كل الـsetState بتاعته بعد await (نفس نمط agent-tools.tsx).
  const retry = () => {
    setState({ loading: true, error: null, content: "", path: "" });
    setTick((t) => t + 1);
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(
          `/selena/api/skills?skill_content=${encodeURIComponent(skill.name)}`,
          { cache: "no-store", credentials: "include" }
        );
        const d = (await res.json().catch(() => ({}))) as {
          name?: string;
          content?: string;
          path?: string;
          preview?: boolean;
          error?: { code?: number; message?: string };
        };
        if (!alive) return;
        if (!res.ok || d.error) {
          setState({
            loading: false,
            error: d.error?.message ?? `النداء رجع ${res.status}`,
            content: "",
            path: "",
          });
          return;
        }
        setState({
          loading: false,
          error: null,
          content: typeof d.content === "string" ? d.content : "",
          path: typeof d.path === "string" ? d.path : "",
        });
      } catch (err) {
        if (!alive) return;
        setState({
          loading: false,
          error: (err as Error).message ?? "فشل النداء",
          content: "",
          path: "",
        });
      }
    })();
    return () => {
      alive = false;
    };
  }, [skill.name, tick]);

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="gap-3 rounded-2xl border-sl-line bg-sl-surface p-4 text-sl-ink sm:max-w-2xl sm:p-5"
      >
        <DialogHeader className="text-start">
          <div className="flex items-start justify-between gap-2">
            <DialogTitle dir="auto" className="text-base font-extrabold text-sl-ink">
              👁 محتوى المهارة: {skill.name}
            </DialogTitle>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="إغلاق عارض محتوى المهارة"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <DialogDescription className="text-xs leading-5 text-sl-dim">
            ملف SKILL.md زي ما هرمس مخزّنه — التعليمات اللي الوكيل بيقراها فعلاً.
          </DialogDescription>
        </DialogHeader>

        {state.loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-sl-dim">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            بيجيب SKILL.md من هرمس…
          </div>
        ) : state.error ? (
          <div className="flex flex-col items-start gap-3">
            <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs font-semibold leading-6 text-red-200">
              {state.error}
            </p>
            <button
              type="button"
              onClick={retry}
              className="h-11 rounded-xl border border-sl-line px-4 text-xs font-bold text-sl-dim transition-colors hover:bg-white/5"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : state.content ? (
          <div className="flex flex-col gap-3">
            <pre
              dir="auto"
              className="slim-scroll max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-black/40 p-3 font-mono text-[11px] leading-5 text-sl-ink"
            >
              {state.content}
            </pre>
            {state.path ? (
              <DataRow
                label="مكان الملف"
                value={<span dir="ltr" className="break-all font-mono text-[11px]">{state.path}</span>}
              />
            ) : null}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-sl-line p-4 text-xs leading-6 text-sl-dim">
            المهارة دي ملهاش SKILL.md.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ─── نموذج تعليم مهارة ────────────────────────────────────────────
interface TeachForm { name: string; trigger: string; instructions: string; example: string }
const EMPTY_FORM: TeachForm = { name: "", trigger: "", instructions: "", example: "" };

function TeachSkillDialog({
  open, onOpenChange, onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [form, setForm] = useState<TeachForm>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm(EMPTY_FORM);
      setFormError(null);
      setSubmitting(false);
    }
  }, [open]);

  const set = <K extends keyof TeachForm>(key: K, value: TeachForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const submit = async () => {
    if (submitting) return;
    setFormError(null);
    const name = form.name.trim();
    const instructions = form.instructions.trim();
    if (name.length < 2 || name.length > 80) {
      setFormError("اسم المهارة لازم من ٢ لـ٨٠ حرف");
      return;
    }
    if (instructions.length < 20) {
      setFormError("التعليمات قصيرة — اكتب ٢٠ حرف ع الأقل توضّح بالظبط شو سيلينا تعمل");
      return;
    }

    setSubmitting(true);
    try {
      // المسار المحلي هو اللي بيؤلف SKILL.md وبيبعت لعقد هرمس
      // { name, content, category } — إحنا بنبعت حقول النموذج زي ما هي
      const res = await fetch("/selena/api/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          trigger: form.trigger.trim(),
          instructions,
          example: form.example.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        messageAr?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.ok) {
        setFormError(data.error?.message ?? "تعذر تعليم المهارة — جرّب تاني");
        return;
      }
      toast({ title: "سيلينا اتعلمت مهارة جديدة 🎓", description: "مهارتك اتسجلت في الكتالوج — جرّبها في دور هرمس (وضع الشغل) بذكر اسمها، لأن مهارات المستخدم لا تُحقن في محرك سيلينا المحلي ولا تُستدعى من هنا مباشرة." });
      onOpenChange(false);
      onDone();
    } catch {
      setFormError("مش قادر أوصل للسيرفر — بص على الاتصال وجرّب تاني");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="gap-3 rounded-2xl border-sl-line bg-sl-surface p-4 text-sl-ink sm:max-w-lg sm:p-5"
      >
        <DialogHeader className="text-start">
          <div className="flex items-start justify-between gap-2">
            <DialogTitle className="text-base font-extrabold text-sl-ink">
              🎓 علّم سيلينا مهارة
            </DialogTitle>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="إغلاق نموذج تعليم المهارة"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <DialogDescription className="text-xs leading-5 text-sl-dim">
            اكتب مين شغّال المهارة + شو تعمل بالظبط — سيلينا بتحفظها وتشغّلها لما تطلبها.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="skill-name" className="text-xs font-bold text-sl-dim">اسم المهارة</label>
            <Input
              id="skill-name"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              placeholder="مثال: تلخيص محاضرات الفيزياء بأسئلة"
              aria-label="اسم المهارة"
              className="h-11 bg-sl-bg text-sm"
              maxLength={80}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="skill-trigger" className="text-xs font-bold text-sl-dim">
              المُطلِق / الكلمات المفتاحية — متى تنشغل؟
            </label>
            <Input
              id="skill-trigger"
              value={form.trigger}
              onChange={(e) => set("trigger", e.target.value)}
              placeholder="«لخّصلي المحاضرة دي» — «اعملي ملخص فيزياء»"
              aria-label="الكلمات المفتاحية اللي تنشغل المهارة عندها"
              className="h-11 bg-sl-bg text-sm"
              maxLength={200}
            />
            <p className="text-[11px] text-sl-dim">اختياري بس بيساعد سيلينا تعرف متى تستخدمها.</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="skill-instructions" className="text-xs font-bold text-sl-dim">
              التعليمات — شو تعمل سيلينا بالظبط؟
            </label>
            <Textarea
              id="skill-instructions"
              value={form.instructions}
              onChange={(e) => set("instructions", e.target.value)}
              placeholder="مثال: اقرا المحاضرة المرفقة، قسّمها ٥ محاور، لخّص كل محور في ٣ نقاط، واختم بـ١٠ أسئلة مراجعة بإجاباتها المختصرة."
              aria-label="تعليمات المهارة"
              className="min-h-28 bg-sl-bg text-sm leading-6"
              maxLength={4000}
            />
            <p className="text-[11px] text-sl-dim">
              الحد الأدنى ٢٠ حرف — عشان تكون مهارة حقيقية مش كلمة.{" "}
              <span className="tabular-nums">{form.instructions.trim().length}</span> حرف لحد دلوقتي.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="skill-example" className="text-xs font-bold text-sl-dim">
              مثال — اختياري
            </label>
            <Input
              id="skill-example"
              value={form.example}
              onChange={(e) => set("example", e.target.value)}
              placeholder="«لخّصلي محاضرة الكهرومغناطيسية دي في صفحة»"
              aria-label="مثال على طلب يشغّل المهارة"
              className="h-11 bg-sl-bg text-sm"
              maxLength={600}
            />
          </div>

          {formError ? (
            <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-xs font-semibold text-red-200">
              {formError}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="إلغاء تعليم المهارة"
              className="h-11 rounded-xl border border-sl-line px-4 text-sm font-bold text-sl-dim transition-colors hover:bg-white/5"
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={submitting}
              aria-label="إرسال المهارة الجديدة لسيلينا"
              className="flex h-11 items-center gap-1.5 rounded-xl px-4 text-sm font-extrabold text-white transition-opacity hover:opacity-90 disabled:opacity-50 sl-grad-bg"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <GraduationCap className="h-4 w-4" aria-hidden="true" />
              )}
              {submitting ? "بتتعلّم…" : "علّمها لسيلينا"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── معرض المهارات (Hub) — V36-1 + PARITY-B4 ─────────────────────
// الأشكال دي مرآة ردود هرمس الحقيقية (skills hub router) — تحصين
// كامل ضد أي شكل: كل حقل اختياري وكل قايمة بتتفلتر قبل العرض.
interface HubResult {
  name: string;
  identifier: string;
  description?: string;
  source?: string;
  trust_level?: string;
  repo?: string | null;
  tags?: string[];
  installed?: boolean;
}

interface HubInstalledEntry { name?: string | null; trust_level?: string | null; scan_verdict?: string | null }

interface HubSearchPayload {
  results?: HubResult[];
  source_counts?: Record<string, number>;
  timed_out?: string[];
  installed?: Record<string, HubInstalledEntry>;
}

interface HubSourceItem {
  id: string;
  label?: string;
  rate_limited?: boolean;
  available?: boolean;
}

// PARITY-B4 (P0-2): sources بيرجّع featured (الأكثر شعبية من فهرس
// هرمس — بيعمّر لسان الهبوط قبل أي بحث) + installed (identifier →
// مدخل المهارة المثبتة) عشان شارات «مثبّتة» تشتغل قبل البحث.
interface HubSourcesPayload {
  sources?: HubSourceItem[];
  index_available?: boolean;
  featured?: HubResult[];
  installed?: Record<string, HubInstalledEntry>;
}

interface HubPreviewPayload {
  name?: string;
  description?: string;
  source?: string;
  identifier?: string;
  trust_level?: string;
  repo?: string | null;
  tags?: string[];
  skill_md?: string;
  files?: string[];
}

interface HubScanFinding {
  severity?: string;
  category?: string;
  file?: string;
  line?: number;
  description?: string;
  message?: string;
}

// PARITY-B4 (P1-5): ملاحظات Tier-1 (الماسح الاستشاري الاختياري)
interface HubTier1Finding {
  check?: string;
  validator?: string;
  severity?: string;
  message?: string;
  file?: string;
  line?: number;
}

interface HubScanPayload {
  name?: string;
  identifier?: string;
  source?: string;
  trust_level?: string;
  verdict?: string;
  summary?: string;
  policy?: string;
  policy_reason?: string;
  findings?: HubScanFinding[];
  severity_counts?: Record<string, number>;
  tier1?: { passed?: boolean; incomplete_checks?: unknown; findings?: HubTier1Finding[] } | null;
}

/** مستوى الثقة → شارة عربية (عائلة ألوان الثيم — بدون أزرق) */
function trustVisual(level: string | undefined): { ar: string; cls: string } | null {
  if (!level) return null;
  const l = level.toLowerCase();
  if (l === "trusted") return { ar: "موثوقة", cls: "bg-emerald-400/15 text-emerald-300" };
  if (l === "builtin") return { ar: "مدمجة", cls: "bg-white/10 text-sl-dim" };
  if (l === "community") return { ar: "مجتمعية", cls: "bg-amber-400/15 text-amber-300" };
  return { ar: level, cls: "bg-white/10 text-sl-dim" };
}

/** حكم الفحص الأمني → شارة ملونة (آمنة/تحذير/خطرة) */
function verdictVisual(verdict: string): { ar: string; cls: string } {
  const v = verdict.toLowerCase();
  if (v.includes("safe") || v.includes("pass") || v.includes("ok")) {
    return { ar: "آمنة", cls: "bg-emerald-400/15 text-emerald-300" };
  }
  if (v.includes("caution") || v.includes("warn")) {
    return { ar: "تحذير", cls: "bg-amber-400/15 text-amber-300" };
  }
  if (v.includes("danger") || v.includes("block") || v.includes("fail")) {
    return { ar: "خطرة", cls: "bg-red-400/15 text-red-300" };
  }
  return { ar: verdict || "غير معروف", cls: "bg-white/10 text-sl-dim" };
}

/** سياسة التثبيت → شارة ملونة */
function policyVisual(policy: string): { ar: string; cls: string } {
  const p = policy.toLowerCase();
  if (p === "allow") return { ar: "مسموح بالتثبيت", cls: "bg-emerald-400/15 text-emerald-300" };
  if (p === "ask") return { ar: "يتطلب تأكيدًا", cls: "bg-amber-400/15 text-amber-300" };
  if (p === "block") return { ar: "التثبيت ممنوع", cls: "bg-red-400/15 text-red-300" };
  return { ar: policy || "—", cls: "bg-white/10 text-sl-dim" };
}

// PARITY-B4 (P1-5): ألوان الخطورة — حرجة أحمر، عالية برتقالي،
// متوسطة كهرمان، منخفضة رمادي (بدون أزرق).
const SEVERITY_CHIP: Record<string, string> = {
  critical: "bg-red-400/15 text-red-300",
  high: "bg-orange-400/15 text-orange-300",
  medium: "bg-amber-400/15 text-amber-300",
  low: "bg-slate-400/15 text-slate-300",
};
const SEVERITY_AR: Record<string, string> = {
  critical: "حرجة",
  high: "عالية",
  medium: "متوسطة",
  low: "منخفضة",
};
function severityChipCls(sev: string): string {
  return SEVERITY_CHIP[sev.toLowerCase()] ?? "bg-white/10 text-sl-dim";
}
function severityAr(sev: string): string {
  return SEVERITY_AR[sev.toLowerCase()] ?? sev;
}

// ─── جسم حوار المعاينة (يتركب لما الحوار يفتح — جلب حقيقي) ──────
function HubPreviewBody({ identifier }: { identifier: string }) {
  const { data, loading, error, preview, refresh } = usePlatformData<HubPreviewPayload>(
    "dashboard",
    `/api/skills/hub/preview?identifier=${encodeURIComponent(identifier)}`,
    "GET"
  );

  if (loading) return <PageSkeleton rows={4} />;
  if (error) return <ErrorBanner error={`تعذر جلب المعاينة من هرمس: ${error}`} onRetry={refresh} />;

  const rawFiles = data?.files;
  const files = Array.isArray(rawFiles) ? rawFiles.filter((f): f is string => typeof f === "string") : [];
  const rawTags = data?.tags;
  const tags = Array.isArray(rawTags) ? rawTags.filter((t): t is string => typeof t === "string") : [];
  const skillMd = typeof data?.skill_md === "string" ? data.skill_md : "";
  const trust = trustVisual(data?.trust_level);

  return (
    <div className="flex flex-col gap-3">
      <PreviewNote show={preview} />
      {typeof data?.description === "string" && data.description ? (
        <p dir="auto" className="text-xs leading-6 text-sl-dim">{data.description}</p>
      ) : null}

      <div className="rounded-xl border border-sl-line/60">
        <DataRow label="المصدر" value={<span dir="ltr" className="font-mono text-xs">{data?.source ?? "—"}</span>} />
        {trust ? (
          <DataRow label="مستوى الثقة" value={<span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", trust.cls)}>{trust.ar}</span>} />
        ) : null}
        {typeof data?.repo === "string" && data.repo ? (
          <DataRow label="المستودع" value={<span dir="ltr" className="break-all font-mono text-xs">{data.repo}</span>} />
        ) : null}
      </div>

      {tags.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <span key={t} dir="ltr" className="rounded-full border border-sl-line px-2 py-0.5 text-[10px] text-sl-dim">#{t}</span>
          ))}
        </div>
      ) : null}

      <div>
        <p className="mb-1.5 text-xs font-bold text-sl-dim">ملف SKILL.md</p>
        {skillMd ? (
          <pre
            dir="auto"
            className="slim-scroll max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-black/40 p-3 font-mono text-[11px] leading-5 text-sl-ink"
          >
            {skillMd}
          </pre>
        ) : (
          <p className="rounded-xl border border-dashed border-sl-line p-3 text-xs text-sl-dim">
            ملف SKILL.md مش موجود في رد الباك-إند.
          </p>
        )}
      </div>

      <div>
        <p className="mb-1.5 text-xs font-bold text-sl-dim">
          ملفات الحزمة <span className="tabular-nums">({arNum(files.length)})</span>
        </p>
        {files.length > 0 ? (
          <ul className="slim-scroll max-h-48 overflow-y-auto rounded-xl bg-black/40 p-3">
            {files.map((f) => (
              <li key={f} dir="ltr" className="break-all font-mono text-[10px] leading-5 text-sl-dim">{f}</li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-sl-dim">مفيش ملفات مرفقة في الرد.</p>
        )}
      </div>
    </div>
  );
}

// ─── جسم حوار الفحص الأمني (جلب حقيقي — ممنوع التمثيل) ───────────
// PARITY-B4 (P1-5): + حصيلة الخطورة الملونة + «رأي ثانٍ (Tier-1)»
function HubScanBody({ identifier }: { identifier: string }) {
  const { data, loading, error, preview, refresh } = usePlatformData<HubScanPayload>(
    "dashboard",
    `/api/skills/hub/scan?identifier=${encodeURIComponent(identifier)}`,
    "GET"
  );

  if (loading) return <PageSkeleton rows={3} />;
  if (error) return <ErrorBanner error={`تعذر فحص الأمان: ${error}`} onRetry={refresh} />;

  const verdict = verdictVisual(typeof data?.verdict === "string" ? data.verdict : "");
  const policy = policyVisual(typeof data?.policy === "string" ? data.policy : "");
  const rawFindings = data?.findings;
  const findings = (Array.isArray(rawFindings) ? rawFindings : []).filter(
    (f): f is HubScanFinding => Boolean(f) && typeof f === "object"
  );

  // حصيلة الخطورة: من severity_counts لو موجودة، وإلا بتتستنتج من
  // الملاحظات نفسها (حساب صادق من نفس البيانات — مش رقم مُختلق)
  const sevCounts = new Map<string, number>();
  const rawCounts = data?.severity_counts;
  if (rawCounts && typeof rawCounts === "object" && !Array.isArray(rawCounts)) {
    for (const [k, v] of Object.entries(rawCounts)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) sevCounts.set(k.toLowerCase(), v);
    }
  }
  if (sevCounts.size === 0) {
    for (const f of findings) {
      if (typeof f.severity === "string" && f.severity) {
        const k = f.severity.toLowerCase();
        sevCounts.set(k, (sevCounts.get(k) ?? 0) + 1);
      }
    }
  }
  const sevOrder = ["critical", "high", "medium", "low"] as const;
  const sevEntries = sevOrder
    .map((sev) => ({ sev, n: sevCounts.get(sev) ?? 0 }))
    .filter(({ n }) => n > 0);

  // رأي ثانٍ (Tier-1) — الماسح الاستشاري الاختياري: tier1 = null
  // لما المشّاح مش منصّب/مش مفعّل (نفس أمانة الـCLI)
  const tier1Raw = data?.tier1;
  const tier1 =
    tier1Raw && typeof tier1Raw === "object" && !Array.isArray(tier1Raw) ? tier1Raw : null;
  const tier1Findings = (Array.isArray(tier1?.findings) ? tier1?.findings : []).filter(
    (f): f is HubTier1Finding => Boolean(f) && typeof f === "object"
  );

  return (
    <div className="flex flex-col gap-3">
      <PreviewNote show={preview} />

      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-full px-3 py-1 text-xs font-extrabold", verdict.cls)}>{verdict.ar}</span>
        <span className={cn("rounded-full px-3 py-1 text-xs font-bold", policy.cls)}>{policy.ar}</span>
      </div>

      {typeof data?.summary === "string" && data.summary ? (
        <p dir="auto" className="text-xs leading-6 text-sl-dim">{data.summary}</p>
      ) : null}

      {/* حصيلة الخطورة — رقاقات ملونة فوق الملاحظات */}
      {sevEntries.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {sevEntries.map(({ sev, n }) => (
            <span key={sev} className={cn("rounded-full px-2.5 py-0.5 text-[10px] font-bold tabular-nums", severityChipCls(sev))}>
              {severityAr(sev)}: {arNum(n)}
            </span>
          ))}
        </div>
      ) : findings.length === 0 ? (
        <p className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-xs font-bold text-emerald-200">
          الفحص عدّى من غير ملاحظات أمنية.
        </p>
      ) : null}

      {typeof data?.policy_reason === "string" && data.policy_reason ? (
        <p dir="auto" className="rounded-xl bg-white/5 px-3 py-2 text-[11px] leading-5 text-sl-dim">
          سياسة التثبيت: {data.policy_reason}
        </p>
      ) : null}

      <div>
        <p className="mb-1.5 text-xs font-bold text-sl-dim">
          الملاحظات الأمنية <span className="tabular-nums">({arNum(findings.length)})</span>
        </p>
        {findings.length === 0 ? (
          sevEntries.length > 0 ? (
            <p className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-xs font-bold text-emerald-200">
              الفحص عدّى من غير ملاحظات مفصّلة.
            </p>
          ) : null
        ) : (
          <ul className="slim-scroll flex max-h-96 flex-col gap-2 overflow-y-auto pe-1">
            {findings.map((f, i) => {
              const sev = typeof f.severity === "string" ? f.severity : "";
              const msg =
                typeof f.description === "string" && f.description
                  ? f.description
                  : typeof f.message === "string" && f.message
                    ? f.message
                    : "";
              return (
                <li key={`${typeof f.file === "string" ? f.file : "finding"}-${i}`} className="rounded-xl border border-sl-line/60 p-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={cn("rounded-full px-2.5 py-0.5 text-[10px] font-bold", severityChipCls(sev))}>
                      {sev ? severityAr(sev) : "ملاحظة"}
                    </span>
                    {typeof f.category === "string" && f.category ? (
                      <span dir="ltr" className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-sl-dim">{f.category}</span>
                    ) : null}
                    {typeof f.file === "string" && f.file ? (
                      <span dir="ltr" className="break-all font-mono text-[10px] text-sl-dim">
                        {f.file}{typeof f.line === "number" ? `:${f.line}` : ""}
                      </span>
                    ) : null}
                  </div>
                  {msg ? <p dir="auto" className="mt-1.5 break-words text-[11px] leading-5 text-sl-ink">{msg}</p> : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* رأي ثانٍ (Tier-1) — قابل للطي */}
      {tier1 ? (
        <details className="rounded-xl border border-sl-line/60 p-3">
          <summary className="cursor-pointer text-xs font-bold text-sl-dim">
            رأي ثانٍ (Tier-1)
            {tier1Findings.length > 0
              ? ` — ${arNum(tier1Findings.length)} ملاحظة`
              : tier1.passed === true
                ? " — عدّى من غير ملاحظات"
                : ""}
          </summary>
          <div className="mt-2">
            {tier1Findings.length === 0 ? (
              <p className="text-[11px] leading-5 text-sl-dim">
                الماسح الاستشاري Tier-1 كمّل فحصه من غير ملاحظات مسجّلة.
              </p>
            ) : (
              <ul className="slim-scroll flex max-h-64 flex-col gap-2 overflow-y-auto pe-1">
                {tier1Findings.map((f, i) => {
                  const sev = typeof f.severity === "string" ? f.severity : "";
                  return (
                    <li key={`${typeof f.check === "string" ? f.check : "t1"}-${i}`} className="rounded-xl border border-sl-line/60 p-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {sev ? (
                          <span className={cn("rounded-full px-2.5 py-0.5 text-[10px] font-bold", severityChipCls(sev))}>
                            {severityAr(sev)}
                          </span>
                        ) : null}
                        {typeof f.check === "string" && f.check ? (
                          <span dir="ltr" className="font-mono text-[10px] text-sl-dim">{f.check}</span>
                        ) : null}
                        {typeof f.validator === "string" && f.validator ? (
                          <span dir="ltr" className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-sl-dim">{f.validator}</span>
                        ) : null}
                        {typeof f.file === "string" && f.file ? (
                          <span dir="ltr" className="break-all font-mono text-[10px] text-sl-dim">
                            {f.file}{typeof f.line === "number" ? `:${f.line}` : ""}
                          </span>
                        ) : null}
                      </div>
                      {typeof f.message === "string" && f.message ? (
                        <p dir="auto" className="mt-1 break-words text-[11px] leading-5 text-sl-ink">{f.message}</p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </details>
      ) : null}
    </div>
  );
}

// ─── PARITY-B4 (P2-10): حوار التفاصيل الموحّد ─────────────────────
// تبويبان: «اقرأ SKILL.md» (معاينة حقيقية) و«فحص الأمان» (فحص عند
// الطلب) + شارة الثقة + المستودع رابط خارجي (target=_blank
// rel=noreferrer) + أزرار التثبيت/الإزالة للمشرفين.
function HubDetailDialog({
  skill, initialTab, installed, installedName, isAdmin, busy, onOpenChange, onInstall, onUninstall,
}: {
  skill: HubResult;
  initialTab: "readme" | "scan";
  installed: boolean;
  installedName: string;
  isAdmin: boolean;
  busy: string | null;
  onOpenChange: (open: boolean) => void;
  onInstall: () => void;
  onUninstall: () => void;
}) {
  const [tab, setTab] = useState<("readme" | "scan")>(initialTab);
  // scanSeen: أول ما يدخل تبويب الفحص يفضل محمّل — التنقل بين
  // التبويبات بعد كده مش بيعيد الفحص من الصفر. الحوار بيتعمل mount
  // من جديد لكل مهارة (key={identifier} عند الأب) فالتهيئة من
  // initialTab كفاية — مفيش reset جوه effect.
  const [scanSeen, setScanSeen] = useState<boolean>(initialTab === "scan");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const trust = trustVisual(skill.trust_level);
  const installBusy = busy === `hub-install-${skill.identifier}`;
  const removeBusy = busy === `hub-uninstall-${skill.identifier}`;

  const goScan = () => {
    setTab("scan");
    setScanSeen(true);
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="gap-3 rounded-2xl border-sl-line bg-sl-surface p-4 text-sl-ink sm:max-w-2xl sm:p-5"
      >
        <DialogHeader className="text-start">
          <div className="flex items-start justify-between gap-2">
            <DialogTitle dir="auto" className="flex flex-wrap items-center gap-2 text-base font-extrabold text-sl-ink">
              📦 {skill.name}
              {trust ? (
                <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", trust.cls)}>{trust.ar}</span>
              ) : null}
              {skill.source ? (
                <span dir="ltr" className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold text-sl-dim">{skill.source}</span>
              ) : null}
              {installed ? (
                <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">مثبّتة</span>
              ) : null}
            </DialogTitle>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="إغلاق تفاصيل المهارة"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <DialogDescription className="text-xs leading-5 text-sl-dim">
            اقرأ SKILL.md أو افحص الأمان قبل التثبيت — كل حاجة من هرمس مباشرة.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1">
          {skill.description ? (
            <p dir="auto" className="text-xs leading-6 text-sl-dim">{skill.description}</p>
          ) : null}
          <p dir="ltr" className="truncate font-mono text-[10px] text-sl-dim">{skill.identifier}</p>
          {typeof skill.repo === "string" && skill.repo ? (
            <a
              href={`https://github.com/${skill.repo}`}
              target="_blank"
              rel="noreferrer"
              dir="ltr"
              className="inline-flex w-fit items-center gap-1 break-all font-mono text-[11px] text-violet-300 underline decoration-violet-300/40 transition-colors hover:decoration-violet-300"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {skill.repo}
            </a>
          ) : null}
        </div>

        {/* صف التبويبات + أفعال التثبيت (مشرفين) */}
        <div className="flex flex-wrap items-center gap-2 border-y border-sl-line/60 py-2.5">
          <button
            type="button"
            onClick={() => setTab("readme")}
            aria-pressed={tab === "readme"}
            className={cn(
              "flex h-11 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition-colors",
              tab === "readme" ? "bg-white/10 text-sl-ink" : "border border-sl-line text-sl-dim hover:bg-white/5"
            )}
          >
            <FileText className="h-4 w-4" aria-hidden="true" />
            اقرأ SKILL.md
          </button>
          <button
            type="button"
            onClick={goScan}
            aria-pressed={tab === "scan"}
            className={cn(
              "flex h-11 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition-colors",
              tab === "scan" ? "bg-white/10 text-sl-ink" : "border border-sl-line text-sl-dim hover:bg-white/5"
            )}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            فحص الأمان
          </button>

          <div className="ms-auto flex items-center gap-2">
            {isAdmin && !installed ? (
              <button
                type="button"
                onClick={onInstall}
                disabled={installBusy}
                aria-label={`تثبيت مهارة ${skill.name} من المعرض`}
                className="flex h-11 items-center gap-1.5 rounded-xl px-3.5 text-xs font-extrabold text-white transition-opacity hover:opacity-90 disabled:opacity-50 sl-grad-bg"
              >
                {installBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                {installBusy ? "بتتنزّل…" : "تثبيت"}
              </button>
            ) : null}
            {isAdmin && installed ? (
              confirmRemove ? (
                <span className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onUninstall}
                    disabled={removeBusy}
                    aria-label={`تأكيد إزالة مهارة ${installedName}`}
                    className="flex h-11 items-center gap-1.5 rounded-xl border border-red-400/40 bg-red-400/10 px-3.5 text-xs font-bold text-red-200 transition-colors hover:bg-red-400/20 disabled:opacity-50"
                  >
                    {removeBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    )}
                    تأكيد الإزالة
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(false)}
                    aria-label="إلغاء إزالة المهارة"
                    className="h-11 rounded-xl border border-sl-line px-3 text-xs font-bold text-sl-dim transition-colors hover:bg-white/5"
                  >
                    إلغاء
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRemove(true)}
                  aria-label={`إزالة مهارة ${installedName} المثبتة`}
                  className="flex h-11 items-center gap-1.5 rounded-xl border border-red-400/30 px-3.5 text-xs font-bold text-red-300 transition-colors hover:bg-red-400/10"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> إزالة
                </button>
              )
            ) : null}
          </div>
        </div>

        {/* الجسم — المعائة مركّة دايمًا، والفحص أول ما يتطلب */}
        <div className="slim-scroll max-h-[60vh] overflow-y-auto pe-1">
          <div className={tab === "readme" ? "" : "hidden"}>
            <HubPreviewBody identifier={skill.identifier} />
          </div>
          {scanSeen ? (
            <div className={tab === "scan" ? "" : "hidden"}>
              <HubScanBody identifier={skill.identifier} />
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─── كرت نتيجة بحث/مميزة من المعرض ───────────────────────────────
function HubResultCard({
  r, installed, installedName, isAdmin, busy, grid, onPreview, onScan, onInstall, onUninstall,
}: {
  r: HubResult;
  installed: boolean;
  installedName: string;
  isAdmin: boolean;
  busy: string | null;
  grid?: boolean;
  onPreview: () => void;
  onScan: () => void;
  onInstall: () => void;
  onUninstall: () => void;
}) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const trust = trustVisual(r.trust_level);
  const installBusy = busy === `hub-install-${r.identifier}`;
  const removeBusy = busy === `hub-uninstall-${r.identifier}`;

  return (
    <div className={grid ? "rounded-2xl border border-sl-line/60 p-3" : "border-b border-sl-line/60 py-3 last:border-0"}>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <p dir="auto" className="text-sm font-extrabold text-sl-ink">{r.name}</p>
          {r.description ? (
            <p dir="auto" className="mt-0.5 line-clamp-2 break-words text-xs leading-5 text-sl-dim">{r.description}</p>
          ) : null}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {r.source ? (
              <span dir="ltr" className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold text-sl-dim">{r.source}</span>
            ) : null}
            {trust ? (
              <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", trust.cls)}>{trust.ar}</span>
            ) : null}
            {installed ? (
              <span className="rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">مثبّتة</span>
            ) : null}
            {(r.tags ?? []).slice(0, 3).map((t) => (
              <span key={t} dir="ltr" className="rounded-full border border-sl-line px-2 py-0.5 text-[10px] text-sl-dim">#{t}</span>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onPreview}
          aria-label={`معاينة مهارة ${r.name}`}
          className="flex h-11 items-center gap-1.5 rounded-xl border border-sl-line px-3.5 text-xs font-bold text-sl-ink transition-colors hover:bg-white/5"
        >
          <Eye className="h-4 w-4" aria-hidden="true" /> معاينة
        </button>
        <button
          type="button"
          onClick={onScan}
          aria-label={`فحص أمان مهارة ${r.name}`}
          className="flex h-11 items-center gap-1.5 rounded-xl border border-sl-line px-3.5 text-xs font-bold text-sl-ink transition-colors hover:bg-white/5"
        >
          <ShieldCheck className="h-4 w-4" aria-hidden="true" /> فحص الأمان
        </button>

        {isAdmin && !installed ? (
          <button
            type="button"
            onClick={onInstall}
            disabled={installBusy}
            aria-label={`تثبيت مهارة ${r.name} من المعرض`}
            title="تثبيت من معرض هرمس"
            className="flex h-11 items-center gap-1.5 rounded-xl px-3.5 text-xs font-extrabold text-white transition-opacity hover:opacity-90 disabled:opacity-50 sl-grad-bg"
          >
            {installBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
            {installBusy ? "بتتنزّل…" : "تثبيت"}
          </button>
        ) : null}

        {isAdmin && installed ? (
          confirmRemove ? (
            <span className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onUninstall}
                disabled={removeBusy}
                aria-label={`تأكيد إزالة مهارة ${installedName}`}
                className="flex h-11 items-center gap-1.5 rounded-xl border border-red-400/40 bg-red-400/10 px-3.5 text-xs font-bold text-red-200 transition-colors hover:bg-red-400/20 disabled:opacity-50"
              >
                {removeBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                )}
                تأكيد الإزالة
              </button>
              <button
                type="button"
                onClick={() => setConfirmRemove(false)}
                aria-label="إلغاء إزالة المهارة"
                className="h-11 rounded-xl border border-sl-line px-3 text-xs font-bold text-sl-dim transition-colors hover:bg-white/5"
              >
                إلغاء
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmRemove(true)}
              aria-label={`إزالة مهارة ${installedName} المثبتة`}
              title="إزالة من المهارات المثبتة"
              className="flex h-11 items-center gap-1.5 rounded-xl border border-red-400/30 px-3.5 text-xs font-bold text-red-300 transition-colors hover:bg-red-400/10"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" /> إزالة
            </button>
          )
        ) : null}
      </div>
    </div>
  );
}

// ─── قسم معرض المهارات (Hub) ─────────────────────────────────────
function SkillsHubSection() {
  const user = useSelena((s) => s.user);
  const isAdmin = user?.role === "admin" || user?.role === "superadmin";

  // المصادر المتوصلة بالمعرض — GET /api/skills/hub/sources
  // PARITY-B4 (P0-2): نفس الرد فيه featured (الأكثر شعبية) +
  // installed (المثبتة) — بذرة شارات «مثبّتة» قبل أي بحث.
  const sources = usePlatformData<HubSourcesPayload>("dashboard", "/api/skills/hub/sources", "GET");

  const [hubQuery, setHubQuery] = useState("");
  const [hubSource, setHubSource] = useState("all");
  const [searchData, setSearchData] = useState<HubSearchPayload | null>(null);
  const [searchedReq, setSearchedReq] = useState<{ q: string; source: string } | null>(null);
  const [searchPreview, setSearchPreview] = useState(false);
  // PARITY-B4 (P1-6): زمن البحث الفعلي (يقاس عند العميل)
  const [searchMs, setSearchMs] = useState<number | null>(null);
  // PARITY-B4 (P2-10): حوار تفاصيل موحّد (معاينة + فحص)
  const [detailSkill, setDetailSkill] = useState<HubResult | null>(null);
  const [detailTab, setDetailTab] = useState<"readme" | "scan">("readme");

  // البحث — GET /api/skills/hub/search?q=&source=&limit=20 عبر
  // usePlatformAction (نداء GET مباشر): pending بيدي حالة «جارٍ البحث»
  // بصدق في كل ضغطة، والخطأ بيتعرض زي ما هو — ممنوع أي تمثيل.
  const searchAct = usePlatformAction();
  const searching = searchAct.pending === "hub-search";

  const openDetail = useCallback((r: HubResult, tab: "readme" | "scan") => {
    setDetailTab(tab);
    setDetailSkill(r);
  }, []);

  const doSearch = (q: string, source: string) => {
    const path = `/api/skills/hub/search?q=${encodeURIComponent(q)}&source=${encodeURIComponent(source)}&limit=20`;
    setSearchedReq({ q, source });
    const t0 = performance.now();
    setSearchMs(null);
    void searchAct
      .run({ id: "hub-search", path, method: "GET" })
      .then((res) => {
        setSearchMs(Math.round(performance.now() - t0));
        if (res.preview) {
          // ملاحظة الأفعال بتاعة الهوك مش مناسبة لقراءة — بنعرض ملاحظة القراءة بتاعتنا
          searchAct.setNotice(null);
          setSearchPreview(true);
          setSearchData(null);
          return;
        }
        setSearchPreview(false);
        setSearchData(res.ok ? ((res.data ?? null) as HubSearchPayload | null) : null);
      });
  };

  const runSearch = () => doSearch(hubQuery.trim(), hubSource);
  const retrySearch = () => {
    if (searchedReq) doSearch(searchedReq.q, searchedReq.source);
  };

  // تحصين النتايج: مصفوفة أوبجكتات ليها name + identifier بس
  const hubResults = useMemo(() => {
    const raw = searchData?.results;
    const list = Array.isArray(raw) ? raw : [];
    return list.filter(
      (r): r is HubResult =>
        Boolean(r) && typeof r === "object" && typeof r.name === "string" && typeof r.identifier === "string"
    );
  }, [searchData]);

  // PARITY-B4 (P0-2): المميزة — بتحرس من أي شكل
  const featured = useMemo(() => {
    const raw = sources.data?.featured;
    const list = Array.isArray(raw) ? raw : [];
    return list.filter(
      (r): r is HubResult =>
        Boolean(r) && typeof r === "object" && typeof r.name === "string" && typeof r.identifier === "string"
    );
  }, [sources.data]);

  // خريطة المثبتة (identifier → الاسم في القفل) للشارات وزرار الإزالة
  // PARITY-B4 (P0-2): بتتزرع من sources.installed (قبل أي بحث) وبعدين
  // بحث ناجح بيدمج أحدث حالة فوقها.
  const installedMap = useMemo(() => {
    const m = new Map<string, string>();
    const seed = (raw: unknown) => {
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        for (const [k, v] of Object.entries(raw)) {
          if (typeof k === "string" && v && typeof v === "object") {
            const nm = (v as HubInstalledEntry).name;
            m.set(k, typeof nm === "string" && nm ? nm : "");
          }
        }
      }
    };
    seed(sources.data?.installed);
    seed(searchData?.installed);
    return m;
  }, [sources.data, searchData]);

  const timedOut = useMemo(() => {
    const raw = searchData?.timed_out;
    return Array.isArray(raw) ? raw.filter((t): t is string => typeof t === "string") : [];
  }, [searchData]);

  // PARITY-B4 (P1-6): تفصيل النتايج حسب المصدر
  const sourceCounts = useMemo(() => {
    const raw = searchData?.source_counts;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [] as { sid: string; n: number }[];
    return Object.entries(raw)
      .filter(([, n]) => typeof n === "number" && Number.isFinite(n) && n > 0)
      .map(([sid, n]) => ({ sid, n }))
      .sort((a, b) => b.n - a.n);
  }, [searchData]);

  const sourceOptions = useMemo(() => {
    const raw = sources.data?.sources;
    const list = Array.isArray(raw) ? raw : [];
    return list
      .filter((s): s is HubSourceItem => Boolean(s) && typeof s === "object" && typeof s.id === "string")
      .map((s) => ({
        id: s.id,
        label: typeof s.label === "string" && s.label ? s.label : s.id,
        note: s.rate_limited === true ? "محدود" : s.available === false ? "غير متاح" : "",
      }));
  }, [sources.data]);

  // ── أفعال إدارية حقيقية على هرمس (أدمن بس — POST install/uninstall/update) ──
  const hubAct = usePlatformAction();
  // PARITY (2026-10-05): حالة العملية الطويلة (getActionStatus في هيرمس)
  const [actionName, setActionName] = useState<string | null>(null);
  const [actionLines, setActionLines] = useState<string[]>([]);
  const [actionRunning, setActionRunning] = useState(false);

  // إعادة نفس البحث + تجديد المصادر بعد أي فعل ناجح — عشان شارات
  // «مثبّتة» والمميزة يتحدثوا بصدق (معرّف قبل الـeffect اللي بيناديه)
  const refreshResults = () => {
    if (searchedReq) doSearch(searchedReq.q, searchedReq.source);
    sources.refresh();
  };

  useEffect(() => {
    if (!actionName) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      try {
        const r = await fetch(`/selena/api/actions/${encodeURIComponent(actionName)}/status?lines=200`);
        const st = (await r.json().catch(() => ({}))) as { lines?: string[]; running?: boolean };
        if (cancelled) return;
        setActionLines(Array.isArray(st.lines) ? st.lines : []);
        setActionRunning(Boolean(st.running));
        if (st.running) timer = setTimeout(poll, 1200);
        else refreshResults();
      } catch { /* تجاهل — إعادة المحاولة */ if (!cancelled) timer = setTimeout(poll, 2000); }
    };
    void poll();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [actionName]);

  const installSkill = (r: HubResult) => {
    if (hubAct.pending) return;
    void hubAct
      .run({
        id: `hub-install-${r.identifier}`,
        path: "/api/skills/hub/install",
        method: "POST",
        body: { identifier: r.identifier },
        successAr: `«${r.name}» اتنزّلت من المعرض واتثبتت في هرمس`,
      })
      .then((res) => {
        if (!res.ok) return;
        const d = (res.data ?? {}) as { message?: string; name?: string };
        if (typeof d.name === "string" && d.name) { setActionLines([]); setActionRunning(true); setActionName(d.name); }
        toast({
          title: "المهارة اتثبتت ✓",
          description: typeof d.message === "string" && d.message ? d.message : `«${r.name}» جاهزة للاستخدام دلوقتي`,
        });
        refreshResults();
      });
  };

  const uninstallSkill = (r: HubResult, installedName: string) => {
    if (hubAct.pending) return;
    void hubAct
      .run({
        id: `hub-uninstall-${r.identifier}`,
        path: "/api/skills/hub/uninstall",
        method: "POST",
        body: { name: installedName },
        successAr: `«${installedName}» اتشالت من المهارات المثبتة`,
      })
      .then((res) => {
        if (!res.ok) return;
        const d = (res.data ?? {}) as { message?: string };
        toast({
          title: "المهارة اتشالت ✓",
          description: typeof d.message === "string" && d.message ? d.message : `«${installedName}» مش مثبتة تاني`,
        });
        refreshResults();
      });
  };

  const updateAll = () => {
    if (hubAct.pending) return;
    void hubAct
      .run({
        id: "hub-update-all",
        path: "/api/skills/hub/update",
        method: "POST",
        body: {},
        successAr: "هرمس بدأ تحديث كل المهارات المثبتة من المعرض",
      })
      .then((res) => {
        if (!res.ok) return;
        const d = (res.data ?? {}) as { message?: string; name?: string };
        if (typeof d.name === "string" && d.name) { setActionLines([]); setActionRunning(true); setActionName(d.name); }
        toast({
          title: "تحديث المهارات المثبتة بدأ ✓",
          description: typeof d.message === "string" && d.message ? d.message : "هرمس بحدّث كل المهارات المثبتة من المعرض",
        });
        refreshResults();
      });
  };

  const busy = hubAct.pending;
  const showLanding = searchedReq === null;

  return (
    <SectionCard
      title="معرض المهارات (Hub)"
      desc="معرض هرمس الحقيقي — بحث ومعاينة وفحص أمان لكل المستخدمين، والتثبيت للمشرفين"
      actions={
        isAdmin ? (
          <button
            type="button"
            onClick={updateAll}
            disabled={busy === "hub-update-all"}
            aria-label="تحديث كل المهارات المثبتة من المعرض"
            title="تحديث كل المهارات المثبتة من المعرض"
            className="flex h-11 items-center gap-1.5 rounded-xl border border-sl-line px-3.5 text-xs font-bold text-sl-ink transition-colors hover:bg-white/5 disabled:opacity-50"
          >
            {busy === "hub-update-all" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <PackageCheck className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">تحديث كل المهارات المثبتة</span>
            <span className="sm:hidden">تحديث الكل</span>
          </button>
        ) : null
      }
    >
      {/* PARITY-B4 (P0-2): هبوط المعرض — «الأكثر شعبية» فوق صندوق
          البحث (موجودة قبل أي بحث فعلاً — من featured بتاعة
          /hub/sources) */}
      {showLanding ? (
        sources.loading ? (
          <div className="mb-4">
            <PageSkeleton rows={2} />
          </div>
        ) : featured.length > 0 ? (
          <div className="mb-4">
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-violet-300" aria-hidden="true" />
              <span className="text-xs font-extrabold text-sl-ink">الأكثر شعبية</span>
              <span className="text-[10px] text-sl-dim">من فهرس هرمس — دوّر تحت لآلاف المهارات</span>
            </div>
            <div className="slim-scroll max-h-96 overflow-y-auto pe-1">
              <div className="grid gap-2 sm:grid-cols-2">
                {featured.map((r) => {
                  const isInstalled = r.installed === true || installedMap.has(r.identifier);
                  const installedName = installedMap.get(r.identifier) || r.name;
                  return (
                    <HubResultCard
                      key={r.identifier}
                      r={r}
                      installed={isInstalled}
                      installedName={installedName}
                      isAdmin={isAdmin}
                      busy={busy}
                      grid
                      onPreview={() => openDetail(r, "readme")}
                      onScan={() => openDetail(r, "scan")}
                      onInstall={() => installSkill(r)}
                      onUninstall={() => uninstallSkill(r, installedName)}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        ) : null
      ) : null}

      {/* بحث المعرض + فلتر المصدر */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runSearch();
        }}
        className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center"
      >
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim"
            aria-hidden="true"
          />
          <Input
            value={hubQuery}
            onChange={(e) => setHubQuery(e.target.value)}
            placeholder="دوّر في معرض هرمس… (pdf، ترجمة، تحليل بيانات…)"
            aria-label="البحث في معرض المهارات"
            className="h-11 bg-sl-bg ps-10 text-sm"
            maxLength={120}
          />
        </div>
        <select
          value={hubSource}
          onChange={(e) => setHubSource(e.target.value)}
          aria-label="تصفية نتائج المعرض حسب المصدر"
          className="h-11 w-full rounded-xl border border-sl-line bg-sl-bg px-3 text-sm text-sl-ink outline-none focus:border-violet-400/50 sm:w-52"
        >
          <option value="all" className="bg-sl-surface">كل المصادر</option>
          {sourceOptions.map((s) => (
            <option key={s.id} value={s.id} className="bg-sl-surface">
              {s.label}{s.note ? ` — ${s.note}` : ""}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={searching}
          aria-label="بحث في معرض مهارات هرمس"
          className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-5 text-sm font-extrabold text-white transition-opacity hover:opacity-90 disabled:opacity-50 sl-grad-bg"
        >
          {searching ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Search className="h-4 w-4" aria-hidden="true" />
          )}
          {searching ? "جارٍ البحث…" : "بحث"}
        </button>
      </form>

      {!isAdmin ? (
        <p className="mb-2 text-[11px] font-semibold text-sl-dim">
          التثبيت متاح للمشرفين — البحث والمعاينة والفحص الأمني متاحة ليك.
        </p>
      ) : null}

      {sources.error ? (
        <p
          role="status"
          className="mb-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[11px] font-semibold text-amber-200"
        >
          قايمة مصادر المعرض مش متاحة دلوقتي ({sources.error}) — البحث شغال على «كل المصادر».
        </p>
      ) : null}

      {hubAct.notice ? (
        <p role="status" className="mb-3 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-2.5 text-xs font-bold text-emerald-200">
          {hubAct.notice}
        </p>
      ) : null}
      {hubAct.error ? (
        <p role="alert" className="mb-3 rounded-2xl border border-red-400/30 bg-red-400/10 px-4 py-2.5 text-xs font-bold text-red-200">
          {hubAct.error}
          <button type="button" onClick={() => hubAct.setError(null)} className="ms-2 underline">إخفاء</button>
        </p>
      ) : null}

      <PreviewNote show={Boolean(sources.preview || searchPreview)} />

      {showLanding ? (
        featured.length === 0 && !sources.loading ? (
          <EmptyState
            text={
              sources.error
                ? "مصادر المعرض مش متاحة دلوقتي — البحث فوق شغال على «كل المصادر»."
                : "المعرض متوصلة بس مفيش مهارات مميزة راجعت من الفهرس دلوقتي — اكتب كلمة فوق ودوّر (pdf، ترجمة، browser…)."
            }
            icon="🛍"
          />
        ) : null
      ) : searching && !searchData ? (
        <PageSkeleton rows={4} />
      ) : searchAct.error && !searchData ? (
        <ErrorBanner error={`تعذر البحث في المعرض: ${searchAct.error}`} onRetry={retrySearch} />
      ) : searchPreview && !searchData ? (
        <EmptyState
          text="وضع معاينة — نتائج البحث الحقيقية بتظهر على الإنتاج (سيلينا متوصلة بمعرض هرمس هناك)."
          icon="🛍"
        />
      ) : hubResults.length === 0 ? (
        <EmptyState
          text={`مفيش نتائج بتطابق «${searchedReq?.q || "كل المصادر"}» — جرّب كلمة تانية أو غيّر المصدر.`}
          icon="🔎"
        />
      ) : (
        <div>
          {/* PARITY-B4 (P1-6): ميتا البحث — عدد + زمن + توزيع المصادر */}
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold tabular-nums text-sl-dim">
              {arNum(hubResults.length)} نتيجة
            </span>
            {searchMs != null ? (
              <span className="text-[10px] text-sl-dim">تم في {(searchMs / 1000).toFixed(1)} ث</span>
            ) : null}
            {sourceCounts.map(({ sid, n }) => (
              <span
                key={sid}
                dir="ltr"
                className="rounded-full border border-sl-line px-2 py-0.5 font-mono text-[10px] text-sl-dim"
              >
                {sid}:{n}
              </span>
            ))}
            {timedOut.length > 0 ? (
              <span className="text-[10px] text-amber-300">
                مصادر متأخرة: <span dir="ltr" className="font-mono">{timedOut.join(" · ")}</span>
              </span>
            ) : null}
          </div>
          <div className="slim-scroll max-h-96 overflow-y-auto pe-1">
            {hubResults.map((r) => {
              const isInstalled = r.installed === true || installedMap.has(r.identifier);
              const installedName = installedMap.get(r.identifier) || r.name;
              return (
                <HubResultCard
                  key={r.identifier}
                  r={r}
                  installed={isInstalled}
                  installedName={installedName}
                  isAdmin={isAdmin}
                  busy={busy}
                  onPreview={() => openDetail(r, "readme")}
                  onScan={() => openDetail(r, "scan")}
                  onInstall={() => installSkill(r)}
                  onUninstall={() => uninstallSkill(r, installedName)}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* PARITY-B4 (P2-10): حوار التفاصيل الموحّد (معاينة + فحص) —
          key بيعمل mount جديد لكل مهارة فالتبويب الافتتاحي يتأسس صح */}
      {detailSkill ? (
        <HubDetailDialog
          key={detailSkill.identifier}
          skill={detailSkill}
          initialTab={detailTab}
          installed={detailSkill.installed === true || installedMap.has(detailSkill.identifier)}
          installedName={installedMap.get(detailSkill.identifier) || detailSkill.name}
          isAdmin={isAdmin}
          busy={busy}
          onOpenChange={(o) => {
            if (!o) setDetailSkill(null);
          }}
          onInstall={() => installSkill(detailSkill)}
          onUninstall={() =>
            uninstallSkill(detailSkill, installedMap.get(detailSkill.identifier) || detailSkill.name)
          }
        />
      ) : null}
      {actionName ? (
        <div className="mt-3 rounded-2xl border border-sl-line bg-sl-surface p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-sl-ink">سجل العملية</p>
            <button type="button" onClick={() => setActionName(null)} className="rounded-full bg-white/10 px-3 py-1 text-[11px] font-bold text-sl-dim">إغلاق</button>
          </div>
          <pre dir="ltr" className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl bg-black/40 p-2 font-mono text-[11px] text-sl-dim">{actionLines.length ? actionLines.join("\n") : (actionRunning ? "Starting" : "انتهت")}</pre>
        </div>
      ) : null}
    </SectionCard>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function SkillsPage() {
  const user = useSelena((s) => s.user);
  const isAdmin = user?.role === "admin" || user?.role === "superadmin";
  // PARITY (2026-10-05): الأدوات المرتبطة (getToolsets في هيرمس) —
  // SIDEBAR-AUDIT (2026-11-01): البوابة ترفض /api/tools/toolsets للمستخدم
  // العادي (403)، فالصفحة كانت تطلق نداءً محكومًا بالفشل لكل مستخدم عادي.
  // الآن: أدمن فقط (enabled)، وغير الأدمن يرى حالة الفراغ الصادقة نفسها
  // بلا نداء فاشل ولا ضجيج في الكونسول.
  const toolsets = usePlatformData<unknown>("dashboard", "/api/tools/toolsets", "GET", undefined, isAdmin);
  const toolsetRows = useMemo(() => {
    const d = toolsets.data;
    const arr = Array.isArray(d) ? d : (d && typeof d === "object" && Array.isArray((d as { toolsets?: unknown[] }).toolsets) ? (d as { toolsets: unknown[] }).toolsets : []);
    return arr.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object");
  }, [toolsets.data]);


  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [flags, setFlags] = useState<{ preview: boolean; fallback: boolean }>({ preview: false, fallback: false });
  const [batch, setBatch] = useState<SkillsBatch | null>(null);
  const [stats, setStats] = useState<SkillsStats | null>(null);
  const [loading, setLoading] = useState(true);
  // PARITY-B4 (P0-3): تحميل دفعة إضافية — offset على الكتالوج
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // P2 (b): البحث كان بيفلتر الدفعات المحمّلة بس — فمهارة لسه متحملتش
  // كانت بتختفي من البحث. دلوقتي البحث بيروح للسيرفر (q) على الكتالوج
  // كله، ونتايجه بتترتب حتميًا من skill-match. «حمّل المزيد» للتصفح بس.
  const [searchResults, setSearchResults] = useState<SkillItem[] | null>(null);
  const [searching, setSearching] = useState(false);
  // PARITY-B4 (P2-8): تصنيف مختار + ترتيب
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<"name" | "usage">("name");
  const [teachOpen, setTeachOpen] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  // PARITY-B4 (P1-4): عارض SKILL.md
  const [viewSkill, setViewSkill] = useState<SkillItem | null>(null);
  // أدوات الوكيل الفعلية — من manifest السيرفر (منفصلة عن المهارات)
  const agentTools = useAgentTools();
  // PARITY-B4 (P2-9): تفعيل/إيقاف (أدمن بس)
  const toggleAct = usePlatformAction();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/selena/api/skills?limit=${BATCH}`, { cache: "no-store" });
      const d = (await res.json().catch(() => null)) as SkillsPayload | null;
      if (!res.ok) {
        throw new Error(d?.error?.message ?? `النداء رجع ${res.status}`);
      }
      if (!d) throw new Error("رد غير مفهوم من المسار المحلي");
      setSkills(guardSkills(d));
      setStats(normStats(d));
      setFlags({ preview: Boolean(d.preview), fallback: Boolean(d.fallback) });
      setBatch(guardBatch(d));
      setFetchedAt(new Date().toISOString());
      setError(null);
      setMoreError(null);
    } catch (err) {
      setError((err as Error).message ?? "فشل النداء");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // P2 (b): بحث السيرفر (debounce 300ms) — بيدور في الكتالوج كله، مش
  // في الدفعات المحمّلة بس. مسح البحث يرجّع التصفح من غير نداء.
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setSearchResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    let alive = true;
    const t = setTimeout(() => {
      void (async () => {
        try {
          const res = await fetch(`/selena/api/skills?q=${encodeURIComponent(q)}&limit=${BATCH}`, { cache: "no-store" });
          const d = (await res.json().catch(() => null)) as SkillsPayload | null;
          if (alive && res.ok && d) setSearchResults(guardSkills(d));
          else if (alive) setSearchResults([]);
        } catch {
          if (alive) setSearchResults([]);
        } finally {
          if (alive) setSearching(false);
        }
      })();
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query]);

  // PARITY-B4 (P0-3): «حمّل المزيد» — دفعة تانية على offset؛ ولو
  // الدفعة رجّعت نفس المهارات (مفيش جديد) بنوقف بصدق بدل ما نلف.
  const hasMore = batch?.hasMore === true;
  const nextOffset = batch ? batch.offset + batch.count : 0;

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const res = await fetch(`/selena/api/skills?limit=${BATCH}&offset=${nextOffset}`, { cache: "no-store" });
      const d = (await res.json().catch(() => null)) as SkillsPayload | null;
      if (!res.ok) {
        throw new Error(d?.error?.message ?? `النداء رجع ${res.status}`);
      }
      if (!d || d.fallback || d.preview) {
        // الدفعة رجعت محلية (الباك-إند وقع في النص) — قول الحقيقة ووقف
        setBatch((b) => (b ? { ...b, hasMore: false } : b));
        return;
      }
      const incoming = guardSkills(d);
      const merged = mergeSkills(skills, incoming);
      if (incoming.length > 0 && merged.length === skills.length) {
        // نفس المهارات رجعت تاني — وصلنا لآخر الكتالوج عند المصدر
        setBatch((b) => (b ? { ...b, hasMore: false } : b));
        return;
      }
      setSkills(merged);
      setStats(normStats(d));
      setBatch(guardBatch(d));
    } catch (err) {
      setMoreError((err as Error).message ?? "فشل النداء");
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, nextOffset, skills]);

  // بحث فوري من جهة العميل — اسم أو وصف أو تصنيف أو مُطلِق
  // + فلتر التصنيف (P2-8) + الترتيب (الاسم / الأكثر استخدامًا)
  const categories = useMemo(() => {
    const cats = new Map<string, number>();
    for (const s of skills) {
      const key = s.category?.trim() || "__none__";
      cats.set(key, (cats.get(key) ?? 0) + 1);
    }
    return [...cats.entries()]
      .sort((a, b) => {
        if (a[0] === "__none__") return 1;
        if (b[0] === "__none__") return -1;
        return a[0].localeCompare(b[0], "ar");
      })
      .map(([key, count]) => ({
        key,
        label: key === "__none__" ? "بدون تصنيف" : key,
        count,
      }));
  }, [skills]);

  const filtered = useMemo(() => {
    const q = query.trim();
    let list: SkillItem[];
    let ranked = false;
    if (q && searchResults !== null) {
      // P2 (b/d): نتايج بحث السيرفر على الكتالوج كله، مرتّبة حتميًا
      // (اسم دقيق أولًا، تطبيع عربي، BM25-lite) — الترتيب ده هو الترتيب،
      // فمفيش فرز اسم/استخدام فوقه.
      const byName = new Map(searchResults.map((s) => [s.name, s]));
      const rankedList = rankedSearch(
        searchResults.map((s) => ({
          name: s.name,
          description: s.description ?? "",
          category: s.category ?? "",
          tags: [s.trigger ?? "", s.name],
        })),
        q
      )
        .map((m) => byName.get(m.tags?.[1] ?? ""))
        .filter((s): s is SkillItem => s !== undefined);
      // ADDITIVE: ترتيب العميل مبيخفيش نتايج السيرفر — لو مفيش ترتيب
      // (الاستعلام عربي خالص والوصف إنجليزي مثلًا) بتتعرض نتايج السيرفر
      // بترتيبها الأصلي بدل صفحة فاضية.
      list = rankedList.length > 0 ? rankedList : [...searchResults];
      ranked = true;
    } else {
      list = skills;
      if (q) {
        const ql = q.toLowerCase();
        list = list.filter(
          (s) =>
            s.name.toLowerCase().includes(ql) ||
            (s.description ?? "").toLowerCase().includes(ql) ||
            (s.category ?? "").toLowerCase().includes(ql) ||
            (s.trigger ?? "").toLowerCase().includes(ql)
        );
      }
    }
    if (activeCategory) {
      list = list.filter((s) =>
        activeCategory === "__none__"
          ? !s.category?.trim()
          : s.category?.trim() === activeCategory
      );
    }
    if (ranked) return list;
    return [...list].sort((a, b) =>
      sortBy === "usage"
        ? (b.usage ?? -1) - (a.usage ?? -1) || a.name.localeCompare(b.name, "ar")
        : a.name.localeCompare(b.name, "ar")
    );
  }, [skills, searchResults, query, activeCategory, sortBy]);

  // PARITY-B4 (P2-9): تفعيل/إيقاف مهارة — أدمن بس. تحديث متفائل +
  // ردّ الحالة القديمة لو هرمس رفض (ممنوع نفقد الصدق).
  const toggleSkill = (s: SkillItem) => {
    if (toggleAct.pending) return;
    const next = s.enabled === false; // متوقفة → فعّلها؛ غير كده → وقّفها
    const before = s.enabled;
    setSkills((prev) => prev.map((x) => (x.name === s.name ? { ...x, enabled: next } : x)));
    void toggleAct
      .run({
        id: `toggle-${s.name}`,
        path: "/api/skills/toggle",
        method: "PUT",
        body: { name: s.name, enabled: next },
        successAr: `«${s.name}» ${next ? "اتفعّلت" : "اتوقفت"}`,
      })
      .then((res) => {
        if (res.ok) {
          toast({
            title: next ? "المهارة اتفعّلت ✓" : "المهارة اتوقفت ⏸",
            description: `«${s.name}» ${next ? "جاهزة للاستخدام تاني" : "مش هتتستدعي لحد ما تفعّلها"}`,
          });
          return;
        }
        // هرمس رفض — رجّع الحالة القديمة بأمانة
        setSkills((prev) => prev.map((x) => (x.name === s.name ? { ...x, enabled: before } : x)));
        toast({
          title: "تغيير حالة المهارة فشل",
          description: res.messageAr ?? "هرمس رفض التغيير — الحالة رجعت زي ما كانت",
          variant: "destructive",
        });
      });
  };

  const deleteSkill = async (s: SkillItem) => {
    if (deleting || !s.id) return;
    setDeleting(s.id);
    try {
      const res = await fetch("/selena/api/skills", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: s.id }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        messageAr?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.ok) {
        toast({
          title: "الحذف فشل",
          description: data.error?.message ?? "جرّب تاني",
          variant: "destructive",
        });
        return;
      }
      toast({ title: "اتحذفت ✓", description: data.messageAr ?? `مهارة «${s.name}» مش معاك تاني` });
      await load();
    } catch {
      toast({ title: "الحذف فشل", description: "مش قادر أوصل للسيرفر — جرّب تاني", variant: "destructive" });
    } finally {
      setDeleting(null);
    }
  };

  const content: ReactNode = (
    <>
      {/* جدول الجرد الفعلي — مهارات المنصة منفصلة عن أدوات الوكيل */}
      <SectionCard
        title="جرد المهارات والأدوات الفعلي"
        desc="أرقام حقيقية من الباك-إند — مهارات المنصة حاجة، وأدوات الوكيل القابلة للاستدعاء حاجة تانية خالص"
        actions={
          flags.preview ? (
            <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">
              بيانات معاينة
            </span>
          ) : null
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-sl-line text-[11px] text-sl-dim">
                <th scope="col" className="py-2 text-start font-bold">البند</th>
                <th scope="col" className="py-2 text-end font-bold">العدد</th>
                <th scope="col" className="py-2 pe-1 text-start font-bold">ملاحظة</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-sl-line/60">
                <th scope="row" className="py-2.5 text-start text-xs font-semibold text-sl-dim">الإجمالي</th>
                <td className="py-2.5 text-end text-lg font-extrabold text-emerald-300">
                  <NumOrUnavailable n={stats?.total ?? null} />
                </td>
                <td className="py-2.5 pe-1 text-[11px] leading-5 text-sl-dim">
                  {hasMore
                    ? "الكتالوج أكبر من المعروض — «حمّل المزيد» تحت لحد ما العدد يتحدد فعليًا"
                    : "مهارة على المنصة في الكتالوج كله"}
                </td>
              </tr>
              <tr className="border-b border-sl-line/60">
                <th scope="row" className="py-2.5 text-start text-xs font-semibold text-sl-dim">النشطة</th>
                <td className="py-2.5 text-end text-lg font-extrabold text-sl-ink">
                  <NumOrUnavailable n={stats?.active ?? null} />
                </td>
                <td className="py-2.5 pe-1 text-[11px] leading-5 text-sl-dim">
                  {hasMore ? "يتحدد بعد تحميل الكتالوج كله" : "جاهزة للاستخدام دلوقتي"}
                </td>
              </tr>
              <tr className="border-b border-sl-line/60">
                <th scope="row" className="py-2.5 text-start text-xs font-semibold text-sl-dim">مهاراتي المضافة</th>
                <td className="py-2.5 text-end text-lg font-extrabold text-sl-ink">
                  <NumOrUnavailable n={stats?.userTaught ?? null} />
                </td>
                <td className="py-2.5 pe-1 text-[11px] leading-5 text-sl-dim">علّمتها أنا — محفوظة في حسابي</td>
              </tr>
              <tr>
                <th scope="row" className="py-2.5 text-start text-xs font-semibold text-sl-dim">
                  أدوات الوكيل القابلة للاستدعاء
                  <span className="ms-1.5 rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] font-bold text-sl-dim">منفصلة</span>
                </th>
                <td className="py-2.5 text-end text-lg font-extrabold text-violet-300">
                  {agentTools.loading ? "…" : agentTools.error ? "—" : arNum(agentTools.total)}
                </td>
                <td className="py-2.5 pe-1 text-[11px] leading-5 text-sl-dim">
                  مش مهارات — دي الأدوات اللي الوكيل بيستدعيها فعليًا (تحت)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        {fetchedAt ? (
          <p className="mt-2 text-end text-[10px] font-semibold text-sl-dim">
            آخر تحديث ناجح: {arTime(fetchedAt)}
          </p>
        ) : null}
      </SectionCard>

      {flags.preview ? (
        <p className="mt-3 text-[11px] leading-5 text-sl-dim">
          وضع المعاينة: القائمة المعروضة مهاراتك انت اللي علّمتها فعليًا (محفوظة في حسابك) — كتالوج مهارات المنصة الكامل بيظهر على الإنتاج من بوابة هيرمس.
        </p>
      ) : null}

      {/* أدوات الوكيل الفعلية — القايمة الحقيقية القابلة للاستدعاء */}
      <div className="mt-4">
        <AgentToolsSection
          title="مهارات الوكيل الفعلية"
          desc="الأدوات اللي وكيل سيلينا بيستدعيها فعليًا وقت الشغل — من manifest السيرفر الحقيقي"
          state={agentTools}
        />
      </div>

      {/* الدليل */}
      <SectionCard
        title="كتالوج المهارات — كل اللي سيلينا تعرفه تعمله"
        actions={
          <span className="text-[11px] font-bold text-sl-dim tabular-nums">
            {query.trim()
              ? `نتايج البحث: ${arNum(filtered.length)}`
              : hasMore
                ? `المعروض: ${arNum(filtered.length)} — وفيه المزيد`
                : `${filtered.length} من ${skills.length}`}
          </span>
        }
      >
        <div className="mb-3 flex items-center gap-3">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث في المهارات… (برمجة، ترجمة، صوت…)"
              aria-label="بحث في المهارات"
              className="h-11 bg-sl-bg ps-10 text-sm"
            />
          </div>
          <button
            type="button"
            onClick={() => setTeachOpen(true)}
            aria-label="علّم سيلينا مهارة جديدة"
            className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-4 text-sm font-extrabold text-white transition-opacity hover:opacity-90 sl-grad-bg"
          >
            <GraduationCap className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">علّم سيلينا مهارة</span>
            <span className="sm:hidden">علّمها</span>
          </button>
        </div>

        {/* PARITY-B4 (P2-8): رقاقات التصنيف + الترتيب */}
        {skills.length > 0 ? (
          <div className="mb-3 flex flex-col gap-2">
            <div className="slim-scroll -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1">
              <CategoryChip
                label="الكل"
                count={skills.length}
                active={activeCategory === null}
                onClick={() => setActiveCategory(null)}
              />
              {categories.map((c) => (
                <CategoryChip
                  key={c.key}
                  label={c.label}
                  count={c.count}
                  active={activeCategory === c.key}
                  onClick={() => setActiveCategory(activeCategory === c.key ? null : c.key)}
                />
              ))}
            </div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold text-sl-dim tabular-nums">
                {arNum(filtered.length)} معروضة
                {query.trim() ? " بعد البحث" : ""}
                {activeCategory ? " بعد التصنيف" : ""}
                {searching ? " — جارٍ البحث في الكتالوج كله…" : ""}
              </p>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value === "usage" ? "usage" : "name")}
                aria-label="ترتيب المهارات"
                className="h-11 rounded-xl border border-sl-line bg-sl-bg px-3 text-sm text-sl-ink outline-none focus:border-violet-400/50"
              >
                <option value="name" className="bg-sl-surface">الترتيب: الاسم (أ-ي)</option>
                <option value="usage" className="bg-sl-surface">الترتيب: الأكثر استخدامًا</option>
              </select>
            </div>
          </div>
        ) : null}

        {skills.length === 0 ? (
          <EmptyState text="مفيش مهارات ظاهرة لسه — جرّب التحديث أو علّم سيلينا مهارة جديدة." icon="🎯" />
        ) : filtered.length === 0 ? (
          <EmptyState
            text={`مفيش مهارات بتطابق «${query.trim() || "الفلتر الحالي"}» — جرّب كلمة تانية أو غيّر التصنيف.`}
            icon="🔎"
          />
        ) : (
          <div className="slim-scroll max-h-96 overflow-y-auto pe-1">
            {filtered.map((s, i) => (
              <SkillRow
                key={s.id ?? `${s.name}-${i}`}
                s={s}
                onDelete={s.mine ? deleteSkill : undefined}
                deleting={deleting === s.id}
                onToggle={isAdmin ? toggleSkill : undefined}
                toggling={toggleAct.pending === `toggle-${s.name}`}
                onView={setViewSkill}
              />
            ))}
          </div>
        )}

        {/* PARITY-B4 (P0-3): «حمّل المزيد» — الدفعة الكاملة معناها
            فيه احتمال مهارات أكتر؛ العدد بيتحدد لما الدفعات تخلص.
            P2 (b): للتصفح بس — البحث بيدور في الكتالوج كله من السيرفر
            فمفيش «مزيد» يتحمّل. */}
        {hasMore && !query.trim() ? (
          <div className="mt-3 flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => void loadMore()}
              disabled={loadingMore}
              aria-label={`تحميل ${BATCH} مهارة إضافية من الكتالوج`}
              title="الكتالوج ممكن يكون فيه مهارات أكتر من المعروض"
              className="flex h-11 items-center gap-1.5 rounded-xl border border-sl-line px-5 text-xs font-bold text-sl-ink transition-colors hover:bg-white/5 disabled:opacity-50"
            >
              {loadingMore ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
              حمّل المزيد (＋{arNum(BATCH)})
            </button>
            <p className="text-[10px] text-sl-dim tabular-nums">
              المعروض: {arNum(skills.length)} — الكتالوج ممكن يكون فيه مهارات أكتر
            </p>
          </div>
        ) : null}
        {moreError ? (
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-red-400/30 bg-red-400/10 p-3">
            <p role="alert" className="min-w-0 flex-1 break-words text-xs font-semibold text-red-200">
              تعذر تحميل المزيد: {moreError}
            </p>
            <button
              type="button"
              onClick={() => void loadMore()}
              className="shrink-0 rounded-full border border-red-300/40 px-3 py-1.5 text-[10px] font-bold text-red-200 hover:bg-red-400/10"
            >
              إعادة
            </button>
          </div>
        ) : null}
      </SectionCard>

      {/* معرض المهارات — واجهة فوق معرض هرمس الحقيقي (V36-1 + B4) */}
      <div className="mt-4">
        <SkillsHubSection />
      </div>

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">إزاي تستخدم المهارات؟</strong> المهارات المُدرجة بتظهر في
        فهرس الوكيل، ومحتوى كل مهارة قابل للقراءة من المحادثة — لكن التشغيل التلقائي الكامل لكل
        مهارة لم يُثبت للكل: المثبت حيًا حتى الآن أن عينة 46 مهارة ظهرت في الفهرس ومحتواها اتقري،
        و5 منها تحتاج مفاتيح. اطلب بالعربي («ولّيلي صورة»، «ترجم الفقرة دي»، «حلّل الملف ده») واسأل
        عن مهارة بعينها من مركز القدرات. وزر «علّم سيلينا مهارة» فوق متاح لكل المستخدمين المسجّلين: اكتب
        مين يشغّلها وشو تعمل بالظبط، ومهارتك بتظهر بشارة «علّمتها أنت» وتقدر تحذفها في أي وقت.
        وزرار 👁 بيوريك ملف SKILL.md زي ما هرمس مخزّنه.
      </p>

      <TeachSkillDialog open={teachOpen} onOpenChange={setTeachOpen} onDone={load} />

      {/* PARITY-B4 (P1-4): عارض SKILL.md لمهارة من الكتالوج —
          key بيعمل mount جديد لكل مهارة */}
      {viewSkill ? (
        <SkillContentDialog
          key={viewSkill.name}
          skill={viewSkill}
          onOpenChange={(o) => {
            if (!o) setViewSkill(null);
          }}
        />
      ) : null}
    </>
  );

  return (
    <PageFrame
      title="المهارات"
      icon="🎯"
      subtitle={
        error || flags.fallback
          ? "دليل مهارات سيلينا — الأعداد غير متاحة دلوقتي"
          : hasMore
            ? `دليل مهارات سيلينا — المعروض ${arNum(skills.length)} وفيه المزيد`
            : stats?.total != null
              ? `دليل مهارات سيلينا — ${arNum(stats.total)} مهارة على المنصة`
              : "دليل مهارات سيلينا"
      }
      actions={<RefreshBtn onClick={load} loading={loading} />}
    >
      {error ? (
        <ErrorBanner error={`تعذر قراءة كتالوج المهارات: ${error}`} onRetry={load} />
      ) : (
        <PreviewNote show={flags.preview} />
      )}
      {flags.fallback ? (
        <div
          role="status"
          className="mb-3 mt-2 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-semibold text-amber-200"
        >
          كتالوج داشبورد المنصة مش متاح دلوقتي — بتشوف قائمة محلية، والأعداد الحية غير متاحة (معروضة كـ«غير متاح» فوق).
        </div>
      ) : null}
      {loading && skills.length === 0 && !error ? <PageSkeleton rows={8} /> : content}
      {/* PARITY: الأدوات المرتبطة (toolsets) */}
      <SectionCard title={`الأدوات المرتبطة`} desc={`حالة الأدوات/التكاملات في هيرمس (${toolsetRows.length})`}>
        {toolsets.loading && !toolsets.data ? (
          <PageSkeleton rows={3} />
        ) : toolsetRows.length === 0 ? (
          <EmptyState text={`مفيش أدوات مرجعة من البوابة.`} icon="🧰" />
        ) : (
          toolsetRows.map((t, i) => (
            <DataRow key={String(t.name ?? i)} label={<span dir="ltr" className="font-mono text-xs">{String(t.name ?? `أداة ${i + 1}`)}</span>} value={t.enabled === false ? "مقفولة" : "مفعّلة"} />
          ))
        )}
      </SectionCard>


    </PageFrame>
  );
}
