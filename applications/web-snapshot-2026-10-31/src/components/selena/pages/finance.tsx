// ═══════════════════════════════════════════════════════════════════
// المالية (💰) — أمر المالك: الفلوس الداخلة والخارجة والصافي.
// الداخل: selena-billing /admin/finance · الخارج: تكلفة التوكنز الفعلية
// (dashboard /api/admin/analytics) — كل رقم حقيقي، وأي مصدر واقع يظهر
// بانر صادق بدل رقم متلف.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  PageFrame, RefreshBtn, StatCard, SectionCard, DataRow,
  EmptyState, ErrorBanner, PageSkeleton,
} from "./page-kit";

interface FinanceResp {
  generatedAt?: string;
  periodDays?: number;
  sources?: { billing?: boolean; analytics?: boolean };
  moneyIn?: {
    subscriptionEgp?: number | null;
    topupEgp?: number | null;
    pendingEgp?: number | null;
    invoices?: { total?: number; paid_count?: number; paid_usd?: number; paid_egp?: number; by_status?: Record<string, number> } | null;
    orders?: { total?: number; by_state?: Record<string, number>; by_plan?: Record<string, number>; by_cycle?: Record<string, number>; paid_count?: number } | null;
    topups?: { total?: number; by_state?: Record<string, number>; paid_count?: number; paid_egp?: number; pending_egp?: number } | null;
  };
  moneyOut?: {
    estimatedUsd?: number | null;
    actualUsd?: number | null;
    inputTokens?: number | null;
    outputTokens?: number | null;
    apiCalls?: number | null;
    models?: { model?: string; estimated_cost?: number; api_calls?: number }[] | null;
  };
  netUsd?: number | null;
  perUser?: { userId?: string; costUsd?: number; inputTokens?: number; outputTokens?: number }[];
  users?: { total?: number | null; withUsage?: number };
  plans?: { id?: string; nameAr?: string; priceMonthly?: string; active?: boolean }[] | null;
}

const num = (v?: number | null, d = 2) => (typeof v === "number" ? v.toFixed(d) : "—");
const nf = (v?: number | null) => (typeof v === "number" ? v.toLocaleString("en-US") : "—");

function Chips({ title, map }: { title: string; map?: Record<string, number> }) {
  const rows = Object.entries(map ?? {});
  if (!rows.length) return null;
  return (
    <div className="mt-2">
      <div className="mb-1 text-[11px] font-bold text-sl-dim">{title}</div>
      <div className="flex flex-wrap gap-2">
        {rows.map(([k, v]) => (
          <span key={k} className="rounded-full bg-sl-card px-2.5 py-1 text-[11px] font-bold text-sl-dim">
            {k}: {v}
          </span>
        ))}
      </div>
    </div>
  );
}

