// ═══════════════════════════════════════════════════════════════════
// منتقي الموديل — T5: كتالوج هيرمس الحقيقي (كل موديلات البوابة
// مع توفّرها لباقتك) للجميع + تابات المالك (التشكيلة · كتالوج
// OpenRouter · MoA · موديلات الفئات) كما هي.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check, ChevronDown, Info, Layers, Loader2, Lock, Plus, Search, Sparkles, Zap,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import { selenaApi, type HermesCatalogModelUi, type MoaConfigUi, type OpenRouterCatalogModel } from "@/lib/selena/client";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const BADGE_AR: Record<string, string> = { back: "رجع", new: "جديد" };

function useIsOwner(): boolean {
  // أمر المالك V25: «عاوز اخييار الموديل دا تخفيه نهائي… يتخفي من عند
  // الناس كلها ماعدي انا اللي هو السوبر ادمن» — السوبر أدمن بس.
  const user = useSelena((s) => s.user);
  return user?.role === "superadmin";
}

// ─── موديل باقتك (FIX-B3 / B-9) — عرض صادق لغير السوبر أدمن ────────
// المستخدمين العاديين مش بيبقوا موديلات — بيشوفوا الموديل اللي
// بيخدمهم فعليًا حسب منطق planModel في الباك-إند:
//   chat: free → models.freeUser · paying → models.paidUser
//   work: models.workUser (موحد)
// null = التدوير الذكي التلقائي (سلسلة سيلينا) — من GET
// /selena/api/models/plan-models.
interface PlanModels {
  freeUser: string | null;
  paidUser: string | null;
  workUser: string | null;
}

