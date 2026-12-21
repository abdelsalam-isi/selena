// ═══════════════════════════════════════════════════════════════════
// الاستخدام (📈) — استخدام الموديلات/الأنواع. V36-2c: المصدر الأساسي
// بقى السجل المحلي الحقيقي (CreditUsage عبر GET /selena/api/account/usage
// — شغال في المعاينة والإنتاج)، وعلى الإنتاج بيتفضل رد هيرمس الأغنى
// (توكنز حقيقية) لو البوابة متاحة. طبقة التطبيع بتقرأ الشكلين:
// المحلي {models:[{model,requests,tokens,cost,share}], totalRequests…}
// وشكل هرمس (web_routers/analytics.py _get_models_analytics):
// {models:[{model, provider, input_tokens, output_tokens, estimated_cost,
// actual_cost, sessions, api_calls, tool_calls, last_used_at, ...}],
// totals:{total_input,total_output,total_estimated_cost,total_sessions,
// total_api_calls,...}, period_days}.
// الطلبات←api_calls · التوكنز←input+output_tokens · التكلفة←estimated_cost
// (بالدولار — مش ج.م) · المزوّد←provider (حقيقي لأول مرة).
// متوسط زمن الاستجابة مالوش أي مصدر في الباك-إند → بيتعرض «غير متاح»
// (ممنوع اختراع ٠ مللي). مفيش DEMO محلي ولا fallback رقمي — الفشل =
// حالة خطأ/فراغ صادقة، والرقم الناقص يظهر «غير متاح».
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo } from "react";
import {
  PageFrame,
  RefreshBtn,
  StatCard,
  SectionCard,
  PageSkeleton,
  ErrorBanner,
  EmptyState,
  useLocalUsageData,
} from "./page-kit";

// ─── الأنواع (الشكل الحقيقي snake_case) ───────────────────────────
interface ModelRow {
  model: string;
  provider: string | null;
  requests: number | null;
  tokens: number | null;
  sessions: number | null;
  cost: number | null;
  share: number;
}
interface UsagePayload {
  models: ModelRow[];
  totalRequests: number | null;
  totalTokens: number | null;
  totalSessions: number | null;
  totalCost: number | null;
  periodDays: number | null;
}

