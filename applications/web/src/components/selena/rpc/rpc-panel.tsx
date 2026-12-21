// ═══════════════════════════════════════════════════════════════════
// لوحة قدرات المنصة — ميثودز RPC (بحث + مجموعات + فورم باراميترز +
// عارض نتائج JSON/نص/صورة/صوت) + تاب صفحات المنصة (نداء مباشر)
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useMemo, useState } from "react";
import { Play, Search, ChevronDown, Map, Loader2, Braces } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena } from "@/lib/selena/store";
import { selenaApi, type PlatformPageInfo, type RpcMethodInfo } from "@/lib/selena/client";
import { arNum, EmptyState, Spinner } from "../ui-bits";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const GROUPS: { id: string; labelAr: string }[] = [
  { id: "ai", labelAr: "ذكاء" },
  { id: "media", labelAr: "وسائط" },
  { id: "web", labelAr: "ويب" },
  { id: "data", labelAr: "بيانات" },
  { id: "tasks", labelAr: "مهام" },
  { id: "pets", labelAr: "حيوانات" },
  { id: "billing", labelAr: "اشتراكات" },
  { id: "platform", labelAr: "منصة" },
  { id: "admin", labelAr: "أدمن" },
  { id: "rpc", labelAr: "بوابة" },
];

// ─── result viewer ────────────────────────────────────────────────
function RpcResult({ result, error }: { result?: unknown; error?: string }) {
  const [open, setOpen] = useState(true);
  if (error) {
    return (
      <div className="mt-3 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2.5 text-sm leading-7 text-red-300">
        ⚠️ {error}
      </div>
    );
  }
  if (result === undefined || result === null) return null;

  const obj = (typeof result === "object" && result !== null
    ? result
    : null) as Record<string, unknown> | null;

  if (obj && typeof obj.audioBase64 === "string" && obj.audioBase64) {
    const mime = typeof obj.mime === "string" ? obj.mime : "audio/wav";
    return (
      <div className="mt-3">
        <audio controls className="w-full" src={`data:${mime};base64,${obj.audioBase64}`}>
          متصفحك مش بيدعم تشغيل الصوت
        </audio>
      </div>
    );
  }
  if (obj && typeof obj.imageBase64 === "string" && obj.imageBase64) {
    const mime = typeof obj.mime === "string" ? obj.mime : "image/png";
    return (
      <img
        src={`data:${mime};base64,${obj.imageBase64}`}
        alt="نتيجة توليد الصورة"
        className="mt-3 max-h-80 w-auto rounded-xl border border-sl-line"
      />
    );
  }
  if (typeof result === "string") {
    return <p className="mt-3 whitespace-pre-wrap text-sm leading-8 text-sl-ink">{result}</p>;
  }
  if (obj && typeof obj.text === "string" && Object.keys(obj).length <= 3) {
    return (
      <p className="mt-3 whitespace-pre-wrap text-sm leading-8 text-sl-ink">{String(obj.text)}</p>
    );
  }
  // JSON viewer
  let pretty = "";
  try {
    pretty = JSON.stringify(result, null, 2);
  } catch {
    pretty = String(result);
  }
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="mb-1.5 inline-flex h-8 items-center gap-1.5 rounded-lg border border-sl-line bg-sl-surface px-2.5 text-[11px] font-bold text-sl-dim hover:text-sl-ink"
        aria-expanded={open}
        aria-label="طي/فتح النتيجة"
      >
        <Braces className="h-3.5 w-3.5" aria-hidden="true" />
        النتيجة (JSON)
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !open && "-rotate-90")} aria-hidden="true" />
      </button>
      {open ? (
        <pre className="slim-scroll sl-ltr max-h-96 overflow-auto rounded-xl border border-sl-line bg-[#070b14] p-3 text-[11px] leading-6 text-[#c9d7ea]">
          {pretty}
        </pre>
      ) : null}
    </div>
  );
}

