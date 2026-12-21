// ═══════════════════════════════════════════════════════════════════
// صفحة «المميزات» ⭐ — إعلانات المنصة من dashboard GET /api/announcements
// + تاب «القدرات المتقدمة» (RPC حقيقي — أمر المالك V27).
// V36-6b: الشكل الحقيقي (selena_admin.py:1983-1998):
//   {announcements:[{id,text,kind,created_at,created_by}], window_days}
// — أول سطر من text→العنوان والباقي→المتن، kind→شريحة التصنيف
// (info→تحديث، feature→جديد، maintenance→صيانة)، created_at (epoch)→التاريخ.
// تاب «مفاتيح المميزات» وعدّاداته اتشالوا — مفيش endpoint للمستخدم
// للـflags أصلًا (كانوا أصفار دائمة).
// V36: مفيش fallback لبيانات demo — الفشل = حالة خطأ/فراغ صادقة،
// وقسم القدرات المتقدمة (rpc.discover حقيقي) شغال في كل الأحوال.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, FlaskConical, Loader2, Megaphone, Play, Sparkles } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { selenaApi } from "@/lib/selena/client";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
  PreviewNote,
  PageLinkBtn,
  usePlatformData,
} from "./page-kit";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

// ─── الأشكال الحقيقية ─────────────────────────────────────────────
interface Announcement {
  id: string;
  icon: string;
  titleAr: string;
  bodyAr: string;
  dateAr: string;
  createdAt: number | null;
  tagAr: "جديد" | "تحديث" | "صيانة";
}
interface FeaturesPayload {
  announcements?: unknown[];
  window_days?: number | null;
}

// kind الحقيقي → شريحة عربية + أيقونة + لون
const KIND_MAP: Record<string, { tagAr: Announcement["tagAr"]; icon: string; cls: string }> = {
  info: { tagAr: "تحديث", icon: "📣", cls: "bg-amber-400/15 text-amber-300" },
  feature: { tagAr: "جديد", icon: "✨", cls: "bg-emerald-400/15 text-emerald-300" },
  maintenance: { tagAr: "صيانة", icon: "🛠", cls: "bg-violet-400/15 text-violet-300" },
};

function relTimeEpoch(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return "—";
  const diffSec = Math.round((sec * 1000 - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });
  const abs = Math.abs(diffSec);
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 2592000) return rtf.format(Math.round(diffSec / 86400), "day");
  return rtf.format(Math.round(diffSec / 2592000), "month");
}

/** تطبيع إعلان حقيقي: أول سطر من text = العنوان، الباقي = المتن */
function normAnnouncement(raw: unknown, i: number): Announcement | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" ? o.id : `ann-${i}`;
  const text = typeof o.text === "string" ? o.text.trim() : "";
  if (!text) return null;
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const kind = typeof o.kind === "string" ? o.kind : "info";
  const mapped = KIND_MAP[kind] ?? KIND_MAP.info;
  const createdAt = Number.isFinite(Number(o.created_at)) ? Number(o.created_at) : null;
  return {
    id,
    icon: mapped.icon,
    titleAr: lines[0] ?? text.slice(0, 80),
    bodyAr: lines.slice(1).join(" "),
    dateAr: createdAt ? relTimeEpoch(createdAt) : "—",
    createdAt,
    tagAr: mapped.tagAr,
  };
}

// ─── شارة التصنيف ─────────────────────────────────────────────────
const TAG_CLS: Record<Announcement["tagAr"], string> = {
  جديد: "bg-emerald-400/15 text-emerald-300",
  تحديث: "bg-amber-400/15 text-amber-300",
  صيانة: "bg-violet-400/15 text-violet-300",
};

// ═══ القدرات المتقدمة (أمر المالك V27) — RPC حقيقي زي ما هو ═══
interface DiscoverMethod {
  name: string;
  labelAr: string;
  group: string;
  icon: string;
  descriptionAr: string;
  params: { name: string; type: string; required: boolean; descriptionAr: string }[];
  resultKind: string;
}

// V2-BUILD: groups/vault/subagent/rollback أُزيلت من التشغيل بضغطة واحدة —
// مرفوضة للمستخدم العادي من هرمس نفسه أو بلا صفحة/ملكية واضحة، ولا يُتجاوز
// الرفض بنجاح وهمي. تظهر كمدخلات كتالوج فقط (غير قابلة للتشغيل من هنا).
const NO_PARAM_METHODS = new Set([
  "rpc.discover", "library.list", "conversations.list", "settings.get", "models.list",
  "platform.pages", "platform.capabilities", "insights.get", "pet.gallery",
  "billing.plans",
  "tasks.list",
]);
const NOT_RUNNABLE_AR: Record<string, string> = {
  "groups.list": "مرفوضة للمستخدم العادي من هرمس — لا تشغيل من هنا",
  "vault.list": "بلا صفحة قراءة آمنة للمستخدم العادي — لا تشغيل من هنا",
  "subagent.list": "مرفوضة حيًا للمستخدم العادي (method not allowed) — لا تشغيل من هنا",
  "rollback.list": "بلا صفحة قراءة آمنة للمستخدم العادي — لا تشغيل من هنا",
};

