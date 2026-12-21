// ═══════════════════════════════════════════════════════════════════
// صفحة جرد القدرات 📊 (أمر المالك نقطة ٢٣ — FE-V29-AUDIT): كل رقم
// في المنصة بمصدره المكتوب — حي من الـruntime، موثق من جرد الإنتاج
// (V29-CORE — ٢٠٢٦-٠٩-٢٧)، أو «غير متحقق» بأمبر بلا ادعاء.
// الداتا: GET /selena/api/capabilities/audit (أدمن بس — نفس نمط
// مسارات admin). الجدول كروت على الموبايل + جدول منيم على الشاشات
// الكبيرة. ثيم violet/emerald/amber — صفر أزرق/إنديجو.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { PageFrame, SectionCard, PageSkeleton, ErrorBanner, StatCard } from "./page-kit";
import { cn } from "@/lib/utils";

// ─── عقد الـAPI (مرآة مسار /selena/api/capabilities/audit) ────────
interface AuditCell {
  value: number | null; // null = NOT VERIFIED
  source: string;
  sourceShort: string;
  live: boolean;
  verifiedAt: string | null;
  noteAr?: string;
}

interface AuditRow {
  key: string;
  labelAr: string;
  labelEn: string;
  icon: string;
  total: AuditCell;
  enabledExposed: AuditCell;
  callable: AuditCell;
  executed: AuditCell;
  failed: AuditCell;
  blocked: AuditCell;
  notVerified: AuditCell;
  noteAr?: string;
}

interface NumberedItem {
  key: string;
  labelAr: string;
  value: number;
  source: string;
  sourceShort: string;
  live: boolean;
  verifiedAt: string | null;
  noteAr?: string;
}

interface ProdItem {
  key: string;
  labelAr: string;
  value: number;
  source: string;
  sourceShort: string;
}

interface AuditPayload {
  ok?: boolean;
  environment?: "production" | "sandbox";
  generatedAt?: string;
  auditDate?: string;
  counts?: { rows?: number; liveItems?: number; prodItems?: number; notVerifiedCells?: number };
  rows?: AuditRow[];
  rpcChain?: NumberedItem[];
  rpcInventory?: {
    documentedPlatform?: number;
    internalRegistered?: number;
    implementedRealLocal?: number;
    implementedRealProd?: number;
    wrappers?: number;
    uiBacked?: number;
    agentCallable?: number;
    sandboxTested?: number;
  };
  runtimeLive?: NumberedItem[];
  productionAudit?: {
    titleAr?: string;
    verifiedAt?: string;
    live?: boolean;
    noteAr?: string;
    items?: ProdItem[];
  };
}

const fmt = (n: number): string => n.toLocaleString("en-US");

const safeRows = (rows: unknown): AuditRow[] =>
  Array.isArray(rows) ? (rows.filter((r) => r && typeof (r as AuditRow).key === "string") as AuditRow[]) : [];

// ─── شارة المصدر — جوهر الأمر: كل رقم مصدره مكتوب ─────────────────
function SourceBadge({ cell }: { cell: AuditCell }) {
  if (cell.value === null) {
    return (
      <span
        className="mt-1 inline-block max-w-[130px] truncate rounded-full bg-white/5 px-1.5 py-0.5 text-[9px] font-semibold text-sl-dim"
        title={cell.source}
      >
        مفيش مصدر موثق
      </span>
    );
  }
  return (
    <span
      dir="auto"
      title={`${cell.source}${cell.verifiedAt ? ` — تحقق: ${cell.verifiedAt.slice(0, 10)}` : ""}`}
      className={cn(
        "mt-1 inline-flex max-w-[130px] items-center gap-1 truncate rounded-full px-1.5 py-0.5 text-[9px] font-bold",
        cell.live ? "bg-emerald-400/15 text-emerald-300" : "bg-white/10 text-sl-dim"
      )}
    >
      {cell.live ? <span className="h-1 w-1 shrink-0 rounded-full bg-emerald-400" aria-hidden="true" /> : null}
      <span className="truncate">{cell.sourceShort}</span>
    </span>
  );
}

// ─── خلية رقم: الرقم + مصدره (أو NOT VERIFIED بأمبر) ───────────────
type Tone = "default" | "emerald" | "violet" | "amber" | "red";

