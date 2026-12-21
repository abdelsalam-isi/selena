// ═══════════════════════════════════════════════════════════════════
// محركات المنصة 🚂 — صفحة أدمن (وكيل FE-P8 + FIX-B2). جدول إدارة
// المحركات من الداشبورد (GET /api/admin/engines): المحرك/الحالة/
// الموديلات + محرر حقيقي لموديلات كل محرك (PUT /api/admin/engines/
// models) + إدارة الخطوط الحمراء الحقيقية (POST/PUT/DELETE
// /api/admin/engines/redlines...). كل الحفظ عبر platform.call مع
// معالجة أخطاء صادقة — في المعاينة بيتعرض عدم الحفظ بدون ادعاء نجاح.
// مفتاح تشغيل/إيقاف المحرك نفسه معطّل بصدق (مفيش مسار له).
// V35 §34: جدول الديمو للمعاينة (preview:true) بس بشارة — فشل/فراغ
// الإنتاج = حالة فراغ صادقة، ومحرر الموديلات بيتغذى من داتا البوابة
// الحقيقية فقط (مفيش تحرير فوق جدول ديمو).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { ShieldAlert, Save, Trash2, Plus, Power } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, StatusBadge,
  PreviewNote, PageSkeleton, ErrorBanner, EmptyState, usePlatformData,
} from "./page-kit";
import { selenaApi } from "@/lib/selena/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// ─── عقد الـpayload (GET /api/admin/engines) ──────────────────────
interface EngineModel {
  modelId: string;
  provider?: string;
  roleHint?: string;
  enabled: boolean;
  costPer1k?: number;
}
interface EngineInfo {
  name?: string;
  models?: unknown[];
  source?: string;
  enabled?: boolean;
  swarmReachable?: boolean;
  readonly?: boolean;
}
interface Redline {
  id: number;
  pattern: string;
  kind: string; // contains | regex
  action: string;
  reason: string;
  enabled: boolean;
  createdBy?: string;
  createdAt?: number;
}
interface EnginesAdminPayload {
  engines?: Record<string, EngineInfo>;
  available?: unknown[];
  redlines?: unknown[];
}

// المحركات القابلة للتحرير (عقد PUT engines/models — abdelsalam.py:7436)
const EDITABLE_ENGINES = new Set(["swarm", "sequential", "legacy"]);

function normModels(raw: unknown): EngineModel[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === "object")
    .map((m) => ({
      modelId: String(m.modelId ?? m.model ?? m.key ?? ""),
      provider: typeof m.provider === "string" ? m.provider : undefined,
      roleHint: typeof m.roleHint === "string" ? m.roleHint : undefined,
      enabled: m.enabled === undefined ? true : Boolean(m.enabled),
      costPer1k: typeof m.costPer1k === "number" && Number.isFinite(m.costPer1k) ? m.costPer1k : undefined,
    }))
    .filter((m) => m.modelId);
}

function normRedlines(raw: unknown): Redline[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object")
    .map((r, i) => ({
      id: Number(r.id ?? i + 1) || i + 1,
      pattern: String(r.pattern ?? ""),
      kind: r.kind === "regex" ? "regex" : "contains",
      action: String(r.action ?? "reject"),
      reason: String(r.reason ?? ""),
      enabled: r.enabled === undefined ? true : Boolean(r.enabled),
      createdBy: typeof r.createdBy === "string" ? r.createdBy : undefined,
      createdAt: typeof r.createdAt === "number" ? r.createdAt : undefined,
    }))
    .filter((r) => r.pattern);
}

const ENGINE_META: Record<string, { icon: string; fallbackName: string }> = {
  swarm: { icon: "🐝", fallbackName: "سوارم (توازي)" },
  sequential: { icon: "🔗", fallbackName: "توالي (متتابع)" },
  legacy: { icon: "🤖", fallbackName: "عادي (وكيل واحد)" },
  file: { icon: "📁", fallbackName: "ملفات (المستندات)" },
  live: { icon: "🎙", fallbackName: "المحادثة الحية" },
};

interface EngineRow {
  key: string;
  icon: string;
  name: string;
  status: string;
  modelsCount: number;
  source: string;
  readonly: boolean;
}

