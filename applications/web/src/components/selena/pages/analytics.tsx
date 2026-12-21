// ═══════════════════════════════════════════════════════════════════
// التحليلات (📊) — FULL DEEP PARITY مع صفحة AnalyticsPage في داشبورد
// هيرمس الحقيقي (PARITY-B3 · الصفحة ١/٣):
//   • محدد الفترة ٧/٣٠/٩٠ يوم (نفس PERIODS في هيرمس) + تحديث
//   • الإحصائيات من totals: التوكنز الكلية/دخل/خرج + الجلسات (بمعدل
//     يومي) + الطلبات (api_calls)
//   • الرسم اليومي المكوّن (input/output) مع hover tooltips
//   • جدول الأيام قابل للترتيب (اليوم/الجلسات/دخل/خرج)
//   • جدول الموديلات قابل للترتيب (الموديل/الجلسات/التوكنز)
//   • جدول المهارات (skills.top_skills: تحميلات/تعديلات/إجمالي/آخر
//     استخدام) — قسم جديد من عقد هيرمس الحقيقي
//   • قسم الأدوات (tools[] الحقيقية من الرد) + المهام المساعدة by_task
//   • حالات صادقة: preview/خطأ/فراغ/غير متاح — ممنوع أي رقم وهمي
// المصدر: GET dashboard /api/analytics/usage?days=N (نفس نداء صفحة
// هيرمس نفسها — العقد في lib/api.ts: getAnalytics).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, BarChart3, Brain, Cpu, TrendingUp, Wrench } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  StatCard,
  SectionCard,
  PageSkeleton,
  ErrorBanner,
  PreviewNote,
  EmptyState,
  usePlatformData,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── محددات الفترة — نفس PERIODS في AnalyticsPage.tsx ────────────
const PERIODS = [
  { label: "٧ أيام", days: 7 },
  { label: "٣٠ يوم", days: 30 },
  { label: "٩٠ يوم", days: 90 },
] as const;

// ─── عقد الرد الحقيقي (lib/api.ts — AnalyticsResponse) ───────────
interface DailyEntry {
  day: string;
  input_tokens: number | null;
  output_tokens: number | null;
  sessions: number | null;
  api_calls?: number | null;
}
interface ModelEntry {
  model: string;
  sessions: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  estimated_cost?: number | null;
}
interface SkillEntry {
  skill: string;
  view_count: number | null;
  manage_count: number | null;
  total_count: number | null;
  last_used_at: number | null;
}
interface ToolEntry {
  tool: string;
  count: number | null;
  percentage?: number | null;
}
interface TaskEntry {
  task: string;
  input_tokens: number | null;
  output_tokens: number | null;
  api_calls?: number | null;
  models?: string[];
}
interface AnalyticsResponse {
  daily?: DailyEntry[];
  by_model?: ModelEntry[];
  by_task?: TaskEntry[];
  tools?: ToolEntry[];
  totals?: {
    total_input?: number | null;
    total_output?: number | null;
    total_sessions?: number | null;
    total_api_calls?: number | null;
  };
  period_days?: number | null;
  skills?: {
    summary?: {
      total_skill_loads?: number | null;
      total_skill_edits?: number | null;
      distinct_skills_used?: number | null;
    };
    top_skills?: SkillEntry[];
  };
}

