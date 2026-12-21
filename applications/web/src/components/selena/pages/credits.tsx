// ═══════════════════════════════════════════════════════════════════
// صفحة «الحساب والاستهلاك» 👤 — إحصائيات الاستخدام + رسم أعمدة
// يومي (CSS صافي من أرقام) + التوزيع على أنواع الاستخدام.
// V36-2c: المصدر الأساسي بقى السجل المحلي الحقيقي (CreditUsage عبر
// GET /selena/api/account/usage — شغال في المعاينة والإنتاج)، وعلى
// الإنتاج بيتفضل رد هيرمس الأغنى (توكنز) لو البوابة متاحة. الشكل الحقيقي
// (abdelsalam.py bw_account_usage): {plan, planLabel, wallet:{balance,
// monthlyGrant,monthSpendUsd}, daily:{used,limit,remaining}, freeGift:{left,total},
// work:{usedThisMonth,limit,unlimited}, recent:[{ts,model,task,calls,in,out,costUsd}],
// monthToDate:{calls,tokensIn,tokensOut,costUsd}, billing:{expiresAt,daysLeft,...}} —
// رصيد المحفظة → بطاقة الرصيد · monthToDate → إجماليات الشهر · recent[]
// بتتجمع باليوم (ts unix-seconds) للرسم اليومي وبالموديل لجدول التوزيع.
// مفيش fallback لبيانات demo — الفشل = خطأ/فراغ صادق، والرقم الناقص
// بيتعرض «غير متاح» (NumOrUnavailable).
// ═══════════════════════════════════════════════════════════════════
"use client";

import { Coins, Cpu, TrendingUp } from "lucide-react";
import {
  PageFrame,
  RefreshBtn,
  SectionCard,
  StatCard,
  DataRow,
  PageSkeleton,
  EmptyState,
  ErrorBanner,
  PageLinkBtn,
  useLocalUsageData,
  NumOrUnavailable,
} from "./page-kit";
import { cn } from "@/lib/utils";
import { useSelena } from "@/lib/selena/store";
import { visibleModelName, visibleUsageModels } from "@/lib/selena/model-visibility";

// ─── الشكل الحقيقي للرد (snake_case من هرمس) ──────────────────────
interface RecentUsage {
  ts?: number | string;
  model?: string;
  task?: string;
  calls?: number;
  in?: number;
  out?: number;
  costUsd?: number;
}
interface UsagePayload {
  user?: string;
  plan?: string;
  planLabel?: string;
  masked?: boolean;
  billing?: {
    expiresAt?: string | null;
    daysLeft?: number | null;
    expiryState?: string;
    willRenew?: boolean;
  };
  wallet?: { balance?: number; monthlyGrant?: number; monthSpendUsd?: number };
  daily?: { used?: number; limit?: number; remaining?: number };
  freeGift?: { left?: number; total?: number };
  work?: { usedThisMonth?: number; limit?: number | null; unlimited?: boolean };
  recent?: RecentUsage[];
  monthToDate?: { calls?: number; tokensIn?: number; tokensOut?: number; costUsd?: number; costEstimated?: number };
  allTime?: { calls?: number; tokensIn?: number; tokensOut?: number; tokensCache?: number; costUsd?: number; costEstimated?: number };
  generatedAt?: number;
}

// ─── أدوات تنسيق ──────────────────────────────────────────────────
const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

/** تكلفة بالدولار — التقديرات صغيرة فبنزبط المنازل العشرية */
function fmtUsd(n: number): string {
  return n >= 1 ? n.toFixed(2) : n.toFixed(4);
}