// ─── one method card ──────────────────────────────────────────────
function MethodCard({ method }: { method: RpcMethodInfo }) {
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<unknown>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  const run = async () => {
    setRunning(true);
    setResult(undefined);
    setError(undefined);
    const params: Record<string, unknown> = {};
    for (const p of method.params) {
      const v = values[p.name];
      if (v === undefined || v === "" || v === false) continue;
      if (p.type === "number") {
        const n = Number(v);
        if (Number.isFinite(n)) params[p.name] = n;
      } else if (p.type === "boolean") {
        if (v === true) params[p.name] = true;
      } else if (p.type === "object" || p.type === "array") {
        try {
          params[p.name] = JSON.parse(String(v));
        } catch {
          setError(`قيمة «${p.name}» لازم تكون JSON سليم`);
          setRunning(false);
          return;
        }
      } else {
        params[p.name] = String(v);
      }
    }
    try {
      const res = await selenaApi.rpc(method.name, params);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "فشل النداء");
    } finally {
      setRunning(false);
    }
  };

  return (
    <Collapsible className="rounded-2xl border border-sl-line bg-sl-surface">
      <CollapsibleTrigger className="group/m flex w-full items-center gap-3 px-4 py-3.5 text-start">
        <span className="text-xl" aria-hidden="true">
          {method.icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-sl-ink">{method.labelAr}</span>
          <span className="block truncate text-[11px] text-sl-dim">{method.descriptionAr}</span>
        </span>
        <ChevronDown
          className="h-4 w-4 shrink-0 text-sl-dim transition-transform group-data-[state=open]/m:rotate-180"
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="px-4 pb-4">
        {method.params.length ? (
          <div className="mb-3 flex flex-col gap-2.5">
            {method.params.map((p) => (
              <label key={p.name} className="flex flex-col gap-1">
                <span className="text-[11px] font-bold text-sl-dim">
                  {p.name}
                  {p.required ? <span className="text-red-300"> *</span> : null}
                  <span className="font-normal"> — {p.descriptionAr}</span>
                </span>
                {p.type === "boolean" ? (
                  <Switch
                    checked={values[p.name] === true}
                    onCheckedChange={(c) => setValues((v) => ({ ...v, [p.name]: c }))}
                  />
                ) : p.type === "object" || p.type === "array" ? (
                  <Textarea
                    placeholder="{ …json… }"
                    rows={2}
                    value={String(values[p.name] ?? "")}
                    onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
                    className="sl-ltr resize-none border-sl-line bg-sl-bg text-xs focus-visible:ring-violet-400"
                  />
                ) : (
                  <Input
                    type={p.type === "number" ? "number" : "text"}
                    placeholder={p.name}
                    value={String(values[p.name] ?? "")}
                    onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
                    className={cn(
                      "h-10 border-sl-line bg-sl-bg text-sm focus-visible:ring-violet-400",
                      p.type === "number" && "sl-ltr"
                    )}
                  />
                )}
              </label>
            ))}
          </div>
        ) : (
          <p className="mb-3 text-[11px] text-sl-dim">مفيش باراميترز — نداء مباشر.</p>
        )}
        <button
          type="button"
          onClick={() => void run()}
          disabled={running}
          className="sl-grad-bg inline-flex h-10 items-center gap-2 rounded-xl px-5 text-xs font-bold text-white transition-transform hover:scale-[1.02] disabled:opacity-50"
          aria-label={`تشغيل ${method.labelAr}`}
        >
          {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
          تشغيل
        </button>
        <RpcResult result={result} error={error} />
      </CollapsibleContent>
    </Collapsible>
  );
}

// ─── platform pages tab ───────────────────────────────────────────
function PlatformPagesTab() {
  const user = useSelena((s) => s.user);
  const [pages, setPages] = useState<PlatformPageInfo[] | null>(null);
  const [calling, setCalling] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, { result?: unknown; error?: string }>>({});

  useEffect(() => {
    let alive = true;
    void selenaApi
      .rpc("platform.pages", {})
      .then((res) => {
        const d = (res ?? {}) as Record<string, unknown>;
        const list = Array.isArray(d.pages) ? (d.pages as PlatformPageInfo[]) : [];
        if (alive) setPages(list);
      })
      .catch(() => {
        if (alive) setPages([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const isAdmin = user?.role === "admin" || user?.role === "superadmin";
  const visible = (pages ?? []).filter((p) => p.group === "user" || isAdmin);

  const call = async (p: PlatformPageInfo) => {
    if (!p.backend) return;
    setCalling(p.id);
    setResults((r) => ({ ...r, [p.id]: {} }));
    try {
      const res = await selenaApi.rpc("platform.call", {
        service: p.backend.service,
        path: p.backend.path,
        method: p.backend.method,
      });
      setResults((r) => ({ ...r, [p.id]: { result: res } }));
    } catch (err) {
      setResults((r) => ({
        ...r,
        [p.id]: { error: err instanceof Error ? err.message : "فشل النداء" },
      }));
    } finally {
      setCalling(null);
    }
  };

  if (!pages) {
    return (
      <div className="flex flex-col gap-2 pt-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-14 rounded-xl bg-white/5" />
        ))}
      </div>
    );
  }
  if (!visible.length) {
    return <EmptyState icon={Map} title="مفيش صفحات متاحة" subtitle="الصفحات هتظهر لما الباك-إند يرد." />;
  }

  const renderGroup = (groupId: "user" | "admin", labelAr: string) => {
    const items = visible.filter((p) => p.group === groupId);
    if (!items.length) return null;
    return (
      <div className="mb-4">
        <p className="px-1 pb-2 text-xs font-bold text-sl-dim">{labelAr}</p>
        <div className="flex flex-col gap-1.5">
          {items.map((p) => (
            <div key={p.id} className="rounded-xl border border-sl-line bg-sl-surface px-3 py-2.5">
              <div className="flex items-center gap-2.5">
                <span aria-hidden="true">{p.icon}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-sl-ink">
                  {p.labelAr}
                </span>
                {p.backend ? (
                  <button
                    type="button"
                    onClick={() => void call(p)}
                    disabled={calling === p.id}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-sl-line bg-sl-bg px-3 text-[11px] font-bold text-sl-ink hover:bg-sl-surface2 disabled:opacity-50"
                    aria-label={`نداء ${p.labelAr}`}
                  >
                    {calling === p.id ? (
                      <Spinner className="text-violet-300" />
                    ) : (
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    نداء
                  </button>
                ) : null}
              </div>
              {results[p.id] ? (
                <RpcResult result={results[p.id].result} error={results[p.id].error} />
              ) : null}
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="pt-2">
      {renderGroup("user", "صفحاتك")}
      {isAdmin ? renderGroup("admin", "صفحات الأدمن") : null}
    </div>
  );
}

// ─── the panel ────────────────────────────────────────────────────
export function RpcPanel({ open }: { open: boolean }) {
  const capabilities = useSelena((s) => s.capabilities);
  const refreshCapabilities = useSelena((s) => s.refreshCapabilities);
  // B7P1 (20261002): مجموعة ميثودز الأدمن معروضة للأدمن بس — التنفيذ
  // نفسه محمي (403) لكن الإعلان عن أسطح الإدارة لكل مستخدم إزعاج أمني.
  const userRole = useSelena((s) => s.user?.role);
  const isAdminUser = userRole === "admin" || userRole === "superadmin";
  const [query, setQuery] = useState("");
  // SIDEBAR-AUDIT (2026-11-01): قائمة الميثودز كانت لا تُحمَّل أبدًا —
  // مسار /selena/api/capabilities لا يعيد حقل methods أصلًا (searchCapabilities
  // يعيد capabilities فقط)، فكان المخزن يحمل methods=[] دائمًا واللوحة تعرض
  // "غير متاح" + "معاينة" لكل المستخدمين بمن فيهم الإنتاج. الإصلاح: اللوحة
  // تجلب كتالوجها من مصدره الحقيقي rpc.discover (مصفّى حسب الدور من
  // الخادم نفسه) عند الفتح، وتأخذ backendMode منه أيضًا (محسوب من
  // SELENA_BACKEND على الخادم). مخزن القدرات يبقى للعدّاد فقط.
  const [discovered, setDiscovered] = useState<{ methods: RpcMethodInfo[]; backendMode: "prod" | "preview" } | null>(null);

  // نجهّز القدرات عند فتح اللوحة بس (مفيش أي polling — أمر المالك على
  // التحميل الذكي). اللوحة نفسها محمّلة دايمًا لكن الفetch مرتبط بالفتح.
  useEffect(() => {
    if (!open) return;
    void refreshCapabilities();
    let alive = true;
    selenaApi
      .rpc("rpc.discover", {})
      .then((res) => {
        const d = (res ?? {}) as Record<string, unknown>;
        const list = Array.isArray(d.methods) ? (d.methods as RpcMethodInfo[]) : [];
        if (alive) setDiscovered({ methods: list, backendMode: d.backendMode === "prod" ? "prod" : "preview" });
      })
      .catch(() => {
        if (alive) setDiscovered({ methods: [], backendMode: "preview" });
      });
    return () => {
      alive = false;
    };
  }, [open, refreshCapabilities]);

  // FIX-B3 (B-13): دلالة الأرقام — العدد الأساسي = عدد الميثودز
  // الفعلية (discover.length)؛ رقم capabilities
  // (ميثود + باراميتر) بيتعرض بتسمية صريحة أو مبتعرضش خالص.
  const methods = discovered && discovered.methods.length > 0 ? discovered.methods : (capabilities?.methods ?? null);
  const methodCount = methods?.length ?? 0;
  const capCount = capabilities?.capabilities ?? 0;
  const loaded = methods !== null && methods.length > 0;
  const backendMode = discovered?.backendMode ?? capabilities?.backendMode ?? "preview";

  const filtered = useMemo(() => {
    const list = (methods ?? []).filter((m) => isAdminUser || m.group !== "admin");
    const q = query.trim();
    if (!q) return list;
    return list.filter(
      (m) =>
        m.name.includes(q) ||
        m.labelAr.includes(q) ||
        m.descriptionAr.includes(q)
    );
  }, [methods, query, isAdminUser]);

  return (
    <SheetContent
      side="right"
      className="slim-scroll w-full overflow-y-auto border-sl-line bg-sl-bg p-0 sm:max-w-xl"
    >
      <SheetHeader className="px-4 pt-4 pb-2">
        <SheetTitle className="flex flex-wrap items-center gap-2 text-base text-sl-ink">
          قدرات المنصة
          {methods === null ? (
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-sl-dim">…</span>
          ) : loaded ? (
            <span className="sl-grad-bg rounded-full px-2 py-0.5 text-[10px] font-bold text-white">
              {arNum(methodCount)} ميثود
            </span>
          ) : (
            <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[10px] font-bold text-amber-300">
              غير متاح
            </span>
          )}
          {loaded && capCount > methodCount ? (
            <span
              title="عدد الميثودز + الباراميترز كلهم"
              className="rounded-full border border-sl-line bg-sl-surface px-2 py-0.5 text-[10px] font-bold text-sl-dim"
            >
              {arNum(capCount)} ميثود + باراميتر
            </span>
          ) : null}
          <span className="rounded-full border border-sl-line bg-sl-surface px-2 py-0.5 text-[10px] font-bold text-sl-dim">
            {backendMode === "prod" ? "إنتاج" : "معاينة"}
          </span>
        </SheetTitle>
      </SheetHeader>

      <Tabs defaultValue="methods" className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <TabsList className="mb-3 grid w-full grid-cols-2 bg-white/5">
          <TabsTrigger value="methods" className="text-xs font-bold data-[state=active]:bg-white/10">
            الميثودز
          </TabsTrigger>
          <TabsTrigger value="pages" className="text-xs font-bold data-[state=active]:bg-white/10">
            صفحات المنصة
          </TabsTrigger>
        </TabsList>

        <TabsContent value="methods" className="mt-0">
          <div className="relative mb-3">
            <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sl-dim" aria-hidden="true" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث في الميثودز…"
              aria-label="بحث في ميثودز المنصة"
              className="h-11 rounded-xl border-sl-line bg-sl-surface ps-10 text-sm focus-visible:ring-violet-400"
            />
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={Braces}
              title={query ? "مفيش نتايج للبحث" : "القدرات لسه بتحمّل…"}
              subtitle={
                query
                  ? "جرّب كلمة تانية."
                  : "لو فضلت فاضية يبقى الباك-إند مش متاح دلوقتي — جرّب تاني بعدين."
              }
            />
          ) : (
            GROUPS.map((g) => {
              const items = filtered.filter((m) => m.group === g.id);
              if (!items.length) return null;
              return (
                <div key={g.id} className="mb-4">
                  <p className="px-1 pb-2 text-xs font-bold text-sl-dim">{g.labelAr}</p>
                  <div className="flex flex-col gap-2">
                    {items.map((m) => (
                      <MethodCard key={m.name} method={m} />
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </TabsContent>

        <TabsContent value="pages" className="mt-0">
          <PlatformPagesTab />
        </TabsContent>
      </Tabs>
    </SheetContent>
  );
}
