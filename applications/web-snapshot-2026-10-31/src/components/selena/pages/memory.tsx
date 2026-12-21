// ═══════════════════════════════════════════════════════════════════
// صفحة الذاكرة (🧠) — V36-2c: المصدر الأساسي بقى ذاكرة سيلينا
// المحلية الحقيقية (MemoryNote عبر GET /selena/api/memory — الملاحظات
// اللي الوكيل بيكتبها فعليًا بأداة memory_save وبتتُحقن في السياق)،
// وعلى الإنتاج بيتفضل رد هيرمس الأغنى (memory/stats) لو البوابة
// متاحة. مفيش بيانات وهمية — الفشل/المعاينة = حالة خطأ/فراغ صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  StatCard,
  SectionCard,
  DataRow,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
} from "./page-kit";
import { selenaApi } from "@/lib/selena/client";
import { Input } from "@/components/ui/input";

interface MemoryEntry {
  key: string;
  value: string;
  scope?: string;
  updated?: string;
}
interface MemoryStats {
  entries?: number;
  keys?: number;
  sessions?: number;
  updatedToday?: number;
  lastUpdate?: string;
}
interface MemoryPayload {
  stats?: MemoryStats;
  entries?: MemoryEntry[];
  items?: MemoryEntry[];
  total?: number;
}

export default function MemoryPage() {
  // V36-2c — الذاكرة المحلية الحقيقية أولًا + إثراء هيرمس على الإنتاج
  const [data, setData] = useState<MemoryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/selena/api/memory", { cache: "no-store" });
        const j = (await res.json().catch(() => null)) as MemoryPayload | null;
        if (!alive) return;
        if (!res.ok || !j) throw new Error("تعذر تحميل الذاكرة المحلية");
        let payload: MemoryPayload = j;
        try {
          const dash = (await selenaApi.rpc("platform.call", {
            service: "dashboard",
            path: "/api/abdelsalam/memory/stats",
            method: "GET",
          })) as { ok?: boolean; data?: MemoryPayload };
          if (dash?.ok !== false && dash?.data && typeof dash.data === "object") {
            payload = { ...payload, ...dash.data };
          }
        } catch {
          // بوابة مش متاحة (معاينة) — الذاكرة المحلية كفاية
        }
        if (!alive) return;
        setData(payload);
      } catch (err) {
        if (!alive) return;
        setError((err as Error).message ?? "تعذر تحميل الذاكرة");
        setData(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  const [query, setQuery] = useState("");
  // ── تحصين ضد أي شكل باك-إند (إصلاح انهيار الصفحة): نقبل المصفوفات بس.
  // الباك-إند بيرجع أسماء مختلفة (entries/items/memories) — و"items"
  // ممكن يكون رقم (عدد) مش مصفوفة. أي حاجة مش مصفوفة بتتشال.
  const entries: MemoryEntry[] = useMemo(() => {
    const candidates = [data?.entries, data?.items, (data as { memories?: unknown } | undefined)?.memories];
    for (const c of candidates) {
      if (Array.isArray(c)) {
        return c
          .filter((e): e is MemoryEntry => Boolean(e) && typeof (e as MemoryEntry).key === "string")
          .map((e) => ({
            key: String(e.key),
            value: String(e.value ?? "—"),
            scope: typeof e.scope === "string" ? e.scope : undefined,
            updated: typeof e.updated === "string" ? e.updated : undefined,
          }));
      }
    }
    return [];
  }, [data]);
  const st = data?.stats ?? {};

  // بحث فوري من جهة العميل — مفتاح أو قيمة أو نطاق
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.key.toLowerCase().includes(q) ||
        e.value.toLowerCase().includes(q) ||
        (e.scope ?? "").toLowerCase().includes(q)
    );
  }, [entries, query]);

  const totalEntries = st.entries ?? (typeof data?.total === "number" ? data.total : entries.length);

  return (
    <PageFrame
      title="الذاكرة"
      icon="🧠"
      subtitle="ذاكرة سيلينا المحفوظة عنك — ومتصفح القيم المحفوظة"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}
      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : (
        <>
          {/* إحصائيات */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="إجمالي القيود" value={totalEntries} hint="مفتاح/قيمة محفوظ" tone="good" />
            <StatCard label="المفاتيح الفريدة" value={st.keys ?? entries.length} />
            <StatCard label="جلسات محفوظة" value={st.sessions ?? "—"} />
            <StatCard label="تحديثات النهارده" value={st.updatedToday ?? "—"} />
          </div>

          {/* متصفح الذاكرة */}
          <SectionCard
            title="متصفح الذاكرة — كل اللي سيلينا فاكراه"
            actions={
              <span className="text-[11px] font-bold text-sl-dim tabular-nums">
                {filtered.length} من {entries.length}
              </span>
            }
          >
            <div className="relative mb-3">
              <Search
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim"
                aria-hidden="true"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ابحث في المفاتيح والقيم…"
                aria-label="بحث في الذاكرة"
                className="h-11 bg-sl-bg ps-10 text-sm"
              />
            </div>
            {entries.length === 0 ? (
              <EmptyState text="الذاكرة فاضية لسه — سيلينا بتبدأ تحفظ من أول محادثة." icon="🧠" />
            ) : filtered.length === 0 ? (
              <EmptyState text={`مفيش قيم بتطابق «${query.trim()}» — جرّب كلمة تانية.`} icon="🔎" />
            ) : (
              <div>
                {filtered.map((e, i) => (
                  <div
                    key={`${e.key}-${i}`}
                    className="flex items-start justify-between gap-3 border-b border-sl-line/60 py-2.5 last:border-0"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-sl-dim">{e.key}</p>
                      <p className="mt-0.5 break-words text-sm font-semibold text-sl-ink">{e.value}</p>
                      {e.updated ? <p className="mt-1 text-[10px] text-sl-dim">{e.updated}</p> : null}
                    </div>
                    <span className="shrink-0 rounded-full bg-white/5 px-2.5 py-1 text-[10px] font-bold text-sl-dim">
                      {e.scope ?? "ذاكرة"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>

          {/* تفاصيل الحفظ */}
          <SectionCard title="تفاصيل الحفظ">
            <DataRow label="آخر تحديث" value={st.lastUpdate ?? "—"} />
            <DataRow label="النطاق" value="حسابك بس — بياناتك ملكك" />
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">الذاكرة دي بتاع إيه؟</strong> الوكيل بيكتب الحقائق
            المهمة عنك (بأداة الحفظ أثناء المحادثة) في قيم مفتاح/قيمة عشان الردود تبقى شخصية.
            ابحث فوق بأي كلمة، ولو حابب تعدّل أو تمسح قيمة، ده متاح من إعدادات الحساب على الإنتاج.
          </p>
        </>
      )}
    </PageFrame>
  );
}
