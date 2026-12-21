// ═══════════════════════════════════════════════════════════════════
// غرفة المحركات 🚂 — صفحة أدمن (وكيل FE-P8). بتقرأ إعدادات محركات
// الشغل من السوارم (GET /api/work/config) وبتعرض كروت المحركات الأربعة
// (سوارم/توالي/عادي/ملفات) بشدة التشغيل + الموديلات النشطة لكل دور +
// مسار المعالجة بأسهم CSS. V36: مفيش DEMO_CONFIG — الفشل/المعاينة =
// حالة خطأ/فراغ صادقة، والأرقام الناقصة تتعرض «—» بدل أي قيمة ملفقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { Fragment, type ReactNode } from "react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, DataRow,
  PreviewNote, PageSkeleton, ErrorBanner, EmptyState, usePlatformData,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── عقد الـpayload (GET /api/work/config من السوارم) ─────────────
interface ConfigModel {
  key: string;
  provider?: string;
  modelId?: string;
  role?: string;
  enabled?: boolean;
}
interface WorkConfigPayload {
  engine?: string;
  caps?: {
    minAgents?: number;
    maxAgents?: number;
    subagentsPerAgentPerStage?: number;
    stageTotalCap?: number;
    globalSubagentCap?: number;
  };
  maxParallel?: number;
  models?: ConfigModel[];
  features?: string[];
}

// ─── تسميات عربية ─────────────────────────────────────────────────
const ROLE_AR: Record<string, string> = {
  planner: "المخطط",
  executor: "المنفذ",
  verifier: "المحقق",
  aggregator: "المجمّع",
  vision: "البصريات",
};
const FILE_ROLE_AR = ["مستخرج", "محلل", "مخلّص", "محقق"];

const FEATURE_AR: Record<string, string> = {
  "parallel-agents": "وكلاء متوازيين",
  "subagent-stages": "مراحل ووكلاء فرعيون",
  "budget-guard": "حارس الميزانية",
  "provider-failover": "تجاوز فشل المزود",
  checkpoints: "نقاط تفتيش",
  "human-takeover": "تدخّل بشري",
  tools: "أدوات مفتوحة",
  verification: "تحقق مزدوج",
};

// ─── سهم تدفق CSS (يمين → شمال في RTL) ───────────────────────────
function FlowArrow() {
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center">
      <span className="h-px w-2.5 bg-sl-dim/40" />
      <span
        className="block h-0 w-0"
        style={{
          borderTop: "5px solid transparent",
          borderBottom: "5px solid transparent",
          borderRight: "7px solid var(--sl-dim)",
        }}
      />
    </span>
  );
}

/** مسار المعالجة — عُقد بأسهم CSS باتجاه القراءة العربية */
function Pipeline({ steps }: { steps: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1" role="img" aria-label={`مسار المعالجة: ${steps.join(" ثم ")}`}>
      {steps.map((s, i) => (
        <Fragment key={s}>
          {i > 0 ? <FlowArrow /> : null}
          <span
            className={cn(
              "rounded-lg border px-2.5 py-1 text-[11px] font-extrabold text-sl-ink",
              i === steps.length - 1
                ? "border-violet-400/40 bg-violet-400/10"
                : i === 0
                  ? "border-sl-line bg-sl-surface2"
                  : "border-sl-line bg-sl-surface2"
            )}
          >
            {s}
          </span>
        </Fragment>
      ))}
    </div>
  );
}

// ─── مقياس شدة التشغيل ────────────────────────────────────────────
function IntensityMeter({ level, label, hint }: { level: number; label: string; hint: string }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-bold text-sl-dim">شدة التشغيل</p>
        <p className="text-[11px] font-extrabold text-sl-ink">{label}</p>
      </div>
      <div className="mt-1.5 flex gap-1" role="img" aria-label={`شدة التشغيل: ${label} (${level} من ٥)`}>
        {Array.from({ length: 5 }).map((_, i) => (
          <span key={i} className={cn("h-1.5 flex-1 rounded-full", i < level ? "sl-grad-bg" : "bg-white/10")} />
        ))}
      </div>
      <p className="mt-1 text-[10px] leading-4 text-sl-dim">{hint}</p>
    </div>
  );
}

function ModelChip({ role, model }: { role: string; model: string }) {
  return (
    <span className="flex items-center gap-2 rounded-xl border border-sl-line bg-sl-surface2 px-2.5 py-1.5">
      <span className="shrink-0 text-[11px] font-bold text-sl-dim">{role}</span>
      <span dir="ltr" className="max-w-[9rem] truncate font-mono text-[11px] font-bold text-sl-ink">
        {model}
      </span>
    </span>
  );
}

interface EngineCardData {
  icon: string;
  name: string;
  version: string;
  tag: string;
  level: number;
  levelLabel: string;
  levelHint: string;
  pipeline: string[];
  models: { role: string; model: string }[];
  note: string;
}

