// ═══════════════════════════════════════════════════════════════════
// صفحة «حالة المنصة» 📊 — صحة النظام من مصدرين حقيقيين:
//  • GET /api/status (status.py:430-526): الإصدار + حالة البوابة +
//    الجلسات النشطة + مكونات الجهاز (gateway/dashboard/storage/
//    platforms) + overall + البروفايلات.
//  • GET /api/platform/status (selena_admin.py:3140-3176): خدمات
//    systemd (hermes-dashboard/nginx/selena-files-cleanup) + overall +
//    active_users + سياسة الاحتفاظ بالملفات — مسطّر في
//    USER_PLATFORM_ALLOW لكل المستخدمين الموثقين.
// V36-6b: الرد الأول مفيهوش skills/mcp/tools/models/uptime/registration
// أصلًا — عدادات القدرات اللي كانت بتظهر «غير متاح» اتشالت، وكل شريحة
// دلوقتي مربوطة بحقل حقيقي من الرد. فشل أي مصدر = حالة صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { Activity, Server, ShieldCheck } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  DataRow,
  StatusBadge,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
  PreviewNote,
  PageLinkBtn,
  usePlatformData,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── الأشكال الحقيقية ─────────────────────────────────────────────
interface ComponentInfo {
  status?: string;
  state?: string;
  configured?: number;
  connected?: number;
}
interface StatusPayload {
  version?: string | null;
  release_date?: string | null;
  config_version?: number | null;
  latest_config_version?: number | null;
  gateway_running?: boolean;
  gateway_state?: string | null;
  gateway_exit_reason?: string | null;
  gateway_shared_with?: unknown;
  gateway_busy?: boolean;
  gateway_drainable?: boolean;
  active_agents?: number | null;
  active_sessions?: number | null;
  components?: Record<string, ComponentInfo>;
  overall?: string | null;
  profiles?: unknown;
  gateway_mode?: string | null;
  memory?: { pressure?: string } | null;
  disk?: { pressure?: string } | null;
}
interface PlatformStatusPayload {
  services?: Record<string, string>;
  overall?: string | null;
  active_users?: number | null;
  file_retention_hours?: number | null;
  file_retention_enforced?: boolean;
}

// V36 — وضع المعاينة بيرجع ok:false + noteAr من الـRPC (مفيش أي
// DEMO محلي هنا): اللي مش موجود في الرد = غير متاح.
// أسماء المكونات بالعربي (components الرد الحقيقي)
const COMPONENT_AR: Record<string, { nameAr: string; descAr: string }> = {
  gateway: { nameAr: "بوابة الوكيل", descAr: "محرك الجلسات وتشغيل الأدوات" },
  dashboard: { nameAr: "الداشبورد", descAr: "واجهة الإدارة وواجهات الـAPI" },
  storage: { nameAr: "التخزين", descAr: "قاعدة جلسات الرسائل (state.db)" },
  platforms: { nameAr: "منصات التوصيل", descAr: "قنوات البوابة المفعّلة (واتساب/تيليجرام…)" },
};

// أسماء خدمات systemd بالعربي (platform/status الرد الحقيقي)
const SERVICE_AR: Record<string, string> = {
  "hermes-dashboard": "داشبورد هرمس",
  nginx: "بوابة nginx (الويب العامة)",
  "selena-files-cleanup": "منظّف الملفات الدوري",
};

const SERVICE_STATE_AR: Record<string, string> = {
  active: "شغّالة",
  inactive: "متوقفة",
  failed: "فاشلة",
  failing: "تفشل",
  unknown: "غير معروف",
};

function numOr(n: number | null | undefined): string {
  return n != null && Number.isFinite(n) ? n.toLocaleString("en-US") : "غير متاح";
}

// البروفايلات: قايمة أسماء (أو كائنات فيها name — دفاعيًا)
function profileNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((p) => (typeof p === "string" ? p : p && typeof p === "object" ? String((p as { name?: unknown }).name ?? "") : ""))
    .map((s) => s.trim())
    .filter(Boolean);
}

