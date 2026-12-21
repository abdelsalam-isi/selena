// ═══════════════════════════════════════════════════════════════════
// صفحة الوصلات (🔌) — نقاط النهاية المخصصة (OpenAI-compatible).
// بتقرأ GET /api/providers/custom-endpoints (نداء حقيقي عبر
// platform.call على الإنتاج): جدول بالاسم والرابط وشارات الحالة وعدد
// الموديلات + المزود الحالي. V36: مفيش DEMO — المعاينة/الفشل = فراغ
// صادق + شارة معاينة، والفحص الحي الحقيقي شغال زي ما هو.
// FIX-B2: «فحص حي» بقى فحص حقيقي — GET /selena/api/connections
// وعرض الحالات المرجعة فعليًا (واتساب/تيليجرام) بدون أي بيانات
// ملفقة.
// V36-6d: فحص نقطة النهاية نفسها بقى حقيقي كمان — POST
// /api/providers/custom-endpoints/validate (config_env.py — probe
// حي لـ base_url+/models بيرجع {ok,reachable,message,models}).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useState, type ReactNode } from "react";
import { Activity, Plug } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  DataRow,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
  PreviewNote,
  usePlatformData,
  usePlatformAction,
} from "./page-kit";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSelena } from "@/lib/selena/store";
import { visibleModelName } from "@/lib/selena/model-visibility";

// ─── العقد (رد الإنتاج من config_env.py + شكل الـdemo) ───────────
interface EndpointEntry {
  id: string;
  name?: string | null;
  base_url?: string | null;
  model?: string | null;
  models?: string[] | null;
  context_length?: number | null;
  discover_models?: boolean | null;
  has_api_key?: boolean | null;
  api_key_preview?: string | null;
  is_current?: boolean | null;
  source?: string | null;
}

interface ConnectionsPayload {
  preview?: boolean;
  endpoints?: EndpointEntry[];
  current?: { provider?: string | null; model?: string | null; base_url?: string | null } | null;
}

// ─── مساعدات عرض ──────────────────────────────────────────────────
function epName(ep: EndpointEntry): string {
  return String(ep.name || ep.id || "وصلة");
}

function epModels(ep: EndpointEntry): string[] {
  return Array.isArray(ep.models) ? ep.models : [];
}

function hostOf(url?: string | null): string {
  try {
    return new URL(String(url ?? "")).host;
  } catch {
    return String(url ?? "");
  }
}

const th = "px-3 py-2.5 text-start text-[11px] font-bold text-sl-dim";
const td = "px-3 py-3 align-middle text-sm text-sl-ink";

/** شارة صغيرة (الحالة/العدد) */
function Chip({ children, tone = "dim", title }: { children: ReactNode; tone?: "dim" | "good" | "warn" | "accent"; title?: string }) {
  const cls = {
    dim: "bg-white/10 text-sl-dim",
    good: "bg-emerald-400/15 text-emerald-300",
    warn: "bg-amber-400/15 text-amber-300",
    accent: "bg-violet-400/15 text-violet-300",
  }[tone];
  return (
    <span title={title} className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap", cls)}>
      {children}
    </span>
  );
}

function EndpointBadges({ ep }: { ep: EndpointEntry }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {ep.is_current ? <Chip tone="accent" title="الوصلة دي هي مزود الموديل الرئيسي للمنصة">المزود الحالي</Chip> : null}
      {ep.has_api_key ? (
        <Chip tone="good" title="مفتاح API مربوط بالوصلة">مفتاح ✓</Chip>
      ) : (
        <Chip tone="warn" title="الوصلة من غير مفتاح — بيشتغل لو السيرفر محلي أو مفتوح">بدون مفتاح</Chip>
      )}
      {ep.discover_models ? <Chip title="بيكتشف الموديلات تلقائيًا من مسار /models">اكتشاف تلقائي</Chip> : null}
    </span>
  );
}