function toRows(payload: EnginesAdminPayload | null): EngineRow[] {
  const engines = payload?.engines;
  if (!engines || typeof engines !== "object") return [];
  return Object.entries(engines).map(([key, e]) => {
    const meta = ENGINE_META[key] ?? { icon: "🚂", fallbackName: key };
    const models = Array.isArray(e?.models) ? e.models : [];
    const status =
      e?.swarmReachable === false
        ? "error"
        : e?.enabled === false
          ? "parked"
          : "running";
    return {
      key,
      icon: meta.icon,
      name: e?.name ?? meta.fallbackName,
      status,
      modelsCount: models.length,
      source: e?.source ?? "—",
      readonly: Boolean(e?.readonly),
    };
  });
}

function Cell({ label, value, ltr }: { label: string; value: ReactNode; ltr?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[10px] font-bold text-sl-dim sm:hidden">{label}</span>
      <span
        dir={ltr ? "ltr" : undefined}
        className={cn("min-w-0 truncate text-sm font-bold text-sl-ink", ltr && "font-mono text-xs")}
      >
        {value}
      </span>
    </div>
  );
}

const GRID =
  "grid grid-cols-2 gap-x-3 gap-y-2 border-t border-sl-line px-4 py-3 sm:grid-cols-[minmax(0,1.7fr)_minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,0.6fr)_minmax(0,0.9fr)] sm:items-center";

// ─── نداء platform.call موحّد (FIX-B2) ────────────────────────────
interface CallRes {
  preview?: boolean;
  ok?: boolean;
  status?: number;
  data?: Record<string, unknown> | null;
}

