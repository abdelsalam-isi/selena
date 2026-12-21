// ═══════════════════════════════════════════════════════════════════
// عدة صفحات المنصة (page-kit) — الإطار المشترك اللي كل صفحات الباك-إند
// المدفون بتتبني عليه (أمر المالك: ١٢ وكيل يبنوا صفحات فرونت حقيقية
// تشغل كل endpoint ملوش واجهة). الصفحة بتفتح من القايمه الجانبيه
// كـ overlay بملء الشاشة وبتجيب داتا حقيقية من الإنتاج — وفي وضع
// المعاينة بتعرض بيانات demo محلية عشان الشكل يفضل شغال.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { RefreshCw, X, ArrowRight, TriangleAlert } from "lucide-react";
import { useSelena } from "@/lib/selena/store";
import { PLATFORM_PAGES } from "@/lib/selena/platform-pages";
import { selenaApi } from "@/lib/selena/client";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

// ─── البيانات: نداء منصة حقيقي + حالات صادقة ─────────────────────
export interface PlatformDataState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  preview: boolean;
  refresh: () => void;
}

/**
 * جلب بيانات صفحة منصة عبر RPC platform.call (بيمر بالكوكيز على
 * الإنتاج).
 *
 * V36 (أمانة الحالات النهائية):
 * • نجاح حقيقي على الإنتاج → الداتا تتعرض عادي.
 * • وضع المعاينة (بوابة هيرمس مش متاحة) → ok:false + noteAr → حالة
 *   خطأ/فراغ صادقة برسالة واضحة — **ممنوع أي بيانات demo وهمية**.
 * • فشل النداء → نفس الأمانة (data=null).
 * • `demo` محفوظ في التوقيع للتوافق مع الصفحات القديمة بس — ما
 *   بيتستخدمش في أي مسار (اتشال من V36 — مفيش بيانات وهمية خالص).
 */
export function usePlatformData<T>(
  service: string,
  path: string,
  method: "GET" | "POST" = "GET",
  _demo?: T,
  enabled = true
): PlatformDataState<T> {
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string | null; preview: boolean }>({
    data: null,
    loading: enabled,
    error: null,
    preview: false,
  });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    (async () => {
      try {
        const res = (await selenaApi.rpc("platform.call", {
          service,
          path,
          method,
        })) as { preview?: boolean; data?: unknown; ok?: boolean; status?: number; noteAr?: string; available?: boolean };
        if (!alive) return;
        // V36 — أمانة المعاينة: البوابة الحقيقية (هيرمس) مش متاحة في وضع
        // المعاينة → رد ok:false/available:false برسالة عربية واضحة (noteAr)
        // بدل أي بيانات وهمية. الصفحة بتعرض الخطأ/الفراغ بأمانة.
        if (res && typeof res === "object" && res.ok === false) {
          const note =
            typeof res.noteAr === "string" && res.noteAr
              ? res.noteAr
              : `الباك-إند رجع حالة ${res.status ?? "خطأ"} — البيانات مش متاحة`;
          setState({
            data: null,
            loading: false,
            error: note,
            preview: Boolean(res.preview),
          });
          return;
        }
        const payload = (res?.data ?? res) as T;
        setState({ data: payload ?? null, loading: false, error: null, preview: Boolean(res?.preview) });
      } catch (err) {
        if (!alive) return;
        setState({ data: null, loading: false, error: (err as Error).message ?? "فشل النداء", preview: false });
      }
    })();
    return () => {
      alive = false;
    };

  }, [service, path, method, tick, enabled]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, refresh };
}

/**
 * فعل حقيقي على هرمس عبر platform.call (HERMES-FIRST): الكتابات
 * (إيقاف/تشغيل/حذف/إنشاء…) بتروح للـ endpoint الحقيقي في هرمس :8000 —
 * الأدمن له صلاحية، غير الأدمن يرد 403 من الباك-إند نفسه.
 * • preview (السندبوكس) → ملاحظة صادقة، ممنوع ادعاء التنفيذ.
 * • ok:false → رسالة الحالة الفعلية.
 */
export interface PlatformActionResult {
  ok: boolean;
  preview?: boolean;
  data?: unknown;
  /** V36-2: حالة الـHTTP الفعلية + نص الخطأ الحقيقي — عشان الصفحات
   * (زي أسطول MCP) تعرض سبب الفشل بصدق من قيمة الرد مش من closure قديم. */
  status?: number;
  messageAr?: string;
}