function ValidateBtn({ ep }: { ep: EndpointEntry }) {
  // V36-6d — الفحص بقى حقيقي: POST /api/providers/custom-endpoints/validate
  // (هرمس بيعمل probe حي لـ base_url+/models). النتيجة بتتعرض بتوست صادق
  // (reachable/ok/عدد الموديلات/رسالة الرفض الفعلية). الوصلات اللي عليها
  // مفتاح: الفحص بيتم بدون المفتاح (الرد الأصلي ما بيرجعش المفتاح) — لو
  // الوصلة رفضت الطلب بدون مفتاح ده بيرجع 401/403 برسالة واضحة.
  const { pending, run } = usePlatformAction();
  const busy = pending === `validate-${ep.id}`;

  const validate = async () => {
    const res = await run({
      id: `validate-${ep.id}`,
      path: "/api/providers/custom-endpoints/validate",
      method: "POST",
      body: {
        name: String(ep.name ?? ep.id),
        base_url: String(ep.base_url ?? ""),
        model: String(ep.model ?? ""),
      },
    });
    if (res.preview) return;
    const r = (res.data ?? {}) as { ok?: boolean; reachable?: boolean; message?: string; models?: unknown[] };
    if (r.ok === true) {
      toast({
        title: `الوصلة «${epName(ep)}» شغالة ✓`,
        description: `واصلة وردت بـ${(r.models ?? []).length} موديل من /models.`,
      });
    } else {
      toast({
        title: `فحص «${epName(ep)}» رجع نتيجة`,
        description: r.message
          ? r.message
          : r.reachable === false
            ? "مش قادر يوصل لنقطة النهاية — اتأكد من الرابط."
            : "النقطة واصلة بس مرفضة الطلب — راجع المفتاح/الإعدادات.",
        variant: "destructive",
      });
    }
  };

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy || !ep.base_url}
      onClick={() => void validate()}
      title={ep.base_url ? `فحص حي: ${ep.base_url}/models` : "الوصلة ملهاش رابط يتقصّ"}
      className="h-10 gap-1.5 rounded-full border-sl-line bg-transparent px-4 text-xs font-bold text-sl-ink"
      aria-label={`فحص حي للوصلة ${epName(ep)}`}
    >
      <Activity className={cn("h-3.5 w-3.5", busy && "animate-pulse")} aria-hidden="true" />
      {busy ? "بتتقصّ…" : "فحص حي"}
    </Button>
  );
}

// ── رد GET /selena/api/connections (الحالات الحقيقية) ──
interface LiveConnectionsPayload {
  plan?: string;
  whatsapp?: {
    entitlement?: { allowed?: boolean; reasonAr?: string };
    connection?: { status?: string; phone?: string | null; connectedAt?: string | null } | null;
  };
  telegram?: {
    service?: { available?: boolean; noteAr?: string; missing?: string[] };
    connection?: { status?: string; handle?: string | null; connectedAt?: string | null } | null;
  };
  environment?: string;
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function ConnectionsPage() {
  // TRACK-1-FIX: أسماء الموديلات/المزودين للسوبر أدمن بس (نفس نمط
  // message-item/delegation-card) — غير المالك يرى «سيلينا» فقط.
  const isOwner = useSelena((s) => s.user?.role === "superadmin");
  const { data, loading, error, preview, refresh } = usePlatformData<ConnectionsPayload>(
    "dashboard",
    "/api/providers/custom-endpoints",
    "GET"
  );

  // ── FIX-B2 — الفحص الحي الحقيقي: GET /selena/api/connections ──
  // الحالات المرجعة من السيرفر بتتعرض كما هي — مفيش أي «اتفحص في»
  // ملفق ولا توست وهمي.
  const [live, setLive] = useState<LiveConnectionsPayload | null>(null);
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveCheckedAt, setLiveCheckedAt] = useState<string | null>(null);

