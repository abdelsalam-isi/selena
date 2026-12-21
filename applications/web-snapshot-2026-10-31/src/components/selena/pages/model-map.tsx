// ═══════════════════════════════════════════════════════════════════
// خريطة الموديلات 🗺 — صفحة أدمن (وكيل FE-P8). بتعرض توجيه الأدوار
// للموديلات في محرك السوارم (GET /api/work/config): كل دور (مخطط/
// منفذ/محقق/مجمّع/بصريات) → الموديل المسند له + حجم التشكيلة. على
// الإنتاج بتستخرج الخريطة من models بالـpayload. V36: مفيش DEMO_MAP
// — الفشل/المعاينة = حالة خطأ/فراغ صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, type ReactNode } from "react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, DataRow,
  PreviewNote, PageSkeleton, ErrorBanner, EmptyState, usePlatformData,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── عقود الـpayload ──────────────────────────────────────────────
interface MapPayload {
  map?: Record<string, string>;
  roster?: number;
  models?: Array<{ key?: string; provider?: string; modelId?: string; model_id?: string; role?: string; role_hint?: string; enabled?: boolean }>;
}

// ─── أدوار التوجيه ────────────────────────────────────────────────
interface RoleMeta {
  key: string;
  ar: string;
  icon: string;
  desc: string;
}
const ROLE_ORDER: RoleMeta[] = [
  { key: "planner", ar: "المخطط", icon: "🧭", desc: "بيحوّل الهدف لخطة مراحل ومهام فرعية" },
  { key: "executor", ar: "المنفذ", icon: "⚡", desc: "بينفّذ الخطوات ويشغّل الأدوات" },
  { key: "verifier", ar: "المحقق", icon: "🔍", desc: "بيراجع مخرجات التنفيذ قبل التجميع" },
  { key: "aggregator", ar: "المجمّع", icon: "📝", desc: "بيلمّ النتايج في التقرير النهائي" },
];
const VISION_ROLE: RoleMeta = { key: "vision", ar: "البصريات", icon: "👁", desc: "تحليل الصور والفيديو ضمن المهمة" };

