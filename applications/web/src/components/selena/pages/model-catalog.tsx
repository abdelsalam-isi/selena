// ═══════════════════════════════════════════════════════════════════
// كتالوج الموديلات (🧩) — جرد موحّد لكل موديلات المنصة من
// /api/admin/model-catalog/inventory (بيانات models.dev + صفوف الإنتاج):
// بحث فوري + جدول (الموديل/المزود/السياق/تكلفة الإدخال-الإخراج/
// حالة التفعيل) + كروت إحصائية. جرد للعرض — التفعيل في صفحة الإدارة.
// V36: مفيش كتالوج وهمي — البوابة (هيرمس) على الإنتاج بس؛ غير كده
// حالة فراغ/خطأ صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState } from "react";
import { Search, Boxes } from "lucide-react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote,
  EmptyState, ErrorBanner, PageSkeleton, usePlatformData,
} from "./page-kit";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// ─── الأنواع ──────────────────────────────────────────────────────
interface CatalogModel {
  provider: string;
  modelId: string;
  name: string;
  free: boolean;
  priceIn: number | null;
  priceOut: number | null;
  context: number | null;
  active: boolean;
  availability: "available" | "unavailable" | "unknown";
}

// ─── أدوات ترويض الرد الحقيقي ─────────────────────────────────────
function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const bool = (v: unknown): boolean => v === true || v === 1 || v === "true";

function normModel(m: unknown): CatalogModel | null {
  const o = asRecord(m);
  if (!o) return null;
  const provider = str(o.provider_id) || str(o.provider);
  const modelId = str(o.model_id) || str(o.id);
  if (!provider || !modelId) return null;
  const freeOrPaid = str(o.free_or_paid);
  const availability = str(o.availability) || str(o.status);
  return {
    provider,
    modelId,
    name: str(o.display_name) || str(o.name) || str(o.label) || modelId,
    free: freeOrPaid ? freeOrPaid.toLowerCase().startsWith("free") : num(o.price_input) === 0 && num(o.price_output) === 0,
    priceIn: num(o.price_input) ?? num(o.priceIn),
    priceOut: num(o.price_output) ?? num(o.priceOut),
    context: num(o.context_window) ?? num(o.context) ?? num(o.contextTokens),
    active: bool(o.active) || bool(o.enabled),
    availability:
      availability === "available" || availability === "unavailable"
        ? availability
        : "unknown",
  };
}

function rowsFrom(payload: unknown): CatalogModel[] {
  const arr = Array.isArray(payload)
    ? payload
    : asRecord(payload)?.models ?? asRecord(payload)?.items;
  if (!Array.isArray(arr)) return [];
  return arr.map(normModel).filter((m): m is CatalogModel => m !== null);
}

// ─── شارات صغيرة ──────────────────────────────────────────────────
function AvailDot({ a }: { a: CatalogModel["availability"] }) {
  if (a === "available")
    return <span title="متاح مباشرة" aria-label="متاح مباشرة" className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-400" />;
  if (a === "unavailable")
    return <span title="متوقف حاليًا" aria-label="متوقف حاليًا" className="inline-block h-2 w-2 shrink-0 rounded-full bg-red-400" />;
  return <span title="حالة مجهولة" aria-label="حالة مجهولة" className="inline-block h-2 w-2 shrink-0 rounded-full bg-white/30" />;
}

function ActiveBadge({ active }: { active: boolean }) {
  return (
    <span
      className={cn(
        "rounded-full px-2.5 py-0.5 text-[11px] font-bold",
        active ? "bg-emerald-400/15 text-emerald-300" : "bg-white/10 text-sl-dim"
      )}
    >
      {active ? "مفعّل" : "غير مفعّل"}
    </span>
  );
}

const fmtCtx = (ctx: number | null): string =>
  ctx ? `${Math.round(ctx / 1000)}K` : "غير معروف";