function EngineCard({ e }: { e: EngineCardData }) {
  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-sl-line bg-sl-surface p-4">
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" className="text-2xl">{e.icon}</span>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-extrabold text-sl-ink">{e.name}</h3>
            {/* V36: الإصدار بيتعرض من الرد الحقيقي بس — مفيش رقم ملفق */}
            {e.version ? (
              <p dir="ltr" className="truncate font-mono text-[10px] text-sl-dim">{e.version}</p>
            ) : null}
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold text-sl-dim">{e.tag}</span>
      </header>

      <IntensityMeter level={e.level} label={e.levelLabel} hint={e.levelHint} />

      <div className="flex flex-col gap-1.5">
        <p className="text-[11px] font-bold text-sl-dim">الموديلات النشطة بالأدوار</p>
        {e.models.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {e.models.map((m) => (
              <ModelChip key={`${m.role}-${m.model}`} role={m.role} model={m.model} />
            ))}
          </div>
        ) : (
          <p className="text-[11px] text-sl-dim">مفيش موديلات مفعّلة للمحرك ده</p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-[11px] font-bold text-sl-dim">مسار المعالجة</p>
        <Pipeline steps={e.pipeline} />
      </div>

      <p className="text-[11px] leading-5 text-sl-dim">{e.note}</p>
    </article>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function EngineRoomPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<WorkConfigPayload>(
    "swarm", "/api/work/config", "GET"
  );

  // V36: مفيش DEMO_CONFIG — null = فراغ صادق. أي رقم مش في الرد
  // بيتعرض «—» بدل قيمة ملفقة.
  const cfg = data;
  // تحصين ضد شكل الباك-إند: بنقبل عناصر الكائنات الفعّالة بس (مش null/بدائي)
  const models = (Array.isArray(cfg?.models) ? cfg.models : []).filter(
    (m) => Boolean(m) && typeof m === "object" && m.enabled !== false
  );
  const maxParallel = typeof cfg?.maxParallel === "number" ? cfg.maxParallel : null;
  const caps = cfg?.caps ?? {};

  const roleModels = (roles: string[]): { role: string; model: string }[] => {
    const out: { role: string; model: string }[] = [];
    for (const r of roles) {
      const hit = models.find((m) => (m.role ?? "") === r);
      if (hit) out.push({ role: ROLE_AR[r] ?? r, model: hit.modelId || hit.key });
    }
    return out;
  };

  // الشدة من التوازي الحقيقي بس — من غير رد = غير معروفة (0)
  const swarmLevel =
    maxParallel != null ? Math.max(1, Math.min(5, Math.round(maxParallel / 2))) : 0;
  const engines: EngineCardData[] = [
    {
      icon: "🐝",
      name: "سوارم (توازي)",
      version: typeof cfg?.engine === "string" ? cfg.engine : "",
      tag: maxParallel != null ? `توازي ×${maxParallel}` : "توازي غير معروف",
      level: swarmLevel,
      levelLabel: swarmLevel === 0 ? "غير معروفة" : swarmLevel >= 4 ? "عالية" : "متوسطة",
      levelHint: `×${maxParallel ?? "—"} وكلاء فرعيين في نفس اللحظة (سقف المرحلة ${caps.stageTotalCap ?? "—"})`,
      pipeline: ["الهدف", "تخطيط", "تنفيذ متوازي", "تحقق", "التقرير"],
      models: roleModels(["planner", "executor", "verifier", "aggregator", "vision"]),
      note: "بيفكّك المهمة لمراحل وينفّذها بعشرات الوكلاء الفرعيين المتوازيين مع حارس ميزانية ونقاط تفتيش.",
    },
    {
      icon: "🔗",
      name: "توالي (متتابع)",
      version: "",
      tag: "سلسلة متتابعة",
      level: 2,
      levelLabel: "متوسطة",
      levelHint: "خطوة بعد خطوة — بلا توازي، مع مراجعة أقران",
      pipeline: ["المهمة", "خطوة ١", "خطوة ٢", "خطوة ٣", "تجميع"],
      models: roleModels(["executor", "aggregator"]),
      note: "سلسلة MoA: منفّذون بالتبادل والمجمّع بيلمّ إجاباتهم في رد نهائي واحد مُراجَع.",
    },
    {
      icon: "🤖",
      name: "عادي (وكيل واحد)",
      version: "",
      tag: "وكيل واحد",
      level: 1,
      levelLabel: "خفيفة",
      levelHint: "وكيل واحد بأدوات مفتوحة — بلا فرعين",
      pipeline: ["الطلب", "وكيل واحد", "الأدوات", "الرد"],
      models: models.slice(0, 1).map((m) => ({ role: "الوكيل", model: m.modelId || m.key })),
      note: "المحرك الكلاسيكي: وكيل واحد بيكلم الموديل مباشرة وبيشغّل الأدوات ببروتوكول سيلينا المفتوح.",
    },
    {
      icon: "📁",
      name: "ملفات (المستندات)",
      version: "",
      tag: "مستندات",
      level: 3,
      levelLabel: "متوسطة",
      levelHint: "٤ مراحل ثابتة لمعالجة المستندات (للقراءة فقط)",
      pipeline: ["الملفات", "استخراج", "تحليل", "تخليص", "التقرير"],
      models: models.slice(0, 4).map((m, i) => ({
        role: FILE_ROLE_AR[i] ?? `دور ${i + 1}`,
        model: m.modelId || m.key,
      })),
      note: "محرك الملفات المخصّص: طاقمه بيتاخد من أول ٤ موديلات في خريطة السوارم — عدّل ترتيب الخريطة لتغييره.",
    },
  ];

  // تحصين ضد شكل الباك-إند: المميزات تتطبّع لنصوص (أي عنصر غريب بيتشال)
  const features = (Array.isArray(cfg?.features) ? cfg.features : [])
    .map((f) => (typeof f === "string" ? f : typeof f === "number" || typeof f === "boolean" ? String(f) : ""))
    .filter(Boolean);

  const content: ReactNode = (
    <>
      {/* إحصائيات النواة — V36: الأرقام الناقصة «—» مش قيم ملفقة */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="الموديلات النشطة" value={models.length} hint="في خريطة السوارم" />
        <StatCard label="التوازي الأقصى" value={maxParallel != null ? `×${maxParallel}` : "—"} hint="وكلاء في نفس اللحظة" tone="good" />
        <StatCard label="وكيل فرعي/مرحلة" value={caps.subagentsPerAgentPerStage ?? "—"} hint="لكل وكيل" />
        <StatCard label="السقف الكلي" value={caps.globalSubagentCap ?? "—"} hint="وكلاء فرعيين بالمهمة" />
      </div>

      {/* كروت المحركات */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {engines.map((e) => (
          <EngineCard key={e.name} e={e} />
        ))}
      </div>

      {/* قدرات النواة */}
      <SectionCard
        title="قدرات نواة السوارم"
        actions={<span dir="ltr" className="rounded-full bg-white/10 px-2.5 py-0.5 font-mono text-[10px] font-bold text-sl-dim">{cfg?.engine ?? "swarm"}</span>}
      >
        <DataRow label="أدنى عدد وكلاء" value={caps.minAgents ?? "—"} />
        <DataRow label="أقصى عدد وكلاء" value={caps.maxAgents ?? "—"} />
        <DataRow label="وكيل فرعي لكل وكيل/مرحلة" value={caps.subagentsPerAgentPerStage ?? "—"} />
        <DataRow label="سقف المرحلة الكلي" value={caps.stageTotalCap ?? "—"} />
        <DataRow label="السقف العالمي للمهمة" value={caps.globalSubagentCap ?? "—"} />
      </SectionCard>

      {/* المميزات */}
      <SectionCard title="مميزات النواة المفعّلة">
        <div className="flex flex-wrap gap-2">
          {features.map((f) => (
            <span
              key={f}
              title={f}
              className="flex items-center gap-1.5 rounded-full border border-sl-line bg-sl-surface2 px-3 py-1.5 text-[11px] font-bold text-sl-ink"
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
              {FEATURE_AR[f] ?? f}
            </span>
          ))}
          {features.length === 0 ? <p className="text-xs text-sl-dim">مفيش مميزات مرجعة من البوابة</p> : null}
        </div>
      </SectionCard>

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">غرفة المحركات</strong> هي مركز التحكم في محركات الشغل الأربعة: كل مهمة بتتنقل
        هنا — بيتقرا الهدف، تتوزّع الأدوار على الموديلات (مخطط/منفذ/محقق/مجمّع/بصريات)، ويمشي المسار بالأسهم فوق
        لحد التقرير النهائي. الشدة والتوازي بيتحددوا من إعدادات السوارم الحية.
      </p>
    </>
  );

  return (
    <PageFrame
      title="غرفة المحركات"
      icon="🚂"
      subtitle="محركات الشغل الأربعة — سوارم · توالي · عادي · ملفات"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <ErrorBanner error={`تعذر قراءة إعدادات السوارم: ${error}`} onRetry={refresh} />
      ) : null}
      {loading ? (
        <PageSkeleton rows={6} />
      ) : data ? (
        content
      ) : (
        <EmptyState
          text="إعدادات السوارم مش متاحة — مفيش رد من البوابة. الكروت بتظهر أول ما ترجع الداتا الحقيقية."
          icon="🚂"
        />
      )}
    </PageFrame>
  );
}
