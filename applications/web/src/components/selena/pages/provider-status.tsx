// ═══════════════════════════════════════════════════════════════════
// حالة المزودين (📡) — نبض مزودي الموديلات من /api/providers/status:
// كرت لكل مزود (زمن الاستجابة + نسبة النجاح + الحالة + آخر خطأ)
// + كروت إجمالية للصورة الكاملة. المسار بيتجدد من فحص الصحة الدوري.
//
// FIX-B3 (B-12): مفيش أي مزودين وهميين بأرقام متلفة. الفحص الحي
// بيتعرض لو الباك-إند رجّع صفوف فعلية؛ لو المسار مش متاح/فشل →
// حالة «غير متاح» صادقة + قائمة أسماء مزودي التشكيلة الحقيقيين من
// GET /selena/api/models (أسماء بس — بدون أي مؤشرات صحّية متلفة).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, TriangleAlert, Wifi, WifiOff } from "lucide-react";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote,
  EmptyState, ErrorBanner, PageSkeleton, usePlatformData,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── الأنواع ──────────────────────────────────────────────────────
type Health = "healthy" | "degraded" | "down" | "unknown";

interface ProviderRow {
  name: string;
  latency: number | null;
  successRate: number | null; // 0..100
  health: Health;
  lastError: string;
  lastCheck: string | null; // ISO
}

// ─── أدوات ترويض الرد الحقيقي ─────────────────────────────────────
function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

function normHealth(v: string): Health {
  const s = v.toLowerCase();
  if (["healthy", "up", "ok", "online", "active"].some((k) => s.includes(k))) return "healthy";
  if (["degraded", "slow", "warn", "flap"].some((k) => s.includes(k))) return "degraded";
  if (["down", "error", "dead", "offline", "fail"].some((k) => s.includes(k))) return "down";
  return "unknown";
}

function normRate(v: unknown): number | null {
  const n = num(v);
  if (n === null) return null;
  return n >= 0 && n <= 1 ? n * 100 : n; // كسر 0..1 أو نسبة 0..100
}

function normProvider(p: unknown): ProviderRow | null {
  const o = asRecord(p);
  if (!o) return null;
  const name = str(o.name) || str(o.provider) || str(o.provider_id) || str(o.id);
  if (!name) return null;
  const rate = normRate(o.success_rate ?? o.successRate ?? o.success ?? o.ok_rate);
  const check = str(o.last_check ?? o.checked_at ?? o.lastCheck ?? o.last_checked_at);
  return {
    name,
    latency: num(o.latency ?? o.latency_ms ?? o.latencyMs ?? o.p95),
    successRate: rate,
    health: normHealth(str(o.status ?? o.health ?? o.state)),
    lastError: str(o.last_error ?? o.lastError ?? o.error),
    lastCheck: check || null,
  };
}

function rowsFrom(payload: unknown): ProviderRow[] {
  const arr = Array.isArray(payload)
    ? payload
    : asRecord(payload)?.providers ?? asRecord(payload)?.items;
  if (!Array.isArray(arr)) return [];
  return arr.map(normProvider).filter((p): p is ProviderRow => p !== null);
}

// ─── مزودو التشكيلة الحقيقيون (أسماء من /selena/api/models) ────────
interface RosterProvider {
  name: string;
  models: number;
}
async function fetchRosterProviders(): Promise<RosterProvider[]> {
  try {
    const res = await fetch("/selena/api/models", { cache: "no-store", credentials: "include" });
    if (!res.ok) return [];
    const d = (await res.json()) as {
      roster?: { provider?: unknown; name?: unknown; id?: unknown }[];
    };
    if (!Array.isArray(d.roster)) return [];
    const counts = new Map<string, number>();
    for (const m of d.roster) {
      const o = (m ?? {}) as { provider?: unknown; name?: unknown; id?: unknown };
      const prov = typeof o.provider === "string" && o.provider.trim() ? o.provider.trim() : "";
      if (!prov) continue;
      counts.set(prov, (counts.get(prov) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([name, models]) => ({ name, models }))
      .sort((a, b) => b.models - a.models);
  } catch {
    return [];
  }
}

// ─── عناصر العرض ──────────────────────────────────────────────────
const HEALTH_AR: Record<Health, string> = {
  healthy: "سليم",
  degraded: "متدهور",
  down: "ساقط",
  unknown: "مجهول",
};

function HealthPill({ h }: { h: Health }) {
  const cls = {
    healthy: "bg-emerald-400/15 text-emerald-300",
    degraded: "bg-amber-400/15 text-amber-300",
    down: "bg-red-400/15 text-red-300",
    unknown: "bg-white/10 text-sl-dim",
  }[h];
  return <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", cls)}>{HEALTH_AR[h]}</span>;
}

function latencyTone(ms: number | null): string {
  if (ms === null) return "text-red-300";
  if (ms < 800) return "text-emerald-300";
  if (ms < 2000) return "text-amber-300";
  return "text-red-300";
}

function rateTone(rate: number | null): string {
  if (rate === null) return "text-sl-dim";
  if (rate >= 95) return "text-emerald-300";
  if (rate >= 80) return "text-amber-300";
  return "text-red-300";
}

function Bar({ pct, tone }: { pct: number; tone: "good" | "warn" | "bad" | "dim" }) {
  const fill = { good: "bg-emerald-400", warn: "bg-amber-400", bad: "bg-red-400", dim: "bg-white/25" }[tone];
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-white/10"
      role="presentation"
    >
      <div className={cn("h-full rounded-full transition-all", fill)} style={{ width: `${Math.min(100, Math.max(2, pct))}%` }} />
    </div>
  );
}

function agoAr(iso: string | null): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return "الآن";
  if (m === 1) return "منذ دقيقة";
  if (m < 60) return `منذ ${m.toLocaleString("ar-EG")} دقيقة`;
  const h = Math.round(m / 60);
  return h === 1 ? "منذ ساعة" : `منذ ${h.toLocaleString("ar-EG")} ساعة`;
}