async function adminCall(
  path: string,
  method: "PUT" | "POST" | "DELETE",
  body?: Record<string, unknown>
): Promise<CallRes> {
  return (await selenaApi.rpc("platform.call", {
    service: "dashboard",
    path,
    method,
    ...(body !== undefined ? { body } : {}),
  })) as CallRes;
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function EnginesAdminPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<EnginesAdminPayload>(
    "dashboard", "/api/admin/engines", "GET"
  );

  // V36: داتا حقيقية بس — null = جدول فاضي صادق (مفيش ?? DEMO_ENGINES)
  const rows = useMemo(() => toRows(data), [data]);
  const redlines = useMemo(() => normRedlines(data?.redlines), [data]);

  const runningCount = rows.filter((r) => r.status !== "parked" && r.status !== "error").length;
  const totalModels = rows.reduce((acc, r) => acc + r.modelsCount, 0);
  const availableCount = Array.isArray(data?.available) ? data.available.length : 0;

  // ── FIX-B2 — محرر موديلات المحرك (PUT /api/admin/engines/models) ──
  const [editingEngine, setEditingEngine] = useState<string | null>(null);
  const [draftModels, setDraftModels] = useState<EngineModel[]>([]);
  const [savingModels, setSavingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);

  const openModelsEditor = (key: string) => {
    // V35 §34 — المحرر بيتغذى من داتا البوابة الحقيقية بس: لو مفيش
    // موديلات حقيقية للمحرك ده المسار بيتقفل بصدق (مفيش تحرير على ديمو)
    const src = normModels(data?.engines?.[key]?.models);
    if (!src.length) {
      toast({ title: "مفيش موديلات ترجع من البوابة للمحرك ده", variant: "destructive" });
      return;
    }
    setEditingEngine(key);
    setDraftModels(src.map((m) => ({ ...m })));
    setModelsError(null);
  };

  const saveModels = async (engine: string) => {
    if (savingModels) return;
    if (!draftModels.length) {
      setModelsError("لازم موديل واحد على الأقل (1-12)");
      return;
    }
    setSavingModels(true);
    setModelsError(null);
    try {
      const res = await adminCall("/api/admin/engines/models", "PUT", {
        engine,
        models: draftModels.slice(0, 12).map((m) => ({
          modelId: m.modelId,
          ...(m.provider ? { provider: m.provider } : {}),
          ...(m.roleHint ? { roleHint: m.roleHint } : {}),
          enabled: m.enabled,
          ...(typeof m.costPer1k === "number" ? { costPer1k: m.costPer1k } : {}),
        })),
      });
      if (res?.preview) {
        toast({
          title: "وضع معاينة — الخريطة ما اتحفظتش",
          description: "حفظ موديلات المحركات بيتم على سيرفر الإنتاج (PUT /api/admin/engines/models) — جرّبه هناك.",
        });
        return;
      }
      const d = (res?.data ?? {}) as Record<string, unknown>;
      if (res?.ok && d.ok) {
        toast({
          title: `اتحفظ طاقم «${engine}» فعليًا ✓ (${String(d.count ?? draftModels.length)} موديل)`,
          description: engine === "sequential"
            ? "اتكتب في كونفيج التوالي (moa presets default)."
            : "اتعملت إعادة كتابة model_map في swarm.db عبر بوابة الأدمن.",
        });
        setEditingEngine(null);
        setDraftModels([]);
        refresh();
      } else {
        const msg = String(d.error ?? `الباك-إند رجّع ${res?.status ?? "خطأ"}`);
        setModelsError(msg);
        toast({ title: "السيرفر رفض الحفظ", description: msg, variant: "destructive" });
      }
    } catch (err) {
      const msg = (err as Error).message ?? "تعذر الحفظ";
      setModelsError(msg);
      toast({ title: "الحفظ فشل", description: msg, variant: "destructive" });
    } finally {
      setSavingModels(false);
    }
  };

  // ── FIX-B2 — الخطوط الحمراء (POST/PUT/DELETE) ──
  const [rlBusy, setRlBusy] = useState<string | null>(null); // "add" | "t:<id>" | "d:<id>"
  const [rlError, setRlError] = useState<string | null>(null);
  const [rlPattern, setRlPattern] = useState("");
  const [rlKind, setRlKind] = useState<"contains" | "regex">("contains");
  const [rlReason, setRlReason] = useState("");

  const addRedline = async (e: FormEvent) => {
    e.preventDefault();
    if (rlBusy) return;
    const pattern = rlPattern.trim().slice(0, 300);
    if (!pattern) {
      setRlError("اكتب النمط الأول");
      return;
    }
    if (rlKind === "regex") {
      try {
        new RegExp(pattern);
      } catch {
        setRlError("الـ regex غير صالح");
        return;
      }
    }
    setRlBusy("add");
    setRlError(null);
    try {
      const res = await adminCall("/api/admin/engines/redlines", "POST", {
        pattern,
        kind: rlKind,
        reason: rlReason.trim().slice(0, 400),
      });
      if (res?.preview) {
        toast({
          title: "وضع معاينة — الخط الأحمر ما اتسجلش",
          description: "تسجيل الخطوط الحمراء بيتم على سيرفر الإنتاج (POST /api/admin/engines/redlines) — جرّبه هناك.",
        });
        return;
      }
      const d = (res?.data ?? {}) as Record<string, unknown>;
      if (res?.ok && d.ok) {
        toast({ title: `الخط الأحمر اتسجل فعليًا ✓ (id ${String(d.id ?? "—")})`, description: "المحركات هترفض أي مهمة نصها بيطابق النمط ده." });
        setRlPattern("");
        setRlReason("");
        refresh();
      } else {
        const msg = String(d.error ?? `الباك-إند رجّع ${res?.status ?? "خطأ"}`);
        setRlError(msg);
        toast({ title: "السيرفر رفض الإضافة", description: msg, variant: "destructive" });
      }
    } catch (err) {
      const msg = (err as Error).message ?? "تعذرت الإضافة";
      setRlError(msg);
      toast({ title: "الإضافة فشلت", description: msg, variant: "destructive" });
    } finally {
      setRlBusy(null);
    }
  };

  const toggleRedline = async (r: Redline) => {
    if (rlBusy) return;
    setRlBusy(`t:${r.id}`);
    setRlError(null);
    try {
      const res = await adminCall(`/api/admin/engines/redlines/${r.id}`, "PUT", { enabled: !r.enabled });
      if (res?.preview) {
        toast({ title: "وضع معاينة — التعديل ما اتحفظش", description: "تفعيل/تعطيل الخطوط الحمراء بيتم على الإنتاج (PUT …/redlines/:id)." });
        return;
      }
      const d = (res?.data ?? {}) as Record<string, unknown>;
      if (res?.ok && d.ok) {
        toast({ title: r.enabled ? `اتعطّل الخط ${r.id} فعليًا ✓` : `اتفعّل الخط ${r.id} فعليًا ✓` });
        refresh();
      } else {
        toast({ title: "السيرفر رفض التعديل", description: String(d.error ?? `HTTP ${res?.status ?? "?"}`), variant: "destructive" });
      }
    } catch (err) {
      toast({ title: "التعديل فشل", description: (err as Error).message ?? "", variant: "destructive" });
    } finally {
      setRlBusy(null);
    }
  };

  const deleteRedline = async (r: Redline) => {
    if (rlBusy) return;
    setRlBusy(`d:${r.id}`);
    setRlError(null);
    try {
      const res = await adminCall(`/api/admin/engines/redlines/${r.id}`, "DELETE");
      if (res?.preview) {
        toast({ title: "وضع معاينة — الحذف ما تمش", description: "حذف الخطوط الحمراء بيتم على الإنتاج (DELETE …/redlines/:id)." });
        return;
      }
      const d = (res?.data ?? {}) as Record<string, unknown>;
      if (res?.ok && d.ok) {
        toast({ title: `اتمسح الخط ${r.id} فعليًا ✓` });
        refresh();
      } else {
        toast({ title: "السيرفر رفض الحذف", description: String(d.error ?? `HTTP ${res?.status ?? "?"}`), variant: "destructive" });
      }
    } catch (err) {
      toast({ title: "الحذف فشل", description: (err as Error).message ?? "", variant: "destructive" });
    } finally {
      setRlBusy(null);
    }
  };

  const content: ReactNode = (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="المحركات النشطة" value={runningCount} hint={`من ${rows.length} محرك`} tone={runningCount === rows.length ? "good" : "warn"} />
        <StatCard label="الموديلات المرصودة" value={totalModels} hint="عبر كل المحركات" />
        <StatCard label="موديلات متاحة" value={availableCount || "—"} hint="للاختيار في الكتالوج" />
        <StatCard label="خطوط حمراء" value={redlines.length} tone={redlines.length ? "warn" : "default"} hint={redlines.filter((r) => r.enabled).length + " مفعّل"} />
      </div>

      {/* جدول المحركات */}
      <SectionCard title="محركات المنصة — الجدول الكامل">
        {rows.length === 0 ? (
          <EmptyState text="البوابة ما رجعتش محركات — اتأكد إنك أدمن وراجع الصلاحيات." icon="🚂" />
        ) : (
          <div className="overflow-hidden rounded-2xl border border-sl-line">
            <div className="hidden bg-sl-surface2 px-4 py-2.5 text-[11px] font-bold text-sl-dim sm:grid sm:grid-cols-[minmax(0,1.7fr)_minmax(0,0.7fr)_minmax(0,1fr)_minmax(0,0.6fr)_minmax(0,0.9fr)]">
              <span>المحرك</span>
              <span>الحالة</span>
              <span>المصدر</span>
              <span>الموديلات</span>
              <span>التحكم في الموديلات</span>
            </div>
            {rows.map((r) => {
              const isOn = r.status !== "parked";
              return (
                <div key={r.key} className={GRID}>
                  <div className="flex min-w-0 items-center gap-2">
                    <span aria-hidden="true" className="shrink-0 text-xl">{r.icon}</span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-sl-ink">{r.name}</p>
                      <p className="truncate font-mono text-[10px] text-sl-dim" dir="ltr">{r.key}</p>
                    </div>
                  </div>
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-[10px] font-bold text-sl-dim sm:hidden">الحالة</span>
                    <StatusBadge status={isOn ? r.status : "parked"} />
                  </div>
                  <Cell label="المصدر" value={r.source} ltr />
                  <Cell label="الموديلات" value={r.modelsCount} />
                  <div className="flex min-w-0 items-center justify-start gap-2 sm:justify-center">
                    {/* FIX-B2 — مفتاح تشغيل المحرك معطّل بصدق: مفيش مسار له */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isOn}
                      aria-disabled="true"
                      disabled
                      aria-label={`مفتاح محرك ${r.name} — غير متاح`}
                      title="تشغيل/إيقاف المحرك نفسه مش متاح — التحكم الحقيقي في موديلات كل محرك"
                      className="flex h-11 w-11 shrink-0 cursor-not-allowed items-center justify-center rounded-full border opacity-50 disabled:cursor-not-allowed"
                    >
                      <Power className="h-5 w-5 text-sl-dim" aria-hidden="true" />
                    </button>
                    {EDITABLE_ENGINES.has(r.key) ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => (editingEngine === r.key ? (setEditingEngine(null), setDraftModels([]), setModelsError(null)) : openModelsEditor(r.key))}
                        aria-label={`تحرير موديلات محرك ${r.name}`}
                        className="h-11 gap-1.5 rounded-full px-4 text-xs font-bold"
                      >
                        {editingEngine === r.key ? "إغلاق المحرر" : "تحرير الموديلات"}
                      </Button>
                    ) : (
                      <span className="text-[10px] font-bold text-sl-dim" title="محرك الملفات بياخد موديلاته من أول 4 في خريطة السوارم — للقراءة فقط">
                        للقراءة فقط
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <p className="mt-3 text-[11px] leading-5 text-sl-dim">
          مفاتيح التشغيل معطّلة بصدق — مفيش مسار لتشغيل/إيقاف المحرك نفسه. التحكم الحقيقي في طاقم
          الموديلات عبر <span dir="ltr" className="font-mono">PUT /api/admin/engines/models</span> (سوبر أدمن).
        </p>
      </SectionCard>

      {/* محرر موديلات المحرك */}
      {editingEngine && draftModels.length > 0 ? (
        <SectionCard
          title={`محرر موديلات «${editingEngine}»`}
          desc="فعّل/عطّل الموديلات الحالية ثم احفظ — الحفظ بيعيد كتابة الطاقم كامل (PUT /api/admin/engines/models)"
        >
          <ul className="flex flex-col gap-2">
            {draftModels.map((m, i) => (
              <li key={`${m.modelId}-${i}`} className="flex items-center gap-3 rounded-xl border border-sl-line bg-sl-surface2 p-3">
                <code dir="ltr" className="min-w-0 flex-1 truncate font-mono text-xs font-bold text-sl-ink" title={m.modelId}>
                  {m.modelId}
                </code>
                <span dir="ltr" className="hidden shrink-0 truncate font-mono text-[10px] text-sl-dim sm:block" title={m.provider ?? ""}>
                  {m.provider ?? "—"}
                </span>
                {m.roleHint ? (
                  <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-sl-dim" title={m.roleHint}>
                    {m.roleHint}
                  </span>
                ) : null}
                <label className="flex shrink-0 cursor-pointer items-center gap-2 text-[11px] font-bold text-sl-dim">
                  <input
                    type="checkbox"
                    checked={m.enabled}
                    onChange={(e) => setDraftModels((d) => d.map((x, xi) => (xi === i ? { ...x, enabled: e.target.checked } : x)))}
                    aria-label={`${m.enabled ? "تعطيل" : "تفعيل"} موديل ${m.modelId}`}
                    className="h-4 w-4 accent-violet-400"
                  />
                  {m.enabled ? "مفعّل" : "معطّل"}
                </label>
              </li>
            ))}
          </ul>
          {modelsError ? (
            <p className="mt-3 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200" role="alert">
              {modelsError}
            </p>
          ) : null}
          <div className="mt-3 flex items-center justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => { setEditingEngine(null); setDraftModels([]); setModelsError(null); }}
              className="h-11 rounded-full px-5 text-xs font-bold"
              aria-label="إلغاء تحرير الموديلات"
            >
              إلغاء
            </Button>
            <Button
              onClick={() => void saveModels(editingEngine)}
              disabled={savingModels}
              className="sl-grad-bg h-11 gap-2 rounded-full px-6 text-xs text-white hover:opacity-90 disabled:opacity-60"
              aria-label="حفظ موديلات المحرك على السيرفر"
            >
              <Save className={cn("h-4 w-4", savingModels && "animate-pulse")} aria-hidden="true" />
              {savingModels ? "بيحفظ على السيرفر…" : "حفظ على السيرفر"}
            </Button>
          </div>
        </SectionCard>
      ) : null}

      {/* الخطوط الحمراء — CRUD حقيقي */}
      <SectionCard
        title={`الخطوط الحمراء (${redlines.length})`}
        desc="المحركات بترفض أي مهمة نصها بيطابق النمط — إضافة/تفعيل/حذف حقيقية عبر /api/admin/engines/redlines"
      >
        <form onSubmit={addRedline} className="mb-4 flex flex-col gap-2 rounded-2xl border border-sl-line bg-sl-surface2 p-3 sm:flex-row sm:items-center">
          <Input
            value={rlPattern}
            onChange={(e) => setRlPattern(e.target.value)}
            placeholder="النمط (كلمة أو regex)"
            aria-label="نمط الخط الأحمر"
            className="h-11 flex-1 rounded-2xl border-sl-line bg-sl-surface text-sm text-sl-ink placeholder:text-sl-dim"
          />
          <select
            value={rlKind}
            onChange={(e) => setRlKind(e.target.value === "regex" ? "regex" : "contains")}
            aria-label="نوع النمط"
            className="h-11 rounded-2xl border border-sl-line bg-sl-surface px-3 text-sm text-sl-ink"
          >
            <option value="contains">contains (نص)</option>
            <option value="regex">regex (نمط)</option>
          </select>
          <Input
            value={rlReason}
            onChange={(e) => setRlReason(e.target.value)}
            placeholder="السبب (اختياري)"
            aria-label="سبب الخط الأحمر"
            className="h-11 flex-1 rounded-2xl border-sl-line bg-sl-surface text-sm text-sl-ink placeholder:text-sl-dim"
          />
          <Button
            type="submit"
            disabled={rlBusy !== null}
            className="sl-grad-bg h-11 shrink-0 gap-1.5 rounded-full px-5 text-xs text-white hover:opacity-90 disabled:opacity-60"
            aria-label="إضافة خط أحمر"
          >
            <Plus className={cn("h-4 w-4", rlBusy === "add" && "animate-pulse")} aria-hidden="true" />
            {rlBusy === "add" ? "بيضيف…" : "إضافة خط أحمر"}
          </Button>
        </form>
        {rlError ? (
          <p className="mb-3 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200" role="alert">
            {rlError}
          </p>
        ) : null}
        {redlines.length === 0 ? (
          <EmptyState text="مفيش خطوط حمراء مسجلة — أضف واحد من النموذج فوق والمحركات هترفض المهام المطابقة." icon="⛔" />
        ) : (
          <ul className="flex flex-col gap-2">
            {redlines.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-sl-line bg-sl-surface2 p-3">
                <ShieldAlert className={cn("h-4 w-4 shrink-0", r.enabled ? "text-amber-300" : "text-sl-dim")} aria-hidden="true" />
                <code dir="ltr" className="min-w-0 flex-1 truncate rounded-lg bg-black/40 px-2.5 py-1 font-mono text-xs font-bold text-sl-ink" title={r.pattern}>
                  {r.pattern}
                </code>
                <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] font-bold text-sl-dim" dir="ltr">
                  {r.kind}
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-sl-dim" title={r.reason}>
                  {r.reason || "—"}
                </span>
                <StatusBadge status={r.enabled ? "مفعّل" : "متوقف"} />
                <button
                  type="button"
                  disabled={rlBusy !== null}
                  onClick={() => void toggleRedline(r)}
                  aria-label={`${r.enabled ? "تعطيل" : "تفعيل"} الخط الأحمر ${r.pattern}`}
                  className="flex h-11 items-center gap-1.5 rounded-full border border-sl-line px-3 text-[11px] font-bold text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink disabled:opacity-50"
                >
                  {rlBusy === `t:${r.id}` ? "…" : r.enabled ? "تعطيل" : "تفعيل"}
                </button>
                <button
                  type="button"
                  disabled={rlBusy !== null}
                  onClick={() => void deleteRedline(r)}
                  aria-label={`حذف الخط الأحمر ${r.pattern}`}
                  title="حذف فعلي من السيرفر (DELETE /api/admin/engines/redlines/:id)"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:border-red-400/40 hover:text-red-300 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">محركات المنصة</strong> هي الطاقم الكامل اللي بينفّذ شغل المستخدمين: سوارم
        للتوازي الثقيل، توالي للسلاسل المتتابعة، عادي للوكيل الواحد، وملفات للمستندات. تحرير الموديلات
        بيتحفظ فعليًا عبر <span dir="ltr" className="font-mono">PUT /api/admin/engines/models</span>، والخطوط
        الحمراء إدارة كاملة (<span dir="ltr" className="font-mono">POST/PUT/DELETE …/redlines</span>) — أي رفض
        من السيرفر بيتعرض برسالة حقيقية، وفي وضع المعاينة بيتعرض عدم الحفظ بصدق.
      </p>
    </>
  );

  return (
    <PageFrame
      title="محركات المنصة"
      icon="🚂"
      subtitle="جدول إدارة المحركات — الموديلات · الحالة · الخطوط الحمراء"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <ErrorBanner error={`تعذر قراءة محركات الداشبورد: ${error}`} onRetry={refresh} />
      ) : null}
      {loading ? <PageSkeleton rows={6} /> : content}
    </PageFrame>
  );
}
