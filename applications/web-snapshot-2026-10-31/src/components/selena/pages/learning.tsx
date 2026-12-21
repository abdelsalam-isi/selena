// ═══════════════════════════════════════════════════════════════════
// صفحة التعلم والقدرات (🧠) — V36-2c: المصدر الأساسي بقى ذاكرة
// سيلينا المحلية الحقيقية (MemoryNote عبر GET /selena/api/memory —
// الحقائق اللي الوكيل بيكتبها فعليًا بأداة memory_save)، وعلى
// الإنتاج بيتفضل رد هيرمس الأغنى لو البوابة متاحة — الشكل الحقيقي
// (selena_learning_routes.py:41-67): {items:[{id,category,content,
// consent_state,confidence,source,status,updated_at}], settings, labels}
// — category→المفتاح (بتسمية هرمس العربية)، content→القيمة،
// updated_at→التوقيت، consent_state→شريحة الموافقة، confidence→الثقة.
// أشرطة «نمو القدرات» اتشالت — مفيش مصدر ليها في الباك-إند أصلًا.
// مفيش بيانات وهمية — الفشل/المعاينة = حالة خطأ/فراغ صادقة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  PageFrame,
  RefreshBtn,
  StatCard,
  SectionCard,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
} from "./page-kit";
import { selenaApi } from "@/lib/selena/client";
import { cn } from "@/lib/utils";

// ─── الأشكال الحقيقية ─────────────────────────────────────────────
interface MemoryItem {
  id?: number | string;
  category?: string;
  content?: string;
  consent_state?: string;
  confidence?: number | null;
  source?: string | null;
  status?: string | null;
  updated_at?: number | null;
}
interface LearningPayload {
  items?: MemoryItem[];
  settings?: { learning_enabled?: boolean } | null;
  labels?: { title?: string; note?: string } | null;
}

// فئات الحساب بالعربي — نفس خريطة هرمس (memory_records.py:_CATEGORY_AR)
const CATEGORY_AR: Record<string, string> = {
  preference: "تفضيل",
  fact: "حقيقة",
  goal: "هدف",
  context: "سياق",
  interest: "اهتمام",
  work: "شغل",
  communication: "أسلوب تواصل",
  name: "اسم",
  language: "لغة",
};
const CONSENT_AR: Record<string, { ar: string; cls: string }> = {
  granted: { ar: "موافق عليه", cls: "bg-emerald-400/15 text-emerald-300" },
  pending: { ar: "معلّق", cls: "bg-amber-400/15 text-amber-300" },
  revoked: { ar: "مسحوب", cls: "bg-white/10 text-sl-dim" },
  denied: { ar: "مرفوض", cls: "bg-red-400/15 text-red-300" },
};

function relTimeEpoch(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec <= 0) return "—";
  const diffSec = Math.round((sec * 1000 - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("ar", { numeric: "auto" });
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 2592000) return rtf.format(Math.round(diffSec / 86400), "day");
  return rtf.format(Math.round(diffSec / 2592000), "month");
}