  const runLiveCheck = useCallback(async () => {
    if (liveBusy) return;
    setLiveBusy(true);
    setLiveError(null);
    try {
      const res = await fetch("/selena/api/connections", {
        cache: "no-store",
        credentials: "include",
      });
      const d = (await res.json().catch(() => ({}))) as LiveConnectionsPayload & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setLive(null);
        setLiveError(d.error?.message ?? `فشل الفحص (${res.status})`);
        toast({ title: "الفحص الحي فشل", description: d.error?.message ?? `HTTP ${res.status}`, variant: "destructive" });
        return;
      }
      setLive(d);
      setLiveCheckedAt(new Date().toISOString());
    } catch {
      setLiveError("مفيش اتصال بالسيرفر — جرّب تاني");
    } finally {
      setLiveBusy(false);
    }
  }, [liveBusy]);

  // V36: داتا حقيقية بس — المعاينة/الفشل = فراغ صادق (مفيش ?? DEMO)
  const isPreview = preview || Boolean(data?.preview);
  // تحصين ضد شكل الباك-إند: نقاط النهاية لازم مصفوفة كائنات (مش عدد/نص)
  const endpoints: EndpointEntry[] = (
    Array.isArray(data)
      ? (data as unknown[])
      : Array.isArray(data?.endpoints)
        ? (data.endpoints as unknown[])
        : []
  ).filter((ep): ep is EndpointEntry => Boolean(ep) && typeof ep === "object");
  const current = data?.current ?? null;

  const totalModels = endpoints.reduce((acc, ep) => acc + epModels(ep).length, 0);
  const withKeys = endpoints.filter((ep) => ep.has_api_key).length;

  return (
    <PageFrame
      title="الوصلات"
      icon="🔌"
      subtitle="نقاط النهاية المخصصة (OpenAI-compatible) — المزودين اللي المنصة بتكلمهم برا السحابة"
      actions={
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            aria-label="فحص حي لحالة الوصلات"
            title="فحص حي حقيقي من السيرفر (GET /selena/api/connections)"
            onClick={() => void runLiveCheck()}
            disabled={liveBusy}
            className="flex h-10 items-center gap-1.5 rounded-full border border-violet-400/40 bg-violet-400/10 px-4 text-xs font-bold text-sl-ink transition-colors hover:bg-violet-400/20 disabled:opacity-60"
          >
            <Activity className={cn("h-4 w-4", liveBusy && "animate-pulse")} aria-hidden="true" />
            {liveBusy ? "بيفحص…" : "فحص حي"}
          </button>
          <RefreshBtn onClick={refresh} loading={loading} />
        </div>
      }
    >
      <PreviewNote show={isPreview} />

      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* الفحص الحي الحقيقي — نتيجة GET /selena/api/connections */}
      {live || liveError ? (
        <SectionCard
          title="الفحص الحي — حالة وصلات القنوات من السيرفر"
          desc={liveCheckedAt ? `آخر فحص فعلي: ${new Date(liveCheckedAt).toLocaleTimeString("ar-EG")}` : undefined}
        >
          {liveError ? (
            <p className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200" role="alert">
              {liveError}
            </p>
          ) : live ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-sl-line bg-sl-surface2 p-3.5">
                <p className="text-xs font-extrabold text-sl-ink">واتساب</p>
                <div className="mt-2 flex flex-col gap-1.5 text-[11px] leading-5 text-sl-dim">
                  <span>
                    الاستحقاق:{" "}
                    <span className={cn("font-bold", live.whatsapp?.entitlement?.allowed ? "text-emerald-300" : "text-amber-300")}>
                      {live.whatsapp?.entitlement?.allowed ? "مسموح" : "مقفول لباقتك"}
                    </span>
                  </span>
                  <span>
                    الحالة: <span className="font-bold text-sl-ink">{live.whatsapp?.connection?.status ?? "مفيش وصلة مسجلة"}</span>
                    {live.whatsapp?.connection?.phone ? ` · ${live.whatsapp.connection.phone}` : ""}
                  </span>
                  {live.whatsapp?.entitlement?.reasonAr ? (
                    <span className="text-amber-300">{live.whatsapp.entitlement.reasonAr}</span>
                  ) : null}
                </div>
              </div>
              <div className="rounded-2xl border border-sl-line bg-sl-surface2 p-3.5">
                <p className="text-xs font-extrabold text-sl-ink">تيليجرام</p>
                <div className="mt-2 flex flex-col gap-1.5 text-[11px] leading-5 text-sl-dim">
                  <span>
                    الخدمة:{" "}
                    <span className={cn("font-bold", live.telegram?.service?.available ? "text-emerald-300" : "text-amber-300")}>
                      {live.telegram?.service?.available ? "مهيأة" : "غير مهيأة"}
                    </span>
                  </span>
                  <span>
                    الحالة: <span className="font-bold text-sl-ink">{live.telegram?.connection?.status ?? "مفيش وصلة مسجلة"}</span>
                    {live.telegram?.connection?.handle ? ` · @${live.telegram.connection.handle}` : ""}
                  </span>
                  {live.telegram?.service?.noteAr ? (
                    <span className="text-amber-300">{live.telegram.service.noteAr}</span>
                  ) : null}
                </div>
              </div>
              <p className="text-[10px] text-sl-dim sm:col-span-2">
                البيئة: {live.environment ?? "—"} — الحالة دي مرجعة حرفيًا من <span dir="ltr" className="font-mono">GET /selena/api/connections</span> في لحظة الفحص.
              </p>
            </div>
          ) : null}
        </SectionCard>
      ) : null}

      {/* إحصائيات سريعة */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="الوصلات المخصصة" value={endpoints.length} hint="نقاط نهاية مهيأة" />
        <StatCard
          label="المزود الحالي"
          value={current?.provider ? visibleModelName(String(current.provider), isOwner) : "—"}
          hint={isOwner && current?.model ? String(current.model) : undefined}
        />
        <StatCard label="إجمالي الموديلات" value={totalModels} hint="عبر كل الوصلات" />
        <StatCard label="مفاتيح مربوطة" value={`${withKeys}/${endpoints.length}`} tone={withKeys === endpoints.length ? "good" : "warn"} />
      </div>

      {loading ? (
        <PageSkeleton rows={4} />
      ) : (
        <>
          {/* جدول الوصلات — ديسكتوب */}
          <SectionCard title={`نقاط النهاية المخصصة (${endpoints.length})`}>
            {endpoints.length === 0 ? (
              <EmptyState
                icon="🔌"
                text="مفيش نقاط نهاية مخصصة مهيأة — بتتضاف عبر POST /api/providers/custom-endpoints من لوحة الإدارة."
              />
            ) : (
              <>
                {/* جدول حقيقي على الشاشات المتوسطة فأكبر */}
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[760px] border-collapse">
                    <thead>
                      <tr className="border-b border-sl-line">
                        <th className={th}>الاسم</th>
                        <th className={th}>الرابط (base_url)</th>
                        <th className={th}>الموديل الرئيسي</th>
                        <th className={th}>الموديلات</th>
                        <th className={th}>الحالة</th>
                        <th className={cn(th, "text-end")}>إجراء</th>
                      </tr>
                    </thead>
                    <tbody>
                      {endpoints.map((ep) => (
                        <tr key={ep.id} className="border-b border-sl-line/60 last:border-0 hover:bg-white/[0.03]">
                          <td className={td}>
                            <div className="flex items-center gap-2">
                              <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-lg border border-sl-line bg-sl-bg text-sm">
                                <Plug className="h-4 w-4 text-violet-300" aria-hidden="true" />
                              </span>
                              <div className="min-w-0">
                                <p className="font-bold text-sl-ink">{epName(ep)}</p>
                                <p dir="ltr" className="font-mono text-[10px] text-sl-dim">{ep.id}</p>
                              </div>
                            </div>
                          </td>
                          <td className={td}>
                            <p dir="ltr" className="max-w-[260px] truncate font-mono text-[11px] text-sl-dim" title={String(ep.base_url ?? "")}>
                              {String(ep.base_url ?? "—")}
                            </p>
                            <p className="text-[10px] text-sl-dim">{hostOf(ep.base_url)}</p>
                          </td>
                          <td className={td}>
                            <code dir="ltr" className="font-mono text-[11px] font-semibold text-sl-ink">
                              {visibleModelName(ep.model ? String(ep.model) : null, isOwner)}
                            </code>
                          </td>
                          <td className={td}>
                            <Chip tone="good" title={isOwner ? epModels(ep).slice(0, 6).join(" · ") : undefined}>
                              {epModels(ep).length} موديل
                            </Chip>
                          </td>
                          <td className={td}>
                            <EndpointBadges ep={ep} />
                          </td>
                          <td className={cn(td, "text-end")}>
                            <ValidateBtn ep={ep} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* كروت على الموبايل */}
                <ul className="flex flex-col gap-3 md:hidden">
                  {endpoints.map((ep) => (
                    <li key={ep.id} className="rounded-2xl border border-sl-line bg-sl-surface2 p-3.5">
                      <div className="flex items-center gap-2">
                        <span aria-hidden="true" className="flex h-9 w-9 items-center justify-center rounded-lg border border-sl-line bg-sl-bg text-sm">
                          <Plug className="h-4 w-4 text-violet-300" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-bold text-sl-ink">{epName(ep)}</p>
                          <p dir="ltr" className="truncate font-mono text-[10px] text-sl-dim">{String(ep.base_url ?? "—")}</p>
                        </div>
                        <Chip tone="good">{epModels(ep).length} موديل</Chip>
                      </div>
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <EndpointBadges ep={ep} />
                      </div>
                      <p dir="ltr" className="mt-2 truncate font-mono text-[11px] text-sl-dim" title={isOwner ? String(ep.model ?? "") : undefined}>
                        ↳ {visibleModelName(ep.model ? String(ep.model) : null, isOwner)}
                      </p>
                      <div className="mt-3">
                        <ValidateBtn ep={ep} />
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </SectionCard>

          {/* المزود الحالي */}
          {current ? (
            <SectionCard title="المزود الحالي للمنصة">
              <DataRow label="المزود" value={<code dir="ltr" className="font-mono text-xs">{visibleModelName(current.provider ? String(current.provider) : null, isOwner)}</code>} />
              <DataRow label="الموديل" value={<code dir="ltr" className="font-mono text-xs">{visibleModelName(current.model ? String(current.model) : null, isOwner)}</code>} />
              <DataRow label="الرابط" value={<span dir="ltr" className="break-all font-mono text-xs">{String(current.base_url ?? "—")}</span>} />
            </SectionCard>
          ) : null}

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">الوصلات دي إيه؟</strong> نقاط نهاية متوافقة مع OpenAI (base_url +
            مفتاح) بتتكلمها المنصة كمزودين إضافيين — الوصلة الفعّالة هي «المزود الحالي» اللي بيشتغل بيه
            الموديل الرئيسي. «الفحص الحي» فوق بيعمل نداء حقيقي للسيرفر
            (<span dir="ltr" className="font-mono">GET /selena/api/connections</span>) وبيعرض حالات
            الوصلات المرجعة فعلًا — وفحص نقطة نهاية بعينها معطّل لأنه مفيش له مسار حقيقي على السيرفر،
            والإضافة/التفعيل/الحذف بيتموا من لوحة الإدارة عبر الـAPI.
          </p>
        </>
      )}
    </PageFrame>
  );
}
