// ═══════════════════════════════════════════════════════════════════
// صفحة «اللوجز» للأدمن 📜 — HERMES-FIRST (P0-2):
// كانت بتقرأ /api/system/stats (إحصاءات نظام — مش لوجز!) ودلوقتي
// بتقرأ لوجز هرمس الحقيقية من GET /api/logs مع الفلاتر الفعلية:
//   file (agent|errors|gateway) · level · component · lines
// زي صفحة LogsPage في داشبورد هرمس نفسه — بنفس القيم المقبولة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useMemo, useState } from "react";
import { ScrollText, Play, Pause, Terminal } from "lucide-react";
import { PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote, PageSkeleton, EmptyState, ErrorBanner, usePlatformData } from "./page-kit";
import { cn } from "@/lib/utils";

// ─── فلاتر هرمس الحقيقية (LogsPage.tsx) ────────────────────────────
const FILES = ["agent", "errors", "gateway"] as const;
const LEVELS = ["ALL", "DEBUG", "INFO", "WARNING", "ERROR"] as const;
const COMPONENTS = ["all", "gateway", "agent", "tools", "cli", "cron"] as const;
const LINE_COUNTS = [50, 100, 200, 500] as const;

type LogFile = (typeof FILES)[number];
type LogLevel = (typeof LEVELS)[number];
type LogComponent = (typeof COMPONENTS)[number];

// ─── رد هرمس: { file, lines: string[] } ────────────────────────────
interface LogsPayload {
  file?: string;
  lines?: unknown;
  [k: string]: unknown;
}

interface ParsedLine {
  time: string;
  level: string;
  component: string;
  message: string;
}

/** تحليل سطر لوج هرمس النصي: «2026-09-29T14:02:11 INFO gateway msg…» */
function parseLine(raw: string): ParsedLine {
  const m = raw.match(
    /^(\d{4}-\d{2}-\d{2}[T ][0-9:.]+Z?)\s+(DEBUG|INFO|WARN\w*|ERROR|CRITICAL|TRACE)?\s*([A-Za-z_.\-]+)?\s*(.*)$/,
  );
  if (!m) return { time: "", level: "", component: "", message: raw };
  return {
    time: m[1] ?? "",
    level: (m[2] ?? "").toUpperCase(),
    component: m[3] ?? "",
    message: m[4] ?? raw,
  };
}

function toLines(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return (raw as unknown[]).map((l) => (typeof l === "string" ? l : "")).filter(Boolean);
  }
  return [];
}

/** ألوان المستويات — بدون أزرق/إنديجو */
const LEVEL_CLS: Record<string, string> = {
  INFO: "text-emerald-300 bg-emerald-400/10 border-emerald-400/25",
  WARNING: "text-amber-300 bg-amber-400/10 border-amber-400/25",
  WARN: "text-amber-300 bg-amber-400/10 border-amber-400/25",
  ERROR: "text-red-300 bg-red-400/10 border-red-400/25",
  CRITICAL: "text-red-300 bg-red-400/10 border-red-400/25",
  DEBUG: "text-sl-dim bg-white/5 border-sl-line",
};

const LEVEL_AR: Record<string, string> = {
  INFO: "معلومات",
  WARNING: "تحذيرات",
  WARN: "تحذيرات",
  ERROR: "أخطاء",
  CRITICAL: "أخطاء",
  DEBUG: "تشخيص",
};

const FILE_AR: Record<LogFile, string> = {
  agent: "لوج الوكيل",
  errors: "لوج الأخطاء",
  gateway: "لوج البوابة",
};

const COMPONENT_AR: Record<LogComponent, string> = {
  all: "كل المكوّنات",
  gateway: "البوابة",
  agent: "الوكيل",
  tools: "الأدوات",
  cli: "السطر الأمامي",
  cron: "المجدول",
};