const TONE_NUM: Record<Tone, string> = {
  default: "text-sl-ink",
  emerald: "text-emerald-300",
  violet: "text-violet-300",
  amber: "text-amber-300",
  red: "text-red-300",
};

function CellView({ cell, tone = "default", compact = false }: { cell: AuditCell; tone?: Tone; compact?: boolean }) {
  if (cell.value === null) {
    return (
      <div className="min-w-[86px]">
        <p
          className={cn("font-extrabold tracking-wide text-amber-300", compact ? "text-xs" : "text-sm")}
          title="مفيش تنفيذ/رقم موثق للبند ده — ظاهر بأمبر عمدًا مش كحالة ناجحة"
        >
          NOT VERIFIED
        </p>
        <SourceBadge cell={cell} />
      </div>
    );
  }
  return (
    <div className="min-w-[86px]">
      <p className={cn("font-extrabold tabular-nums", TONE_NUM[tone], compact ? "text-base" : "text-lg")}>
        {fmt(cell.value)}
      </p>
      <SourceBadge cell={cell} />
      {cell.noteAr ? (
        <p className="mt-0.5 max-w-[150px] text-[9px] leading-4 text-sl-dim" title={cell.noteAr}>
          {cell.noteAr}
        </p>
      ) : null}
    </div>
  );
}

// ─── الجدول الرئيسي (شاشات كبيرة — مع سكرول أفقي عند الضيق) ────────
const COLUMNS: { key: string; ar: string; en: string; tone: Tone }[] = [
  { key: "total", ar: "الإجمالي", en: "TOTAL", tone: "default" },
  { key: "enabledExposed", ar: "مفعّل / مكشوف", en: "ENABLED/EXPOSED", tone: "emerald" },
  { key: "callable", ar: "قابل للاستدعاء", en: "CALLABLE", tone: "violet" },
  { key: "executed", ar: "منفَّذ", en: "EXECUTED", tone: "emerald" },
  { key: "failed", ar: "فاشل", en: "FAILED", tone: "red" },
  { key: "blocked", ar: "محجوب", en: "BLOCKED", tone: "amber" },
  { key: "notVerified", ar: "غير متحقق", en: "NOT VERIFIED", tone: "amber" },
];

function cellOf(row: AuditRow, key: string): AuditCell {
  return (row as unknown as Record<string, AuditCell>)[key] ?? { value: null, source: "—", sourceShort: "—", live: false, verifiedAt: null };
}