/** ts يونكس (ثوانٍ أو ميلي حسب الحجم) → Date — موثّق من last_seen الثواني */
function unixToDate(v: unknown): Date | null {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n > 1e12 ? n : n > 1e9 ? n * 1000 : null;
  if (ms == null) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ─── تجميع recent[] باليوم وبالموديل (المصدر الوحيد للتفصيل) ───────
interface UsageDay {
  key: string;
  dayAr: string;
  fullAr: string;
  cost: number;
  tokens: number;
  calls: number;
}
interface UsageModel {
  model: string;
  tokens: number;
  cost: number;
  calls: number;
}

function groupRecent(recent: RecentUsage[]): { days: UsageDay[]; models: UsageModel[] } {
  const byDay = new Map<string, UsageDay>();
  const byModel = new Map<string, UsageModel>();
  for (const r of recent ?? []) {
    const inTok = num(r.in) ?? 0;
    const outTok = num(r.out) ?? 0;
    const cost = num(r.costUsd) ?? 0;
    const calls = num(r.calls) ?? 0;
    const d = unixToDate(r.ts);
    if (d) {
      // مفتاح يومي بصفر بادئ عشان الترتيب المعجمي يطابق الترتيب الزمني
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const cur =
        byDay.get(key) ??
        {
          key,
          dayAr: d.toLocaleDateString("ar-EG", { weekday: "short" }),
          fullAr: d.toLocaleDateString("ar-EG", { day: "numeric", month: "long" }),
          cost: 0,
          tokens: 0,
          calls: 0,
        };
      cur.cost += cost;
      cur.tokens += inTok + outTok;
      cur.calls += calls;
      byDay.set(key, cur);
    }
    const model = typeof r.model === "string" && r.model.trim() ? r.model.trim() : "—";
    const m = byModel.get(model) ?? { model, tokens: 0, cost: 0, calls: 0 };
    m.tokens += inTok + outTok;
    m.cost += cost;
    m.calls += calls;
    byModel.set(model, m);
  }
  // ترتيب تصاعدي: الأقدم يمين (RTL) والأحدث يسار — نفس منطق الرسم القديم
  const days = [...byDay.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  const models = [...byModel.values()].sort((a, b) => b.cost - a.cost);
  return { days, models };
}

/** عمود يوم واحد — التكلفة فوق العمود والاسم تحته (CSS صافي) */
function DayBar({ day, maxCost }: { day: UsageDay; maxCost: number }) {
  const pct = Math.max(6, Math.round((day.cost / Math.max(maxCost, 0.0001)) * 78));
  return (
    <div
      className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
      title={`${day.fullAr}: ${fmtUsd(day.cost)}$ · ${fmtTokens(day.tokens)} توكن · ${day.calls} نداء`}
    >
      <span className="text-[10px] font-bold tabular-nums text-sl-dim">{fmtUsd(day.cost)}</span>
      <div
        className={cn(
          "w-full max-w-9 rounded-t-md transition-[height]",
          pct >= 70 ? "sl-grad-bg" : "bg-violet-400/40"
        )}
        style={{ height: `${pct}%` }}
        role="img"
        aria-label={`${day.fullAr}: ${fmtUsd(day.cost)} دولار`}
      />
      <span className="truncate text-[10px] font-semibold text-sl-dim">{day.dayAr}</span>
    </div>
  );
}

// ═════ الصفحة ═════
export default function CreditsPage() {
  const { data, loading, error, refresh } = useLocalUsageData<UsagePayload>();
  // TRACK-1-FIX: أسماء الموديلات للسوبر أدمن بس (نفس نمط
  // message-item/delegation-card) — غير المالك يرى «سيلينا» فقط.
  const isOwner = useSelena((s) => s.user?.role === "superadmin");

  const d = data;
  const balance = num(d?.wallet?.balance);
  const mtd = d?.monthToDate ?? {};
  const monthCost = num(mtd.costUsd);
  const monthTokensIn = num(mtd.tokensIn);
  const monthTokensOut = num(mtd.tokensOut);
  const monthCalls = num(mtd.calls);
  const monthTokens =
    monthTokensIn != null || monthTokensOut != null
      ? (monthTokensIn ?? 0) + (monthTokensOut ?? 0)
      : null;

  const at = d?.allTime ?? {};
  const atCost = num(at.costUsd) ?? num(at.costEstimated);
  const atTok = (num(at.tokensIn) ?? 0) + (num(at.tokensOut) ?? 0) + (num(at.tokensCache) ?? 0);
  const atTokens = (num(at.tokensIn) ?? 0) + (num(at.tokensOut) ?? 0);
  const atCalls = num(at.calls);

  const recent: RecentUsage[] = Array.isArray(d?.recent) ? (d.recent ?? []) : [];
  const { days, models } = groupRecent(recent);
  // TRACK-1-FIX: غير المالك يرى صفًا واحدًا مجمّعًا باسم «سيلينا»
  // بنفس الإجماليات — أسماء الموديلات الحقيقية للمالك فقط.
  const displayModels = visibleUsageModels(models, isOwner);
  const maxCost = Math.max(...days.map((x) => x.cost), 0.0001);
  const modelsTotalCost = models.reduce((a, m) => a + m.cost, 0) || 1;
  const topModel = models[0];

  const daily = d?.daily ?? {};
  const dailyUsed = num(daily.used);
  const dailyLimit = num(daily.limit);
  const giftLeft = num(d?.freeGift?.left);
  const giftTotal = num(d?.freeGift?.total);
  const workUsed = num(d?.work?.usedThisMonth);
  const workLimit = num(d?.work?.limit);
  const expiresAt =
    typeof d?.billing?.expiresAt === "string" && d.billing.expiresAt.trim()
      ? d.billing.expiresAt
      : null;
  const daysLeft = num(d?.billing?.daysLeft);

  const monthDayCount = new Date().getDate(); // اليوم من الشهر → متوسط صادق
  const planLabel = typeof d?.planLabel === "string" && d.planLabel.trim() ? d.planLabel : null;

  return (
    <PageFrame
      title="الحساب والاستهلاك"
      icon="👤"
      subtitle="رصيدك وتفصيل استهلاكك — المحفظة وإجماليات الشهر وآخر سجلات الاستخدام"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      {error ? (
        <div className="mb-3">
          <ErrorBanner error={error} onRetry={refresh} />
        </div>
      ) : null}

      {loading && !data ? (
        <PageSkeleton rows={6} />
      ) : !data ? (
        <EmptyState text="مفيش بيانات استهلاك راجعة دلوقتي — جرّب التحديث، وأول ما تبعت رسالة هتلاقيها هنا." icon="👤" />
      ) : (
        <>
          {/* إحصائيات — wallet.balance + monthToDate الحقيقيين */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <StatCard
              label="إجمالي ما استهلكته"
              value={atCost != null ? `${fmtUsd(atCost)} $` : "غير متاح"}
              hint={atTok > 0 ? `${atTok.toLocaleString("en-US")} توكن من البداية` : "من البداية حتى الآن"}
              tone="warn"
            />
            <StatCard
              label="رصيدك الحالي"
              value={balance != null ? balance.toFixed(2) : "غير متاح"}
              hint="كريدت (محفظة المنصة)"
              tone={balance == null ? "default" : balance > 10 ? "good" : balance > 0 ? "warn" : "bad"}
            />
            <StatCard label="تكلفة الشهر" value={monthCost != null ? fmtUsd(monthCost) : "غير متاح"} hint="$ · شهر حتى الآن" />
            <StatCard label="توكنز الشهر" value={monthTokens != null ? fmtTokens(monthTokens) : "غير متاح"} hint="دخل + خرج" />
            <StatCard label="نداءات الشهر" value={monthCalls != null ? monthCalls.toLocaleString("en-US") : "غير متاح"} hint="من بداية الشهر" />
          </div>

          {/* الرسم اليومي — من recent[] الحقيقي */}
          <SectionCard
            title="الاستهلاك اليومي — من آخر سجلات الاستخدام ($)"
            desc="مبني على آخر ١٠ سجلات استخدام راجعة من الباك-إند (الأيام اللي فيها نشاط بس)"
            actions={<PageLinkBtn pageId="topup" label="اشحن رصيد" />}
          >
            {days.length === 0 ? (
              <EmptyState text="مفيش سجلات استخدام حديثة ترجع من الباك-إند." icon="📉" />
            ) : (
              <div dir="rtl" className="flex h-44 items-end gap-1.5 sm:gap-2.5">
                {days.map((day) => (
                  <DayBar key={day.key} day={day} maxCost={maxCost} />
                ))}
              </div>
            )}
            <p className="mt-3 flex items-center gap-1.5 text-[11px] text-sl-dim">
              <TrendingUp className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
              الأيام بتترتب من اليمين (الأقدم) لليسار (الأحدث) — والعمود الأطول = استهلاك أكبر.
            </p>
          </SectionCard>

          {/* التوزيع على الموديلات — تجميع recent[] بالموديل */}
          <SectionCard title="التوزيع على الموديلات — مين بياخد الرصيد؟">
            {displayModels.length === 0 ? (
              <EmptyState text="لسه مفيش تفصيل بالموديلات في آخر السجلات." icon="✨" />
            ) : (
              <ul className="flex flex-col gap-3">
                {displayModels.map((m) => {
                  const share = Math.max(3, Math.round((m.cost / modelsTotalCost) * 100));
                  return (
                    <li key={m.model} className="rounded-xl border border-sl-line bg-sl-surface2 p-3">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <span dir="ltr" className="truncate font-mono text-xs font-bold text-sl-ink">
                          {m.model}
                        </span>
                        <span className="shrink-0 text-xs font-extrabold tabular-nums text-sl-ink">
                          {fmtUsd(m.cost)} <span className="text-[10px] font-semibold text-sl-dim">$</span>
                        </span>
                      </div>
                      <div className="mb-1.5 h-2 overflow-hidden rounded-full bg-white/5">
                        <div className="sl-grad-bg h-full rounded-full" style={{ width: `${share}%` }} />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[10px] text-sl-dim">
                        <span className="inline-flex items-center gap-1">
                          <Cpu className="h-3 w-3" aria-hidden="true" />
                          {fmtTokens(m.tokens)} توكن · {m.calls.toLocaleString("en-US")} نداء
                        </span>
                        <span className="tabular-nums">{share}% من تكلفة آخر السجلات</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>

          {/* ملخص الشهر + الحصص الحقيقية */}
          <SectionCard title="ملخص الشهر حتى الآن">
            <div>
              <DataRow label="الباقة الحالية" value={planLabel ?? "غير متاح"} />
              <DataRow
                label="إجمالي تكلفة الشهر"
                value={monthCost != null ? `${fmtUsd(monthCost)}$ (تقدير)` : "غير متاح"}
              />
              <DataRow
                label="إجمالي التوكنز"
                value={
                  monthTokens != null ? (
                    <span className="tabular-nums">
                      <NumOrUnavailable n={monthTokensIn} ar={false} /> دخل + <NumOrUnavailable n={monthTokensOut} ar={false} /> خرج
                    </span>
                  ) : (
                    "غير متاح"
                  )
                }
              />
              <DataRow
                label="إجمالي النداءات"
                value={monthCalls != null ? `${monthCalls.toLocaleString("en-US")} نداء` : "غير متاح"}
              />
              <DataRow
                label="أكثر موديل استهلاكًا"
                value={
                  topModel ? (
                    <span dir="ltr" className="font-mono text-xs">
                      {visibleModelName(topModel.model, isOwner)}
                    </span>
                  ) : (
                    "—"
                  )
                }
              />
              <DataRow
                label="متوسط اليوم (هذا الشهر)"
                value={monthCost != null ? `${fmtUsd(monthCost / Math.max(1, monthDayCount))}$` : "غير متاح"}
              />
              <DataRow
                label="الرصيد المتبقي"
                value={balance != null ? `${balance.toFixed(2)} كريدت` : "غير متاح"}
              />
              <DataRow
                label="حصة الرسائل اليومية"
                value={
                  dailyUsed != null || dailyLimit != null ? (
                    <span className="tabular-nums">
                      <NumOrUnavailable n={dailyUsed} /> / <NumOrUnavailable n={dailyLimit} /> رسالة
                    </span>
                  ) : (
                    "غير متاح"
                  )
                }
              />
              <DataRow
                label="هدية الرسائل المجانية"
                value={
                  giftLeft != null ? (
                    <span className="tabular-nums">
                      متبقي <NumOrUnavailable n={giftLeft} />
                      {giftTotal != null ? ` من ${giftTotal.toLocaleString("ar-EG")}` : ""}
                    </span>
                  ) : (
                    "غير متاح"
                  )
                }
              />
              <DataRow
                label="مهام الوورك هذا الشهر"
                value={
                  workUsed != null ? (
                    d?.work?.unlimited || workLimit == null ? (
                      <span className="tabular-nums">
                        <NumOrUnavailable n={workUsed} /> (بلا حد)
                      </span>
                    ) : (
                      <span className="tabular-nums">
                        <NumOrUnavailable n={workUsed} /> / {workLimit.toLocaleString("ar-EG")}
                      </span>
                    )
                  ) : (
                    "غير متاح"
                  )
                }
              />
              <DataRow
                label="انتهاء الباقة"
                value={
                  expiresAt ? (
                    <span className="tabular-nums">
                      {new Date(expiresAt).toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" })}
                      {daysLeft != null ? ` (باقي ${daysLeft.toLocaleString("ar-EG")} يوم)` : ""}
                    </span>
                  ) : (
                    "غير متاح"
                  )
                }
              />
            </div>
          </SectionCard>

          {/* بطاقة ختامية */}
          <p className="mt-4 flex items-start gap-3 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <Coins className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
            <span>
              <strong className="text-sl-ink">الكريدت إزاي بيتحسب؟</strong> كل رسالة/مهمة بتحسب توكنز (دخل + خرج)
              حسب الموديل، وبتتحول لكريدت بأسعار المنصة. المهام المجدولة والوضع الحي ليهم تعريفة خاصة — وتقدر
              تلاحق كل قرش من صفحة الشحن.
            </span>
          </p>
        </>
      )}
    </PageFrame>
  );
}