function ProviderCard({ p }: { p: ProviderRow }) {
  const rate = p.successRate;
  const rateToneKey = rate === null ? "dim" : rate >= 95 ? "good" : rate >= 80 ? "warn" : "bad";
  return (
    <div className="flex flex-col rounded-2xl border border-sl-line bg-sl-surface p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {p.health === "down" ? (
            <WifiOff className="h-4 w-4 shrink-0 text-red-300" aria-hidden="true" />
          ) : (
            <Wifi className={cn("h-4 w-4 shrink-0", p.health === "healthy" ? "text-emerald-300" : "text-amber-300")} aria-hidden="true" />
          )}
          <h3 dir="ltr" className="truncate font-mono text-sm font-extrabold text-sl-ink">{p.name}</h3>
        </div>
        <HealthPill h={p.health} />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <p className="text-[10px] font-bold text-sl-dim">زمن الاستجابة</p>
          <p dir="ltr" className={cn("text-xl font-extrabold tabular-nums", latencyTone(p.latency))}>
            {p.latency === null ? "—" : `${Math.round(p.latency)} ms`}
          </p>
        </div>
        <div>
          <p className="text-[10px] font-bold text-sl-dim">نسبة النجاح</p>
          <p dir="ltr" className={cn("text-xl font-extrabold tabular-nums", rateTone(rate))}>
            {rate === null ? "—" : `${rate.toFixed(1)}%`}
          </p>
        </div>
      </div>

      <div className="mt-2.5">
        <Bar pct={rate ?? 0} tone={rateToneKey as "good" | "warn" | "bad" | "dim"} />
      </div>

      {p.lastError ? (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-red-400/25 bg-red-400/10 p-2.5">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-300" aria-hidden="true" />
          <p dir="auto" className="min-w-0 break-words text-[11px] font-semibold leading-5 text-red-200">{p.lastError}</p>
        </div>
      ) : null}

      <p className="mt-3 text-[10px] text-sl-dim">آخر فحص: {agoAr(p.lastCheck)}</p>
    </div>
  );
}

