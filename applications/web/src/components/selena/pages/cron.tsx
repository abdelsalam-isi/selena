// ═══════════════════════════════════════════════════════════════════
// صفحة المهام المجدولة (⏰) — FULL DEEP PARITY مع CronPage بتاعة هرمس
// (PARITY-BATCH4 / Task 2-a). كل حاجة عبر platform.call (أدمن) — غير
// الأدمن بياخد 403 من هرمس نفسه. المسارات الحقيقية:
//   GET    /api/cron/jobs?profile={all|name}           قايمة المهام
//   GET    /api/cron/jobs/{id}?profile=                تفاصيل مهمة (للتعديل)
//   GET    /api/cron/jobs/{id}/runs?profile=&limit=20  سجل التشغيلات
//   POST   /api/cron/jobs?profile=                     إنشاء (نموذج كامل)
//   PUT    /api/cron/jobs/{id}?profile= {updates}      تعديل
//   POST   /api/cron/jobs/{id}/pause|resume|trigger    أفعال (409 = شغالة)
//   DELETE /api/cron/jobs/{id}?profile=                حذف
//   GET    /api/cron/delivery-targets?profile=         أهداف التسليم (local + قنوات)
//   GET    /api/cron/blueprints · POST …/instantiate   القوالب
//   GET    /api/profiles · /api/skills?limit=300 · /api/model/options
// المعاينة (سندبوكس): بشارة معلنة + حالات صادقة — ممنوع أي نجاح وهمي.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  ChevronDown,
  Clock,
  Loader2,
  Pencil,
  Plus,
  Power,
  Search,
  Sparkles,
  Timer,
  Trash2,
  TriangleAlert,
  Zap,
} from "lucide-react";
import {
  DataRow,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

// ─── الأنواع (شكل هرمس الحقيقي: web_routers/cron.py) ───────────────
interface HermesCronSchedule {
  kind?: string | null;
  expr?: string | null;
  run_at?: string | null;
  display?: string | null;
}

interface HermesCronJob {
  id: string;
  name?: string | null;
  prompt?: string | null;
  schedule?: HermesCronSchedule | null;
  schedule_display?: string | null;
  enabled: boolean;
  state?: string | null;
  deliver?: string | null;
  model?: string | null;
  provider?: string | null;
  last_run_at?: string | null;
  next_run_at?: string | null;
  last_status?: string | null;
  last_error?: string | null;
  last_delivery_error?: string | null;
  last_fire_error?: { at?: string | null; detail?: string | null } | null;
  no_agent?: boolean | null;
  script?: string | null;
  repeat?: { times?: number | null; completed?: number | null } | null;
  skills?: string[] | null;
  enabled_toolsets?: string[] | null;
  // V36-6d: مهمة كل بروفايل بترجع بحقل البروفايل بتاعها — الأفعال
  // لازم تمشي لنفس البروفايل وإلا هرمس بيدوّر في default ويرجع 404.
  profile?: string | null;
  profile_name?: string | null;
  // حقول التعديل الكامل (بتيجي من GET /api/cron/jobs/{id})
  workdir?: string | null;
  context_from?: string[] | null;
  base_url?: string | null;
}

interface CronDeliveryTarget {
  id: string;
  name: string;
  homeTargetSet: boolean;
  homeEnvVar: string | null;
}

interface SkillOption {
  name: string;
  description: string;
}

interface ModelProviderOption {
  slug: string;
  name: string;
  models: string[];
}

interface CronRunRow {
  id: string;
  title: string | null;
  isActive: boolean;
  archived: boolean;
  profile: string | null;
  startedAt: string | null;
  endedAt: string | null;
}

interface CronBlueprintField {
  name: string;
  label: string;
  type: string;
  required: boolean;
  defaultValue: string | number | boolean | null;
  options: string[];
  placeholder: string;
}

interface CronBlueprint {
  id: string;
  name: string;
  description: string;
  fields: CronBlueprintField[];
}

type BpValue = string | boolean;
type BpValues = Record<string, BpValue>;

type PlatformRunFn = ReturnType<typeof usePlatformAction>["run"];

// ─── أدوات ترويض الردود ───────────────────────────────────────────
function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const bool = (v: unknown): boolean => v === true;
function strArr(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => (typeof x === "string" ? x : "")).filter(Boolean);
}
function truncText(v: string, max: number): string {
  return v.length > max ? `${v.slice(0, max)}…` : v;
}

// ─── أدوات الوقت ──────────────────────────────────────────────────
function relTimeAr(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const diffSec = Math.round((t - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 2592000) return rtf.format(Math.round(diffSec / 86400), "day");
  return rtf.format(Math.round(diffSec / 2592000), "month");
}

function absTimeAr(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" });
}

// ─── ترويض صفوف المهام ────────────────────────────────────────────
function normJobRow(payload: unknown): HermesCronJob | null {
  const o = asRecord(payload);
  if (!o) return null;
  const id = str(o.id) || str(o.job_id);
  if (!id || id === "unknown") return null;
  const sched = asRecord(o.schedule);
  const fireErr = asRecord(o.last_fire_error);
  const repeat = asRecord(o.repeat);
  const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    id,
    name: str(o.name) || null,
    prompt: str(o.prompt) || null,
    schedule: sched
      ? {
          kind: str(sched.kind) || null,
          expr: str(sched.expr) || null,
          run_at: str(sched.run_at) || null,
          display: str(sched.display) || null,
        }
      : null,
    schedule_display: str(o.schedule_display) || null,
    enabled: o.enabled !== false,
    state: str(o.state) || null,
    deliver: str(o.deliver) || null,
    model: str(o.model) || null,
    provider: str(o.provider) || null,
    last_run_at: str(o.last_run_at) || null,
    next_run_at: str(o.next_run_at) || null,
    last_status: str(o.last_status) || null,
    last_error: str(o.last_error) || null,
    last_delivery_error: str(o.last_delivery_error) || null,
    last_fire_error: fireErr ? { at: str(fireErr.at) || null, detail: str(fireErr.detail) || null } : null,
    no_agent: bool(o.no_agent),
    script: str(o.script) || null,
    repeat: repeat ? { times: num(repeat.times), completed: num(repeat.completed) } : null,
    skills: strArr(o.skills),
    enabled_toolsets: strArr(o.enabled_toolsets),
    profile: str(o.profile) || null,
    profile_name: str(o.profile_name) || null,
    workdir: str(o.workdir) || null,
    context_from: strArr(o.context_from),
    base_url: str(o.base_url) || null,
  };
}

function normJobs(payload: unknown): HermesCronJob[] {
  const arr = Array.isArray(payload) ? payload : null;
  if (!arr) return [];
  const byId = new Map<string, HermesCronJob>();
  const out: HermesCronJob[] = [];
  for (const row of arr) {
    const j = normJobRow(row);
    if (!j) continue;
    if (byId.has(j.id)) continue; // فاكتف فاتح profile=all — هرمس بيفضل نسخة default
    byId.set(j.id, j);
    out.push(j);
  }
  return out;
}

function normProfiles(payload: unknown): string[] {
  const arr = Array.isArray(payload) ? payload : asRecord(payload)?.profiles;
  if (!Array.isArray(arr)) return [];
  const names = arr
    .map((p) => str(asRecord(p)?.name))
    .filter(Boolean);
  return Array.from(new Set(names));
}

function normTargets(payload: unknown): CronDeliveryTarget[] {
  const arr = asRecord(payload)?.targets;
  if (!Array.isArray(arr)) return [];
  const out: CronDeliveryTarget[] = [];
  for (const t of arr) {
    const o = asRecord(t);
    if (!o) continue;
    const id = str(o.id);
    if (!id) continue;
    out.push({
      id,
      name: str(o.name) || id,
      homeTargetSet: o.home_target_set !== false,
      homeEnvVar: str(o.home_env_var) || null,
    });
  }
  return out;
}

