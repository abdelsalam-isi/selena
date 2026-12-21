// ═══════════════════════════════════════════════════════════════════
// صفحة التسعير (الأدمن 🏷) — كتالوج تسعير الموديلات من dashboard
// GET /api/admin/pricing.
// V36-6b: الشكل الحقيقي (selena_admin.py:2609-2618):
//   {pricing:[{id,provider,model,input_price_per_1m,output_price_per_1m,
//              currency,is_free,effective_from,effective_to,note,…}]}
// — الأسعار $/مليون توكن، is_free→شريحة «مجاني»، ووجود الصف نفسه =
// مدرج في الكتالوج (مفيش حقل تفعيل في الرد → مفيش «موقوف»).
// السويتش معطّل بصدق — الصفحة عرض فقط (الكتابة superadmin في هرمس).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo } from "react";
import { Percent, Gift } from "lucide-react";
import { usePlatformData, PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote, PageSkeleton, EmptyState, ErrorBanner } from "./page-kit";
import { Switch } from "@/components/ui/switch";

// ─── الأنواع + تطبيع داتا الإنتاج ──────────────────────────────────
interface ModelPrice {
  id: string;
  provider: string;
  model: string;
  inputPerM: number | null;
  outputPerM: number | null;
  currency: string;
  free: boolean;
  note: string | null;
}
type Raw = Record<string, unknown>;
type PricingPayload = { pricing?: Raw[] } & Raw;

function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}
function normRow(m: Raw, i: number): ModelPrice {
  return {
    id: String(m.id ?? `${i}`),
    provider: typeof m.provider === "string" ? m.provider : "",
    model: typeof m.model === "string" ? m.model : `model-${i + 1}`,
    inputPerM: num(m.input_price_per_1m),
    outputPerM: num(m.output_price_per_1m),
    currency: typeof m.currency === "string" && m.currency ? m.currency : "USD",
    free: m.is_free === true || m.is_free === 1,
    note: typeof m.note === "string" && m.note.trim() ? m.note : null,
  };
}
function usd(v: number | null, currency: string): string {
  if (v == null) return "—";
  const sym = currency && currency.toUpperCase() !== "USD" ? `${currency} ` : "$";
  return `${sym}${v.toFixed(v < 1 ? 3 : 2)}`;
}

