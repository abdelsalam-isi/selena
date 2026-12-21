// ═══════════════════════════════════════════════════════════════════
// صفحة «مركز القدرات» 🧭 — مركز تجميع لاكتشاف قدرات سيلينا الحقيقية
// (Phase 2 Continuation — Hub expansion). البيانات من GET
// /selena/api/catalog (بوابة الخادم لخدمة الكتالوج على المضيف) + سجل
// القدرات المحلي — بلا بيانات وهمية: أي فشل = خطأ صادق + إعادة
// محاولة. الأدوار مفلترة على الخادم (المستخدم العادي يرى المفعّل
// فقط، وبلا بيانات داخلية خام). تبويبات: الكل / الإضافات / خوادم
// MCP / المهارات / قدرات سيلينا. داخل الإضافات: بحث حقيقي + 15
// تصنيفًا + 5 مرشحات حالة — كلها تُنفذ على الخادم قبل الترقيم.
// زر «جرّبها في الشات» يعبّئ الكومبوزر فعلًا بموجّه مشتق من إجراء
// حقيقي (انظر plugin-detail.tsx) — أبدًا موجّه أعمى باسم الإضافة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import { Search, RefreshCw } from "lucide-react";
import { PageFrame, PageSkeleton, EmptyState, ErrorBanner } from "./page-kit";
import { prefillComposer } from "../chat/composer";
import { PluginDetail, deriveTryPrompt, displayName, testedView, whatItDoes, type HubPlugin } from "./plugin-detail";

type Kind = "all" | "plugins" | "mcp" | "skills" | "capabilities";

const TABS: { id: Kind; label: string }[] = [
  { id: "all", label: "الكل" },
  { id: "plugins", label: "الإضافات" },
  { id: "mcp", label: "خوادم MCP" },
  { id: "skills", label: "المهارات" },
  { id: "capabilities", label: "قدرات سيلينا" },
];

const CATS: { key: string; ar: string }[] = [
  { key: "smart-home", ar: "المنزل الذكي" },
  { key: "communication", ar: "التواصل" },
  { key: "files", ar: "الملفات" },
  { key: "calendar", ar: "التقويم" },
  { key: "research", ar: "البحث" },
  { key: "finance", ar: "المالية" },
  { key: "media", ar: "الوسائط" },
  { key: "development", ar: "التطوير" },
  { key: "automation", ar: "الأتمتة" },
  { key: "education", ar: "التعليم" },
  { key: "business", ar: "الأعمال" },
  { key: "data", ar: "البيانات" },
  { key: "ai", ar: "الذكاء الاصطناعي" },
  { key: "productivity", ar: "الإنتاجية" },
  { key: "other", ar: "أخرى" },
];

const STATUSES: { id: string; label: string }[] = [
  { id: "", label: "كل الحالات" },
  { id: "available", label: "متاح" },
  { id: "connected", label: "متصل" },
  { id: "needs-connection", label: "يحتاج ربط حساب" },
  { id: "needs-configuration", label: "يحتاج إعداد" },
  { id: "unavailable", label: "غير متاح" },
];

// إجراءات سريعة حقيقية فقط — كل زر مدعوم بأداة مفعّلة مثبتة (MCP أو
// إضافة). لا زر ترجمة (لا سيرفر ترجمة مثبّت) ولا توليد صور (لا أداة
// توليد صور مثبتة) — انظر وثيقة الاستمرارية.
const HUB_QUICK: { label: string; prompt: string }[] = [
  { label: "🌦 الطقس", prompt: "استخدم سيرفر MCP «weather» وهات طقس: " },
  { label: "📚 بحث علمي", prompt: "استخدم سيرفر arXiv (arxiv-ai/arxiv-papers) وابحث في الأوراق عن: " },
  { label: "💹 مالية (قراءة فقط)", prompt: "قراءة فقط (لا صفقات ولا أوامر): استخدم سيرفر MCP «yahoo-finance» وهات بيانات: " },
  { label: "📅 العطل وأيام العمل", prompt: "استخدم إضافة «public-holidays» وهات العطل الرسمية في: " },
  { label: "🧮 حسابات وتحليل", prompt: "استخدم سيرفر MCP «mcpcalc» واحسب/حلّل: " },
  { label: "🖼️ تحويل لصورة", prompt: "استخدم سيرفر MCP «html2img» وحوّل للصورة: " },
];

