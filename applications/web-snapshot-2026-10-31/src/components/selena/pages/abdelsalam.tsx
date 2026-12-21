// ═══════════════════════════════════════════════════════════════════
// صفحة «يمنى · مديرة المهام» 🌸 — مهارة عبدالسلام. على الإنتاج:
//   • GET /api/abdelsalam/config  → {name, title, enabled, quotaPlus,
//     quotaPro, planFreeSkip}  (abdelsalam.py:1424 — القراءة لأي جلسة)
//   • GET /api/abdelsalam/quota   → {plan, usesLeft, usesTotal,
//     assistant:{name,title,enabled}, daily:{limit,used,remaining},
//     credits:{balance, plan_monthly, free_messages_left}}  (أي جلسة)
// V36: مفيش أي بيانات وهمية — البوابة (هيرمس) على الإنتاج بس؛ لو الرد
// ناقص أو مش متاح بتتعرض أقسام صادقة بدون أي صفوف مزوّرة.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { Sunrise } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  DataRow,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
  PreviewNote,
  PageLinkBtn,
  usePlatformData,
} from "./page-kit";
import { cn } from "@/lib/utils";

// ─── الأشكال (شكل هرمس الحقيقي) ───────────────────────────────────
interface YumnaTask {
  id: string;
  titleAr: string;
  statusToken: "done" | "running" | "wait";
  statusAr: string;
  timeAr: string;
}
/** رد GET /api/abdelsalam/config */
interface AbdelsalamConfig {
  name?: string;
  title?: string;
  enabled?: boolean;
  quotaPlus?: number;
  quotaPro?: number;
  planFreeSkip?: boolean;
}
/** رد GET /api/abdelsalam/quota */
interface AbdelsalamQuota {
  plan?: string;
  usesLeft?: number;
  usesTotal?: number;
  assistant?: { name?: string; title?: string; enabled?: boolean };
  daily?: { limit?: number; used?: number; remaining?: number };
  credits?: { balance?: number; plan_monthly?: number; free_messages_left?: number };
}

// ─── شريط نسبة (CSS صافي) ─────────────────────────────────────────
function Meter({ used, limit, labelAr, unitAr }: { used: number; limit: number; labelAr: string; unitAr: string }) {
  const pct = Math.min(100, Math.round((used / Math.max(limit, 1)) * 100));
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-xs font-bold text-sl-ink">{labelAr}</span>
        <span className="text-[11px] font-semibold tabular-nums text-sl-dim">
          {used.toLocaleString("ar-EG")} / {limit.toLocaleString("ar-EG")} {unitAr}
        </span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-white/5">
        <div
          className={cn("h-full rounded-full transition-all", pct > 80 ? "bg-amber-300" : "sl-grad-bg")}
          style={{ width: `${Math.max(pct, 3)}%` }}
        />
      </div>
    </div>
  );
}

// ─── نقطة حالة عربية ملوّنة ───────────────────────────────────────
const TASK_STATUS_CLS: Record<YumnaTask["statusToken"], { dot: string; text: string }> = {
  done: { dot: "bg-emerald-300", text: "text-emerald-300" },
  running: { dot: "bg-violet-300", text: "text-violet-300" },
  wait: { dot: "bg-amber-300", text: "text-amber-300" },
};

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