function AuditTable({ rows }: { rows: AuditRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[900px] text-sm">
        <thead>
          <tr className="border-b border-sl-line text-[10px] text-sl-dim">
            <th scope="col" className="py-2 pe-2 text-start font-bold">
              البند · CATEGORY
            </th>
            {COLUMNS.map((c) => (
              <th key={c.key} scope="col" className="py-2 text-end font-bold">
                <span className="block">{c.ar}</span>
                <span className="block text-[9px] font-semibold opacity-70">{c.en}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-sl-line/60 last:border-0">
              <th scope="row" className="py-3 pe-2 text-start align-top">
                <div className="flex items-center gap-2">
                  <span aria-hidden="true" className="text-lg leading-none">{r.icon}</span>
                  <div>
                    <p className="text-sm font-extrabold text-sl-ink">{r.labelAr}</p>
                    <p className="text-[9px] font-semibold text-sl-dim">{r.labelEn}</p>
                  </div>
                </div>
                {r.noteAr ? (
                  <p className="mt-1 max-w-[170px] text-[9px] leading-4 text-sl-dim" title={r.noteAr}>
                    {r.noteAr}
                  </p>
                ) : null}
              </th>
              {COLUMNS.map((c) => (
                <td key={c.key} className="py-3 align-top text-end">
                  <CellView cell={cellOf(r, c.key)} tone={c.tone} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── نفس الجدول ككروت على الموبايل (390px) ─────────────────────────
function AuditCards({ rows }: { rows: AuditRow[] }) {
  return (
    <div className="flex flex-col gap-3">
      {rows.map((r) => (
        <div key={r.key} className="rounded-2xl border border-sl-line bg-sl-surface2 p-3">
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="text-lg leading-none">{r.icon}</span>
            <p className="text-sm font-extrabold text-sl-ink">{r.labelAr}</p>
            <span className="ms-auto rounded-full bg-white/5 px-2 py-0.5 text-[9px] font-bold text-sl-dim">{r.labelEn}</span>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {COLUMNS.map((c) => (
              <div key={c.key} className="rounded-xl bg-black/20 p-2">
                <p className="text-[10px] font-bold text-sl-dim">{c.ar}</p>
                <CellView cell={cellOf(r, c.key)} tone={c.tone} compact />
              </div>
            ))}
          </div>
          {r.noteAr ? (
            <p className="mt-2 text-[10px] leading-5 text-sl-dim">{r.noteAr}</p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

// ─── سلسلة الـRPC: هيرمس ← allowlist ← أغلفة ← واجهة ← وكيل ← سندبوكس ──
function ChainSection({ chain }: { chain: NumberedItem[] }) {
  if (!Array.isArray(chain) || chain.length === 0) return null;
  return (
    <SectionCard
      title="سلسلة الـRPC — من عقود هيرمس لحد التنفيذ المتحقق"
      desc="كل حلقة في السلسلة برقمها ومصدرها: الحية خضرا والموثقة من جرد الإنتاج بادّة رمادية"
    >
      <div className="flex flex-wrap items-center gap-2">
        {chain.flatMap((step, i) => {
          const chip = (
            <div
              key={step.key}
              className={cn(
                "min-w-[118px] max-w-[170px] flex-1 rounded-xl border p-2.5",
                step.live ? "border-emerald-400/30 bg-emerald-400/5" : "border-sl-line bg-white/[0.03]"
              )}
            >
              <p className={cn("text-xl font-extrabold tabular-nums", step.live ? "text-emerald-300" : "text-sl-ink")}>
                {fmt(step.value)}
              </p>
              <p className="mt-0.5 text-[11px] font-bold leading-4 text-sl-ink">{step.labelAr}</p>
              <p dir="auto" title={step.source} className="mt-1 truncate text-[9px] font-semibold text-sl-dim">
                {step.live ? "● " : ""}{step.sourceShort}
              </p>
            </div>
          );
          if (i === 0) return [chip];
          return [
            <ArrowLeft key={`arrow-${step.key}`} className="h-4 w-4 shrink-0 self-center text-sl-dim" aria-hidden="true" />,
            chip,
          ];
        })}
      </div>
    </SectionCard>
  );
}

// ─── أرقام الـmanifest الحية في البيئة الحالية ──────────────────────
function LiveItemChip({ item }: { item: NumberedItem }) {
  return (
    <div
      className={cn(
        "rounded-xl border p-3",
        item.live ? "border-emerald-400/25 bg-emerald-400/5" : "border-sl-line bg-white/[0.03]"
      )}
    >
      <p className={cn("text-2xl font-extrabold tabular-nums", item.live ? "text-emerald-300" : "text-sl-ink")}>
        {fmt(item.value)}
      </p>
      <p className="mt-0.5 text-[11px] font-bold leading-4 text-sl-ink">{item.labelAr}</p>
      <p dir="auto" title={item.source} className="mt-1 truncate text-[9px] font-semibold text-sl-dim">
        {item.live ? "● " : ""}{item.sourceShort}
      </p>
      {item.noteAr ? <p className="mt-0.5 text-[9px] text-sl-dim">{item.noteAr}</p> : null}
    </div>
  );
}

// ─── المصطلحات — الفرق بين حالات الجرد ─────────────────────────────
const GLOSSARY: { en: string; ar: string; desc: string; dot: string }[] = [
  {
    en: "INSTALLED",
    ar: "مثبّت",
    desc: "موجود على القرص أو السيرفر — مش بالضروري شغّال. مثال: 8,556 SKILL.md على قرص هرمس.",
    dot: "bg-sl-dim",
  },
  {
    en: "ENABLED",
    ar: "مفعّل",
    desc: "مفعّل في الإعدادات ومؤهل يشتغل. مثال: 241 سيرفر MCP مفعّلة في config.yaml (و142 معطّلة).",
    dot: "bg-amber-400",
  },
  {
    en: "EXPOSED",
    ar: "مكشوف",
    desc: "سيلينا بتعرضه للمستخدم في كتالوجها/واجهتها («Selena exposed»). مثال: 181 مهارة مفعّلة بالكتالوج.",
    dot: "bg-violet-400",
  },
  {
    en: "CALLABLE",
    ar: "قابل للاستدعاء",
    desc: "ممكن يستدعى فعليًا — من الواجهة أو من أدوات الوكيل. مثال: 38 ميثود RPC الوكيل يقدر يناديها.",
    dot: "bg-violet-400",
  },
  {
    en: "EXECUTED",
    ar: "منفَّذ",
    desc: "اشتغل فعلًا بتنفيذ موثق. مثال: 39 ميثود متحققة في السندبوكس (V27/V28). اللي مفيش له توثيق يظهر NOT VERIFIED بأمبر.",
    dot: "bg-emerald-400",
  },
];

// ─── الصفحة ───────────────────────────────────────────────────────
export default function CapabilityAuditPage() {
  const [payload, setPayload] = useState<AuditPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setForbidden(false);
    try {
      const res = await fetch("/selena/api/capabilities/audit", { cache: "no-store" });
      if (res.status === 403) {
        setForbidden(true);
        setPayload(null);
        setError(null);
        return;
      }
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(d.error?.message ?? `النداء رجع ${res.status}`);
      }
      setPayload((await res.json()) as AuditPayload);
      setError(null);
    } catch (err) {
      setError((err as Error).message ?? "فشل النداء");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = safeRows(payload?.rows);
  const chainRaw = payload?.rpcChain;
  const chain: NumberedItem[] = Array.isArray(chainRaw) ? chainRaw : [];
  const liveRaw = payload?.runtimeLive;
  const liveItems: NumberedItem[] = Array.isArray(liveRaw) ? liveRaw : [];
  const prodRaw = payload?.productionAudit?.items;
  const prodItems: ProdItem[] = Array.isArray(prodRaw) ? prodRaw : [];
  const isSandbox = payload?.environment !== "production";
  const counts = payload?.counts ?? {};

  const refreshBtn = (
    <button
      type="button"
      onClick={load}
      disabled={loading}
      aria-label="تحديث جرد القدرات"
      title="تحديث"
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400 disabled:opacity-50"
    >
      <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} aria-hidden="true" />
    </button>
  );

  const content: ReactNode = (
    <>
      {/* شارات البيئة + تاريخ الجرد */}
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold",
            isSandbox ? "bg-amber-400/15 text-amber-300" : "bg-emerald-400/15 text-emerald-300"
          )}
        >
          <span className={cn("h-1.5 w-1.5 rounded-full", isSandbox ? "bg-amber-400" : "bg-emerald-400")} aria-hidden="true" />
          {isSandbox ? "بيئة المعاينة (sandbox)" : "الإنتاج"}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/5 px-3 py-1 text-[11px] font-bold text-sl-dim">
          📅 جرد الإنتاج الموثق: {payload?.auditDate ?? "2026-09-27"}
        </span>
        {payload?.generatedAt ? (
          <span className="inline-flex items-center rounded-full bg-white/5 px-3 py-1 text-[11px] font-semibold text-sl-dim tabular-nums">
            آخر جلب: {new Date(payload.generatedAt).toLocaleTimeString("ar-EG")}
          </span>
        ) : null}
      </div>

      {/* ملخص سريع */}
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatCard label="صفوف الجرد" value={fmt(counts.rows ?? rows.length)} hint="12 تصنيف قدرة" />
        <StatCard label="أرقام حية الآن" value={fmt(counts.liveItems ?? liveItems.length)} tone="good" hint="محسوبة من الـruntime وقت الجلب" />
        <StatCard label="أرقام جرد الإنتاج" value={fmt(counts.prodItems ?? prodItems.length)} hint="موثقة من V29-CORE — مش حية" />
        <StatCard label="خلايا غير متحققة" value={fmt(counts.notVerifiedCells ?? 0)} tone="warn" hint="NOT VERIFIED — بلا مصدر موثق" />
      </div>

      {/* الجدول الرئيسي */}
      <SectionCard
        title="الجدول الرئيسي — كل رقم بمصدره"
        desc="تحت كل رقم شارة مصدره: النقطة الخضرا = حي من الـruntime · الرمادي = موثق (جرد الإنتاج ٢٠٢٦-٠٩-٢٧ أو كود) · الأمبر = غير متحقق"
      >
        <div className="md:hidden">
          <AuditCards rows={rows} />
        </div>
        <div className="hidden md:block">
          <AuditTable rows={rows} />
        </div>
      </SectionCard>

      {/* سلسلة الـRPC */}
      <ChainSection chain={chain} />

      {/* أرقام الـmanifest الحية */}
      <SectionCard
        title="أرقام الـmanifest في البيئة دي"
        desc="المحسوبة دلوقتي من سجلات سيلينا الحية خضرا — وثوابت كتالوج سيلينا الموثقة رمادي («Selena exposed»)"
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {liveItems.map((it) => (
            <LiveItemChip key={it.key} item={it} />
          ))}
        </div>
      </SectionCard>

      {/* مصدر الحقيقة على الإنتاج */}
      <SectionCard
        title={payload?.productionAudit?.titleAr ?? "مصدر الحقيقة على الإنتاج (جرد 2026-09-27)"}
        desc={payload?.productionAudit?.noteAr ?? "أرقام موثقة من قراءة مباشرة لملفات هرمس على الإنتاج (V29-CORE) — live: false"}
        actions={
          <span className="shrink-0 rounded-full bg-amber-400/15 px-2.5 py-1 text-[10px] font-bold text-amber-300">
            live: false · موثق {payload?.productionAudit?.verifiedAt ?? "2026-09-27"}
          </span>
        }
      >
        <div className="divide-y divide-sl-line/60">
          {prodItems.map((it) => (
            <div key={it.key} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2.5">
              <div className="min-w-[150px] flex-1">
                <p className="text-sm font-bold text-sl-ink">{it.labelAr}</p>
                <p dir="auto" className="mt-0.5 break-words font-mono text-[10px] leading-4 text-sl-dim">
                  {it.source}
                </p>
              </div>
              <span className="rounded-xl border border-sl-line bg-white/[0.03] px-3 py-1.5 text-lg font-extrabold tabular-nums text-sl-ink">
                {fmt(it.value)}
              </span>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* المصطلحات */}
      <SectionCard
        title="المصطلحات — إيه الفرق بين حالات الجرد؟"
        desc="الفرق بين إن الحاجة تكون مثبتة ومفعّلة ومكشوفة وقابلة للاستدعاء ومنفَّذة"
      >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {GLOSSARY.map((g) => (
            <div key={g.en} className="rounded-xl border border-sl-line bg-white/[0.03] p-3">
              <p className="flex items-center gap-2 text-[10px] font-extrabold tracking-widest text-sl-dim">
                <span className={cn("h-2 w-2 rounded-full", g.dot)} aria-hidden="true" />
                {g.en}
              </p>
              <p className="mt-1 text-sm font-extrabold text-sl-ink">{g.ar}</p>
              <p className="mt-1 text-[11px] leading-5 text-sl-dim">{g.desc}</p>
            </div>
          ))}
        </div>
      </SectionCard>

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">قاعدة الصفحة:</strong> صفر أرقام متظنّنة — كل رقم مصدره مكتوب تحته،
        والأرقام الحية بتتحسب وقت الجلب من سجلات سيلينا، وأرقام الإنتاج موثقة من جرد V29-CORE
        (٢٠٢٦-٠٩-٢٧) ومعلّمة <span className="font-mono">live: false</span> بصدق. والبنود اللي مفيش
        لها تنفيذ موثق ظاهرة <span className="font-bold text-amber-300">NOT VERIFIED</span> بأمبر —
        ومش ملونة كأنها ناجحة.
      </p>
    </>
  );

  return (
    <PageFrame
      title="جرد القدرات — Capability Audit"
      icon="📊"
      subtitle="أرقام runtime حقيقية موثقة المصدر — جرد الإنتاج ٢٠٢٦-٠٩-٢٧ + الحي من البيئة الحالية"
      actions={refreshBtn}
    >
      {forbidden ? (
        <ErrorBanner error="جرد القدرات للإدارة بس — الباب ده محروس ل أدمن/سوبر أدمن." onRetry={load} />
      ) : error ? (
        <ErrorBanner error={`تعذر جلب الجرد: ${error}`} onRetry={load} />
      ) : loading && !payload ? (
        <PageSkeleton rows={8} />
      ) : (
        content
      )}
    </PageFrame>
  );
}
