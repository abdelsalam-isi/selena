// ═══════════════════════════════════════════════════════════════════
// الموديلات المجانية (🆓) — أمر المالك 2026-10-08: زرار مستقل في كتالوج
// هرمس فيه كل الموديلات المجانية من كل المصادر (models.dev + OpenRouter
// الحي) + سلسلة التدوير الذكي. المصدر: GET /api/admin/model-catalog/free-catalog
// (كاش الـscan اللي بيتحدّث تلقائي كل يوم 12 بالليل).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Search, Sparkles, Zap } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  PreviewNote,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
  usePlatformData,
} from "./page-kit";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ─── عقد الرد من الباك-إند ──
interface FreeModelEntry {
  provider: string;
  provider_name?: string;
  model: string;
  name: string;
  context?: number | null;
  max_output?: number | null;
  reasoning?: boolean;
  tool_call?: boolean;
  availability?: string;
  referenced_in_live_config?: boolean;
}
interface FreeSection {
  name: string;
  models: FreeModelEntry[];
}
interface FreeCatalog {
  generated_at?: string;
  scope?: string;
  total_free?: number;
  providers?: number;
  sections?: FreeSection[];
  counts?: Record<string, number>;
  cached?: boolean;
}

const AR_AR: Record<string, string> = {
  "Free Chat Models": "شات",
  "Free Reasoning Models": "استنتاج",
  "Free Vision Models": "رؤية",
  "Free Image Models": "صور",
  "Free STT Models": "تحويل كلام",
  "Free TTS Models": "نطق",
  "Free Video Models": "فيديو",
  "Free Audio/Music Models": "صوت/موسيقى",
};

const fmtCtx = (ctx?: number | null): string =>
  ctx ? `${Math.round(ctx / 1000)}K` : "—";

