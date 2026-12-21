// ═══════════════════════════════════════════════════════════════════
// صفحة «النظام» 🛠 — Parity مع SystemPage بتاعة هيرمس (٩ أقسام).
//
// كل قسم بيجيب داتا حقيقية من هرمس :8000 عبر platform.call (أدمن):
//   Host       GET  /api/system/stats + /api/hermes/update/check
//   Gateway    GET  /api/gateway/migrate/plan (+ حالة /api/status من صفحة الحالة)
//   Memory     GET  /api/memory            POST /api/memory/reset
//   CredPool   GET  /api/credentials/pool  POST/DELETE /api/credentials/pool
//   Curator    GET  /api/curator           PUT /api/curator/paused  POST /api/curator/run
//   Portal     GET  /api/portal
//   Checkpoint GET  /api/ops/checkpoints   POST /api/ops/checkpoints/prune
//   Hooks      GET  /api/ops/hooks         POST/DELETE /api/ops/hooks
//   Operations POST /api/ops/doctor|security-audit|backup|prompt-size|dump|
//                     config-migrate|debug-share + /api/skills/hub/update
//              GET  /api/actions/{name}/status?lines=N  (تتبع الخرج الحي)
//
// كل الأفعال دي بترجع ActionResponse {name, ok, pid, archive?} — الفعل
// بيتشغّل في الخلفية عند هيرمس والصفحة بتتابع حالته بالـpolling.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity, Brain, Database, Download, Globe, HardDrive, KeyRound,
  Loader2, Plus, Power, RefreshCw, RotateCw, Server, ShieldCheck,
  Sparkles, Stethoscope, Terminal, Trash2, Wrench, X,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, DataRow, StatusBadge,
  PageSkeleton, EmptyState, ErrorBanner, PreviewNote,
  usePlatformData, usePlatformAction,
} from "./page-kit";
import { selenaApi } from "@/lib/selena/client";
import { cn } from "@/lib/utils";

// ─── الأشكال الحقيقية (نفس تعريفات هيرمس api.ts) ───────────────────
interface SystemStats {
  os?: string; os_release?: string; os_version?: string; platform?: string;
  arch?: string; hostname?: string; python_version?: string; python_impl?: string;
  hermes_version?: string; cpu_count?: number | null; psutil?: boolean;
  cpu_percent?: number; load_avg?: number[]; uptime_seconds?: number;
  memory?: { total: number; available: number; used: number; percent: number };
  disk?: { total: number; used: number; free: number; percent: number };
  process?: { pid: number; rss: number; create_time: number; num_threads: number };
}
interface UpdateCheck {
  install_method?: string; current_version?: string; behind?: number | null;
  update_available?: boolean; can_apply?: boolean; update_command?: string; message?: string | null;
}
interface MemoryStatus {
  active?: string;
  providers?: { name: string; description?: string; available?: boolean; configured?: boolean; status?: string }[];
  builtin_files?: { memory?: number; user?: number };
}
interface CredentialPoolEntry {
  index: number; id?: string | null; label?: string | null; auth_type?: string | null;
  source?: string | null; priority?: number; last_status?: string | null;
  request_count?: number; token_preview?: string; has_refresh?: boolean;
}
interface CredentialPool { providers?: { provider: string; entries: CredentialPoolEntry[] }[] }
interface CuratorStatus {
  enabled?: boolean; paused?: boolean; interval_hours?: number | null;
  last_run_at?: string | null; min_idle_hours?: number | null;
  stale_after_days?: number | null; archive_after_days?: number | null;
}
interface PortalStatus {
  logged_in?: boolean; portal_url?: string | null; inference_url?: string | null;
  provider?: string; subscription_url?: string; features?: { id: string; label?: string }[];
}
interface Checkpoints { sessions?: { session: string; files: number; bytes: number }[]; total_bytes?: number }
interface HookEntry { event: string; matcher?: string | null; command?: string | null; timeout?: number | null; allowed: boolean }
interface HooksResponse { hooks?: HookEntry[]; valid_events?: string[] }
interface ActionResponse { name?: string; ok?: boolean; pid?: number | null; archive?: string; error?: string; message?: string }
interface ActionStatus { exit_code?: number | null; lines?: string[]; name?: string; pid?: number | null; running?: boolean }
interface DebugShare { ok?: boolean; urls?: Record<string, string>; failures?: string[]; redacted?: boolean; auto_delete_seconds?: number }