export default function PricingPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<PricingPayload>(
    "dashboard",
    "/api/admin/pricing",
    "GET",
  );

  // تحصين ضد شكل الباك-إند: الكتالوج تحت المفتاح pricing
  const models = useMemo(
    () =>
      (Array.isArray(data?.pricing) ? (data.pricing as Raw[]) : [])
        .filter((m): m is Raw => Boolean(m) && typeof m === "object")
        .map(normRow),
    [data]
  );

  const freeCount = models.filter((m) => m.free).length;
  const avg = (vals: (number | null)[]) => {
    const xs = vals.filter((v): v is number => v != null);
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  const avgIn = avg(models.map((m) => m.inputPerM));
  const avgOut = avg(models.map((m) => m.outputPerM));
  const ins = models.map((m) => m.inputPerM).filter((v): v is number => v != null);
  const outs = models.map((m) => m.outputPerM).filter((v): v is number => v != null);
  const cheapestIn = ins.length ? Math.min(...ins) : null;
  const priciestOut = outs.length ? Math.max(...outs) : null;

  return (
    <PageFrame
      title="التسعير"
      icon="🏷"
      subtitle="كتالوج أسعار الموديلات — الإدخال/الإخراج لكل مليون توكن"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <div className="mb-3">
          <ErrorBanner error={`تعذر جلب التسعير من الداشبورد: ${error}`} onRetry={refresh} />
        </div>
      ) : null}

      {/* إحصائيات */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="مدخلات الكتالوج" value={models.length} hint="صفوف pricing_catalog" />
        <StatCard label="موديلات مجانية" value={freeCount} tone={freeCount ? "good" : "default"} hint="is_free" />
        <StatCard label="متوسط الإدخال" value={usd(avgIn, "USD")} hint="$/مليون توكن" />
        <StatCard label="متوسط الإخراج" value={usd(avgOut, "USD")} hint="$/مليون توكن" />
      </div>

      {/* جدول التسعير */}
      <SectionCard title="تسعير الموديلات">
        {loading && !data ? (
          <PageSkeleton rows={6} />
        ) : models.length === 0 ? (
          <EmptyState text="مفيش مدخلات تسعير راجعة من الداشبورد — جرّب التحديث." icon="🏷" />
        ) : (
          <>
            {/* موبايل: كروت */}
            <div className="flex flex-col gap-2 sm:hidden">
              {models.map((m) => (
                <div key={m.id} className="rounded-xl border border-sl-line bg-sl-surface2 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p dir="ltr" className="truncate text-start text-sm font-bold text-sl-ink">{m.model}</p>
                      {m.provider ? (
                        <p dir="ltr" className="truncate text-start font-mono text-[10px] text-sl-dim">{m.provider}</p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {m.free ? (
                        <span className="flex items-center gap-1 rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                          <Gift className="h-3 w-3" aria-hidden="true" />
                          مجاني
                        </span>
                      ) : null}
                      <Switch checked disabled aria-label={`عرض فقط — ${m.model}`} />
                    </div>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-sl-line/60 pt-2 text-[11px]">
                    <span className="text-sl-dim">
                      الإدخال <span dir="ltr" className="font-bold text-sl-ink">{usd(m.inputPerM, m.currency)}</span>
                    </span>
                    <span className="text-sl-dim">
                      الإخراج <span dir="ltr" className="font-bold text-sl-ink">{usd(m.outputPerM, m.currency)}</span>
                    </span>
                  </div>
                  {m.note ? (
                    <p className="mt-1.5 text-[10px] leading-4 text-sl-dim" dir="auto">{m.note}</p>
                  ) : null}
                </div>
              ))}
            </div>

            {/* ديسكتوب: جدول */}
            <div className="hidden overflow-x-auto rounded-xl border border-sl-line sm:block">
              <table className="w-full min-w-[640px] text-sm" aria-label="جدول تسعير الموديلات">
                <thead>
                  <tr className="border-b border-sl-line bg-sl-surface2 text-xs text-sl-dim">
                    <th scope="col" className="px-4 py-3 text-start font-bold">الموديل</th>
                    <th scope="col" className="px-4 py-3 text-start font-bold">المزوّد</th>
                    <th scope="col" className="px-4 py-3 text-start font-bold">الإدخال ($/مليون)</th>
                    <th scope="col" className="px-4 py-3 text-start font-bold">الإخراج ($/مليون)</th>
                    <th scope="col" className="px-4 py-3 text-start font-bold">الإدراج</th>
                  </tr>
                </thead>
                <tbody>
                  {models.map((m) => (
                    <tr key={m.id} className="border-b border-sl-line/60 last:border-0 transition-colors hover:bg-white/[0.03]">
                      <td className="px-4 py-3">
                        <span className="block max-w-[280px] truncate font-bold text-sl-ink" dir="ltr" title={m.note ?? undefined}>
                          {m.model}
                        </span>
                        {m.free ? (
                          <span className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                            <Gift className="h-3 w-3" aria-hidden="true" />
                            مجاني
                          </span>
                        ) : m.note ? (
                          <span className="mt-0.5 block max-w-[280px] truncate text-[10px] text-sl-dim" dir="auto">{m.note}</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <span dir="ltr" className="font-mono text-xs font-semibold text-sl-dim">{m.provider || "—"}</span>
                      </td>
                      <td dir="ltr" className="px-4 py-3 text-start font-bold tabular-nums text-sl-ink">{usd(m.inputPerM, m.currency)}</td>
                      <td dir="ltr" className="px-4 py-3 text-start font-bold tabular-nums text-sl-ink">{usd(m.outputPerM, m.currency)}</td>
                      <td className="px-4 py-3">
                        <span className="flex items-center gap-2">
                          {/* عرض فقط — التعديل superadmin في هرمس مباشرة */}
                          <Switch
                            checked
                            disabled
                            aria-label={`عرض فقط — ${m.model}`}
                            className="data-[state=checked]:bg-violet-400/70"
                          />
                          <span className="text-[11px] font-bold text-emerald-300">مدرج</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-[11px] leading-5 text-sl-dim">
              <Percent className="h-3.5 w-3.5 shrink-0 text-amber-300" aria-hidden="true" />
              المفتاح بجانب كل موديل <strong className="text-sl-ink">عرض فقط</strong> — وجود الصف في الكتالوج
              معناه الموديل مدرج ومستخدم في احتساب التكلفة.
            </p>
          </>
        )}
      </SectionCard>

      {/* ملاحظة احتساب التكلفة */}
      <div className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4">
        <h2 className="flex items-center gap-2 text-sm font-extrabold text-sl-ink">
          <Percent className="h-4 w-4 text-amber-300" aria-hidden="true" />
          احتساب التكلفة
        </h2>
        <p className="mt-2 text-xs leading-6 text-sl-dim">
          الأسعار دي هي <strong className="text-sl-ink">تكلفة المزوّد</strong> لكل مليون توكن من كتالوج
          التسعير — وهرمس بيحسب تكلفة كل رسالة من الكتالوج ده وقت القراءة (أي تعديل بيعيد تسعير
          التاريخ). التعديل نفسه متاح للـsuperadmin فقط عبر لوحة الداشبورد
          (<span dir="ltr" className="font-mono">POST /api/admin/pricing</span>) — الصفحة هنا عرض فقط.
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
          <div className="rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2">
            <p className="text-sl-dim">أرخص إدخال</p>
            <p dir="ltr" className="text-start font-extrabold text-emerald-300">{usd(cheapestIn, "USD")}</p>
          </div>
          <div className="rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2">
            <p className="text-sl-dim">أغلى إخراج</p>
            <p dir="ltr" className="text-start font-extrabold text-amber-300">{usd(priciestOut, "USD")}</p>
          </div>
        </div>
      </div>
    </PageFrame>
  );
}