export function usePlatformAction() {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = useCallback(async (opts: {
    id: string;
    service?: string;
    path: string;
    method?: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
    body?: Record<string, unknown>;
    successAr?: string;
  }): Promise<PlatformActionResult> => {
    setPending(opts.id);
    setError(null);
    setNotice(null);
    try {
      const res = (await selenaApi.rpc("platform.call", {
        service: opts.service ?? "dashboard",
        path: opts.path,
        method: opts.method ?? "POST",
        ...(opts.body ? { body: opts.body } : {}),
      })) as { preview?: boolean; ok?: boolean; status?: number; data?: unknown };
      if (res && typeof res === "object" && res.preview) {
        const previewMsg = "وضع معاينة — الفعل بيتنفذ على الإنتاج بس (سيلينا متوصلة بهرمس هناك)";
        setNotice(previewMsg);
        return { ok: false, preview: true, messageAr: previewMsg };
      }
      if (res && typeof res === "object" && res.ok === false) {
        const msg = `الباك-إند ردّ بحالة ${res.status ?? "خطأ"} — الفعل ما اتنفذش`;
        setError(msg);
        // V36-2: بنرجّع جسم الرد الأصلي كمان — الصفحات بتستخرج نص الخطأ
        // الحقيقي من هرمس (error/detail/message) لو موجود.
        return { ok: false, status: res.status, messageAr: msg, data: res?.data };
      }
      if (opts.successAr) setNotice(opts.successAr);
      return { ok: true, data: res?.data, status: res?.status };
    } catch (err) {
      const msg = (err as Error).message ?? "فشل الفعل";
      setError(msg);
      return { ok: false, messageAr: msg };
    } finally {
      setPending(null);
    }
  }, []);

  return { pending, error, notice, run, setNotice, setError };
}

/** نداء RPC مباشر (زي image.generate / search.web / pet.*) — فشل = حالة خطأ صادقة */
export function useRpcData<T>(
  method: string,
  params: Record<string, unknown>,
  _demo?: T,
  enabled = true
): PlatformDataState<T> {
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string | null; preview: boolean }>({
    data: null,
    loading: enabled,
    error: null,
    preview: false,
  });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    (async () => {
      try {
        const res = (await selenaApi.rpc(method, params)) as T;
        if (!alive) return;
        setState({ data: res ?? null, loading: false, error: null, preview: false });
      } catch (err) {
        if (!alive) return;
        setState({ data: null, loading: false, error: (err as Error).message ?? "فشل النداء", preview: false });
      }
    })();
    return () => {
      alive = false;
    };

  }, [method, JSON.stringify(params), tick, enabled]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, refresh };
}

/**
 * V36-2c — بيانات الاستخدام من المصدر المحلي الحقيقي (سجل CreditUsage)
 * عبر GET /selena/api/account/usage، مع تفضيل بيانات هيرمس الأغنى
 * (توكنز حقيقية) لو البوابة متاحة على الإنتاج. مفيش أي أرقام وهمية.
 */
export function useLocalUsageData<T>(): PlatformDataState<T> {
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string | null; preview: boolean }>({
    data: null,
    loading: true,
    error: null,
    preview: false,
  });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // ١) السجل المحلي الحقيقي — شغال في المعاينة والإنتاج
        const res = await fetch("/selena/api/account/usage", { cache: "no-store" });
        const j = (await res.json().catch(() => null)) as T | { error?: { message?: string } } | null;
        if (!alive) return;
        if (!res.ok || !j) {
          throw new Error("تعذر تحميل الاستخدام من السجل المحلي");
        }
        let payload = j as T;
        // ٢) على الإنتاج: بيانات هيرمس الأغنى (توكنز…) لو البوابة متاحة
        try {
          const dash = (await selenaApi.rpc("platform.call", {
            service: "dashboard",
            path: "/api/account/usage",
            method: "GET",
          })) as { ok?: boolean; data?: unknown };
          if (dash?.ok !== false && dash?.data && typeof dash.data === "object") {
            payload = { ...(payload as object), ...(dash.data as object) } as T;
          }
        } catch {
          // بوابة مش متاحة (معاينة) — السجل المحلي كفاية
        }
        if (!alive) return;
        setState({ data: payload, loading: false, error: null, preview: false });
      } catch (err) {
        if (!alive) return;
        setState({ data: null, loading: false, error: (err as Error).message ?? "فشل النداء", preview: false });
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, refresh };
}

// ─── هيكل الصفحة ──────────────────────────────────────────────────
export function PageFrame({
  title,
  icon,
  subtitle,
  actions,
  children,
}: {
  title: string;
  icon?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const closePage = useSelena((s) => s.closePage);
  return (
    <div className="flex h-full min-h-0 flex-col bg-sl-bg">
      {/* رأس الصفحة */}
      <div className="flex items-center gap-3 border-b border-sl-line px-4 py-3 pt-[max(0.9rem,env(safe-area-inset-top))]">
        <span aria-hidden="true" className="text-2xl">{icon ?? "📄"}</span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-extrabold text-sl-ink">{title}</h1>
          {subtitle ? <p className="truncate text-xs text-sl-dim">{subtitle}</p> : null}
        </div>
        {actions}
        <button
          type="button"
          aria-label="إغلاق الصفحة"
          onClick={closePage}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink focus-visible:outline-2 focus-visible:outline-violet-400"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      {/* المحتوى */}
      <div className="slim-scroll min-h-0 flex-1 overflow-y-auto p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto w-full max-w-4xl">{children}</div>
      </div>
    </div>
  );
}

export function RefreshBtn({ onClick, loading }: { onClick: () => void; loading?: boolean }) {
  return (
    <button
      type="button"
      aria-label="تحديث البيانات"
      title="تحديث"
      onClick={onClick}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-sl-line text-sl-dim transition-colors hover:bg-white/10 hover:text-sl-ink"
    >
      <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} aria-hidden="true" />
    </button>
  );
}

