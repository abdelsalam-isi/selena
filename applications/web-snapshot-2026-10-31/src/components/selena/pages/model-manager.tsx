// ═══════════════════════════════════════════════════════════════════
// إدارة الموديلات (🎛️) — صفوف ModelEntry من /api/admin/models:
// تفعيل (عرض) + شارات التوفر لكل باقة + التدوير الذكي + الملاحظات.
// التفعيل الحقيقي بيتم من لوحة الأدمن عبر PATCH /api/admin/models —
// الصفحة هنا بتعرض حالة الإنتاج الحية لكل صف.
// V36: مفيش صفوف وهمية — البوابة (هيرمس) على الإنتاج بس؛ غير كده
// حالة فراغ/خطأ صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState } from "react";
import { SlidersHorizontal, RefreshCcw, Lock, Check } from "lucide-react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote,
  EmptyState, ErrorBanner, PageSkeleton, usePlatformData,
} from "./page-kit";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

// ─── الأنواع ──────────────────────────────────────────────────────
interface ManagedModel {
  key: string;
  provider: string;
  modelId: string;
  label: string;
  kind: "free" | "paid";
  inputUsd: number | null;
  outputUsd: number | null;
  context: number | null;
  minPlan: string;
  active: boolean;
  rotation: boolean;
  note: string;
  usage: number;
}

// سلّم الباقات (بترتيب الصلاحية) — شارة لكل باقة: مفتوحة أو مقفولة
const PLAN_LADDER: { key: string; labelAr: string }[] = [
  { key: "free", labelAr: "مجاني" },
  { key: "plus", labelAr: "بلص" },
  { key: "pro", labelAr: "برو" },
  { key: "ultra", labelAr: "ألترا" },
  { key: "boss", labelAr: "بوس" },
  { key: "team", labelAr: "تيم" },
];
const planRank = (plan: string): number => {
  const i = PLAN_LADDER.findIndex((p) => p.key === plan.toLowerCase());
  return i === -1 ? 1 : i; // باقة مجهولة → نعاملها كـ plus
};

// ─── أدوات ترويض الرد الحقيقي ─────────────────────────────────────
function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const bool = (v: unknown): boolean => v === true || v === 1 || v === "true";

function normModel(m: unknown): ManagedModel | null {
  const o = asRecord(m);
  if (!o) return null;
  const provider = str(o.provider);
  const modelId = str(o.modelId) || str(o.model_id);
  if (!provider && !modelId) return null;
  const kind = str(o.kind).toLowerCase().includes("free") ? "free" : "paid";
  const inputUsd = num(o.inputUsd) ?? num(o.input_usd);
  const outputUsd = num(o.outputUsd) ?? num(o.output_usd);
  return {
    key: str(o.id) || `${provider}/${modelId}`,
    provider: provider || "openrouter",
    modelId: modelId || str(o.id),
    label: str(o.label) || str(o.name) || modelId,
    kind: kind === "paid" && inputUsd === 0 && outputUsd === 0 ? "paid" : kind,
    inputUsd,
    outputUsd,
    context: num(o.contextTokens) ?? num(o.context_tokens) ?? num(o.context),
    minPlan: (str(o.minPlan) || str(o.min_plan) || "free").toLowerCase(),
    active: bool(o.active) || bool(o.enabled),
    rotation: bool(o.rotation),
    note: str(o.note),
    usage: num(o.usageCount) ?? num(o.usage_count) ?? 0,
  };
}

function rowsFrom(payload: unknown): ManagedModel[] {
  const arr = Array.isArray(payload)
    ? payload
    : asRecord(payload)?.items ?? asRecord(payload)?.models;
  if (!Array.isArray(arr)) return [];
  return arr.map(normModel).filter((m): m is ManagedModel => m !== null);
}

// ─── فلاتر العرض ──────────────────────────────────────────────────
type Filter = "all" | "active" | "paused" | "free" | "paid";
const FILTERS: { key: Filter; labelAr: string }[] = [
  { key: "all", labelAr: "الكل" },
  { key: "active", labelAr: "المفعّلة" },
  { key: "paused", labelAr: "المتوقفة" },
  { key: "free", labelAr: "مجاني" },
  { key: "paid", labelAr: "مدفوع" },
];