// ─── أدوات تنسيق عربية ───────────────────────────────────────────
const arNum = (n: number): string => Math.round(n).toLocaleString("ar-EG");
const arPct = (n: number): string => `${Math.round(n).toLocaleString("ar-EG")}٪`;
function arCompact(n: number): string {
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1)).toLocaleString("ar-EG")} مليون`;
  if (n >= 1_000) {
    const k = n / 1_000;
    return `${Number(k.toFixed(k >= 10 ? 0 : 1)).toLocaleString("ar-EG")} ألف`;
  }
  return Math.round(n).toLocaleString("ar-EG");
}
/** تكلفة بالدولار — التقديرات صغيرة فبنزبط المنازل العشرية */
function fmtUsd(n: number): string {
  return n >= 1 ? n.toFixed(2) : n.toFixed(4);
}

// ─── طبقة تطبيع دفاعية ───────────────────────────────────────────
type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null;

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}
function pickNum(objs: (Obj | null | undefined)[], keys: string[]): number | null {
  for (const o of objs) {
    if (!o) continue;
    for (const k of keys) {
      const n = num(o[k]);
      if (n !== null) return n;
    }
  }
  return null;
}
function pickStr(objs: (Obj | null | undefined)[], keys: string[]): string | null {
  for (const o of objs) {
    if (!o) continue;
    for (const k of keys) {
      const v = o[k];
      if (typeof v === "string" && v.trim() !== "") return v;
    }
  }
  return null;
}
function pickArr(objs: (Obj | null | undefined)[], keys: string[]): Obj[] {
  for (const o of objs) {
    if (!o) continue;
    for (const k of keys) {
      const v = o[k];
      if (Array.isArray(v)) {
        return v.filter((x) => x !== null && typeof x === "object") as Obj[];
      }
    }
  }
  return [];
}

function normalizeUsage(raw: unknown): UsagePayload | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Obj;
  const totals = asObj(o.totals);
  const scopes: (Obj | null)[] = [o, totals];

  // ── models: {model, provider(billing_provider), input_tokens, output_tokens,
  //    estimated_cost, sessions, api_calls}
  const rowsRaw = pickArr([o], ["models", "by_model", "rows"]);
  let models: ModelRow[] = rowsRaw.slice(0, 12).map((m, i) => {
    const inTok = pickNum([m], ["input_tokens"]);
    const outTok = pickNum([m], ["output_tokens"]);
    return {
      model: pickStr([m], ["model", "name"]) ?? `موديل ${arNum(i + 1)}`,
      provider: pickStr([m], ["provider", "billing_provider"]),
      requests: pickNum([m], ["api_calls", "requests", "calls"]),
      tokens: inTok != null || outTok != null ? (inTok ?? 0) + (outTok ?? 0) : null,
      sessions: pickNum([m], ["sessions"]),
      cost: pickNum([m], ["estimated_cost", "cost"]),
      share: 0,
    };
  });

  const reqSum = models.reduce((a, m) => a + (m.requests ?? 0), 0);
  if (reqSum > 0) {
    models = models.map((m) => ({ ...m, share: Math.round(((m.requests ?? 0) / reqSum) * 100) }));
  }
  models = [...models].sort((a, b) => (b.requests ?? 0) - (a.requests ?? 0));

  // ── totals: {total_api_calls, total_input, total_output, total_estimated_cost, total_sessions}
  const totalInput = pickNum(scopes, ["total_input"]);
  const totalOutput = pickNum(scopes, ["total_output"]);
  return {
    models,
    totalRequests: pickNum(scopes, ["total_api_calls", "totalRequests", "total_calls"]),
    totalTokens: totalInput != null || totalOutput != null ? (totalInput ?? 0) + (totalOutput ?? 0) : null,
    totalSessions: pickNum(scopes, ["total_sessions", "totalSessions"]),
    totalCost: pickNum(scopes, ["total_estimated_cost", "total_cost", "totalCost"]),
    periodDays: pickNum(scopes, ["period_days", "periodDays"]),
  };
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function UsagePage() {
  const { data, loading, error, refresh } = useLocalUsageData<UsagePayload>();
  const view = useMemo(() => normalizeUsage(data), [data]);
  const periodAr = view?.periodDays != null ? arNum(view.periodDays) : "٧";

  return (
    <PageFrame
      title="الاستخدام"
      icon="📈"
      subtitle="استخدام الموديلات خلال آخر ٧ أيام — الطلبات والتوكنز والجلسات والتكلفة التقديرية"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : !view ? (
        <EmptyState text="بيانات الاستخدام غير متاحة دلوقتي — جرّب التحديث." icon="📈" />
      ) : (
        <>
          {/* الإجماليات — من totals الحقيقي */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="إجمالي الطلبات" value={view.totalRequests != null ? arNum(view.totalRequests) : "غير متاح"} hint={`خلال آخر ${periodAr} أيام`} />
            <StatCard label="إجمالي التوكنز" value={view.totalTokens != null ? arCompact(view.totalTokens) : "غير متاح"} hint="دخل + خرج" />
            <StatCard label="متوسط زمن الاستجابة" value="غير متاح" hint="لا يوجد قياس استجابة من الباك-إند" />
            <StatCard label="إجمالي التكلفة التقديرية" value={view.totalCost != null ? `${fmtUsd(view.totalCost)}$` : "غير متاح"} hint="بمحاسبة المزوّدين (دولار)" />
          </div>

          {/* جدول الاستخدام لكل موديل */}
          <SectionCard title="الاستخدام لكل موديل — آخر ٧ أيام">
            {view.models.length === 0 ? (
              <EmptyState text="مفيش بيانات استخدام تُعرض حاليًا — جرّب التحديث." icon="📈" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-right text-sm" aria-label="استخدام الموديلات خلال آخر ٧ أيام">
                  <thead>
                    <tr className="border-b border-sl-line">
                      <th scope="col" className="py-2 pe-2 text-start text-[11px] font-bold text-sl-dim">الموديل</th>
                      <th scope="col" className="px-2 py-2 text-start text-[11px] font-bold text-sl-dim">الطلبات</th>
                      <th scope="col" className="px-2 py-2 text-start text-[11px] font-bold text-sl-dim">التوكنز</th>
                      <th scope="col" className="px-2 py-2 text-start text-[11px] font-bold text-sl-dim">متوسط الاستجابة</th>
                      <th scope="col" className="px-2 py-2 text-start text-[11px] font-bold text-sl-dim">التكلفة التقديرية ($)</th>
                      <th scope="col" className="py-2 ps-2 text-start text-[11px] font-bold text-sl-dim">الحصة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.models.map((m, i) => (
                      <tr key={`${m.model}-${i}`} className="border-b border-sl-line/60 last:border-0 hover:bg-white/[0.03]">
                        <td className="max-w-[190px] py-3 pe-2 font-bold text-sl-ink">
                          <span dir="ltr" className="block truncate">{m.model}</span>
                          {m.provider ? (
                            <span dir="ltr" className="block truncate text-[10px] font-normal text-sl-dim">{m.provider}</span>
                          ) : null}
                        </td>
                        <td className="px-2 py-3 text-sl-ink tabular-nums">{m.requests != null ? arNum(m.requests) : "غير متاح"}</td>
                        <td className="px-2 py-3 text-sl-ink tabular-nums">{m.tokens != null ? arCompact(m.tokens) : "غير متاح"}</td>
                        <td className="px-2 py-3 text-xs text-sl-dim">غير متاح</td>
                        <td className="px-2 py-3 text-sl-ink tabular-nums">{m.cost != null ? fmtUsd(m.cost) : "غير متاح"}</td>
                        <td className="py-3 ps-2">
                          <div className="flex items-center gap-2">
                            <div
                              className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-white/5 sm:block"
                              aria-hidden="true"
                            >
                              <div className="h-full rounded-full sl-grad-bg" style={{ width: `${Math.max(2, m.share)}%` }} />
                            </div>
                            <span className="text-xs font-extrabold text-sl-grad-text tabular-nums">{arPct(m.share)}</span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-sl-line font-extrabold text-sl-ink">
                      <td className="py-3 pe-2">الإجمالي</td>
                      <td className="px-2 py-3 tabular-nums">{view.totalRequests != null ? arNum(view.totalRequests) : "غير متاح"}</td>
                      <td className="px-2 py-3 tabular-nums">{view.totalTokens != null ? arCompact(view.totalTokens) : "غير متاح"}</td>
                      <td className="px-2 py-3 text-xs font-normal text-sl-dim">غير متاح</td>
                      <td className="px-2 py-3 tabular-nums">{view.totalCost != null ? fmtUsd(view.totalCost) : "غير متاح"}</td>
                      <td className="py-3 ps-2 tabular-nums">{arPct(100)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </SectionCard>

          <p dir="ltr" className="mt-4 text-center font-mono text-[10px] text-sl-dim/70">
            GET dashboard /api/analytics/models?days=7
          </p>
        </>
      )}
    </PageFrame>
  );
}
