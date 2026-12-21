// ═══════════════════════════════════════════════════════════════════
// صفحة المطوّرين (Developer/API) — منصة سيلينا كـAPI قابلة للاستهلاك
// الخارجي (2026-10-17):
//   • إنشاء/إلغاء/تدوير مفاتيح الـAPI (المفتاح يظهر مرة واحدة)
//   • صلاحية اختيارية للمفتاح (expiresInDays) + عرض تاريخ الانتهاء
//   • الـscopes لكل مفتاح (المفتاح وارث صلاحيات حسابه — لا يرفع شيئًا)
//   • الـBase URL الكامل + الإصدار + التوافق مع OpenAI + أمثلة (curl)
//   • حدود الاستخدام + عدّاد استخدام كل مفتاح
//   • قائمة الموديلات ومعرّفاتها (نفس مصدر /api/v1/models)
//   • اختبار MCP حي للمفتاح الجديد (initialize + tools/list)
//   • خادم MCB/MCP — سيلينا كمزوّد قدرات لاكتشاف الأنظمة الخارجية
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, Loader2, Plus, RotateCw, ShieldCheck, Terminal, Trash2, Zap } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import { PageFrame, RefreshBtn, SectionCard, StatCard, StatusBadge, PageSkeleton, EmptyState, ErrorBanner } from "./page-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface KeyRow {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  appName: string | null;
  status: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
  requestCount: number;
}

interface KeysPayload {
  keys: KeyRow[];
  total: number;
  maxKeys: number;
  availableScopes: string[];
}

interface ModelsPayload {
  plan: string;
  paying: boolean;
  roster: Array<{ id: string; key: string; name: string; provider: string; paidOnly: boolean; available: boolean }>;
  catalog: Array<{ id: string; name: string; provider: string; available: boolean }>;
  note?: string;
}

const SCOPE_AR: Record<string, string> = {
  chat: "محادثة",
  sessions: "جلسات الوكيل",
  models: "موديلات",
  conversations: "محادثات الواجهة",
  files: "ملفات",
  memory: "ذاكرة",
  usage: "استهلاك",
  subscriptions: "باقة",
  subagents: "وكلاء فرعيون",
  tasks: "مهام مجدولة",
  voice: "تفريغ صوت",
  vision: "تحليل صور",
  mcp: "MCB/MCP",
};

// خيارات صلاحية المفتاح (expiresInDays — null = بدون انتهاء)
const EXPIRY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "0", label: "بدون انتهاء" },
  { value: "7", label: "٧ أيام" },
  { value: "30", label: "٣٠ يومًا" },
  { value: "90", label: "٩٠ يومًا" },
  { value: "365", label: "سنة" },
];

type KeyTestState = { status: "idle" | "running" | "ok" | "fail"; detail: string };

function timeAgoAr(v: string | null): string {
  if (!v) return "—";
  const t = Date.parse(v);
  if (Number.isNaN(t)) return v;
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 1) return "الآن";
  if (mins < 60) return `قبل ${mins} دقيقة`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `قبل ${hrs} ساعة`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `قبل ${days} يوم`;
  return new Date(t).toLocaleDateString("ar-EG", { year: "numeric", month: "short", day: "numeric" });
}

/** عرض تاريخ انتهاء صلاحية المفتاح (عربي + وسم المنتهي). */
function formatExpiryAr(v: string | null): { text: string; expired: boolean } {
  if (!v) return { text: "بدون انتهاء", expired: false };
  const t = Date.parse(v);
  if (Number.isNaN(t)) return { text: v, expired: false };
  const days = Math.ceil((t - Date.now()) / 86400000);
  const dateAr = new Date(t).toLocaleDateString("ar-EG", { year: "numeric", month: "short", day: "numeric" });
  if (days < 0) return { text: `منتهي (${dateAr})`, expired: true };
  if (days === 0) return { text: "ينتهي اليوم", expired: false };
  if (days <= 30) return { text: `ينتهي بعد ${days} يوم`, expired: false };
  return { text: `ينتهي ${dateAr}`, expired: false };
}

function CopyBtn({ text, label }: { text: string; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => toast({ description: "تم النسخ ✓" }));
      }}
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
    >
      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

