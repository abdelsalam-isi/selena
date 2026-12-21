// ═══════════════════════════════════════════════════════════════════
// الموديلات «✨» — FULL DEEP PARITY مع صفحة ModelsPage في داشبورد
// هيرمس الحقيقي (PARITY-B3 · الصفحة ٢/٣):
//
// للأدمن (قرار المالك: إدارة الموديلات للمزوّدين = أدمن بس):
//   • إحصائيات الاستخدام من GET /api/analytics/models?days=N (نفس
//     نداء هيرمس: موديلات مستخدمة/توكنز/تكلفة تقديرية/جلسات)
//   • لوحة «إعدادات الموديل» (Model Settings): الموديل الرئيسي +
//     المهام المساعدة (١١ مهمة زي هيرمس بالظبط) + قوالب MoA —
//     التغيير فعل حقيقي عبر POST /api/model/set (بمحادثة تأكيد
//     الموديلات الغالية confirm_expensive_model + تحذير stale_aux)
//     و PUT /api/model/moa — بيُكتب في config.yaml لهرمس فعليًا.
//   • كروت الموديلات المستخدمة (#ترتيب، جلسات، شريط توكنز، تكلفة،
//     شارات قدرات) + قائمة «استخدمه كـ» (رئيسي/مهام مساعدة/كل
//     المهام) بنفس دلالات هيرمس.
//
// لكل المستخدمين: كتالوج التشكيلة (GET /api/model/options — مسموح
// للمستخدم العادي في allowlist) بالتسعير والقدرات — زي ما هو.
//
// العقد (lib/api.ts بتاعة هيرمس): ModelsAnalyticsResponse ·
// AuxiliaryModelsResponse · MoaConfigResponse · ModelAssignmentRequest.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Coins, Cpu, Gauge, Lock, Search, Settings2, Sparkles, Star, Zap, ChevronDown } from "lucide-react";
import { useSelena } from "@/lib/selena/store";
import { MODEL_ROSTER } from "@/lib/selena/models";
import type { RosterModel } from "@/lib/selena/types";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  PreviewNote,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
  usePlatformData,
  usePlatformAction,
} from "./page-kit";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ─── محددات الفترة — نفس PERIODS في هيرمس ─────────────────────────
const PERIODS = [
  { label: "٧ أيام", days: 7 },
  { label: "٣٠ يوم", days: 30 },
  { label: "٩٠ يوم", days: 90 },
] as const;

// ─── المهام المساعدة — نفس AUX_TASKS في ModelsPage.tsx (هيرمس) ────
const AUX_TASKS: readonly { key: string; labelAr: string; hintAr: string }[] = [
  { key: "vision", labelAr: "الرؤية", hintAr: "تحليل الصور" },
  { key: "compression", labelAr: "الضغط", hintAr: "ضغط السياق" },
  { key: "skills_hub", labelAr: "معرض المهارات", hintAr: "بحث المهارات" },
  { key: "approval", labelAr: "الموافقات", hintAr: "الموافقة الذكية" },
  { key: "mcp", labelAr: "MCP", hintAr: "توجيه أدوات MCP" },
  { key: "title_generation", labelAr: "العناوين", hintAr: "عناوين الجلسات" },
  { key: "review", labelAr: "المراجعة", hintAr: "وكيل /review" },
  { key: "triage_specifier", labelAr: "فرز المهام", hintAr: "تفصيل مواصفات الكانبان" },
  { key: "kanban_decomposer", labelAr: "تفكيك الكانبان", hintAr: "تفكيك المهام" },
  { key: "profile_describer", labelAr: "وصّاف البروفايلات", hintAr: "أوصاف تلقائية للبروفايلات" },
  { key: "curator", labelAr: "المنسّق", hintAr: "مراجعة استخدام المهارات" },
  // (IMPL-20261017) voice_chat — فتحة موديل جديدة جابها تحديث هيرمس Oct-15
  // (agent/voice_turn_route.py: دورات المحادثة الصوتية + ملاحظات الصوت في القنوات
  // تشتغل على auxiliary.voice_chat). كانت بتظهر بدون تسمية عربية.
  { key: "voice_chat", labelAr: "المحادثة الصوتية", hintAr: "موديل الدورات الصوتية والملاحظات الصوتية" },
] as const;

// ─── عقد الردود (lib/api.ts هيرمس) ────────────────────────────────
interface ModelsAnalyticsEntry {
  model: string;
  provider: string;
  input_tokens: number | null;
  output_tokens: number | null;
  estimated_cost: number | null;
  sessions: number | null;
  api_calls?: number | null;
  tool_calls?: number | null;
  last_used_at?: number | null;
  capabilities?: {
    supports_tools?: boolean;
    supports_vision?: boolean;
    supports_reasoning?: boolean;
    context_window?: number | null;
    max_output_tokens?: number | null;
  };
}
interface ModelsAnalyticsResponse {
  models?: ModelsAnalyticsEntry[];
  totals?: {
    distinct_models?: number | null;
    total_input?: number | null;
    total_output?: number | null;
    total_estimated_cost?: number | null;
    total_sessions?: number | null;
  };
  period_days?: number | null;
}
interface AuxTaskAssignment {
  task: string;
  provider: string;
  model: string;
}
interface AuxiliaryModelsResponse {
  tasks?: AuxTaskAssignment[];
  main?: { provider: string; model: string };
}
interface MoaSlot {
  provider?: string;
  model?: string;
  enabled?: boolean;
}
interface MoaConfigResponse {
  default_preset?: string;
  active_preset?: string;
  presets?: Record<string, {
    reference_models?: MoaSlot[];
    aggregator?: MoaSlot;
    enabled?: boolean;
  }>;
  enabled?: boolean;
}
interface ModelAssignmentResult {
  ok?: boolean;
  confirm_required?: boolean;
  confirm_message?: string;
  stale_aux?: { task: string; provider: string; model: string }[];
  tasks?: string[];
  reset?: boolean;
}
interface ProviderRow {
  slug: string;
  name: string;
  is_current?: boolean;
  models: string[];
  total_models?: number;
  authenticated?: boolean;
}