const PAGE_SIZE = 24;

// SKILLS-LAYER: ألوان حالة اختبار المهارة (ليست حالات الإضافات).
function skillStatusColor(status: string): string {
  switch (status) {
    case "load": return "border-sky-400/40 bg-sky-400/10 text-sky-300";
    case "needs-credential": return "border-violet-400/40 bg-violet-400/10 text-violet-300";
    default: return "border-slate-400/40 bg-slate-400/10 text-slate-300";
  }
}

function formatSize(size: unknown): string {
  if (typeof size !== "number" || size <= 0) return "الحجم غير متاح";
  if (size >= 1024) return `${(size / 1024).toFixed(1)} ك.ب`;
  return `${size} بايت`;
}

function statusColor(status: string): string {
  switch (status) {
    case "available": return "border-emerald-400/40 bg-emerald-400/10 text-emerald-300";
    case "connected": return "border-sky-400/40 bg-sky-400/10 text-sky-300";
    case "needs-connection": return "border-violet-400/40 bg-violet-400/10 text-violet-300";
    case "needs-configuration": return "border-amber-400/40 bg-amber-400/10 text-amber-300";
    default: return "border-slate-400/40 bg-slate-400/10 text-slate-300";
  }
}

type AnyObj = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

function PluginCard({ p, onDetail }: { p: HubPlugin; onDetail: () => void }) {
  const { view, tested } = testedView(p);
  const tryPrompt = deriveTryPrompt(view, p.tools);
  const actions = p.actions ?? [];
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-100">{displayName(p.name)}</span>
        <span className={`rounded-full border px-2 py-0.5 text-xs ${statusColor(view.status)}`}>{view.statusAr}</span>
        <span className="rounded-full border border-white/10 px-2 py-0.5 text-xs text-slate-300">{p.categoryAr}</span>
        <span className="rounded-full border border-white/10 px-2 py-0.5 text-xs text-slate-300">{p.enabled ? "مفعّلة" : "معطّلة"}</span>
        {p.n_tools > 0 && <span className="rounded-full border border-white/10 px-2 py-0.5 text-xs text-slate-300">{p.n_tools} إجراء</span>}
      </div>
      <p className="mt-1 text-sm text-slate-400">{whatItDoes(p)}</p>
      {tested ? (
        <p className="mt-1 text-xs text-slate-500">اختبار حي 2026-11-02: {tested.verdict} — {tested.note}</p>
      ) : (
        <p className="mt-1 text-xs text-slate-500">غير مختبرة فرديًا — مدرجة من الكتالوج فقط.</p>
      )}
      <p className="mt-1 text-xs text-slate-500">{p.statusReason} {p.howTo}</p>
      {actions.length > 0 && (
        <p className="mt-2 text-xs text-slate-500">من إجراءاتها: {actions.slice(0, 3).join("، ")}{actions.length > 3 ? "…" : ""}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {tryPrompt && (
          <button type="button" onClick={() => prefillComposer(tryPrompt)}
            className="rounded-full border border-amber-400/40 bg-amber-400/10 px-4 py-1.5 text-sm text-amber-200">
            جرّبها في الشات
          </button>
        )}
        <button type="button" onClick={onDetail}
          className="rounded-full border border-white/10 px-4 py-1.5 text-sm text-slate-300">
          التفاصيل
        </button>
      </div>
    </div>
  );
}

export default function CapabilityCenterPage() {
  const [kind, setKind] = useState<Kind>("all");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [data, setData] = useState<AnyObj | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<HubPlugin | null>(null);
  const [selectedSkill, setSelectedSkill] = useState<AnyObj | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 400);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ kind });
      if (kind !== "all") {
        params.set("limit", String(PAGE_SIZE));
        params.set("offset", String(offset));
      }
      if (debouncedQ.trim()) params.set("q", debouncedQ.trim());
      if (kind === "plugins" || kind === "skills") {
        if (category) params.set("category", category);
      }
      if (kind === "plugins") {
        if (status) params.set("status", status);
      }
      const r = await fetch(`/selena/api/catalog?${params.toString()}`, {
        signal: AbortSignal.timeout(30000),
      });
      const j = (await r.json().catch(() => null)) as AnyObj | null;
      if (!r.ok) throw new Error((j?.error as { message?: string })?.message || "تعذّر تحميل الكتالوج");
      setData(j);
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذّر تحميل الكتالوج");
    } finally {
      setLoading(false);
    }
  }, [kind, offset, debouncedQ, category, status]);

  useEffect(() => { void load(); }, [load]);

  const switchTab = (k: Kind) => {
    setKind(k); setOffset(0); setQ(""); setDebouncedQ("");
    setCategory(""); setStatus(""); setSelected(null); setSelectedSkill(null);
  };

  const isAdmin = data?.isAdmin === true;
  const items = Array.isArray(data?.items) ? (data!.items as AnyObj[]) : [];
  const total = typeof data?.total === "number" ? data!.total : null;
  const cats = Array.isArray(data?.categories) && (data!.categories as AnyObj[]).length > 0
    ? (data!.categories as AnyObj[]).map((c) => ({ key: str(c.key), ar: str(c.ar) }))
    : CATS;

  const allPlugins = data?.plugins as AnyObj | undefined;
  const allMcp = data?.mcp as AnyObj | undefined;
  const allCaps = data?.capabilities as AnyObj | undefined;
  const counts = data?.counts as AnyObj | undefined;

  return (
    <PageFrame title="مركز القدرات" icon="🧭" subtitle="كل قدرات سيلينا الحقيقية في مكان واحد — إضافات، خوادم MCP، مهارات، وقدرات المنصة. الأرقام من الكتالوج الحي، والبحث والتصنيف والحالة والترقيم من الخادم.">
      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.id} type="button" onClick={() => switchTab(t.id)}
            className={`rounded-full border px-4 py-2 text-sm ${kind === t.id ? "border-amber-400/60 bg-amber-400/15 text-amber-200" : "border-white/10 text-slate-300"}`}>
            {t.label}
          </button>
        ))}
      </div>

      {kind !== "all" && (
        <div className="relative mt-4">
          <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} placeholder="ابحث بالاسم أو الوصف…"
            className="w-full rounded-xl border border-white/10 bg-white/5 py-2.5 pr-10 pl-4 text-sm text-slate-100 placeholder:text-slate-500" />
        </div>
      )}

      {kind === "plugins" && (
        <div className="mt-3 flex flex-wrap gap-2">
          <select value={category} onChange={(e) => { setCategory(e.target.value); setOffset(0); }}
            className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-slate-200">
            <option value="">كل التصنيفات</option>
            {cats.map((c) => <option key={c.key} value={c.key}>{c.ar}</option>)}
          </select>
          <select value={status} onChange={(e) => { setStatus(e.target.value); setOffset(0); }}
            className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-sm text-slate-200">
            {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </div>
      )}

      {loading && <PageSkeleton />}
      {error && !loading && <ErrorBanner error={error} onRetry={load} />}

      {!loading && !error && kind === "all" && data && (
        <div className="mt-4 flex flex-col gap-4">
          {counts && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="text-sm text-slate-400">الإضافات (Plugins)</div>
                <div className="mt-1 text-2xl font-bold text-slate-100">{String(((counts.plugins as AnyObj) ?? {}).installed ?? "—")} مثبّتة · {String(((counts.plugins as AnyObj) ?? {}).enabled ?? "—")} مفعّلة</div>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="text-sm text-slate-400">خوادم MCP</div>
                <div className="mt-1 text-2xl font-bold text-slate-100">{String(((counts.mcp as AnyObj) ?? {}).configured ?? "—")} مهيّأة · {String(((counts.mcp as AnyObj) ?? {}).enabled ?? "—")} مفعّلة</div>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="text-sm text-slate-400">المهارات (Skills)</div>
                <div className="mt-1 text-2xl font-bold text-slate-100">{String((((counts.skills as AnyObj) ?? {}).total) ?? "—")} مهارة</div>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="text-sm text-slate-400">قدرات سيلينا</div>
                <div className="mt-1 text-2xl font-bold text-slate-100">{String(counts.capabilities_total ?? "—")} قدرة موثّقة</div>
              </div>
            </div>
          )}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
            <div className="text-sm font-bold text-slate-200">إجراءات سريعة — تضغط فتملأ الكومبوزر، والتنفيذ داخل دور هرمس</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {HUB_QUICK.map((c) => (
                <button key={c.label} type="button" onClick={() => prefillComposer(c.prompt)}
                  className="rounded-full border border-white/10 px-4 py-1.5 text-sm text-slate-200">
                  {c.label}
                </button>
              ))}
            </div>
          </div>
          <div className="relative">
            <Search className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث في الكل: إضافات، MCP، قدرات…"
              className="w-full rounded-xl border border-white/10 bg-white/5 py-2.5 pr-10 pl-4 text-sm text-slate-100 placeholder:text-slate-500" />
          </div>
          {[
            { title: "إضافات", slice: allPlugins, tab: "plugins" as Kind, render: (it: AnyObj) => (
              <div key={str(it.name)} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold text-slate-100">{displayName(str(it.name))}</span>
                <span className={`rounded-full border px-2 py-0.5 text-xs ${statusColor(str(it.status))}`}>{str(it.statusAr)}</span>
                <span className="text-slate-500">{str(it.categoryAr)}</span>
              </div>
            ) },
            { title: "خوادم MCP", slice: allMcp, tab: "mcp" as Kind, render: (it: AnyObj) => (
              <div key={str(it.name)} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-semibold text-slate-100">{str(it.name)}</span>
                <span className="rounded-full border border-white/10 px-2 py-0.5 text-xs text-slate-300">{str(it.connectionState)}</span>
                <span className="text-slate-500">{num(it.n_tools)} أداة</span>
              </div>
            ) },
            { title: "قدرات سيلينا", slice: allCaps, tab: "capabilities" as Kind, render: (it: AnyObj) => (
              <div key={str(it.id)} className="text-sm">
                <span className="font-semibold text-slate-100">{str(it.nameAr)}</span>
                <span className="text-slate-500"> — {str(it.descriptionAr)}</span>
              </div>
            ) },
          ].map((sec) => (
            <div key={sec.title} className="rounded-2xl border border-white/10 bg-white/5 p-4">
              <div className="flex items-center justify-between">
                <div className="font-bold text-slate-100">{sec.title} {sec.slice ? `(${num(sec.slice.total)})` : ""}</div>
                <button type="button" onClick={() => switchTab(sec.tab)} className="text-sm text-amber-200">عرض الكل ←</button>
              </div>
              <div className="mt-2 flex flex-col gap-2">
                {sec.slice && Array.isArray(sec.slice.items) && (sec.slice.items as AnyObj[]).length > 0
                  ? (sec.slice.items as AnyObj[]).map(sec.render)
                  : <p className="text-sm text-slate-500">مفيش نتائج مطابقة.</p>}
              </div>
            </div>
          ))}
          <p className="text-xs text-slate-500">لقطة الكتالوج: {String(data.generated_at ?? "غير متاح")} — الأرقام حية من خدمة الكتالوج على المضيف؛ الصفحات المخصصة لكل قدرة موجودة في القائمة الجانبية، وهذا المركز للاكتشاف والبحث فقط.</p>
        </div>
      )}

      {!loading && !error && kind === "plugins" && (
        <>
          {selected ? (
            <PluginDetail plugin={selected} isAdmin={isAdmin} onBack={() => setSelected(null)} />
          ) : items.length === 0 ? (
            <EmptyState text="مفيش نتائج — جرّب كلمة بحث مختلفة، أو تصنيفًا/حالة مختلفة، أو ارجع لتبويب الكل." />
          ) : (
            <div className="mt-4 grid gap-3">
              {(items as unknown as HubPlugin[]).map((p, i) => (
                <PluginCard key={`${p.name}-${i}`} p={p} onDetail={() => setSelected(p)} />
              ))}
            </div>
          )}
          {!selected && total !== null && (
            <div className="mt-4 flex items-center justify-between text-sm text-slate-400">
              <span>إجمالي {total} · الصفحة {Math.floor(offset / PAGE_SIZE) + 1} من {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span>
              <span className="flex gap-2">
                <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} className="rounded-full border border-white/10 px-4 py-1.5 disabled:opacity-40">السابق</button>
                <button type="button" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)} className="rounded-full border border-white/10 px-4 py-1.5 disabled:opacity-40">التالي</button>
              </span>
            </div>
          )}
        </>
      )}

      {!loading && !error && kind === "mcp" && (
        <>
          {items.length === 0 ? (
            <EmptyState text="مفيش نتائج — جرّب كلمة بحث مختلفة." />
          ) : (
            <div className="mt-4 grid gap-3">
              {items.map((it, i) => (
                <div key={`${str(it.name)}-${i}`} className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-100">{str(it.name)}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-xs ${it.probe_ok ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300" : "border-amber-400/40 bg-amber-400/10 text-amber-300"}`}>
                      {str(it.connectionState)}
                    </span>
                    <span className="rounded-full border border-white/10 px-2 py-0.5 text-xs text-slate-300">{num(it.n_tools)} أداة موثّقة</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {it.enabled ? "مفعّل" : "معطّل"} — تُستخدم من الشات عبر دور شغل؛ السيرفرات الملوثة الفحص والسيرفر التجريبي مستبعدة من عرض المستخدم العادي على الخادم.
                  </p>
                  {isAdmin && Array.isArray(it.tools) && (it.tools as string[]).length > 0 && (
                    <p className="mt-2 text-xs text-slate-500">الأدوات (للأدمن): {(it.tools as string[]).slice(0, 8).join("، ")}{(it.tools as string[]).length > 8 ? "…" : ""}</p>
                  )}
                  <button type="button" onClick={() => prefillComposer(`استخدم سيرفر MCP «${str(it.name)}» و: `)}
                    className="mt-3 rounded-full border border-amber-400/40 bg-amber-400/10 px-4 py-1.5 text-sm text-amber-200">
                    جرّبها في الشات
                  </button>
                </div>
              ))}
            </div>
          )}
          {total !== null && (
            <div className="mt-4 flex items-center justify-between text-sm text-slate-400">
              <span>إجمالي {total} · الصفحة {Math.floor(offset / PAGE_SIZE) + 1} من {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span>
              <span className="flex gap-2">
                <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} className="rounded-full border border-white/10 px-4 py-1.5 disabled:opacity-40">السابق</button>
                <button type="button" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)} className="rounded-full border border-white/10 px-4 py-1.5 disabled:opacity-40">التالي</button>
              </span>
            </div>
          )}
        </>
      )}

      {!loading && !error && kind === "skills" && (
        <>
          {selectedSkill ? (
            <div className="mt-4 rounded-2xl border border-white/10 bg-white/5 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-100">{str(selectedSkill.name)}</span>
                <span className={`rounded-full border px-2 py-0.5 text-xs ${skillStatusColor(str(selectedSkill.status))}`}>{str(selectedSkill.statusAr)}</span>
              </div>
              {str(selectedSkill.desc)
                ? <p className="mt-2 text-sm text-slate-300">{str(selectedSkill.desc)}</p>
                : <p className="mt-2 text-sm text-slate-500">لا يوجد وصف في الكتالوج لهذه المهارة.</p>}
              <div className="mt-3 flex flex-col gap-1 text-xs text-slate-400">
                <span>التصنيف: {str(selectedSkill.category)}</span>
                <span>المصدر: {str(selectedSkill.origin)}</span>
                <span>الحجم: {formatSize(selectedSkill.size)}</span>
                <span>المسار: {str(selectedSkill.dir)}</span>
                {Array.isArray(selectedSkill.credential_vars) && (selectedSkill.credential_vars as string[]).length > 0 && (
                  <span>مفاتيح مطلوبة (أسماء فقط): {(selectedSkill.credential_vars as string[]).join("، ")}</span>
                )}
              </div>
              <p className="mt-3 text-xs text-slate-500">
                {selectedSkill.tested
                  ? "مختبرة حيًا ضمن عينة 46 مهارة (2026-11-02): ظهرت في فهرس الوكيل ومحتواها اتقري عبر skill_view. التشغيل الكامل من المحادثة غير مثبت لكل مهارة على حدة."
                  : "مُدرجة في الكتالوج ولم تُختبر فرديًا — لا تُعرض كـ«تعمل». تُحمَّل المهارة في سياق الوكيل عند ارتباطها بطلبك، والتنفيذ الكامل يثبت بالاختبار الحي فقط."}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => prefillComposer(`إيه اللي تقدر تعمله بمهارة «${str(selectedSkill.name)}»؟`)}
                  className="rounded-full border border-amber-400/40 bg-amber-400/10 px-4 py-1.5 text-sm text-amber-200">
                  اسأل عنها في الشات
                </button>
                <button type="button" onClick={() => setSelectedSkill(null)}
                  className="rounded-full border border-white/10 px-4 py-1.5 text-sm text-slate-300">
                  رجوع للنتائج
                </button>
              </div>
            </div>
          ) : (
            <>
              {!debouncedQ.trim() && !category && (
                <div className="mt-4 rounded-2xl border border-white/10 bg-white/5 p-4">
                  <div className="text-sm text-slate-300">إجمالي المهارات: <b>{String(((data?.aggregate as AnyObj) ?? {}).total ?? "—")}</b> — اكتب اسم مهارة في البحث أو اختر تصنيفًا لعرض النتائج (7,674 صفًا لا تُعرض دفعة واحدة).</div>
                  {Array.isArray(data?.top_categories) && (data!.top_categories as AnyObj[]).length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {(data!.top_categories as AnyObj[]).map((c) => (
                        <button key={str(c.category)} type="button" onClick={() => { setCategory(str(c.category)); setOffset(0); }}
                          className="rounded-full border border-white/10 px-3 py-1.5 text-xs text-slate-200">
                          {str(c.category)} ({num(c.count)})
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="mt-3 text-xs text-slate-500">حالة الاختبار من عينة حية (46 مهارة، 2026-11-02): 45 حُمّلت في فهرس الوكيل، 5 منها تحتاج مفاتيح، و1 مقيدة بـmacOS؛ باقي المهارات مُدرجة ولم تُختبر فرديًا — لا تُعرض كـ«تعمل».</p>
                </div>
              )}
              {category && (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-xs text-amber-200">التصنيف: {category}</span>
                  <button type="button" onClick={() => { setCategory(""); setOffset(0); }} className="rounded-full border border-white/10 px-3 py-1.5 text-xs text-slate-300">إلغاء التصنيف ×</button>
                </div>
              )}
              {(debouncedQ.trim() || category) && items.length === 0 ? (
                <EmptyState text="مفيش نتائج — جرّب كلمة بحث مختلفة أو تصنيفًا آخر." />
              ) : (debouncedQ.trim() || category) && (
                <div className="mt-4 grid gap-3">
                  {items.map((it, i) => (
                    <div key={str(it.dir) || `${str(it.name)}-${i}`} className="rounded-2xl border border-white/10 bg-white/5 p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-100">{str(it.name)}</span>
                        <span className={`rounded-full border px-2 py-0.5 text-xs ${skillStatusColor(str(it.status))}`}>{str(it.statusAr)}</span>
                      </div>
                      {str(it.desc)
                        ? <p className="mt-1 text-sm text-slate-400">{str(it.desc)}</p>
                        : <p className="mt-1 text-sm text-slate-500">لا يوجد وصف في الكتالوج لهذه المهارة.</p>}
                      <p className="mt-1 text-xs text-slate-500">{str(it.category)} · {str(it.origin)} · {formatSize(it.size)}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="button" onClick={() => prefillComposer(`إيه اللي تقدر تعمله بمهارة «${str(it.name)}»؟`)}
                          className="rounded-full border border-amber-400/40 bg-amber-400/10 px-4 py-1.5 text-sm text-amber-200">
                          اسأل عنها في الشات
                        </button>
                        <button type="button" onClick={() => setSelectedSkill(it)}
                          className="rounded-full border border-white/10 px-4 py-1.5 text-sm text-slate-300">
                          التفاصيل
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {total !== null && (debouncedQ.trim() || category) && (
                <div className="mt-4 flex items-center justify-between text-sm text-slate-400">
                  <span>إجمالي {total} · الصفحة {Math.floor(offset / PAGE_SIZE) + 1} من {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span>
                  <span className="flex gap-2">
                    <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} className="rounded-full border border-white/10 px-4 py-1.5 disabled:opacity-40">السابق</button>
                    <button type="button" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)} className="rounded-full border border-white/10 px-4 py-1.5 disabled:opacity-40">التالي</button>
                  </span>
                </div>
              )}
            </>
          )}
        </>
      )}

      {!loading && !error && kind === "capabilities" && (
        <>
          {items.length === 0 ? (
            <EmptyState text="مفيش نتائج — جرّب كلمة بحث مختلفة." />
          ) : (
            <div className="mt-4 grid gap-3">
              {items.map((it, i) => (
                <div key={`${str(it.id)}-${i}`} className="rounded-2xl border border-white/10 bg-white/5 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-100">{str(it.nameAr)}</span>
                    <span className="rounded-full border border-white/10 px-2 py-0.5 text-xs text-slate-300">{str(it.status)}</span>
                    <span className="rounded-full border border-white/10 px-2 py-0.5 text-xs text-slate-300">{str(it.category)}</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-400">{str(it.descriptionAr)}</p>
                  <button type="button" onClick={() => prefillComposer(`إيه اللي تقدر تعمله بقدرة «${str(it.nameAr)}»؟`)}
                    className="mt-3 rounded-full border border-amber-400/40 bg-amber-400/10 px-4 py-1.5 text-sm text-amber-200">
                    اسأل عنها في الشات
                  </button>
                </div>
              ))}
            </div>
          )}
          {total !== null && (
            <div className="mt-4 flex items-center justify-between text-sm text-slate-400">
              <span>إجمالي {total} · الصفحة {Math.floor(offset / PAGE_SIZE) + 1} من {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span>
              <span className="flex gap-2">
                <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} className="rounded-full border border-white/10 px-4 py-1.5 disabled:opacity-40">السابق</button>
                <button type="button" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)} className="rounded-full border border-white/10 px-4 py-1.5 disabled:opacity-40">التالي</button>
              </span>
            </div>
          )}
        </>
      )}
      <button type="button" onClick={load} className="mt-4 inline-flex items-center gap-2 rounded-full border border-white/10 px-4 py-2 text-sm text-slate-300">
        <RefreshCw className="h-4 w-4" /> تحديث
      </button>
    </PageFrame>
  );
}