function AdvancedCapabilities() {
  const [methods, setMethods] = useState<DiscoverMethod[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState<string | null>(null);
  const [paramValues, setParamValues] = useState<Record<string, Record<string, string>>>({});
  const [openForm, setOpenForm] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { ok: boolean; summary: string; raw: unknown }>>({});
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = (await selenaApi.rpc("rpc.discover", {})) as { methods?: DiscoverMethod[] };
      setMethods(Array.isArray(d?.methods) ? d.methods : []);
    } catch {
      setMethods([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runMethod = async (m: DiscoverMethod, withParams = false) => {
    setRunning(m.name);
    try {
      const raw = paramValues[m.name] ?? {};
      const params: Record<string, unknown> = {};
      if (withParams) {
        for (const prm of m.params) {
          const v = (raw[prm.name] ?? "").trim();
          if (prm.required && !v) throw new Error(`الباراميتر «${prm.name}» مطلوب`);
          if (!v) continue;
          params[prm.name] = prm.type === "number" ? Number(v) : prm.type === "boolean" ? v === "true" : v;
        }
      }
      const out = await selenaApi.rpc(m.name, params);
      const summary =
        typeof out === "object" && out !== null
          ? Object.keys(out as object).slice(0, 6).map((k) => `${k}: ${JSON.stringify((out as Record<string, unknown>)[k]).slice(0, 60)}`).join(" · ")
          : String(out ?? "").slice(0, 200);
      setResults((r) => ({ ...r, [m.name]: { ok: true, summary, raw: out } }));
      toast({ title: `${m.labelAr} شغالة ✓`, description: summary.slice(0, 120) });
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 200) : "فشل التنفيذ";
      setResults((r) => ({ ...r, [m.name]: { ok: false, summary: msg, raw: null } }));
      toast({ title: `${m.labelAr} فشلت`, description: msg, variant: "destructive" });
    } finally {
      setRunning(null);
    }
  };

  const filtered = useMemo(() => {
    const list = methods ?? [];
    if (!q.trim()) return list;
    const needle = q.trim().toLowerCase();
    return list.filter(
      (m) => `${m.name} ${m.labelAr} ${m.descriptionAr} ${m.group}`.toLowerCase().includes(needle)
    );
  }, [methods, q]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-xs text-sl-dim">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        بيجيب قدرات المنصة من سجل الـRPC…
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="ابحث في القدرات (الاسم/الوصف/المجموعة)…"
          aria-label="بحث في القدرات المتقدمة"
          className="h-10 w-full rounded-2xl border border-sl-line bg-sl-bg px-4 text-xs text-sl-ink placeholder:text-sl-dim focus:border-violet-400/50 focus:outline-none"
        />
      </div>
      <p className="px-1 text-[11px] text-sl-dim">
        {filtered.length.toLocaleString("en")} قدرة من {(methods ?? []).length.toLocaleString("en")} — الميثودز
        اللي بدون باراميترات بتتشغل من هنا مباشرة، والباقي من لوحة القدرات الكاملة
      </p>
      <ul className="slim-scroll flex max-h-[520px] flex-col gap-2 overflow-y-auto">
        {filtered.map((m) => {
          const res = results[m.name];
          const runnable = NO_PARAM_METHODS.has(m.name);
          return (
            <li key={m.name} className="rounded-2xl border border-sl-line bg-sl-surface2 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span aria-hidden="true" className="text-lg">{m.icon}</span>
                <p className="min-w-0 flex-1 truncate text-sm font-bold text-sl-ink">{m.labelAr}</p>
                <code dir="ltr" className="shrink-0 rounded-md bg-black/30 px-1.5 py-0.5 font-mono text-[10px] text-sl-dim">
                  {m.name}
                </code>
                {NOT_RUNNABLE_AR[m.name] ? (
                  <span className="shrink-0 rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[9px] font-bold text-amber-200">
                    {NOT_RUNNABLE_AR[m.name]}
                  </span>
                ) : runnable ? (
                  <button
                    type="button"
                    onClick={() => void runMethod(m)}
                    disabled={running === m.name}
                    aria-label={`تشغيل ${m.labelAr}`}
                    title="شغّلها الآن وشوف النتيجة الحقيقية"
                    className="flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[10px] font-bold sl-grad-bg text-white transition-opacity hover:opacity-90 disabled:opacity-40"
                  >
                    {running === m.name ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Play className="h-3 w-3" aria-hidden="true" />}
                    شغّلها
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setOpenForm(openForm === m.name ? null : m.name)}
                    className="shrink-0 rounded-full border border-sl-line px-2 py-0.5 text-[9px] font-bold text-sl-dim hover:bg-white/5"
                  >
                    {m.params.length} باراميتر — املأ وشغّل
                  </button>
                )}
              </div>
              <p className="mt-1 text-[11px] leading-5 text-sl-dim">{m.descriptionAr}</p>
              {openForm === m.name && !NOT_RUNNABLE_AR[m.name] ? (
                <div className="mt-2 flex flex-col gap-2 rounded-xl border border-sl-line bg-sl-bg p-2.5">
                  {m.params.map((prm) => (
                    <label key={prm.name} className="flex flex-col gap-1 text-[11px] font-bold text-sl-ink">
                      <span dir="ltr" className="font-mono text-[10px] text-sl-dim">{prm.name} {prm.required ? "(مطلوب)" : "(اختياري)"} — {prm.descriptionAr}</span>
                      <input
                        value={paramValues[m.name]?.[prm.name] ?? ""}
                        onChange={(e) => setParamValues((v) => ({ ...v, [m.name]: { ...(v[m.name] ?? {}), [prm.name]: e.target.value } }))}
                        placeholder={prm.descriptionAr}
                        className="h-9 rounded-lg border border-sl-line bg-sl-surface px-2 text-xs font-normal text-sl-ink"
                      />
                    </label>
                  ))}
                  <button
                    type="button"
                    onClick={() => void runMethod(m, true)}
                    disabled={running === m.name}
                    className="flex h-9 items-center justify-center gap-1 rounded-xl px-3 text-[11px] font-extrabold text-white transition-opacity hover:opacity-90 disabled:opacity-50 sl-grad-bg"
                  >
                    {running === m.name ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Play className="h-3 w-3" aria-hidden="true" />}
                    شغّل بالباراميترات دي
                  </button>
                  <p className="text-[10px] leading-4 text-sl-dim">الباراميترات بتتبعت كما كتبتها لميثود RPC حقيقي — مفيش قيم وهمية ولا تنفيذ مزيف.</p>
                </div>
              ) : null}
              {res ? (
                <div
                  className={cn(
                    "mt-2 rounded-xl border p-2.5 text-[10px] leading-5",
                    res.ok ? "border-emerald-400/25 bg-emerald-400/5 text-emerald-200" : "border-red-400/25 bg-red-400/5 text-red-300"
                  )}
                  dir="auto"
                >
                  <p className="mb-1 flex items-center gap-1 font-bold">
                    {res.ok ? "✓ نتيجة فعلية:" : (
                      <>
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" /> فشل:
                      </>
                    )}
                  </p>
                  <p dir="auto" className="break-all font-mono">{res.summary || "(فاضي)"}</p>
                </div>
              ) : null}
            </li>
          );
        })}
        {!filtered.length ? (
          <EmptyState text="مفيش قدرات مطابقة للبحث" icon="🔎" />
        ) : null}
      </ul>
      <div className="flex flex-wrap gap-2">
        <PageLinkBtn pageId="voice-lab" label="معمل الأصوات" />
        <PageLinkBtn pageId="myfiles" label="ملفاتي" />
      </div>
    </div>
  );
}

// ═══ الصفحة ═══
export default function FeaturesPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<FeaturesPayload>(
    "dashboard",
    "/api/announcements",
    "GET"
  );

  // ── تحصين ضد شكل الباك-إند: الإعلانات لازم مصفوفة كائنات
  const announcements = useMemo(
    () =>
      (Array.isArray(data?.announcements) ? data.announcements : [])
        .map(normAnnouncement)
        .filter((a): a is Announcement => a !== null),
    [data]
  );
  const newCount = announcements.filter((a) => a.tagAr === "جديد").length;
  const newest = announcements
    .map((a) => a.createdAt ?? 0)
    .filter((t) => t > 0)
    .sort((a, b) => b - a)[0];

  return (
    <PageFrame
      title="المميزات"
      icon="⭐"
      subtitle="جديد سيلينا — إعلانات المنصة والقدرات المتقدمة"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <div className="mb-3">
          <ErrorBanner error={error} onRetry={refresh} />
        </div>
      ) : null}

      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : !data ? (
        <>
          {/* V36 — الإعلانات من بوابة هيرمس على الإنتاج بس؛ قسم القدرات
              المتقدمة (rpc.discover + المشغّل الحي) محلي حقيقي فبيفضل
              شغال حتى لو الإعلانات مش متاحة */}
          <EmptyState
            text="الإعلانات من بوابة هيرمس على الإنتاج بس — مفيش بيانات وهمية هنا. جرّب التحديث لما البوابة تكون متاحة."
            icon="⭐"
          />
          <SectionCard
            title="القدرات المتقدمة والمخفية — كل قدرات الباك-إند في مكان واحد"
            desc="كل ميثود RPC متاحة على المنصة: جربها بزرار التشغيل وشوف النتيجة الحقيقية — واللي محتاجة باراميترات كاملة من لوحة القدرات (Platform Capabilities)"
          >
            <AdvancedCapabilities />
          </SectionCard>
        </>
      ) : (
        <>
          {/* إحصائيات — كلها من الرد الحقيقي */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="إعلانات نشطة" value={announcements.length} hint="داخل نافذة العرض" />
            <StatCard label="مميزات جديدة" value={newCount} tone={newCount ? "good" : "default"} hint="kind: feature" />
            <StatCard label="آخر إعلان" value={newest ? relTimeEpoch(newest) : "—"} hint={announcements[0]?.titleAr ?? ""} />
            <StatCard label="نافذة العرض" value={data?.window_days != null ? `${data.window_days} يوم` : "غير متاح"} hint="window_days" />
          </div>

          {/* تابات: إعلانات / قدرات متقدمة */}
          <Tabs defaultValue="announcements" dir="rtl" className="mt-4">
            <TabsList className="bg-sl-surface2 p-1">
              <TabsTrigger value="announcements" className="gap-1.5 data-[state=active]:bg-white/10">
                <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
                الإعلانات ({announcements.length})
              </TabsTrigger>
              <TabsTrigger value="advanced" className="gap-1.5 data-[state=active]:bg-white/10">
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                القدرات المتقدمة
              </TabsTrigger>
            </TabsList>

            {/* الإعلانات — من text/kind/created_at الحقيقية */}
            <TabsContent value="announcements" className="mt-3">
              {announcements.length === 0 ? (
                <EmptyState text="مفيش إعلانات داخل نافذة العرض دلوقتي — كل جديد هيظهر هنا أول بأول." icon="📣" />
              ) : (
                <div className="flex flex-col gap-3">
                  {announcements.map((a) => (
                    <article
                      key={a.id}
                      className="rounded-2xl border border-sl-line bg-sl-surface p-4 transition-colors hover:border-violet-400/40"
                    >
                      <div className="flex items-start gap-3">
                        <span aria-hidden="true" className="mt-0.5 text-2xl">{a.icon}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-extrabold text-sl-ink" dir="auto">{a.titleAr}</h3>
                            <span className={cn("rounded-full px-2.5 py-0.5 text-[10px] font-bold", TAG_CLS[a.tagAr] ?? "bg-white/10 text-sl-dim")}>
                              {a.tagAr}
                            </span>
                            <span className="ms-auto text-[10px] font-semibold text-sl-dim">{a.dateAr}</span>
                          </div>
                          {a.bodyAr ? (
                            <p className="mt-1.5 text-xs leading-6 text-sl-dim" dir="auto">{a.bodyAr}</p>
                          ) : null}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </TabsContent>

            {/* القدرات المتقدمة — كل RPC بدون واجهة (أمر المالك V27) */}
            <TabsContent value="advanced" className="mt-3">
              <SectionCard
                title="القدرات المتقدمة والمخفية — كل قدرات الباك-إند في مكان واحد"
                desc="كل ميثود RPC متاحة على المنصة: جربها بزرار التشغيل وشوف النتيجة الحقيقية — واللي محتاجة باراميترات كاملة من لوحة القدرات (Platform Capabilities)"
              >
                <AdvancedCapabilities />
              </SectionCard>
            </TabsContent>
          </Tabs>

          {/* بطاقة ختامية */}
          <p className="mt-4 flex items-start gap-3 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            <span>
              <strong className="text-sl-ink">عايز تشوف كل ده على أرض الواقع؟</strong> المميزات المعلنة
              بتظهر مباشرة في الشات والمهام — ارفع ملفات، ابعت مهمة سوارم، أو افتح لوحة القدرات. ولو في
              ميزة نفسك فيها، ابعتهالنا من صفحة الدعم وهي تدخل خطة التطوير.
            </span>
          </p>

          <div className="mt-4 flex flex-wrap gap-2">
            <PageLinkBtn pageId="subscriptions" label="باقات ومميزات أكتر" />
            <PageLinkBtn pageId="settings-hub" label="إعداداتك" />
          </div>
        </>
      )}
    </PageFrame>
  );
}