function normSkills(payload: unknown): SkillOption[] {
  const arr = Array.isArray(payload) ? payload : asRecord(payload)?.skills;
  if (!Array.isArray(arr)) return [];
  return arr
    .map((s) => {
      const o = asRecord(s);
      const name = str(o?.name);
      if (!name) return null;
      return { name, description: str(o?.description) } satisfies SkillOption;
    })
    .filter((s): s is SkillOption => s !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function normProviders(payload: unknown): ModelProviderOption[] {
  const arr = asRecord(payload)?.providers;
  if (!Array.isArray(arr)) return [];
  const out: ModelProviderOption[] = [];
  for (const p of arr) {
    const o = asRecord(p);
    if (!o || o.authenticated === false) continue; // المزودين المتوصّلين بس
    const slug = str(o.slug);
    const models = Array.isArray(o.models) ? strArr(o.models) : [];
    if (!slug || models.length === 0) continue;
    out.push({ slug, name: str(o.name) || slug, models });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function normRuns(payload: unknown): CronRunRow[] {
  const arr = asRecord(payload)?.runs;
  if (!Array.isArray(arr)) return [];
  return arr
    .map((r) => {
      const o = asRecord(r);
      const id = str(o?.id);
      if (!id) return null;
      return {
        id,
        title: str(o?.title) || null,
        isActive: bool(o?.is_active),
        archived: bool(o?.archived),
        profile: str(o?.profile) || null,
        startedAt: str(o?.started_at) || null,
        endedAt: str(o?.ended_at) || null,
      } satisfies CronRunRow;
    })
    .filter((r): r is CronRunRow => r !== null);
}

function normBlueprints(payload: unknown): CronBlueprint[] {
  const arr = asRecord(payload)?.blueprints;
  if (!Array.isArray(arr)) return [];
  const out: CronBlueprint[] = [];
  for (const b of arr) {
    const o = asRecord(b);
    if (!o) continue;
    const id = str(o.id);
    if (!id) continue;
    const fields: CronBlueprintField[] = (Array.isArray(o.fields) ? o.fields : [])
      .map((fr) => {
        const fo = asRecord(fr);
        const name = str(fo?.name);
        if (!fo || !name) return null;
        return {
          name,
          label: str(fo.label) || name,
          type: str(fo.type) || "text",
          required: fo.required === true,
          defaultValue:
            typeof fo.default === "string" || typeof fo.default === "number" || typeof fo.default === "boolean"
              ? fo.default
              : null,
          options: Array.isArray(fo.options) ? strArr(fo.options) : [],
          placeholder: str(fo.placeholder),
        } satisfies CronBlueprintField;
      })
      .filter((f): f is CronBlueprintField => f !== null);
    out.push({ id, name: str(o.name) || id, description: str(o.description), fields });
  }
  return out;
}

// ─── عناصر عرض مشتركة ─────────────────────────────────────────────
const CHIP_CLS = "rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-sl-dim";
const INPUT_CLS =
  "rounded-xl border border-sl-line bg-black/30 px-3 py-2.5 text-sm text-sl-ink outline-none transition-colors focus:border-violet-400/50";
const LABEL_CLS = "text-xs font-semibold text-sl-dim";

/** حالة المهمة نفسها (مجدولة/متوقفة/مكتملة) — منفصلة عن شارة آخر تشغيل */
function StateBadge({ state }: { state: string }) {
  const map: Record<string, { ar: string; cls: string }> = {
    scheduled: { ar: "مجدولة", cls: "bg-emerald-400/15 text-emerald-300" },
    enabled: { ar: "مفعّلة", cls: "bg-emerald-400/15 text-emerald-300" },
    paused: { ar: "متوقفة مؤقتًا", cls: "bg-amber-400/15 text-amber-300" },
    completed: { ar: "مكتملة", cls: "bg-violet-400/15 text-violet-300" },
    disabled: { ar: "معطّلة", cls: "bg-white/10 text-sl-dim" },
    error: { ar: "حالة خطأ", cls: "bg-red-400/15 text-red-300" },
  };
  const hit = map[state.toLowerCase()];
  return (
    <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", hit ? hit.cls : "bg-white/10 text-sl-dim")}>
      {hit ? hit.ar : state || "—"}
    </span>
  );
}

/** شارة حالة آخر تشغيل (نجح/فشل/جارٍ…) */
function JobBadge({ status }: { status: string }) {
  const s = status.toLowerCase();
  const map = s.includes("ok") || s.includes("done") || s.includes("success")
    ? { ar: "نجح", cls: "bg-emerald-400/15 text-emerald-300" }
    : s.includes("fail") || s.includes("error")
      ? { ar: "فشل", cls: "bg-red-400/15 text-red-300" }
      : s.includes("run")
        ? { ar: "جارٍ", cls: "bg-violet-400/15 text-violet-300" }
        : s.includes("pause") || s.includes("park") || s.includes("wait")
          ? { ar: "متوقف", cls: "bg-amber-400/15 text-amber-300" }
          : s.includes("skip")
            ? { ar: "تخطّي", cls: "bg-white/10 text-sl-dim" }
            : { ar: s || "—", cls: "bg-white/10 text-sl-dim" };
  return <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", map.cls)}>{map.ar}</span>;
}

// ─── حسابات الحالة/الصحة ──────────────────────────────────────────
function jobState(j: HermesCronJob): string {
  return str(j.state) || (j.enabled === false ? "disabled" : "scheduled");
}

function jobProfileOf(j: HermesCronJob | null | undefined): string {
  return str(j?.profile) || str(j?.profile_name) || "default";
}

function jobMode(j: HermesCronJob): "agent" | "script" | "script+agent" {
  if (j.no_agent === true) return "script";
  if (str(j.script)) return "script+agent";
  return "agent";
}

function repeatDisplay(j: HermesCronJob): string {
  const r = j.repeat;
  if (!r || r.times == null) return "دائم";
  const completed = r.completed ?? 0;
  return completed > 0 ? `${completed}/${r.times}` : `${r.times}×`;
}

function modelDisplay(j: HermesCronJob): string {
  const provider = str(j.provider);
  const model = str(j.model);
  if (provider && model) return `${provider}/${model}`;
  return model || provider;
}

function scheduleExpr(j: HermesCronJob): string {
  return str(j.schedule?.expr) || str(j.schedule_display) || "—";
}

function scheduleText(j: HermesCronJob): string {
  return str(j.schedule_display) || str(j.schedule?.display) || str(j.schedule?.expr) || "—";
}

/** بالميلي ثانية لو الموعد القادم فات فعليًا (المهمة مفعّلة ومجدولة) */
function overdueMs(j: HermesCronJob): number | null {
  if (!j.enabled) return null;
  const st = jobState(j);
  if (st === "paused" || st === "completed") return null;
  const next = str(j.next_run_at);
  if (!next) return null;
  const t = new Date(next).getTime();
  if (Number.isNaN(t)) return null;
  const diff = Date.now() - t;
  return diff > 0 ? diff : null;
}

/** تقدير تقريبي لأصغر فاصل بين تشغيلتين (للجدولة البسيطة) */
function estimateIntervalMs(j: HermesCronJob): number {
  const kind = str(j.schedule?.kind).toLowerCase();
  const expr = str(j.schedule?.expr).trim();
  if (kind === "interval" || /^@?every\b/i.test(expr)) {
    const m = /^@?every\s+(\d+)\s*(s|m|h|d|w)?/i.exec(expr);
    if (m) {
      const n = Number(m[1]);
      const unit = (m[2] ?? "m").toLowerCase();
      const mult =
        unit === "s" ? 1_000 : unit === "h" ? 3_600_000 : unit === "d" ? 86_400_000 : unit === "w" ? 604_800_000 : 60_000;
      return n > 0 ? n * mult : 3_600_000;
    }
    return 3_600_000;
  }
  if (kind === "once") return 0;
  const parts = expr.split(/\s+/).filter(Boolean);
  if (parts.length >= 5) {
    const [min, hour] = parts;
    if (min === "*") return 60_000;
    const stepM = /^\*\/(\d+)$/.exec(min);
    if (stepM) return Math.max(60_000, Number(stepM[1]) * 60_000);
    if (hour === "*") return 3_600_000;
    const stepH = /^\*\/(\d+)$/.exec(hour);
    if (stepH) return Math.max(3_600_000, Number(stepH[1]) * 3_600_000);
    return 86_400_000; // وقت ثابت يوميًا أو أبعد
  }
  if (/^@(daily|midnight)$/i.test(expr)) return 86_400_000;
  if (/^@(weekly|monthly|yearly)$/i.test(expr)) return 604_800_000;
  if (/^@hourly$/i.test(expr)) return 3_600_000;
  return 86_400_000;
}

/**
 * إشارة صحة المجدول: كل المهام المفعّلة مواعيدها القادمة في الماضي
 * وأقدمها فاتت بأكثر من ضعف أكبر فاصل مجدول → المجدول شكله واقف.
 */
function schedulerStaleAgeMs(jobs: HermesCronJob[]): number | null {
  const enabled = jobs.filter((j) => {
    if (!j.enabled || !str(j.next_run_at)) return false;
    const st = jobState(j);
    return st !== "paused" && st !== "completed";
  });
  if (enabled.length === 0) return null;
  const now = Date.now();
  const overdues: number[] = [];
  for (const j of enabled) {
    const t = new Date(str(j.next_run_at)).getTime();
    if (Number.isNaN(t)) continue;
    if (t >= now) return null; // فيه موعد قادم → المجدول عايش
    overdues.push(now - t);
  }
  if (overdues.length === 0) return null;
  const intervals = enabled.map(estimateIntervalMs).filter((n) => n > 0);
  const maxInterval = intervals.length ? Math.max(...intervals) : 3_600_000;
  const minOverdue = Math.min(...overdues);
  if (minOverdue <= 2 * maxInterval) return null;
  return Math.max(...overdues);
}

// ─── نموذج المهمة (إنشاء/تعديل) ───────────────────────────────────
const SCHEDULE_PRESETS: { ar: string; expr: string }[] = [
  { ar: "كل ساعة", expr: "0 * * * *" },
  { ar: "كل ٦ ساعات", expr: "0 */6 * * *" },
  { ar: "كل يوم ٩ ص", expr: "0 9 * * *" },
  { ar: "كل يوم ٣ الفجر", expr: "0 3 * * *" },
  { ar: "كل اثنين ١٠ ص", expr: "0 10 * * 1" },
];

const INTERVAL_PRESETS = ["30m", "1h", "6h", "12h", "1d"];

type SchedMode = "preset" | "cron" | "interval" | "once";

interface JobFormState {
  profile: string;
  name: string;
  prompt: string;
  schedMode: SchedMode;
  preset: string;
  cron: string;
  interval: string;
  once: string;
  deliver: string;
  provider: string;
  model: string;
  skills: string[];
  noAgent: boolean;
  script: string;
  workdir: string;
  contextFrom: string;
  baseUrl: string;
  toolsetsCsv: string;
}

const LOCAL_TARGET: CronDeliveryTarget = { id: "local", name: "Local", homeTargetSet: true, homeEnvVar: null };

function emptyForm(profile: string): JobFormState {
  return {
    profile,
    name: "",
    prompt: "",
    schedMode: "preset",
    preset: SCHEDULE_PRESETS[0].expr,
    cron: "",
    interval: "30m",
    once: "",
    deliver: "local",
    provider: "",
    model: "",
    skills: [],
    noAgent: false,
    script: "",
    workdir: "",
    contextFrom: "",
    baseUrl: "",
    toolsetsCsv: "",
  };
}

function parseIntervalExpr(expr: string): string {
  const m = /^@?every\s+(.+)$/i.exec(expr.trim());
  return m ? m[1].trim() : expr.trim();
}

function parseOnceValue(j: HermesCronJob): string {
  const runAt = str(j.schedule?.run_at);
  if (runAt) return runAt.slice(0, 16);
  const m = /^@?once\s+(.+)$/i.exec(str(j.schedule?.expr).trim());
  return m ? m[1].trim().slice(0, 16) : "";
}

function formFromJob(j: HermesCronJob): JobFormState {
  const kind = str(j.schedule?.kind).toLowerCase();
  const expr = str(j.schedule?.expr);
  const presetHit = SCHEDULE_PRESETS.find((p) => p.expr === expr);
  let schedMode: SchedMode = "cron";
  let preset = SCHEDULE_PRESETS[0].expr;
  let cron = expr;
  let interval = "30m";
  let once = "";
  if (kind === "interval") {
    schedMode = "interval";
    interval = parseIntervalExpr(expr) || "30m";
  } else if (kind === "once" || /^@?once\b/i.test(expr)) {
    schedMode = "once";
    once = parseOnceValue(j);
  } else if (presetHit) {
    schedMode = "preset";
    preset = presetHit.expr;
  } else if (!expr) {
    schedMode = "preset";
  }
  return {
    profile: jobProfileOf(j),
    name: str(j.name),
    prompt: str(j.prompt),
    schedMode,
    preset,
    cron,
    interval,
    once,
    deliver: str(j.deliver) || "local",
    provider: str(j.provider),
    model: str(j.model),
    skills: strArr(j.skills),
    noAgent: j.no_agent === true,
    script: str(j.script),
    workdir: str(j.workdir),
    contextFrom: strArr(j.context_from).join("\n"),
    baseUrl: str(j.base_url),
    toolsetsCsv: strArr(j.enabled_toolsets).join(", "),
  };
}

function buildSchedule(f: JobFormState): string {
  switch (f.schedMode) {
    case "preset":
      return f.preset;
    case "cron":
      return f.cron.trim();
    case "interval":
      return f.interval.trim() ? `@every ${f.interval.trim()}` : "";
    case "once":
      if (!f.once.trim()) return "";
      return `@once ${f.once.trim()}${f.once.trim().length === 16 ? ":00" : ""}`;
  }
}

function buildPayload(f: JobFormState): Record<string, unknown> {
  return {
    name: f.name.trim(),
    prompt: f.prompt.trim(),
    schedule: buildSchedule(f),
    deliver: f.deliver || "local",
    skills: f.skills,
    no_agent: f.noAgent,
    script: f.script.trim(),
    provider: f.provider.trim(),
    model: f.model.trim(),
    workdir: f.workdir.trim(),
    base_url: f.baseUrl.trim(),
    context_from: f.contextFrom
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
    enabled_toolsets: f.toolsetsCsv
      .split(/[,،\n]/)
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

function validateForm(f: JobFormState): string | null {
  if (f.schedMode === "interval" && !f.interval.trim()) return "فاصل التكرار مطلوب (مثال: 30m)";
  if (f.schedMode === "once" && !f.once.trim()) return "وقت التشغيل للمرة الواحدة مطلوب";
  if (!buildSchedule(f)) return "تعبير الجدولة مطلوب";
  if (f.noAgent && !f.script.trim()) return "السكربت مطلوب للمهام بلا وكيل";
  const hasContent = f.prompt.trim() || f.script.trim() || f.skills.length > 0;
  if (!f.noAgent && !hasContent) return "الأمر/البرومبت مطلوب (أو سكربت/مهارات)";
  return null;
}

// ─── موارد النموذج (تسليم/مهارات/موديلات) ─────────────────────────
function useCronFormResources(profile: string) {
  const targetsQ = usePlatformData<unknown>(
    "dashboard",
    `/api/cron/delivery-targets?profile=${encodeURIComponent(profile)}`,
    "GET"
  );
  const skillsQ = usePlatformData<unknown>(
    "dashboard",
    `/api/skills?limit=300&profile=${encodeURIComponent(profile)}`,
    "GET"
  );
  const modelsQ = usePlatformData<unknown>("dashboard", "/api/model/options?include_unconfigured=1", "GET");
  const targets = useMemo(() => {
    const t = normTargets(targetsQ.data);
    return t.length ? t : [LOCAL_TARGET];
  }, [targetsQ.data]);
  const skills = useMemo(() => normSkills(skillsQ.data), [skillsQ.data]);
  const providers = useMemo(() => normProviders(modelsQ.data), [modelsQ.data]);
  return {
    targets,
    skills,
    providers,
    loading: targetsQ.loading || skillsQ.loading || modelsQ.loading,
  };
}

// ─── منتقي أسماء (مهارات) بصندوق بحث ─────────────────────────────
function NamePicker({
  available,
  selected,
  onChange,
  emptyLabel,
  searchLabel,
}: {
  available: SkillOption[];
  selected: string[];
  onChange: (names: string[]) => void;
  emptyLabel: string;
  searchLabel: string;
}) {
  const [q, setQ] = useState("");
  const names = new Set(available.map((a) => a.name));
  const orphaned = selected.filter((s) => !names.has(s));
  const all = [...orphaned.map((name) => ({ name, description: "" })), ...available];
  const needle = q.trim().toLowerCase();
  const filtered = needle ? all.filter((a) => a.name.toLowerCase().includes(needle)) : all;

  const toggle = (name: string, checked: boolean) => {
    if (checked) onChange([...selected, name]);
    else onChange(selected.filter((s) => s !== name));
  };

  if (all.length === 0) {
    return <p className="text-xs leading-6 text-sl-dim">{emptyLabel}</p>;
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search
          className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sl-dim"
          aria-hidden="true"
        />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label={searchLabel}
          placeholder={searchLabel}
          className={cn(INPUT_CLS, "ps-9 text-xs")}
        />
      </div>
      <div className="slim-scroll max-h-36 overflow-y-auto rounded-xl border border-sl-line bg-black/20 p-1">
        {filtered.map((item) => (
          <label
            key={item.name}
            className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-white/5"
            title={item.description || item.name}
          >
            <input
              type="checkbox"
              className="accent-violet-400"
              checked={selected.includes(item.name)}
              onChange={(e) => toggle(item.name, e.target.checked)}
            />
            <span dir="ltr" className="truncate font-mono text-sl-ink">
              {item.name}
            </span>
          </label>
        ))}
        {filtered.length === 0 ? <p className="px-2 py-1.5 text-xs text-sl-dim">مفيش اسم مطابق.</p> : null}
      </div>
      {selected.length > 0 ? (
        <p className="text-[11px] font-bold text-violet-300">اتختار {selected.length} اسم</p>
      ) : null}
    </div>
  );
}

// ─── جسم النموذج المشترك (إنشاء/تعديل) ────────────────────────────
function JobFormBody({
  form,
  setForm,
  createMode,
  profiles,
  targets,
  skills,
  providers,
}: {
  form: JobFormState;
  setForm: (f: JobFormState) => void;
  createMode: boolean;
  profiles: string[];
  targets: CronDeliveryTarget[];
  skills: SkillOption[];
  providers: ModelProviderOption[];
}) {
  const [advOpen, setAdvOpen] = useState(false);
  const advVisible = advOpen || form.noAgent;
  const upd = <K extends keyof JobFormState>(key: K, value: JobFormState[K]) => setForm({ ...form, [key]: value });

  const deliverOptions = useMemo(() => {
    const opts = targets.map((t) => ({
      value: t.id,
      label: t.id === "local" ? "local — تسجيل محلي فقط" : `${t.name} (${t.id})`,
    }));
    if (form.deliver && !opts.some((o) => o.value === form.deliver)) {
      opts.push({ value: form.deliver, label: `${form.deliver} (هدف حالي)` });
    }
    return opts;
  }, [targets, form.deliver]);

  const selectedTarget = targets.find((t) => t.id === form.deliver);
  const providerModels = providers.find((p) => p.slug === form.provider)?.models ?? [];
  const onlyLocal = targets.every((t) => t.id === "local");

  return (
    <div className="flex flex-col gap-3">
      {/* البروفايل */}
      {createMode ? (
        <label className="flex flex-col gap-1.5">
          <span className={LABEL_CLS}>البروفايل اللي هتتسجل فيه المهمة</span>
          <select
            value={form.profile}
            onChange={(e) => upd("profile", e.target.value)}
            aria-label="بروفايل الهدف"
            className={INPUT_CLS}
          >
            {(profiles.length ? profiles : ["default"]).map((p) => (
              <option key={p} value={p} className="bg-sl-surface">
                {p}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="text-[11px] font-semibold text-sl-dim">
          البروفايل المالك: <span dir="ltr" className="font-mono text-sl-ink">{form.profile}</span>
        </p>
      )}

      {/* الاسم + البرومبت */}
      <label className="flex flex-col gap-1.5">
        <span className={LABEL_CLS}>اسم المهمة (اختياري)</span>
        <input
          value={form.name}
          onChange={(e) => upd("name", e.target.value)}
          dir="ltr"
          maxLength={80}
          placeholder="daily_summary"
          className={cn(INPUT_CLS, "font-mono")}
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className={LABEL_CLS}>الأمر/البرومبت اللي بتنفذه المهمة</span>
        <textarea
          value={form.prompt}
          onChange={(e) => upd("prompt", e.target.value)}
          rows={3}
          maxLength={4000}
          placeholder="لخص أخبار اليوم وابعتها على قناة المالك"
          className="resize-y rounded-xl border border-sl-line bg-black/30 px-3 py-2.5 text-sm leading-6 text-sl-ink outline-none transition-colors focus:border-violet-400/50"
        />
      </label>

      {/* الجدولة — cron / فاصل / مرة واحدة */}
      <div className="flex flex-col gap-2 rounded-xl border border-sl-line bg-black/20 p-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="نوع الجدولة">
          {(
            [
              ["preset", "قوالب جاهزة"],
              ["cron", "تعبير cron"],
              ["interval", "فاصل زمني"],
              ["once", "مرة واحدة"],
            ] as [SchedMode, string][]
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => upd("schedMode", mode)}
              aria-pressed={form.schedMode === mode}
              className={cn(
                "rounded-full px-3 py-1 text-[11px] font-bold transition-colors",
                form.schedMode === mode
                  ? "bg-violet-400/20 text-violet-200"
                  : "bg-white/5 text-sl-dim hover:bg-white/10"
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {form.schedMode === "preset" ? (
          <select
            value={form.preset}
            onChange={(e) => upd("preset", e.target.value)}
            aria-label="قالب الجدولة"
            className={INPUT_CLS}
          >
            {SCHEDULE_PRESETS.map((p) => (
              <option key={p.expr} value={p.expr} className="bg-sl-surface">
                {p.ar} — {p.expr}
              </option>
            ))}
          </select>
        ) : form.schedMode === "cron" ? (
          <input
            value={form.cron}
            onChange={(e) => upd("cron", e.target.value)}
            dir="ltr"
            placeholder="0 9 * * 1"
            className={cn(INPUT_CLS, "font-mono text-emerald-200")}
          />
        ) : form.schedMode === "interval" ? (
          <div className="flex flex-col gap-1.5">
            <input
              value={form.interval}
              onChange={(e) => upd("interval", e.target.value)}
              dir="ltr"
              placeholder="30m"
              className={cn(INPUT_CLS, "font-mono text-emerald-200")}
            />
            <div className="flex flex-wrap gap-1.5">
              {INTERVAL_PRESETS.map((iv) => (
                <button
                  key={iv}
                  type="button"
                  onClick={() => upd("interval", iv)}
                  dir="ltr"
                  className={cn(
                    "rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold transition-colors",
                    form.interval === iv ? "bg-emerald-400/20 text-emerald-200" : "bg-white/5 text-sl-dim hover:bg-white/10"
                  )}
                >
                  @every {iv}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <input
            type="datetime-local"
            value={form.once}
            onChange={(e) => upd("once", e.target.value)}
            dir="ltr"
            aria-label="وقت التشغيل مرة واحدة"
            className={cn(INPUT_CLS, "font-mono text-emerald-200")}
          />
        )}
      </div>

      {/* التسليم */}
      <label className="flex flex-col gap-1.5">
        <span className={LABEL_CLS}>هدف التسليم</span>
        <select
          value={form.deliver}
          onChange={(e) => upd("deliver", e.target.value)}
          aria-label="هدف التسليم"
          className={INPUT_CLS}
        >
          {deliverOptions.map((o) => (
            <option key={o.value} value={o.value} className="bg-sl-surface">
              {o.label}
            </option>
          ))}
        </select>
        {selectedTarget && !selectedTarget.homeTargetSet ? (
          <span className="text-[11px] font-bold leading-5 text-amber-300">
            لازم تحدد قناة رئيسية الأول للمزود ده{selectedTarget.homeEnvVar ? ` (${selectedTarget.homeEnvVar})` : ""} —
            التسليم عليه مش هيوصل لحد ما تحددها.
          </span>
        ) : null}
        {onlyLocal ? (
          <span className="text-[11px] leading-5 text-sl-dim">
            مفيش منصات مراسلة متوصلة — بس التسجيل المحلي. وصّل قناة من صفحة القنوات عشان يوصلك التقرير.
          </span>
        ) : null}
      </label>

      {/* المهارات */}
      <div className="flex flex-col gap-1.5">
        <span className={LABEL_CLS}>المهارات (اختياري — بتتحمّل قبل البرومبت)</span>
        <NamePicker
          available={skills}
          selected={form.skills}
          onChange={(v) => upd("skills", v)}
          emptyLabel="مفيش مهارات مثبتة في البروفايل ده."
          searchLabel="ابحث في المهارات"
        />
      </div>

      {/* الموديل والمزود */}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className={LABEL_CLS}>المزود (اختياري — افتراضي هرمس لو فاضي)</span>
          <select
            value={form.provider}
            onChange={(e) => setForm({ ...form, provider: e.target.value, model: "" })}
            aria-label="المزود"
            className={INPUT_CLS}
          >
            <option value="" className="bg-sl-surface">الافتراضي</option>
            {providers.map((p) => (
              <option key={p.slug} value={p.slug} className="bg-sl-surface">
                {p.name}
              </option>
            ))}
            {form.provider && !providers.some((p) => p.slug === form.provider) ? (
              <option value={form.provider} className="bg-sl-surface">
                {form.provider} (حالي)
              </option>
            ) : null}
          </select>
        </label>
        <div className="flex flex-col gap-1.5">
          <span className={LABEL_CLS}>الموديل (اختياري — معرّف حر)</span>
          <input
            value={form.model}
            onChange={(e) => upd("model", e.target.value)}
            dir="ltr"
            placeholder="nemotron-nano"
            className={cn(INPUT_CLS, "font-mono")}
          />
          {providerModels.length > 0 ? (
            <select
              value={providerModels.includes(form.model) ? form.model : ""}
              onChange={(e) => e.target.value && upd("model", e.target.value)}
              aria-label="اختيار سريع من موديلات المزود"
              className={cn(INPUT_CLS, "py-1.5 text-xs")}
            >
              <option value="" className="bg-sl-surface">اختيار سريع من موديلات المزود…</option>
              {providerModels.map((m) => (
                <option key={m} value={m} className="bg-sl-surface">
                  {m}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      </div>

      {/* خيارات متقدمة */}
      <div className="rounded-xl border border-sl-line bg-black/20">
        <button
          type="button"
          onClick={() => setAdvOpen((v) => !v)}
          aria-expanded={advVisible}
          className="flex w-full items-center justify-between px-3 py-2.5 text-xs font-bold text-sl-dim transition-colors hover:text-sl-ink"
        >
          خيارات متقدمة (سكربت/مجلد/أدوات)
          <ChevronDown className={cn("h-4 w-4 transition-transform", advVisible && "rotate-180")} aria-hidden="true" />
        </button>
        {advVisible ? (
          <div className="flex flex-col gap-3 border-t border-sl-line/60 p-3">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-sl-line bg-black/20 px-3 py-2.5">
              <label htmlFor="cron-no-agent" className="text-xs font-semibold text-sl-ink">
                سكربت بلا وكيل — شغّل السكربت وسلّم مخرجاته زي ما هي
              </label>
              <Switch
                id="cron-no-agent"
                checked={form.noAgent}
                onCheckedChange={(c) => upd("noAgent", c)}
                aria-label="وضع السكربت بلا وكيل"
              />
            </div>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL_CLS}>السكربت (مسار نسبي في scripts/ — مطلوب لو بلا وكيل)</span>
              <textarea
                value={form.script}
                onChange={(e) => upd("script", e.target.value)}
                dir="ltr"
                rows={2}
                placeholder="relative/path/in/scripts"
                className={cn(INPUT_CLS, "resize-y font-mono text-xs")}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className={LABEL_CLS}>مجلد الشغل (workdir)</span>
                <input
                  value={form.workdir}
                  onChange={(e) => upd("workdir", e.target.value)}
                  dir="ltr"
                  placeholder="/absolute/project/path"
                  className={cn(INPUT_CLS, "font-mono text-xs")}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={LABEL_CLS}>Base URL (تجاوز نقطة المزود)</span>
                <input
                  value={form.baseUrl}
                  onChange={(e) => upd("baseUrl", e.target.value)}
                  dir="ltr"
                  placeholder="https://api.example.com/v1"
                  className={cn(INPUT_CLS, "font-mono text-xs")}
                />
              </label>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL_CLS}>context_from — معرّفات مهام بيمدا السياق (واحد في كل سطر)</span>
              <textarea
                value={form.contextFrom}
                onChange={(e) => upd("contextFrom", e.target.value)}
                dir="ltr"
                rows={2}
                placeholder="job-id-per-line"
                className={cn(INPUT_CLS, "resize-y font-mono text-xs")}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL_CLS}>enabled_toolsets — أسماء الأدوات مفصولة بفواصل</span>
              <input
                value={form.toolsetsCsv}
                onChange={(e) => upd("toolsetsCsv", e.target.value)}
                dir="ltr"
                placeholder="files, web, shell"
                className={cn(INPUT_CLS, "font-mono text-xs")}
              />
            </label>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ─── مودال الإنشاء ────────────────────────────────────────────────
function CreateJobModal({
  initialProfile,
  profiles,
  onClose,
  onSubmit,
  submitting,
  submitError,
}: {
  initialProfile: string;
  profiles: string[];
  onClose: () => void;
  onSubmit: (form: JobFormState) => Promise<PlatformActionResult>;
  submitting: boolean;
  submitError: string | null;
}) {
  const [form, setForm] = useState<JobFormState>(() => emptyForm(initialProfile));
  const [formError, setFormError] = useState<string | null>(null);
  const { targets, skills, providers } = useCronFormResources(form.profile);

  const submit = () => {
    const err = validateForm(form);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    void onSubmit(form);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto rounded-2xl border-sl-line bg-sl-bg p-5 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-sl-ink">مهمة جديدة في مجدول هرمس</DialogTitle>
          <DialogDescription className="text-sl-dim">
            POST /api/cron/jobs?profile={form.profile} — بجدولة cron أو فاصل زمني أو مرة واحدة
          </DialogDescription>
        </DialogHeader>
        <JobFormBody
          form={form}
          setForm={setForm}
          createMode
          profiles={profiles}
          targets={targets}
          skills={skills}
          providers={providers}
        />
        {formError ? (
          <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200">
            {formError}
          </p>
        ) : null}
        {submitError ? (
          <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200">
            {submitError}
          </p>
        ) : null}
        <DialogFooter className="gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            إلغاء
          </Button>
          <Button size="sm" onClick={submit} disabled={submitting} className="gap-2">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
            إنشاء المهمة
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── مودال التعديل (بيستلم المهمة بتفاصيلها الكاملة من الصفحة) ──
function EditJobModal({
  job,
  detailPending,
  detailError,
  onClose,
  onSubmit,
  submitting,
  submitError,
}: {
  job: HermesCronJob;
  detailPending: boolean;
  detailError: string | null;
  onClose: () => void;
  onSubmit: (form: JobFormState) => Promise<PlatformActionResult>;
  submitting: boolean;
  submitError: string | null;
}) {
  const [form, setForm] = useState<JobFormState>(() => formFromJob(job));
  const [formError, setFormError] = useState<string | null>(null);
  const { targets, skills, providers } = useCronFormResources(form.profile);

  const submit = () => {
    const err = validateForm(form);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    void onSubmit(form);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto rounded-2xl border-sl-line bg-sl-bg p-5 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-sl-ink">تعديل المهمة</DialogTitle>
          <DialogDescription className="text-sl-dim">
            PUT /api/cron/jobs/{job.id}?profile={jobProfileOf(job)} — كل الحقول بتتحفظ زي ما هي في النموذج
          </DialogDescription>
        </DialogHeader>
        {/* تفاصيل كاملة (workdir/context_from/base_url مش في رد القائمة) —
            من غيرها الحفظ هيمسح القيم الموجودة بصدق غلط، فالزر مقفول لحد ما تجي */}
        {detailPending ? (
          <p className="flex items-center gap-2 text-xs font-bold text-sl-dim">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> بجيب تفاصيل المهمة الكاملة…
          </p>
        ) : null}
        {detailError ? (
          <p role="alert" className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs font-bold leading-5 text-amber-200">
            تعذر جيب التفاصيل الكاملة — احتفظ باللي ظاهر بحذر: {detailError}
          </p>
        ) : null}
        <JobFormBody
          form={form}
          setForm={setForm}
          createMode={false}
          profiles={[]}
          targets={targets}
          skills={skills}
          providers={providers}
        />
        {formError ? (
          <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200">
            {formError}
          </p>
        ) : null}
        {submitError ? (
          <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200">
            {submitError}
          </p>
        ) : null}
        <DialogFooter className="flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span dir="ltr" className="max-w-full truncate font-mono text-[11px] text-sl-dim" title={job.id}>
            {job.id}
          </span>
          <span className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              إلغاء
            </Button>
            <Button size="sm" onClick={submit} disabled={submitting || detailPending} className="gap-2">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Pencil className="h-4 w-4" aria-hidden="true" />}
              حفظ التعديلات
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── سجل التشغيلات (بتحميل كسول + كاش) ────────────────────────────
function RunsPanel({
  job,
  initialRuns,
  onLoaded,
}: {
  job: HermesCronJob;
  initialRuns: CronRunRow[] | null;
  onLoaded: (id: string, runs: CronRunRow[]) => void;
}) {
  const [allowFetch, setAllowFetch] = useState(initialRuns === null);
  const { data, loading, error, preview, refresh } = usePlatformData<unknown>(
    "dashboard",
    `/api/cron/jobs/${encodeURIComponent(job.id)}/runs?profile=${encodeURIComponent(jobProfileOf(job))}&limit=20`,
    "GET",
    undefined,
    allowFetch
  );
  const runs = useMemo<CronRunRow[]>(() => (data ? normRuns(data) : (initialRuns ?? [])), [data, initialRuns]);
  useEffect(() => {
    if (data) onLoaded(job.id, normRuns(data));
  }, [data, job.id, onLoaded]);

  return (
    <div className="mt-3 rounded-xl border border-sl-line/60 bg-black/20 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-extrabold text-sl-ink">سجل التشغيلات (آخر ٢٠ جلسة)</h3>
        <RefreshBtn
          onClick={() => {
            setAllowFetch(true);
            refresh();
          }}
          loading={loading && allowFetch}
        />
      </div>
      <PreviewNote show={preview} />
      {error ? (
        <p role="alert" className="text-[11px] font-bold leading-5 text-red-300">
          {error}
        </p>
      ) : loading && allowFetch && runs.length === 0 ? (
        <p className="flex items-center gap-2 text-[11px] font-bold text-sl-dim">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> بجيب السجل…
        </p>
      ) : runs.length === 0 ? (
        <p className="text-[11px] leading-5 text-sl-dim">لسه مفيش تشغيلات مسجلة للمهمة دي — كل جلسة تشغيل بتتسجل هنا.</p>
      ) : (
        <div className="slim-scroll max-h-56 overflow-y-auto">
          {runs.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-2 border-b border-sl-line/60 py-1.5 last:border-0">
              <span dir="auto" className="min-w-0 truncate text-[11px] font-semibold text-sl-ink">
                {r.title || r.id}
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {r.isActive ? (
                  <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">شغالة الآن</span>
                ) : null}
                {r.archived ? <span className={CHIP_CLS}>مؤرشفة</span> : null}
                <span className="text-[10px] text-sl-dim">{absTimeAr(r.startedAt)}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── كارت المهمة ──────────────────────────────────────────────────
function JobCard({
  job,
  busy,
  showProfileBadge,
  confirmDelete,
  runsOpen,
  runsInitial,
  onAct,
  onEdit,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
  onToggleRuns,
  onRunsLoaded,
}: {
  job: HermesCronJob;
  busy: boolean;
  showProfileBadge: boolean;
  confirmDelete: boolean;
  runsOpen: boolean;
  runsInitial: CronRunRow[] | null;
  onAct: (id: string, verb: "pause" | "resume" | "trigger") => void;
  onEdit: (job: HermesCronJob) => void;
  onRequestDelete: (id: string) => void;
  onConfirmDelete: (id: string) => void;
  onCancelDelete: () => void;
  onToggleRuns: (id: string) => void;
  onRunsLoaded: (id: string, runs: CronRunRow[]) => void;
}) {
  const on = job.enabled;
  const state = jobState(job);
  const lastStatus = str(job.last_status);
  const profile = jobProfileOf(job);
  const deliver = str(job.deliver);
  const model = modelDisplay(job);
  const skills = strArr(job.skills);
  const toolsets = strArr(job.enabled_toolsets);
  const mode = jobMode(job);
  const overdue = overdueMs(job);
  const title = str(job.name) || truncText(str(job.prompt) || str(job.script) || job.id, 60);
  const hasName = Boolean(str(job.name));

  return (
    <section
      aria-label={`مهمة ${title}`}
      className={cn(
        "rounded-2xl border bg-sl-surface p-4 transition-colors",
        on ? "border-sl-line hover:border-violet-400/30" : "border-sl-line/60 opacity-80"
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-sl-ink">
            <Timer className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            <span dir="auto" className="truncate">{title}</span>
          </h2>
          {hasName && job.prompt ? (
            <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-sl-dim">{job.prompt}</p>
          ) : null}
        </div>
        {/* مفتاح إيقاف/تشغيل حقيقي (pause/resume في هرمس) */}
        <button
          type="button"
          role="switch"
          aria-checked={on}
          disabled={busy}
          onClick={() => onAct(job.id, on ? "pause" : "resume")}
          title={on ? "إيقاف مؤقت (pause) في مجدول هرمس" : "تشغيل (resume) في مجدول هرمس"}
          className={cn(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-colors",
            on
              ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/20"
              : "border-sl-line bg-white/5 text-sl-dim hover:bg-white/10",
            busy && "opacity-50"
          )}
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Power className="h-5 w-5" aria-hidden="true" />}
        </button>
      </div>

      {/* الشارات: الحالة + آخر تشغيل + البروفايل + التسليم + الموديل + المهارات + الأدوات + الوضع */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <StateBadge state={state} />
        {lastStatus ? <JobBadge status={lastStatus} /> : null}
        {showProfileBadge ? (
          <span dir="ltr" title="البروفايل المالك للمهمة" className={cn(CHIP_CLS, "font-mono")}>
            {profile}
          </span>
        ) : null}
        {deliver && deliver !== "local" ? (
          <span dir="ltr" title="هدف التسليم" className={cn(CHIP_CLS, "font-mono")}>
            {deliver}
          </span>
        ) : null}
        {model ? (
          <span dir="ltr" title={`الموديل: ${model}`} className={cn(CHIP_CLS, "font-mono")}>
            {truncText(model, 34)}
          </span>
        ) : null}
        {skills.length > 0 ? (
          <span dir="ltr" title={skills.join(", ")} className={CHIP_CLS}>
            {skills.length === 1 ? truncText(skills[0], 22) : `${skills.length} مهارات`}
          </span>
        ) : null}
        {toolsets.length > 0 ? (
          <span dir="ltr" title={toolsets.join(", ")} className={CHIP_CLS}>
            {toolsets.length} أدوات
          </span>
        ) : null}
        {mode === "script" ? <span className={CHIP_CLS}>سكربت بلا وكيل</span> : null}
        {mode === "script+agent" ? <span className={CHIP_CLS}>سكربت+وكيل</span> : null}
      </div>

      {/* الجدولة + التكرار */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span dir="ltr" className="rounded-lg bg-black/40 px-2.5 py-1.5 font-mono text-xs font-bold text-emerald-200">
          {scheduleExpr(job)}
        </span>
        <span className={cn("text-[11px] font-bold", on ? "text-emerald-300" : "text-amber-300")}>{scheduleText(job)}</span>
        <span className="text-[11px] font-semibold text-sl-dim">تكرار: {repeatDisplay(job)}</span>
      </div>

      {/* الحالة والتوقيتات */}
      <div className="mt-2">
        <DataRow
          label="آخر تشغيل"
          value={<span className="tabular-nums">{relTimeAr(job.last_run_at)}</span>}
        />
        <DataRow
          label="التشغيل القادم"
          value={
            overdue !== null ? (
              <span className="flex items-center justify-end gap-1.5 font-bold text-amber-300">
                <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />
                متأخر عن الموعد — {relTimeAr(job.next_run_at)}
              </span>
            ) : (
              <span className="flex items-center justify-end gap-1.5 tabular-nums">
                <CalendarClock className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
                {relTimeAr(job.next_run_at)}
              </span>
            )
          }
        />
        {deliver ? (
          <DataRow label="التسليم" value={<span dir="ltr" className="font-mono text-xs">{deliver}</span>} />
        ) : null}
      </div>

      {/* صناديق الأخطاء الحقيقية */}
      {job.last_error ? (
        <p dir="auto" className="mt-2 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-[11px] leading-5 text-red-200 break-words">
          آخر خطأ: {job.last_error}
        </p>
      ) : null}
      {job.last_delivery_error ? (
        <p dir="auto" className="mt-2 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-[11px] leading-5 text-red-200 break-words">
          خطأ تسليم: {job.last_delivery_error}
        </p>
      ) : null}
      {job.last_fire_error?.detail ? (
        <p dir="auto" className="mt-2 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-[11px] leading-5 text-red-200 break-words">
          تفويت إطلاق مجدول ({absTimeAr(job.last_fire_error.at)}): {job.last_fire_error.detail}
        </p>
      ) : null}

      {/* الأزرار */}
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => onToggleRuns(job.id)}
          aria-expanded={runsOpen}
          className="gap-1.5"
        >
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", runsOpen && "rotate-180")} aria-hidden="true" />
          سجل التشغيلات
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => onAct(job.id, "trigger")} className="gap-1.5">
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          تشغيل الآن
        </Button>
        <Button variant="outline" size="sm" onClick={() => onEdit(job)} className="gap-1.5">
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          تعديل
        </Button>
        {confirmDelete ? (
          <span className="flex items-center gap-1.5">
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => onConfirmDelete(job.id)}>
              تأكيد الحذف
            </Button>
            <Button variant="ghost" size="sm" onClick={onCancelDelete}>
              إلغاء
            </Button>
          </span>
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => onRequestDelete(job.id)}
            className="gap-1.5 text-red-300 hover:border-red-400/40 hover:bg-red-400/10"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            حذف
          </Button>
        )}
      </div>

      {runsOpen ? <RunsPanel job={job} initialRuns={runsInitial} onLoaded={onRunsLoaded} /> : null}
    </section>
  );
}

// ─── القوالب (Blueprints) ─────────────────────────────────────────
function initialBpValues(bp: CronBlueprint): BpValues {
  const out: BpValues = {};
  for (const f of bp.fields) {
    const d = f.defaultValue;
    if (f.type === "boolean") {
      out[f.name] = d === true || d === "true" || d === 1;
    } else if (f.type === "select") {
      const s = d == null ? "" : String(d);
      out[f.name] = f.options.includes(s) ? s : (f.options[0] ?? "");
    } else {
      out[f.name] = d == null ? "" : String(d);
    }
  }
  return out;
}

function coerceBpValues(bp: CronBlueprint, values: BpValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of bp.fields) {
    const v = values[f.name];
    if (f.type === "boolean") {
      out[f.name] = v === true;
    } else if (f.type === "number") {
      const n = Number(v);
      out[f.name] = typeof v === "string" && v.trim() !== "" && Number.isFinite(n) ? n : (v ?? "");
    } else {
      out[f.name] = typeof v === "string" ? v.trim() : v;
    }
  }
  return out;
}

function BlueprintFormModal({
  blueprint,
  onClose,
  onSubmit,
  submitting,
  submitError,
}: {
  blueprint: CronBlueprint;
  onClose: () => void;
  onSubmit: (values: Record<string, unknown>) => Promise<PlatformActionResult>;
  submitting: boolean;
  submitError: string | null;
}) {
  const [values, setValues] = useState<BpValues>(() => initialBpValues(blueprint));
  const [formError, setFormError] = useState<string | null>(null);

  const submit = () => {
    for (const f of blueprint.fields) {
      if (!f.required) continue;
      const v = values[f.name];
      const empty = typeof v === "boolean" ? !v : !String(v ?? "").trim();
      if (empty) {
        setFormError(`الحقل «${f.label}» مطلوب`);
        return;
      }
    }
    setFormError(null);
    void onSubmit(coerceBpValues(blueprint, values));
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto rounded-2xl border-sl-line bg-sl-bg p-5 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sl-ink">إنشاء من قالب: {blueprint.name}</DialogTitle>
          <DialogDescription className="text-sl-dim">
            {blueprint.description || "املأ الحقول وهرمس هيبني المهمة المجدولة من القالب."}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {blueprint.fields.map((f) => {
            const v = values[f.name];
            if (f.type === "boolean") {
              return (
                <div
                  key={f.name}
                  className="flex items-center justify-between gap-3 rounded-xl border border-sl-line bg-black/20 px-3 py-2.5"
                >
                  <label htmlFor={`bp-${f.name}`} className="text-xs font-semibold text-sl-ink">
                    {f.label}
                    {f.required ? " *" : ""}
                  </label>
                  <Switch
                    id={`bp-${f.name}`}
                    checked={v === true}
                    onCheckedChange={(c) => setValues((prev) => ({ ...prev, [f.name]: c }))}
                    aria-label={f.label}
                  />
                </div>
              );
            }
            if (f.type === "select" && f.options.length > 0) {
              return (
                <label key={f.name} className="flex flex-col gap-1.5">
                  <span className={LABEL_CLS}>
                    {f.label}
                    {f.required ? " *" : ""}
                  </span>
                  <select
                    value={String(v ?? "")}
                    onChange={(e) => setValues((prev) => ({ ...prev, [f.name]: e.target.value }))}
                    aria-label={f.label}
                    className={INPUT_CLS}
                  >
                    {f.options.map((o) => (
                      <option key={o} value={o} className="bg-sl-surface">
                        {o}
                      </option>
                    ))}
                  </select>
                </label>
              );
            }
            return (
              <label key={f.name} className="flex flex-col gap-1.5">
                <span className={LABEL_CLS}>
                  {f.label}
                  {f.required ? " *" : ""}
                </span>
                <input
                  type={f.type === "number" ? "number" : "text"}
                  value={String(v ?? "")}
                  onChange={(e) => setValues((prev) => ({ ...prev, [f.name]: e.target.value }))}
                  placeholder={f.placeholder}
                  aria-label={f.label}
                  className={cn(INPUT_CLS, f.type !== "text" && "font-mono")}
                />
              </label>
            );
          })}
        </div>
        {formError ? (
          <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200">
            {formError}
          </p>
        ) : null}
        {submitError ? (
          <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200">
            {submitError}
          </p>
        ) : null}
        <DialogFooter className="gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            إلغاء
          </Button>
          <Button size="sm" onClick={submit} disabled={submitting} className="gap-2">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
            إنشاء المهمة من القالب
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BlueprintsTab({
  profile,
  run,
  pending,
  onCreated,
}: {
  profile: string;
  run: PlatformRunFn;
  pending: string | null;
  onCreated: () => void;
}) {
  const { data, loading, error, preview, refresh } = usePlatformData<unknown>("dashboard", "/api/cron/blueprints", "GET");
  const blueprints = useMemo(() => normBlueprints(data), [data]);
  const [instBp, setInstBp] = useState<CronBlueprint | null>(null);

  const instantiate = (bp: CronBlueprint, values: Record<string, unknown>): Promise<PlatformActionResult> =>
    run({
      id: `instantiate-${bp.id}`,
      path: `/api/cron/blueprints/instantiate?profile=${encodeURIComponent(profile)}`,
      method: "POST",
      body: { blueprint: bp.id, values },
      successAr: "المهمة اتسجلت من القالب في مجدول هرمس",
    }).then((r) => {
      if (r.ok) {
        setInstBp(null);
        onCreated();
      }
      return r;
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-sl-dim">
          قوالب أتمتة جاهزة — الإنشاء في بروفايل: <span dir="ltr" className="font-mono text-sl-ink">{profile}</span>
        </p>
        <RefreshBtn onClick={refresh} loading={loading} />
      </div>
      <PreviewNote show={preview} />
      {error ? (
        <ErrorBanner error={error} onRetry={refresh} />
      ) : loading && !data ? (
        <PageSkeleton rows={3} />
      ) : blueprints.length === 0 ? (
        <EmptyState text="مفيش قوالب مرجعة من الباك-إند — جرّب التحديث أو راجع الصلاحيات." icon="🧩" />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {blueprints.map((bp) => (
            <article key={bp.id} className="flex flex-col rounded-2xl border border-sl-line bg-sl-surface p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-sl-ink">
                <Sparkles className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
                {bp.name}
              </h3>
              {bp.description ? <p className="mt-1 text-[11px] leading-5 text-sl-dim">{bp.description}</p> : null}
              <p className="mt-2 text-[10px] font-semibold text-sl-dim">{bp.fields.length} حقل</p>
              <div className="mt-3 flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setInstBp(bp);
                  }}
                  className="gap-1.5"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  إنشاء من القالب
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}
      {instBp ? (
        <BlueprintFormModal
          blueprint={instBp}
          onClose={() => setInstBp(null)}
          onSubmit={(values) => instantiate(instBp, values)}
          submitting={pending === `instantiate-${instBp.id}`}
          submitError={null}
        />
      ) : null}
    </div>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function CronPage() {
  const [selectedProfile, setSelectedProfile] = useState("all");
  const [view, setView] = useState<"jobs" | "blueprints">("jobs");
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [editJob, setEditJob] = useState<HermesCronJob | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [runsOpen, setRunsOpen] = useState<string | null>(null);
  const [runsCache, setRunsCache] = useState<Record<string, CronRunRow[]>>({});

  // القايمة بيتقري ببروفايل المحدد — تغيير الفلتر بيعيد النداء
  const jobsQ = usePlatformData<unknown>(
    "dashboard",
    `/api/cron/jobs?profile=${selectedProfile === "all" ? "all" : encodeURIComponent(selectedProfile)}`,
    "GET"
  );
  const profilesQ = usePlatformData<unknown>("dashboard", "/api/profiles", "GET");
  // تفاصيل المهمة المفتوحة للتعديل — GET /api/cron/jobs/{id} بيرجّع الحقول
  // الكاملة (workdir/context_from/base_url) اللي رد القائمة مش بيه. لو
  // حفظنا من غيرها كنا هنمسح القيم دي بصدق غلط — فالمودال بيتغذّى من هنا.
  const editDetailQ = usePlatformData<unknown>(
    "dashboard",
    editJob
      ? `/api/cron/jobs/${encodeURIComponent(editJob.id)}?profile=${encodeURIComponent(jobProfileOf(editJob))}`
      : "/api/cron/jobs/_",
    "GET",
    undefined,
    editJob !== null
  );
  const { pending, error: actionError, notice, run, setError: setActionError, setNotice } = usePlatformAction();

  const jobs = useMemo(() => normJobs(jobsQ.data), [jobsQ.data]);
  const profiles = useMemo(() => normProfiles(profilesQ.data), [profilesQ.data]);
  // التفصيل بيتقبل بس لوه مطابق لنفس المهمة (حماية من داتا قديمة لمهمة سابقة)
  const editDetail = useMemo(() => {
    if (!editJob) return null;
    const detailed = normJobRow(editDetailQ.data);
    return detailed && detailed.id === editJob.id ? detailed : null;
  }, [editJob, editDetailQ.data]);
  const editMerged = useMemo(
    () => (editJob ? (editDetail ? { ...editJob, ...editDetail } : editJob) : null),
    [editJob, editDetail]
  );
  const editDetailPending = editJob !== null && editDetail === null && !editDetailQ.error;
  const refreshJobs = jobsQ.refresh;

  const visibleJobs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter((j) => `${str(j.name)} ${str(j.prompt)}`.toLowerCase().includes(q));
  }, [jobs, query]);

  const stats = useMemo(() => {
    const enabled = jobs.filter((j) => j.enabled).length;
    const ok = jobs.filter((j) => str(j.last_status).toLowerCase().includes("ok")).length;
    const troubled = jobs.filter((j) => {
      const s = str(j.last_status).toLowerCase();
      return (
        !j.enabled ||
        s.includes("fail") ||
        s.includes("error") ||
        Boolean(str(j.last_error)) ||
        Boolean(str(j.last_delivery_error)) ||
        Boolean(str(j.last_fire_error?.detail))
      );
    }).length;
    return { enabled, ok, troubled };
  }, [jobs]);

  const staleAgeMs = useMemo(() => schedulerStaleAgeMs(jobs), [jobs]);

  // ── أفعال CRUD حقيقية على مجدول هرمس ──
  const jobProfileById = useCallback(
    (id: string): string => {
      const j = jobs.find((x) => x.id === id);
      return jobProfileOf(j);
    },
    [jobs]
  );

  const act = (id: string, verb: "pause" | "resume" | "trigger") =>
    run({
      id: `${verb}-${id}`,
      path: `/api/cron/jobs/${encodeURIComponent(id)}/${verb}?profile=${encodeURIComponent(jobProfileById(id))}`,
      method: "POST",
      successAr:
        verb === "trigger"
          ? "المهمة اتشغّلت دلوقتي — شوف حالتها بعد شوية"
          : verb === "pause"
            ? "المهمة اتوقفت مؤقتًا"
            : "المهمة رجعت شغّالة",
    }).then((r) => {
      if (r.ok) {
        // مهمة لمرة واحدة بعد ما اشتغلت بتخلص (state=completed)
        const j = asRecord(r.data);
        if (verb === "trigger" && j && str(j.state) === "completed") {
          setNotice("المهمة اشتغلت — ودي مهمة لمرة واحدة وخلصت (مكتملة)");
        }
        refreshJobs();
      } else if (verb === "trigger" && r.status === 409) {
        // هرمس بيرد 409 لما المهمة شغالة بالفعل — رسالة صادقة مخصوصة
        setActionError("المهمة شغالة بالفعل — هرمس ردّ 409 (claimed by another scheduler)");
      }
      return r;
    });

  const remove = (id: string) =>
    run({
      id: `delete-${id}`,
      path: `/api/cron/jobs/${encodeURIComponent(id)}?profile=${encodeURIComponent(jobProfileById(id))}`,
      method: "DELETE",
      successAr: "المهمة اتمسحت من مجدول هرمس",
    }).then((r) => {
      if (r.ok) {
        setConfirmDelete(null);
        setRunsOpen((cur) => (cur === id ? null : cur));
        setRunsCache((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        refreshJobs();
      }
      return r;
    });

  const submitCreate = useCallback(
    (form: JobFormState): Promise<PlatformActionResult> =>
      run({
        id: "create-job",
        path: `/api/cron/jobs?profile=${encodeURIComponent(form.profile || "default")}`,
        method: "POST",
        body: buildPayload(form),
        successAr: "المهمة اتسجلت في مجدول هرمس",
      }).then((r) => {
        if (r.ok) {
          setCreateOpen(false);
          refreshJobs();
        }
        return r;
      }),
    [run, refreshJobs]
  );

  const submitEdit = useCallback(
    (form: JobFormState): Promise<PlatformActionResult> => {
      if (!editJob) return Promise.resolve({ ok: false, messageAr: "مفيش مهمة مفتوحة للتعديل" });
      const profile = jobProfileOf(editJob);
      return run({
        id: `update-${editJob.id}`,
        path: `/api/cron/jobs/${encodeURIComponent(editJob.id)}?profile=${encodeURIComponent(profile)}`,
        method: "PUT",
        body: { updates: buildPayload(form) },
        successAr: "تعديلات المهمة اتحفظت في مجدول هرمس",
      }).then((r) => {
        if (r.ok) {
          setEditJob(null);
          refreshJobs();
        }
        return r;
      });
    },
    [editJob, run, refreshJobs]
  );

  const cacheRuns = useCallback((id: string, rs: CronRunRow[]) => {
    setRunsCache((prev) => ({ ...prev, [id]: rs }));
  }, []);

  const openCreate = () => {
    setNotice(null);
    setActionError(null);
    setCreateOpen(true);
  };

  const openEdit = (job: HermesCronJob) => {
    setNotice(null);
    setActionError(null);
    setEditJob(job);
  };

  const jobsError = jobsQ.error;
  const jobsLoading = jobsQ.loading;

  return (
    <PageFrame
      title="المهام المجدولة"
      icon="⏰"
      subtitle="مجدول هرمس الحقيقي — إنشاء وتعديل وتشغيل وسجل تشغيلات وحذف بتأثير فعلي"
      actions={<RefreshBtn onClick={refreshJobs} loading={jobsLoading} />}
    >
      <PreviewNote show={jobsQ.preview} />

      {/* رسائل الأفعال */}
      {notice ? (
        <p role="status" className="mb-3 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-2.5 text-xs font-bold text-emerald-200">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="mb-3 rounded-2xl border border-red-400/30 bg-red-400/10 px-4 py-2.5 text-xs font-bold text-red-200">
          {actionError}
          <button type="button" onClick={() => setActionError(null)} className="ms-2 underline">إخفاء</button>
        </p>
      ) : null}

      {/* المهام | القوالب + فلتر البروفايل */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-full border border-sl-line bg-sl-surface p-1" role="group" aria-label="اختيار العرض">
          <button
            type="button"
            onClick={() => setView("jobs")}
            aria-pressed={view === "jobs"}
            className={cn(
              "rounded-full px-4 py-1.5 text-xs font-bold transition-colors",
              view === "jobs" ? "bg-violet-400/20 text-violet-200" : "text-sl-dim hover:text-sl-ink"
            )}
          >
            المهام
          </button>
          <button
            type="button"
            onClick={() => setView("blueprints")}
            aria-pressed={view === "blueprints"}
            className={cn(
              "rounded-full px-4 py-1.5 text-xs font-bold transition-colors",
              view === "blueprints" ? "bg-violet-400/20 text-violet-200" : "text-sl-dim hover:text-sl-ink"
            )}
          >
            القوالب
          </button>
        </div>
        {view === "jobs" ? (
          <label className="flex items-center gap-2">
            <span className="text-xs font-semibold text-sl-dim">البروفايل</span>
            <select
              value={selectedProfile}
              onChange={(e) => setSelectedProfile(e.target.value)}
              aria-label="فلترة البروفايلات"
              className={cn(INPUT_CLS, "min-w-40 py-2 text-xs")}
            >
              <option value="all" className="bg-sl-surface">كل البروفايلات</option>
              {profiles.map((p) => (
                <option key={p} value={p} className="bg-sl-surface">
                  {p}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {view === "blueprints" ? (
        <BlueprintsTab
          profile={selectedProfile === "all" ? "default" : selectedProfile}
          run={run}
          pending={pending}
          onCreated={() => {
            setView("jobs");
            refreshJobs();
          }}
        />
      ) : (
        <>
          {/* إشارة صحة المجدول */}
          {staleAgeMs !== null ? (
            <div
              role="alert"
              className="mb-3 flex items-start gap-2 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-xs font-bold leading-5 text-amber-200"
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              المجدول شكله واقف — كل مواعيد التشغيل القادمة فاتت من زمان (أقدم موعد فات{" "}
              {relTimeAr(new Date(Date.now() - staleAgeMs).toISOString())})
            </div>
          ) : null}

          {jobsError && !jobsQ.data ? <ErrorBanner error={jobsError} onRetry={refreshJobs} /> : null}

          {jobsLoading && !jobsQ.data ? (
            <PageSkeleton rows={4} />
          ) : (
            <>
              {/* إحصائيات */}
              {!jobsError ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <StatCard label="المهام المسجلة" value={jobs.length} hint="مجدول هرمس (cron/jobs.json)" />
                  <StatCard label="المفعّلة" value={stats.enabled} tone={stats.enabled > 0 ? "good" : "warn"} />
                  <StatCard label="آخر تشغيل ناجح" value={stats.ok} tone="good" />
                  <StatCard label="فشل أو متوقفة" value={stats.troubled} tone={stats.troubled > 0 ? "bad" : "default"} />
                </div>
              ) : null}

              {/* إنشاء مهمة — بيتعرض دايمًا (إصلاح الفراغ اللي كان بيخفيه) */}
              <SectionCard
                title="مهمة جديدة"
                desc="بتتسجل مباشرة في مجدول هرمس عبر POST /api/cron/jobs — بجدولة كاملة ومهارات وموديل"
                actions={
                  <Button variant="outline" size="sm" onClick={openCreate} aria-haspopup="dialog">
                    <Plus className="h-4 w-4" aria-hidden="true" /> مهمة جديدة
                  </Button>
                }
              >
                <p className="text-xs leading-6 text-sl-dim">
                  مجدول هرمس بيشغّل مهام دورية (برومبت للوكيل أو سكربت) بجدولة cron قياسية أو فاصل زمني أو مرة واحدة،
                  مع تسليم النتائج محليًا أو على قناة مراسلة متوصلة.
                </p>
              </SectionCard>

              {jobs.length === 0 && !jobsError ? (
                <div className="mt-4">
                  <EmptyState
                    text={`مفيش مهام في ${selectedProfile === "all" ? "مجدول هرمس" : `بروفايل ${selectedProfile}`} — أنشئ أول مهمة من الزر`}
                    icon="⏰"
                  />
                  <div className="mt-3 flex justify-center">
                    <Button size="sm" onClick={openCreate} className="gap-2">
                      <Plus className="h-4 w-4" aria-hidden="true" /> إنشاء أول مهمة
                    </Button>
                  </div>
                </div>
              ) : jobs.length > 0 ? (
                <>
                  {/* بحث بسيط في الاسم/البرومبت */}
                  <div className="relative mt-4">
                    <Search
                      className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      aria-label="بحث في المهام"
                      placeholder="ابحث بالاسم أو البرومبت…"
                      className={cn(INPUT_CLS, "ps-9")}
                    />
                  </div>

                  {/* كروت المهام الحقيقية */}
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {visibleJobs.map((j) => {
                      const busy =
                        pending === `pause-${j.id}` ||
                        pending === `resume-${j.id}` ||
                        pending === `trigger-${j.id}` ||
                        pending === `delete-${j.id}`;
                      return (
                        <JobCard
                          key={`${jobProfileOf(j)}:${j.id}`}
                          job={j}
                          busy={busy}
                          showProfileBadge={selectedProfile === "all"}
                          confirmDelete={confirmDelete === j.id}
                          runsOpen={runsOpen === j.id}
                          runsInitial={runsCache[j.id] ?? null}
                          onAct={act}
                          onEdit={openEdit}
                          onRequestDelete={(id) => setConfirmDelete(id)}
                          onConfirmDelete={remove}
                          onCancelDelete={() => setConfirmDelete(null)}
                          onToggleRuns={(id) => setRunsOpen((cur) => (cur === id ? null : id))}
                          onRunsLoaded={cacheRuns}
                        />
                      );
                    })}
                    {visibleJobs.length === 0 ? (
                      <p className="col-span-full rounded-2xl border border-dashed border-sl-line p-6 text-center text-xs text-sl-dim">
                        مفيش مهمة مطابقة للبحث.
                      </p>
                    ) : null}
                  </div>
                </>
              ) : null}

              {/* شرح */}
              <p className="mt-4 flex items-start gap-2 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
                <Clock className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
                الصفحة دي واجهة فوق مجدول هرمس الحقيقي (HERMES-FIRST): القراءة من
                <span className="font-mono text-emerald-200"> GET /api/cron/jobs</span>، والإنشاء/التعديل/الإيقاف/
                التشغيل-الآن/الحذف أفعال حقيقية — بتشتغل بس بصلاحية الأدمن (غير الأدمن بياخد 403 من الباك-إند نفسه).
                «تشغيل الآن» بيرد 409 بصدق لو المهمة شغالة، وسجل التشغيلات بيجيب جلسات هرمس الفعلية لكل مهمة.
              </p>
            </>
          )}
        </>
      )}

      {/* مودالات الإنشاء/التعديل */}
      {createOpen ? (
        <CreateJobModal
          initialProfile={selectedProfile === "all" ? "default" : selectedProfile}
          profiles={profiles}
          onClose={() => setCreateOpen(false)}
          onSubmit={submitCreate}
          submitting={pending === "create-job"}
          submitError={actionError}
        />
      ) : null}
      {editMerged ? (
        <EditJobModal
          // مفتاح بيتبدل لما التفاصيل الكاملة توصل → المودال بيتعيد التهيئة
          // بالنموذج الكامل (workdir/context_from/base_url) بدون setState-in-effect
          key={editDetail ? `detail-${editMerged.id}` : `row-${editMerged.id}`}
          job={editMerged}
          detailPending={editDetailPending}
          detailError={editDetailQ.error}
          onClose={() => setEditJob(null)}
          onSubmit={submitEdit}
          submitting={pending === `update-${editMerged.id}`}
          submitError={actionError}
        />
      ) : null}
    </PageFrame>
  );
}
