// ═══════════════════════════════════════════════════════════════════
// صفحة الاشتراكات (زرار الدولار) — أمر المالك ٢٥ سبتمبر #٥:
// «لما اختار خطه يحولني علي الاشتارك وانه يكتب رقم الفون واسم المحول
// والمبلغ ويرفع وصل» + «ولما اتاكد منه اقبله او ارفض مع ترك ملاحظه
// توصله علي حسابه». التدفق: اختار باقة → نموذج الدفع (رقم الفون +
// اسم المحوّل + المبلغ + وصل الدفع) → طلب يوصل للإدارة → القبول/الرفض
// بملاحظة تظهر هنا في «طلباتي» على حساب المستخدم.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Sparkles, Gem } from "lucide-react";
import { useSelena } from "@/lib/selena/store";
import { PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote, PageSkeleton } from "./page-kit";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type ManualOrder, priceEgpFromAr } from "@/lib/selena/payments";

// CSS نص «سيلينا بتعمل إيه؟» (نفس تنسيق شروط الاستخدام)
const ABOUT_CSS = `
.about-preview h3 { font-size: 15px; font-weight: 800; margin: 16px 0 6px; color: var(--sl-ink); }
.about-preview p { font-size: 13px; line-height: 2; margin: 6px 0; color: var(--sl-dim); }
.about-preview strong { color: var(--sl-ink); }
`;

interface SubsPlan {
  id: string;
  nameAr: string;
  priceAr: string;
  featuresAr: string[];
  current: boolean;
  /** OFFER-50 — السعر الأصلي قبل الخصم + سعر العرض (null = بلا عرض). */
  originalPriceAr?: string | null;
  offerPriceEgp?: number | null;
}

/** OFFER-50 — ملخص العرض من selena-billing /plans/public (مالكة العدّاد). */
interface OfferSummary {
  id?: string;
  active?: boolean;
  windowActive?: boolean;
  discountPct?: number;
  cap?: number;
  claimed?: number | null;
  remaining?: number | null;
  endsAt?: string;
  endsAtAr?: string;
  reason?: string | null;
}

interface SubsPayload {
  preview?: boolean;
  /** FIX-B3: مصدر الباقات — "demo" (تجريبية/معاينة فقط) أو "platform" (داشبورد حقيقي) أو "unavailable" (فشل المصدران — حالة فراغ صادقة، بلا باقات وهمية) */
  source?: "demo" | "platform" | "unavailable";
  plan: string;
  planLabelAr: string;
  paying: boolean;
  credits?: number | null;
  usesLeft?: number | null;
  dailyLeft?: number | null;
  plans: SubsPlan[];
  offer?: OfferSummary | null;
}

function timeAgoAr(v: string): string {
  const t = Date.parse(v);
  if (Number.isNaN(t)) return v;
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 1) return "الآن";
  if (mins < 60) return `قبل ${mins} دقيقة`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `قبل ${hrs} ساعة`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `قبل ${days} يوم`;
  return new Date(t).toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" });
}

const STATUS_AR: Record<ManualOrder["status"], string> = {
  pending: "في انتظار الإدارة",
  approved: "تم القبول ✓",
  rejected: "مرفوض",
};

interface PlanUsageRow {
  surface: string;
  used: number;
  cap: number;
  period: string;
  renewalAr: string;
}

// DAILY-TOKEN: الواجهة تعرض الميزانية اليومية المشتركة أولًا
// (كل الشات/الشغل/النطق/المحاضرات منها)، ثم السقوف التقنية.
const USAGE_AR: Record<string, string> = {
  imageGen: "توليد الصور (تقني)",
  videoGen: "توليد الفيديو (تقني)",
  asrMinutes: "التفريغ الصوتي (تقني)",
  scheduledRuns: "تنفيذات المهام المجدولة (تقني)",
  sandbox: "تشغيل البيئة المعزولة (تقني)",
  vision: "تحليل الصور (تقني)",
  search: "البحث (تقني)",
  webRead: "قراءة الويب (تقني)",
};

interface DailyBudgetRow {
  used: number;
  budget: number;
  remaining: number;
  resetAt: string;
  resetAr: string;
}

/** UNLIMITED-OFFER-20261115 (DELTA 2026-11-15, unlimited C3) — شارة
 *  «بلا حدود» من plan-usage: نفس حقل `unlimited` اللي بيقراه عدّاد
 *  الشات (active داخل النافذة فقط، endsAr نصها العربي). */