export function usePlanModels(): {
  plan: PlanModels | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
} {
  const [plan, setPlan] = useState<PlanModels | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    // (لا setState متزامن جوة الـeffect — التحديث بيجي مع الرد فقط)
    selenaApi
      .planModels()
      .then((p) => {
        if (!alive) return;
        setPlan(p);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setError(e instanceof Error ? e.message : "تعذر جلب موديلات الفئات");
      })
      .finally(() => {
        if (!alive) return;
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tick]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { plan, loading, error, refresh };
}

const PLAN_MODEL_FALLBACK_AR = "سيلينا (تدوير ذكي تلقائي)";

/** كارت قراءة-فقط للإعدادات — الموديلات اللي بتخدم باقتك فعليًا */
export function UserPlanModelsCard() {
  const paying = useSelena((s) => s.paying);
  const { plan, loading, error, refresh } = usePlanModels();

  const row = (label: string, hint: string, value: string | null | undefined) => (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-sl-line bg-sl-bg px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-[11px] font-bold text-sl-ink">{label}</p>
        <p className="mt-0.5 text-[10px] leading-4 text-sl-dim">{hint}</p>
      </div>
      <p dir="auto" className="min-w-0 max-w-[55%] break-words text-end font-mono text-[11px] font-bold text-violet-300">
        {loading ? "…" : value ?? PLAN_MODEL_FALLBACK_AR}
      </p>
    </div>
  );

  const chatValue = loading ? undefined : paying ? plan?.paidUser ?? null : plan?.freeUser ?? null;

  return (
    <div className="flex flex-col gap-2">
      <p className="text-[10px] leading-5 text-sl-dim">
        موديلات باقتك — الإدارة بتحدد الموديل اللي بيرد عليك حسب باقتك، وسيلينا بتكمّل بالتدوير الذكي
        تلقائيًا لو الموديل وقع. مش بتبقّى موديل — بتشوف اللي بيخدمك بس.
      </p>
      {error ? (
        <p className="flex items-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[10px] font-bold text-amber-300">
          <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
          موديلات باقتك غير متاحة دلوقتي — جرّب التحديث.
          <button
            type="button"
            onClick={refresh}
            className="ms-auto shrink-0 rounded-full border border-amber-300/40 px-2 py-0.5 text-[9px] font-bold hover:bg-amber-400/10"
          >
            إعادة
          </button>
        </p>
      ) : null}
      {row(
        "الشات العادي — باقتك",
        paying ? "للباقات المدفوعة (بلس/برو/ألترا…)" : "للباقة المجانية",
        chatValue
      )}
      {row("شات الشغل (موحّد للكل)", "نفس موديل الشغل لكل المستخدمين", loading ? undefined : plan?.workUser ?? null)}
    </div>
  );
}

// ─── تاب التشكيلة ──────────────────────────────────────────────────
function ModelRow({
  id, name, provider, contextWindow, inputCost, outputCost, roleAr, badge,
  selected, locked, onPick,
}: {
  id: string; name: string; provider: string; contextWindow: string;
  inputCost: string; outputCost: string; roleAr: string; badge: string | null;
  selected: boolean; locked: boolean; onPick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={`اختيار موديل ${name}${locked ? " (مدفوع)" : ""}`}
      className={cn(
        "flex w-full flex-col gap-0.5 rounded-xl border px-3 py-2 text-start transition-colors",
        selected ? "border-violet-400/50 bg-sl-surface2" : "border-transparent hover:border-sl-line hover:bg-white/[0.04]",
        locked && "opacity-55"
      )}
    >
      <span className="flex w-full items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-bold text-sl-ink">{name}</span>
        {badge ? (
          <span className="rounded-full bg-cyan-400/15 px-2 py-0.5 text-[10px] font-bold text-cyan-300">
            {BADGE_AR[badge] ?? badge}
          </span>
        ) : null}
        {selected ? <Check className="h-4 w-4 text-violet-300" aria-hidden="true" /> : null}
        {locked ? <Lock className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" /> : null}
      </span>
      <span className="truncate text-[11px] text-sl-dim">
        {provider} · سياق {contextWindow} · {inputCost} / {outputCost}
      </span>
      {roleAr ? <span className="truncate text-[11px] leading-5 text-sl-dim">{roleAr}</span> : null}
    </button>
  );
}

function RosterTab() {
  const roster = useSelena((s) => s.roster);
  const chatMode = useSelena((s) => s.chatMode);
  const chatModel = useSelena((s) => s.chatModel);
  const workModel = useSelena((s) => s.workModel);
  const setChatModel = useSelena((s) => s.setChatModel);
  const setWorkModel = useSelena((s) => s.setWorkModel);
  // الموديل المختار حسب الوضع اللي فاتح حاليًا
  const activeModel = chatMode === "work" ? (workModel ?? null) : (chatModel ?? null);
  const visible = useMemo(
    // «زرار الموديل الافتراضي (التدوير الذكي) ظاهر ليا أنا بس» —
    // باقي المستخدمين بياخدوا التدوير الذكي تلقائيًا من غير اختيار
    () => roster.filter((m) => (m.id ? true : true)),
    [roster]
  );

  // Smart Rotation state
  const [isRotating, setIsRotating] = useState(false);
  const [rotationHistory, setRotationHistory] = useState<Array<{id: string; name: string; success: boolean; timestamp: number}>>([]);

  const testModel = async (modelId) => {
    try {
      const res = await selenaApi.modelTest(modelId);
      return res.ok;
    } catch (err) { return false; }
  };

  const runSmartRotation = async () => {
    setIsRotating(true);
    const sortedModels = [...visible].filter(m => m.unlocked);
    for (const model of sortedModels) {
      const success = await testModel(model.id);
      setRotationHistory(prev => [{id: model.id, name: model.name, success, timestamp: Date.now()}, ...prev.slice(0, 4)]);
      if (success) {
        if (chatMode === "work") void setWorkModel(model.id || null);
        else void setChatModel(model.id || null);
        break;
      }
      await new Promise(r => setTimeout(r, 300));
    }
    setIsRotating(false);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-2 pb-2">
        <p className="text-[10px] font-bold text-violet-300/90">
          {chatMode === "work" ? "⚡ موديل شات الشغل (بيشتغل في وضع الشغل بس)" : "⚡ موديل السريع (بيشتغل في وضع السريع)"}
        </p>
        <div className="flex items-center gap-2">
          <button onClick={runSmartRotation} disabled={isRotating}
            className="text-[9px] font-bold px-2 py-1 rounded bg-violet-400/10 hover:bg-violet-400/20 transition-colors disabled:opacity-50"
            title="التدوير الذكي: يجرب الموديلات من الأقوى للأقل حتى واحد بيرد">
            {isRotating ? "جاري التدوير..." : "التدوير الذكي"}
          </button>
          {rotationHistory.length > 0 && (
            <div className="text-[8px] text-sl-dim max-w-xs truncate" title="تاريخ الاختبارات الأخيرة">
              {rotationHistory.map((h, i) => (
                <span key={i} className={`inline-block w-2 h-2 rounded-full mr-1 ${h.success ? "bg-green-400" : "bg-red-400"}`} />
              ))}
            </div>
          )}
        </div>
      </div>
      {visible.map((m) => (
        <div key={m.id || "default"} className="relative group">
          <ModelRow
            id={m.id}
            name={m.name}
            provider={m.provider}
            contextWindow={m.contextWindow}
            inputCost={m.inputCost}
            outputCost={m.outputCost}
            roleAr={m.roleAr}
            badge={m.badge}
            selected={(m.id || null) === (activeModel || null)}
            locked={!m.unlocked}
            onPick={() => {
              if (!m.unlocked) {
                toast({ title: "الموديل ده للباقات المدفوعة 🔒", description: "طوّر باقتك من الحساب عشان تفتح التشكيلة كلها" });
                return;
              }
              if (chatMode === "work") void setWorkModel(m.id || null);
              else void setChatModel(m.id || null);
            }}
          />
          <button
            onClick={() => testModel(m.id)}
            className="absolute end-2 top-2 opacity-0 group-hover:opacity-100 transition-opacity duration-200 p-1 rounded bg-sl-surface2 hover:bg-violet-400/20 disabled:opacity-30"
            title="اختبر الموديل (يرسل طلبًا سريعًا)"
            disabled={!m.unlocked}
          >
            <Zap className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}

// ─── T5 — تاب كتالوج هيرمس (الأساسي — للجميع) ──────────────
// الكتالوج الحقيقي من البوابة (GET /selena/api/models — نفس الكاش
// المشترك مع جسر الوكيل): بحث بمعرّف الموديل + شرايح المزودين +
// شارات القدرات/السعر/القفل. المقفول شايفه بقفل صادق (سبب القفل في
// الـtooltip) — والاختيار بيتبعت {model, modelProvider} للسيرفر.
const HERMES_PAGE = 80; // كام صف يرسم قبل «عرض المزيد»

const CATALOG_REASON_AR: Record<string, string> = {
  provider_unauthenticated: "المزوّد مش موثّق على بوابة هيرمس — موديلاته مقفولة للكل",
  plan: "متاح للباقات المدفوعة — طوّر باقتك عشان تشغّله",
};

function HermesCatalogTab() {
  const catalog = useSelena((s) => s.catalog);
  const chatMode = useSelena((s) => s.chatMode);
  const chatModel = useSelena((s) => s.chatModel);
  const workModel = useSelena((s) => s.workModel);
  const chatModelProvider = useSelena((s) => s.chatModelProvider);
  const workModelProvider = useSelena((s) => s.workModelProvider);
  const setChatModel = useSelena((s) => s.setChatModel);
  const setWorkModel = useSelena((s) => s.setWorkModel);
  const [q, setQ] = useState("");
  const [providerFilter, setProviderFilter] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(HERMES_PAGE);

  const activeModel = chatMode === "work" ? (workModel ?? null) : (chatModel ?? null);
  const activeProvider = chatMode === "work" ? (workModelProvider ?? null) : (chatModelProvider ?? null);

  const filtered = useMemo(() => {
    if (!catalog) return [];
    const needle = q.trim().toLowerCase();
    const list: HermesCatalogModelUi[] = [];
    for (const p of catalog.providers) {
      if (providerFilter && p.slug !== providerFilter) continue;
      for (const m of p.models) {
        if (needle && !m.id.toLowerCase().includes(needle)) continue;
        list.push(m);
      }
    }
    return list;
  }, [catalog, q, providerFilter]);

  // فلتر/بحث جديد → نرجع لأول صفحة من النتائج (بنضبط العد في نفس
  // المعالج — بلا effect)
  const onSearch = (v: string) => {
    setQ(v);
    setVisibleCount(HERMES_PAGE);
  };
  const onProviderPick = (slug: string | null) => {
    setProviderFilter(slug);
    setVisibleCount(HERMES_PAGE);
  };

  if (!catalog) {
    return (
      <p className="flex items-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2.5 text-[11px] font-bold text-amber-300">
        <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        كتالوج هيرمس مش متاح دلوقتي — التشكيلة شغالة زي ما هي.
      </p>
    );
  }

  const pick = (m: HermesCatalogModelUi) => {
    if (!m.available) {
      toast({
        title: "الموديل ده مش متاح لباقتك 🔒",
        description: CATALOG_REASON_AR[m.reason ?? ""] ?? "اختار من المتاح لباقتك",
      });
      return;
    }
    // بيسجل في موديل الوضع اللي فاتحه + مزوّده معاه
    if (chatMode === "work") {
      void setWorkModel(m.id, m.provider);
    } else {
      void setChatModel(m.id, m.provider);
    }
  };

  const chips: { slug: string | null; label: string; count: number }[] = [
    { slug: null, label: "الكل", count: catalog.totalModels },
    ...catalog.providers.map((p) => ({ slug: p.slug, label: p.slug, count: p.count })),
  ];

  return (
    <div className="flex min-h-0 flex-col gap-2">
      {/* بحث بمعرّف الموديل */}
      <div className="relative">
        <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
        <input
          value={q}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="ابحث في كتالوج هيرمس… (ID الموديل)"
          aria-label="بحث في كتالوج هيرمس"
          className="h-9 w-full rounded-xl border border-sl-line bg-sl-surface2 ps-8 pe-3 text-xs text-sl-ink placeholder:text-sl-dim focus:border-violet-400/50 focus:outline-none"
        />
      </div>

      {/* شرايح المزودين (الكل + كل slug بعدّاده) */}
      <div className="slim-scroll flex items-center gap-1 overflow-x-auto pb-0.5">
        {chips.map((c) => {
          const on = (providerFilter ?? null) === (c.slug ?? null);
          return (
            <button
              key={c.slug ?? "__all__"}
              type="button"
              onClick={() => onProviderPick(c.slug)}
              aria-pressed={on}
              className={cn(
                "flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[10px] font-bold transition-colors",
                on
                  ? "border-violet-400/50 bg-violet-400/15 text-violet-200"
                  : "border-sl-line text-sl-dim hover:text-sl-ink"
              )}
            >
              <span dir="ltr" className="truncate">{c.label}</span>
              <span className="opacity-60">{c.count}</span>
            </button>
          );
        })}
      </div>

      {/* النتائج */}
      <div className="slim-scroll max-h-[340px] min-h-[120px] overflow-y-auto">
        {filtered.length === 0 ? (
          <p className="py-8 text-center text-xs text-sl-dim">مفيش نتائج للبحث ده</p>
        ) : (
          <>
            <p className="px-1 pb-1 text-[10px] text-sl-dim">
              {catalog.totalModels.toLocaleString("en")} موديل · {filtered.length.toLocaleString("en")} نتيجة
            </p>
            {filtered.slice(0, visibleCount).map((m) => {
              const selected = m.id === activeModel && m.provider === activeProvider;
              const lockTitle = m.available
                ? undefined
                : (CATALOG_REASON_AR[m.reason ?? ""] ?? "غير متاح");
              return (
                <button
                  key={`${m.provider}/${m.id}`}
                  type="button"
                  onClick={() => pick(m)}
                  aria-label={`اختيار موديل ${m.id}${m.available ? "" : " (غير متاح)"}`}
                  title={
                    lockTitle ??
                    (m.priced ? `دخل ${m.priced.input} · خرج ${m.priced.output}` : undefined)
                  }
                  className={cn(
                    "flex w-full flex-col gap-0.5 rounded-xl border px-2.5 py-2 text-start transition-colors",
                    selected
                      ? "border-violet-400/50 bg-sl-surface2"
                      : "border-transparent hover:border-sl-line hover:bg-white/[0.04]",
                    !m.available && "opacity-55"
                  )}
                >
                  <span className="flex w-full items-center gap-2">
                    <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-xs font-bold text-sl-ink">{m.id}</span>
                    {selected ? <Check className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" /> : null}
                    {!m.available ? <Lock className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" /> : null}
                  </span>
                  <span className="flex w-full flex-wrap items-center gap-1.5">
                    <span dir="ltr" className="shrink-0 rounded-full bg-cyan-400/15 px-1.5 py-0.5 text-[9px] font-bold text-cyan-300">{m.provider}</span>
                    {m.reasoning ? <span title="موديل استدلال" aria-label="استدلال" className="text-[10px] leading-4">🧠</span> : null}
                    {m.fast ? <span title="سريع" aria-label="سريع" className="text-[10px] leading-4">⚡</span> : null}
                    {m.free ? (
                      <span className="rounded-full bg-emerald-400/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">مجاني</span>
                    ) : null}
                    {!m.available ? (
                      <span title={lockTitle} className="rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">🔒 غير متاح</span>
                    ) : null}
                  </span>
                </button>
              );
            })}
            {filtered.length > visibleCount ? (
              <button
                type="button"
                onClick={() => setVisibleCount((v) => v + HERMES_PAGE)}
                className="mt-1 w-full rounded-xl border border-sl-line px-3 py-2 text-[11px] font-bold text-sl-dim transition-colors hover:border-violet-400/50 hover:text-violet-300"
              >
                عرض المزيد ({(filtered.length - visibleCount).toLocaleString("en")} متبقي)
              </button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

// ─── تاب كتالوج OpenRouter (المالك بس) ────────────────────────────
interface TestState {
  running: boolean;
  ok?: boolean;
  latencyMs?: number;
  reply?: string;
  error?: string;
}

function CatalogTab() {
  const [q, setQ] = useState("");
  const [onlyFree, setOnlyFree] = useState(false);
  const [models, setModels] = useState<OpenRouterCatalogModel[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [adding, setAdding] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshRoster = useSelena((s) => s.refreshRoster);

  const load = useCallback(async (query: string, free: boolean) => {
    setLoading(true);
    setErr(null);
    try {
      const r = await selenaApi.modelCatalog(query, free);
      setModels(r.models);
      setTotal(r.total);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "تعذر جلب الكتالوج");
      setModels([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void load(q.trim(), onlyFree), 350);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [q, onlyFree, load]);

  const runTest = async (id: string) => {
    setTests((t) => ({ ...t, [id]: { running: true } }));
    try {
      const r = await selenaApi.modelTest(id);
      setTests((t) => ({ ...t, [id]: { running: false, ...r } }));
    } catch (e) {
      setTests((t) => ({
        ...t,
        [id]: { running: false, ok: false, error: e instanceof Error ? e.message : "فشل التيست" },
      }));
    }
  };

  const add = async (m: OpenRouterCatalogModel) => {
    setAdding(m.id);
    try {
      await selenaApi.addCustomModel({
        id: m.id,
        name: m.name,
        provider: m.provider,
        contextWindow: m.contextLength ? `${(m.contextLength / 1000).toFixed(0)}K` : "—",
        inputCost: m.inputCost,
        outputCost: m.outputCost,
        tested: Boolean(tests[m.id]?.ok),
      });
      await refreshRoster(); // الموديل بيظهر في التشكيلة فورًا
      toast({ title: `تم تثبيت ${m.name} في التشكيلة ✓` });
    } catch (e) {
      toast({ title: "التثبيت فشل", description: e instanceof Error ? e.message : "جرّب تاني", variant: "destructive" });
    } finally {
      setAdding(null);
    }
  };

  return (
    <div className="flex min-h-0 flex-col gap-2">
      {/* بحث + فلتر مجاني */}
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
          <input
            ref={searchRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="ابحث في كل موديلات OpenRouter… (اسم أو ID)"
            aria-label="بحث في كتالوج OpenRouter"
            className="h-9 w-full rounded-xl border border-sl-line bg-sl-surface2 ps-8 pe-3 text-xs text-sl-ink placeholder:text-sl-dim focus:border-violet-400/50 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => setOnlyFree((f) => !f)}
          aria-pressed={onlyFree}
          title="المجانية بس"
          className={cn(
            "flex h-9 shrink-0 items-center gap-1 rounded-xl border px-2.5 text-[11px] font-bold transition-colors",
            onlyFree ? "border-emerald-400/50 bg-emerald-400/15 text-emerald-300" : "border-sl-line text-sl-dim hover:text-sl-ink"
          )}
        >
          <Zap className="h-3.5 w-3.5" aria-hidden="true" />
          مجاني
        </button>
      </div>

      {/* النتائج */}
      <div className="slim-scroll max-h-[340px] min-h-[120px] overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-sl-dim">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            بيجيب الكتالوج…
          </div>
        ) : err ? (
          <p className="rounded-xl border border-red-400/25 bg-red-400/5 px-3 py-2.5 text-xs text-red-300">{err}</p>
        ) : models.length === 0 ? (
          <p className="py-8 text-center text-xs text-sl-dim">مفيش نتائج للبحث ده</p>
        ) : (
          <>
            <p className="px-1 pb-1 text-[10px] text-sl-dim">{total.toLocaleString("en")} موديل — أول {models.length}</p>
            {models.map((m) => {
              const t = tests[m.id];
              return (
                <div
                  key={m.id}
                  className="group/cat flex flex-col gap-1 rounded-xl border border-transparent px-2.5 py-2 transition-colors hover:border-sl-line hover:bg-white/[0.04]"
                >
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-sl-ink">
                        {m.name}
                        {m.free ? <span className="ms-1.5 rounded-full bg-emerald-400/15 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">مجاني</span> : null}
                      </p>
                      <p className="truncate text-[10px] text-sl-dim" dir="ltr">{m.id}</p>
                    </div>
                    {/* تيست */}
                    <button
                      type="button"
                      onClick={() => void runTest(m.id)}
                      disabled={t?.running}
                      aria-label={`تيست ${m.name}`}
                      title="تيست بسيط — شغال يتثبت، مش شغلان يتشال"
                      className={cn(
                        "flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[10px] font-bold transition-colors",
                        t?.ok === true
                          ? "border-emerald-400/50 bg-emerald-400/15 text-emerald-300"
                          : t?.ok === false
                            ? "border-red-400/50 bg-red-400/10 text-red-300"
                            : "border-sl-line text-sl-dim hover:border-violet-400/50 hover:text-violet-300"
                      )}
                    >
                      {t?.running ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3 w-3" aria-hidden="true" />}
                      {t?.ok === true ? `✓ ${(t.latencyMs ?? 0)}ms` : t?.ok === false ? "فشل" : "تيست"}
                    </button>
                    {/* تثبيت */}
                    <button
                      type="button"
                      onClick={() => void add(m)}
                      disabled={adding === m.id || t?.ok === false}
                      aria-label={`تثبيت ${m.name} في التشكيلة`}
                      title="ثبّته في تشكيلتك"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-400/15 text-violet-300 transition-colors hover:bg-violet-400/30 disabled:opacity-30"
                    >
                      {adding === m.id ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                  </div>
                  <p className="truncate text-[10px] text-sl-dim">
                    سياق {(m.contextLength || 0).toLocaleString("en")} · دخل {m.inputCost} · خرج {m.outputCost}
                    {t?.reply ? <span className="ms-1 text-emerald-300/80">— رد التيست: {t.reply.slice(0, 60)}</span> : null}
                    {t?.error ? <span className="ms-1 text-red-300/80">— {t.error.slice(0, 80)}</span> : null}
                  </p>
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}

// ─── تاب MoA — خلطة الوكلاء (المالك بس) ──────────────────────────
function MoaTab() {
  const roster = useSelena((s) => s.roster);
  const [moa, setMoa] = useState<MoaConfigUi | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void selenaApi.moa().then(setMoa);
  }, []);

  const options = useMemo(() => {
    const list = [
      { id: "", name: "سلسلة سيلينا الافتراضية (تدوير ذكي)" },
      ...roster.filter((m) => m.id).map((m) => ({ id: m.id, name: m.name })),
    ];
    return list;
  }, [roster]);

  const patch = async (p: Partial<MoaConfigUi>) => {
    setSaving(true);
    try {
      const r = await selenaApi.saveMoa(p);
      setMoa(r.moa);
      toast({ title: "الخلطة اتحدثت ✓" });
    } catch (e) {
      toast({ title: "تحديث الخلطة فشل", description: e instanceof Error ? e.message : "", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  if (!moa) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-xs text-sl-dim">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> بيجيب الخلطة…
      </div>
    );
  }

  const row = (
    label: string,
    hint: string,
    value: string | null,
    field: "planner" | "executor" | "verifier"
  ) => (
    <label className="flex flex-col gap-1 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2">
      <span className="text-[11px] font-bold text-sl-ink">{label}</span>
      <span className="text-[10px] text-sl-dim">{hint}</span>
      <select
        value={value ?? ""}
        onChange={(e) => void patch({ [field]: e.target.value || null } as Partial<MoaConfigUi>)}
        disabled={saving}
        aria-label={label}
        className="h-8 w-full rounded-lg border border-sl-line bg-sl-bg px-2 text-xs text-sl-ink focus:border-violet-400/50 focus:outline-none"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="flex flex-col gap-2">
      <p className="px-1 text-[10px] leading-5 text-sl-dim">
        خلطة الوكلاء في شات الشغل — إنت اللي بتحددها وتغيّرها. المخطط بيرسم الخطة، المنفذ بيرد، والمدقق بيراجع قبل التسليم.
      </p>
      <button
        type="button"
        onClick={() => void patch({ enabled: !moa.enabled })}
        disabled={saving}
        aria-pressed={moa.enabled}
        className={cn(
          "flex items-center justify-between rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors",
          moa.enabled ? "border-violet-400/50 bg-violet-400/10 text-violet-200" : "border-sl-line text-sl-dim"
        )}
      >
        <span className="flex items-center gap-1.5">
          <Layers className="h-4 w-4" aria-hidden="true" />
          الخلطة مفعّلة في شات الشغل
        </span>
        <span className={cn("h-5 w-9 rounded-full p-0.5 transition-colors", moa.enabled ? "sl-grad-bg" : "bg-white/15")}>
          <span className={cn("block h-4 w-4 rounded-full bg-white transition-transform", moa.enabled ? "-translate-x-4" : "translate-x-0")} />
        </span>
      </button>
      {row("المخطط", "بيرسم خطة التنفيذ قبل الرد", moa.planner, "planner")}
      {row("المنفذ", "الموديل الأساسي للرد (نفس موديل الشات)", moa.executor, "executor")}
      {row("المدقق", "بيراجع الرد قبل التسليم ويضيف تنبيه لو فيه غلطة", moa.verifier, "verifier")}
    </div>
  );
}

// ─── تاب موديلات الفئات (المالك بس — أمر المالك V26): «اقدر اختار
// الموديل معين للمستخدمين المجانين… وموديل للناس اللي دافعه — وكدا
// كدا شات الشغل هيبقي عند الاثنين موحد» ──────────────────────
function PlanModelsTab() {
  const roster = useSelena((s) => s.roster);
  const [plan, setPlan] = useState<{ freeUser: string | null; paidUser: string | null; workUser: string | null } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  useEffect(() => {
    void selenaApi.planModels().then(setPlan);
  }, []);

  const options = useMemo(() => {
    const list = [
      { id: "", name: "التدوير الذكي التلقائي (فوول باك)" },
      ...roster.filter((m) => m.id).map((m) => ({ id: m.id, name: m.name })),
    ];
    return list;
  }, [roster]);

  const patch = async (p: Partial<{ freeUser: string | null; paidUser: string | null; workUser: string | null }>) => {
    if (!plan) return;
    setSaving(Object.keys(p)[0] ?? "");
    try {
      await selenaApi.savePlanModels(p);
      setPlan({ ...plan, ...p });
      toast({ title: "موديل الفئة اتثبت ✓" });
    } catch (e) {
      toast({ title: "التثبيت فشل", description: e instanceof Error ? e.message : "", variant: "destructive" });
    } finally {
      setSaving(null);
    }
  };

  if (!plan) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-xs text-sl-dim">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> بيجيب موديلات الفئات…
      </div>
    );
  }

  const row = (
    label: string,
    hint: string,
    value: string | null,
    field: "freeUser" | "paidUser" | "workUser"
  ) => (
    <label className="flex flex-col gap-1 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2">
      <span className="text-[11px] font-bold text-sl-ink">{label}</span>
      <span className="text-[10px] text-sl-dim">{hint}</span>
      <select
        value={value ?? ""}
        onChange={(e) => void patch({ [field]: e.target.value || null } as Partial<{ freeUser: string | null; paidUser: string | null; workUser: string | null }>)}
        disabled={saving === field}
        aria-label={label}
        className="h-8 w-full rounded-lg border border-sl-line bg-sl-bg px-2 text-xs text-sl-ink focus:border-violet-400/50 focus:outline-none"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="flex flex-col gap-2">
      <p className="px-1 text-[10px] leading-5 text-sl-dim">
        اختار موديل للمستخدمين المجانين وموديل للمدفوعين — شات الشغل موحد للاتنين. التدوير التلقائي فوول باك: لو الموديل وقع، اللي بعده في السلسلة يكمّل فورًا.
      </p>
      {row("موديل المجانين", "الشات العادي للمستخدمين المجانية", plan.freeUser, "freeUser")}
      {row("موديل المدفوعين", "الشات العادي للباقات المدفوعة", plan.paidUser, "paidUser")}
      {row("موديل شات الشغل (موحد)", "شات الشغل لكل المستخدمين — مجانين ومدفوعين", plan.workUser, "workUser")}
    </div>
  );
}

// ─── المنتقي الرئيسي ───────────────────────────────────────
export function ModelPicker() {
  const roster = useSelena((s) => s.roster);
  const chatModel = useSelena((s) => s.chatModel);
  const workModel = useSelena((s) => s.workModel);
  const chatModelProvider = useSelena((s) => s.chatModelProvider);
  const workModelProvider = useSelena((s) => s.workModelProvider);
  const chatMode = useSelena((s) => s.chatMode);
  const isOwner = useIsOwner();
  // T5 — كتالوج هيرمس هو التاب الأساسي (الكتالوج الحقيقي للبوابة —
  // للجميع: كل مستخدم بيشوف كل الموديلات وبيختار جوّه المتاح لباقته)
  const [tab, setTab] = useState<"hermes" | "roster" | "catalog" | "moa" | "plan">("hermes");

  // V23 (أمر المالك): المستخدم العادي عمره ما يشوف الموديل وهو بيتكلم مع
  // سيلينا — بيعرف بس إنه بيكلم سيلينا. الاختيار كله على السوبر أدمن؛
  // الموديل بيتحدد في الباكند (موديل المدفوعين/التدوير الذكي).
  if (!isOwner) {
    return (
      <span
        aria-label="سيلينا"
        title="سيلينا"
        className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border border-sl-line bg-sl-surface px-3 text-xs font-bold"
      >
        <span className="sl-grad-text truncate">سيلينا</span>
      </span>
    );
  }
  const activeModel = chatMode === "work" ? (workModel ?? null) : (chatModel ?? null);
  const activeProvider = chatMode === "work" ? (workModelProvider ?? null) : (chatModelProvider ?? null);
  const current = roster.find((m) => (m.id || null) === (activeModel || null));

  const tabs: { id: typeof tab; label: string; ownerOnly: boolean }[] = [
    { id: "hermes", label: "كتالوج هيرمس", ownerOnly: false },
    { id: "roster", label: "التشكيلة", ownerOnly: false },
    { id: "catalog", label: "كتالوج OpenRouter", ownerOnly: true },
    { id: "moa", label: "خلطة الوكلاء", ownerOnly: true },
    { id: "plan", label: "موديلات الفئات", ownerOnly: true },
  ];

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="اختيار الموديل"
          title={chatMode === "work" ? "موديل شات الشغل" : "موديل السريع"}
          className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border border-sl-line bg-sl-surface px-3 text-xs font-bold text-sl-ink transition-colors hover:bg-sl-surface2 focus-visible:outline-2 focus-visible:outline-violet-400"
        >
          {/* T5 — موديل الكتالوج (مش في التشكيلة) بيتعرض بمعرّفه + شارة المزوّد */}
          <span className="sl-grad-text truncate" dir={current ? undefined : "ltr"}>
            {current?.name ?? activeModel ?? "سيلينا (الافتراضي)"}
          </span>
          {activeProvider ? (
            <span
              dir="ltr"
              title={`المزوّد: ${activeProvider}`}
              className="shrink-0 rounded-full bg-cyan-400/15 px-1.5 py-0.5 text-[9px] font-bold text-cyan-300"
            >
              {activeProvider}
            </span>
          ) : null}
          <ChevronDown className="h-3 w-3 shrink-0 text-sl-dim" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        className="slim-scroll w-[360px] border-sl-line bg-sl-surface p-2"
      >
        <div role="tablist" aria-label="تابات الموديلات" className="mb-2 flex flex-wrap items-center gap-1 rounded-xl bg-black/25 p-1">
          {tabs
            .filter((t) => !t.ownerOnly || isOwner)
            .map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "flex-1 rounded-lg px-2 py-1.5 text-[11px] font-bold transition-colors",
                  tab === t.id ? "sl-grad-bg text-white" : "text-sl-dim hover:text-sl-ink"
                )}
              >
                {t.label}
              </button>
            ))}
        </div>
        {tab === "hermes" ? (
          <HermesCatalogTab />
        ) : tab === "roster" ? (
          <RosterTab />
        ) : tab === "catalog" ? (
          <CatalogTab />
        ) : tab === "moa" ? (
          <MoaTab />
        ) : (
          <PlanModelsTab />
        )}
      </PopoverContent>
    </Popover>
  );
}