// ─── الصفحة ───────────────────────────────────────────────────────
export default function LogsPage() {
  const [file, setFile] = useState<LogFile>("agent");
  const [level, setLevel] = useState<LogLevel>("ALL");
  const [component, setComponent] = useState<LogComponent>("all");
  const [lineCount, setLineCount] = useState<number>(100);

  const path = useMemo(() => {
    const qs = new URLSearchParams();
    qs.set("file", file);
    if (lineCount) qs.set("lines", String(lineCount));
    if (level !== "ALL") qs.set("level", level);
    if (component !== "all") qs.set("component", component);
    return `/api/logs?${qs.toString()}`;
  }, [file, level, component, lineCount]);

  const { data, loading, error, preview, refresh } = usePlatformData<LogsPayload>("dashboard", path, "GET");

  // التحديث التلقائي كل ٥ ثواني
  const [auto, setAuto] = useState(false);
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => refresh(), 5000);
    return () => clearInterval(id);
  }, [auto, refresh]);

  const rawLines = useMemo(() => toLines(data?.lines), [data]);
  const entries = useMemo(() => rawLines.map(parseLine), [rawLines]);

  const levelCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const e of entries) {
      const k = e.level || "OTHER";
      counts[k] = (counts[k] ?? 0) + 1;
    }
    return counts;
  }, [entries]);

  const errCount = (levelCounts.ERROR ?? 0) + (levelCounts.CRITICAL ?? 0);
  const warnCount = (levelCounts.WARNING ?? 0) + (levelCounts.WARN ?? 0);
  const infoCount = levelCounts.INFO ?? 0;

  const filterBtn = (
    label: string,
    current: string,
    values: readonly string[],
    onPick: (v: never) => void,
    ar: Record<string, string>,
  ) => (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      {values.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={current === v}
          onClick={() => onPick(v as never)}
          className={cn(
            "rounded-full border px-3 py-1.5 text-[11px] font-bold transition-colors",
            current === v
              ? "border-violet-400/50 bg-violet-400/15 text-violet-200"
              : "border-sl-line text-sl-dim hover:bg-white/10 hover:text-sl-ink",
          )}
        >
          {ar[v] ?? v}
        </button>
      ))}
    </div>
  );

  return (
    <PageFrame
      title="اللوجز"
      icon="📜"
      subtitle="لوجز هرمس الحقيقية — فلاتر الملف والمستوى والمكوّن وسطور حية"
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={auto}
            aria-label={auto ? "إيقاف التحديث التلقائي" : "تشغيل التحديث التلقائي"}
            title={auto ? "إيقاف التحديث التلقائي" : "تحديث تلقائي كل ٥ ثواني"}
            onClick={() => setAuto((a) => !a)}
            className={cn(
              "flex h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors",
              auto
                ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300"
                : "border-sl-line text-sl-dim hover:bg-white/10 hover:text-sl-ink",
            )}
          >
            {auto ? (
              <>
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                تلقائي شغّال
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                تحديث تلقائي
              </>
            )}
          </button>
          <RefreshBtn onClick={refresh} loading={loading} />
        </div>
      }
    >
      <PreviewNote show={preview} />
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : (
        <>
          {/* توزيع المستويات من السطور الفعلية */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="السطور المرجعة" value={entries.length} hint={FILE_AR[file] ?? file} />
            <StatCard label={LEVEL_AR.INFO ?? "معلومات"} value={infoCount} tone="good" hint="INFO" />
            <StatCard label={LEVEL_AR.WARNING ?? "تحذيرات"} value={warnCount} tone={warnCount ? "warn" : "default"} hint="WARNING" />
            <StatCard label={LEVEL_AR.ERROR ?? "أخطاء"} value={errCount} tone={errCount ? "bad" : "good"} hint="ERROR" />
          </div>

          {/* الفلاتر الحقيقية */}
          <SectionCard title="الفلاتر" desc="نفس فلاتر صفحة اللوجز في داشبورد هرمس — بتتطبق على الباك-إند مباشرة">
            <div className="flex flex-col gap-3">
              {filterBtn("ملف اللوج", file, FILES, setFile, FILE_AR)}
              {filterBtn("المستوى", level, LEVELS, setLevel, { ALL: "الكل", DEBUG: "تشخيص", INFO: "معلومات", WARNING: "تحذير", ERROR: "خطأ" })}
              {filterBtn("المكوّن", component, COMPONENTS, setComponent, COMPONENT_AR)}
              {filterBtn("عدد السطور", String(lineCount), LINE_COUNTS.map(String), setLineCount as (v: never) => void, {})}
            </div>
          </SectionCard>

          {/* آخر السطور */}
          <SectionCard
            title="آخر سطور اللوج"
            actions={
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
                <ScrollText className="h-3.5 w-3.5" aria-hidden="true" />
                {entries.length} سطر{data?.file ? ` · ${String(data.file)}` : ""}
              </span>
            }
          >
            {entries.length === 0 ? (
              <EmptyState text="مفيش سطور لوج راجعة بالفلاتر دي — جرّب ملف تاني أو خفّف الفلاتر." icon="📜" />
            ) : (
              <div
                dir="ltr"
                role="log"
                aria-label="آخر سطور لوج هرمس"
                aria-live="polite"
                className="slim-scroll max-h-96 overflow-y-auto rounded-xl border border-sl-line bg-black/40 p-3 font-mono text-[11px] leading-6"
              >
                {entries.map((e, i) => {
                  const lvl = e.level || "DEBUG";
                  const cls = LEVEL_CLS[lvl] ?? LEVEL_CLS.DEBUG;
                  return (
                    <div key={i} className="flex items-start gap-2 border-b border-white/5 py-1 last:border-0">
                      {e.time ? <span className="shrink-0 text-sl-dim/70">{e.time.replace(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T/, "")}</span> : null}
                      {lvl ? <span className={cn("shrink-0 rounded border px-1.5 font-bold", cls)}>{lvl}</span> : null}
                      {e.component ? <span className="shrink-0 text-violet-300/80">{e.component}</span> : null}
                      <span className="min-w-0 break-all text-sl-ink/90">{e.message}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>

          <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <Terminal className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            اللوجز بترجع من <span dir="ltr" className="font-mono text-emerald-200">GET /api/logs</span> بتاعة هرمس (نفس مصدر صفحة
            LogsPage في داشبورد هرمس) — الفلاتر بتتطبق على السيرفر مش في الواجهة. فعّل
            <strong className="text-sl-ink"> التحديث التلقائي</strong> لمتابعة السطور الحية كل ٥ ثواني.
          </p>
        </>
      )}
    </PageFrame>
  );
}