// ─── أدوات تنسيق ──────────────────────────────────────────────────
function fmtBytes(n?: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}
function fmtUptime(s?: number): string {
  if (s == null || !Number.isFinite(s)) return "—";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} يوم ${h} ساعة`;
  if (h > 0) return `${h} ساعة ${m} دقيقة`;
  return `${m} دقيقة`;
}
function fmtDate(iso?: string | null): string {
  if (!iso) return "—";
  try { return new Date(iso).toLocaleString("ar-EG"); } catch { return "—"; }
}

// ─── متابع الأفعال الخلفية (polling حقيقي) ────────────────────────
function useActionTracker() {
  const [active, setActive] = useState<string | null>(null);
  const [status, setStatus] = useState<ActionStatus | null>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  }, []);

  const track = useCallback((name: string) => {
    setActive(name);
    setStatus(null);
    setOpen(true);
    stop();
    timer.current = setInterval(async () => {
      try {
        const res = (await selenaApi.rpc("platform.call", {
          service: "dashboard",
          path: `/api/actions/${encodeURIComponent(name)}/status?lines=120`,
          method: "GET",
        })) as { ok?: boolean; data?: ActionStatus };
        const st = (res?.data ?? null) as ActionStatus | null;
        setStatus(st);
          if (st && !st.running) {
          stop();
          if (st.exit_code === 0) toast({ title: `«${name}» خلص بنجاح` });
          else toast({ title: `«${name}» فشل`, description: `exit ${st.exit_code ?? "?"}` });
        }
      } catch {
        /* الخطأ بيتعرض من حالة الفعل نفسها */
      }
    }, 2000);
  }, [stop]);

  useEffect(() => stop, [stop]);

  return { active, status, open, setOpen, track };
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function SystemPage() {
  const stats = usePlatformData<SystemStats>("dashboard", "/api/system/stats");
  const update = usePlatformData<UpdateCheck>("dashboard", "/api/hermes/update/check");
  const memory = usePlatformData<MemoryStatus>("dashboard", "/api/memory");
  const credPool = usePlatformData<CredentialPool>("dashboard", "/api/credentials/pool");
  const curator = usePlatformData<CuratorStatus>("dashboard", "/api/curator");
  const portal = usePlatformData<PortalStatus>("dashboard", "/api/portal");
  const checkpoints = usePlatformData<Checkpoints>("dashboard", "/api/ops/checkpoints");
  const hooks = usePlatformData<HooksResponse>("dashboard", "/api/ops/hooks");

  const { pending, error: actionError, notice, run } = usePlatformAction();
  const tracker = useActionTracker();

  // نموذج إضافة مفتاح
  const [credProvider, setCredProvider] = useState("");
  const [credKey, setCredKey] = useState("");
  const [credLabel, setCredLabel] = useState("");

  // نموذج هوك جديد
  const [hookEvent, setHookEvent] = useState("");
  const [hookCommand, setHookCommand] = useState("");
  const [hookMatcher, setHookMatcher] = useState("");
  const [hookTimeout, setHookTimeout] = useState("60");

  // استيراد نسخة احتياطية بمسار
  const [importPath, setImportPath] = useState("");

  // debug share
  const [shareRedact, setShareRedact] = useState(true);
  const [shareUrls, setShareUrls] = useState<DebugShare | null>(null);

  const refreshAll = useCallback(() => {
    stats.refresh(); update.refresh(); memory.refresh(); credPool.refresh();
    curator.refresh(); portal.refresh(); checkpoints.refresh(); hooks.refresh();
  }, [stats, update, memory, credPool, curator, portal, checkpoints, hooks]);

  const loading = stats.loading;
  const st = stats.data;

  // فعل تشغيل عملية خلفية
  const runOp = useCallback(async (id: string, path: string, label: string, body?: Record<string, unknown>) => {
    const res = await run({ id, path, method: "POST", ...(body ? { body } : {}), successAr: `${label} اتشغّل` });
    if (res.ok) {
      const name = (res.data as ActionResponse | undefined)?.name ?? id;
      tracker.track(name);
    }
    return res;
  }, [run, tracker]);

  async function handleResetMemory(target: "all" | "memory" | "user") {
    const labels = { all: "كل الذاكرة", memory: "ذاكرة المحادثة", user: "ذاكرة المستخدم" };
    if (!window.confirm(`مسح ${labels[target]}؟ الفعل مش بيرجع.`)) return;
    await runOp("memory-reset", "/api/memory/reset", "مسح الذاكرة", { target });
    memory.refresh();
  }

  async function handleAddCredential() {
    if (!credProvider.trim() || !credKey.trim()) {
      toast({ title: "اكتب اسم المزوّد والمفتاح" });
      return;
    }
    const res = await runOp("cred-add", "/api/credentials/pool", "إضافة مفتاح", {
      provider: credProvider.trim(), api_key: credKey.trim(),
      ...(credLabel.trim() ? { label: credLabel.trim() } : {}),
    });
    if (res.ok) {
      setCredProvider(""); setCredKey(""); setCredLabel("");
      credPool.refresh();
    }
  }

  async function handleRemoveCredential(provider: string, index: number) {
    if (!window.confirm(`شيل المفتاح رقم ${index + 1} بتاع ${provider}؟`)) return;
    const res = await run({
      id: `cred-del-${provider}-${index}`,
      path: `/api/credentials/pool/${encodeURIComponent(provider)}/${index}`,
      method: "DELETE",
      successAr: "المفتاح اتشال",
    });
    if (res.ok) credPool.refresh();
  }

  async function handleCreateHook() {
    if (!hookEvent || !hookCommand.trim()) {
      toast({ title: "اختار الحدث واكتب الأمر" });
      return;
    }
    const res = await runOp("hook-add", "/api/ops/hooks", "إضافة هوك", {
      event: hookEvent, command: hookCommand.trim(),
      ...(hookMatcher.trim() ? { matcher: hookMatcher.trim() } : {}),
      timeout: Number(hookTimeout) || 60,
    });
    if (res.ok) {
      setHookEvent(""); setHookCommand(""); setHookMatcher(""); setHookTimeout("60");
      hooks.refresh();
    }
  }

  async function handleDeleteHook(event: string, command?: string | null) {
    if (!window.confirm(`شيل الهوك ${event}؟`)) return;
    const res = await run({
      id: `hook-del-${event}`,
      path: "/api/ops/hooks",
      method: "DELETE",
      body: { event, command: command ?? "" },
      successAr: "الهوك اتشال",
    });
    if (res.ok) hooks.refresh();
  }

  async function handleDebugShare() {
    const res = await runOp("debug-share", "/api/ops/debug-share", "مشاركة التشخيص", { redact: shareRedact, lines: 200 });
    if (res.ok) setShareUrls(res.data as DebugShare);
  }

  async function handleBackupImport() {
    if (!importPath.trim()) {
      toast({ title: "اكتب مسار الأرشيف على السيرفر" });
      return;
    }
    if (!window.confirm("استيراد نسخة احتياطية كاملة؟ ده بيكتب فوق البيانات الحالية.")) return;
    await runOp("import", "/api/ops/import", "استيراد النسخة", { archive: importPath.trim(), force: true });
  }

  const updateInfo = update.data;
  const canUpdate = updateInfo?.update_available && updateInfo?.can_apply;

  return (
    <PageFrame
      title="النظام"
      icon="🛠"
      subtitle="تشغيل وصيانة هرمس — المضيف، البوابة، الذاكرة، المفاتيح، والعمليات"
      actions={<RefreshBtn onClick={refreshAll} loading={loading} />}
    >
      <PreviewNote show={stats.preview} />

      {loading ? <PageSkeleton rows={6} /> : null}
      {!loading && stats.error ? <ErrorBanner error={stats.error} onRetry={refreshAll} /> : null}
      {actionError ? <ErrorBanner error={actionError} /> : null}
      {notice ? (
        <p className="mb-3 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm font-semibold text-emerald-300">
          {notice}
        </p>
      ) : null}

      {!loading && !stats.error && st ? (
        <>
          {/* ═══ 1) المضيف Host ═══ */}
          <SectionCard title="المضيف (Host)" desc="مكونات الجهاز اللي شايل هرمس — من /api/system/stats الحقيقي">
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
              <DataRow label="نظام التشغيل" value={`${st.os ?? "—"} ${st.os_release ?? ""}`} />
              <DataRow label="المعمارية" value={st.arch ?? "—"} />
              <DataRow label="اسم الجهاز" value={<span dir="ltr" className="font-mono text-xs">{st.hostname ?? "—"}</span>} />
              <DataRow label="بايثون" value={`${st.python_impl ?? "—"} ${st.python_version ?? ""}`} />
              <DataRow label="هرمس" value={
                <span className="flex items-center gap-2">
                  v{st.hermes_version ?? "—"}
                  {updateInfo?.update_available ? (
                    <StatusBadge status={updateInfo.behind && updateInfo.behind > 0 ? `${updateInfo.behind} متأخر` : "تحديث متاح"} />
                  ) : updateInfo?.behind === 0 ? <StatusBadge status="الأحدث" /> : null}
                </span>
              } />
              <DataRow label="المعالج" value={st.cpu_count != null ? `${st.cpu_count} نواة${typeof st.cpu_percent === "number" ? ` · ${st.cpu_percent.toFixed(0)}%` : ""}` : "—"} />
              {st.memory ? <DataRow label="الذاكرة" value={`${fmtBytes(st.memory.used)} / ${fmtBytes(st.memory.total)} (${st.memory.percent}%)`} /> : null}
              {st.disk ? <DataRow label="القرص" value={`${fmtBytes(st.disk.used)} / ${fmtBytes(st.disk.total)} (${st.disk.percent}%)`} /> : null}
              {st.load_avg && st.load_avg.length >= 3 ? <DataRow label="متوسط الحمل" value={st.load_avg.map((n) => n.toFixed(2)).join(" / ")} /> : null}
              <DataRow label="مدة التشغيل" value={fmtUptime(st.uptime_seconds)} />
              {st.process ? <DataRow label="عملية الداشبورد" value={`PID ${st.process.pid} · ${fmtBytes(st.process.rss)} · ${st.process.num_threads} خيط`} /> : null}
            </div>
            {st.psutil === false ? (
              <p className="mt-2 text-[11px] text-sl-dim">مكتبة psutil مش متثبتة عند هيرمس — مقاييس المعالج/الذاكرة مش متاحة.</p>
            ) : null}
            {updateInfo ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-sl-line pt-3">
                <button
                  type="button"
                  onClick={() => update.refresh()}
                  disabled={update.loading}
                  className="flex items-center gap-1.5 rounded-full border border-sl-line px-3 py-1.5 text-xs font-bold text-sl-dim hover:bg-white/5"
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", update.loading && "animate-spin")} aria-hidden="true" />
                  فحص التحديثات
                </button>
                {canUpdate ? (
                  <button
                    type="button"
                    onClick={() => void runOp("hermes-update", "/api/hermes/update", "تحديث هرمس")}
                    className="flex items-center gap-1.5 rounded-full bg-violet-400/15 px-3 py-1.5 text-xs font-bold text-violet-300 hover:bg-violet-400/25"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    حدّث دلوقتي
                  </button>
                ) : null}
                {updateInfo.message && !updateInfo.update_available ? (
                  <span className="text-[11px] text-sl-dim">{updateInfo.message}</span>
                ) : null}
                {updateInfo.update_available && !updateInfo.can_apply && updateInfo.update_command ? (
                  <span dir="ltr" className="text-[11px] font-mono text-sl-dim">{updateInfo.update_command}</span>
                ) : null}
              </div>
            ) : null}
          </SectionCard>

          {/* ═══ 2) الذاكرة Memory ═══ */}
          <SectionCard
            title="الذاكرة"
            desc={`المزوّد النشط: ${memory.data?.active ?? "—"} — من /api/memory`}
            actions={
              <button
                type="button"
                onClick={() => void handleResetMemory("memory")}
                disabled={pending === "memory-reset"}
                className="flex items-center gap-1.5 rounded-full border border-red-300/40 px-3 py-1.5 text-xs font-bold text-red-300 hover:bg-red-400/10 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                مسح الذاكرة
              </button>
            }
          >
            {memory.error ? <ErrorBanner error={memory.error} onRetry={memory.refresh} /> : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <StatCard label="المزوّد النشط" value={memory.data?.active ?? "—"} />
                  <StatCard label="مزوّدون متاحون" value={(memory.data?.providers ?? []).length} />
                  <StatCard label="ملفات memory" value={(memory.data?.builtin_files?.memory ?? 0).toLocaleString("ar-EG")} />
                  <StatCard label="ملفات user" value={(memory.data?.builtin_files?.user ?? 0).toLocaleString("ar-EG")} />
                </div>
                <div className="mt-3 flex flex-col gap-2">
                  {(memory.data?.providers ?? []).map((p) => (
                    <div key={p.name} className="flex items-center justify-between gap-3 rounded-xl border border-sl-line bg-black/20 px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-sl-ink">{p.name}</p>
                        {p.description ? <p className="truncate text-[10px] text-sl-dim">{p.description}</p> : null}
                      </div>
                      <StatusBadge status={p.status ?? (p.configured ? "ready" : "unconfigured")} />
                    </div>
                  ))}
                </div>
              </>
            )}
          </SectionCard>

          {/* ═══ 3) مجمّع المفاتيح Credential pool ═══ */}
          <SectionCard title="مجمّع المفاتيح (Credential Pool)" desc="مفاتيح المزوّدين المتداولة عند هيرمس — المعاينة فقط (آخر ٦ حروف)">
            {credPool.error ? <ErrorBanner error={credPool.error} onRetry={credPool.refresh} /> : (
              <>
                {(credPool.data?.providers ?? []).length === 0 ? (
                  <EmptyState text="مفيش مفاتيح في المجمّع" icon="🔑" />
                ) : (
                  <div className="flex flex-col gap-3">
                    {(credPool.data?.providers ?? []).map((p) => (
                      <div key={p.provider} className="rounded-2xl border border-sl-line bg-black/20 p-3">
                        <div className="mb-2 flex items-center gap-2">
                          <KeyRound className="h-3.5 w-3.5 text-sl-dim" aria-hidden="true" />
                          <span dir="ltr" className="text-xs font-bold text-sl-ink">{p.provider}</span>
                          <StatusBadge status={`${p.entries.length} مفتاح`} />
                        </div>
                        <div className="flex flex-col gap-1.5">
                          {p.entries.map((e) => (
                            <div key={`${p.provider}-${e.index}`} className="flex items-center gap-3 rounded-lg bg-black/25 px-2.5 py-1.5 text-[11px]">
                              <span className="w-6 shrink-0 text-sl-dim">#{e.index + 1}</span>
                              <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-sl-ink">
                                {e.token_preview || "—"}{e.label ? ` · ${e.label}` : ""}
                              </span>
                              <span className="shrink-0 text-sl-dim">{(e.request_count ?? 0).toLocaleString("ar-EG")} نداء</span>
                              {e.last_status ? <StatusBadge status={e.last_status} /> : null}
                              <button
                                type="button"
                                onClick={() => void handleRemoveCredential(p.provider, e.index)}
                                aria-label={`شيل المفتاح ${e.index + 1}`}
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-red-300 hover:bg-red-400/10"
                              >
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {/* إضافة مفتاح */}
                <div className="mt-3 grid gap-2 border-t border-sl-line pt-3 sm:grid-cols-[1fr_1.4fr_1fr_auto]">
                  <input
                    dir="ltr" value={credProvider} onChange={(e) => setCredProvider(e.target.value)}
                    placeholder="openrouter" aria-label="اسم المزوّد"
                    className="rounded-xl border border-sl-line bg-black/25 px-3 py-2 font-mono text-xs text-sl-ink placeholder:text-sl-dim/60 focus:border-violet-400/50"
                  />
                  <input
                    dir="ltr" type="password" value={credKey} onChange={(e) => setCredKey(e.target.value)}
                    placeholder="sk-…" aria-label="المفتاح"
                    className="rounded-xl border border-sl-line bg-black/25 px-3 py-2 font-mono text-xs text-sl-ink placeholder:text-sl-dim/60 focus:border-violet-400/50"
                  />
                  <input
                    dir="ltr" value={credLabel} onChange={(e) => setCredLabel(e.target.value)}
                    placeholder="تسمية (اختياري)" aria-label="تسمية"
                    className="rounded-xl border border-sl-line bg-black/25 px-3 py-2 font-mono text-xs text-sl-ink placeholder:text-sl-dim/60 focus:border-violet-400/50"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddCredential()}
                    disabled={pending === "cred-add"}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-violet-400/15 px-4 py-2 text-xs font-bold text-violet-300 hover:bg-violet-400/25 disabled:opacity-50"
                  >
                    {pending === "cred-add" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                    إضافة
                  </button>
                </div>
              </>
            )}
          </SectionCard>

          {/* ═══ 4) أمين المهارات Curator ═══ */}
          <SectionCard title="أمين المهارات (Curator)" desc="تنظيف وأرشفة المهارات القديمة تلقائيًا">
            {curator.error ? <ErrorBanner error={curator.error} onRetry={curator.refresh} /> : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <StatCard label="الحالة" value={curator.data?.paused ? "متوقف" : "شغال"} tone={curator.data?.paused ? "warn" : "good"} />
                  <StatCard label="كل كم ساعة" value={curator.data?.interval_hours ?? "—"} />
                  <StatCard label="آخر تشغيل" value={fmtDate(curator.data?.last_run_at).split(" ")[0] ?? "—"} hint={fmtDate(curator.data?.last_run_at)} />
                  <StatCard label="مهلة الأرشفة" value={`${curator.data?.archive_after_days ?? "—"} يوم`} />
                </div>
                <div className="mt-3 flex flex-wrap gap-2 border-t border-sl-line pt-3">
                  <button
                    type="button"
                    onClick={() => void run({
                      id: "curator-pause",
                      path: "/api/curator/paused",
                      method: "PUT",
                      body: { paused: !curator.data?.paused },
                      successAr: curator.data?.paused ? "الأمين اشتغل تاني" : "الأمين اتوقف",
                    }).then((r) => { if (r.ok) curator.refresh(); })}
                    disabled={pending === "curator-pause"}
                    className="flex items-center gap-1.5 rounded-full border border-sl-line px-3 py-1.5 text-xs font-bold text-sl-dim hover:bg-white/5"
                  >
                    <Power className="h-3.5 w-3.5" aria-hidden="true" />
                    {curator.data?.paused ? "تشغيل" : "إيقاف"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void runOp("curator-run", "/api/curator/run", "مراجعة الأمين")}
                    disabled={pending === "curator-run"}
                    className="flex items-center gap-1.5 rounded-full border border-sl-line px-3 py-1.5 text-xs font-bold text-sl-dim hover:bg-white/5"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    مراجعة دلوقتي
                  </button>
                </div>
              </>
            )}
          </SectionCard>

          {/* ═══ 5) البوابة Portal ═══ */}
          <SectionCard title="بوابة Nous (Portal)" desc="حساب Nous Research لو مربوط">
            {portal.error ? <ErrorBanner error={portal.error} onRetry={portal.refresh} /> : (
              <div className="grid grid-cols-2 gap-x-6 gap-y-2">
                <DataRow label="تسجيل الدخول" value={<StatusBadge status={portal.data?.logged_in ? "logged_in" : "logged_out"} />} />
                <DataRow label="المزوّد" value={portal.data?.provider ?? "—"} />
                {portal.data?.portal_url ? (
                  <DataRow label="البوابة" value={
                    <a dir="ltr" href={portal.data.portal_url} target="_blank" rel="noreferrer" className="font-mono text-xs text-violet-300 underline">
                      {portal.data.portal_url.replace(/^https?:\/\//, "").slice(0, 36)}
                    </a>
                  } />
                ) : null}
                {portal.data?.subscription_url ? (
                  <DataRow label="الاشتراك" value={
                    <a dir="ltr" href={portal.data.subscription_url} target="_blank" rel="noreferrer" className="font-mono text-xs text-violet-300 underline">
                      إدارة الاشتراك ↗
                    </a>
                  } />
                ) : null}
                {(portal.data?.features ?? []).length > 0 ? (
                  <div className="col-span-2 mt-1 flex flex-wrap gap-1.5">
                    {(portal.data?.features ?? []).map((f) => (
                      <StatusBadge key={f.id} status={f.label || f.id} />
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </SectionCard>

          {/* ═══ 6) نقاط الحفظ Checkpoints ═══ */}
          <SectionCard
            title="نقاط الحفظ (Checkpoints)"
            desc={`${fmtBytes(checkpoints.data?.total_bytes)} إجمالي — من /api/ops/checkpoints`}
            actions={
              <button
                type="button"
                onClick={() => void runOp("prune", "/api/ops/checkpoints/prune", "تنظيف النقاط").then((r) => { if (r.ok) setTimeout(checkpoints.refresh, 3000); })}
                disabled={pending === "prune"}
                className="flex items-center gap-1.5 rounded-full border border-sl-line px-3 py-1.5 text-xs font-bold text-sl-dim hover:bg-white/5 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                تنظيف القديم
              </button>
            }
          >
            {checkpoints.error ? <ErrorBanner error={checkpoints.error} onRetry={checkpoints.refresh} /> : (
              (checkpoints.data?.sessions ?? []).length === 0 ? (
                <EmptyState text="مفيش نقاط حفظ" icon="🗄" />
              ) : (
                <div className="flex flex-col gap-1.5">
                  {(checkpoints.data?.sessions ?? []).slice(0, 12).map((s) => (
                    <div key={s.session} className="flex items-center justify-between gap-3 rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-[11px]">
                      <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-sl-ink">{s.session}</span>
                      <span className="shrink-0 text-sl-dim">{s.files} ملف</span>
                      <span className="shrink-0 font-bold text-sl-ink">{fmtBytes(s.bytes)}</span>
                    </div>
                  ))}
                  {(checkpoints.data?.sessions ?? []).length > 12 ? (
                    <p className="text-[11px] text-sl-dim">+ {(checkpoints.data!.sessions!.length - 12)} جلسة تانية…</p>
                  ) : null}
                </div>
              )
            )}
          </SectionCard>

          {/* ═══ 7) هوكات الشل Shell hooks ═══ */}
          <SectionCard title="هوكات الشل (Shell Hooks)" desc="أوامر بتشتغل عند أحداث هرمس — بتوافق إداري">
            {hooks.error ? <ErrorBanner error={hooks.error} onRetry={hooks.refresh} /> : (
              <>
                {(hooks.data?.hooks ?? []).length === 0 ? (
                  <EmptyState text="مفيش هوكات متسجلة" icon="🐚" />
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {(hooks.data?.hooks ?? []).map((h, i) => (
                      <div key={`${h.event}-${i}`} className="flex items-center gap-3 rounded-xl border border-sl-line bg-black/20 px-3 py-2 text-[11px]">
                        <StatusBadge status={h.allowed ? "allowed" : "blocked"} />
                        <span dir="ltr" className="shrink-0 font-mono font-bold text-sl-ink">{h.event}</span>
                        <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-sl-dim">{h.command || "—"}</span>
                        {h.timeout != null ? <span className="shrink-0 text-sl-dim">{h.timeout}s</span> : null}
                        <button
                          type="button"
                          onClick={() => void handleDeleteHook(h.event, h.command)}
                          aria-label="شيل الهوك"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-red-300 hover:bg-red-400/10"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {/* إضافة هوك */}
                <div className="mt-3 grid gap-2 border-t border-sl-line pt-3 sm:grid-cols-[1fr_1.6fr_1fr_80px_auto]">
                  <select
                    value={hookEvent}
                    onChange={(e) => setHookEvent(e.target.value)}
                    aria-label="الحدث"
                    className="rounded-xl border border-sl-line bg-black/25 px-3 py-2 text-xs text-sl-ink focus:border-violet-400/50"
                  >
                    <option value="">— الحدث —</option>
                    {(hooks.data?.valid_events ?? []).map((ev) => (
                      <option key={ev} value={ev}>{ev}</option>
                    ))}
                  </select>
                  <input
                    dir="ltr" value={hookCommand} onChange={(e) => setHookCommand(e.target.value)}
                    placeholder="/usr/local/bin/notify.sh" aria-label="الأمر"
                    className="rounded-xl border border-sl-line bg-black/25 px-3 py-2 font-mono text-xs text-sl-ink placeholder:text-sl-dim/60 focus:border-violet-400/50"
                  />
                  <input
                    dir="ltr" value={hookMatcher} onChange={(e) => setHookMatcher(e.target.value)}
                    placeholder="matcher (اختياري)" aria-label="المطابق"
                    className="rounded-xl border border-sl-line bg-black/25 px-3 py-2 font-mono text-xs text-sl-ink placeholder:text-sl-dim/60 focus:border-violet-400/50"
                  />
                  <input
                    dir="ltr" value={hookTimeout} onChange={(e) => setHookTimeout(e.target.value)}
                    inputMode="numeric" placeholder="60" aria-label="المهلة بالثواني"
                    className="rounded-xl border border-sl-line bg-black/25 px-3 py-2 font-mono text-xs text-sl-ink placeholder:text-sl-dim/60 focus:border-violet-400/50"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateHook()}
                    disabled={pending === "hook-add"}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-violet-400/15 px-4 py-2 text-xs font-bold text-violet-300 hover:bg-violet-400/25 disabled:opacity-50"
                  >
                    {pending === "hook-add" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                    إضافة
                  </button>
                </div>
              </>
            )}
          </SectionCard>

          {/* ═══ 8) العمليات Operations ═══ */}
          <SectionCard title="العمليات (Operations)" desc="أفعال صيانة بتشتغل في خلفية هرمس — الخرج الحي بيتابع تحته">
            <div className="flex flex-wrap gap-2">
              {[
                { id: "doctor", label: "فحص الطبيب", icon: Stethoscope, path: "/api/ops/doctor" },
                { id: "security-audit", label: "تدقيق أمني", icon: ShieldCheck, path: "/api/ops/security-audit" },
                { id: "skills-update", label: "تحديث المهارات", icon: RotateCw, path: "/api/skills/hub/update" },
                { id: "prompt-size", label: "حجم البرومبت", icon: Activity, path: "/api/ops/prompt-size" },
                { id: "dump", label: "حزمة الدعم", icon: Database, path: "/api/ops/dump" },
                { id: "config-migrate", label: "ترحيل الإعدادات", icon: Wrench, path: "/api/ops/config-migrate" },
                { id: "backup", label: "نسخة احتياطية", icon: HardDrive, path: "/api/ops/backup" },
              ].map((op) => (
                <button
                  key={op.id}
                  type="button"
                  onClick={() => void runOp(op.id, op.path, op.label)}
                  disabled={pending === op.id}
                  className="flex items-center gap-1.5 rounded-full border border-sl-line px-3.5 py-2 text-xs font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300 disabled:opacity-50"
                >
                  {pending === op.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <op.icon className="h-3.5 w-3.5" aria-hidden="true" />}
                  {op.label}
                </button>
              ))}
            </div>
            {/* استيراد نسخة */}
            <div className="mt-3 grid gap-2 border-t border-sl-line pt-3 sm:grid-cols-[1fr_auto]">
              <input
                dir="ltr" value={importPath} onChange={(e) => setImportPath(e.target.value)}
                placeholder="/path/to/backup.tar.gz (مسار على السيرفر)" aria-label="مسار النسخة"
                className="rounded-xl border border-sl-line bg-black/25 px-3 py-2 font-mono text-xs text-sl-ink placeholder:text-sl-dim/60 focus:border-violet-400/50"
              />
              <button
                type="button"
                onClick={() => void handleBackupImport()}
                disabled={pending === "import"}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-amber-300/40 px-4 py-2 text-xs font-bold text-amber-300 hover:bg-amber-400/10 disabled:opacity-50"
              >
                استيراد (كتابة فوق)
              </button>
            </div>
            {/* debug share */}
            <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-sl-line pt-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-sl-dim">
                <input
                  type="checkbox" checked={shareRedact} onChange={(e) => setShareRedact(e.target.checked)}
                  className="h-4 w-4 accent-violet-400"
                />
                حجب الحساسات قبل المشاركة
              </label>
              <button
                type="button"
                onClick={() => void handleDebugShare()}
                disabled={pending === "debug-share"}
                className="flex items-center gap-1.5 rounded-full border border-sl-line px-3.5 py-2 text-xs font-bold text-sl-dim hover:border-violet-400/40 hover:text-violet-300 disabled:opacity-50"
              >
                {pending === "debug-share" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Globe className="h-3.5 w-3.5" aria-hidden="true" />}
                مشاركة التشخيص (paste)
              </button>
            </div>
            {shareUrls?.urls ? (
              <div className="mt-2 flex flex-col gap-1.5 rounded-xl border border-sl-line bg-black/20 p-3">
                {Object.entries(shareUrls.urls).map(([label, url]) => (
                  <div key={label} className="flex items-center gap-3 text-[11px]">
                    <span className="shrink-0 font-bold text-sl-ink">{label}</span>
                    <a dir="ltr" href={url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-mono text-violet-300 underline">{url}</a>
                    <button
                      type="button"
                      onClick={() => { void navigator.clipboard.writeText(url); toast({ title: "اتنسخ" }); }}
                      className="shrink-0 rounded-full border border-sl-line px-2 py-0.5 text-[10px] text-sl-dim"
                    >
                      نسخ
                    </button>
                  </div>
                ))}
                <p className="text-[10px] text-sl-dim">
                  الحذف التلقائي بعد {shareUrls.auto_delete_seconds ?? "—"} ثانية · {shareUrls.redacted ? "متحجوبة الحساسات" : "بدون حجب — احذر"}
                </p>
              </div>
            ) : null}
          </SectionCard>

          {/* ═══ 9) البوابة (Gateway) ═══ */}
          <SectionCard title="بوابة المراسلة (Gateway)" desc="تحكم في بوابة هيرمس — نفس الخدمة اللي بتعمل واتساب وتيليجرام">
            <div className="flex flex-wrap gap-2">
              {[
                { id: "gateway-start", label: "تشغيل", path: "/api/gateway/start" },
                { id: "gateway-stop", label: "إيقاف", path: "/api/gateway/stop" },
                { id: "gateway-restart", label: "إعادة تشغيل", path: "/api/gateway/restart" },
              ].map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => void runOp(g.id, g.path, g.label)}
                  disabled={pending === g.id}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-bold disabled:opacity-50",
                    g.id === "gateway-stop"
                      ? "border-red-300/40 text-red-300 hover:bg-red-400/10"
                      : "border-sl-line text-sl-dim hover:border-violet-400/40 hover:text-violet-300"
                  )}
                >
                  <Power className="h-3.5 w-3.5" aria-hidden="true" />
                  {g.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => void runOp("gateway-migrate", "/api/gateway/migrate", "ترحيل البوابة للـmultiplex")}
                disabled={pending === "gateway-migrate"}
                className="flex items-center gap-1.5 rounded-full border border-sl-line px-3.5 py-2 text-xs font-bold text-sl-dim hover:border-violet-400/40 hover:text-violet-300 disabled:opacity-50"
              >
                <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                ترحيل multiplex
              </button>
            </div>
            <p className="mt-2 flex items-center gap-1.5 text-[11px] leading-5 text-sl-dim">
              <Server className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              حالة البوابة الحية متاحة في صفحة «حالة المنصة». عمليات البوابة أفعال حقيقية بتتطبق فورًا على الخدمة.
            </p>
          </SectionCard>
        </>
      ) : null}

      {/* ─── عارض خرج العملية الحي ─── */}
      {tracker.open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-2xl border border-sl-line bg-sl-surface">
            <div className="flex items-center gap-3 border-b border-sl-line px-4 py-3">
              <Activity className={cn("h-4 w-4", tracker.status?.running && "animate-pulse text-emerald-300")} aria-hidden="true" />
              <h3 className="flex-1 text-sm font-extrabold text-sl-ink">
                خرج «{tracker.active}»
                {tracker.status?.running ? " — شغال…" : tracker.status?.exit_code != null ? ` — exit ${tracker.status.exit_code}` : ""}
              </h3>
              <button
                type="button"
                onClick={() => tracker.setOpen(false)}
                aria-label="إغلاق"
                className="flex h-8 w-8 items-center justify-center rounded-full text-sl-dim hover:bg-white/10"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {(tracker.status?.lines ?? []).length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-sl-dim">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  في انتظار الخرج…
                </p>
              ) : (
                <pre dir="ltr" className="whitespace-pre-wrap break-all rounded-xl bg-black/40 p-3 font-mono text-[11px] leading-5 text-sl-ink">
                  {(tracker.status?.lines ?? []).join("\n")}
                </pre>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </PageFrame>
  );
}