// ─── الصفحة ────────────────────────────────────────────────────────
export default function ProviderStatusPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<unknown>(
    "dashboard", "/api/providers/status", "GET"
  );

  // FIX-B3: صفوف حية من الباك-إند بس — مفيش fallback لمزودين وهميين.
  const liveRows = useMemo(() => rowsFrom(data), [data]);
  const liveAvailable = liveRows.length > 0;

  const healthy = liveRows.filter((p) => p.health === "healthy").length;
  const degraded = liveRows.filter((p) => p.health === "degraded").length;
  const down = liveRows.filter((p) => p.health === "down").length;

  const withLatency = liveRows.filter((p) => p.latency !== null);
  const avgLatency = withLatency.length
    ? Math.round(withLatency.reduce((s, p) => s + (p.latency ?? 0), 0) / withLatency.length)
    : null;
  const withRate = liveRows.filter((p) => p.successRate !== null);
  const avgRate = withRate.length
    ? withRate.reduce((s, p) => s + (p.successRate ?? 0), 0) / withRate.length
    : null;

  // مصدر حقيقي تاني: أسماء مزودي التشكيلة (بدون مؤشرات صحّية)
  const [roster, setRoster] = useState<RosterProvider[] | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchRosterProviders().then((r) => {
      if (alive) setRoster(r);
    });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <PageFrame
      title="حالة المزودين"
      icon="📡"
      subtitle="نبض مزودي الموديلات — الاستجابة والنجاح والأعطال"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {/* الشارة دي بتظهر بس لما يكون في صفوف فحص معاينة معروضة فعلاً —
          أسماء التشكيلة تحت حقيقية، فمينفعش نعلّمها «تجريبية» (FIX-B3) */}
      <PreviewNote show={preview && liveAvailable} />

      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* الصورة الكاملة — أرقام حية بس (FIX-B3) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard
          label="المزودين"
          value={liveAvailable ? liveRows.length.toLocaleString("ar-EG") : "غير متاح"}
          hint={liveAvailable ? "مرصودين للفحص" : "الفحص الحي مش راجع دلوقتي"}
        />
        <StatCard
          label="سليم"
          value={liveAvailable ? healthy.toLocaleString("ar-EG") : "غير متاح"}
          tone={liveAvailable && healthy ? "good" : "default"}
          hint={liveAvailable && degraded ? `${degraded.toLocaleString("ar-EG")} متدهور` : liveAvailable ? "كلهم تمام" : undefined}
        />
        <StatCard
          label="ساقط"
          value={liveAvailable ? down.toLocaleString("ar-EG") : "غير متاح"}
          tone={liveAvailable && down ? "bad" : "default"}
          hint={liveAvailable && down ? "محتاجين تدخل فوري" : liveAvailable ? "مفيش انقطاعات" : undefined}
        />
        <StatCard
          label="متوسط الاستجابة"
          value={avgLatency === null ? "غير متاح" : `${avgLatency.toLocaleString("ar-EG")} م‌ث`}
          tone={avgLatency === null ? "default" : avgLatency < 800 ? "good" : "warn"}
          hint={avgRate === null ? undefined : `متوسط النجاح ${avgRate.toFixed(1)}٪`}
        />
      </div>

      {/* كروت المزودين — فحص حي من الباك-إند بس */}
      <SectionCard title="المزودون — فحص حي">
        {loading ? (
          <PageSkeleton rows={4} />
        ) : !liveAvailable ? (
          <EmptyState
            text="الفحص الحي لمزودي الموديلات غير متاح دلوقتي (مسار /api/providers/status على الداشبورد) — الأرقام الصحّية هتظهر أول ما يتاح."
            icon="📡"
          />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {liveRows.map((p) => (
              <ProviderCard key={p.name} p={p} />
            ))}
          </div>
        )}
      </SectionCard>

      {/* مزودو التشكيلة — أسماء حقيقية من /selena/api/models (بدون مؤشرات متلفة) */}
      <SectionCard
        title="مزودو التشكيلة — اللي شغالين في توجيه الموديلات"
        desc="أسماء حقيقية من تشكيلة المنصة — حالة كل مزود الصحّية بتتحدد من فحص الداشبورد فوق"
      >
        {roster === null ? (
          <PageSkeleton rows={2} />
        ) : roster.length === 0 ? (
          <EmptyState text="مفيش مزودين راجعين من التشكيلة دلوقتي." icon="🧭" />
        ) : (
          <ul className="flex flex-wrap gap-2">
            {roster.map((r) => (
              <li
                key={r.name}
                dir="auto"
                className="flex items-center gap-1.5 rounded-full border border-sl-line bg-sl-bg px-3 py-1.5 text-[11px]"
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-white/30" />
                <span className="font-bold text-sl-ink">{r.name}</span>
                <span className="text-sl-dim tabular-nums">{r.models.toLocaleString("ar-EG")} موديل</span>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <Activity className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
        <span>
          الفحص الحي من <span dir="ltr" className="font-mono text-sl-ink">GET /api/providers/status</span> على
          الداشبورد — لو المسار رجّع صفوف، بتشوف لكل مزود زمن الاستجابة ونسبة الطلبات الناجحة (النافذة الأخيرة)
          وآخر خطأ لو حصل. «متدهور» معناها المزود شغّال بس بطيء أو بيرجع أخطاء متقطعة — التوجيه بيحوّله للمسار
          البديل تلقائيًا؛ و«ساقط» معناها مفيش اتصال خالص والطلبات بتتصدّ قبل ما توصل له. ولو المسار مش
          راجع صفوف (زي دلوقتي)، بنعرض أسماء مزودي التشكيلة الحقيقيين من غير أي مؤشرات صحّية تخمينية.
        </span>
      </p>
    </PageFrame>
  );
}