// ─── الصفحة ────────────────────────────────────────────────────────
export default function FreeModelsPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<FreeCatalog>(
    "dashboard",
    "/api/admin/model-catalog/free-catalog",
    "GET"
  );

  const [query, setQuery] = useState("");
  const [activeSection, setActiveSection] = useState<string>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [rotation, setRotation] = useState<{ enabled: boolean; preferredModel: string | null; excludedIds: string[]; rotationChain: string[] } | null>(null);
  const [rotationSaving, setRotationSaving] = useState(false);
  const [rotationError, setRotationError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/selena/api/models/free-rotation", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j?.error?.message ?? "تعذر تحميل إعداد التدوير");
        return j;
      })
      .then((j) => { if (alive) setRotation(j); })
      .catch((e) => { if (alive) setRotationError((e as Error).message); });
    return () => { alive = false; };
  }, []);

  const saveRotation = useCallback(async (patch: Partial<{ enabled: boolean; preferredModel: string | null; excludedIds: string[] }>) => {
    const previous = rotation;
    const optimistic = { enabled: previous?.enabled ?? true, preferredModel: previous?.preferredModel ?? null, excludedIds: previous?.excludedIds ?? [], rotationChain: previous?.rotationChain ?? [], ...patch };
    setRotation(optimistic);
    setRotationSaving(true);
    setRotationError(null);
    try {
      const r = await fetch("/selena/api/models/free-rotation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error?.message ?? "تعذر حفظ الإعداد");
      setRotation({ enabled: j.enabled, preferredModel: j.preferredModel, excludedIds: j.excludedIds, rotationChain: Array.isArray(j.rotationChain) ? j.rotationChain : [] });
    } catch (e) {
      setRotation(previous);
      setRotationError((e as Error).message);
    } finally {
      setRotationSaving(false);
    }
  }, [rotation]);

  const catalog = (data && typeof data === "object" && !Array.isArray(data)) ? data : null;
  const sections = catalog?.sections ?? [];

  // كل الصفوف مسطّحة (مع اسم القسم)
  const allRows = useMemo(() => {
    const out: (FreeModelEntry & { section: string })[] = [];
    for (const s of sections) {
      for (const m of s.models || []) out.push({ ...m, section: s.name });
    }
    return out;
  }, [sections]);

  const filtered = useMemo(() => {
    let rows = allRows;
    if (activeSection !== "all") rows = rows.filter((r) => r.section === activeSection);
    const q = query.trim().toLowerCase();
    if (q) {
      rows = rows.filter((m) =>
        `${m.name} ${m.model} ${m.provider} ${m.provider_name ?? ""}`.toLowerCase().includes(q)
      );
    }
    return rows;
  }, [allRows, activeSection, query]);

  // سلسلة التدوير الحقيقية: الحي فقط بعد استبعاد الميت والمستبعد يدويًا.
  const chainIds = useMemo(() => rotation?.rotationChain ?? [], [rotation?.rotationChain]);

  const copyChain = useCallback(() => {
    if (!chainIds.length) return;
    void navigator.clipboard?.writeText(JSON.stringify(chainIds.slice(0, 40), null, 1));
  }, [chainIds]);

  const refreshLive = useCallback(async () => {
    setRefreshing(true);
    try {
      const { selenaApi } = await import("@/lib/selena/client");
      await selenaApi.rpc("platform.call", {
        service: "dashboard",
        path: "/api/admin/model-catalog/free-catalog?refresh=1",
        method: "GET",
      });
      refresh();
    } catch {
      /* ignore — refresh() will surface errors */
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  const providers = useMemo(() => new Set(allRows.map((m) => m.provider)), [allRows]);
  const toolCount = allRows.filter((m) => m.tool_call).length;
  const reasonCount = allRows.filter((m) => m.reasoning).length;

  return (
    <PageFrame
      title="الموديلات المجانية"
      icon="🆓"
      subtitle="كل الموديلات المجانية (تكلفة صفر) من كل المزوّدين + سلسلة التدوير الذكي — بيتحدّث تلقائي كل يوم 12 بالليل"
      actions={
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={copyChain} className="h-8 rounded-full text-xs">
            <Zap className="me-1 h-3.5 w-3.5" /> سلسلة التدوير ({chainIds.length.toLocaleString("ar-EG")})
          </Button>
          <RefreshBtn onClick={() => void refreshLive()} loading={loading || refreshing} />
        </div>
      }
    >
      <PreviewNote show={preview} />
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* إعدادات التدوير الذكي: تشغيل/إيقاف + موديل مفضّل + استبعاد */}
      <SectionCard
        title="تحكم التدوير الذكي"
        desc="لو اخترت موديل مفضّل، هيبدأ بيه. عند فشله يكمل بالموديلات الحية من الأقوى للأقل. تقدر توقفه أو تستبعد أي موديل."
        actions={
          <Button
            variant={rotation?.enabled ? "default" : "outline"}
            size="sm"
            disabled={rotationSaving || !rotation}
            onClick={() => void saveRotation({ enabled: !(rotation?.enabled ?? true) })}
            className="rounded-full text-xs"
          >
            {rotationSaving ? "جارٍ الحفظ…" : rotation?.enabled ? "التدوير الذكي: شغّال" : "التدوير الذكي: متوقف"}
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-2 text-xs text-sl-dim">
          <span>الموديل المفضّل:</span>
          {rotation?.preferredModel ? (
            <>
              <span dir="ltr" className="rounded-full bg-emerald-400/15 px-2.5 py-1 font-mono text-emerald-200">{rotation.preferredModel}</span>
              <Button variant="outline" size="sm" disabled={rotationSaving} onClick={() => void saveRotation({ preferredModel: null })} className="h-7 rounded-full text-[11px]">إلغاء التفضيل</Button>
            </>
          ) : <span>الأقوى الحي تلقائيًا</span>}
          <span className="ms-2">· مستبعد: {(rotation?.excludedIds.length ?? 0).toLocaleString("ar-EG")}</span>
        </div>
        {rotationError ? <p role="alert" className="mt-2 text-xs text-red-300">{rotationError}</p> : null}
      </SectionCard>

      {/* إحصائيات */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard
          label="موديلات مجانية"
          value={(catalog?.total_free ?? allRows.length).toLocaleString("ar-EG")}
          tone="good"
          hint="تكلفة صفر — كل المصادر"
        />
        <StatCard label="مزوّدين" value={(catalog?.providers ?? providers.size).toLocaleString("ar-EG")} />
        <StatCard label="بتدعم الأدوات" value={toolCount.toLocaleString("ar-EG")} hint="tool-call" />
        <StatCard label="بتفكّر" value={reasonCount.toLocaleString("ar-EG")} hint="reasoning" />
      </div>

      {/* فلاتر الأقسام */}
      {sections.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveSection("all")}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs font-bold transition-colors",
              activeSection === "all"
                ? "border-emerald-400/50 bg-emerald-400/15 text-emerald-200"
                : "border-sl-line bg-sl-surface2 text-sl-dim hover:text-sl-ink"
            )}
          >
            الكل · {allRows.length.toLocaleString("ar-EG")}
          </button>
          {sections.map((s) => (
            <button
              key={s.name}
              type="button"
              onClick={() => setActiveSection(s.name)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-bold transition-colors",
                activeSection === s.name
                  ? "border-emerald-400/50 bg-emerald-400/15 text-emerald-200"
                  : "border-sl-line bg-sl-surface2 text-sl-dim hover:text-sl-ink"
              )}
            >
              {AR_AR[s.name] ?? s.name} · {(s.models?.length ?? 0).toLocaleString("ar-EG")}
            </button>
          ))}
        </div>
      ) : null}

      {/* الجدول */}
      <SectionCard
        title={activeSection === "all" ? "كل الموديلات المجانية" : (AR_AR[activeSection] ?? activeSection)}
        desc={
          catalog?.generated_at
            ? `آخر فحص: ${new Date(catalog.generated_at).toLocaleString("ar-EG")}${catalog.cached ? " · من الكاش" : " · حي"}`
            : undefined
        }
        actions={
          <div className="relative w-44 sm:w-64">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث بالاسم أو المزود…"
              aria-label="البحث في الموديلات المجانية"
              className="h-9 rounded-full bg-sl-bg pe-3 ps-9 text-xs"
            />
          </div>
        }
      >
        {loading ? (
          <PageSkeleton rows={8} />
        ) : allRows.length === 0 ? (
          <EmptyState text="لسه مفيش فحص — اضغط تحديث عشان نمسح كل المصادر دلوقتي." icon="🆓" />
        ) : filtered.length === 0 ? (
          <EmptyState text={`مفيش نتائج للبحث «${query}» — جرّب اسم تاني أو امسح البحث.`} icon="🔍" />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-sl-line">
            {/* رأس الجدول */}
            <div className="hidden md:grid md:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_76px_62px_62px_minmax(150px,1.2fr)] md:items-center md:gap-2 border-b border-sl-line bg-sl-surface2 px-4 py-2.5 text-[11px] font-extrabold text-sl-dim">
              <span>الموديل</span>
              <span>المزوّد</span>
              <span className="text-center">السياق</span>
              <span className="text-center">أدوات</span>
              <span className="text-center">تفكير</span>
              <span className="text-center">تحكم</span>
            </div>
            {/* الصفوف */}
            <div className="divide-y divide-sl-line">
              {filtered.slice(0, 400).map((m) => (
                <div
                  key={`${m.provider}:${m.model}:${m.section}`}
                  className="grid grid-cols-1 gap-1.5 px-4 py-3 md:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_76px_62px_62px_minmax(150px,1.2fr)] md:items-center md:gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-sl-ink" dir="ltr">
                        {m.name}
                      </span>
                      {m.referenced_in_live_config ? (
                        <span className="shrink-0 rounded-full bg-emerald-400/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                          مستخدم
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate font-mono text-[11px] text-sl-dim" dir="ltr">
                      {m.model}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate rounded-full bg-sl-surface2 px-2 py-0.5 text-[10px] font-bold text-sl-dim">
                      {m.provider_name ?? m.provider}
                    </span>
                    <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                      {AR_AR[m.section] ?? m.section}
                    </span>
                  </div>
                  <span className="text-center font-mono text-xs text-sl-ink tabular-nums">
                    {fmtCtx(m.context)}
                  </span>
                  <span className="text-center text-xs">{m.tool_call ? "✅" : "—"}</span>
                  <span className="text-center text-xs">{m.reasoning ? "🧠" : "—"}</span>
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    <Button
                      variant={rotation?.preferredModel === m.model ? "default" : "outline"}
                      size="sm"
                      disabled={!rotation || rotationSaving || !chainIds.includes(m.model)}
                      title={chainIds.includes(m.model) ? "تقديم الموديل لبداية السلسلة" : "الموديل مش ضمن السلسلة الحية الحالية"}
                      onClick={() => void saveRotation({ preferredModel: rotation?.preferredModel === m.model ? null : m.model })}
                      className="h-7 rounded-full px-2 text-[10px]"
                    >
                      {rotation?.preferredModel === m.model ? "المفضّل ★" : "ابدأ بيه"}
                    </Button>
                    <Button
                      variant={rotation?.excludedIds.includes(m.model) ? "destructive" : "outline"}
                      size="sm"
                      disabled={!rotation || rotationSaving || !chainIds.includes(m.model)}
                      title={chainIds.includes(m.model) ? "استبعاد الموديل من التدوير" : "الموديل مش ضمن السلسلة الحية الحالية"}
                      onClick={() => {
                        const old = rotation?.excludedIds ?? [];
                        const next = old.includes(m.model) ? old.filter((id) => id !== m.model) : [...old, m.model];
                        void saveRotation({ excludedIds: next });
                      }}
                      className="h-7 rounded-full px-2 text-[10px]"
                    >
                      {rotation?.excludedIds.includes(m.model) ? "استرجع" : "استبعد"}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            {filtered.length > 400 ? (
              <div className="border-t border-sl-line bg-sl-surface2 px-4 py-2 text-center text-[11px] text-sl-dim">
                بنعرض أول ٤٠٠ من {filtered.length.toLocaleString("ar-EG")} — استخدم البحث للتضييق.
              </div>
            ) : null}
          </div>
        )}
      </SectionCard>

      {/* ملاحظة المصدر */}
      <div className="rounded-2xl border border-sl-line bg-sl-surface2/50 p-3 text-[11px] leading-relaxed text-sl-dim">
        <Sparkles className="me-1 inline h-3.5 w-3.5 text-emerald-300" />
        المصدر: <span dir="ltr" className="font-mono text-sl-ink">GET /api/admin/model-catalog/free-catalog</span> — مسح كامل
        لـmodels.dev + OpenRouter الحي. الفحص التلقائي كل يوم <b>12 بالليل</b>. «مجاني» = تكلفة صفر (prompt + completion).
      </div>
    </PageFrame>
  );
}
