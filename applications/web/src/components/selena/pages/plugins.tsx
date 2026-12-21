// ═══════════════════════════════════════════════════════════════════
// صفحة «الإضافات» للأدمن 🧩 — FULL DEEP PARITY (PARITY-BATCH4 / 2-c):
// مرآة كاملة لصفحة Plugins في داشبورد هيرمس (HERMES-FIRST — هيرمس
// :8000 هو الباك-إند الوحيد، كل فعل = نداء حقيقي عبر platform.call):
//   ① hub: قراءة + enable/disable بقراءة restart_required بصدق +
//      update بمسار الموافقة (consent_required → أكّد الترقية) +
//      delete بتأكيد خطوتين + rescan بعدّاد + visibility لكل إضافة
//      ليها dashboard manifest + شرارات المصدر/slots/أمر التوثيق.
//   ② كتالوج الإضافات المنسّق (بحث + تثبيت + ترقية + روابط sha/docs
//      + قسم «إزالة من الكتالوج») — سجل منسّق موجود هنا على صفحة
//      الإضافات نفسها (مش منتج Studio منفصل).
//   ③ تثبيت من معرّف خارجي (owner/repo · owner/repo/subdir · رابط).
//   ④ مزوّدات الذاكرة والسياق: اختيار + نموذج إعدادات ديناميكي
//      (GET/PUT /api/memory/providers/{name}/config) + تثبيت تبعيات
//      بنتائج حقيقية (POST …/setup).
//   ⑤ إضافات الداشبورد اليتيمة (orphan_dashboard_plugins).
// ممنوع أي بيانات وهمية أو نجاح كاذب — كل حالة باللي رجع من هرمس.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  KeyRound,
  Loader2,
  Power,
  Puzzle,
  RefreshCw,
  RotateCw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import {
  EmptyState,
  ErrorBanner,
  PageFrame,
  PageSkeleton,
  PreviewNote,
  RefreshBtn,
  SectionCard,
  StatCard,
  usePlatformAction,
  usePlatformData,
  type PlatformActionResult,
} from "./page-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { selenaApi } from "@/lib/selena/client";
import { cn } from "@/lib/utils";

// ─── ①) الأشكال: عقد هرمس الحقيقي (dashboard_ui_router.py + memory_providers.py) ────

/** صف إضافة وكيل من GET /api/dashboard/plugins/hub */
interface HubPluginRow {
  name: string;
  version?: string;
  description?: string;
  source?: string; // user | bundled | catalog | …
  auth_required?: boolean;
  auth_command?: string | null;
  can_update_git?: boolean;
  can_remove?: boolean;
  runtime_status?: string; // enabled | disabled | inactive
  has_dashboard_manifest?: boolean;
  dashboard_manifest?: { tab?: { path?: string; hidden?: boolean; override?: string | null } | null; slots?: unknown } | null;
  user_hidden?: boolean;
  removed_reason?: string | null;
}

/** خيار مزوّد ذاكرة من نفس رد الـ hub */
interface MemoryOption {
  name: string;
  description?: string;
  status?: string; // ready | needs_config | unavailable | missing
  setup?: {
    pip_dependencies?: unknown;
    external_dependencies?: unknown;
    required_env?: unknown;
    dependencies_installed?: boolean;
  } | null;
}

/** خيار محرك سياق من نفس رد الـ hub */
interface ContextOption {
  name: string;
  description?: string;
  status?: string;
}

/** إضافة داشبورد يتيمة (manifest بلا إضافة وكيل) */
interface OrphanDashboardPlugin {
  name: string;
  label?: string;
  description?: string;
  tab?: { path?: string; hidden?: boolean } | null;
}

/** رد GET /api/dashboard/plugins/hub */
interface HubPayload {
  plugins?: unknown;
  orphan_dashboard_plugins?: unknown;
  providers?: {
    memory_provider?: unknown;
    memory_options?: unknown;
    context_engine?: unknown;
    context_options?: unknown;
  };
}

/** مدخل كتالوج من GET /api/dashboard/plugins/catalog */
interface CatalogEntry {
  name: string;
  tier?: string;
  description?: string;
  maintainer?: string;
  capabilities?: {
    provides_tools?: unknown;
    provides_hooks?: unknown;
    provides_middleware?: unknown;
    requires_env?: unknown;
  };
  capability_summary?: string;
  installed?: boolean;
  runtime_status?: string;
  update_available?: boolean;
  repo?: string;
  sha?: string;
  sha_short?: string;
  docs_url?: string;
  requires_hermes?: string;
  platforms?: unknown;
}

/** مدخل أُزيل من الكتالوج */
interface CatalogRemovedEntry {
  name: string;
  reason?: string;
  date?: string;
}

/** رد GET /api/dashboard/plugins/catalog */
interface CatalogPayload {
  entries?: unknown;
  removed?: unknown;
}

/** حقل إعدادات مزوّد ذاكرة (memory_providers.py) */
interface MemoryProviderField {
  key: string;
  label?: string;
  kind?: string; // text | password | boolean | select | number (والنسخ القديمة: secret | integer)
  value?: unknown;
  required?: boolean;
  is_set?: boolean;
  url?: string;
  placeholder?: string;
  description?: string;
  options?: { value: string; label?: string }[];
  when?: Record<string, unknown> | null;
  min?: number;
  max?: number;
  step?: number;
  minimum?: number;
  maximum?: number;
}

/** رد GET /api/memory/providers/{name}/config */
interface MemoryProviderConfig {
  fields?: MemoryProviderField[];
}

/** نتيجة خطوة من POST /api/memory/providers/{name}/setup */
interface SetupResultRow {
  kind?: string;
  name?: string;
  status?: string;
  command?: string;
  stdout?: string;
  stderr?: string;
}

/** حالة لوحة تأكيد الترقية (consent_required من update) */
interface UpdateConsent {
  name: string;
  sha?: string;
  delta: number | null;
}

// ─── ②) خرائط وأدوات مساعدة ────────────────────────────────────────

const arNum = (n: number): string => n.toLocaleString("ar-EG");

/** قيمة select المدمج — الفاضي معناه "الافتراضي المدمج" في config هرمس */
const MEMORY_BUILTIN = "__selena_builtin__";

/** حالة إضافة الوكيل → عرض عربي */
const STATUS_AR: Record<string, { ar: string; cls: string }> = {
  enabled: { ar: "مفعّلة", cls: "bg-emerald-400/15 text-emerald-300" },
  disabled: { ar: "معطّلة", cls: "bg-amber-400/15 text-amber-300" },
  inactive: { ar: "غير نشطة", cls: "bg-white/10 text-sl-dim" },
};
const statusOf = (s: unknown): { ar: string; cls: string } =>
  STATUS_AR[String(s ?? "inactive")] ?? { ar: String(s ?? "inactive"), cls: "bg-white/10 text-sl-dim" };

/** حالة مزوّد الذاكرة → عرض عربي */
const MEM_STATUS_AR: Record<string, { ar: string; cls: string }> = {
  ready: { ar: "جاهز", cls: "bg-emerald-400/15 text-emerald-300" },
  needs_config: { ar: "محتاجة إعداد", cls: "bg-amber-400/15 text-amber-300" },
  unavailable: { ar: "غير متاحة", cls: "bg-red-400/15 text-red-300" },
  missing: { ar: "غير مثبتة", cls: "bg-white/10 text-sl-dim" },
};
const memStatusOf = (s: unknown): { ar: string; cls: string } =>
  MEM_STATUS_AR[String(s ?? "")] ?? { ar: String(s ?? "غير معروفة"), cls: "bg-white/10 text-sl-dim" };

/** مصدر الإضافة → عرض عربي */
const SOURCE_AR: Record<string, string> = {
  user: "مثبّت منك",
  bundled: "مدمجة",
};

/** عدد سطور الفرق: هيرمس بيرجّع رقم أو قايمة سطور */
const deltaCount = (raw: unknown): number | null => {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (Array.isArray(raw)) return raw.length;
  return null;
};

/** استخراج نص خطأ هرمس الحقيقي (detail/error) من جسم الرد */
const hermesDetail = (data: unknown): string | null => {
  if (data && typeof data === "object") {
    const o = data as { detail?: unknown; error?: unknown };
    const raw = o.detail ?? o.error;
    if (typeof raw === "string" && raw.trim()) return raw.trim();
  }
  return null;
};