// ─── سهم تدفق CSS (يمين → شمال في RTL) ───────────────────────────
function FlowArrow() {
  return (
    <span aria-hidden="true" className="flex shrink-0 items-center self-center">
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

interface RoutedRole extends RoleMeta {
  model: string;
  provider: string;
}

/** استخراج الخريطة من العقد المدعوم: {map, roster} أو models من /api/work/config */
function extractRouting(payload: MapPayload | null): { routed: RoutedRole[]; vision: RoutedRole | null; roster: number; unique: number } {
  const providers = new Map<string, string>();
  const entries = new Map<string, { model: string; provider: string }>();

  const rawMap = payload?.map;
  if (rawMap && typeof rawMap === "object") {
    for (const [role, model] of Object.entries(rawMap)) {
      if (typeof model === "string" && model) entries.set(role, { model, provider: "" });
    }
  }
  // تحصين ضد شكل الباك-إند: بنشيل العناصر الفاضية/البدائية من الموديلات
  const models = (Array.isArray(payload?.models) ? payload.models : []).filter(
    (m) => Boolean(m) && typeof m === "object"
  );
  let roster = typeof payload?.roster === "number" ? payload.roster : 0;
  if (models.length > 0) {
    const enabled = models.filter((m) => (m as { enabled?: boolean })?.enabled !== false);
    for (const m of models) {
      const role = String(m.role ?? m.role_hint ?? "").trim();
      const model = String(m.modelId ?? m.model_id ?? m.key ?? "").trim();
      if (!model) continue;
      const provider = String(m.provider ?? "").trim();
      if (role && !entries.has(role)) entries.set(role, { model, provider });
      if (provider && model) providers.set(model, provider);
    }
    if (!roster) roster = (enabled.length || models.length);
  }

  const ordered: RoutedRole[] = [];
  for (const meta of ROLE_ORDER) {
    const hit = entries.get(meta.key);
    ordered.push({ ...meta, model: hit?.model ?? "—", provider: hit?.provider ?? providers.get(hit?.model ?? "") ?? "" });
    entries.delete(meta.key);
  }
  let vision: RoutedRole | null = null;
  const visionHit = entries.get(VISION_ROLE.key);
  if (visionHit) {
    vision = { ...VISION_ROLE, model: visionHit.model, provider: visionHit.provider ?? providers.get(visionHit.model) ?? "" };
    entries.delete(VISION_ROLE.key);
  }
  for (const [role, hit] of entries) {
    ordered.push({ key: role, ar: role, icon: "🎯", desc: "دور مخصوص من خريطة السوارم", model: hit.model, provider: hit.provider });
  }

  const allModels = new Set<string>();
  for (const r of ordered) if (r.model && r.model !== "—") allModels.add(r.model);
  if (vision?.model) allModels.add(vision.model);

  return { routed: ordered, vision, roster: roster || allModels.size, unique: allModels.size };
}

function RoleCard({ r, compact }: { r: RoutedRole; compact?: boolean }) {
  return (
    <article
      className={cn(
        "flex min-w-[8.5rem] flex-1 flex-col gap-2 rounded-2xl border border-sl-line bg-sl-surface p-3",
        compact && "sm:flex-none sm:basis-[calc(25%-0.75rem)]"
      )}
    >
      <header className="flex items-center gap-2">
        <span aria-hidden="true" className="text-xl">{r.icon}</span>
        <div className="min-w-0">
          <h3 className="truncate text-sm font-extrabold text-sl-ink">{r.ar}</h3>
          <p className="truncate text-[10px] text-sl-dim">{r.key}</p>
        </div>
      </header>
      {!compact ? <p className="text-[11px] leading-5 text-sl-dim">{r.desc}</p> : null}
      <div className="mt-auto flex flex-col gap-1">
        <span
          dir="ltr"
          className="block truncate rounded-lg border border-violet-400/30 bg-violet-400/10 px-2.5 py-1.5 text-center font-mono text-[11px] font-bold text-sl-ink"
          title={r.model}
        >
          {r.model}
        </span>
        {r.provider ? (
          <span dir="ltr" className="block truncate text-center font-mono text-[10px] text-sl-dim">{r.provider}</span>
        ) : null}
      </div>
    </article>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function ModelMapPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<MapPayload>(
    "swarm", "/api/work/config", "GET"
  );

  // V36: داتا حقيقية بس — null = خريطة فاضية صادقة (مفيش ?? DEMO_MAP)
  const { routed, vision, roster, unique } = useMemo(() => extractRouting(data), [data]);
  const hasData = routed.some((r) => r.model !== "—") || Boolean(vision);
  // V36: بنعد الأدوار المسندة فعليًا بس (مش كل خانات القالب)
  const assignedCount = routed.filter((r) => r.model !== "—").length + (vision ? 1 : 0);

  const content: ReactNode = (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="الأدوار المسندة" value={assignedCount} hint="في خط التوجيه" />
        <StatCard label="حجم التشكيلة" value={roster} hint="موديلات مرصودة" tone="good" />
        <StatCard label="موديلات فريدة" value={unique} hint="فعليًا في الخريطة" />
        <StatCard label="قناة البصريات" value={vision ? "مفعّلة" : "غير مسندة"} tone={vision ? "good" : "warn"} hint={vision?.model ?? "—"} />
      </div>

      {hasData ? (
        <>
          {/* خط التوجيه */}
          <SectionCard title="خط توجيه الأدوار — من الهدف للتقرير">
            <div className="flex flex-wrap items-stretch gap-2">
              {routed.map((r, i) => (
                <div key={r.key} className="contents">
                  {i > 0 ? <FlowArrow /> : null}
                  <RoleCard r={r} compact />
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] leading-5 text-sl-dim">
              كل مهمة بتمشي من اليمين للشمال: المخطط بيفكّك الهدف، المنفّذين شغالين بالتوازي، المحقق بيراجع،
              والمجمّع بيكتب التقرير — وكل دور بيتوجّه لموديله المسند فوق.
            </p>
          </SectionCard>

          {/* البصريات — قناة جانبية */}
          {vision ? (
            <SectionCard
              title="القناة الجانبية — البصريات"
              actions={<span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold text-sl-dim">بتشتغل جنب الخط</span>}
            >
              <RoleCard r={vision} />
            </SectionCard>
          ) : null}

          {/* تفاصيل الإسناد */}
          <SectionCard title="تفاصيل الإسناد">
            {routed.map((r) => (
              <DataRow
                key={r.key}
                label={`${r.icon} ${r.ar}`}
                value={
                  <span className="flex items-center gap-2">
                    <span dir="ltr" className="font-mono text-xs">{r.model}</span>
                    {r.provider ? (
                      <span dir="ltr" className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-sl-dim">{r.provider}</span>
                    ) : null}
                  </span>
                }
              />
            ))}
            {vision ? (
              <DataRow
                label={`${vision.icon} ${vision.ar}`}
                value={
                  <span className="flex items-center gap-2">
                    <span dir="ltr" className="font-mono text-xs">{vision.model}</span>
                    {vision.provider ? (
                      <span dir="ltr" className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-sl-dim">{vision.provider}</span>
                    ) : null}
                  </span>
                }
              />
            ) : null}
          </SectionCard>
        </>
      ) : (
        <EmptyState text="الخريطة فاضية — مفيش موديلات مسندة لأدوار في إعدادات السوارم." icon="🗺" />
      )}

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">خريطة الموديلات</strong> هي عقل التوجيه في محرك السوارم: بدل ما موديل واحد
        يعمل كل حاجة، كل دور بياخد الموديل الأنسب ليه — تخطيط أعمق بهيرمس، تنفيذ أسرع بديبسيك، وتحليل بصري بكوين.
        التشكيلة بتتحدث من لوحة «محركات المنصة» للسوبر أدمن.
      </p>
    </>
  );

  return (
    <PageFrame
      title="خريطة الموديلات"
      icon="🗺"
      subtitle="توجيه الأدوار للموديلات — مخطط · منفذ · محقق · مجمّع · بصريات"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <ErrorBanner error={`تعذر قراءة خريطة السوارم: ${error}`} onRetry={refresh} />
      ) : null}
      {loading ? <PageSkeleton rows={5} /> : content}
    </PageFrame>
  );
}