export default function DeveloperPage() {
  const user = useSelena((s) => s.user);
  const [data, setData] = useState<KeysPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  // ── النفق: حالة وقوف المستخدم في الطابور ──
  const [queueState, setQueueState] = useState<{ active: boolean; position: number; depth: number; estimatedWaitSec: number | null }>({
    active: false,
    position: 0,
    depth: 0,
    estimatedWaitSec: null,
  });
  const [newName, setNewName] = useState("");
  const [newApp, setNewApp] = useState("");
  const [newScopes, setNewScopes] = useState<string[]>(["chat", "models", "usage"]);
  const [newExpiry, setNewExpiry] = useState("0");
  const [freshKey, setFreshKey] = useState<string | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [baseUrl, setBaseUrl] = useState("/api/v1");
  const [modelsData, setModelsData] = useState<ModelsPayload | null>(null);
  const [testState, setTestState] = useState<KeyTestState>({ status: "idle", detail: "" });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/selena/api/developer/keys", { cache: "no-store" });
      if (!res.ok) throw new Error(`(${res.status})`);
      setData((await res.json()) as KeysPayload);
    } catch (e) {
      setError((e as Error).message || "تعذر تحميل المفاتيح");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Base URL كامل من نفس الأصل — يشتغل على أي دومين (بلا hardcode)
  useEffect(() => {
    try {
      if (typeof window !== "undefined") setBaseUrl(window.location.origin + "/api/v1");
    } catch {
      /* يفضل النسبي */
    }
  }, []);

  // الموديلات (نفس مصدر /api/v1/models — بجلسة المستخدم)
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/selena/api/developer/models", { cache: "no-store" });
        if (!res.ok) return;
        const j = (await res.json()) as ModelsPayload;
        if (alive) setModelsData(j);
      } catch {
        /* هادية — الكارت يفضل مع التشكيلة الأساسية */
      }
    })();
    return () => {
      alive = false;
    };
  }, [user?.userId, user?.plan]);

  const createKey = useCallback(async () => {
    setCreating(true);
    try {
      // ── النفق (key-queue): لو فيه زحمة، السيرفر يرجّع 202 + jobId،
      // وإحنا نعرض للمستخدم إنه في الطابور ونستنى دوره لحد ما المفتاح يجهز.
      const payload = {
        name: newName || "مفتاح API",
        scopes: newScopes,
        appName: newApp || null,
        expiresInDays: newExpiry !== "0" ? Number(newExpiry) : undefined,
      };

      let res = await fetch("/selena/api/api/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      // زحمة → المستخدم واقف في الطابور: نستنى دوره
      if (res.status === 202) {
        const q = (await res.json().catch(() => ({}))) as {
          jobId?: string;
          position?: number;
          queueDepth?: number;
          estimatedWaitSec?: number | null;
        };
        setQueueState({
          active: true,
          position: q.position ?? 1,
          depth: q.queueDepth ?? q.position ?? 1,
          estimatedWaitSec: q.estimatedWaitSec ?? null,
        });
        toast({
          // PROMPT3-FINAL: لا تقدير مختلق (كان position×15 ثانية) —
          // إن وُجد تقدير مقاس من السيرفر يُعرض، وإلا «بالدور» فقط.
          description: q.estimatedWaitSec
            ? `آسفين على التأخير 🙏 فيه ضغط كبير على السيرفر — إنت رقم ${q.position ?? 1} في الطابور، الرد ممكن يتأخر حوالي ${q.estimatedWaitSec} ثانية`
            : `آسفين على التأخير 🙏 فيه ضغط كبير على السيرفر — إنت رقم ${q.position ?? 1} في الطابور، وطلبك هيتنفذ بالدور`,
        });

        // نفضل نسأل على الحالة كل 2.5 ثانية
        const jobId = q.jobId;
        for (let i = 0; i < 240 && jobId; i++) {
          await new Promise((r) => setTimeout(r, 2500));
          const stRes = await fetch(`/selena/api/api/queue/status?id=${encodeURIComponent(jobId)}`, {
            cache: "no-store",
          });
          if (stRes.status === 404) break;
          const st = (await stRes.json().catch(() => ({}))) as {
            status?: string;
            position?: number | null;
            depth?: number;
            estimatedWaitSec?: number | null;
            result?: { key?: string };
            error?: { message?: string };
          };
          if (st.status === "queued") {
            setQueueState({
              active: true,
              position: st.position ?? 1,
              depth: st.depth ?? 1,
              estimatedWaitSec: st.estimatedWaitSec ?? null,
            });
            continue;
          }
          if (st.status === "done" && st.result?.key) {
            setQueueState({ active: false, position: 0, depth: 0, estimatedWaitSec: null });
            setFreshKey(st.result.key);
            setTestState({ status: "idle", detail: "" });
            setNewName("");
            setNewApp("");
            toast({ description: "جهز دورك — المفتاح اتعمل، احفظه دلوقتي" });
            await load();
            return;
          }
          if (st.status === "error") {
            setQueueState({ active: false, position: 0, depth: 0, estimatedWaitSec: null });
            toast({ description: st.error?.message ?? "تعذر إنشاء المفتاح", variant: "destructive" });
            return;
          }
        }
        setQueueState({ active: false, position: 0, depth: 0, estimatedWaitSec: null });
        return;
      }

      const j = (await res.json().catch(() => ({}))) as { key?: string; row?: KeyRow; error?: { message?: string } };
      if (!res.ok || !j.key) {
        toast({ description: j.error?.message ?? "تعذر إنشاء المفتاح", variant: "destructive" });
        return;
      }
      setFreshKey(j.key);
      setTestState({ status: "idle", detail: "" });
      setNewName("");
      setNewApp("");
      toast({ description: "المفتاح اتعمل — احفظه دلوقتي (مش هيتعرض تاني)" });
      await load();
    } finally {
      setCreating(false);
    }
  }, [newName, newApp, newScopes, newExpiry, load]);

  const revokeKey = useCallback(async (id: string) => {
    const res = await fetch(`/selena/api/developer/keys/${id}`, { method: "DELETE" });
    if (res.ok) {
      toast({ description: "المفتاح اتلغى — أي طلب بيه هيرفض فورًا" });
      await load();
    } else {
      toast({ description: "تعذر إلغاء المفتاح", variant: "destructive" });
    }
  }, [load]);

  // تدوير: مفتاح جديد بنفس الاسم والscopes — السر الجديد يظهر مرة واحدة
  const rotateKey = useCallback(async (id: string) => {
    setRotatingId(id);
    try {
      const res = await fetch(`/selena/api/developer/keys/${id}/rotate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const j = (await res.json().catch(() => ({}))) as { key?: string; error?: { message?: string } };
      if (!res.ok || !j.key) {
        toast({ description: j.error?.message ?? "تعذر تدوير المفتاح", variant: "destructive" });
        return;
      }
      setFreshKey(j.key);
      setTestState({ status: "idle", detail: "" });
      toast({ description: "المفتاح اتدوّر — القديم اتلغى فورًا، احفظ الجديد دلوقتي" });
      await load();
    } finally {
      setRotatingId(null);
    }
  }, [load]);

  // اختبار حي للمفتاح: /api/v1/me ثم MCP initialize + tools/list
  const testKey = useCallback(async (key: string) => {
    setTestState({ status: "running", detail: "جاري الفحص…" });
    try {
      const meRes = await fetch("/api/v1/me", { headers: { Authorization: `Bearer ${key}` } });
      if (!meRes.ok) {
        const meErr = (await meRes.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
        setTestState({
          status: "fail",
          detail: `/api/v1/me → ${meRes.status}${meErr.error?.code ? ` (${meErr.error.code})` : ""} — ${meErr.error?.message ?? "المفتاح مش شغال"}`,
        });
        return;
      }
      const initRes = await fetch("/api/v1/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "selena-dev-page-test", version: "1.0.0" },
          },
        }),
      });
      const init = (await initRes.json().catch(() => ({}))) as {
        result?: { protocolVersion?: string };
        error?: { message?: string };
      };
      if (init.error) {
        setTestState({ status: "fail", detail: `MCP initialize → ${init.error.message ?? "مرفوض"}` });
        return;
      }
      const toolsRes = await fetch("/api/v1/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      });
      const tools = (await toolsRes.json().catch(() => ({}))) as {
        result?: { tools?: unknown[] };
        error?: { message?: string };
      };
      if (tools.error) {
        setTestState({ status: "fail", detail: `MCP tools/list → ${tools.error.message ?? "مرفوض"}` });
        return;
      }
      const count = tools.result?.tools?.length ?? 0;
      setTestState({
        status: "ok",
        detail:
          count === 0
            ? "المفتاح شغال ✓ لكن قائمة الأدوات فاضية — مفتاح mcp فقط يرى أدوات فارغة؛ أضف scopes الأدوات (chat · models · files · memory · subscriptions · usage)"
            : `المفتاح شغال ✓ MCP ${init.result?.protocolVersion ?? "2025-06-18"} · ${count} أداة متاحة لمفتاحك`,
      });
    } catch (e) {
      setTestState({ status: "fail", detail: `فشل الاتصال: ${(e as Error).message ?? "network"}` });
    }
  }, []);

  const activeKeys = data?.keys.filter((k) => k.status === "active") ?? [];
  const totalCalls = data?.keys.reduce((s, k) => s + (k.requestCount || 0), 0) ?? 0;
  const plan = user?.plan ?? modelsData?.plan ?? "free";

  return (
    <PageFrame
      title="المطوّرون · API سيلينا"
      icon="🧩"
      subtitle="منصة سيلينا كـAI Backend — REST + OpenAI-compatible + MCB/MCP للمنتجات الخارجية"
      actions={<RefreshBtn onClick={() => void load()} loading={loading} />}
    >
      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : error ? (
        <ErrorBanner error={error} onRetry={() => void load()} />
      ) : (
        <div className="slim-scroll min-h-0 flex-1 overflow-y-auto p-4 pb-24">
          <div className="mx-auto flex max-w-4xl flex-col gap-4">

            {/* البطاقات العلوية */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard label="مفاتيح نشطة" value={`${activeKeys.length}/${data?.maxKeys ?? 8}`} />
              <StatCard label="نداءات API" value={String(totalCalls)} />
              <StatCard label="الإصدار" value="v1 + OpenAI-compat" />
              <StatCard label="الباقة (تحكم كل شيء)" value={plan} />
            </div>

            {/* المفتاح الجديد — يظهر مرة واحدة */}
            {freshKey ? (
              <div className="rounded-2xl border border-emerald-300/30 bg-emerald-300/5 p-4">
                <div className="mb-2 flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                  <p className="text-sm font-bold text-emerald-200">احفظ المفتاح دلوقتي — مش هيتعرض تاني</p>
                </div>
                <div className="flex items-center gap-2">
                  <code dir="ltr" className="slim-scroll min-w-0 flex-1 overflow-x-auto rounded-xl bg-black/40 px-3 py-2 font-mono text-xs text-emerald-200">
                    {freshKey}
                  </code>
                  <CopyBtn text={freshKey} label="نسخ المفتاح" />
                </div>
                <p className="mt-2 text-xs text-sl-dim">استخدمه في الهيدر: <code dir="ltr" className="rounded bg-black/30 px-1">Authorization: Bearer {freshKey.slice(0, 15)}…</code></p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => void testKey(freshKey)} disabled={testState.status === "running"}>
                    {testState.status === "running" ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Zap className="h-4 w-4" aria-hidden="true" />
                    )}
                    اختبر المفتاح
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setFreshKey(null);
                      setTestState({ status: "idle", detail: "" });
                    }}
                  >
                    <Check className="h-4 w-4" aria-hidden="true" /> حفظته
                  </Button>
                </div>
                {testState.status !== "idle" ? (
                  <p
                    dir="auto"
                    className={cn(
                      "mt-2 text-xs leading-5",
                      testState.status === "ok" ? "text-emerald-200" : testState.status === "fail" ? "text-red-300" : "text-sl-dim"
                    )}
                  >
                    {testState.detail}
                  </p>
                ) : null}
                <p className="mt-2 text-xs leading-5 text-sl-dim">
                  توجيه الـscopes: مفتاح بـscope «MCB/MCP» فقط هيرى قائمة أدوات فاضية — كل أداة محتاجة scope-ها
                  (chat · models · files · memory · subscriptions · usage).
                </p>
              </div>
            ) : null}

            {/* إنشاء مفتاح */}
            <SectionCard
              title="إنشاء مفتاح API جديد"
              desc="المفتاح بيرث صلاحيات حسابك — الباقة تحكم الموديلات والحدود، والعزل بيضمن إن مفتاحك ما يلمسش غير بياناتك"
            >
              <div className="flex flex-col gap-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="dev-key-name" className="mb-1 block text-xs text-sl-dim">اسم المفتاح</label>
                    <Input id="dev-key-name" dir="auto" placeholder="مثال: تطبيق الموبايل" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} />
                  </div>
                  <div>
                    <label htmlFor="dev-key-app" className="mb-1 block text-xs text-sl-dim">اسم المنتج/التطبيق (اختياري)</label>
                    <Input id="dev-key-app" dir="ltr" placeholder="Hermes Mobile / My SaaS" value={newApp} onChange={(e) => setNewApp(e.target.value)} maxLength={80} />
                  </div>
                </div>
                <div>
                  <p className="mb-2 text-xs text-sl-dim">الصلاحيات (scopes) — قلّلها بقدر ما تحتاج</p>
                  <div className="flex flex-wrap gap-2">
                    {(data?.availableScopes ?? []).map((s) => {
                      const on = newScopes.includes(s);
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setNewScopes((prev) => (on ? prev.filter((x) => x !== s) : [...prev, s]))}
                          aria-pressed={on}
                          className={cn(
                            "rounded-full border px-3 py-1.5 text-xs transition-colors",
                            on
                              ? "border-violet-400/60 bg-violet-400/15 text-violet-200"
                              : "border-sl-line text-sl-dim hover:bg-white/5"
                          )}
                        >
                          {on ? "✓ " : ""}{SCOPE_AR[s] ?? s}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="max-w-xs">
                  <label htmlFor="dev-key-expiry" className="mb-1 block text-xs text-sl-dim">صلاحية المفتاح (انتهاء اختياري)</label>
                  <select
                    id="dev-key-expiry"
                    value={newExpiry}
                    onChange={(e) => setNewExpiry(e.target.value)}
                    className="w-full rounded-xl border border-sl-line bg-black/30 px-3 py-2 text-sm text-sl-ink outline-none focus:border-violet-400/60"
                  >
                    {EXPIRY_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value} className="bg-slate-900 text-sl-ink">
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <Button onClick={() => void createKey()} disabled={creating || queueState.active} className="w-fit">
                  {creating || queueState.active ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
                  {queueState.active ? "في الطابور..." : "إنشاء المفتاح"}
                </Button>
                {queueState.active && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="mt-3 rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-sm"
                  >
                    <p className="font-bold text-amber-200">
                      آسفين على التأخير 🙏 — إنت رقم {queueState.position} في الطابور
                    </p>
                    <p className="mt-1 text-xs text-amber-100/80">
                      فيه ضغط كبير على السيرفر حالياً والناس كلها بتكلّم سيلينا في نفس الوقت. {queueState.estimatedWaitSec ? `الرد ممكن يتأخر حوالي ${queueState.estimatedWaitSec} ثانية` : "طلبك هيتنفذ بالدور"} — سيب الصفحة مفتوحة والمفتاح هيجيلك لوحده.
                    </p>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-black/30">
                      <div
                        className="h-full rounded-full bg-amber-400 transition-all duration-700"
                        style={{
                          width: `${Math.max(4, Math.min(100, 100 - (queueState.position / Math.max(1, queueState.depth)) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </SectionCard>

            {/* المفاتيح */}
            <SectionCard title={`مفاتيحك (${data?.total ?? 0})`} desc="المفتاح الكامل مخزّن مشفّرًا (hash) — اللي بيتعرض هنا البادئة فقط">
              {!data || data.keys.length === 0 ? (
                <EmptyState text="مفيش مفاتيح لسه — أنشئ أول مفتاح فوق" icon="🧩" />
              ) : (
                <div className="max-h-96 overflow-y-auto slim-scroll flex flex-col gap-2" role="list" aria-label="قائمة مفاتيح API">
                  {data.keys.map((k) => {
                    const expiry = formatExpiryAr(k.expiresAt);
                    return (
                      <div key={k.id} role="listitem" className={cn("rounded-xl border p-3", k.status === "active" ? "border-sl-line" : "border-sl-line/50 opacity-60")}>
                        <div className="flex flex-wrap items-center gap-2">
                          <KeyRound className="h-4 w-4 text-sl-dim" aria-hidden="true" />
                          <p className="min-w-0 flex-1 truncate text-sm font-bold text-sl-ink">{k.name}</p>
                          <StatusBadge status={k.status === "active" && !expiry.expired ? "done" : "failed"} />
                          {k.status === "active" ? (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`تدوير مفتاح ${k.name}`}
                                disabled={rotatingId === k.id}
                                onClick={() => void rotateKey(k.id)}
                                className="h-8 px-2 text-violet-300 hover:bg-violet-400/10 hover:text-violet-200"
                              >
                                {rotatingId === k.id ? (
                                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                ) : (
                                  <RotateCw className="h-4 w-4" aria-hidden="true" />
                                )}
                                <span className="hidden sm:inline">تدوير</span>
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`إلغاء مفتاح ${k.name}`}
                                onClick={() => void revokeKey(k.id)}
                                className="h-8 px-2 text-red-300 hover:bg-red-400/10 hover:text-red-200"
                              >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                                <span className="hidden sm:inline">إلغاء</span>
                              </Button>
                            </>
                          ) : null}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-sl-dim">
                          <code dir="ltr" className="rounded bg-black/30 px-1.5 py-0.5 font-mono">{k.prefix}…</code>
                          {k.appName ? <span>📦 {k.appName}</span> : null}
                          <span>📞 {k.requestCount ?? 0} نداء</span>
                          <span>آخر استخدام: {timeAgoAr(k.lastUsedAt)}</span>
                          <span>أُنشئ: {timeAgoAr(k.createdAt)}</span>
                          <span className={expiry.expired ? "text-red-300" : undefined}>
                            {expiry.expired ? "⛔ " : "⏳ "}{expiry.text}
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {k.scopes.map((s) => (
                            <span key={s} className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-sl-dim">
                              {SCOPE_AR[s] ?? s}
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>

            {/* الموديلات ومعرّفاتها */}
            <SectionCard title="الموديلات ومعرّفاتها" desc="نفس مصدر /api/v1/models — انسخ المعرّف واستخدمه في model">
              {!modelsData ? (
                <p className="text-xs text-sl-dim">جاري تحميل الموديلات…</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {modelsData.roster.map((m) => (
                    <div key={m.id} className="rounded-xl border border-sl-line p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-bold text-sl-ink">{m.name}</p>
                        <StatusBadge status={m.available ? "done" : "failed"} />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-sl-dim">
                        <code dir="ltr" className="rounded bg-black/30 px-1.5 py-0.5 font-mono">{m.id}</code>
                        <CopyBtn text={m.id} label={`نسخ معرّف ${m.id}`} />
                        <span>🏭 {m.provider}</span>
                        <span>{m.available ? "متاح لباقتك" : `مدفوع — باقة ${modelsData.plan} مش بتشغّله`}</span>
                      </div>
                    </div>
                  ))}
                  <p className="text-xs leading-6 text-sl-dim">
                    كتالوج هيرمس الكامل: {modelsData.catalog.length} موديل
                    ({modelsData.catalog.filter((c) => c.available).length} متاح لباقتك) — القائمة الكاملة بمعرّفاتها:{" "}
                    <code dir="ltr" className="rounded bg-black/30 px-1">GET /api/v1/models</code> (شكل OpenAI: object/data).
                  </p>
                </div>
              )}
            </SectionCard>

            {/* التوثيق السريع */}
            <SectionCard title="التوثيق السريع" desc="كل اللي محتاجه منتج خارجي يبدأ">
              <div className="flex flex-col gap-3 text-sm">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-sl-dim">Base URL:</span>
                  <code dir="ltr" className="rounded-lg bg-black/40 px-2 py-1 font-mono text-xs text-violet-200">{baseUrl}</code>
                  <CopyBtn text={baseUrl} label="نسخ Base URL" />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-sl-dim">وثيقة الاكتشاف:</span>
                  <code dir="ltr" className="rounded-lg bg-black/40 px-2 py-1 font-mono text-xs text-violet-200">GET /api/v1</code>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-sl-dim">خادم MCB/MCP:</span>
                  <code dir="ltr" className="rounded-lg bg-black/40 px-2 py-1 font-mono text-xs text-violet-200">POST /api/v1/mcp</code>
                </div>
                <div className="rounded-xl bg-black/30 p-3">
                  <div className="mb-2 flex items-center gap-2 text-xs text-sl-dim">
                    <Terminal className="h-3.5 w-3.5" aria-hidden="true" /> مثال: OpenAI-compatible (أي عميل OpenAI)
                  </div>
                  <pre dir="ltr" className="slim-scroll overflow-x-auto font-mono text-[11px] leading-5 text-emerald-200">
{`curl ${baseUrl}/chat/completions \\
  -H "Authorization: Bearer sk-selena-v1-..." \\
  -H "Content-Type: application/json" \\
  -d '{"model":"smart-rotation","messages":[{"role":"user","content":"ازيك؟"}]}'`}
                  </pre>
                  <p className="mt-2 text-[11px] leading-5 text-sl-dim">
                    أي عميل OpenAI (openai-python/node · LangChain) يشتغل بـ base_url = <code dir="ltr" className="rounded bg-black/30 px-1">{baseUrl}</code> —
                    نفس المفتاح والباقة والفوترة، و stream:true مدعوم بشكل OpenAI chunks.
                  </p>
                </div>
                <div className="rounded-xl bg-black/30 p-3">
                  <div className="mb-2 flex items-center gap-2 text-xs text-sl-dim">
                    <Terminal className="h-3.5 w-3.5" aria-hidden="true" /> مثال: محادثة كاملة (streaming)
                  </div>
                  <pre dir="ltr" className="slim-scroll overflow-x-auto font-mono text-[11px] leading-5 text-emerald-200">
{`curl -N ${baseUrl}/chat \\
  -H "Authorization: Bearer sk-selena-v1-..." \\
  -H "Content-Type: application/json" \\
  -d '{"message":"ازيك؟","stream":true}'`}
                  </pre>
                </div>
                <div className="rounded-xl bg-black/30 p-3">
                  <div className="mb-2 flex items-center gap-2 text-xs text-sl-dim">
                    <Zap className="h-3.5 w-3.5" aria-hidden="true" /> مثال: اكتشاف قدرات سيلينا عبر MCP
                  </div>
                  <pre dir="ltr" className="slim-scroll overflow-x-auto font-mono text-[11px] leading-5 text-emerald-200">
{`curl ${baseUrl}/mcp \\
  -H "Authorization: Bearer sk-selena-v1-..." \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`}
                  </pre>
                </div>
                <ul className="list-inside list-disc text-xs leading-6 text-sl-dim">
                  <li>المفتاح وارث صلاحيات حسابك — الباقة تحكم الموديلات والحدود (مستحيل التجاوز).</li>
                  <li>الحدود: ٢٠ دور محادثة/دقيقة · ١٢٠ طلب عام/دقيقة لكل مفتاح.</li>
                  <li>الفوترة: كل نداء بيعدّي نفس بوابات الفوترة بتاعة حسابك (رصيد/حصص).</li>
                  <li>العزل: المفتاح ما يوصلش غير لملفاتك وذاكرتك وجلساتك — مستحيل يشوف بيانات غيرك.</li>
                  <li>الإلغاء فوري — والمفتاح الجديد ما بيرثش استخدام القديم. المفاتيح المنتهية بترفض فورًا (401 expired_api_key).</li>
                  <li>التدوير بينشئ مفتاح جديد بنفس الاسم والصلاحيات ويلغي القديم ذريًا.</li>
                </ul>
              </div>
            </SectionCard>

            {/* MCB */}
            <SectionCard title="سيلينا كـMCB Provider" desc="للأنظمة الوكيلة المتوافقة مع MCP — سيلينا بتقدّم قدراتها كأدوات">
              <div className="flex flex-col gap-2 text-sm leading-7 text-sl-dim">
                <p>
                  خادم <b className="text-sl-ink">Selena MCB/MCP</b> بيشتغل على <code dir="ltr" className="rounded bg-black/30 px-1">/api/v1/mcp</code> بنفس مفتاح الـAPI
                  (لازم scope «MCB/MCP»). البروتوكول: MCP Streamable HTTP — أدوات: محادثة، موديلات، ملفات، ذاكرة، باقة، استهلاك.
                </p>
                <p>
                  أي تطبيق وكيل متوافق (Claude Desktop · Hermes Mobile · منصات الوكلاء) يقدر يكتشف قدرات سيلينا
                  وياخدها كأدوات — مع نفس حدود الباقة والعزل بالظبط.
                </p>
              </div>
            </SectionCard>
          </div>
        </div>
      )}
    </PageFrame>
  );
}