/** رسالة تثبيت صادقة: الاسم + التحذيرات + المتغيرات الناقصة باللي رجع */
const installNoticeAr = (raw: unknown, fallbackName: string): string => {
  const r = (raw ?? {}) as { plugin_name?: unknown; warnings?: unknown; missing_env?: unknown };
  const name = typeof r.plugin_name === "string" && r.plugin_name ? r.plugin_name : fallbackName;
  const warnings = Array.isArray(r.warnings) ? r.warnings.filter((w): w is string => typeof w === "string" && w.length > 0) : [];
  const missing = Array.isArray(r.missing_env) ? r.missing_env.filter((w): w is string => typeof w === "string" && w.length > 0) : [];
  let msg = `«${name}» اتثبّتت في هرمس`;
  if (warnings.length) msg += ` — تحذيرات: ${warnings.join(" · ")}`;
  if (missing.length) msg += ` — متغيرات بيئة ناقصة: ${missing.join("، ")}`;
  return msg;
};

// ─── أدوات حقول نموذج مزوّد الذاكرة ─────────────────────────────────

type MemValue = string | boolean;

const isSecretKind = (k?: string): boolean => k === "password" || k === "secret";
const isBoolKind = (k?: string): boolean => k === "boolean";
const isNumKind = (k?: string): boolean => k === "number" || k === "integer";

function fieldInitial(f: MemoryProviderField): MemValue {
  if (isSecretKind(f.kind)) return "";
  if (isBoolKind(f.kind)) return Boolean(f.value);
  return String(f.value ?? "");
}

/** الشرط الظاهري: when = {fieldKey: expectedValue} (نفس منطق هيرمس) */
function fieldVisible(f: MemoryProviderField, values: Record<string, MemValue>): boolean {
  if (!f.when || typeof f.when !== "object") return true;
  return Object.entries(f.when).every(([key, expected]) => String(values[key] ?? "") === String(expected));
}

const strList = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];

// ─── ③) مكوّنات عرض صغيرة ──────────────────────────────────────────

function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold", className)}>
      {children}
    </span>
  );
}

function statusLabelAr(s?: string): string {
  if (s === "installed") return "اتثبّتت";
  if (s === "verified") return "اتأكدت";
  if (s === "already_installed") return "مثبتة قبل كده";
  if (s === "failed") return "فشلت";
  if (s === "missing") return "ناقصة";
  if (s === "no_declared_steps") return "مفيش خطوات معلنة";
  return String(s ?? "—").replace(/_/g, " ");
}