// ─── أدوات تنسيق عربية ───────────────────────────────────────────
const arNum = (n: number): string => Math.round(n).toLocaleString("ar-EG");
function arCompact(n: number): string {
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1)).toLocaleString("ar-EG")} مليون`;
  if (n >= 1_000) {
    const k = n / 1_000;
    return `${Number(k.toFixed(k >= 10 ? 0 : 1)).toLocaleString("ar-EG")} ألف`;
  }
  return Math.round(n).toLocaleString("ar-EG");
}
const weekdayAr = (day: string): string => {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("ar-EG", { weekday: "short" });
};
const dateAr = (day: string): string => {
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? day
    : d.toLocaleDateString("ar-EG", { day: "numeric", month: "short" });
};
function timeAgoAr(ts: number | null): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return "—";
  const diffS = Math.max(0, Date.now() / 1000 - ts);
  if (diffS < 60) return "الآن";
  if (diffS < 3600) return `منذ ${arNum(Math.floor(diffS / 60))} دقيقة`;
  if (diffS < 86400) return `منذ ${arNum(Math.floor(diffS / 3600))} ساعة`;
  return `منذ ${arNum(Math.floor(diffS / 86400))} يوم`;
}
const skillNameAr = (raw: string): string => {
  // المسار الكامل → اسم المهارة فقط (نفس عرض هيرمس لكن مقروء عربيًا)
  const base = raw.split("/").pop() ?? raw;
  return base.replace(/\/SKILL\.md$/i, "") || raw;
};

// ─── طبقة تطبيع دفاعية (null-safe) ───────────────────────────────
type Obj = Record<string, unknown>;
const asObj = (v: unknown): Obj | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null;
function num(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
}
const arrOf = (v: unknown): Obj[] =>
  Array.isArray(v) ? (v.filter((x) => x !== null && typeof x === "object") as Obj[]) : [];

// ─── ترتيب الجداول (نفس useTableSort في هيرمس: nulls دائمًا آخرًا) ──
type SortDir = "asc" | "desc";
function useTableSort<T extends Obj>(data: T[], defaultKey: string, defaultDir: SortDir = "desc") {
  const [sortKey, setSortKey] = useState<string>(defaultKey);
  const [sortDir, setSortDir] = useState<SortDir>(defaultDir);
  const sorted = useMemo(() => {
    return [...data].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const an = typeof av === "number" && Number.isFinite(av) ? av : null;
      const bn = typeof bv === "number" && Number.isFinite(bv) ? bv : null;
      if (an === null && bn === null) return 0;
      if (an === null) return 1; // nulls آخرًا مهما كان الاتجاه
      if (bn === null) return -1;
      const cmp = an < bn ? -1 : an > bn ? 1 : 0;
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [data, sortKey, sortDir]);
  const toggle = useCallback(
    (key: string) => {
      if (key === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
      else {
        setSortKey(key);
        setSortDir("desc");
      }
    },
    [sortKey],
  );
  return { sorted, sortKey, sortDir, toggle };
}

function SortHeader({
  label,
  col,
  sortKey,
  sortDir,
  toggle,
  align = "end",
}: {
  label: string;
  col: string;
  sortKey: string;
  sortDir: SortDir;
  toggle: (key: string) => void;
  align?: "start" | "end";
}) {
  const active = col === sortKey;
  const Icon = active ? (sortDir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <th
      scope="col"
      onClick={() => toggle(col)}
      aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
      className={cn(
        "cursor-pointer select-none whitespace-nowrap px-3 py-2 text-[11px] font-bold text-sl-dim",
        align === "end" ? "text-end" : "text-start",
      )}
    >
      <span className="inline-flex items-center gap-1 rounded px-1 transition-colors hover:bg-white/10">
        {label}
        <Icon className={cn("h-3 w-3 shrink-0", active ? "text-violet-300" : "text-sl-dim/50")} aria-hidden="true" />
      </span>
    </th>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function AnalyticsPage() {
  const [days, setDays] = useState<number>(7);
  const path = useMemo(() => `/api/analytics/usage?days=${days}`, [days]);
  const { data, loading, error, preview, refresh } = usePlatformData<AnalyticsResponse>("dashboard", path, "GET");

  // ── تطبيع الحقول (دفاعي — أي حقل ناقص = غير متاح مش كراش)
  const totals = asObj((data as unknown as Obj | undefined)?.totals) ?? {};
  const daily = useMemo(() => {
    return arrOf((data as unknown as Obj | undefined)?.daily).map((d) => ({
      day: typeof d.day === "string" ? d.day : "",
      input_tokens: num(d.input_tokens),
      output_tokens: num(d.output_tokens),
      sessions: num(d.sessions),
    }));
  }, [data]);
  const byModel = useMemo(() => {
    return arrOf((data as unknown as Obj | undefined)?.by_model).map((m) => ({
      model: typeof m.model === "string" ? m.model : "—",
      sessions: num(m.sessions),
      input_tokens: num(m.input_tokens),
      output_tokens: num(m.output_tokens),
      estimated_cost: num(m.estimated_cost),
    }));
  }, [data]);
  const topSkills = useMemo(() => {
    const skillsObj = asObj((data as unknown as Obj | undefined)?.skills);
    return arrOf(skillsObj?.top_skills).map((s) => ({
      skill: typeof s.skill === "string" ? s.skill : "—",
      view_count: num(s.view_count),
      manage_count: num(s.manage_count),
      total_count: num(s.total_count),
      last_used_at: num(s.last_used_at),
    }));
  }, [data]);
  const tools = useMemo(() => {
    return arrOf((data as unknown as Obj | undefined)?.tools).map((t) => ({
      tool: typeof t.tool === "string" ? t.tool : "—",
      count: num(t.count),
      percentage: num(t.percentage),
    }));
  }, [data]);
  const byTask = useMemo(() => {
    return arrOf((data as unknown as Obj | undefined)?.by_task)
      .map((t) => ({
        task: typeof t.task === "string" ? t.task : "—",
        input_tokens: num(t.input_tokens),
        output_tokens: num(t.output_tokens),
        api_calls: num(t.api_calls),
        models: Array.isArray(t.models) ? (t.models as unknown[]).map(String).filter(Boolean).slice(0, 3) : [],
      }))
      .filter((t) => (t.input_tokens ?? 0) + (t.output_tokens ?? 0) > 0);
  }, [data]);

  const skillsSummary = asObj(asObj((data as unknown as Obj | undefined)?.skills)?.summary) ?? {};

  const totalInput = num(totals.total_input);
  const totalOutput = num(totals.total_output);
  const totalSessions = num(totals.total_sessions);
  const totalCalls = num(totals.total_api_calls);
  const hasData = daily.length > 0 || byModel.length > 0 || topSkills.length > 0;

  // ── الجداول الثلاثة القابلة للترتيب (نفس مفاتيح هيرمس)
  const dailySort = useTableSort(daily, "day", "desc");
  const modelSort = useTableSort(byModel, "input_tokens", "desc");
  const skillSort = useTableSort(topSkills, "total_count", "desc");

  const maxDayTokens = useMemo(
    () => Math.max(1, ...daily.map((d) => (d.input_tokens ?? 0) + (d.output_tokens ?? 0))),
    [daily],
  );

  return (
    <PageFrame
      title="التحليلات"
      icon="📊"
      subtitle="تحليلات الاستخدام الحقيقية من هيرمس — التوكنز اليومية وتوزيع الموديلات والمهارات والأدوات"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview && !error} />
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* محدد الفترة — نفس PERIODS بتاعة هيرمس (٧/٣٠/٩٠) */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="فترة التحليل">
        {PERIODS.map((p) => (
          <button
            key={p.days}
            type="button"
            aria-pressed={days === p.days}
            onClick={() => setDays(p.days)}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors",
              days === p.days
                ? "border-violet-400/50 bg-violet-400/15 text-violet-200"
                : "border-sl-line text-sl-dim hover:bg-white/10 hover:text-sl-ink",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>

      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : !hasData ? (
        <EmptyState
          text="مفيش بيانات استخدام في الفترة دي — ابدأ جلسة جديدة وهتظهر التحليلات هنا."
          icon="📊"
        />
      ) : (
        <>
          {/* الإحصائيات — من totals الحقيقي (نفس بطاقات هيرمس) */}
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="إجمالي التوكنز"
              value={totalInput != null || totalOutput != null ? arCompact((totalInput ?? 0) + (totalOutput ?? 0)) : "غير متاح"}
              hint="دخل + خرج"
            />
            <StatCard
              label="توكنز الدخل"
              value={totalInput != null ? arCompact(totalInput) : "غير متاح"}
              hint="input"
            />
            <StatCard
              label="توكنز الخرج"
              value={totalOutput != null ? arCompact(totalOutput) : "غير متاح"}
              hint="output"
            />
            <StatCard
              label="الجلسات"
              value={
                totalSessions != null
                  ? `${arNum(totalSessions)}${days > 0 ? ` (~${arNum(Math.round((totalSessions / days) * 10) / 10)}/يوم)` : ""}`
                  : "غير متاح"
              }
              hint={`خلال ${arNum(days)} يوم`}
            />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="إجمالي الطلبات" value={totalCalls != null ? arNum(totalCalls) : "غير متاح"} hint="api calls" />
            <StatCard label="موديلات مستخدمة" value={arNum(byModel.length)} hint="by_model" />
            <StatCard
              label="تحميلات المهارات"
              value={num(skillsSummary.total_skill_loads) != null ? arNum(num(skillsSummary.total_skill_loads)!) : "غير متاح"}
              hint={num(skillsSummary.distinct_skills_used) != null ? `${arNum(num(skillsSummary.distinct_skills_used)!)} مهارة مختلفة` : "skills"}
            />
            <StatCard label="أيام لها بيانات" value={arNum(daily.length)} hint="daily" />
          </div>

          {/* الرسم اليومي المكوّن — دخل/خرج بألوان مختلفة + tooltip */}
          <SectionCard
            title="الاستخدام اليومي للتوكنز"
            desc="أعمدة مكوّنة: الدخل (أخضر) والخرج (بنفسجي) — نفس رسم هيرمس اليومي"
            actions={
              <span className="flex items-center gap-3 text-[10px] font-bold text-sl-dim">
                <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-400/70" aria-hidden="true" />دخل</span>
                <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-violet-400/70" aria-hidden="true" />خرج</span>
              </span>
            }
          >
            {daily.length === 0 ? (
              <EmptyState text="مفيش بيانات يومية في الفترة." icon="🪙" />
            ) : (
              <div
                className="flex items-end gap-1 sm:gap-1.5"
                role="img"
                aria-label={`التوكنز اليومية على ${arNum(daily.length)} أيام`}
              >
                {daily.map((d) => {
                  const total = (d.input_tokens ?? 0) + (d.output_tokens ?? 0);
                  const inH = Math.round(((d.input_tokens ?? 0) / maxDayTokens) * 100);
                  const outH = Math.round(((d.output_tokens ?? 0) / maxDayTokens) * 100);
                  return (
                    <div
                      key={d.day}
                      className="group relative flex min-w-0 flex-1 flex-col justify-end"
                      title={`${dateAr(d.day)} · دخل ${arCompact(d.input_tokens ?? 0)} · خرج ${arCompact(d.output_tokens ?? 0)}`}
                    >
                      <div className="flex h-28 w-full flex-col justify-end" aria-hidden="true">
                        <div className="w-full rounded-t bg-violet-400/70" style={{ height: `${Math.max(outH, total > 0 ? 2 : 0)}%` }} />
                        <div className="w-full bg-emerald-400/70" style={{ height: `${Math.max(inH, (d.input_tokens ?? 0) > 0 ? 2 : 0)}%` }} />
                      </div>
                      <span className="mt-1 truncate text-center text-[9px] text-sl-dim">{weekdayAr(d.day) || dateAr(d.day)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>

          {/* جدول الأيام — قابل للترتيب (نفس أعمدة هيرمس) */}
          <SectionCard title="التوزيع اليومي" desc="اضغط على أي عمود للترتيب">
            {daily.length === 0 ? (
              <EmptyState text="مفيش صفوف يومية." icon="📅" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-sl-line">
                      <SortHeader label="اليوم" col="day" sortKey={dailySort.sortKey} sortDir={dailySort.sortDir} toggle={dailySort.toggle} align="start" />
                      <SortHeader label="الجلسات" col="sessions" sortKey={dailySort.sortKey} sortDir={dailySort.sortDir} toggle={dailySort.toggle} />
                      <SortHeader label="الدخل" col="input_tokens" sortKey={dailySort.sortKey} sortDir={dailySort.sortDir} toggle={dailySort.toggle} />
                      <SortHeader label="الخرج" col="output_tokens" sortKey={dailySort.sortKey} sortDir={dailySort.sortDir} toggle={dailySort.toggle} />
                    </tr>
                  </thead>
                  <tbody>
                    {dailySort.sorted.map((d) => (
                      <tr key={d.day} className="border-b border-sl-line/50 transition-colors hover:bg-white/5">
                        <td className="whitespace-nowrap px-3 py-2 text-start font-semibold text-sl-ink">{dateAr(d.day)}</td>
                        <td className="px-3 py-2 text-end text-sl-dim tabular-nums">{d.sessions != null ? arNum(d.sessions) : "—"}</td>
                        <td className="px-3 py-2 text-end text-emerald-300 tabular-nums">{d.input_tokens != null ? arNum(d.input_tokens) : "—"}</td>
                        <td className="px-3 py-2 text-end text-violet-300 tabular-nums">{d.output_tokens != null ? arNum(d.output_tokens) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          {/* جدول الموديلات — قابل للترتيب (نفس أعمدة هيرمس) */}
          <SectionCard
            title="التوزيع حسب الموديل"
            desc="أكثر الموديلات استخدامًا — التوكنز معروضة دخل/خرج"
            actions={<Cpu className="h-4 w-4 text-sl-dim" aria-hidden="true" />}
          >
            {byModel.length === 0 ? (
              <EmptyState text="مفيش بيانات موديلات في الفترة." icon="🧩" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-sl-line">
                      <SortHeader label="الموديل" col="model" sortKey={modelSort.sortKey} sortDir={modelSort.sortDir} toggle={modelSort.toggle} align="start" />
                      <SortHeader label="الجلسات" col="sessions" sortKey={modelSort.sortKey} sortDir={modelSort.sortDir} toggle={modelSort.toggle} />
                      <SortHeader label="التوكنز (دخل/خرج)" col="input_tokens" sortKey={modelSort.sortKey} sortDir={modelSort.sortDir} toggle={modelSort.toggle} />
                    </tr>
                  </thead>
                  <tbody>
                    {modelSort.sorted.map((m) => (
                      <tr key={m.model} className="border-b border-sl-line/50 transition-colors hover:bg-white/5">
                        <td dir="ltr" className="max-w-[240px] truncate px-3 py-2 text-start font-mono text-xs text-sl-ink">{m.model}</td>
                        <td className="px-3 py-2 text-end text-sl-dim tabular-nums">{m.sessions != null ? arNum(m.sessions) : "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">
                          <span className="text-emerald-300">{m.input_tokens != null ? arCompact(m.input_tokens) : "—"}</span>
                          <span className="text-sl-dim"> / </span>
                          <span className="text-violet-300">{m.output_tokens != null ? arCompact(m.output_tokens) : "—"}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          {/* جدول المهارات — قسم جديد من عقد هيرمس الحقيقي (top_skills) */}
          <SectionCard
            title="أكثر المهارات استخدامًا"
            desc="تحميلات المهارات وتعديلاتها من سجل هيرمس الحقيقي"
            actions={<Brain className="h-4 w-4 text-sl-dim" aria-hidden="true" />}
          >
            {topSkills.length === 0 ? (
              <EmptyState text="مفيش مهارات اتستخدمت في الفترة دي." icon="🎯" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-sl-line">
                      <SortHeader label="المهارة" col="skill" sortKey={skillSort.sortKey} sortDir={skillSort.sortDir} toggle={skillSort.toggle} align="start" />
                      <SortHeader label="تحميلات" col="view_count" sortKey={skillSort.sortKey} sortDir={skillSort.sortDir} toggle={skillSort.toggle} />
                      <SortHeader label="تعديلات" col="manage_count" sortKey={skillSort.sortKey} sortDir={skillSort.sortDir} toggle={skillSort.toggle} />
                      <SortHeader label="الإجمالي" col="total_count" sortKey={skillSort.sortKey} sortDir={skillSort.sortDir} toggle={skillSort.toggle} />
                      <SortHeader label="آخر استخدام" col="last_used_at" sortKey={skillSort.sortKey} sortDir={skillSort.sortDir} toggle={skillSort.toggle} />
                    </tr>
                  </thead>
                  <tbody>
                    {skillSort.sorted.map((s) => (
                      <tr key={s.skill} className="border-b border-sl-line/50 transition-colors hover:bg-white/5">
                        <td dir="ltr" className="max-w-[220px] truncate px-3 py-2 text-start font-mono text-xs text-sl-ink">{skillNameAr(s.skill)}</td>
                        <td className="px-3 py-2 text-end text-sl-dim tabular-nums">{s.view_count != null ? arNum(s.view_count) : "—"}</td>
                        <td className="px-3 py-2 text-end text-sl-dim tabular-nums">{s.manage_count != null ? arNum(s.manage_count) : "—"}</td>
                        <td className="px-3 py-2 text-end font-bold text-sl-ink tabular-nums">{s.total_count != null ? arNum(s.total_count) : "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-end text-[11px] text-sl-dim">{timeAgoAr(s.last_used_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          {/* الأدوات — بيانات حقيقية من tools[] (استخدام فعلي لأدوات الوكيل) */}
          {tools.length > 0 && (
            <SectionCard
              title="أكثر الأدوات استخدامًا"
              desc="استدعاءات أدوات الوكيل الفعلية في الفترة"
              actions={<Wrench className="h-4 w-4 text-sl-dim" aria-hidden="true" />}
            >
              <div className="flex flex-col gap-2.5">
                {tools.slice(0, 10).map((t) => (
                  <div key={t.tool} className="flex flex-col gap-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span dir="ltr" className="min-w-0 truncate text-start font-mono text-xs font-bold text-sl-ink">{t.tool}</span>
                      <span className="shrink-0 text-[11px] text-sl-dim tabular-nums">
                        {t.count != null ? `${arNum(t.count)} استدعاء` : "—"}
                        {t.percentage != null ? ` · ${Number(t.percentage.toFixed(1)).toLocaleString("ar-EG")}٪` : ""}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-white/5" role="progressbar" aria-label={`حصة الأداة ${t.tool}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(t.percentage ?? 0)}>
                      <div className="h-full rounded-full bg-emerald-400/60" style={{ width: `${Math.max(2, Math.round(t.percentage ?? 0))}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </SectionCard>
          )}

          {/* المهام المساعدة — by_task الحقيقي من الرد */}
          {byTask.length > 0 && (
            <SectionCard
              title="المهام المساعدة"
              desc="استهلاك المهام الخلفية (الرؤية/الضغط/العناوين…)"
              actions={<TrendingUp className="h-4 w-4 text-sl-dim" aria-hidden="true" />}
            >
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-sl-line text-[11px] font-bold text-sl-dim">
                      <th scope="col" className="px-3 py-2 text-start">المهمة</th>
                      <th scope="col" className="px-3 py-2 text-end">الطلبات</th>
                      <th scope="col" className="px-3 py-2 text-end">التوكنز</th>
                      <th scope="col" className="px-3 py-2 text-start">الموديلات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byTask.slice(0, 8).map((t) => (
                      <tr key={t.task} className="border-b border-sl-line/50 transition-colors hover:bg-white/5">
                        <td dir="ltr" className="px-3 py-2 text-start font-mono text-xs text-sl-ink">{t.task}</td>
                        <td className="px-3 py-2 text-end text-sl-dim tabular-nums">{t.api_calls != null ? arNum(t.api_calls) : "—"}</td>
                        <td className="px-3 py-2 text-end tabular-nums">
                          {t.input_tokens != null || t.output_tokens != null ? arCompact((t.input_tokens ?? 0) + (t.output_tokens ?? 0)) : "—"}
                        </td>
                        <td dir="ltr" className="max-w-[200px] truncate px-3 py-2 text-start font-mono text-[10px] text-sl-dim">
                          {t.models?.length ? t.models.join(" · ") : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          )}

          <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <BarChart3 className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            البيانات من <span dir="ltr" className="font-mono text-emerald-200">GET /api/analytics/usage?days={days}</span> — نفس
            مصدر صفحة التحليلات في داشبورد هيرمس (تقدير محلي: بيشمل الردود الرئيسية الناجحة وبيستثني بعض النداءات
            المساعدة — فاتورة المزود هي المرجع النهائي للتكلفة).
          </p>
        </>
      )}
    </PageFrame>
  );
}