// ─── مكوّنات عرض جاهزة ────────────────────────────────────────────
export function StatCard({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: "default" | "good" | "warn" | "bad";
}) {
  const toneCls = {
    default: "text-sl-ink",
    good: "text-emerald-300",
    warn: "text-amber-300",
    bad: "text-red-300",
  }[tone];
  return (
    <div className="rounded-2xl border border-sl-line bg-sl-surface p-4">
      <p className="text-xs font-semibold text-sl-dim">{label}</p>
      <p className={cn("mt-1 text-2xl font-extrabold tabular-nums", toneCls)}>{value}</p>
      {hint ? <p className="mt-1 text-[11px] text-sl-dim">{hint}</p> : null}
    </div>
  );
}

export function SectionCard({ title, desc, children, actions }: { title: string; desc?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-extrabold text-sl-ink">{title}</h2>
          {desc ? <p className="mt-0.5 text-[11px] leading-5 text-sl-dim">{desc}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function DataRow({ label, value }: { label: string | ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-sl-line/60 py-2 last:border-0">
      <span className="shrink-0 text-xs font-semibold text-sl-dim">{label}</span>
      <span className="min-w-0 break-words text-end text-sm font-semibold text-sl-ink">{value}</span>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = status.toLowerCase();
  const cls =
    s.includes("ok") || s.includes("done") || s.includes("active") || s.includes("running")
      ? "bg-emerald-400/15 text-emerald-300"
      : s.includes("fail") || s.includes("error") || s.includes("down") || s.includes("dead")
        ? "bg-red-400/15 text-red-300"
        : s.includes("park") || s.includes("wait") || s.includes("pend") || s.includes("pause")
          ? "bg-amber-400/15 text-amber-300"
          : "bg-white/10 text-sl-dim";
  return <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", cls)}>{status}</span>;
}

export function PageSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-16 rounded-2xl bg-white/5" />
      ))}
    </div>
  );
}

export function EmptyState({ text, icon }: { text: string; icon?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-sl-line py-12 text-center">
      <span aria-hidden="true" className="text-4xl opacity-60">{icon ?? "📭"}</span>
      <p className="max-w-xs text-sm leading-6 text-sl-dim">{text}</p>
    </div>
  );
}

export function ErrorBanner({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-red-400/30 bg-red-400/10 p-4">
      <TriangleAlert className="h-5 w-5 shrink-0 text-red-300" aria-hidden="true" />
      <p className="min-w-0 flex-1 break-words text-sm font-semibold text-red-200">{error}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 rounded-full border border-red-300/40 px-3 py-1.5 text-xs font-bold text-red-200 hover:bg-red-400/10"
        >
          إعادة المحاولة
        </button>
      ) : null}
    </div>
  );
}

/**
 * شارة أمانة المعاينة (V36): في وضع المعاينة البوابة الحقيقية على
 * الإنتاج بس — بنعلّمها بوضوح بدل ما أي داتا تتعرض كأنها إنتاج حي.
 */
export function PreviewNote({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-[10px] font-bold text-amber-300">
      <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
      وضع معاينة — بوابة المنصة الحقيقية على الإنتاج (مفيش بيانات وهمية)
    </p>
  );
}

/** رقم إحصائي صادق: null/undefined → «غير متاح» بدل أي رقم متلف */
export function NumOrUnavailable({ n, ar = true }: { n: number | null | undefined; ar?: boolean }) {
  if (n == null || !Number.isFinite(n)) {
    return <span className="text-sl-dim">غير متاح</span>;
  }
  return <span className="tabular-nums">{ar ? n.toLocaleString("ar-EG") : n.toLocaleString("en-US")}</span>;
}

/** زر صفحة تانية (تنقل داخلي بين الصفحات) — B7P1: صفحات الإدارة
 * ما بتتوصش لغير الأدمن من الأساس (مش زرار يودي لرفض). */
export function PageLinkBtn({ pageId, label }: { pageId: string; label: string }) {
  const openPage = useSelena((s) => s.openPage);
  const role = useSelena((s) => s.user?.role);
  const isAdminRole = role === "admin" || role === "superadmin";
  const meta = PLATFORM_PAGES.find((pg) => pg.id === pageId);
  if (meta?.group === "admin" && !isAdminRole) return null;
  return (
    <button
      type="button"
      onClick={() => openPage(pageId)}
      className="flex items-center gap-1.5 rounded-full border border-sl-line px-3.5 py-2 text-xs font-bold text-sl-dim transition-colors hover:border-violet-400/40 hover:text-violet-300"
    >
      {label}
      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}