// ═══ الصفحة ═════
export default function StatusPage() {
  // V36: مفيش DEMO محلي — المعاينة بترجع حالة خطأ صادقة من الـRPC
  // (data=null + noteAr) والفشل زي الفشل بالظبط.
  const primary = usePlatformData<StatusPayload>("dashboard", "/api/status", "GET");
  const platform = usePlatformData<PlatformStatusPayload>("dashboard", "/api/platform/status", "GET");
  const loading = primary.loading;
  const error = primary.error;
  const preview = primary.preview || platform.preview;
  const refresh = () => {
    primary.refresh();
    platform.refresh();
  };

  const d = primary.data;
  const p = platform.data;

  const components = Object.entries(d?.components ?? {})
    .filter(([, v]) => Boolean(v) && typeof v === "object") as [string, ComponentInfo][];
  const services = Object.entries(p?.services ?? {});
  const profiles = profileNames(d?.profiles);

  // الحالة العامة من الرد نفسه (overall على components)
  const overall = typeof d?.overall === "string" ? d.overall : null;
  const unknown = overall == null && components.length === 0;
  const healthy = overall === "ok";

  const configBehind =
    d?.config_version != null && d?.latest_config_version != null && d.latest_config_version > d.config_version;

  return (
    <PageFrame
      title="حالة المنصة"
      icon="📊"
      subtitle="صحة سيلينا وهرمس لحظة بلحظة — البوابة والمكونات والخدمات"
      actions={<RefreshBtn onClick={refresh} loading={loading || platform.loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <div className="mb-3">
          <ErrorBanner error={error} onRetry={refresh} />
        </div>
      ) : null}

      {loading && !d ? (
        <PageSkeleton rows={6} />
      ) : !d ? (
        <EmptyState text="تعذر قراءة حالة المنصة — جرّب التحديث." icon="📊" />
      ) : (
        <>
          {/* بطاقة الحالة العامة (overall من الرد الحقيقي) */}
          <div
            className={cn(
              "rounded-2xl border p-5",
              unknown
                ? "border-sl-line bg-sl-surface"
                : healthy
                  ? "border-emerald-400/30 bg-emerald-400/5"
                  : "border-red-400/30 bg-red-400/5"
            )}
          >
            <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:text-start">
              <div
                className={cn(
                  "flex h-16 w-16 shrink-0 items-center justify-center rounded-full",
                  unknown ? "bg-white/10" : healthy ? "bg-emerald-400/15" : "bg-red-400/15"
                )}
              >
                <Activity
                  className={cn("h-8 w-8", unknown ? "text-sl-dim" : healthy ? "text-emerald-300" : "text-red-300")}
                  aria-hidden="true"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                  <h2
                    className={cn(
                      "text-lg font-extrabold",
                      unknown ? "text-sl-ink" : healthy ? "text-emerald-300" : "text-red-300"
                    )}
                  >
                    {unknown ? "الحالة العامة غير متاحة" : healthy ? "كل المكونات سليمة" : "في مكونات متعثرة"}
                  </h2>
                  <StatusBadge status={unknown ? "unknown" : healthy ? "ok" : "down"} />
                </div>
                <p className="mt-1 text-xs leading-6 text-sl-dim">
                  {unknown
                    ? "رد الباك-إند ما رجّعش rollup الحالة — مفيش بيانات نعرضها بصدق (مش عطل مؤكد)."
                    : `${components.filter(([, c]) => c.status === "ok").length} من ${components.length} مكون سليم · البوابة ${
                        d.gateway_running ? `شغّالة (${d.gateway_state ?? "running"})` : "متوقفة"
                      }`}
                </p>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[11px] font-semibold text-sl-dim sm:justify-start">
                  <span dir="ltr" className="rounded-full bg-white/5 px-2.5 py-1 font-mono">
                    {d.version ? `hermes v${d.version}` : "الإصدار غير متاح"}
                  </span>
                  <span className="rounded-full bg-white/5 px-2.5 py-1 tabular-nums">
                    {numOr(d.active_sessions)} جلسة نشطة
                  </span>
                  <span className="rounded-full bg-white/5 px-2.5 py-1 tabular-nums">
                    {numOr(d.active_agents)} وكيل نشط
                  </span>
                  {configBehind ? (
                    <span className="rounded-full bg-amber-400/10 px-2.5 py-1 text-amber-300">تحديث إعدادات متاح</span>
                  ) : null}
                </div>
              </div>
              {d.gateway_busy ? (
                <div className="shrink-0">
                  <StatusBadge status="busy" />
                </div>
              ) : null}
            </div>
          </div>

          {/* عدادات حقيقية من الردَّين */}
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="الجلسات النشطة" value={numOr(d.active_sessions)} hint="active_sessions" tone="good" />
            <StatCard label="الوكلاء النشطون" value={numOr(d.active_agents)} hint="active_agents" />
            <StatCard label="المستخدمون النشطون" value={numOr(p?.active_users)} hint="active_users (خدمات المنصة)" />
            <StatCard label="البروفايلات" value={profiles.length ? profiles.length.toLocaleString("en-US") : "غير متاح"} hint="بيئات هرمس المسجلة" />
          </div>

          {/* مكونات الجهاز — components من /api/status */}
          <SectionCard
            title="مكونات الجهاز — حالة كل مكون"
            actions={<PageLinkBtn pageId="mcp" label="أسطول MCP" />}
          >
            {components.length ? (
              <ul className="flex flex-col gap-2">
                {components.map(([key, c]) => {
                  const meta = COMPONENT_AR[key] ?? { nameAr: key, descAr: "" };
                  const extra =
                    key === "platforms" && c.configured != null
                      ? `${c.connected ?? 0}/${c.configured} متصلة`
                      : c.state && key === "gateway"
                        ? c.state
                        : null;
                  return (
                    <li
                      key={key}
                      className="flex items-center gap-3 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2.5"
                    >
                      <Server className="h-4 w-4 shrink-0 text-sl-dim" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <p className="text-sm font-bold text-sl-ink">{meta.nameAr}</p>
                          <code dir="ltr" className="font-mono text-[10px] text-sl-dim">{key}</code>
                        </div>
                        {meta.descAr ? <p className="text-[11px] leading-5 text-sl-dim">{meta.descAr}</p> : null}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <StatusBadge status={c.status ?? "unknown"} />
                        {extra ? <span className="text-[10px] font-semibold text-sl-dim">{extra}</span> : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState text="رد /api/status ما رجّعش مكونات — مفيش بيانات نعرضها بصدق." icon="🧩" />
            )}
          </SectionCard>

          {/* خدمات المنصة — services من /api/platform/status */}
          <SectionCard title="خدمات المنصة — systemd" desc="من GET /api/platform/status (counts/enums بلا تفاصيل بنية تحتية)">
            {platform.error ? (
              <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[11px] font-semibold leading-5 text-amber-200">
                حالة الخدمات العامة غير متاحة دلوقتي ({platform.error}) — باقي الصفحة من /api/status الحي.
              </p>
            ) : services.length ? (
              <>
                <ul className="flex flex-col gap-2">
                  {services.map(([svc, state]) => (
                    <li
                      key={svc}
                      className="flex items-center gap-3 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2.5"
                    >
                      <Server className="h-4 w-4 shrink-0 text-sl-dim" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          <p className="text-sm font-bold text-sl-ink">{SERVICE_AR[svc] ?? svc}</p>
                          <code dir="ltr" className="font-mono text-[10px] text-sl-dim">{svc}</code>
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <StatusBadge status={state} />
                        <span className="text-[10px] font-semibold text-sl-dim">
                          {SERVICE_STATE_AR[state] ?? state}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="mt-3">
                  <DataRow
                    label="سياسة الملفات"
                    value={
                      p?.file_retention_hours != null
                        ? `احتفاظ ${p.file_retention_hours.toLocaleString("ar-EG")} ساعة — ${
                            p.file_retention_enforced ? "مفعّلة" : "غير مفعّلة حاليًا"
                          }`
                        : "غير متاح"
                    }
                  />
                  <DataRow label="حالة الخدمات" value={p?.overall === "ok" ? "سليمة (overall: ok)" : p?.overall === "degraded" ? "متدهورة (overall: degraded)" : "غير متاح"} />
                </div>
              </>
            ) : (
              <EmptyState text="مفيش خدمات راجعة من /api/platform/status — جرّب التحديث." icon="🛠" />
            )}
          </SectionCard>

          {/* معلومات النظام — كلها حقول حقيقية من /api/status */}
          <SectionCard title="معلومات النظام" actions={<PageLinkBtn pageId="models" label="كتالوج الموديلات" />}>
            <div>
              <DataRow label="إصدار هرمس" value={<span dir="ltr" className="font-mono text-xs">{d.version ? `v${d.version}` : "غير متاح"}</span>} />
              <DataRow label="تاريخ الإصدار" value={d.release_date ? <span dir="ltr" className="font-mono text-xs">{d.release_date}</span> : "غير متاح"} />
              <DataRow
                label="إصدار الإعدادات"
                value={
                  d.config_version != null ? (
                    <span dir="ltr" className="font-mono text-xs">
                      {d.config_version}
                      {d.latest_config_version != null ? ` (أحدث: ${d.latest_config_version})` : ""}
                    </span>
                  ) : (
                    "غير متاح"
                  )
                }
              />
              <DataRow
                label="البوابة"
                value={
                  d.gateway_running
                    ? `شغّالة — ${d.gateway_state ?? "running"}${Array.isArray(d.gateway_shared_with) && d.gateway_shared_with.length ? " (مشتركة مع بروفايلات تانية)" : ""}`
                    : d.gateway_exit_reason
                      ? `متوقفة (${d.gateway_exit_reason})`
                      : "متوقفة"
                }
              />
              <DataRow label="وضع البوابة" value={d.gateway_mode ? <span dir="ltr" className="font-mono text-xs">{d.gateway_mode}</span> : "غير متاح"} />
              <DataRow
                label="ضغط الذاكرة/القرص"
                value={`${d.memory?.pressure ?? "غير متاح"} / ${d.disk?.pressure ?? "غير متاح"}`}
              />
              <DataRow
                label="البروفايلات"
                value={
                  profiles.length ? (
                    <span className="flex flex-wrap justify-end gap-1" dir="ltr">
                      {profiles.slice(0, 8).map((name) => (
                        <code key={name} className="rounded-full bg-white/5 px-2 py-0.5 font-mono text-[10px] text-sl-ink">{name}</code>
                      ))}
                      {profiles.length > 8 ? <span className="text-[10px] text-sl-dim">+{profiles.length - 8}</span> : null}
                    </span>
                  ) : (
                    "غير متاح"
                  )
                }
              />
            </div>
          </SectionCard>

          {/* بطاقة ختامية */}
          <p className="mt-4 flex items-start gap-3 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            <span>
              الصفحة بتقرأ من نبض هرمس مباشرة —{" "}
              <code dir="ltr" className="font-mono text-[10px]">GET /api/status</code> للمكونات والبوابة
              والجلسات، و{" "}
              <code dir="ltr" className="font-mono text-[10px]">GET /api/platform/status</code> لخدمات
              systemd والمستخدمين النشطين — وأي حاجة مش موجودة في الرد بتظهر «غير متاح» بصدق.
            </span>
          </p>
        </>
      )}
    </PageFrame>
  );
}