// ─── الصفحة ────────────────────────────────────────────────────────
export default function ModelManagerPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<unknown>(
    "dashboard", "/api/admin/models", "GET"
  );

  const [filter, setFilter] = useState<Filter>("all");

  // V36 — الصفوف الحية بس؛ مفيش DEMO fallback
  const rows = useMemo(() => rowsFrom(data), [data]);

  const filtered = useMemo(() => {
    switch (filter) {
      case "active": return rows.filter((m) => m.active);
      case "paused": return rows.filter((m) => !m.active);
      case "free": return rows.filter((m) => m.kind === "free");
      case "paid": return rows.filter((m) => m.kind === "paid");
      default: return rows;
    }
  }, [rows, filter]);

  const activeCount = rows.filter((m) => m.active).length;
  const rotationCount = rows.filter((m) => m.rotation).length;
  const usageTotal = rows.reduce((s, m) => s + m.usage, 0);

  return (
    <PageFrame
      title="إدارة الموديلات"
      icon="🎛️"
      subtitle="صفوف الإنتاج — التفعيل والتدوير وتوفر كل باقة"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />

      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* إحصائيات */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="الموديلات المُدارة" value={rows.length.toLocaleString("ar-EG")} />
        <StatCard label="المفعّلة" value={activeCount.toLocaleString("ar-EG")} tone="good" />
        <StatCard label="في التدوير الذكي" value={rotationCount.toLocaleString("ar-EG")} hint="للمجانيين" />
        <StatCard label="إجمالي الاستخدام" value={usageTotal.toLocaleString("ar-EG")} hint="استدعاء" />
      </div>

      {/* الصفوف */}
      <SectionCard
        title="صفوف الموديلات"
        actions={
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="فلترة الموديلات">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                aria-pressed={filter === f.key}
                className={cn(
                  "h-7 rounded-full border px-3 text-[11px] font-bold transition-colors",
                  filter === f.key
                    ? "border-violet-400/50 bg-violet-400/15 text-violet-200"
                    : "border-sl-line text-sl-dim hover:bg-white/10 hover:text-sl-ink"
                )}
              >
                {f.labelAr}
              </button>
            ))}
          </div>
        }
      >
        {loading ? (
          <PageSkeleton rows={5} />
        ) : rows.length === 0 ? (
          <EmptyState text="مفيش صفوف موديلات مرجعة — البوابة (هيرمس) متاحة على الإنتاج بس. جرّب التحديث لما تكون متاحة." icon="🎛️" />
        ) : filtered.length === 0 ? (
          <EmptyState text="مفيش موديلات تحت الفلتر ده — غيّر الفلتر." icon="🎛️" />
        ) : (
          <div className="flex flex-col gap-3">
            {filtered.map((m) => (
              <div
                key={m.key}
                className="rounded-2xl border border-sl-line bg-sl-surface2 p-4"
              >
                {/* السطر الأول: الاسم + النوع + السويتش */}
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-extrabold text-sl-ink">{m.label}</h3>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[10px] font-bold",
                          m.kind === "free"
                            ? "bg-emerald-400/15 text-emerald-300"
                            : "bg-violet-400/15 text-violet-300"
                        )}
                      >
                        {m.kind === "free" ? "مجاني" : "مدفوع"}
                      </span>
                      {m.rotation ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-cyan-400/10 px-2 py-0.5 text-[10px] font-bold text-cyan-300">
                          <RefreshCcw className="h-3 w-3" aria-hidden="true" />
                          تدوير ذكي
                        </span>
                      ) : null}
                    </div>
                    <p dir="ltr" className="mt-0.5 truncate font-mono text-[10px] text-sl-dim">
                      {m.provider}/{m.modelId}
                    </p>
                  </div>

                  {/* عرض حالة التفعيل (التحكم من PATCH /api/admin/models) */}
                  <div className="flex shrink-0 flex-col items-center gap-1">
                    <Switch
                      checked={m.active}
                      tabIndex={-1}
                      aria-label={`تفعيل ${m.label} — الحالة الحالية ${m.active ? "مفعّل" : "متوقف"} — التحكم من لوحة الأدمن`}
                      className="pointer-events-none opacity-90"
                    />
                    <span className={cn("text-[10px] font-bold", m.active ? "text-emerald-300" : "text-sl-dim")}>
                      {m.active ? "شغّال" : "متوقف"}
                    </span>
                  </div>
                </div>

                {/* أرقام الصف */}
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
                  <span className="text-sl-dim">
                    السياق <span dir="ltr" className="font-bold tabular-nums text-sl-ink">{m.context ? `${Math.round(m.context / 1000)}K` : "—"}</span>
                  </span>
                  <span className="text-sl-dim">
                    {m.kind === "free" ? (
                      <>التكلفة <span className="font-bold text-emerald-300">مجاني</span></>
                    ) : (
                      <>لكل مليون <span dir="ltr" className="font-bold tabular-nums text-sl-ink">${m.inputUsd?.toFixed(2) ?? "—"} / ${m.outputUsd?.toFixed(2) ?? "—"}</span></>
                    )}
                  </span>
                  <span className="text-sl-dim">
                    الاستخدام <span className="font-bold tabular-nums text-sl-ink">{m.usage.toLocaleString("ar-EG")}</span>
                  </span>
                </div>

                {/* التوفر لكل باقة */}
                <div className="mt-3 border-t border-sl-line/60 pt-2.5">
                  <p className="mb-1.5 text-[10px] font-bold text-sl-dim">التوفر حسب الباقة</p>
                  <div className="flex flex-wrap gap-1.5">
                    {PLAN_LADDER.map((p) => {
                      const unlocked = planRank(p.key) >= planRank(m.minPlan);
                      return (
                        <span
                          key={p.key}
                          title={unlocked ? `متاح لباقة ${p.labelAr}` : `يفتح من باقة أعلى (${m.minPlan})`}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold",
                            unlocked
                              ? "bg-emerald-400/10 text-emerald-300"
                              : "bg-white/5 text-sl-dim"
                          )}
                        >
                          {unlocked ? <Check className="h-2.5 w-2.5" aria-hidden="true" /> : <Lock className="h-2.5 w-2.5" aria-hidden="true" />}
                          {p.labelAr}
                        </span>
                      );
                    })}
                  </div>
                </div>

                {/* الملاحظة */}
                {m.note ? (
                  <p className="mt-2.5 text-[11px] leading-5 text-sl-dim">ملاحظة: {m.note}</p>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <SlidersHorizontal className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
        الصفوف من <span dir="ltr" className="font-mono text-sl-ink">GET /api/admin/models</span> (جدول
        ModelEntry في الإنتاج). المفتاح المعروض بجانب كل موديل بيبين حالة التفعيل الحية — التبديل الحقيقي
        بيتم عبر <span dir="ltr" className="font-mono">PATCH /api/admin/models</span> من لوحة الأدمن وبيطبّق
        فورًا على منتقي الشات لكل المستخدمين. شارات الباقة بتوضح أدنى باقة بتفتح الموديل (مقفول يعني محتاج
        ترقية)، وشارة «تدوير ذكي» معناها الموديل ضمن مجموعة المراوحة اللي بيوازن حمل المجانيين.
      </p>
    </PageFrame>
  );
}