/** نتائج POST /api/memory/providers/{name}/setup — أوامر mono ومخرجات قابلة للفتح */
function SetupResultsList({ results }: { results: SetupResultRow[] }) {
  if (!results.length) return null;
  return (
    <div className="grid gap-2 rounded-xl border border-sl-line bg-black/20 p-3">
      <p className="text-xs font-bold text-sl-dim">نتائج تثبيت التبعيات:</p>
      {results.map((r, i) => {
        const failed = r.status === "failed";
        const okStatus = r.status === "installed" || r.status === "verified" || r.status === "already_installed";
        const detail = [r.stdout, r.stderr].filter((s): s is string => typeof s === "string" && s.length > 0).join("\n");
        return (
          <div key={`${r.name ?? "step"}-${i}`} className="grid gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <Chip className={failed ? "bg-red-400/15 text-red-300" : okStatus ? "bg-emerald-400/15 text-emerald-300" : "bg-white/10 text-sl-dim"}>
                {statusLabelAr(r.status)}
              </Chip>
              <span dir="ltr" className="font-mono text-[11px] font-bold text-sl-ink">{r.name || "—"}</span>
              {r.kind ? <span className="text-[11px] text-sl-dim">({r.kind.replace(/_/g, " ")})</span> : null}
            </div>
            {r.command ? (
              <code dir="ltr" className="block break-all rounded-lg border border-sl-line bg-black/30 px-2 py-1 font-mono text-[11px] leading-4 text-sl-dim">
                {r.command}
              </code>
            ) : null}
            {detail ? (
              <details className="group">
                <summary className="cursor-pointer list-none text-[11px] font-bold text-sl-dim transition-colors hover:text-sl-ink">
                  ▸ مخرجات الأمر (stdout/stderr)
                </summary>
                <pre dir="ltr" className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-sl-line bg-black/30 px-2 py-1 font-mono text-[11px] leading-4 text-sl-dim">
                  {detail}
                </pre>
              </details>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** كارت مدخل كتالوج — عرض كامل بشرارات القدرات وروابط sha/docs */
function CatalogEntryCard({
  entry,
  removed,
  busy,
  onInstall,
}: {
  entry: CatalogEntry;
  removed: CatalogRemovedEntry | null;
  busy: boolean;
  onInstall: () => void;
}) {
  const tools = strList(entry.capabilities?.provides_tools);
  const hooks = strList(entry.capabilities?.provides_hooks);
  const middleware = strList(entry.capabilities?.provides_middleware);
  const env = strList(entry.capabilities?.requires_env);
  const platforms = strList(entry.platforms);
  const isRemoved = removed !== null;
  const repoTree = entry.repo && entry.sha ? `${entry.repo.replace(/\.git$/, "")}/tree/${entry.sha}` : null;

  return (
    <div
      className={cn(
        "flex w-full flex-col gap-2.5 rounded-xl border p-3 text-start",
        isRemoved ? "border-red-400/30 bg-red-400/[0.04]" : "border-sl-line bg-sl-surface2",
        busy && "opacity-60",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <code dir="ltr" className="font-mono text-xs font-bold text-sl-ink">{entry.name}</code>
          <Badge
            variant="outline"
            className={cn(
              "px-2 py-0.5 text-[11px]",
              entry.tier === "official"
                ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300"
                : "border-sl-line bg-white/5 text-sl-dim",
            )}
          >
            {entry.tier === "official" ? "رسمية" : String(entry.tier ?? "—")}
          </Badge>
          {entry.installed && entry.runtime_status ? (
            <Chip className={statusOf(entry.runtime_status).cls}>{statusOf(entry.runtime_status).ar}</Chip>
          ) : null}
          {isRemoved ? <Chip className="bg-red-400/15 text-red-300">أُزيلت من الكتالوج</Chip> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {isRemoved ? null : entry.installed && !entry.update_available ? (
            <Chip className="bg-emerald-400/15 text-emerald-300">مثبتة ✓</Chip>
          ) : (
            <Button variant="outline" size="sm" disabled={busy} onClick={onInstall} className="gap-1.5">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              {entry.update_available ? "ترقية" : "تثبيت"}
            </Button>
          )}
        </div>
      </div>

      {isRemoved && (removed?.reason || removed?.date) ? (
        <p className="rounded-lg border border-red-400/30 bg-red-400/10 px-2.5 py-1.5 text-[11px] font-bold text-red-300">
          {removed.reason ? `سبب الإزالة: ${removed.reason}` : "أُزيلت من الكتالوج"}
          {removed.date ? ` (${removed.date})` : ""}
        </p>
      ) : null}

      {entry.description || entry.capability_summary ? (
        <p className="text-[11px] leading-5 text-sl-dim">{entry.description || entry.capability_summary}</p>
      ) : null}

      {(tools.length > 0 || hooks.length > 0 || middleware.length > 0 || env.length > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {tools.length ? <Chip className="bg-teal-400/15 text-teal-300">{arNum(tools.length)} أدوات</Chip> : null}
          {hooks.length ? <Chip className="bg-violet-400/15 text-violet-300">{arNum(hooks.length)} hooks</Chip> : null}
          {middleware.length ? <Chip className="bg-fuchsia-400/15 text-fuchsia-300">{arNum(middleware.length)} middleware</Chip> : null}
          {env.length ? (
            <Chip className="bg-amber-400/15 text-amber-300">متغيرات بيئة: {env.join("، ")}</Chip>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-sl-dim">
        {entry.maintainer ? <span>{entry.maintainer}</span> : null}
        {repoTree && entry.sha_short ? (
          <a
            href={repoTree}
            target="_blank"
            rel="noreferrer"
            dir="ltr"
            className="inline-flex items-center gap-1 font-mono font-bold text-violet-300 underline decoration-violet-300/40 hover:text-violet-200"
          >
            {entry.sha_short}
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        ) : null}
        {entry.docs_url ? (
          <a
            href={entry.docs_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-bold text-violet-300 underline decoration-violet-300/40 hover:text-violet-200"
          >
            التوثيق
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        ) : null}
        {entry.requires_hermes ? <Chip className="bg-white/10 text-sl-dim">يحتاج هيرمس {entry.requires_hermes}</Chip> : null}
        {platforms.length ? (
          <span className="flex flex-wrap items-center gap-1.5">
            {platforms.map((pf) => (
              <code key={pf} dir="ltr" className="rounded-md bg-black/20 px-1.5 py-0.5 font-mono text-[10px] text-sl-dim">{pf}</code>
            ))}
          </span>
        ) : null}
      </div>
    </div>
  );
}

// ─── ④) الصفحة ──────────────────────────────────────────────────────

export default function PluginsPage() {
  const hub = usePlatformData<HubPayload>("dashboard", "/api/dashboard/plugins/hub", "GET");
  const cat = usePlatformData<CatalogPayload>("dashboard", "/api/dashboard/plugins/catalog", "GET");
  const { data, loading, error, preview, refresh: refreshHub } = hub;
  const { data: catData, loading: catLoading, error: catError, refresh: refreshCatalog } = cat;
  const { pending, error: actionError, notice, run, setError, setNotice } = usePlatformAction();

  // حالات الصفحة
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [consent, setConsent] = useState<UpdateConsent | null>(null);
  const [hiddenPatch, setHiddenPatch] = useState<Record<string, boolean>>({});
  const [catalogSearch, setCatalogSearch] = useState("");
  const [confirmEntry, setConfirmEntry] = useState<CatalogEntry | null>(null);
  const [installId, setInstallId] = useState("");
  const [installForce, setInstallForce] = useState(false);
  const [installEnable, setInstallEnable] = useState(true);

  // اختيارات المزوّدات: اختيار المستخدم المحلي (null = اتّبع قيمة السيرفر
  // من رد الـ hub) — مشتق أثناء الرندر مش بتأثير جانبي
  const [memSelLocal, setMemSelLocal] = useState<string | null>(null);
  const [ctxSelLocal, setCtxSelLocal] = useState<string | null>(null);

  // نموذج إعدادات مزوّد الذاكرة (lazy-load عند اختيار مزوّد)
  const [memConfig, setMemConfig] = useState<MemoryProviderConfig | null>(null);
  const [memValues, setMemValues] = useState<Record<string, MemValue>>({});
  const [memConfigBusy, setMemConfigBusy] = useState(false);
  const [memConfigError, setMemConfigError] = useState<string | null>(null);
  const [memConfigTick, setMemConfigTick] = useState(0);
  const [secretVisible, setSecretVisible] = useState<Record<string, boolean>>({});
  const [memSetupResults, setMemSetupResults] = useState<SetupResultRow[] | null>(null);

  // ── تنقية بيانات الـ hub ──
  const plugins = useMemo(() => {
    const raw = (data as HubPayload | null)?.plugins;
    if (!Array.isArray(raw)) return [] as HubPluginRow[];
    return raw.filter((p): p is HubPluginRow => Boolean(p) && typeof p === "object" && typeof (p as HubPluginRow).name === "string");
  }, [data]);

  const orphans = useMemo(() => {
    const raw = (data as HubPayload | null)?.orphan_dashboard_plugins;
    if (!Array.isArray(raw)) return [] as OrphanDashboardPlugin[];
    return raw.filter((m): m is OrphanDashboardPlugin => Boolean(m) && typeof m === "object" && typeof (m as OrphanDashboardPlugin).name === "string");
  }, [data]);

  const providers = (data as HubPayload | null)?.providers;
  const memOptions = useMemo(() => {
    const raw = providers?.memory_options;
    if (!Array.isArray(raw)) return [] as MemoryOption[];
    return raw.filter((o): o is MemoryOption => Boolean(o) && typeof o === "object" && typeof (o as MemoryOption).name === "string");
  }, [providers]);

  const ctxOptions = useMemo(() => {
    const raw = providers?.context_options;
    if (!Array.isArray(raw)) return [] as ContextOption[];
    return raw.filter((o): o is ContextOption => Boolean(o) && typeof o === "object" && typeof (o as ContextOption).name === "string");
  }, [providers]);

  const activeMem = typeof providers?.memory_provider === "string" ? providers.memory_provider : "";
  // القيمة الفعلية: اختيار المستخدم أو قيمة السيرفر (بدون تأثيرات جانبية)
  const memSel = memSelLocal ?? (activeMem || MEMORY_BUILTIN);
  const ctxSel =
    ctxSelLocal ??
    (typeof providers?.context_engine === "string" && providers.context_engine
      ? providers.context_engine
      : "compressor");
  const selMemName = memSel !== MEMORY_BUILTIN ? memSel : "";
  const selMemInfo = selMemName ? memOptions.find((o) => o.name === selMemName) ?? null : null;
  const activeMemInfo = activeMem ? memOptions.find((o) => o.name === activeMem) ?? null : null;
  const selSetup = selMemInfo?.setup ?? null;
  const pipDeps = strList(selSetup?.pip_dependencies);
  const extDeps = Array.isArray(selSetup?.external_dependencies)
    ? selSetup.external_dependencies.filter((d): d is { name?: string } => Boolean(d) && typeof d === "object")
    : [];
  const reqEnv = strList(selSetup?.required_env);
  const hasInstallable = pipDeps.length > 0 || extDeps.length > 0;
  const depsInstalled = selSetup ? selSetup.dependencies_installed ?? !hasInstallable : false;

  // ── تنقية بيانات الكتالوج ──
  const catalogEntries = useMemo(() => {
    const raw = catData?.entries;
    if (!Array.isArray(raw)) return [] as CatalogEntry[];
    return raw.filter((e): e is CatalogEntry => Boolean(e) && typeof e === "object" && typeof (e as CatalogEntry).name === "string");
  }, [catData]);

  const removedEntries = useMemo(() => {
    const raw = catData?.removed;
    if (!Array.isArray(raw)) return [] as CatalogRemovedEntry[];
    return raw.filter((r): r is CatalogRemovedEntry => Boolean(r) && typeof r === "object" && typeof (r as CatalogRemovedEntry).name === "string");
  }, [catData]);

  const removedByName = useMemo(() => new Map(removedEntries.map((r) => [r.name, r])), [removedEntries]);

  const filteredEntries = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return catalogEntries;
    return catalogEntries.filter((e) =>
      [e.name, e.description, e.maintainer, e.capability_summary].some(
        (h) => typeof h === "string" && h.toLowerCase().includes(q)
      )
    );
  }, [catalogEntries, catalogSearch]);

  // محرك السياق: compressor دايمًا أول اختيار (افتراضي هيرمس)
  const ctxChoices = useMemo(() => {
    const names = ctxOptions.map((o) => o.name);
    const rest = Array.from(new Set(names)).filter((n) => n !== "compressor");
    return ["compressor", ...rest];
  }, [ctxOptions]);

  const confirmEnv = useMemo(() => strList(confirmEntry?.capabilities?.requires_env), [confirmEntry]);

  // ── العدادات ──
  const enabledCount = plugins.filter((p) => p.runtime_status === "enabled").length;
  const disabledCount = plugins.filter((p) => p.runtime_status === "disabled").length;
  const inactiveCount = plugins.length - enabledCount - disabledCount;

  // ── تحميل إعدادات مزوّد الذاكرة عند اختياره (lazy) ──
  // (التصفير بيتم داخل microtask — نفس نمط هيرمس — عشان مفيش
  // setState متزامن داخل جسم التأثير)
  useEffect(() => {
    const provider = memSel !== MEMORY_BUILTIN ? memSel : "";
    let alive = true;
    void Promise.resolve().then(() => {
      if (!alive) return;
      setSecretVisible({});
      setMemSetupResults(null);
      setMemConfigError(null);
      if (!provider) {
        setMemConfig(null);
        setMemValues({});
        setMemConfigBusy(false);
        return;
      }
      setMemConfigBusy(true);
      selenaApi
        .rpc("platform.call", {
          service: "dashboard",
          path: `/api/memory/providers/${encodeURIComponent(provider)}/config`,
          method: "GET",
        })
        .then((raw) => {
          if (!alive) return;
          const r = raw as { preview?: boolean; ok?: boolean; data?: unknown; noteAr?: string };
          if (r && typeof r === "object" && r.ok === false) {
            setMemConfig(null);
            setMemValues({});
            setMemConfigError(
              typeof r.noteAr === "string" && r.noteAr ? r.noteAr : "تعذر تحميل إعدادات المزوّد من هرمس"
            );
            return;
          }
          const payload = (r && typeof r === "object" && "data" in r ? r.data : r) as MemoryProviderConfig | null;
          const fields = Array.isArray(payload?.fields)
            ? payload.fields.filter((f) => Boolean(f) && typeof f.key === "string")
            : [];
          setMemConfig({ fields });
          setMemValues(Object.fromEntries(fields.map((f) => [f.key, fieldInitial(f)] as const)));
        })
        .catch((e: unknown) => {
          if (!alive) return;
          setMemConfig(null);
          setMemValues({});
          setMemConfigError(e instanceof Error ? e.message : "تعذر تحميل إعدادات المزوّد");
        })
        .finally(() => {
          if (alive) setMemConfigBusy(false);
        });
    });
    return () => {
      alive = false;
    };
  }, [memSel, memConfigTick]);

  // ─── أفعال حقيقية على هرمس (كل فعل بيقرأ الرد بصدق) ──────────────

  /** خطأ هرمس الحقيقي (detail) يغطي الرسالة العامة */
  const surfaceError = (r: PlatformActionResult) => {
    const d = hermesDetail(r.data);
    if (d) setError(`هرمس ردّ: ${d}`);
  };

  /** نسخ للحافظة + توست */
  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ title: "الأمر اتنسخ 📋" });
    } catch {
      toast({ title: "المتصفح رفض النسخ", description: "انسخ الأمر يدويًا من الصندوق" });
    }
  };

  // ① تفعيل/تعطيل — restart_required من الرد يحدد شكل رسالة النجاح
  const toggle = async (p: HubPluginRow) => {
    const verb = p.runtime_status === "enabled" ? "disable" : "enable";
    const r = await run({
      id: `${verb}-${p.name}`,
      path: `/api/dashboard/agent-plugins/${encodeURIComponent(p.name)}/${verb}`,
      method: "POST",
    });
    if (!r.ok) {
      surfaceError(r);
      return;
    }
    const resp = (r.data ?? {}) as { restart_required?: boolean };
    const verbAr = verb === "enable" ? "تفعيل" : "تعطيل";
    setNotice(
      resp.restart_required
        ? `${verbAr} «${p.name}» اتسجّل في هرمس — هيشتغل بعد إعادة تشغيل الوكيل`
        : `${verbAr} «${p.name}» اتنفّذ في هرمس — التنفيذ فوري`
    );
    refreshHub();
  };

  // ② ترقية git — بمسار الموافقة لو القدرات اتوسعت (consent_required)
  const updatePlugin = async (p: HubPluginRow, accept = false) => {
    const r = await run({
      id: `update-${p.name}`,
      path: `/api/dashboard/agent-plugins/${encodeURIComponent(p.name)}/update`,
      method: "POST",
      ...(accept ? { body: { accept_capabilities: true } } : {}),
    });
    if (!r.ok) {
      setConsent(null);
      surfaceError(r);
      return;
    }
    const resp = (r.data ?? {}) as { consent_required?: boolean; sha?: string; delta_lines?: unknown };
    if (resp.consent_required) {
      // مفيش حاجة اتغيرت في هرمس — بنطلب تأكيد المستخدم بس
      setNotice(null);
      setConsent({
        name: p.name,
        sha: typeof resp.sha === "string" ? resp.sha : undefined,
        delta: deltaCount(resp.delta_lines),
      });
      return;
    }
    setConsent(null);
    setNotice(
      `«${p.name}» اتحدّثت في هرمس${
        typeof resp.sha === "string" && resp.sha ? ` عند ${resp.sha.slice(0, 8)}` : ""
      }`
    );
    refreshHub();
  };

  // ③ حذف (بتأكيد خطوتين)
  const removePlugin = async (p: HubPluginRow) => {
    const r = await run({
      id: `remove-${p.name}`,
      path: `/api/dashboard/agent-plugins/${encodeURIComponent(p.name)}`,
      method: "DELETE",
    });
    if (!r.ok) {
      surfaceError(r);
      return;
    }
    setConfirmRemove(null);
    setConsent(null);
    setNotice(`الإضافة «${p.name}» اتمسحت من هرمس`);
    refreshHub();
    refreshCatalog();
  };

  // ④ إعادة مسح — بعدّاد اللي اكتشفه هرمس
  const rescan = async () => {
    const r = await run({ id: "rescan", path: "/api/dashboard/plugins/rescan", method: "GET" });
    if (!r.ok) {
      surfaceError(r);
      return;
    }
    const resp = (r.data ?? {}) as { count?: number };
    const n = typeof resp.count === "number" && Number.isFinite(resp.count) ? resp.count : null;
    setNotice(n == null ? "إعادة المسح اتنفّذت في هرمس" : `اكتشف هرمس ${arNum(n)} إضافة بعد إعادة المسح`);
    refreshHub();
  };

  // ⑤ رؤية الشريط الجانبي — تحديث تفاؤلي + refresh
  const toggleVisibility = async (p: HubPluginRow) => {
    const next = !(hiddenPatch[p.name] ?? Boolean(p.user_hidden));
    setHiddenPatch((m) => ({ ...m, [p.name]: next }));
    const r = await run({
      id: `vis-${p.name}`,
      path: `/api/dashboard/plugins/${encodeURIComponent(p.name)}/visibility`,
      method: "POST",
      body: { hidden: next },
    });
    if (!r.ok) {
      // رجّع الحالة لو الفعل فشل
      setHiddenPatch((m) => {
        const c = { ...m };
        delete c[p.name];
        return c;
      });
      surfaceError(r);
      return;
    }
    refreshHub();
  };

  // ⑥ حفظ مزوّد الذاكرة (السيرفر بيتحقق من الجاهزية وبردّ 400 بتفصيل لو مش جاهز)
  const saveMemoryProvider = async () => {
    const r = await run({
      id: "save-memory",
      path: "/api/dashboard/plugin-providers",
      method: "PUT",
      body: { memory_provider: selMemName },
    });
    if (!r.ok) {
      surfaceError(r);
      return;
    }
    setNotice(
      selMemName
        ? `مزوّد الذاكرة المحفوظ في هرمس بقى ${selMemName}`
        : "مزوّد الذاكرة رجع للافتهراضي المدمج (MEMORY.md / USER.md)"
    );
    refreshHub();
  };

  // ⑦ حفظ محرك السياق
  const saveContextEngine = async () => {
    const engine = ctxSel;
    const r = await run({
      id: "save-context",
      path: "/api/dashboard/plugin-providers",
      method: "PUT",
      body: { context_engine: engine },
    });
    if (!r.ok) {
      surfaceError(r);
      return;
    }
    setNotice(`محرك السياق المحفوظ في هرمس بقى ${engine}`);
    refreshHub();
  };

  // ⑧ الحقول الظاهرة المتغيّرة بس (كلمة السر الفاضية بتفضّل القيمة الحالية)
  const changedMemFields = (): Record<string, MemValue> => {
    const fields = memConfig?.fields ?? [];
    const out: Record<string, MemValue> = {};
    for (const f of fields) {
      if (!f || typeof f.key !== "string" || !fieldVisible(f, memValues)) continue;
      const cur = memValues[f.key];
      const init = fieldInitial(f);
      if (isBoolKind(f.kind)) {
        if (Boolean(cur) !== Boolean(init)) out[f.key] = Boolean(cur);
      } else if (isSecretKind(f.kind)) {
        if (typeof cur === "string" && cur !== "") out[f.key] = cur;
      } else {
        const s = String(cur ?? "");
        if (s !== String(init)) out[f.key] = s;
      }
    }
    return out;
  };

  // كل القيم الظاهرة الحالية (بتتبعت مع setup زي هيرمس)
  const visibleMemValues = (): Record<string, MemValue> => {
    const fields = memConfig?.fields ?? [];
    const out: Record<string, MemValue> = {};
    for (const f of fields) {
      if (!f || typeof f.key !== "string" || !fieldVisible(f, memValues)) continue;
      const cur = memValues[f.key];
      out[f.key] = isBoolKind(f.kind) ? Boolean(cur) : String(cur ?? "");
    }
    return out;
  };

  // ⑨ حفظ إعدادات المزوّد — الحقول الظاهرة المتغيّرة بس
  const saveMemConfig = async () => {
    if (!selMemName || !memConfig) return;
    const changed = changedMemFields();
    if (Object.keys(changed).length === 0) {
      setNotice("مفيش حقول اتغيّرت في إعدادات المزوّد — مفيش حاجة اتحفظت");
      return;
    }
    const r = await run({
      id: "mem-config",
      path: `/api/memory/providers/${encodeURIComponent(selMemName)}/config`,
      method: "PUT",
      body: changed,
    });
    if (!r.ok) {
      surfaceError(r);
      return;
    }
    setNotice(`إعدادات ${selMemName} اتحفظت في هرمس (${arNum(Object.keys(changed).length)} حقل)`);
    setMemConfigTick((t) => t + 1);
    refreshHub();
  };

  // ⑩ تثبيت تبعيات المزوّد — بنتائج حقيقية لكل خطوة
  const setupMemDeps = async () => {
    if (!selMemName) return;
    setMemSetupResults(null);
    const r = await run({
      id: "mem-setup",
      path: `/api/memory/providers/${encodeURIComponent(selMemName)}/setup`,
      method: "POST",
      body: visibleMemValues(),
    });
    if (!r.ok) {
      surfaceError(r);
      return;
    }
    const resp = (r.data ?? {}) as { results?: unknown };
    const results = Array.isArray(resp.results)
      ? resp.results.filter((x): x is SetupResultRow => Boolean(x) && typeof x === "object")
      : [];
    setMemSetupResults(results);
    const failed = results.filter((x) => x.status === "failed");
    if (failed.length) {
      setError(`تثبيت التبعيات فشل لـ: ${failed.map((x) => x.name || "—").join("، ")} — شفّ النتائج تحت`);
    } else {
      setNotice(`تثبيت تبعيات ${selMemName} خلص (${arNum(results.length)} خطوة) — شفّ النتائج تحت`);
    }
    refreshHub();
  };

  // ⑪ تثبيت من معرّف خارجي
  const installIdentifier = async () => {
    const id = installId.trim();
    if (!id) {
      setError("اكتب معرّف المصدر الأول (owner/repo أو owner/repo/subdir أو رابط)");
      return;
    }
    const r = await run({
      id: "install-id",
      path: "/api/dashboard/agent-plugins/install",
      method: "POST",
      body: { identifier: id, force: installForce, enable: installEnable },
    });
    if (!r.ok) {
      surfaceError(r);
      return;
    }
    setNotice(installNoticeAr(r.data, id));
    setInstallId("");
    refreshHub();
    refreshCatalog();
  };

  // ⑫ تثبيت/ترقية من الكتالوج (غير مفعّل — التفعيل من قايمة المثبتة)
  const installCatalogEntry = async (entry: CatalogEntry) => {
    setConfirmEntry(null);
    const r = await run({
      id: `install-cat-${entry.name}`,
      path: "/api/dashboard/agent-plugins/install",
      method: "POST",
      body: { catalog_name: entry.name, force: Boolean(entry.update_available), enable: false },
    });
    if (!r.ok) {
      surfaceError(r);
      return;
    }
    setNotice(installNoticeAr(r.data, entry.name));
    refreshHub();
    refreshCatalog();
  };

  const visibleMemFields = useMemo(
    () => (memConfig?.fields ?? []).filter((f) => f && typeof f.key === "string" && fieldVisible(f, memValues)),
    [memConfig, memValues]
  );

  const confirmBusy = confirmEntry ? pending === `install-cat-${confirmEntry.name}` : false;

  // ─── العرض ────────────────────────────────────────────────────────

  return (
    <PageFrame
      title="الإضافات"
      icon="🧩"
      subtitle="إضافات وكيل هرمس — تثبيت من الكتالوج أو من مصدر خارجي، وترقية بموافقة، ومزوّدات الذاكرة والسياق — أفعال حقيقية"
      actions={<RefreshBtn onClick={refreshHub} loading={loading} />}
    >
      <PreviewNote show={preview} />

      {/* رسائل الأفعال المشتركة (نجاح/خطأ بصدق من الردود) */}
      {notice ? (
        <p role="status" className="mb-3 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-2.5 text-xs font-bold leading-5 text-emerald-200">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="mb-3 rounded-2xl border border-red-400/30 bg-red-400/10 px-4 py-2.5 text-xs font-bold leading-5 text-red-200">
          {actionError}
          <button type="button" onClick={() => setError(null)} className="ms-2 underline">إخفاء</button>
        </p>
      ) : null}

      {/* ═══ ١) العدادات + مزوّدات الذاكرة والسياق (من رد الـ hub) ═══ */}
      {error && !data ? (
        <ErrorBanner error={error} onRetry={refreshHub} />
      ) : loading && !data ? (
        <PageSkeleton rows={4} />
      ) : data ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="إضافات الوكيل" value={plugins.length} hint="من hub هرمس" />
            <StatCard label="مفعّلة" value={enabledCount} tone="good" hint="شغّالة دلوقتي" />
            <StatCard label="معطّلة" value={disabledCount} tone={disabledCount ? "warn" : "default"} hint="متوقفة" />
            <StatCard label="غير نشطة" value={inactiveCount} hint="مثبتة بلا تفعيل" />
          </div>

          <SectionCard
            title="مزوّدات الذاكرة والسياق"
            desc="اختيار مزوّد الذاكرة ومحرك السياق لهرمس — بيتحفظ في config.yaml عبر PUT /api/dashboard/plugin-providers (السيرفر بيتحقق من جاهزية المزوّد)"
          >
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(240px,0.6fr)]">
                {/* ── عمود مزوّد الذاكرة ── */}
                <div className="flex min-w-0 flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Label htmlFor="mem-provider" className="text-xs font-bold text-sl-dim">مزوّد الذاكرة</Label>
                    {selMemInfo?.status ? (
                      <Chip className={memStatusOf(selMemInfo.status).cls}>{memStatusOf(selMemInfo.status).ar}</Chip>
                    ) : null}
                    {selMemName ? (
                      selMemName === activeMem ? <Chip className="bg-emerald-400/15 text-emerald-300">نشطة</Chip> : null
                    ) : !activeMem ? (
                      <Chip className="bg-emerald-400/15 text-emerald-300">نشطة</Chip>
                    ) : null}
                  </div>

                  <Select
                    value={memSel}
                    onValueChange={(v) => {
                      setMemSelLocal(v);
                    }}
                  >
                    <SelectTrigger
                      id="mem-provider"
                      aria-label="اختيار مزوّد الذاكرة"
                      className="h-11 w-full border-sl-line bg-white/5 text-sm text-sl-ink"
                    >
                      {selMemName ? (
                        <span dir="ltr" className="truncate font-mono">{selMemName}</span>
                      ) : (
                        <span className="text-sl-dim">الافتراضي المدمج</span>
                      )}
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={MEMORY_BUILTIN}>
                        <span className="flex flex-wrap items-center gap-2">
                          <span>الافتراضي المدمج</span>
                          {activeMem ? null : <Chip className="bg-emerald-400/15 text-emerald-300">نشطة</Chip>}
                        </span>
                      </SelectItem>
                      {memOptions.map((o) => (
                        <SelectItem key={o.name} value={o.name}>
                          <span className="flex flex-wrap items-center gap-2">
                            <span dir="ltr" className="font-mono text-xs">{o.name}</span>
                            {o.status ? <Chip className={memStatusOf(o.status).cls}>{memStatusOf(o.status).ar}</Chip> : null}
                            {o.name === activeMem ? <Chip className="bg-emerald-400/15 text-emerald-300">نشطة</Chip> : null}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {!selMemName ? (
                    <p className="text-[11px] leading-5 text-sl-dim">
                      هيرمس هيستخدم ملفات الذاكرة المدمجة (<span dir="ltr" className="font-mono">MEMORY.md / USER.md</span>) بدون مزوّد خارجي.
                    </p>
                  ) : null}

                  {activeMemInfo?.status === "missing" ? (
                    <p className="rounded-lg border border-red-400/30 bg-red-400/10 px-2.5 py-1.5 text-[11px] font-bold text-red-300">
                      المزوّد النشط «{activeMem}» مش متثبت عند هرمس — اختار مزوّد تاني واحفظ.
                    </p>
                  ) : null}

                  {selMemInfo?.description ? (
                    <p className="text-[11px] leading-5 text-sl-dim">{selMemInfo.description}</p>
                  ) : null}

                  {/* تبعيات المزوّد + زرار التثبيت + نتائج الخطوات */}
                  {selMemName && selSetup && (hasInstallable || reqEnv.length > 0 || memSetupResults) ? (
                    <div className="flex flex-col gap-2 rounded-xl border border-sl-line bg-sl-surface2 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-bold text-sl-dim">تبعيات المزوّد:</span>
                        {depsInstalled ? (
                          <Chip className="bg-emerald-400/15 text-emerald-300">التبعيات مثبتة ✓</Chip>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={pending === "mem-setup"}
                            onClick={() => void setupMemDeps()}
                            className="gap-1.5"
                          >
                            {pending === "mem-setup" ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : null}
                            تثبيت التبعيات
                          </Button>
                        )}
                      </div>

                      {pipDeps.length ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-bold text-sl-dim">pip:</span>
                          {pipDeps.map((d) => (
                            <code key={d} dir="ltr" className="rounded-md bg-black/20 px-1.5 py-0.5 font-mono text-[10px] text-teal-300">{d}</code>
                          ))}
                        </div>
                      ) : null}

                      {extDeps.length ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-bold text-sl-dim">خارجية:</span>
                          {extDeps.map((d, i) => (
                            <code key={`${d.name ?? "dep"}-${i}`} dir="ltr" className="rounded-md bg-black/20 px-1.5 py-0.5 font-mono text-[10px] text-fuchsia-300">
                              {d.name || "dependency"}
                            </code>
                          ))}
                        </div>
                      ) : null}

                      {reqEnv.length ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-bold text-sl-dim">متغيرات مطلوبة:</span>
                          {reqEnv.map((k) => (
                            <code key={k} dir="ltr" className="rounded-md bg-black/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">{k}</code>
                          ))}
                        </div>
                      ) : null}

                      {pending === "mem-setup" ? (
                        <p className="flex items-center gap-2 text-[11px] text-sl-dim">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          شغّال setup المزوّد — ممكن ياخد دقيقة…
                        </p>
                      ) : null}

                      {memSetupResults ? <SetupResultsList results={memSetupResults} /> : null}
                    </div>
                  ) : null}

                  {/* نموذج إعدادات المزوّد (lazy-load) */}
                  {selMemName ? (
                    memConfigBusy ? (
                      <p className="flex items-center gap-2 text-xs text-sl-dim">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        بيحمّل إعدادات المزوّد من هرمس…
                      </p>
                    ) : memConfigError ? (
                      <p role="alert" className="rounded-lg border border-red-400/30 bg-red-400/10 px-2.5 py-1.5 text-[11px] font-bold text-red-300">
                        {memConfigError}
                      </p>
                    ) : visibleMemFields.length === 0 ? (
                      <p className="text-[11px] leading-5 text-sl-dim">
                        المزوّد ده مبيعرضش إعدادات قابلة للتعديل من الداشبورد.
                      </p>
                    ) : (
                      <div className="flex flex-col gap-3 rounded-xl border border-sl-line bg-sl-surface2 p-3">
                        {visibleMemFields.map((f) => {
                          const val = memValues[f.key];
                          const secretShown = Boolean(secretVisible[f.key]);
                          const isSecret = isSecretKind(f.kind);
                          const isBool = isBoolKind(f.kind);
                          const isSelect = f.kind === "select";
                          const isNum = isNumKind(f.kind);
                          const min = f.min ?? f.minimum;
                          const max = f.max ?? f.maximum;
                          const step = f.step ?? (f.kind === "integer" ? 1 : undefined);
                          const opts = Array.isArray(f.options) ? f.options.filter((o) => o && typeof o.value === "string") : [];
                          const curStr = String(val ?? "");
                          return (
                            <div key={f.key} className="flex flex-col gap-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <Label htmlFor={`mem-f-${f.key}`} className="text-xs font-bold text-sl-ink">
                                  {f.label || f.key}
                                  {f.required ? <span className="ms-0.5 text-red-300">*</span> : null}
                                </Label>
                                {isSecret && f.is_set ? <Chip className="bg-emerald-400/15 text-emerald-300">مضبوط ✓</Chip> : null}
                                {f.url ? (
                                  <a
                                    href={f.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-violet-300 underline decoration-violet-300/40 hover:text-violet-200"
                                  >
                                    افتح
                                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                  </a>
                                ) : null}
                              </div>

                              {isSelect ? (
                                <Select
                                  value={curStr}
                                  onValueChange={(v) => setMemValues((cur) => ({ ...cur, [f.key]: v }))}
                                >
                                  <SelectTrigger
                                    id={`mem-f-${f.key}`}
                                    className="h-11 w-full border-sl-line bg-white/5 text-sm text-sl-ink"
                                    aria-label={f.label || f.key}
                                  >
                                    <span className="truncate">{curStr || "—"}</span>
                                  </SelectTrigger>
                                  <SelectContent>
                                    {opts.map((o) => (
                                      <SelectItem key={o.value} value={o.value}>{o.label || o.value}</SelectItem>
                                    ))}
                                    {curStr && !opts.some((o) => o.value === curStr) ? (
                                      <SelectItem value={curStr}>{curStr}</SelectItem>
                                    ) : null}
                                  </SelectContent>
                                </Select>
                              ) : isBool ? (
                                <Switch
                                  id={`mem-f-${f.key}`}
                                  checked={Boolean(val)}
                                  onCheckedChange={(v) => setMemValues((cur) => ({ ...cur, [f.key]: v }))}
                                  aria-label={f.label || f.key}
                                />
                              ) : (
                                <div className="flex items-center gap-2">
                                  <Input
                                    id={`mem-f-${f.key}`}
                                    dir="ltr"
                                    type={isSecret && !secretShown ? "password" : isNum ? "number" : "text"}
                                    min={isNum && min != null ? min : undefined}
                                    max={isNum && max != null ? max : undefined}
                                    step={isNum ? step : undefined}
                                    value={curStr}
                                    placeholder={isSecret && f.is_set ? "سيبها فاضية تفضل القيمة الحالية" : f.placeholder || ""}
                                    onChange={(e) => setMemValues((cur) => ({ ...cur, [f.key]: e.target.value }))}
                                    className="h-11 border-sl-line bg-white/5 font-mono text-sm text-sl-ink"
                                    spellCheck={false}
                                  />
                                  {isSecret ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSecretVisible((cur) => ({ ...cur, [f.key]: !cur[f.key] }))
                                      }
                                      aria-label={secretShown ? `إخفاء قيمة ${f.label || f.key}` : `إظهار قيمة ${f.label || f.key}`}
                                      title={secretShown ? "إخفاء القيمة" : "إظهار القيمة"}
                                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
                                    >
                                      {secretShown ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                                    </button>
                                  ) : null}
                                </div>
                              )}

                              {f.description ? (
                                <p className="text-[11px] leading-4 text-sl-dim">{f.description}</p>
                              ) : null}
                            </div>
                          );
                        })}

                        <Button
                          size="sm"
                          disabled={pending === "mem-config" || memConfigBusy}
                          onClick={() => void saveMemConfig()}
                          className="w-fit gap-1.5"
                        >
                          {pending === "mem-config" ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : null}
                          حفظ الإعدادات
                        </Button>
                      </div>
                    )
                  ) : null}

                  <Button
                    size="sm"
                    disabled={pending === "save-memory" || memConfigBusy || pending === "mem-setup"}
                    onClick={() => void saveMemoryProvider()}
                    className="w-fit gap-1.5"
                  >
                    {pending === "save-memory" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : null}
                    حفظ مزوّد الذاكرة
                  </Button>
                </div>

                {/* ── عمود محرك السياق ── */}
                <div className="flex min-w-0 flex-col gap-3 lg:content-start">
                  <Label htmlFor="ctx-engine" className="text-xs font-bold text-sl-dim">محرك السياق</Label>
                  <Select
                    value={ctxSel}
                    onValueChange={(v) => {
                      setCtxSelLocal(v);
                    }}
                  >
                    <SelectTrigger
                      id="ctx-engine"
                      aria-label="اختيار محرك السياق"
                      className="h-11 w-full border-sl-line bg-white/5 text-sm text-sl-ink"
                    >
                      <span dir="ltr" className="truncate font-mono">{ctxSel}</span>
                    </SelectTrigger>
                    <SelectContent>
                      {ctxChoices.map((name) => (
                        <SelectItem key={name} value={name}>
                          <span dir="ltr" className="font-mono text-xs">{name}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] leading-5 text-sl-dim">
                    المحرك اللي هيرمس بيضغط بيه سياق المحادثة قبل الموديل — الافتراضي
                    <span dir="ltr" className="ms-1 font-mono">compressor</span>.
                  </p>
                  <Button
                    size="sm"
                    disabled={pending === "save-context"}
                    onClick={() => void saveContextEngine()}
                    className="w-fit gap-1.5"
                  >
                    {pending === "save-context" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : null}
                    حفظ محرك السياق
                  </Button>
                </div>
              </div>
          </SectionCard>
        </>
      ) : null}

      {/* ═══ ٢) كتالوج الإضافات (سجل منسّق — موجود هنا على صفحة الإضافات) ═══ */}
      <SectionCard
        title="كتالوج الإضافات"
        desc="سجل منسّق من هيرمس — مدخلات مثبّتة على commits محددة بالظبط، متركّبة مع حالة التثبيت الحالية"
      >
        <div className="relative mb-3">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim"
            aria-hidden="true"
          />
          <Input
            value={catalogSearch}
            onChange={(e) => setCatalogSearch(e.target.value)}
            placeholder="ابحث بالاسم أو الوصف أو المُصيّن أو ملخص القدرات…"
            aria-label="بحث في كتالوج الإضافات"
            className="h-11 border-sl-line bg-white/5 ps-10 text-sm text-sl-ink"
          />
        </div>

        {catLoading && !catData ? (
          <p className="flex items-center gap-2 py-4 text-xs text-sl-dim">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            بيحمّل الكتالوج من هرمس…
          </p>
        ) : catError && !catData ? (
          <div className="flex flex-wrap items-center gap-2 py-2">
            <p role="alert" className="text-xs font-bold text-red-300">تعذر تحميل الكتالوج: {catError}</p>
            <Button variant="outline" size="sm" onClick={refreshCatalog}>إعادة المحاولة</Button>
          </div>
        ) : filteredEntries.length === 0 ? (
          <p className="py-4 text-xs leading-6 text-sl-dim">
            مفيش مدخلات كتالوج {catalogSearch ? "مطابقة للبحث" : "راجعة من هرمس"}.
          </p>
        ) : (
          <ul className="slim-scroll max-h-[28rem] space-y-2 overflow-y-auto pe-1">
            {filteredEntries.map((e) => (
              <li key={e.name}>
                <CatalogEntryCard
                  entry={e}
                  removed={removedByName.get(e.name) ?? null}
                  busy={pending === `install-cat-${e.name}`}
                  onInstall={() => setConfirmEntry(e)}
                />
              </li>
            ))}
          </ul>
        )}

        {removedEntries.length ? (
          <div className="mt-3 border-t border-sl-line pt-3">
            <p className="text-xs font-bold text-red-300">إزالة من الكتالوج:</p>
            <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
              {removedEntries.map((r) => (
                <li key={r.name} className="text-[11px] leading-5 text-sl-dim">
                  <span dir="ltr" className="font-mono font-bold text-sl-ink">{r.name}</span>
                  {r.reason ? ` — ${r.reason}` : ""}
                  {r.date ? ` (${r.date})` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </SectionCard>

      {/* ═══ ٣) تثبيت من مصدر خارجي ═══ */}
      <SectionCard
        title="تثبيت من مصدر خارجي"
        desc="owner/repo أو owner/repo/subdir أو رابط Git — الاستنساخ بيتم في مجلد إضافات هيرمس على السيرفر"
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="install-identifier" className="text-xs font-bold text-sl-dim">معرّف المصدر</Label>
          <Input
            id="install-identifier"
            dir="ltr"
            value={installId}
            onChange={(e) => setInstallId(e.target.value)}
            placeholder="owner/repo · owner/repo/subdir · https://…"
            className="h-11 border-sl-line bg-white/5 font-mono text-sm text-sl-ink"
            spellCheck={false}
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-8 gap-y-3">
          <div className="flex items-center gap-3">
            <Switch
              id="install-force"
              checked={installForce}
              onCheckedChange={setInstallForce}
              aria-label="إعادة تثبيت قسرية"
            />
            <Label htmlFor="install-force" className="text-xs font-bold text-sl-dim">إعادة تثبيت قسرية</Label>
          </div>
          <div className="flex items-center gap-3">
            <Switch
              id="install-enable"
              checked={installEnable}
              onCheckedChange={setInstallEnable}
              aria-label="فعّل بعد التثبيت"
            />
            <Label htmlFor="install-enable" className="text-xs font-bold text-sl-dim">فعّل بعد التثبيت</Label>
          </div>
        </div>

        <Button
          size="sm"
          disabled={pending === "install-id"}
          onClick={() => void installIdentifier()}
          className="mt-4 w-fit gap-1.5"
        >
          {pending === "install-id" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
          تثبيت
        </Button>
      </SectionCard>

      {/* ═══ ٤) الإضافات المثبتة + إعادة المسح + الأيتام ═══ */}
      {data ? (
        <>
          <SectionCard
            title="إضافات وكيل هرمس المثبتة"
            desc="التفعيل/التعطيل/الترقية/الحذف/الرؤية كلها أفعال حقيقية على هرمس — restart_required وconsent_required بيظهروا بحالتهم"
            actions={
              <span className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
                  <Puzzle className="h-3.5 w-3.5" aria-hidden="true" />
                  {arNum(plugins.length)} إضافة
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setNotice(null);
                    setError(null);
                    void rescan();
                  }}
                  disabled={pending === "rescan"}
                  className="gap-1.5"
                >
                  {pending === "rescan" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  إعادة مسح
                </Button>
              </span>
            }
          >
            {plugins.length === 0 ? (
              <EmptyState
                text="مفيش إضافات وكيل راجعة من هرمس — ثبّت من الكتالوج فوق أو من مصدر خارجي، أو جرّب إعادة المسح."
                icon="🧩"
              />
            ) : (
              <ul className="slim-scroll max-h-[32rem] space-y-2 overflow-y-auto pe-1">
                {plugins.map((p) => {
                  const st = statusOf(p.runtime_status);
                  const on = p.runtime_status === "enabled";
                  const busy =
                    pending === `enable-${p.name}` ||
                    pending === `disable-${p.name}` ||
                    pending === `update-${p.name}` ||
                    pending === `remove-${p.name}` ||
                    pending === `vis-${p.name}`;
                  const hidden = hiddenPatch[p.name] ?? Boolean(p.user_hidden);
                  const src = typeof p.source === "string" && p.source ? p.source : "";
                  const srcAr = SOURCE_AR[src] ?? (src ? `مصدر: ${src}` : "");
                  const slots = strList(p.dashboard_manifest?.slots);
                  return (
                    <li key={p.name}>
                      <div
                        className={cn(
                          "flex w-full flex-col gap-2.5 rounded-xl border p-3 text-start",
                          on ? "border-violet-400/40 bg-violet-400/[0.08]" : "border-sl-line bg-sl-surface2",
                          busy && "opacity-60",
                        )}
                      >
                        {/* الرأس: الاسم + الشارات + الأفعال */}
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <code dir="ltr" className="font-mono text-xs font-bold text-sl-ink">
                              {p.name}
                              {p.version ? <span className="ms-1.5 font-normal text-sl-dim">v{p.version}</span> : null}
                            </code>
                            {srcAr ? (
                              <Chip className={src === "user" ? "bg-teal-400/15 text-teal-300" : "bg-white/10 text-sl-dim"}>
                                {srcAr}
                              </Chip>
                            ) : null}
                            <Chip className={st.cls}>{st.ar}</Chip>
                            {p.auth_required ? <Chip className="bg-rose-400/15 text-rose-300">محتاجة توثيق</Chip> : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {p.has_dashboard_manifest ? (
                              <button
                                type="button"
                                onClick={() => void toggleVisibility(p)}
                                disabled={busy}
                                title={hidden ? "إظهار في الشريط الجانبي" : "إخفاء من الشريط الجانبي"}
                                aria-label={hidden ? `إظهار إضافة ${p.name} في الشريط الجانبي` : `إخفاء إضافة ${p.name} من الشريط الجانبي`}
                                className="flex h-10 w-10 items-center justify-center rounded-full border border-sl-line bg-white/5 text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
                              >
                                {pending === `vis-${p.name}` ? (
                                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                ) : hidden ? (
                                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                                ) : (
                                  <Eye className="h-4 w-4" aria-hidden="true" />
                                )}
                              </button>
                            ) : null}

                            <button
                              type="button"
                              role="switch"
                              aria-checked={on}
                              aria-label={`${on ? "تعطيل" : "تفعيل"} إضافة ${p.name}`}
                              disabled={busy}
                              onClick={() => void toggle(p)}
                              title={on ? "تعطيل (disable) في هرمس" : "تفعيل (enable) في هرمس"}
                              className={cn(
                                "flex h-10 w-10 items-center justify-center rounded-full border transition-colors",
                                on
                                  ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/20"
                                  : "border-sl-line bg-white/5 text-sl-dim hover:bg-white/10 hover:text-sl-ink",
                                busy && "opacity-50",
                              )}
                            >
                              {busy && pending !== `vis-${p.name}` ? (
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                              ) : (
                                <Power className="h-4 w-4" aria-hidden="true" />
                              )}
                            </button>

                            {p.can_update_git ? (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={busy}
                                onClick={() => void updatePlugin(p)}
                                title="تحديث (git pull) — لو القدرات اتوسعت هيطلب تأكيدك"
                                className="gap-1 px-2.5"
                              >
                                {pending === `update-${p.name}` ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                ترقية
                              </Button>
                            ) : null}

                            {p.can_remove ? (
                              confirmRemove === p.name ? (
                                <span className="flex items-center gap-1">
                                  <Button variant="destructive" size="sm" disabled={busy} onClick={() => void removePlugin(p)}>
                                    تأكيد الحذف
                                  </Button>
                                  <Button variant="ghost" size="sm" onClick={() => setConfirmRemove(null)}>
                                    إلغاء
                                  </Button>
                                </span>
                              ) : (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => setConfirmRemove(p.name)}
                                  title="حذف الإضافة من هرمس (خطوتين)"
                                  className="gap-1 px-2.5 text-red-300 hover:border-red-400/40 hover:bg-red-400/10"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span className="sr-only">حذف {p.name}</span>
                                </Button>
                              )
                            ) : null}
                          </div>
                        </div>

                        {/* الوصف */}
                        {p.description ? (
                          <p className="text-[11px] leading-5 text-sl-dim">{p.description}</p>
                        ) : null}

                        {/* سبب الإزالة من الكتالوج */}
                        {p.removed_reason ? (
                          <p className="rounded-lg border border-red-400/30 bg-red-400/10 px-2.5 py-1.5 text-[11px] font-bold leading-5 text-red-300">
                            أُزيلت من الكتالوج: {p.removed_reason}
                          </p>
                        ) : null}

                        {/* فتحات الداشبورد (slots) */}
                        {slots.length ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold text-sl-dim">فتحات الداشبورد:</span>
                            {slots.map((s) => (
                              <code key={s} dir="ltr" className="rounded-md bg-black/20 px-1.5 py-0.5 font-mono text-[10px] text-emerald-200">
                                {s}
                              </code>
                            ))}
                          </div>
                        ) : null}

                        {/* أمر التوثيق (copyable) — أو تلميح نصي لو مفيش أمر */}
                        {p.auth_required ? (
                          p.auth_command ? (
                            <div className="rounded-lg border border-rose-400/25 bg-rose-400/[0.06] p-2.5">
                              <p className="flex items-center gap-1.5 text-[11px] font-bold text-rose-300">
                                <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                                توثيق مطلوب — شغّل الأمر ده في الترمنال:
                              </p>
                              <div className="mt-1.5 flex items-center justify-between gap-2">
                                <code dir="ltr" className="min-w-0 flex-1 break-all rounded-lg bg-black/30 px-2 py-1.5 font-mono text-[11px] leading-4 text-emerald-200">
                                  {p.auth_command}
                                </code>
                                <button
                                  type="button"
                                  onClick={() => void copyText(String(p.auth_command))}
                                  title="نسخ الأمر"
                                  aria-label={`نسخ أمر توثيق ${p.name}`}
                                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-sl-line bg-white/5 text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
                                >
                                  <Copy className="h-4 w-4" aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="text-[11px] leading-5 text-rose-300">
                              الإضافة محتاجة توثيق — راجع توثيقها لخطوات الإعداد.
                            </p>
                          )
                        ) : null}

                        {/* لوحة تأكيد الترقية (consent_required — مفيش حاجة اتغيرت لسه) */}
                        {consent?.name === p.name ? (
                          <div className="rounded-xl border border-amber-400/40 bg-amber-400/10 p-3">
                            <p className="text-xs font-bold leading-5 text-amber-200">
                              الإضافة وسّعت قدراتها
                              {consent.delta != null ? ` (+${arNum(consent.delta)} سطر)` : ""}
                              {consent.sha ? ` عند ${consent.sha.slice(0, 8)}` : ""} — أكّد الترقية؟
                            </p>
                            <p className="mt-1 text-[11px] leading-4 text-amber-200/70">
                              هيرمس ما غيّرش حاجة لسه — التأكيد بيربط الإضافة بالـ pin الجديد بقدراته الموسّعة.
                            </p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              <Button
                                size="sm"
                                disabled={pending === `update-${p.name}`}
                                onClick={() => void updatePlugin(p, true)}
                                className="gap-1.5"
                              >
                                {pending === `update-${p.name}` ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                ) : null}
                                أكّد الترقية
                              </Button>
                              <Button variant="ghost" size="sm" onClick={() => setConsent(null)}>
                                إلغاء
                              </Button>
                            </div>
                          </div>
                        ) : null}

                        {/* تأكيد الحذف بخطوتين */}
                        {confirmRemove === p.name ? (
                          <div className="rounded-xl border border-red-400/40 bg-red-400/10 p-3">
                            <p className="text-xs font-bold leading-5 text-red-200">
                              هتمسح «{p.name}» من مجلد إضافات هيرمس نهائيًا؟
                            </p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              <Button variant="destructive" size="sm" disabled={busy} onClick={() => void removePlugin(p)}>
                                تأكيد الحذف
                              </Button>
                              <Button variant="ghost" size="sm" onClick={() => setConfirmRemove(null)}>
                                إلغاء
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>

          {/* ═══ ٥) إضافات الداشبورد اليتيمة ═══ */}
          {orphans.length > 0 ? (
            <SectionCard
              title="إضافات الداشبورد اليتيمة"
              desc="manifestات بتبلّغ عن تابات داشبورد من غير إضافة وكيل مسجّلة في الـ hub"
            >
              <ul className="space-y-2">
                {orphans.map((m) => (
                  <li key={m.name} className="rounded-xl border border-sl-line bg-sl-surface2 p-3">
                    <p className="text-xs font-bold text-sl-ink">{m.label ?? m.name}</p>
                    {m.description ? (
                      <p className="mt-0.5 text-[11px] leading-5 text-sl-dim">{m.description}</p>
                    ) : null}
                    {m.tab?.path ? (
                      <code dir="ltr" className="mt-1 inline-block rounded-lg bg-black/20 px-2 py-1 font-mono text-[11px] text-emerald-200">
                        {m.tab.path}
                      </code>
                    ) : null}
                  </li>
                ))}
              </ul>
            </SectionCard>
          ) : null}

          {/* ملاحظة الشفافية */}
          <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            الصفحة دي مرآة كاملة لصفحة الإضافات في داشبورد هيرمس (HERMES-FIRST): القراءة من
            <span className="font-mono text-emerald-200"> GET /api/dashboard/plugins/hub</span> و
            <span className="font-mono text-emerald-200"> GET /api/dashboard/plugins/catalog</span>، وكل الأفعال
            (تفعيل/تعطيل بقراءة restart_required، ترقية بمسار موافقة consent_required، حذف بخطوتين، رؤية
            الشريط الجانبي، مزوّدات الذاكرة والسياق، تثبيت من الكتالوج أو من مصدر خارجي) نداءات حقيقية على
            هرمس — بتشتغل بصلاحية الأدمن بس، ومفيش أي نجاح كاذب: التحذيرات ومتغيرات البيئة الناقصة بتظهر
            باللي رجع من السيرفر.
          </p>
        </>
      ) : null}

      {/* ═══ نافذة تأكيد تثبيت كتالوج ═══ */}
      <Dialog open={confirmEntry !== null} onOpenChange={(o) => { if (!o) setConfirmEntry(null); }}>
        <DialogContent
          showCloseButton={false}
          className="gap-3 rounded-2xl border-sl-line bg-sl-surface p-4 text-sl-ink sm:max-w-lg sm:p-5"
        >
          <DialogHeader className="text-start">
            <div className="flex items-start justify-between gap-2">
              <DialogTitle className="text-base font-extrabold text-sl-ink">
                {confirmEntry?.update_available ? "ترقية" : "تثبيت"} «{confirmEntry?.name}» من الكتالوج؟
              </DialogTitle>
              <button
                type="button"
                onClick={() => setConfirmEntry(null)}
                aria-label="إغلاق نافذة التأكيد"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <DialogDescription className="text-xs leading-5 text-sl-dim">
              {confirmEntry?.capability_summary || confirmEntry?.description || "إضافة من كتالوج هيرمس المنسّق."}
            </DialogDescription>
          </DialogHeader>

          {confirmEnv.length ? (
            <div className="flex flex-col gap-1.5">
              <p className="text-xs font-bold text-amber-300">محتاجة متغيرات البيئة دي:</p>
              <div className="flex flex-wrap gap-1.5">
                {confirmEnv.map((k) => (
                  <code key={k} dir="ltr" className="rounded-md bg-black/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">{k}</code>
                ))}
              </div>
            </div>
          ) : null}

          <p className="text-[11px] leading-5 text-sl-dim">
            التثبيت بيتم غير مفعّل (<span dir="ltr" className="font-mono">enable=false</span>) — فعّلها من
            قايمة الإضافات المثبتة بعد التثبيت
            {confirmEntry?.update_available ? "، والترقية بتستبدل النسخة الحالية (force)" : ""}.
          </p>

          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" onClick={() => setConfirmEntry(null)}>
              إلغاء
            </Button>
            <Button
              size="sm"
              disabled={confirmBusy}
              onClick={() => { if (confirmEntry) void installCatalogEntry(confirmEntry); }}
              className="gap-1.5"
            >
              {confirmBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              {confirmEntry?.update_available ? "ترقية" : "تثبيت"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageFrame>
  );
}