interface UnlimitedRow {
  active: boolean;
  endsAt: string;
  endsAr: string;
}

interface BankRow {
  bank: number;
  bankCap: number;
  totalRemaining: number;
  totalAvailable: number;
  resetAt: string;
  resetAr: string;
}

export default function SubscriptionsPage() {
  const [payload, setPayload] = useState<SubsPayload | null>(null);
  const [usage, setUsage] = useState<PlanUsageRow[] | null>(null);
  const [dailyBudget, setDailyBudget] = useState<DailyBudgetRow | null>(null);
  const [unlimited, setUnlimited] = useState<UnlimitedRow | null>(null);
  const [bank, setBank] = useState<BankRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [orders, setOrders] = useState<ManualOrder[] | null>(null);
  const [ordersLoading, setOrdersLoading] = useState(true);

  const [showAbout, setShowAbout] = useState(false);
  const [showCompare, setShowCompare] = useState(false);
  const [aboutHtml, setAboutHtml] = useState("");
  const [aboutLoading, setAboutLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/selena/api/subscriptions", { cache: "no-store" });
      setPayload((await res.json()) as SubsPayload);
    } catch {
      setPayload(null);
    } finally {
      setLoading(false);
    }
    // PLANS: استهلاك حقيقي من العدّاد — فشله يخفي القسم فقط (لا أرقام وهمية).
    try {
      const r = await fetch("/selena/api/account/plan-usage", { cache: "no-store" });
      if (r.ok) {
        const j = (await r.json()) as { usage?: PlanUsageRow[]; dailyBudget?: DailyBudgetRow; bank?: BankRow; unlimited?: UnlimitedRow };
        setUsage(Array.isArray(j.usage) ? j.usage : null);
        setDailyBudget(j.dailyBudget ?? null);
        // UNLIMITED-OFFER-20261115 (DELTA): شارة «بلا حدود» — غياب الحقل
        // (لو مسار plan-usage القديم لسه شغال) = العرض القديم بلا شارة.
        setUnlimited(j.unlimited ?? null);
        setBank(j.bank ?? null);
      } else {
        setUsage(null);
        setDailyBudget(null);
        setUnlimited(null);
        setBank(null);
      }
    } catch {
      setUsage(null);
      setDailyBudget(null);
      setUnlimited(null);
      setBank(null);
    }
  }, []);

  const loadOrders = useCallback(async () => {
    setOrdersLoading(true);
    try {
      const res = await fetch("/selena/api/subscriptions/my-orders", { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as { orders?: ManualOrder[] };
        setOrders(Array.isArray(d.orders) ? d.orders : []);
      } else {
        setOrders([]);
      }
    } catch {
      setOrders([]);
    } finally {
      setOrdersLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadOrders();
  }, [load, loadOrders]);

  // نص «سيلينا بتعمل إيه؟» من السيرفر (Setting: legal.aboutAr) — بيتعرض في النافذة
  useEffect(() => {
    if (!showAbout || aboutHtml) return;
    setAboutLoading(true);
    fetch("/selena/api/about", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { about?: string } | null) => setAboutHtml(j?.about ?? ""))
      .catch(() => setAboutHtml(""))
      .finally(() => setAboutLoading(false));
  }, [showAbout, aboutHtml]);

  // ── V26 (أمر المالك: «دفعت واقبلت الطلب بس لسه الخطه زي مهي») ──
  // الباقة لازم تتغير فورًا عند القبول من غير إعادة تحميل:
  // ١) مراقبة دورية كل ٢٠ ثانية لطلباتي — أول ما يظهر طلب مقبول
  //    → تحديث المستخدم + التشكيلة + الباقات كلها في الواجهة.
  // ٢) تحديث فوري لما الصفحة تتفتح لو فيه طلب مقبول.
  const openPage = useSelena((s) => s.openPage);
  const startPlanPayment = useSelena((s) => s.startPlanPayment);
  const refreshUser = useSelena((s) => s.refreshUser);
  const refreshRoster = useSelena((s) => s.refreshRoster);
  const lastAppliedRef = useRef<string | null>(null);

  useEffect(() => {
    const applyPlanIfApproved = (list: ManualOrder[] | null) => {
      if (!list?.length) return;
      const approved = list.find((o) => o.status === "approved");
      if (approved && lastAppliedRef.current !== approved.id) {
        lastAppliedRef.current = approved.id;
        void refreshUser().then(() => {
          void refreshRoster();
          void load(); // الباقات بتتقرا تاني والـ current هيتحدث
        });
      }
    };
    applyPlanIfApproved(orders);
  }, [orders, refreshUser, refreshRoster, load]);

  useEffect(() => {
    const timer = setInterval(() => {
      void loadOrders();
    }, 20000);
    return () => clearInterval(timer);
  }, [loadOrders]);

  const refreshAll = () => {
    void load();
    void loadOrders();
  };

  // ── اختيار باقة → الانتقال لصفحة الدفع بالباقة ────────────────────
  // IMPL-A1 (2026-10-18): كان بيفتح topup من غير الباقة → topup بيعرض
  // باقات الكريدتس وبيبعت planId بتاع حزمة كريدتس للطلب → 404
  // plan_not_found. دلوقتي الباقة (id + الاسم + السعر المستخرج من plans
  // API) بتنتقل معاه وtopup بيشغل وضع «دفع اشتراك» بنفس نموذج التحويل
  // اليدوي على /subscriptions/submit — والمبلغ مش hardcoded.
  const pickPlan = (plan: SubsPlan) => {
    if (plan.current || plan.id === "free") return; // المجانية مفعّلة للجميع — مش باقة تدفع
    startPlanPayment({
      planId: plan.id,
      planNameAr: plan.nameAr,
      priceEgp: priceEgpFromAr(plan.priceAr),
      // OFFER-50 — السعر الأصلي + وصف العرض يروحان لصفحة الدفع مع السعر
      // المخفّض (المطلوب في النموذج = سعر العرض من plans API).
      originalPriceEgp: plan.originalPriceAr ? priceEgpFromAr(plan.originalPriceAr) : null,
      offerLabelAr: plan.offerPriceEgp != null ? "خصم 50% — أول 20 مشترك بس" : null,
    });
    openPage("topup");
  };





  // ── رفع الوصل ────────────────────────────────────────────────────


  // ── إرسال طلب الاشتراك ───────────────────────────────────────────


  const plans = payload?.plans ?? [];
  const currentPlan = payload?.planLabelAr ?? "المجانية";
  const pendingCount = (orders ?? []).filter((o) => o.status === "pending").length;
  // OFFER-50 — ملخص العرض من الفوترة + سعر رقمي لأي باقة (لجدول المقارنة).
  const offer = payload?.offer ?? null;
  const priceNumOf = (id: string, fallback: number) =>
    priceEgpFromAr(plans.find((p) => p.id === id)?.priceAr) ?? fallback;
  // FREE-CORE-20261117 — الباقة المجانية من الـAPI (موجودة في المعاينة فقط؛
  // الفوترة بترجع المدفوعة بس) — مميزاتها بتتعرض كما هي، بلا أي تعديل.
  const freePlan = plans.find((p) => p.id === "free");

  return (
    <PageFrame
      title="الاشتراكات"
      icon="💳"
      subtitle="باقتك الحالية وترقيتها بالتحويل اليدوي — بتتأكد من الإدارة"
      actions={<RefreshBtn onClick={refreshAll} loading={loading || ordersLoading} />}
    >
      <style>{ABOUT_CSS}</style>
      <PreviewNote show={Boolean(payload?.preview)} />
      {payload?.source === "demo" ? (
        <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-[10px] font-bold text-amber-300">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
          معاينة — نفس الأسعار والحدود الحقيقية المعروضة في الإنتاج
        </p>
      ) : null}

      {/* حالة الحساب */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="باقتك" value={currentPlan} tone={payload?.paying ? "good" : "default"} />
        <StatCard label="الرصيد" value={payload?.credits != null ? `${Number(payload.credits).toFixed(1)}` : "—"} hint="كريدت" />
        <StatCard label="طلبات معلقة" value={pendingCount} tone={pendingCount > 0 ? "warn" : "default"} />
        <StatCard label="المتبقي النهارده" value={payload?.dailyLeft != null ? String(payload.dailyLeft) : "—"} />
      </div>

      {dailyBudget ? (
        <SectionCard title="ميزانيتك اليومية — الشات والشغل والنطق والمحاضرات كلها منها">
          <div className="rounded-2xl border border-sl-line bg-sl-surface p-3">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs font-bold text-sl-ink">توكنات الميزانية اليومية</p>
              <p className="text-[11px] font-bold text-sl-dim">
                {dailyBudget.used < 0
                  ? "غير متاح"
                  : unlimited?.active
                    ? `${dailyBudget.used} من ${dailyBudget.budget} — ✨ بلا حدود حتى ${unlimited.endsAr}`
                    : dailyBudget.budget === 0
                      ? "الباقة المجانية انتهت — اشترك عشان تكمل"
                      : `${dailyBudget.used} من ${dailyBudget.budget} (متبقّي ${dailyBudget.remaining})`}
              </p>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-violet-400" style={{ width: `${dailyBudget.used < 0 ? 0 : Math.min(100, Math.round((dailyBudget.used / Math.max(1, dailyBudget.budget)) * 100))}%` }} />
            </div>
            <p className="mt-1 text-[10px] text-sl-dim">تتجدد في {dailyBudget.resetAr} — غير المستهلَك يُرحَّل لرصيدك تلقائيًا.</p>
            {bank && bank.bank >= 0 ? (
              <p className="mt-1 text-[10px] font-bold text-sl-ink">رصيدك المرحّل: {bank.bank} من {bank.bankCap} توكن — إجمالي المتاح اليوم: {bank.totalRemaining} توكن.</p>
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {usage ? (
        <SectionCard title="استهلاكك الحالي — من العدّاد الحقيقي">
          <div className="grid gap-3 sm:grid-cols-2">
            {usage.map((u) => {
              const pct = u.used < 0 ? 0 : Math.min(100, Math.round((u.used / Math.max(1, u.cap)) * 100));
              return (
                <div key={u.surface} className="rounded-2xl border border-sl-line bg-sl-surface p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-xs font-bold text-sl-ink">{USAGE_AR[u.surface] ?? u.surface}</p>
                    <p className="text-[11px] font-bold text-sl-dim">
                      {u.used < 0 ? "غير متاح" : `${u.used} من ${u.cap}`}
                    </p>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full rounded-full bg-violet-400" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="mt-1 text-[10px] text-sl-dim">تتجدد في {u.renewalAr}</p>
                </div>
              );
            })}
          </div>
        </SectionCard>
      ) : null}

      <SectionCard
        title="اختار الباقة اللي على قد شغلك — بالجنيه المصري"
        actions={
          <button
            type="button"
            onClick={() => setShowAbout(true)}
            className="flex min-h-9 items-center gap-1.5 rounded-full border border-violet-400/40 bg-violet-400/10 px-3 py-1.5 text-[11px] font-bold text-violet-200 hover:bg-violet-400/20"
            aria-label="سيلينا بتعمل إيه؟"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            سيلينا بتعمل إيه؟
          </button>
        }
      >
        {loading && !payload ? (
          <PageSkeleton rows={4} />
        ) : payload?.source === "unavailable" ? (
          <div role="status" className="rounded-2xl border border-sl-line bg-sl-surface p-5 text-center">
            <p className="text-sm font-bold text-sl-ink">تعذّر تحميل الباقات من الفوترة دلوقتي</p>
            <p className="mt-1 text-xs leading-5 text-sl-dim">
              باقتك الحالية شغالة عادي — دي مشكلة تحميل بس، ومش هنعرض أسعار تجريبية بدل الحقيقية.
            </p>
            <button
              type="button"
              onClick={refreshAll}
              className="mt-3 rounded-full border border-sl-line bg-white/5 px-4 py-2 text-xs font-bold text-sl-ink hover:bg-white/10"
            >
              جرّب تاني
            </button>
          </div>
        ) : (
          <>
            {/* FREE-CORE-20261117 (قرار المالك 03:32 EET 17 نوفمبر): الأساسيات
                مجانًا للأبد — الملخص + الاختبار + البطاقات التعليمية. المدفوع
                للقوة الإضافية فقط، مش لإلغاء الأساسيات. لا free=0 ولا قطع. */}
            <div role="status" className="mb-4 rounded-2xl border border-emerald-400/50 bg-emerald-400/10 p-4 text-center">
              <p className="text-sm font-extrabold text-emerald-200">📚 الأساسيات مجانًا للأبد</p>
              <p className="mt-1 text-xs leading-5 text-emerald-200/80">
                الملخص والاختبار والبطاقات التعليمية مجانًا على طول — من غير اشتراك ومن غير ما تنتهي. الباقات المدفوعة للقوة الإضافية بس: شغل تقيل وميزانيات أكبر وفيديو أطول.
              </p>
              {freePlan ? (
                <ul className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-emerald-200/80">
                  {(freePlan.featuresAr ?? []).map((ft, k) => (
                    <li key={k}>✓ {ft}</li>
                  ))}
                </ul>
              ) : null}
            </div>
            {/* OFFER-50 — شارة العرض من عدّاد الفوترة (لا عدّاد محلي). */}
            {offer?.active ? (
              <div role="status" className="mb-4 rounded-2xl border border-amber-400/50 bg-amber-400/10 p-4 text-center">
                <p className="text-sm font-extrabold text-amber-200">🔥 عرض محدود: خصم 50% على كل الباقات المدفوعة</p>
                <p className="mt-1 text-xs leading-5 text-amber-200/80">
                  لأول 20 مشترك بس
                  {offer.remaining != null ? ` — باقي ${offer.remaining} من ${offer.cap ?? 20} مكان` : ""}
                  {" — لحد "}{offer.endsAtAr ?? "نهاية 18 نوفمبر 2026"}
                </p>
              </div>
            ) : offer?.reason === "cap_reached" ? (
              <div role="status" className="mb-4 rounded-2xl border border-red-400/40 bg-red-400/10 p-4 text-center">
                <p className="text-sm font-extrabold text-red-200">اكتمل عدد العرض — أول 20 مشترك خلصوا</p>
                <p className="mt-1 text-xs text-red-200/80">الأسعار المعروضة هي الأسعار العادية.</p>
              </div>
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {plans.filter((p) => p.id !== "free").map((p, idx) => {
              const hot = idx === 1; // الماكس — الأكثر اختيارًا
              const tone = idx === 0
                ? "border-amber-400/40 bg-amber-400/[0.07]"
                : idx === 1
                  ? "border-violet-400/70 bg-violet-400/[0.12] shadow-[0_0_30px_var(--sl-glow)] lg:-translate-y-1"
                  : "border-sky-400/40 bg-sky-400/[0.07]";
              const chip = idx === 0 ? "text-amber-200" : idx === 1 ? "text-violet-200" : "text-sky-200";
              const icon = idx === 0 ? "🥉" : idx === 1 ? "🥇" : "💎";
              const blurb = idx === 0
                ? "للمذاكرة والشغل الخفيف"
                : idx === 1
                  ? "الأنسب للطلبة — مذاكرة وشغل خفيف وتقيل"
                  : "أعلى سقوف — للاستخدام الثقيل";
              const dailyEg = `≈ ${Math.round((priceEgpFromAr(p.priceAr) ?? 0) / 30)} ج/يوم`;
              return (
                <div
                  key={p.id}
                  className={cn("relative flex flex-col gap-3 rounded-2xl border p-5", tone)}
                  aria-label={`باقة ${p.nameAr}`}
                >
                  {hot ? (
                    <span className="absolute -top-3 right-4 rounded-full sl-grad-bg px-3 py-1 text-[10px] font-extrabold text-white shadow-lg">
                      ⭐ الأنسب للطلبة
                    </span>
                  ) : null}
                  <div className="flex items-center justify-between gap-2">
                    <h3 className={cn("text-lg font-extrabold", chip)}>{icon} {p.nameAr}</h3>
                    {p.current ? (
                      <span className="rounded-full bg-emerald-400/20 px-2.5 py-0.5 text-[10px] font-bold text-emerald-200">باقتك ✓</span>
                    ) : null}
                  </div>
                  <p className="text-xs leading-6 text-sl-dim">{blurb}</p>
                  <div>
                    <p className="flex flex-wrap items-baseline gap-2 text-3xl font-extrabold text-sl-ink">
                      {p.priceAr}
                      {p.originalPriceAr && priceEgpFromAr(p.originalPriceAr) != null ? (
                        <span className="text-base font-bold text-sl-dim line-through">
                          {priceEgpFromAr(p.originalPriceAr)} ج.م
                        </span>
                      ) : null}
                    </p>
                    {p.offerPriceEgp != null ? (
                      <p className="mt-1 inline-flex rounded-full bg-amber-400/15 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-200">
                        🔥 خصم 50% — أول 20 بس
                      </p>
                    ) : null}
                    <p className="mt-0.5 text-[11px] text-sl-dim">{dailyEg} · دفع بالجنيه — مفيش كارت دولار</p>
                  </div>
                  <ul className="flex flex-1 flex-col gap-2">
                    {(p.featuresAr ?? []).map((ft, k) => (
                      <li key={k} className="flex items-start gap-1.5 text-[11px] leading-5 text-sl-dim">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
                        {ft}
                      </li>
                    ))}
                  </ul>
                  <Button
                    disabled={p.current}
                    onClick={() => pickPlan(p)}
                    className={cn(
                      "min-h-11 w-full font-extrabold",
                      hot ? "sl-grad-bg text-white hover:opacity-90" : "bg-white/10 text-sl-ink hover:bg-white/20"
                    )}
                    variant={hot ? "default" : "outline"}
                  >
                    {p.current ? "مفعّلة حاليًا" : hot ? `اشترك دلوقتي — ${priceEgpFromAr(p.priceAr) ?? ""} ج.م` : `اختار الباقة — ${priceEgpFromAr(p.priceAr) ?? ""} ج.م`}
                  </Button>
                </div>
              );
            })}
            </div>
          </>
        )}
        <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl border border-sl-line bg-sl-surface p-3 text-[11px] text-sl-dim">
          <span>✓ تغيير الباقة لأعلى أو لأقل بعد نهاية الشهر</span>
          <span>✓ مفيش التزام — تقدر توقف وقت ما تحب</span>
          <span>✓ دفع بالجنيه المصري</span>
        </p>
      </SectionCard>

      {/* SUBFIX-20261117 — إزاي تدفع؟ ٣ خطوات بس — بلا أي تغيير في الأسعار. */}
      <SectionCard title="إزاي تدفع؟ — ٣ خطوات">
        <ol className="flex flex-col gap-2 text-xs leading-6 text-sl-dim">
          <li><strong className="text-sl-ink">١ — اختار الباقة</strong> واضغط «اشترك» — هتتنقل لصفحة الدفع والمبلغ جاهز.</li>
          <li><strong className="text-sl-ink">٢ — حوّل المبلغ بالظبط</strong> على فودافون كاش <span dir="ltr" className="font-mono font-bold text-sl-ink">01000000000</span> (من الكود *9*7*الرقم*المبلغ# أو بنسخ الرقم والمبلغ) — واحتفظ برقم العملية من رسالة التأكيد.</li>
          <li><strong className="text-sl-ink">٣ — ارجع وأكّد الدفع</strong> برقم العملية وصورة الإيصال — الإدارة بتفعّل الباقة خلال ٢٤ ساعة، وحالة طلبك بتظهر تحت في «طلباتي».</li>
        </ol>
        <p className="mt-2 text-[11px] leading-5 text-sl-dim">الدفع تحويل يدوي بفودافون كاش بس دلوقتي — مفيش دفع بالكارت. لو حوّلت مبلغ مختلف عن سعر الباقة، الطلب مش هيتقبل والمبلغ هيرجعلك.</p>
      </SectionCard>

      {/* SUBFIX-20261117 — «طلباتي»: الصفحة كانت بتجيب الطلبات (وتعمل
          polling كل ٢٠ ثانية) من غير ما تعرضها أصلًا — وصفحة الدفع كانت
          بتحوّل المستخدم لهنا ٣ مرات. دلوقتي الطلبات ظاهرة بحالتها. */}
      <SectionCard
        title="طلباتي — حالة اشتراكاتك"
        actions={<span className="text-[11px] font-bold text-sl-dim">{pendingCount > 0 ? `${pendingCount} معلّق` : "لا طلبات معلقة"}</span>}
      >
        {ordersLoading && !orders ? (
          <PageSkeleton rows={2} />
        ) : (orders ?? []).length === 0 ? (
          <p className="py-3 text-center text-xs text-sl-dim">مفيش طلبات اشتراك لسه — اختار باقة من فوق وابدأ.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {(orders ?? []).map((o) => (
              <li key={o.id} className="rounded-2xl border border-sl-line bg-sl-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-extrabold text-sl-ink">{o.planNameAr} — {o.amountEgp != null ? `${o.amountEgp} ج.م` : "—"}</p>
                  <span className={cn("rounded-full px-2.5 py-0.5 text-[10px] font-bold", o.status === "approved" ? "bg-emerald-400/20 text-emerald-200" : o.status === "rejected" ? "bg-red-400/20 text-red-200" : "bg-amber-400/20 text-amber-200")}>
                    {STATUS_AR[o.status]}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-sl-dim">
                  {timeAgoAr(o.createdAt)}
                  {o.transferRef ? <> · رقم العملية: <span dir="ltr" className="font-bold text-sl-ink">{o.transferRef}</span></> : null}
                  {o.hasProof ? " · ✓ الإيصال مرفق" : ""}
                </p>
                {o.amountMismatchMessage ? (
                  <p className="mt-2 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200" role="alert">{o.amountMismatchMessage}</p>
                ) : null}
                {o.adminNote ? (
                  <p className="mt-2 rounded-xl border border-sl-line bg-white/5 px-3 py-2 text-xs leading-5 text-sl-dim">
                    <strong className="text-sl-ink">ملاحظة الإدارة: </strong>{o.adminNote}
                  </p>
                ) : o.status === "pending" ? (
                  <p className="mt-2 text-[11px] leading-5 text-sl-dim">الإدارة بتراجع إثبات التحويل وبتفعّل الباقة على حسابك — مفيش تفعيل تلقائي.</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {/* ═══ «لمزيد من التفاصيل عن الباقات» → جدول المقارنة الكامل ═══ */}
      <div className="mt-4 text-center">
        <button
          type="button"
          onClick={() => setShowCompare(true)}
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-violet-400/40 bg-violet-400/10 px-5 text-sm font-extrabold text-violet-200 transition-colors hover:bg-violet-400/20"
        >
          📊 لمزيد من التفاصيل عن الباقات — اضغط هنا
        </button>
      </div>

      {showCompare ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cmpTitle"
          onClick={() => setShowCompare(false)}
        >
          <div
            className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-3xl border border-sl-line bg-sl-surface p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="cmpTitle" className="text-xl font-extrabold sl-grad-text">📊 مقارنة الباقات والأسعار</h2>
              <button type="button" onClick={() => setShowCompare(false)} className="flex h-9 w-9 items-center justify-center rounded-full border border-sl-line text-sl-dim hover:text-sl-ink" aria-label="إغلاق">✕</button>
            </div>
            <p className="mb-4 text-xs leading-6 text-sl-dim">كل حاجة جنب بعضها — باقات سيلينا بالتفصيل، وبعدها مقارنة بالسعر اللي بتدفعه برّة.</p>

            <div className="overflow-x-auto rounded-2xl border border-sl-line">
              <table className="w-full min-w-[560px] border-collapse text-right text-[12px]">
                <thead>
                  <tr className="bg-white/5">
                    <th className="p-2.5 font-extrabold text-sl-ink">الميزة</th>
                    <th className="p-2.5 font-extrabold text-amber-200">برو — {priceNumOf("pro", 250)}ج</th>
                    <th className="p-2.5 font-extrabold text-violet-200">ماكس — {priceNumOf("max", 450)}ج 🥇</th>
                    <th className="p-2.5 font-extrabold text-sky-200">ألترا — {priceNumOf("ultra", 900)}ج</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">الميزانية اليومية</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٣ ملايين توكن</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٩ ملايين توكن</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٢٧ مليون توكن</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">سقف البنك المرحّل</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٩ ملايين توكن</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٢٧ مليون توكن</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٨١ مليون توكن</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">التجديد</td><td className="border-t border-sl-line p-2.5 text-sl-dim">00:00 بتوقيت القاهرة</td><td className="border-t border-sl-line p-2.5 text-sl-dim">00:00 بتوقيت القاهرة</td><td className="border-t border-sl-line p-2.5 text-sl-dim">00:00 بتوقيت القاهرة</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">مرفقات في الرسالة الواحدة</td><td className="border-t border-sl-line p-2.5 text-sl-dim">بلا حد</td><td className="border-t border-sl-line p-2.5 text-sl-dim">بلا حد</td><td className="border-t border-sl-line p-2.5 text-sl-dim">بلا حد</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">الحد الأقصى للطلب الواحد (كل المرفقات)</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٢٠٠ ميجا</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٢٠٠ ميجا</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٢٠٠ ميجا</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">توليد صور</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٥ صور/يوم</td><td className="border-t border-sl-line p-2.5 text-sl-dim">١٥ صورة/يوم</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٤٠ صورة/يوم</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">توليد فيديو</td><td className="border-t border-sl-line p-2.5 text-sl-dim">فيديو/يوم</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٢ فيديو/يوم</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٥ فيديو/يوم</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">مهام مجدولة نشطة</td><td className="border-t border-sl-line p-2.5 text-sl-dim">١٠</td><td className="border-t border-sl-line p-2.5 text-sl-dim">٣٠</td><td className="border-t border-sl-line p-2.5 text-sl-dim">١٠٠</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">تلجرام</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">واتساب</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✕</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 font-bold text-emerald-300" colSpan={4}>تغيير الباقة لأعلى أو لأقل بعد نهاية الشهر ✓</td></tr>
                </tbody>
              </table>
            </div>

            <h3 className="mt-6 mb-2 text-base font-extrabold text-sl-ink">سيلينا جنب غيرها</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border-2 border-violet-400/60 bg-violet-400/10 p-3">
                <div className="text-sm font-extrabold text-violet-200">🟡 سيلينا</div>
                <div className="mt-1 text-2xl font-extrabold sl-grad-text">{priceNumOf("pro", 250)} ج.م</div>
                <div className="mt-1.5 text-[11px] leading-5 text-sl-dim"><b className="text-sl-ink">بالجنيه المصري</b> — من غير كارت دولار<br/>عربي مصري طبيعي<br/>بتشتغل مش بتتكلم بس<br/>مهام مجدولة + واتس/تلجرام</div>
              </div>
              <div className="rounded-2xl border border-sl-line bg-sl-surface2 p-3">
                <div className="text-sm font-extrabold text-sl-ink">ChatGPT</div>
                <div className="mt-1 text-2xl font-extrabold text-sl-ink">$20</div>
                <div className="mt-1.5 text-[11px] leading-5 text-sl-dim">≈ 1,045 جنيه بالتحويل<br/>محتاج كارت دولار<br/>مفيش دفع بالجنيه</div>
              </div>
              <div className="rounded-2xl border border-sl-line bg-sl-surface2 p-3">
                <div className="text-sm font-extrabold text-sl-ink">Claude</div>
                <div className="mt-1 text-2xl font-extrabold text-sl-ink">$20</div>
                <div className="mt-1.5 text-[11px] leading-5 text-sl-dim">≈ 1,045 جنيه بالتحويل<br/>محتاج كارت دولار<br/>مفيش مهام مجدولة</div>
              </div>
              <div className="rounded-2xl border border-sl-line bg-sl-surface2 p-3">
                <div className="text-sm font-extrabold text-sl-ink">Gemini</div>
                <div className="mt-1 text-2xl font-extrabold text-sl-ink">$19.99</div>
                <div className="mt-1.5 text-[11px] leading-5 text-sl-dim">≈ 1,044 جنيه بالتحويل<br/>محتاج كارت دولار<br/>مفيش تحكم من واتساب</div>
              </div>
            </div>
            <p className="mt-4 text-[11px] leading-5 text-sl-dim">* أسعار المنصات التانية من صفحاتها الرسمية (أكتوبر 2026)، والتحويل بسعر 52.25 ج/دولار.</p>
          </div>
        </div>
      ) : null}

      {/* ═══ سيلينا بتعمل إيه؟ — نافذة التعريف من الـDB (قابلة للتعديل من لوحة الأدمن) ═══ */}
      {showAbout ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="aboutTitle"
          onClick={() => setShowAbout(false)}
        >
          <div
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-sl-line bg-sl-surface p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 id="aboutTitle" className="text-xl font-extrabold sl-grad-text">✨ سيلينا بتعمل إيه؟</h2>
              <button
                type="button"
                onClick={() => setShowAbout(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-sl-line text-sl-dim hover:text-sl-ink"
                aria-label="إغلاق"
              >✕</button>
            </div>
            {aboutLoading ? (
              <p className="py-6 text-center text-sm text-sl-dim">جارٍ التحميل…</p>
            ) : (
              <div className="about-preview" dangerouslySetInnerHTML={{ __html: aboutHtml }} />
            )}
            <div className="mt-5 flex flex-wrap gap-3">
              <Button
                onClick={() => { setShowAbout(false); document.getElementById("plans")?.scrollIntoView({ behavior: "smooth" }); }}
                className="sl-grad-bg min-h-11 flex-1 font-extrabold text-white hover:opacity-90"
              >
                يلا اختار باقتك دلوقت
              </Button>
              <Button variant="outline" onClick={() => setShowAbout(false)} className="min-h-11 font-bold">قفل</Button>
            </div>
          </div>
        </div>
      ) : null}
    </PageFrame>
  );
}