// ─── تنسيقات ──────────────────────────────────────────────────────
const arNum = (n: number): string => Math.round(n).toLocaleString("ar-EG");
function arCompact(n: number): string {
  if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1)).toLocaleString("ar-EG")} مليون`;
  if (n >= 1_000) {
    const k = n / 1_000;
    return `${Number(k.toFixed(k >= 10 ? 0 : 1)).toLocaleString("ar-EG")} ألف`;
  }
  return Math.round(n).toLocaleString("ar-EG");
}
const arCost = (n: number | null): string =>
  n == null ? "غير متاح" : n >= 1 ? `${n.toFixed(2)}$` : n > 0 ? `${n.toFixed(4)}$` : "٠$";
const compactCtx = (n: number | null): string =>
  n == null || n <= 0 ? "" : n >= 1_000_000 ? `${Number((n / 1_000_000).toFixed(1))}M` : `${Math.round(n / 1000)}K`;
const shortModelName = (id: string): string => id.split("/").pop() || id;
function timeAgoAr(ts: number | null): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return "—";
  const diffS = Math.max(0, Date.now() / 1000 - ts);
  if (diffS < 3600) return `منذ ${arNum(Math.max(1, Math.floor(diffS / 60)))} دقيقة`;
  if (diffS < 86400) return `منذ ${arNum(Math.floor(diffS / 3600))} ساعة`;
  return `منذ ${arNum(Math.floor(diffS / 86400))} يوم`;
}

// ─── تطبيع دفاعي ──────────────────────────────────────────────────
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

// ═══════════════════ الأقسام الإدارية (هيرمس-باريتي) ═══════════════

/** نداء تعيين الموديل — POST /api/model/set مع تأكيد الغالي عند اللزوم */
function useModelAssignment() {
  const { run } = usePlatformAction();
  const assign = useCallback(
    async (args: {
      scope: "main" | "auxiliary";
      provider: string;
      model: string;
      task?: string;
      confirmExpensive?: boolean;
    }): Promise<{ result: ModelAssignmentResult | null; ok: boolean; messageAr?: string }> => {
      const res = await run({
        id: `set-${args.scope}-${args.task ?? "all"}-${Date.now()}`,
        path: "/api/model/set",
        method: "POST",
        body: {
          scope: args.scope,
          provider: args.provider,
          model: args.model,
          ...(args.task != null ? { task: args.task } : {}),
          ...(args.confirmExpensive ? { confirm_expensive_model: true } : {}),
        },
      });
      const result = asObj(res.data) as ModelAssignmentResult | null;
      if (res.ok && result?.confirm_required) {
        return { result, ok: false, messageAr: result.confirm_message };
      }
      return { result, ok: res.ok, messageAr: res.messageAr };
    },
    [run],
  );
  return { assign };
}

/** منتقي الموديل — كل مزودي هيرمس وموديلاته (include_unconfigured=1 زي هيرمس) */
function ModelPickerModal({
  open,
  onOpenChange,
  onPick,
  titleAr,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onPick: (provider: string, model: string) => void;
  titleAr: string;
}) {
  const [q, setQ] = useState("");
  const { data, loading, error } = usePlatformData<{ providers?: unknown }>(
    "dashboard",
    // PARITY-B4-FIX (20261002): full_catalog=1 — صفّا openrouter/nvidia
    // بيتدمج فيهم الكتالوجات الكاملة (شكوى المالك: 33 بس غير منطقي).
    "/api/model/options?include_unconfigured=1&full_catalog=1",
    "GET",
    undefined,
    open,
  );
  const providers = useMemo(() => {
    return arrOf((data as Obj | undefined)?.providers)
      .map((p) => ({
        slug: String(p.slug ?? ""),
        name: String(p.name ?? p.slug ?? "مزود"),
        isCurrent: Boolean(p.is_current),
        authenticated: p.authenticated === true,
        models: Array.isArray(p.models) ? (p.models as unknown[]).map(String).filter(Boolean) : [],
      }))
      .filter((p) => p.models.length > 0);
  }, [data]);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return providers.slice(0, 12);
    return providers
      .map((p) => ({
        ...p,
        models: p.models.filter((m) => m.toLowerCase().includes(query) || p.name.toLowerCase().includes(query) || p.slug.toLowerCase().includes(query)),
      }))
      .filter((p) => p.models.length > 0)
      .slice(0, 12);
  }, [providers, q]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-y-auto rounded-2xl border-sl-line bg-sl-bg sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sl-ink">{titleAr}</DialogTitle>
          <DialogDescription className="text-sl-dim">
            كل مزودي هيرمس ({arNum(providers.length)} مزود) — اختار موديل
          </DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="ابحث في كل الموديلات…"
            aria-label="بحث في الموديلات"
            className="h-10 rounded-xl border-sl-line bg-sl-surface ps-9 text-sm text-sl-ink"
          />
        </div>
        {loading ? (
          <PageSkeleton rows={4} />
        ) : error ? (
          <ErrorBanner error={error} />
        ) : filtered.length === 0 ? (
          <EmptyState text="مفيش موديل مطابق." icon="🔍" />
        ) : (
          <div className="flex flex-col gap-3">
            {filtered.map((p) => (
              <div key={p.slug} className="rounded-xl border border-sl-line bg-sl-surface p-2.5">
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-xs font-extrabold text-sl-ink">{p.name}</span>
                  {p.isCurrent ? (
                    <span className="rounded-full bg-violet-400/15 px-2 py-0.5 text-[10px] font-bold text-violet-300">الحالي</span>
                  ) : null}
                  <span className="text-[10px] text-sl-dim">{arNum(p.models.length)} موديل</span>
                </div>
                <div className="flex max-h-32 flex-col gap-0.5 overflow-y-auto">
                  {p.models.slice(0, 60).map((m) => (
                    <button
                      key={m}
                      type="button"
                      dir="ltr"
                      onClick={() => {
                        onPick(p.slug, m);
                        onOpenChange(false);
                      }}
                      className="truncate rounded-lg px-2 py-1.5 text-start font-mono text-[11px] text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** قائمة «استخدمه كـ» — نفس UseAsMenu في هيرمس (رئيسي/كل المهام/لكل مهمة) */
function UseAsMenu({
  provider,
  model,
  isMain,
  mainAuxTask,
  auxTaskKeys,
  onAssigned,
  onConfirmNeeded,
}: {
  provider: string;
  model: string;
  isMain: boolean;
  mainAuxTask: string | null;
  /** PARITY-B3 (§5 — dynamic registry): مفاتيح المهام من الرد الحي */
  auxTaskKeys: string[];
  onAssigned: () => void;
  onConfirmNeeded: (msg: string, retry: () => void) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { assign } = useModelAssignment();

  const doAssign = async (scope: "main" | "auxiliary", task: string, confirmExpensive = false) => {
    if (!provider || !model) return;
    setBusy(true);
    setError(null);
    try {
      const { result, ok, messageAr } = await assign({ scope, provider, model, task, confirmExpensive });
      if (!ok && result?.confirm_required) {
        onConfirmNeeded(result.confirm_message || "الموديل ده تسعيره معروف إنه مرتفع.", () => void doAssign(scope, task, true));
        setOpen(false);
        return;
      }
      if (!ok) {
        setError(messageAr ?? "التعيين فشل");
        return;
      }
      onAssigned();
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && !target.closest?.("[data-use-as-menu]")) setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div className={cn("relative", open && "z-20")} data-use-as-menu>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={busy}
        className="flex h-7 items-center gap-1 rounded-full border border-sl-line px-2.5 text-[10px] font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300 disabled:opacity-40"
      >
        {busy ? "…" : "استخدمه كـ"}
        <ChevronDown className="h-3 w-3" aria-hidden="true" />
      </button>
      {open && (
        <div className="absolute end-0 top-full z-50 mt-1 min-w-[220px] rounded-xl border border-sl-line bg-sl-bg p-1 shadow-xl">
          <button
            type="button"
            onClick={() => void doAssign("main", "")}
            disabled={busy}
            className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs text-sl-ink transition-colors hover:bg-white/10 disabled:opacity-40"
          >
            <span className="flex items-center gap-1.5">
              <Star className="h-3 w-3 text-violet-300" aria-hidden="true" />
              الموديل الرئيسي
            </span>
            {isMain ? <span className="text-[10px] font-bold text-violet-300">الحالي</span> : null}
          </button>
          <div className="my-1 border-t border-sl-line/60 px-3 pt-1.5 text-[10px] font-bold text-sl-dim">مهام مساعدة</div>
          <button
            type="button"
            onClick={() => void doAssign("auxiliary", "")}
            disabled={busy}
            className="flex w-full rounded-lg px-3 py-1.5 text-start text-xs text-sl-ink transition-colors hover:bg-white/10 disabled:opacity-40"
          >
            كل المهام المساعدة
          </button>
          {auxTaskKeys.map((taskKey) => {
            const label = AUX_TASKS.find((t) => t.key === taskKey)?.labelAr ?? taskKey;
            return (
              <button
                key={taskKey}
                type="button"
                onClick={() => void doAssign("auxiliary", taskKey)}
                disabled={busy}
                className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-start text-xs text-sl-ink transition-colors hover:bg-white/10 disabled:opacity-40"
              >
                <span>{label}</span>
                {mainAuxTask === taskKey ? <span className="text-[10px] font-bold text-violet-300">الحالي</span> : null}
              </button>
            );
          })}
          {error ? <div className="border-t border-sl-line/60 px-3 py-2 text-[11px] text-red-300">{error}</div> : null}
        </div>
      )}
    </div>
  );
}

/** بطاقة موديل مستخدَم — نفس ModelCard في هيرمس (ترتيب/جلسات/توكنز/تكلفة/قدرات) */
function UsageModelCard({
  entry,
  rank,
  main,
  aux,
  auxTaskKeys,
  onAssigned,
  onConfirmNeeded,
}: {
  entry: ModelsAnalyticsEntry;
  rank: number;
  main: { provider: string; model: string } | null;
  aux: AuxTaskAssignment[];
  /** مفاتيح المهام المساعدة من الرد الحي (registry ديناميكي) */
  auxTaskKeys: string[];
  onAssigned: () => void;
  onConfirmNeeded: (msg: string, retry: () => void) => void;
}) {
  const provider = entry.provider || "—";
  const totalTokens = (entry.input_tokens ?? 0) + (entry.output_tokens ?? 0);
  const caps = entry.capabilities ?? {};
  const isMain = !!main && main.provider === provider && main.model === entry.model;
  const mainAuxTask = aux.find((a) => a.provider === provider && a.model === entry.model)?.task ?? null;
  const maxOut = Math.max(1, ...[(entry.output_tokens ?? 0)]);
  return (
    <div
      className={cn(
        "flex flex-col gap-2.5 rounded-2xl border p-4",
        isMain ? "border-violet-400/50 bg-violet-400/5" : "border-sl-line bg-sl-surface",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10px] text-sl-dim">#{arNum(rank)}</span>
            <h3 dir="ltr" className="truncate font-mono text-sm font-bold text-sl-ink" title={entry.model}>
              {shortModelName(entry.model)}
            </h3>
            {isMain ? (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-violet-400/15 px-1.5 py-0.5 text-[9px] font-bold text-violet-300">
                <Star className="h-2.5 w-2.5" aria-hidden="true" /> رئيسي
              </span>
            ) : null}
            {mainAuxTask ? (
              <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] font-bold text-sl-dim">
                مساعد · {AUX_TASKS.find((t) => t.key === mainAuxTask)?.labelAr ?? mainAuxTask}
              </span>
            ) : null}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-sl-dim">
            <span dir="ltr" className="rounded-full bg-white/5 px-1.5 py-0.5 font-mono">{provider}</span>
            {compactCtx(caps.context_window ?? null) ? <span>{compactCtx(caps.context_window ?? null)} سياق</span> : null}
            {caps.supports_tools ? <span className="text-emerald-300/70">أدوات</span> : null}
            {caps.supports_vision ? <span className="text-emerald-300/70">رؤية</span> : null}
            {caps.supports_reasoning ? <span className="text-emerald-300/70">تفكير</span> : null}
            {entry.tool_calls ? <span>{arNum(entry.tool_calls)} استدعاء أداة</span> : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <div className="text-end">
            <div className="font-mono text-xs font-bold text-sl-ink tabular-nums">{arCompact(totalTokens)}</div>
            <div className="text-[9px] text-sl-dim">توكن</div>
          </div>
          <UseAsMenu
            provider={provider}
            model={entry.model}
            isMain={isMain}
            mainAuxTask={mainAuxTask}
            auxTaskKeys={auxTaskKeys}
            onAssigned={onAssigned}
            onConfirmNeeded={onConfirmNeeded}
          />
        </div>
      </div>

      <div className="flex items-center gap-2 text-[10px] text-sl-dim">
        <span className="tabular-nums">{entry.sessions != null ? `${arNum(entry.sessions)} جلسة` : "—"}</span>
        {entry.api_calls != null ? <span className="tabular-nums">· {arNum(entry.api_calls)} طلب</span> : null}
        {entry.estimated_cost != null ? <span dir="ltr" className="tabular-nums">· {arCost(entry.estimated_cost)}</span> : null}
        {entry.last_used_at ? <span>· {timeAgoAr(entry.last_used_at)}</span> : null}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/5" aria-hidden="true">
        <div className="h-full rounded-full bg-emerald-400/60" style={{ width: `${Math.min(100, Math.max(2, ((entry.output_tokens ?? 0) / maxOut) * 100))}%` }} />
      </div>
    </div>
  );
}

/** لوحة إعدادات الموديل — نفس ModelSettingsPanel في هيرمس */
function ModelSettingsPanel({
  aux,
  moa,
  onAssigned,
  onConfirmNeeded,
  refreshMoa,
}: {
  aux: AuxiliaryModelsResponse | null;
  moa: MoaConfigResponse | null;
  onAssigned: () => void;
  onConfirmNeeded: (msg: string, retry: () => void) => void;
  refreshMoa: () => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [auxOpen, setAuxOpen] = useState(false);
  const [moaOpen, setMoaOpen] = useState(false);
  // المهمة المساعدة المستهدفة بالمنتقي (null = منتقي الموديل الرئيسي)
  const [auxPickerTask, setAuxPickerTask] = useState<string | null>(null);
  const { assign } = useModelAssignment();
  const { run } = usePlatformAction();
  const [busy, setBusy] = useState<string | null>(null);

  const main = aux?.main ?? null;
  const tasks = aux?.tasks ?? [];
  const auxOverrideCount = tasks.filter((a) => a.provider && a.provider !== "auto").length;
  const moaPresets = Object.entries(moa?.presets ?? {});
  const moaEnabled = moa?.enabled ?? false;
  // PARITY-B3 (§5/§37 — dynamic registry): قايمة المهام المساعدة من
  // الرد الحي (/api/model/auxiliary) — هرمس ممكن يضيف مهمة جديدة فتظهر
  // فورًا هنا. AUX_TASKS الثابتة بتاعة التسميات العربية بقت fallback
  // للمعروض بس، مش مصدر الحقيقة.
  const auxTasksRuntime: { key: string; labelAr: string; hintAr: string }[] = tasks.map((t) => {
    const known = AUX_TASKS.find((k) => k.key === t.task);
    return { key: t.task, labelAr: known?.labelAr ?? t.task, hintAr: known?.hintAr ?? "مهمة مساعدة" };
  });
  const auxTasksAll = auxTasksRuntime.length ? auxTasksRuntime : AUX_TASKS.map((k) => ({ ...k }));

  const pickMain = async (provider: string, model: string) => {
    setBusy("main");
    try {
      const { result, ok, messageAr } = await assign({ scope: "main", provider, model, task: "" });
      if (!ok && result?.confirm_required) {
        onConfirmNeeded(result.confirm_message || "الموديل ده تسعيره مرتفع.", () => void pickMain(provider, model));
        return;
      }
      if (!ok) {
        onConfirmNeeded(messageAr ?? "تغيير الموديل الرئيسي فشل", () => undefined);
        return;
      }
      // تحذير المهام المساعدة الثابتة على مزود مختلف (stale_aux)
      const stale = result?.stale_aux ?? [];
      if (stale.length > 0) {
        onConfirmNeeded(
          `اتغيّر الموديل الرئيسي. تنبيه: ${arNum(stale.length)} مهمة مساعدة لسه مثبتة على مزود مختلف (${stale
            .slice(0, 3)
            .map((s) => AUX_TASKS.find((t) => t.key === s.task)?.labelAr ?? s.task)
            .join(" · ")}).`,
          () => undefined,
        );
      }
      onAssigned();
    } finally {
      setBusy(null);
    }
  };

  /** تعيين موديل لمهمة مساعدة محددة (من منتقي المهمة) */
  const pickAuxTask = async (task: string, provider: string, model: string) => {
    setBusy(task || "aux");
    try {
      const { result, ok, messageAr } = await assign({ scope: "auxiliary", provider, model, task });
      if (!ok && result?.confirm_required) {
        onConfirmNeeded(result.confirm_message || "الموديل ده تسعيره مرتفع.", () => void pickAuxTask(task, provider, model));
        return;
      }
      if (!ok) {
        onConfirmNeeded(messageAr ?? "تعيين المهمة فشل", () => undefined);
        return;
      }
      onAssigned();
    } finally {
      setBusy(null);
    }
  };

  const resetAllAux = async () => {
    setBusy("reset");
    try {
      await run({
        id: `aux-reset-${Date.now()}`,
        path: "/api/model/set",
        method: "POST",
        body: { scope: "auxiliary", provider: "", model: "", task: "__reset__" },
        successAr: "كل المهام المساعدة رجعت للتلقائي",
      });
      onAssigned();
      setAuxOpen(false);
    } finally {
      setBusy(null);
    }
  };

  const setMoaDefault = async (preset: string) => {
    setBusy(`moa-${preset}`);
    try {
      const body = { ...(moa as unknown as Obj), default_preset: preset };
      await run({
        id: `moa-default-${preset}`,
        path: "/api/model/moa",
        method: "PUT",
        body,
        successAr: `قالب MoA الافتراضي بقى ${preset}`,
      });
      refreshMoa();
    } finally {
      setBusy(null);
    }
  };

  const toggleMoaEnabled = async () => {
    setBusy("moa-toggle");
    try {
      const body = { ...(moa as unknown as Obj), enabled: !moaEnabled };
      await run({
        id: `moa-enabled-${Date.now()}`,
        path: "/api/model/moa",
        method: "PUT",
        body,
        successAr: moaEnabled ? "اتقفل MoA" : "اتفتح MoA",
      });
      refreshMoa();
    } finally {
      setBusy(null);
    }
  };

  return (
    <SectionCard
      title="إعدادات الموديل"
      desc="بتتطبق على الجلسات الجديدة — التعيين بيتكتب في إعدادات هيرمس فعليًا"
      actions={<Settings2 className="h-4 w-4 text-sl-dim" aria-hidden="true" />}
    >
      <div className="flex flex-col gap-2.5">
        {/* الموديل الرئيسي */}
        <div className="flex flex-col gap-2 rounded-xl border border-sl-line bg-white/5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="mb-0.5 flex items-center gap-1.5">
              <Star className="h-3 w-3 text-violet-300" aria-hidden="true" />
              <span className="text-[11px] font-extrabold text-sl-ink">الموديل الرئيسي</span>
            </div>
            <div dir="ltr" className="truncate text-start font-mono text-[11px] text-sl-dim">
              {main?.provider || "(غير مثبت)"}
              {main?.provider && main?.model ? " · " : ""}
              {main?.model || ""}
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy === "main"}
            onClick={() => setPickerOpen(true)}
            className="h-8 shrink-0 rounded-full border-sl-line text-xs text-sl-ink"
          >
            {busy === "main" ? "…" : "تغيير"}
          </Button>
        </div>

        {/* المهام المساعدة */}
        <div className="flex flex-col gap-2 rounded-xl border border-sl-line bg-white/5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="mb-0.5 flex items-center gap-1.5">
              <Cpu className="h-3 w-3 text-sl-dim" aria-hidden="true" />
              <span className="text-[11px] font-extrabold text-sl-ink">المهام المساعدة</span>
            </div>
            <div className="truncate text-[11px] text-sl-dim">
              {arNum(auxOverrideCount)} تعيين صريح من {arNum(AUX_TASKS.length)} مهمة — الباقي تلقائي
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy === "reset"}
            onClick={() => setAuxOpen(true)}
            className="h-8 shrink-0 rounded-full border-sl-line text-xs text-sl-ink"
          >
            إدارة
          </Button>
        </div>

        {/* قوالب MoA */}
        <div className="flex flex-col gap-2 rounded-xl border border-sl-line bg-white/5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="mb-0.5 flex items-center gap-1.5">
              <Sparkles className="h-3 w-3 text-amber-300" aria-hidden="true" />
              <span className="text-[11px] font-extrabold text-sl-ink">قوالب MoA (تجميع الموديلات)</span>
            </div>
            <div className="truncate text-[11px] text-sl-dim">
              {moaPresets.length > 0
                ? `${arNum(moaPresets.length)} قالب · الافتراضي: ${moa?.default_preset ?? "—"} · ${moaEnabled ? "شغّال" : "مقفول"}`
                : "غير متاح"}
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={moaPresets.length === 0}
            onClick={() => setMoaOpen(true)}
            className="h-8 shrink-0 rounded-full border-sl-line text-xs text-sl-ink"
          >
            عرض
          </Button>
        </div>
      </div>

      {/* منتقي الموديل الرئيسي */}
      <ModelPickerModal open={pickerOpen} onOpenChange={setPickerOpen} onPick={pickMain} titleAr="اختر الموديل الرئيسي" />

      {/* منتقي مهمة مساعدة محددة */}
      <ModelPickerModal
        open={auxPickerTask != null}
        onOpenChange={(v) => !v && setAuxPickerTask(null)}
        onPick={(provider, model) => {
          const task = auxPickerTask;
          setAuxPickerTask(null);
          if (task != null) void pickAuxTask(task, provider, model);
        }}
        titleAr={`اختر موديل مهمة: ${AUX_TASKS.find((t) => t.key === auxPickerTask)?.labelAr ?? auxPickerTask ?? ""}`}
      />

      {/* مودال المهام المساعدة */}
      <Dialog open={auxOpen} onOpenChange={setAuxOpen}>
        <DialogContent className="max-h-[80vh] overflow-y-auto rounded-2xl border-sl-line bg-sl-bg sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sl-ink">المهام المساعدة</DialogTitle>
            <DialogDescription className="text-sl-dim">
              موديل مخصص لكل مهمة خلفية — «تلقائي» يتبع الموديل الرئيسي
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            {auxTasksAll.map((t) => {
              const cur = tasks.find((a) => a.task === t.key);
              const explicit = cur && cur.provider && cur.provider !== "auto";
              return (
                <button
                  key={t.key}
                  type="button"
                  disabled={busy === t.key}
                  onClick={() => setAuxPickerTask(t.key)}
                  className="flex items-center justify-between gap-2 rounded-xl border border-sl-line bg-sl-surface px-3 py-2 text-start transition-colors hover:border-violet-400/40 disabled:opacity-50"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-sl-ink">{t.labelAr}</div>
                    <div className="text-[10px] text-sl-dim">{t.hintAr}</div>
                  </div>
                  <div dir="ltr" className="max-w-[45%] truncate text-end font-mono text-[10px] text-sl-dim">
                    {explicit ? `${cur?.provider} · ${cur?.model || "(تلقائي)"}` : "تلقائي"}
                  </div>
                </button>
              );
            })}
          </div>
          <Button
            variant="destructive"
            disabled={busy === "reset"}
            onClick={() => void resetAllAux()}
            className="mt-2 rounded-full text-xs"
          >
            {busy === "reset" ? "…" : "إعادة تعيين كل المهام للتلقائي"}
          </Button>
        </DialogContent>
      </Dialog>

      {/* مودال قوالب MoA */}
      <Dialog open={moaOpen} onOpenChange={setMoaOpen}>
        <DialogContent className="max-h-[80vh] overflow-y-auto rounded-2xl border-sl-line bg-sl-bg sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sl-ink">قوالب MoA</DialogTitle>
            <DialogDescription className="text-sl-dim">
              مجموعة موديلات مرجعية + مجمّع — الافتراضي بيتطبق على الجلسات الجديدة
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between rounded-xl border border-sl-line bg-white/5 px-3 py-2">
            <span className="text-xs font-bold text-sl-ink">تشغيل MoA</span>
            <Button size="sm" variant="outline" disabled={busy === "moa-toggle"} onClick={() => void toggleMoaEnabled()} className="h-8 rounded-full text-xs">
              {moaEnabled ? "إيقاف" : "تشغيل"}
            </Button>
          </div>
          <div className="flex flex-col gap-2">
            {moaPresets.map(([name, preset]) => (
              <div key={name} className="rounded-xl border border-sl-line bg-sl-surface p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span dir="ltr" className="truncate font-mono text-xs font-bold text-sl-ink">{name}</span>
                    {moa?.default_preset === name ? (
                      <span className="ms-2 rounded-full bg-violet-400/15 px-2 py-0.5 text-[9px] font-bold text-violet-300">الافتراضي</span>
                    ) : null}
                    {preset.enabled === false ? <span className="ms-1 text-[10px] text-sl-dim">(مقفول)</span> : null}
                  </div>
                  {moa?.default_preset !== name ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === `moa-${name}`}
                      onClick={() => void setMoaDefault(name)}
                      className="h-7 shrink-0 rounded-full px-2.5 text-[10px] text-sl-ink"
                    >
                      {busy === `moa-${name}` ? "…" : "اجعله افتراضي"}
                    </Button>
                  ) : null}
                </div>
                <div dir="ltr" className="mt-1.5 text-start text-[10px] leading-5 text-sl-dim">
                  <div className="truncate">مرجعية: {(preset.reference_models ?? []).map((s) => s.model).filter(Boolean).join(" · ") || "—"}</div>
                  <div className="truncate">مجمّع: {preset.aggregator?.model ?? "—"}</div>
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </SectionCard>
  );
}

/** بطاقة كتالوج (قسم المستخدمين — زي ما هو من قبل) */
interface CatalogCard {
  key: string;
  name: string;
  provider: string;
  context: string;
  inputCost: string;
  outputCost: string;
  roleAr: string;
  paid: boolean;
  locked: boolean;
  badge: "back" | "new" | null;
  fast: boolean;
}
function CatalogCardView({ m, active }: { m: CatalogCard; active: boolean }) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2.5 rounded-2xl border p-4 transition-colors",
        active ? "border-violet-400/60 bg-violet-400/10" : "border-sl-line bg-sl-surface hover:border-violet-400/30",
        m.locked && "opacity-70",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 break-words text-sm font-extrabold leading-6 text-sl-ink" title={m.key}>
          {m.name}
          {m.badge ? (
            <span
              className={cn(
                "ms-2 rounded-full px-2 py-0.5 align-middle text-[10px] font-bold",
                m.badge === "new" ? "bg-emerald-400/15 text-emerald-300" : "bg-white/10 text-sl-dim",
              )}
            >
              {m.badge === "new" ? "جديد" : "رجع"}
            </span>
          ) : null}
        </h3>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold",
            m.paid ? "bg-amber-400/15 text-amber-300" : "bg-emerald-400/15 text-emerald-300",
          )}
        >
          {m.locked ? <Lock className="h-3 w-3" aria-hidden="true" /> : null}
          {m.paid ? "مدفوع" : "مجاني"}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-sl-dim">
        <span className="inline-flex items-center gap-1">
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          {m.provider}
        </span>
        <span className="inline-flex items-center gap-1">
          <Gauge className="h-3 w-3" aria-hidden="true" />
          {m.context === "—" ? "السياق: —" : `السياق ${m.context}`}
        </span>
        {m.fast ? (
          <span className="inline-flex items-center gap-1 text-emerald-300/80">
            <Zap className="h-3 w-3" aria-hidden="true" />
            سريع
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-3 text-[11px] text-sl-dim">
        <span className="inline-flex items-center gap-1" dir="ltr" title="سعر الإدخال لكل مليون رمز">
          <Coins className="h-3 w-3" aria-hidden="true" />
          {m.inputCost}
        </span>
        <span aria-hidden="true" className="text-sl-line">|</span>
        <span dir="ltr" title="سعر الإخراج لكل مليون رمز">{m.outputCost}</span>
      </div>
      {m.roleAr ? <p className="text-[11px] leading-5 text-sl-dim">{m.roleAr}</p> : null}
      {active ? (
        <span className="inline-flex w-fit items-center gap-1 rounded-full bg-violet-400/15 px-2.5 py-0.5 text-[10px] font-bold text-violet-300">
          <Star className="h-3 w-3" aria-hidden="true" />
          النشط في الشات
        </span>
      ) : null}
    </div>
  );
}

// ─── تطبيع الكتالوج (قسم المستخدمين — نفس منطق قبل التعديل) ────────
function shortName(id: string): string {
  return id.split("/").pop() || id;
}
function normalizeRoster(rows: unknown[], paying: boolean): CatalogCard[] {
  const out: CatalogCard[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const m = r as Record<string, unknown>;
    const key = String(m.key ?? m.id ?? "");
    const name = String(m.name ?? shortName(key) ?? "موديل");
    if (!key && !name) continue;
    out.push({
      key,
      name,
      provider: String(m.provider ?? "—"),
      context: String(m.contextWindow ?? m.context ?? "—"),
      inputCost: String(m.inputCost ?? m.input ?? "—"),
      outputCost: String(m.outputCost ?? m.output ?? "—"),
      roleAr: String(m.roleAr ?? m.descriptionAr ?? ""),
      paid: Boolean(m.paidOnly ?? m.paid),
      locked: typeof m.locked === "boolean" ? m.locked : Boolean(m.paidOnly) && !paying && key !== "default",
      badge: m.badge === "back" || m.badge === "new" ? (m.badge as "back" | "new") : null,
      fast: Boolean(m.fast),
    });
  }
  return out;
}
function normalizeProviders(rows: unknown[], storeRoster: RosterModel[]): CatalogCard[] {
  const out: CatalogCard[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const row = r as Record<string, unknown>;
    const slug = String(row.slug ?? "");
    const providerName = String(row.name ?? (slug || "مزود"));
    const models = Array.isArray(row.models) ? row.models.map(String) : [];
    if (!models.length) continue;
    const pricing = (row.pricing ?? {}) as Record<string, Record<string, unknown>>;
    const caps = (row.capabilities ?? {}) as Record<string, Record<string, unknown>>;
    const unavailable = new Set(Array.isArray(row.unavailable_models) ? row.unavailable_models.map(String) : []);
    const featured = Array.isArray(row.featured_models) ? row.featured_models.map(String) : [];
    const ordered = [...featured.filter((f) => models.includes(f)), ...models.filter((m) => !featured.includes(m))];
    for (const mid of ordered.slice(0, 8)) {
      const p = pricing[mid] ?? {};
      const c = caps[mid] ?? {};
      const inp = String(p.input ?? "");
      const outp = String(p.output ?? "");
      const isFree = Boolean(p.free) || (inp === "free" && (outp === "free" || outp === ""));
      const known = storeRoster.find((m) => m.id && m.id === mid);
      out.push({
        key: `${slug}:${mid}`,
        name: known?.name ?? shortName(mid),
        provider: providerName,
        context: known?.contextWindow ?? "—",
        inputCost: inp || (known?.inputCost ?? "—"),
        outputCost: outp || (known?.outputCost ?? "—"),
        roleAr:
          known?.roleAr ??
          [
            row.is_current ? "المزود الحالي في الداشبورد" : null,
            c.fast ? "وضع سريع" : null,
            c.reasoning !== false ? "تفكير عميق" : null,
          ]
            .filter(Boolean)
            .join(" · "),
        paid: !isFree,
        locked: unavailable.has(mid),
        badge: null,
        fast: Boolean(c.fast),
      });
    }
  }
  return out;
}

// ═══════════════════ الصفحة ═══════════════════════════════════════
export default function ModelsPage() {
  const user = useSelena((s) => s.user);
  const chatModel = useSelena((s) => s.chatModel);
  const roster = useSelena((s) => s.roster);
  const isAdmin = user?.role === "admin" || user?.role === "superadmin";
  const [days, setDays] = useState<number>(7);
  const [filter, setFilter] = useState("");

  // تأكيد الموديلات الغالية (نفس ConfirmDialog في هيرمس)
  const [confirmState, setConfirmState] = useState<{ message: string; retry: (() => void) | null } | null>(null);

  // ── بيانات الاستخدام + التعيينات + MoA (أدمن — نفس نداءات هيرمس)
  const analyticsPath = useMemo(() => `/api/analytics/models?days=${days}`, [days]);
  const { data: analyticsRaw, loading: analyticsLoading, error: analyticsError, refresh: analyticsRefresh } =
    usePlatformData<ModelsAnalyticsResponse>("dashboard", analyticsPath, "GET", undefined, isAdmin);
  const { data: auxRaw, refresh: auxRefresh } = usePlatformData<AuxiliaryModelsResponse>(
    "dashboard",
    "/api/model/auxiliary",
    "GET",
    undefined,
    isAdmin,
  );
  const { data: moaRaw, refresh: moaRefresh } = usePlatformData<MoaConfigResponse>(
    "dashboard",
    "/api/model/moa",
    "GET",
    undefined,
    isAdmin,
  );

  // ── الكتالوج (كل المستخدمين — /api/model/options مسموح)
  const { data: catalogRaw, loading: catalogLoading, error: catalogError, preview, refresh: catalogRefresh } =
    usePlatformData<{ roster?: unknown; providers?: unknown; paying?: boolean }>("dashboard", "/api/model/options", "GET");

  const analytics = useMemo(() => {
    const o = asObj(analyticsRaw) ?? {};
    const totals = asObj(o.totals) ?? {};
    return {
      models: arrOf(o.models).map((m) => ({
        model: String(m.model ?? "—"),
        provider: String(m.provider ?? ""),
        input_tokens: num(m.input_tokens),
        output_tokens: num(m.output_tokens),
        estimated_cost: num(m.estimated_cost),
        sessions: num(m.sessions),
        api_calls: num(m.api_calls),
        tool_calls: num(m.tool_calls),
        last_used_at: num(m.last_used_at),
        capabilities: asObj(m.capabilities) ?? {},
      })),
      totals: {
        distinct_models: num(totals.distinct_models),
        total_input: num(totals.total_input),
        total_output: num(totals.total_output),
        total_estimated_cost: num(totals.total_estimated_cost),
        total_sessions: num(totals.total_sessions),
      },
    };
  }, [analyticsRaw]);

  const aux = useMemo(() => {
    const o = asObj(auxRaw) ?? {};
    const main = asObj(o.main);
    return {
      main: main ? { provider: String(main.provider ?? ""), model: String(main.model ?? "") } : null,
      tasks: arrOf(o.tasks).map((t) => ({
        task: String(t.task ?? ""),
        provider: String(t.provider ?? ""),
        model: String(t.model ?? ""),
      })),
    };
  }, [auxRaw]);

  // PARITY-B3 (§5 — dynamic registry): مفاتيح المهام من الرد الحي — هرمس
  // لو ضاف مهمة جديدة بتظهر فورًا في القوائم (الأسماء العربية fallback)
  const auxTaskKeys = useMemo(() => {
    const live = aux.tasks.map((t) => t.task).filter(Boolean);
    return live.length ? live : AUX_TASKS.map((t) => t.key);
  }, [aux.tasks]);

  const moa = useMemo(() => (asObj(moaRaw) ?? null) as MoaConfigResponse | null, [moaRaw]);

  const refreshAll = useCallback(() => {
    analyticsRefresh();
    auxRefresh();
    moaRefresh();
    catalogRefresh();
  }, [analyticsRefresh, auxRefresh, moaRefresh, catalogRefresh]);

  // ── الكتالوج
  const catalogCards = useMemo<CatalogCard[]>(() => {
    const d = (catalogRaw ?? {}) as { roster?: unknown; providers?: unknown; paying?: boolean };
    const paying = Boolean(d.paying);
    if (Array.isArray(d.roster) && (d.roster as unknown[]).length) {
      return normalizeRoster(d.roster, paying);
    }
    if (Array.isArray(d.providers) && (d.providers as unknown[]).length) {
      const fromProviders = normalizeProviders(d.providers, roster);
      if (fromProviders.length) return fromProviders;
    }
    return normalizeRoster(MODEL_ROSTER, false);
  }, [catalogRaw, roster]);

  const activeName = useMemo(() => {
    if (!chatModel) return "التدوير الذكي";
    const hit = roster.find((m) => m.id === chatModel);
    return hit?.name ?? "التدوير الذكي";
  }, [chatModel, roster]);

  const activeKeys = useMemo(() => {
    const set = new Set<string>(["default"]);
    if (chatModel) {
      set.add(chatModel);
      const hit = roster.find((m) => m.id === chatModel);
      if (hit) set.add(hit.key);
    }
    return set;
  }, [chatModel, roster]);

  const isActive = (m: CatalogCard) =>
    activeKeys.has(m.key) || (chatModel ? m.key.endsWith(`:${chatModel}`) : m.key === "default");

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return catalogCards;
    return catalogCards.filter(
      (m) => m.name.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q) || m.key.toLowerCase().includes(q),
    );
  }, [catalogCards, filter]);

  const freeCount = catalogCards.filter((m) => !m.paid).length;
  const t = analytics.totals;

  return (
    <PageFrame
      title="الموديلات"
      icon="✨"
      subtitle="إدارة واستخدام موديلات هيرمس — الإحصائيات والتعيينات والكتالوج"
      actions={<RefreshBtn onClick={refreshAll} loading={analyticsLoading || catalogLoading} />}
    >
      <PreviewNote show={preview} />

      {/* محدد الفترة (قسم الاستخدام — أدمن) */}
      {isAdmin && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="فترة إحصائيات الاستخدام">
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
      )}

      {/* ── قسم الأدمن: إحصائيات + لوحة الإعدادات (نفس صفحة هيرمس) ── */}
      {isAdmin ? (
        <>
          {analyticsError ? <div className="mt-3"><ErrorBanner error={analyticsError} onRetry={analyticsRefresh} /></div> : null}

          {analyticsLoading && !analyticsRaw ? (
            <div className="mt-3">
              <PageSkeleton rows={5} />
            </div>
          ) : (
            <>
              {/* إحصائيات الاستخدام — من /api/analytics/models */}
              <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="موديلات مستخدمة" value={t.distinct_models != null ? arNum(t.distinct_models) : "غير متاح"} hint={`خلال ${arNum(days)} يوم`} />
                <StatCard
                  label="إجمالي التوكنز"
                  value={t.total_input != null || t.total_output != null ? arCompact((t.total_input ?? 0) + (t.total_output ?? 0)) : "غير متاح"}
                  hint="دخل + خرج"
                />
                <StatCard label="التكلفة التقديرية" value={arCost(t.total_estimated_cost)} hint="تقدير محلي" />
                <StatCard label="الجلسات" value={t.total_sessions != null ? arNum(t.total_sessions) : "غير متاح"} hint="جلسات حقيقية" />
              </div>

              {/* لوحة إعدادات الموديل — تعيينات حقيقية (main/aux/MoA) */}
              <ModelSettingsPanel
                aux={auxRaw ?? null}
                moa={moa}
                onAssigned={() => {
                  auxRefresh();
                  analyticsRefresh();
                }}
                onConfirmNeeded={(message, retry) => setConfirmState({ message, retry })}
                refreshMoa={moaRefresh}
              />

              {/* كروت الموديلات المستخدمة — نفس كروت هيرمس */}
              <SectionCard
                title="الموديلات المستخدمة فعليًا"
                desc="مرتبة حسب الاستهلاك — استخدم قائمة «استخدمه كـ» لتعيين أي موديل"
                actions={<Cpu className="h-4 w-4 text-sl-dim" aria-hidden="true" />}
              >
                {analytics.models.length === 0 ? (
                  <EmptyState text="مفيش موديلات اتسجلت استخدامها في الفترة دي." icon="🧩" />
                ) : (
                  <div className="grid gap-3 md:grid-cols-2">
                    {analytics.models.map((m, i) => (
                      <UsageModelCard
                        key={`${m.model}:${m.provider}`}
                        entry={m}
                        rank={i + 1}
                        main={aux.main}
                        aux={aux.tasks}
                        auxTaskKeys={auxTaskKeys}
                        onAssigned={() => {
                          auxRefresh();
                          analyticsRefresh();
                        }}
                        onConfirmNeeded={(message, retry) => setConfirmState({ message, retry })}
                      />
                    ))}
                  </div>
                )}
              </SectionCard>
            </>
          )}
        </>
      ) : (
        <p className="mt-3 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
          <strong className="text-sl-ink">إحصائيات الاستخدام وتعيين الموديلات</strong> أدمن بس (قرار المنصة: المستخدم
          بيشوف الكتالوج — والتوجيه بيتحدد مركزيًا). الكتالوج الكامل تحت.
        </p>
      )}

      {/* ── الكتالوج (كل المستخدمين) ── */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="الموديلات المعروضة" value={catalogCards.length} hint="في الكتالوج" />
        <StatCard label="المجانية" value={freeCount} tone="good" />
        <StatCard label="المدفوعة" value={catalogCards.length - freeCount} tone="warn" hint="تتفتح للباقات الدافعة" />
        <StatCard label="النشط في الشات" value={activeName} />
      </div>

      <div className="relative mt-4">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="ابحث في الموديلات أو المزودين…"
          aria-label="بحث في الموديلات"
          className="h-11 rounded-2xl border-sl-line bg-sl-surface ps-10 text-sm text-sl-ink placeholder:text-sl-dim"
        />
      </div>

      {catalogLoading && !catalogRaw ? (
        <div className="mt-4">
          <PageSkeleton rows={4} />
        </div>
      ) : catalogError && !catalogCards.length ? (
        <div className="mt-4">
          <EmptyState text="تعذر تحميل التشكيلة — جرّب التحديث" icon="✨" />
        </div>
      ) : (
        <SectionCard title={filter.trim() ? `نتائج البحث (${visible.length})` : "التشكيلة"}>
          {visible.length === 0 ? (
            <EmptyState text="مفيش موديل مطابق للبحث — جرّب كلمة تانية" icon="🔍" />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {visible.map((m) => (
                <CatalogCardView key={m.key} m={m} active={isActive(m)} />
              ))}
            </div>
          )}
        </SectionCard>
      )}

      {/* حوار تأكيد الموديل الغالي — نفس ConfirmDialog في هيرمس */}
      <Dialog open={confirmState != null} onOpenChange={(v) => !v && setConfirmState(null)}>
        <DialogContent className="rounded-2xl border-sl-line bg-sl-bg sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-sl-ink">تحذير موديل غالي</DialogTitle>
            <DialogDescription className="whitespace-pre-line text-sl-dim">
              {confirmState?.message ?? ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setConfirmState(null)} className="rounded-full text-xs">
              إلغاء
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                confirmState?.retry?.();
                setConfirmState(null);
              }}
              className="rounded-full text-xs"
            >
              تحويل على أي حال
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">إيه اللي هنا؟</strong> قسم الأدمن بيقرأ نفس نداءات صفحة الموديلات في داشبورد
        هيرمس (<span dir="ltr" className="font-mono text-emerald-200">/api/analytics/models · /api/model/auxiliary · /api/model/moa · /api/model/set</span>)
        — التعيينات بتتكتب في إعدادات هيرمس وبتتطبق على الجلسات الجديدة. الكتالوج من
        <span dir="ltr" className="font-mono text-emerald-200"> GET /api/model/options</span> — لكل المستخدمين.
      </p>
    </PageFrame>
  );
}