// ═══ الصفحة ═══
export default function AbdelsalamPage() {
  // المصدران الحقيقيان (الاتنان مسموحين لكل المستخدمين في هرمس)
  const cfgState = usePlatformData<AbdelsalamConfig>(
    "dashboard",
    "/api/abdelsalam/config",
    "GET"
  );
  const quotaState = usePlatformData<AbdelsalamQuota>(
    "dashboard",
    "/api/abdelsalam/quota",
    "GET"
  );

  const { data: cfgRaw, loading, error, preview, refresh } = cfgState;
  const { data: quotaRaw } = quotaState;

  // V36 — مفيش DEMO fallback: الحقول الحقيقية من الرد الحي بس، وأي
  // حاجة ناقصة بتتعرض «غير متاح» — مش بديل مزوّر.
  const cfg = cfgRaw;
  const name = cfg?.name ?? "—";
  const roleAr = cfg?.title ?? quotaRaw?.assistant?.title ?? "—";
  const enabled = cfg?.enabled ?? quotaRaw?.assistant?.enabled ?? false;

  const dailyUsed = num(quotaRaw?.daily?.used);
  const dailyLimit = num(quotaRaw?.daily?.limit);
  const dailyRemaining = num(quotaRaw?.daily?.remaining);
  const usesLeft = num(quotaRaw?.usesLeft);
  const usesTotal = num(quotaRaw?.usesTotal);
  const creditsBalance = num(quotaRaw?.credits?.balance);
  const plan = quotaRaw?.plan ?? null;
  const freeLeft = num(quotaRaw?.credits?.free_messages_left);

  // مفيش مصدر حقيقي لقايمة مهام يومية من الـendpoints دي — التوزيع
  // الفعلي بيتم على محرك السوارم/لوحة كانبان (القسم تحت بيوجّهك ليها).
  const tasks: YumnaTask[] = [];

  const refreshAll = () => {
    cfgState.refresh();
    quotaState.refresh();
  };

  return (
    <PageFrame
      title="يمنى · مديرة المهام"
      icon="🌸"
      subtitle="مهارة عبدالسلام — مديرتك الشخصية: بتوزّع شغلك، بتتابع تنفيذه، وبتفتحلك يومك"
      actions={<RefreshBtn onClick={refreshAll} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <div className="mb-3">
          <ErrorBanner error={error} onRetry={refreshAll} />
        </div>
      ) : null}

      {loading && !cfgRaw && !quotaRaw ? (
        <PageSkeleton rows={6} />
      ) : !cfgRaw && !quotaRaw ? (
        <div className="flex flex-col gap-3">
          <EmptyState
            text="بيانات مهارة عبدالسلام من بوابة هيرمس على الإنتاج بس — مفيش بيانات وهمية هنا. جرّب التحديث لما البوابة تكون متاحة."
            icon="🌸"
          />
          {/* أزرار تنقل حقيقية — شغالة حتى لو البيانات مش متاحة */}
          <div className="flex flex-wrap justify-center gap-2">
            <PageLinkBtn pageId="memory" label="ذاكرتها" />
            <PageLinkBtn pageId="kanban" label="لوحة المهام" />
          </div>
        </div>
      ) : (
        <>
          {/* الملف الشخصي — من الحقول الحقيقية */}
          <div className="rounded-2xl border border-sl-line bg-sl-surface p-5">
            <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:text-start">
              <div className="sl-grad-bg flex h-20 w-20 shrink-0 items-center justify-center rounded-full text-4xl shadow-[0_0_28px_var(--sl-glow)]">
                <span aria-hidden="true">🌸</span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                  <h2 className="text-xl font-extrabold text-sl-ink">{name}</h2>
                  {enabled ? (
                    <span className="flex items-center gap-1.5 rounded-full bg-emerald-400/15 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                      <span className="sl-breathe h-1.5 w-1.5 rounded-full bg-emerald-300" aria-hidden="true" />
                      شغّالة دلوقتي
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
                      متوقفة
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-sm font-bold sl-grad-text">{roleAr}</p>
                <p className="mt-2 text-xs leading-6 text-sl-dim">
                  وكيلة ضمن مهارة عبدالسلام — بتقرأ أهدافك، بتوزّعها على محركات المنصة، وبتتابع كل مهمة لحد ما تخلص.
                </p>
                {plan ? (
                  <span className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-sl-line bg-sl-surface2 px-3 py-1 text-[11px] font-bold text-sl-ink">
                    باقتك: {plan}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {/* إحصائيات — من رد الحصة الحقيقي */}
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="المتبقي من الحصة" value={usesLeft != null ? usesLeft.toLocaleString("ar-EG") : "غير متاح"} hint={usesTotal != null ? `من ${usesTotal.toLocaleString("ar-EG")}` : undefined} />
            <StatCard label="شات سريع متبقي اليوم" value={dailyRemaining != null ? dailyRemaining.toLocaleString("ar-EG") : "غير متاح"} hint={dailyLimit != null ? `الحد اليومي ${dailyLimit.toLocaleString("ar-EG")}` : undefined} tone="good" />
            <StatCard label="رصيد الكريدتس" value={creditsBalance != null ? creditsBalance.toLocaleString("ar-EG") : "غير متاح"} hint="من الفوترة الفعلية" />
            <StatCard label="رسائل مجانية متاحة" value={freeLeft != null ? freeLeft.toLocaleString("ar-EG") : "غير متاح"} hint="هديّة المنصة" />
          </div>

          {/* إعداداتها — الحقول الحقيقية من config */}
          <SectionCard title="إعدادات المساعد — من الباك-إند الفعلي">
            <div>
              <DataRow label="الاسم" value={name} />
              <DataRow label="الدور" value={roleAr} />
              <DataRow label="الحالة" value={enabled ? "مفعّلة" : "متوقفة"} />
              <DataRow
                label="حصة باقة بلس"
                value={cfg?.quotaPlus != null ? `${cfg.quotaPlus.toLocaleString("ar-EG")} استخدام` : "غير متاح"}
              />
              <DataRow
                label="حصة باقة برو"
                value={cfg?.quotaPro != null ? `${cfg.quotaPro.toLocaleString("ar-EG")} استخدام` : "غير متاح"}
              />
              <DataRow
                label="تجاوز الباقة المجانية"
                value={cfg?.planFreeSkip == null ? "غير متاح" : cfg.planFreeSkip ? "مفعّل" : "متوقف"}
              />
            </div>
          </SectionCard>

          {/* حصة الاستخدام — meters حقيقية من رد quota */}
          <SectionCard
            title="حصة الاستخدام اليومية"
            actions={<PageLinkBtn pageId="memory" label="ذاكرتها" />}
          >
            <div className="flex flex-col gap-4">
              {dailyUsed != null && dailyLimit != null ? (
                <Meter used={dailyUsed} limit={dailyLimit} labelAr="استخدام الشات السريع اليوم" unitAr="رسالة" />
              ) : (
                <DataRow label="استخدام الشات السريع" value="غير متاح" />
              )}
              {usesLeft != null && usesTotal != null ? (
                <Meter used={Math.max(0, usesTotal - usesLeft)} limit={usesTotal} labelAr="حصة الباقة المستهلكة" unitAr="استخدام" />
              ) : (
                <DataRow label="حصة الباقة" value="غير متاح" />
              )}
              <p className="text-[11px] leading-5 text-sl-dim">
                الأرقام دي جاية مباشرة من محرك الحصص في الباك-إند — بتتحدث مع كل استخدام فعلي.
              </p>
            </div>
          </SectionCard>

          {/* المهام — مفيش مصدر حقيقي لقايمة مهام يومية من الـendpoint ده؛
              التوزيع الفعلي بيتم على محرك السوارم/لوحة كانبان */}
          <SectionCard
            title="مهامك مع يمنى"
            actions={<PageLinkBtn pageId="kanban" label="لوحة المهام" />}
          >
            {tasks.length > 0 ? (
              <ul className="flex flex-col gap-2">
                {tasks.map((t) => {
                  const s = TASK_STATUS_CLS[t.statusToken] ?? TASK_STATUS_CLS.wait;
                  return (
                    <li
                      key={t.id}
                      className="flex items-center gap-3 rounded-xl border border-sl-line bg-sl-surface2 px-3 py-2.5"
                    >
                      <span className={cn("h-2 w-2 shrink-0 rounded-full", s.dot)} aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-sl-ink">{t.titleAr}</p>
                        <p className="text-[11px] text-sl-dim">{t.timeAr}</p>
                      </div>
                      <span className={cn("shrink-0 text-[11px] font-bold", s.text)}>{t.statusAr}</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState
                text="مهام يمنى بتتوزّع وتتتابع على لوحة المهام ومحرك السوارم — افتح لوحة المهام وشوف شغلك الحقيقي هناك."
                icon="📋"
              />
            )}
          </SectionCard>

          {/* بطاقة ختامية */}
          <p className="mt-4 flex items-start gap-3 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <Sunrise className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            <span>
              <strong className="text-sl-ink">مين هي يمنى؟</strong> وكيلة ضمن مهارة عبدالسلام على بوابة سيلينا —
              بتقرأ أهدافك اليومية، بتقسّمها لمهام تنفيذية على محركات المنصة (سوارم/توالي/وكيل)، وبتابع كل مهمة
              لحد ما تخلص. حصتك الحقيقية فوق بتتقرا من محرك الحصص نفسه.
            </span>
          </p>
        </>
      )}
    </PageFrame>
  );
}
