// ═══════════════════════════════════════════════════════════════════
// صفحة الساندبوكس 🐳 (Full Capability User Docker — V28): بيئة تنفيذ
// كاملة بكل قدرات المنصة (أدوات/مهارات/MCP/وكلاء/مزودين/موديلات/RPC)
// — مؤقتة (٢٤ ساعة TTL) وبيانات المستخدم بس (عزل ملفات كامل).
//   • حالة Docker صادقة: خضرا لو شغال / أمبر بملاحظة السيرفر لو مش
//     متاح — من غير أي محاكاة (الـmanifest بيتعرض بأمانة في الحالتين)
//   • Manifest القدرات: كروت إحصائية + قوايم أسماء قابلة للتوسيع
//   • الجلسات: تنفيذ أمر · تثبيت حزمة (pip/apt) · جمع المخارج · دمار
//     بتأكيد — كل النداءات POST /selena/api/sandbox حقيقية
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Loader2, Play, Package, Download, Trash2, Terminal, ChevronDown, ChevronUp,
  CircleCheck, TriangleAlert, Container, Clock,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import {
  PageFrame, RefreshBtn, SectionCard, StatCard, PageSkeleton,
  ErrorBanner, EmptyState, StatusBadge,
} from "./page-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

// ─── عقد الـAPI (مطابق لـ GET /selena/api/sandbox) ────────────────
// ملاحظة: كل الحقول النصية/المصفوفية اختيارية وبتتطبّع قبل العرض —
// الباك-إند الحقيقي (زي subagents) ممكن يرجّع bucket من غير names.
interface ManifestBucket {
  total?: number;
  discovered?: boolean;
  source?: string;
  names?: string[];
}
interface SandboxManifest {
  builtAt?: string;
  environment?: string;
  tools?: { total?: number; names?: string[] };
  skills?: ManifestBucket;
  mcp?: ManifestBucket & { servers?: number; tools?: number };
  agents?: ManifestBucket;
  subagents?: ManifestBucket;
  providers?: { total?: number; names?: string[] };
  models?: { total?: number; sample?: string[] };
  rpc?: { internal?: number; platform?: number; names?: string[] };
  services?: string[];
  execution?: { python?: boolean; node?: boolean; packageInstall?: string; ttlHours?: number };
  fileSystem?: { workspace?: string; userIsolation?: boolean; persistentOutputs?: boolean };
}

interface SandboxSession {
  id: string;
  status: string; // creating | ready | failed | expired
  image: string;
  outputsCount: number;
  ttlExpiresAt: string | null;
  createdAt: string;
  lastError: string | null;
}

interface SandboxPayload {
  available: boolean;
  availableNoteAr: string;
  manifest: SandboxManifest;
  sessions: SandboxSession[];
  limits: { ttlHours: number; memory: string; cpus: string; packageInstall: string };
}

// ─── أدوات عربية ─────────────────────────────────────────────────
const rtf = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });
const arNum = (n: number): string => n.toLocaleString("ar-EG");

/** تطبيع المصفوفات من رد السيرفر (أمانة ضد الحقول الناقصة) */
const arr = (x: unknown): string[] =>
  Array.isArray(x) ? x.filter((n): n is string => typeof n === "string" && Boolean(n)) : [];
/** تطبيع الأعداد من رد السيرفر */
const num = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);

function relTimeAr(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const diffSec = Math.round((t - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 2592000) return rtf.format(Math.round(diffSec / 86400), "day");
  return rtf.format(Math.round(diffSec / 2592000), "month");
}

/** شارة حالة الجلسة (عربية) */
function SessionBadge({ status }: { status: string }) {
  const map: Record<string, { ar: string; cls: string }> = {
    ready: { ar: "جاهز", cls: "bg-emerald-400/15 text-emerald-300" },
    creating: { ar: "بيتعمل…", cls: "bg-amber-400/15 text-amber-300" },
    failed: { ar: "فشلت", cls: "bg-red-400/15 text-red-300" },
    expired: { ar: "منتهية", cls: "bg-white/10 text-sl-dim" },
  };
  const m = map[status] ?? { ar: status, cls: "bg-white/10 text-sl-dim" };
  return <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", m.cls)}>{m.ar}</span>;
}

/** وسام «اكتشاف حي / سجلات المنصة» — مصدر بيانات الـmanifest */
function DiscoveryBadge({ discovered }: { discovered?: boolean }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-[10px] font-bold",
        discovered ? "bg-emerald-400/15 text-emerald-300" : "bg-white/10 text-sl-dim"
      )}
    >
      {discovered ? "اكتشاف حي" : "سجلات المنصة"}
    </span>
  );
}

