// ═══════════════════════════════════════════════════════════════════
// صفحة المهام الخارجية (🌐) — وكيل الويب الخفي. بتقرأ
// GET /api/webagent/tasks (نداء حقيقي عبر platform.call على الإنتاج):
// كروت مهام بالحالة (منجزة/تعمل الآن/في الانتظار) والمدة والتكلفة.
// V36: مفيش مهام demo — البوابة (هيرمس) على الإنتاج بس؛ المعاينة
// والفشل = حالة خطأ/فراغ صادقة. عقد الإنتاج (selena_webagent.py)
// فيه كمان site_host/action/runs_count — الصفحة بتعرضهم لو رجعوا.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { Clock, Coins, Globe } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
  PreviewNote,
  usePlatformData,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── العقد (شكل الـdemo المطلوب + حقول الإنتاج الاختيارية) ───────
interface WebTask {
  id: string;
  labelAr?: string | null;
  status?: string | null; // done | running | pending (+ active/triggered/error/cancelled على الإنتاج)
  durationMin?: number | null;
  costUsd?: number | null;
  // ── حقول الإنتاج الحقيقية (اختيارية للعرض) ──
  site_host?: string | null;
  action?: string | null;
  runs_count?: number | null;
}

interface WebagentPayload {
  tasks?: WebTask[];
}

// ─── مساعدات عرض ──────────────────────────────────────────────────
type WagState = "done" | "running" | "pending" | "error" | "cancelled";

function wagState(status?: string | null): WagState {
  const s = String(status ?? "").toLowerCase();
  if (s === "done" || s === "triggered") return "done";
  if (s === "running" || s === "active") return "running";
  if (s === "error" || s === "failed") return "error";
  if (s === "cancelled") return "cancelled";
  return "pending";
}

const WAG_STATE_AR: Record<WagState, { labelAr: string; cls: string; icon: string }> = {
  done: { labelAr: "منجزة ✓", cls: "bg-emerald-400/15 text-emerald-300", icon: "✅" },
  running: { labelAr: "تعمل الآن", cls: "bg-violet-400/15 text-violet-300", icon: "⏳" },
  pending: { labelAr: "في الانتظار", cls: "bg-amber-400/15 text-amber-300", icon: "⌛" },
  error: { labelAr: "خطأ", cls: "bg-red-400/15 text-red-300", icon: "⚠️" },
  cancelled: { labelAr: "ملغاة", cls: "bg-white/10 text-sl-dim", icon: "⌫" },
};

const ACTION_AR: Record<string, { labelAr: string; icon: string }> = {
  login_check: { labelAr: "تحقق من الدخول", icon: "🔑" },
  post: { labelAr: "نشر", icon: "📝" },
  monitor: { labelAr: "مراقبة", icon: "👀" },
  custom: { labelAr: "مهمة حرة", icon: "🤖" },
};

function actionOf(t: WebTask) {
  return ACTION_AR[String(t.action ?? "").toLowerCase()] ?? null;
}

function durationAr(min?: number | null): string {
  if (min == null || !Number.isFinite(Number(min))) return "—";
  const m = Math.round(Number(min));
  if (m === 1) return "دقيقة واحدة";
  if (m === 2) return "دقيقتين";
  if (m < 11) return `${m} دقائق`;
  return `${m} دقيقة`;
}

function costAr(usd?: number | null): string {
  if (usd == null || !Number.isFinite(Number(usd))) return "—";
  return `$${Number(usd).toFixed(3)}`;
}