// ─── الصفحة ────────────────────────────────────────────────────────
export default function ModelCatalogPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<unknown>(
    "dashboard", "/api/admin/model-catalog/inventory", "GET"
  );

  const [query, setQuery] = useState("");

  // V36 — الصفوف الحية بس؛ مفيش DEMO fallback
  const rows = useMemo(() => rowsFrom(data), [data]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((m) =>
      `${m.name} ${m.modelId} ${m.provider}`.toLowerCase().includes(q)
    );
  }, [rows, query]);

  const providers = useMemo(() => new Set(rows.map((m) => m.provider)), [rows]);
  const freeCount = rows.filter((m) => m.free).length;

  return (
    <PageFrame
      title="كتالوج الموديلات"
      icon="🧩"
      subtitle="جرد موحّد لكل موديلات المنصة — المزود والسياق والتكلفة وحالة التفعيل"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />

      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* إحصائيات */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="الموديلات" value={rows.length.toLocaleString("ar-EG")} hint="في الجرد الكامل" />
        <StatCard label="المزودين" value={providers.size.toLocaleString("ar-EG")} />
        <StatCard label="مجاني" value={freeCount.toLocaleString("ar-EG")} tone="good" hint="مسار المجانيين" />
        <StatCard label="مدفوع" value={(rows.length - freeCount).toLocaleString("ar-EG")} hint="لباقات الدافعين" />
      </div>

      {/* الجدول */}
      <SectionCard
        title="جرد الموديلات"
        actions={
          <div className="relative w-44 sm:w-64">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث بالاسم أو المزود…"
              aria-label="البحث في كتالوج الموديلات"
              className="h-9 rounded-full bg-sl-bg pe-3 ps-9 text-xs"
            />
          </div>
        }
      >
        {loading ? (
          <PageSkeleton rows={6} />
        ) : rows.length === 0 ? (
          <EmptyState text="مفيش موديلات في الجرد — البوابة (هيرمس) متاحة على الإنتاج بس. جرّب التحديث لما تكون متاحة." icon="🧩" />
        ) : filtered.length === 0 ? (
          <EmptyState text={`مفيش نتائج للبحث «${query}» — جرّب اسم تاني أو امسح البحث.`} icon="🔍" />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-sl-line">
            {/* رأس الجدول (شاشات متوسطة فأكبر) */}
            <div className="hidden md:grid md:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_92px_150px_110px] md:items-center md:gap-2 border-b border-sl-line bg-sl-surface2 px-4 py-2.5 text-[11px] font-extrabold text-sl-dim">
              <span>الموديل</span>
              <span>المزود</span>
              <span>السياق</span>
              <span>التكلفة / مليون توكن</span>
              <span className="text-center">التفعيل</span>
            </div>

            {filtered.map((m, i) => (
              <div
                key={`${m.provider}/${m.modelId}`}
                className={cn(
                  "grid gap-x-2 gap-y-1.5 border-b border-sl-line/60 px-4 py-3 last:border-0 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_92px_150px_110px] md:items-center",
                  i % 2 === 1 && "bg-white/[0.015]"
                )}
              >
                {/* الموديل */}
                <div className="flex min-w-0 items-center gap-2">
                  <AvailDot a={m.availability} />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-extrabold text-sl-ink">{m.name}</p>
                    <p dir="ltr" className="truncate font-mono text-[10px] text-sl-dim">{m.modelId}</p>
                  </div>
                </div>

                {/* المزود */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-bold text-sl-dim md:hidden">المزود:</span>
                  <span dir="ltr" className="truncate font-mono text-xs font-semibold text-sl-dim">{m.provider}</span>
                </div>

                {/* السياق */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-bold text-sl-dim md:hidden">السياق:</span>
                  <span dir="ltr" className="text-xs font-bold tabular-nums text-sl-ink">{fmtCtx(m.context)}</span>
                </div>

                {/* التكلفة */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-bold text-sl-dim md:hidden">التكلفة:</span>
                  {m.free ? (
                    <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300">مجاني</span>
                  ) : (
                    <span dir="ltr" className="text-xs font-bold tabular-nums text-sl-ink">
                      ${m.priceIn?.toFixed(2) ?? "—"} / ${m.priceOut?.toFixed(2) ?? "—"}
                    </span>
                  )}
                </div>

                {/* التفعيل */}
                <div className="flex items-center justify-start md:justify-center">
                  <ActiveBadge active={m.active} />
                </div>
              </div>
            ))}

            <p className="px-4 py-2.5 text-[11px] text-sl-dim">
              {filtered.length.toLocaleString("ar-EG")} نتيجة — الجرد للعرض؛ التفعيل والتسعير من صفحة «إدارة الموديلات».
            </p>
          </div>
        )}
      </SectionCard>

      <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <Boxes className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
        الجرد من نقطة <span dir="ltr" className="font-mono text-sl-ink">GET /api/admin/model-catalog/inventory</span> —
        بيجمع بيانات <span dir="ltr" className="font-mono">models.dev</span> الحية (الأسعار والسياقات والقدرات) مع
        صفوف الإنتاج الفعلية، فتلاقي هنا كل الموديلات المتاحة للمزودين المرصودين عندك — النقطة الخضرا جنب الاسم
        معناها الموديل متاح مباشرة، والحمرا متوقف مؤقتًا عند مزوده.
      </p>
    </PageFrame>
  );
}