export function FinancePage() {
  const [days, setDays] = useState(90);
  const [data, setData] = useState<FinanceResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/selena/api/admin/finance?days=${days}`, { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as FinanceResp & { error?: { message?: string } };
      if (!res.ok) {
        setError(body?.error?.message ?? `تعذر جلب البيانات (${res.status})`);
        setData(null);
        return;
      }
      setData(body);
    } catch {
      setError("تعذر الاتصال بالباك-إند");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void load();
  }, [load]);

  const d = data;
  const topModels = useMemo(
    () => (d?.moneyOut?.models ?? []).slice().sort((a, b) => (b.estimated_cost ?? 0) - (a.estimated_cost ?? 0)).slice(0, 8),
    [d]
  );

  if (loading && !d) return <PageSkeleton rows={6} />;

  return (
    <PageFrame title="المالية" icon="💰" actions={<RefreshBtn onClick={() => void load()} loading={loading} />}>
      {error ? <ErrorBanner error={error} onRetry={() => void load()} /> : null}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        {[7, 30, 90].map((p) => (
          <button
            key={p}
            onClick={() => setDays(p)}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold ${days === p ? "bg-sl-accent text-white" : "bg-sl-card text-sl-dim"}`}
          >
            {p} يوم
          </button>
        ))}
        <span className="text-[11px] text-sl-dim">
          {d?.generatedAt ? `آخر تحديث: ${new Date(d.generatedAt).toLocaleString("en-GB")}` : ""}
        </span>
      </div>

      {d?.sources && !d.sources.billing ? (
        <ErrorBanner error="مصدر الفواتير مش متاح دلوقتي — مسار /admin/finance محتاج إعادة تشغيل خدمة الفواتير." />
      ) : null}
      {d?.sources && !d.sources.analytics ? (
        <ErrorBanner error="مصدر الاستهلاك مش متاح — رقم التكلفة مش معروض بدل ما يبقى غلط." />
      ) : null}

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <StatCard label="دخل الاشتراكات (جنيه)" value={`${num(d?.moneyIn?.subscriptionEgp)} ج.م`} />
        <StatCard label="تكلفة التوكنز (دولار)" value={`$${num(d?.moneyOut?.estimatedUsd, 4)}`} />
        <StatCard label="الصافي" value={`$${num(d?.netUsd, 4)}`} tone={(d?.netUsd ?? 0) >= 0 ? "good" : "bad"} />
        <StatCard label="شحن معلّق (جنيه)" value={num(d?.moneyIn?.pendingEgp)} tone="warn" />
      </div>

      <SectionCard title="الفلوس الداخلة">
        <DataRow label="فواتير مدفوعة" value={`${nf(d?.moneyIn?.invoices?.paid_count)} من ${nf(d?.moneyIn?.invoices?.total)}`} />
        <DataRow label="إجمالي الفواتير المدفوعة (جنيه)" value={num(d?.moneyIn?.invoices?.paid_egp)} />
        <DataRow label="أوردرات مدفوعة" value={`${nf(d?.moneyIn?.orders?.paid_count)} من ${nf(d?.moneyIn?.orders?.total)}`} />
        <DataRow label="شحنات مدفوعة (جنيه)" value={num(d?.moneyIn?.topups?.paid_egp)} />
        <DataRow label="شحنات معلّقة (جنيه)" value={num(d?.moneyIn?.topups?.pending_egp)} />
        <Chips title="الفواتير حسب الحالة" map={d?.moneyIn?.invoices?.by_status} />
        <Chips title="الأوردرات حسب الحالة" map={d?.moneyIn?.orders?.by_state} />
        <Chips title="الأوردرات حسب الخطة" map={d?.moneyIn?.orders?.by_plan} />
        <Chips title="دورة الدفع" map={d?.moneyIn?.orders?.by_cycle} />
      </SectionCard>

      <SectionCard title={`الفلوس الخارجة (${days} يوم)`}>
        <DataRow label="تكلفة تقديرية" value={`$${num(d?.moneyOut?.estimatedUsd, 4)}`} />
        <DataRow label="تكلفة فعلية من المزوّد" value={`$${num(d?.moneyOut?.actualUsd, 4)}`} />
        <DataRow label="توكنز داخلة" value={nf(d?.moneyOut?.inputTokens)} />
        <DataRow label="توكنز خارجة" value={nf(d?.moneyOut?.outputTokens)} />
        <DataRow label="استدعاءات API" value={nf(d?.moneyOut?.apiCalls)} />
        <Chips title="المستخدمين" map={d?.users ? { "إجمالي": d.users.total ?? 0, "لهم استهلاك": d.users.withUsage ?? 0 } : undefined} />
      </SectionCard>

      <SectionCard title="أغلى المستخدمين">
        {(d?.perUser ?? []).length === 0 ? (
          <EmptyState text="مفيش استهلاك مسجّل في الفترة دي" />
        ) : (
          (d?.perUser ?? []).slice(0, 12).map((u) => (
            <DataRow key={u.userId} label={u.userId ?? "—"} value={`$${num(u.costUsd, 4)} · ${nf((u.inputTokens ?? 0) + (u.outputTokens ?? 0))} توكن`} />
          ))
        )}
      </SectionCard>

      <SectionCard title="أغلى الموديلات">
        {topModels.length === 0 ? (
          <EmptyState text="مفيش بيانات موديلات" />
        ) : (
          topModels.map((m) => (
            <DataRow key={m.model} label={m.model ?? "—"} value={`$${num(m.estimated_cost, 4)} · ${nf(m.api_calls)} نداء`} />
          ))
        )}
      </SectionCard>

      <SectionCard title="الباقات">
        {(d?.plans ?? []).length === 0 ? (
          <EmptyState text="مفيش باقات" />
        ) : (
          (d?.plans ?? []).map((p) => (
            <DataRow key={p.id} label={p.nameAr ?? p.id ?? "—"} value={`${p.priceMonthly ?? "—"} شهري${p.active ? "" : " (متوقفة)"}`} />
          ))
        )}
      </SectionCard>
    </PageFrame>
  );
}

export default FinancePage;