function taskTitle(t: WebTask): string {
  return String(t.labelAr ?? t.site_host ?? t.id ?? "مهمة خارجية");
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function WebagentPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<WebagentPayload>(
    "dashboard",
    "/api/webagent/tasks",
    "GET"
  );

  // V36 — مفيش DEMO: الرد الحي بس؛ المعاينة بترجع حالة خطأ صادقة من
  // الـRPC (data=null) فبتتعرض الفاتورة + حالة فراغ.
  const raw: WebagentPayload | null = data ?? null;
  // ── تحصين: المهام لازم مصفوفة فعلًا — رد الإنتاج ممكن يرجّع tasks
  // كعدد/كائن، وأي حاجة كده بتتشال بدل ما .map/.filter يوقع الصفحة.
  const tasks: WebTask[] = Array.isArray(raw)
    ? (raw as WebTask[])
    : (Array.isArray(raw?.tasks) ? raw.tasks : []);

  const byState = (st: WagState) => tasks.filter((t) => wagState(t.status) === st).length;
  const doneCount = byState("done");
  const runningCount = byState("running");
  const totalCost = tasks.reduce((acc, t) => acc + (Number.isFinite(Number(t.costUsd)) ? Number(t.costUsd) : 0), 0);

  return (
    <PageFrame
      title="المهام الخارجية"
      icon="🌐"
      subtitle="وكيل الويب الخفي — مهام بتشتغل على مواقع خارجية باسمك (مراقبة، جمع بيانات، نشر)"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />

      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* إحصائيات سريعة — غير متاحة لو مفيش داتا (V36) */}
      {error && !data ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="إجمالي المهام" value="غير متاح" hint="خارجية على الويب" />
          <StatCard label="منجزة" value="غير متاح" tone="good" />
          <StatCard label="تعمل الآن" value="غير متاح" />
          <StatCard label="التكلفة الكلية" value="غير متاح" hint="بالدولار — أجزاء السنت" />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="إجمالي المهام" value={tasks.length} hint="خارجية على الويب" />
          <StatCard label="منجزة" value={doneCount} tone="good" />
          <StatCard label="تعمل الآن" value={runningCount} tone={runningCount > 0 ? "good" : "default"} />
          <StatCard label="التكلفة الكلية" value={costAr(totalCost)} hint="بالدولار — أجزاء السنت" />
        </div>
      )}

      {loading ? (
        <PageSkeleton rows={4} />
      ) : error && !data ? (
        <EmptyState text="المهام الخارجية غير متاحة دلوقتي — جرّب التحديث من الفوق." icon="🌐" />
      ) : (
        <>
          <SectionCard title={`المهام (${tasks.length})`}>
            {tasks.length === 0 ? (
              <EmptyState
                icon="🌐"
                text="مفيش مهام خارجية لسه — من صفحة إدارة الوكيل بتضيف مهمة (مراقبة صفحة / مهمة حرة) وهيظهر هنا بحالتها وتكلفتها."
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {tasks.map((t) => {
                  const st = WAG_STATE_AR[wagState(t.status)];
                  const act = actionOf(t);
                  return (
                    <li
                      key={t.id}
                      className="rounded-2xl border border-sl-line bg-sl-surface2 p-4 transition-colors hover:border-violet-400/30"
                      aria-label={`مهمة خارجية: ${taskTitle(t)} — ${st.labelAr}`}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span aria-hidden="true" className="text-xl">
                          {act?.icon ?? "🌐"}
                        </span>
                        <h3 className="min-w-0 flex-1 text-sm font-extrabold leading-6 text-sl-ink">{taskTitle(t)}</h3>
                        <span
                          className={cn(
                            "flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold",
                            st.cls
                          )}
                        >
                          {wagState(t.status) === "running" ? (
                            <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-violet-300" />
                          ) : null}
                          {st.labelAr}
                        </span>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] font-semibold text-sl-dim">
                        <span dir="ltr" className="font-mono text-[10px] text-sl-dim/70">{t.id}</span>
                        {act ? (
                          <span className="rounded-full bg-white/5 px-2 py-0.5">{act.labelAr}</span>
                        ) : null}
                        {t.site_host ? (
                          <span dir="ltr" className="flex items-center gap-1 font-mono">
                            <Globe className="h-3 w-3" aria-hidden="true" />
                            {String(t.site_host)}
                          </span>
                        ) : null}
                        <span className="flex items-center gap-1 tabular-nums">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {durationAr(t.durationMin)}
                        </span>
                        <span dir="ltr" className="flex items-center gap-1 font-mono tabular-nums text-emerald-300">
                          <Coins className="h-3 w-3" aria-hidden="true" />
                          {costAr(t.costUsd)}
                        </span>
                        {t.runs_count != null ? <span className="tabular-nums">{Number(t.runs_count)} تشغيلة</span> : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">إزاي بتشتغل؟</strong> المهام الخارجية بينفذها وكيل ويب خفي بمتصفح
            ستيلث من سيرفر المنصة — بينفذ الخطوات زي إنسان (فتح صفحات، تسجيل دخول بجلسة محفوظة، مراقبة
            كلمات) وبيرجّع ملخص لكل تشغيلة. كلمات المرور بتتخزن مشفرة AES-256-GCM ومش بترجع في أي رد،
            والمهام دي بتخصك أنت بس — عزل كامل.
          </p>
        </>
      )}
    </PageFrame>
  );
}