export default function LearningPage() {
  // V36-2c — الذاكرة المحلية الحقيقية أولًا + إثراء هيرمس على الإنتاج
  const [data, setData] = useState<LearningPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/selena/api/memory", { cache: "no-store" });
        const j = (await res.json().catch(() => null)) as LearningPayload | null;
        if (!alive) return;
        if (!res.ok || !j) throw new Error("تعذر تحميل ذاكرة الحساب");
        let payload: LearningPayload = j;
        try {
          const dash = (await selenaApi.rpc("platform.call", {
            service: "dashboard",
            path: "/api/account-memory",
            method: "GET",
          })) as { ok?: boolean; data?: LearningPayload };
          if (dash?.ok !== false && dash?.data && typeof dash.data === "object") {
            payload = { ...payload, ...dash.data };
          }
        } catch {
          // بوابة مش متاحة (معاينة) — الذاكرة المحلية كفاية
        }
        if (!alive) return;
        setData(payload);
      } catch (err) {
        if (!alive) return;
        setError((err as Error).message ?? "تعذر تحميل التعلم");
        setData(null);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [tick]);

  // ── تحصين ضد أشكال الباك-إند: items لازم مصفوفة كائنات
  const items = useMemo(
    () => (Array.isArray(data?.items) ? (data.items as unknown[]) : []).filter(
      (it): it is MemoryItem => Boolean(it) && typeof it === "object"
    ),
    [data]
  );

  const granted = items.filter((it) => it.consent_state === "granted").length;
  const pending = items.filter((it) => (it.consent_state ?? "granted") !== "granted").length;
  const newest = items
    .map((it) => it.updated_at ?? 0)
    .filter((t) => Number.isFinite(t) && (t as number) > 0)
    .sort((a, b) => (b as number) - (a as number))[0];
  const learningEnabled = data?.settings?.learning_enabled;

  return (
    <PageFrame
      title="التعلم"
      icon="🧠"
      subtitle="ذاكرة الحساب — الحقائق اللي سيلينا بتتعلمها عنك بموافقتك"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}
      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : (
        <>
          {/* إحصائيات — كلها من items الحقيقية */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="عناصر الذاكرة" value={items.length.toLocaleString("ar-EG")} hint="items" tone="good" />
            <StatCard label="موافق عليها" value={granted.toLocaleString("ar-EG")} hint="consent: granted" />
            <StatCard label="تحت المراجعة" value={pending.toLocaleString("ar-EG")} tone={pending ? "warn" : "default"} hint="معلّق/مسحوب/مرفوض" />
            <StatCard label="آخر تحديث" value={newest ? relTimeEpoch(newest) : "—"} hint="updated_at" />
          </div>

          {/* حالة التعلم التلقائي — من settings الحقيقية */}
          {learningEnabled != null ? (
            <p
              className={cn(
                "mt-3 flex items-center gap-2 rounded-2xl border px-3 py-2 text-[11px] font-bold",
                learningEnabled
                  ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-200"
                  : "border-amber-400/25 bg-amber-400/10 text-amber-200"
              )}
            >
              <span aria-hidden="true">{learningEnabled ? "✓" : "⏸"}</span>
              التعلم التلقائي {learningEnabled ? "مفعّل — الحقائق بتتقترح من المحادثات لحد ما توافق عليها" : "متوقف — مفيش حفظ تلقائي جديد"}
            </p>
          ) : null}

          {/* عناصر الذاكرة الحقيقية */}
          <SectionCard title="ما اتعلمته سيلينا عنك">
            {items.length === 0 ? (
              <EmptyState text="مفيش حقائق محفوظة لسه — اتكلم مع سيلينا والحقائق بتتقترح لحد ما توافق عليها." icon="🧠" />
            ) : (
              <div className="slim-scroll max-h-[520px] overflow-y-auto">
                {items.map((f, i) => {
                  const consent = f.consent_state ? CONSENT_AR[f.consent_state] ?? null : null;
                  const inactive = f.status === "inactive";
                  return (
                    <div
                      key={`${f.id ?? "it"}-${i}`}
                      className={cn(
                        "flex items-start justify-between gap-3 border-b border-sl-line/60 py-2.5 last:border-0",
                        inactive && "opacity-50"
                      )}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-[11px] font-bold text-sl-dim">
                            {CATEGORY_AR[f.category ?? ""] ?? f.category ?? "ذاكرة"}
                          </p>
                          {consent ? (
                            <span className={cn("rounded-full px-2 py-0.5 text-[9px] font-bold", consent.cls)}>
                              {consent.ar}
                            </span>
                          ) : null}
                          {inactive ? (
                            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[9px] font-bold text-sl-dim">غير نشط</span>
                          ) : null}
                          {f.confidence != null ? (
                            <span className="rounded-full bg-white/5 px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-sl-dim">
                              ثقة {Math.round(f.confidence * 100)}٪
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 break-words text-sm font-semibold text-sl-ink" dir="auto">{f.content ?? "—"}</p>
                      </div>
                      <span className="shrink-0 rounded-full bg-white/5 px-2.5 py-1 text-[10px] font-bold text-sl-dim" dir="auto">
                        {[f.source, f.updated_at ? relTimeEpoch(f.updated_at) : null].filter(Boolean).join(" · ") || "—"}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>

          {/* نص حقيقي من الرد نفسه (labels.note) مع fallback صادق */}
          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">إزاي التعلم بيشتغل؟</strong>{" "}
            {data?.labels?.note
              ? data.labels.note
              : "كل حقيقة بتتحفظ بفئة ومصدر وحالة موافقة — وماشي بيوافق عليها إلا لما تتحول granted. القيود دي خاصة بحسابك بس."}
          </p>
        </>
      )}
    </PageFrame>
  );
}