/** قايمة أسماء قابلة للتوسيع (max-h-64 + slim-scroll) */
function NamesList({ label, names, mono = true }: { label: string; names: string[]; mono?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!names.length) return null;
  return (
    <div className="rounded-xl border border-sl-line bg-sl-surface2 p-2.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex h-9 w-full items-center justify-between gap-2 text-start text-[11px] font-bold text-sl-dim transition-colors hover:text-sl-ink"
      >
        <span>
          {label} <span className="tabular-nums">({arNum(names.length)})</span>
        </span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
      </button>
      {open ? (
        <div className="slim-scroll mt-2 max-h-64 overflow-y-auto pe-1">
          <div className="flex flex-wrap gap-1.5">
            {names.map((n) => (
              <span
                key={n}
                dir={mono ? "ltr" : "auto"}
                className={cn(
                  "rounded-lg bg-black/40 px-2 py-1 text-[10px] text-sl-dim",
                  mono && "font-mono"
                )}
              >
                {n}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** رقاقة قدرة تنفيذ (✓) */
function ExecChip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1.5 text-[11px] font-bold text-emerald-200">
      <CircleCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {label}
    </span>
  );
}

/** ناتج آخر عملية للجلسة (pre monospace) */
interface OutputState {
  label: string;
  text: string;
  ok: boolean;
}

// ─── بطاقة جلسة ساندبوكس واحدة ───────────────────────────────────
function SessionCard({
  s,
  cmds,
  setCmd,
  pkgs,
  setPkg,
  mgrs,
  setMgr,
  busy,
  onExec,
  onInstall,
  onOutputs,
  onDestroy,
  output,
}: {
  s: SandboxSession;
  cmds: string;
  setCmd: (v: string) => void;
  pkgs: string;
  setPkg: (v: string) => void;
  mgrs: "pip" | "apt";
  setMgr: (v: "pip" | "apt") => void;
  busy: string | null;
  onExec: () => void;
  onInstall: () => void;
  onOutputs: () => void;
  onDestroy: () => void;
  output: OutputState | null;
}) {
  const dead = s.status === "expired" || s.status === "failed";
  const ttlPast = s.ttlExpiresAt ? new Date(s.ttlExpiresAt).getTime() <= Date.now() : false;

  return (
    <div className="rounded-2xl border border-sl-line bg-sl-surface2 p-3.5">
      {/* رأس الجلسة */}
      <div className="flex flex-wrap items-center gap-2">
        <span dir="ltr" className="rounded-lg bg-black/40 px-2 py-1 font-mono text-[10px] font-bold text-sl-dim">
          {s.id.slice(0, 14)}…
        </span>
        <SessionBadge status={s.status} />
        <span dir="ltr" className="min-w-0 flex-1 truncate font-mono text-[10px] text-sl-dim" title={s.image}>
          {s.image}
        </span>
      </div>

      {/* ميتاداتا */}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-sl-dim">
        <span className="inline-flex items-center gap-1">
          <Download className="h-3 w-3" aria-hidden="true" />
          المخارج: <span className="font-bold text-sl-ink tabular-nums">{arNum(s.outputsCount)}</span>
        </span>
        <span className="inline-flex items-center gap-1">
          <Clock className="h-3 w-3" aria-hidden="true" />
          {s.createdAt ? `اتعملت ${relTimeAr(s.createdAt)}` : "—"}
        </span>
        <span className={cn("inline-flex items-center gap-1 font-bold", ttlPast ? "text-amber-300" : "text-sl-dim")}>
          <Clock className="h-3 w-3" aria-hidden="true" />
          {s.ttlExpiresAt
            ? ttlPast
              ? "الـTTL انتهى"
              : `ينتهي ${relTimeAr(s.ttlExpiresAt)}`
            : "من غير TTL"}
        </span>
      </div>
      {s.lastError ? (
        <p dir="auto" className="mt-2 break-words rounded-xl border border-red-400/30 bg-red-400/10 p-2.5 text-[11px] leading-5 text-red-200">
          آخر خطأ: {s.lastError}
        </p>
      ) : null}

      {/* أدوات التحكم */}
      <div className="mt-3 flex flex-col gap-2.5 border-t border-sl-line/60 pt-3">
        {/* تنفيذ أمر */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`cmd-${s.id}`} className="flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
            <Terminal className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
            تنفيذ أمر جوه الكونتينر
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={`cmd-${s.id}`}
              dir="ltr"
              value={cmds}
              onChange={(e) => setCmd(e.target.value)}
              placeholder="python3 -c 'print(6*7)'"
              disabled={dead}
              className="h-11 bg-sl-bg font-mono text-start text-xs"
              aria-label="الأمر اللي هيتنفذ في الساندبوكس"
            />
            <Button
              disabled={dead || busy !== null || !cmds.trim()}
              onClick={onExec}
              className="h-11 shrink-0 gap-1.5 rounded-xl sl-grad-bg px-4 text-xs font-extrabold text-white hover:opacity-90"
              aria-label="تنفيذ الأمر"
              title={dead ? `الجلسة حالتها ${s.status} — اعمل جلسة جديدة` : "نفّذ الأمر جوه الكونتينر"}
            >
              {busy === "exec" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              نفّذ
            </Button>
          </div>
        </div>

        {/* تثبيت حزمة */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`pkg-${s.id}`} className="flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
            <Package className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
            تثبيت حزمة (جوه الكونتينر بس — الإنتاج مش بيتلمس)
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex shrink-0 overflow-hidden rounded-xl border border-sl-line" role="group" aria-label="مدير الحزم">
              {(["pip", "apt"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mgrs === m}
                  disabled={dead}
                  onClick={() => setMgr(m)}
                  className={cn(
                    "h-11 w-16 font-mono text-xs font-bold transition-colors disabled:opacity-50",
                    mgrs === m ? "sl-grad-bg text-white" : "bg-sl-bg text-sl-dim hover:text-sl-ink"
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
            <Input
              id={`pkg-${s.id}`}
              dir="ltr"
              value={pkgs}
              onChange={(e) => setPkg(e.target.value)}
              placeholder={mgrs === "pip" ? "pandas" : "jq"}
              disabled={dead}
              className="h-11 bg-sl-bg font-mono text-start text-xs"
              aria-label="اسم الحزمة"
            />
            <Button
              disabled={dead || busy !== null || !pkgs.trim()}
              onClick={onInstall}
              className="h-11 shrink-0 gap-1.5 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 text-xs font-extrabold text-amber-200 hover:bg-amber-400/20"
              aria-label="تثبيت الحزمة"
              title={dead ? `الجلسة حالتها ${s.status} — اعمل جلسة جديدة` : "ثبّت الحزمة جوه الكونتينر"}
            >
              {busy === "install" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Package className="h-4 w-4" aria-hidden="true" />
              )}
              ثبّت
            </Button>
          </div>
        </div>

        {/* أزرار: جمع المخارج + الدمار */}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={busy !== null}
            onClick={onOutputs}
            className="h-11 gap-1.5 rounded-xl border border-sl-line bg-transparent px-4 text-xs font-bold text-sl-ink hover:bg-white/5"
            aria-label="جمع مخارج الجلسة لمساحتك الدايمة"
            title="كل ملفات /workspace/generated و downloads بتتحفظ لمساحتك ومكتبتك"
          >
            {busy === "outputs" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
            جمع المخارج
          </Button>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                disabled={busy !== null}
                className="h-11 gap-1.5 rounded-xl border border-red-300/40 bg-transparent px-4 text-xs font-bold text-red-200 hover:bg-red-400/10"
                aria-label="دمار الكونتينر بتأكيد"
                title="هيجمع مخارجك الأول وبعدين يمسح الكونتينر نهائيًا"
              >
                {busy === "destroy" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                )}
                دمّر الكونتينر
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="rounded-2xl border-sl-line bg-sl-surface text-sl-ink">
              <AlertDialogHeader>
                <AlertDialogTitle className="text-base font-extrabold">
                  تدمر الساندبوكس ده نهائيًا؟
                </AlertDialogTitle>
                <AlertDialogDescription className="text-xs leading-6 text-sl-dim">
                  هنجمع مخارجك (<span dir="ltr" className="font-mono">/workspace/generated</span> و
                  <span dir="ltr" className="font-mono">downloads</span>) لمساحتك الدايمة ومكتبتك الأول،
                  وبعدين الكونتينر بيتمسح نهائيًا — مفيش رجوع بعدها.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter className="gap-2">
                <AlertDialogCancel className="h-11 rounded-xl border-sl-line px-4 text-xs font-bold">
                  لأ، سيبه
                </AlertDialogCancel>
                <AlertDialogAction
                  onClick={onDestroy}
                  className="h-11 gap-1.5 rounded-xl border border-red-300/40 bg-red-400/15 px-4 text-xs font-extrabold text-red-200 hover:bg-red-400/25"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  ادمّره واجمع مخارجي
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>

        {/* ناتج آخر عملية */}
        {output ? (
          <div className="flex flex-col gap-1">
            <p className={cn("text-[11px] font-bold", output.ok ? "text-emerald-300" : "text-red-300")}>
              {output.label} {output.ok ? "✓" : "✗"}
            </p>
            <pre
              dir="ltr"
              className="slim-scroll max-h-64 overflow-y-auto rounded-xl border border-sl-line bg-black/50 p-3 text-start font-mono text-[11px] leading-5 text-sl-dim"
            >
              {output.text || "(فاضي)"}
            </pre>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function SandboxPage() {
  const [payload, setPayload] = useState<SandboxPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // حالة لكل جلسة (id → …)
  const [cmds, setCmds] = useState<Record<string, string>>({});
  const [pkgs, setPkgs] = useState<Record<string, string>>({});
  const [mgrs, setMgrs] = useState<Record<string, "pip" | "apt">>({});
  const [busy, setBusy] = useState<Record<string, string | null>>({});
  const [outputs, setOutputs] = useState<Record<string, OutputState>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // SIDEBAR-AUDIT-FIX — مهلة صريحة (35 ثانية) بدل الانتظار
      // اللانهائي؛ عند انتهائها تظهر شارة خطأ مع زر إعادة محاولة
      // (موجود أصلًا في الصفحة) بدل هيكل تحميل دائم.
      const res = await fetch("/selena/api/sandbox", { cache: "no-store", credentials: "include", signal: AbortSignal.timeout(35000) });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(d.error?.message ?? `فشل النداء (${res.status})`);
      }
      setPayload((await res.json()) as SandboxPayload);
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
      setError(isTimeout ? "انتهت مهلة تحميل الساندبوكس (35 ثانية) — جرّب إعادة المحاولة" : (err as Error).message ?? "تعذر تحميل الساندبوكس");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // ── POST عام على /selena/api/sandbox ────────────────────────────
  const post = async (body: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> => {
    const res = await fetch("/selena/api/sandbox", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, data };
  };

  const create = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const r = await post({ action: "create" });
      if (!r.ok) {
        const msg = (r.data.error as { message?: string } | undefined)?.message ?? `فشل الإنشاء (${r.status})`;
        toast({ title: "الساندبوكس مش متاح دلوقتي", description: msg, variant: "destructive" });
        return;
      }
      toast({
        title: "الساندبوكس اتعمل 🐳",
        description: (r.data.messageAr as string | undefined) ?? "بكل قدرات المنصة المكتشفة وبياناتك بس",
      });
      await load();
    } catch {
      toast({ title: "مفيش اتصال بالسيرفر — جرّب تاني", variant: "destructive" });
    } finally {
      setCreating(false);
    }
  };

  const runAction = async (
    s: SandboxSession,
    kind: "exec" | "install" | "outputs" | "destroy",
    body: Record<string, unknown>,
    labelAr: string
  ) => {
    if (busy[s.id]) return;
    setBusy((b) => ({ ...b, [s.id]: kind }));
    try {
      const r = await post({ sessionId: s.id, ...body });
      const errObj = r.data.error as { message?: string } | undefined;
      const showInline = (text: string, ok: boolean) =>
        setOutputs((o) => ({ ...o, [s.id]: { label: labelAr, text, ok } }));

      // exec/install بيرجعوا شكل نتيجة {ok, output, error} حتى مع HTTP 400
      // (أمر رجع exit ≠ 0 = ناتج حقيقي بيتعرض — مش خطأ سيرفر)
      const isResultShape =
        (kind === "exec" || kind === "install") && r.data && ("ok" in r.data || "output" in r.data);

      if (isResultShape) {
        const okFlag = r.data.ok === true;
        showInline(String(r.data.output ?? r.data.error ?? "(من غير ناتج)"), okFlag);
        if (!okFlag) {
          toast({
            title: `${labelAr}: الأمر رجع خطأ`,
            description: String(r.data.error ?? "").slice(0, 120) || "شوف الناتج تحت",
            variant: "destructive",
          });
        }
      } else if (!r.ok) {
        // خطأ سيرفر حقيقي (sessionId مفقود / مش بتاعتك / 401…)
        const msg = errObj?.message ?? `العملية فشلت (${r.status})`;
        showInline(msg, false);
        toast({ title: `${labelAr} فشلت`, description: msg.slice(0, 160), variant: "destructive" });
      } else if (kind === "outputs") {
        if (r.data.ok === false) {
          const msg = String(r.data.error ?? "تعذر جمع المخارج");
          showInline(msg, false);
          toast({ title: "جمع المخارج فشل", description: msg.slice(0, 160), variant: "destructive" });
        } else {
          const files = Array.isArray(r.data.files) ? (r.data.files as string[]) : [];
          showInline(
            files.length
              ? `اتحفظت الملفات دي لمساحتك الدايمة ومكتبتك:\n${files.join("\n")}`
              : "مفيش ملفات مخارج في /workspace/generated أو downloads لسه",
            true
          );
          toast({
            title: "المخارج اتجمعت ✓",
            description: (r.data.messageAr as string | undefined) ?? `اتجمعت ${r.data.saved ?? 0} ملف`,
          });
        }
      } else {
        // destroy — نجاح (الفشل بيتلقط فوق في !r.ok)
        toast({
          title: "الكونتينر اتمسح 🧹",
          description: (r.data.messageAr as string | undefined) ?? "ومخارجك اتجمعت الأول",
        });
        await load();
        return;
      }
      // تحديث العدادات (outputsCount بيتغير)
      if (kind === "outputs") await load();
    } catch {
      toast({ title: "مفيش اتصال بالسيرفر — جرّب تاني", variant: "destructive" });
    } finally {
      setBusy((b) => ({ ...b, [s.id]: null }));
    }
  };

  const m = payload?.manifest;
  const exec = m?.execution;
  const fs = m?.fileSystem;
  // تطبيع كل القوايم والأعداد من رد السيرفر (ضد الحقول الناقصة)
  const toolsNames = arr(m?.tools?.names);
  const skillsNames = arr(m?.skills?.names);
  const mcpNames = arr(m?.mcp?.names);
  const agentsNames = arr(m?.agents?.names);
  const subagentsNames = arr(m?.subagents?.names); // الباك-إند مبيبعتش أسماء للـsubagents — فاضية بأمانة
  const providersNames = arr(m?.providers?.names);
  const modelsSample = arr(m?.models?.sample);
  const rpcNames = arr(m?.rpc?.names);
  const servicesList = arr(m?.services);

  const content = (
    <>
      {/* حالة Docker (صادقة من السيرفر) */}
      {payload ? (
        payload.available ? (
          <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-4">
            <CircleCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
            <p className="text-sm font-bold leading-6 text-emerald-200">
              Docker شغال — {payload.availableNoteAr}
            </p>
          </div>
        ) : (
          <div className="flex items-start gap-2.5 rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4">
            <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
            <p className="min-w-0 flex-1 text-sm font-bold leading-6 text-amber-200">
              {payload.availableNoteAr}
            </p>
          </div>
        )
      ) : null}

      {/* إنشاء + الحدود */}
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button
          disabled={!payload?.available || creating}
          onClick={() => void create()}
          className="h-11 gap-2 rounded-xl sl-grad-bg px-6 text-xs font-extrabold text-white hover:opacity-90"
          aria-label="إنشاء ساندبوكس جديد"
          title={
            payload?.available
              ? "كونتينر جديد بكل قدرات المنصة — بيتمسح بعد ٢٤ ساعة"
              : payload?.availableNoteAr ?? "الدولة لسه بتتحمل"
          }
        >
          {creating ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              بيعمل الكونتينر…
            </>
          ) : (
            <>
              <Container className="h-4 w-4" aria-hidden="true" />
              أنشئ ساندبوكس
            </>
          )}
        </Button>
        {payload?.limits ? (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-sl-dim">
            <span>الحدود: <span dir="ltr" className="font-bold text-sl-ink tabular-nums">{payload.limits.memory}</span> رام</span>
            <span><span dir="ltr" className="font-bold text-sl-ink tabular-nums">{payload.limits.cpus}</span> CPU</span>
            <span>TTL <span className="font-bold text-sl-ink">{arNum(payload.limits.ttlHours)}</span> ساعة</span>
            <span>تثبيت الحزم: <span className="font-bold text-sl-ink">داخل الكونتينر بس</span></span>
          </p>
        ) : null}
      </div>

      {/* ═══ Manifest القدرات ═══ */}
      {m ? (
        <SectionCard
          title="قدرات المنصة المدمجة (Manifest)"
          desc={`كل اللي الساندبوكس بيقدر يعمله — اتبنى ${relTimeAr(m.builtAt)} من مصادر المنصة الحقيقية`}
          actions={<StatusBadge status={m.environment === "production" ? "production" : (m.environment ?? "—")} />}
        >
          {/* كروت إحصائية */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="الأدوات" value={arNum(num(m.tools?.total))} tone="good" hint="قابلة للاستدعاء جوه الجلسة" />
            <StatCard
              label="المهارات"
              value={arNum(num(m.skills?.total))}
              hint={m.skills?.discovered ? "اكتشاف حي" : "سجلات المنصة"}
            />
            <StatCard
              label="MCP Servers"
              value={arNum(num(m.mcp?.servers))}
              hint={`${arNum(num(m.mcp?.tools))} أداة MCP · ${m.mcp?.discovered ? "اكتشاف حي" : "سجلات المنصة"}`}
            />
            <StatCard
              label="الوكلاء"
              value={arNum(num(m.agents?.total))}
              hint={m.agents?.discovered ? "اكتشاف حي" : "سجلات المنصة"}
            />
            <StatCard label="Subagents" value={arNum(num(m.subagents?.total))} hint={m.subagents?.discovered ? "اكتشاف حي" : "سجلات المنصة"} />
            <StatCard label="المزودين" value={arNum(num(m.providers?.total))} hint="مزودين الموديلات" />
            <StatCard label="الموديلات" value={arNum(num(m.models?.total))} hint="متاحة للتنفيذ" />
            <StatCard
              label="RPC"
              value={`${arNum(num(m.rpc?.internal))} / ${arNum(num(m.rpc?.platform))}`}
              hint="داخلي / بوابة المنصة"
            />
          </div>

          {/* أوسمة المصدر (صادقة) */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold text-sl-dim">مصدر الاكتشاف:</span>
            <DiscoveryBadge discovered={m.skills?.discovered} />
            {m.skills?.source ? (
              <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-sl-dim" dir="auto">
                مهارات: {m.skills.source}
              </span>
            ) : null}
            {m.mcp?.source ? (
              <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-sl-dim" dir="auto">
                MCP: {m.mcp.source}
              </span>
            ) : null}
            {m.agents?.source ? (
              <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-sl-dim" dir="auto">
                وكلاء: {m.agents.source}
              </span>
            ) : null}
          </div>

          {/* قوايم الأسماء (قابلة للتوسيع) */}
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <NamesList label="الأدوات" names={toolsNames} />
            <NamesList label="المهارات" names={skillsNames} />
            <NamesList label="MCP" names={mcpNames} />
            <NamesList label="الوكلاء و Subagents" names={[...agentsNames, ...subagentsNames]} />
            <NamesList label="المزودين" names={providersNames} mono={false} />
            <NamesList label="عيّنة الموديلات" names={modelsSample} />
            <NamesList label="RPC داخلي" names={rpcNames} />
            <NamesList label="خدمات المنصة" names={servicesList} mono={false} />
          </div>
          {skillsNames.length === 0 && mcpNames.length === 0 ? (
            <p className="mt-2 text-[11px] leading-5 text-sl-dim">
              مفيش مهارات/MCP مكتشفة بالاسم على البيئة دي — الأعداد فوق من مصادر المنصة زي ما هي (من غير تزوير).
            </p>
          ) : null}

          {/* قدرات التنفيذ */}
          {exec ? (
            <div className="mt-3 flex flex-col gap-2 rounded-xl border border-sl-line bg-sl-bg p-3">
              <p className="text-[11px] font-bold text-sl-dim">قدرات التنفيذ جوه الكونتينر</p>
              <div className="flex flex-wrap gap-1.5">
                <ExecChip label={exec.python ? "Python ✓" : "Python ✗"} />
                <ExecChip label={exec.node ? "Node ✓" : "Node ✗"} />
                <ExecChip label="تثبيت حزم (داخل الكونتينر)" />
                <ExecChip label={`TTL ${arNum(num(exec.ttlHours) || payload?.limits?.ttlHours || 24)} ساعة`} />
                {fs?.userIsolation ? <ExecChip label="عزل الملفات ✓" /> : null}
                {fs?.persistentOutputs ? <ExecChip label="مخارج بتتخزن ✓" /> : null}
              </div>
              {fs?.workspace ? (
                <p className="text-[11px] leading-5 text-sl-dim">
                  مساحة الشغل: <span dir="ltr" className="font-mono text-sl-ink">{fs.workspace}</span>
                  {" "}(رفع مخصص لحسابك — بياناتك بس، ومفيش مستخدم تاني بيشوفها).
                </p>
              ) : null}
            </div>
          ) : null}
        </SectionCard>
      ) : null}

      {/* ═══ الجلسات ═══ */}
      <SectionCard
        title="جلساتك"
        desc="كل جلسة كونتينر معزول ببياناتك بس — بينتهي تلقائيًا بعد ٢٤ ساعة (أو لما تدمره بنفسك)"
        actions={
          payload ? (
            <span className="text-[11px] font-bold text-sl-dim tabular-nums">
              {arNum(payload.sessions.length)} جلسة
            </span>
          ) : null
        }
      >
        {!payload || payload.sessions.length === 0 ? (
          <EmptyState
            icon="🐳"
            text={
              payload?.available
                ? "معندكش جلسات ساندبوكس لسه — دوس «أنشئ ساندبوكس» فوق وابدأ شغل حقيقي بكل قدرات المنصة."
                : "معندكش جلسات — وDocker مش متاح على البيئة دي دلوقتي (القدرات فوق حقيقية والتنفيذ هيشتغل على سيرفر الإنتاج)."
            }
          />
        ) : (
          <div className="flex flex-col gap-3">
            {payload.sessions.map((s) => (
              <SessionCard
                key={s.id}
                s={s}
                cmds={cmds[s.id] ?? ""}
                setCmd={(v) => setCmds((c) => ({ ...c, [s.id]: v }))}
                pkgs={pkgs[s.id] ?? ""}
                setPkg={(v) => setPkgs((p) => ({ ...p, [s.id]: v }))}
                mgrs={mgrs[s.id] ?? "pip"}
                setMgr={(v) => setMgrs((g) => ({ ...g, [s.id]: v }))}
                busy={busy[s.id] ?? null}
                output={outputs[s.id] ?? null}
                onExec={() =>
                  void runAction(s, "exec", { action: "exec", command: cmds[s.id] ?? "" }, "تنفيذ أمر")
                }
                onInstall={() =>
                  void runAction(
                    s,
                    "install",
                    { action: "install", package: pkgs[s.id] ?? "", manager: mgrs[s.id] ?? "pip" },
                    `تثبيت ${mgrs[s.id] ?? "pip"}`
                  )
                }
                onOutputs={() => void runAction(s, "outputs", { action: "outputs" }, "جمع المخارج")}
                onDestroy={() => void runAction(s, "destroy", { action: "destroy" }, "دمار الكونتينر")}
              />
            ))}
          </div>
        )}
      </SectionCard>

      {/* ملاحظة أمانة */}
      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">أمانة كاملة:</strong> حالة Docker والقدرات كلها بتتقرا من السيرفر
        مباشرة — لو التنفيذ مش متاح على البيئة دي هتشوف السبب الحقيقي هنا (من غير أي محاكاة). كل أوامرك
        بتتنفذ جوه كونتينر معزول بمساحة <span dir="ltr" className="font-mono">/workspace</span> الخاصة
        بحسابك، وبيتم مسحه بعد ٢٤ ساعة أو لما تدمره — مع جمع مخارجك لمساحتك الدايمة ومكتبتك الأول.
      </p>
    </>
  );

  return (
    <PageFrame
      title="الساندبوكس"
      icon="🐳"
      subtitle="بيئة تنفيذ كاملة بكل قدرات المنصة — مؤقتة (٢٤ ساعة) وبياناتك بس"
      actions={<RefreshBtn onClick={() => void load()} loading={loading} />}
    >
      {error ? (
        <ErrorBanner error={error} onRetry={() => void load()} />
      ) : loading && !payload ? (
        <PageSkeleton rows={6} />
      ) : (
        content
      )}
    </PageFrame>
  );
}
