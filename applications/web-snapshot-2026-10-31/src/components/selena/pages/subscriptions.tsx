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
}

interface SubsPayload {
  preview?: boolean;
  /** FIX-B3: مصدر الباقات — "demo" (تجريبية/فالباك) أو "platform" (داشبورد حقيقي) */
  source?: "demo" | "platform";
  plan: string;
  planLabelAr: string;
  paying: boolean;
  credits?: number | null;
  usesLeft?: number | null;
  dailyLeft?: number | null;
  plans: SubsPlan[];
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

export default function SubscriptionsPage() {
  const [payload, setPayload] = useState<SubsPayload | null>(null);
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
    });
    openPage("topup");
  };





  // ── رفع الوصل ────────────────────────────────────────────────────


  // ── إرسال طلب الاشتراك ───────────────────────────────────────────


  const plans = payload?.plans ?? [];
  const currentPlan = payload?.planLabelAr ?? "المجانية";
  const pendingCount = (orders ?? []).filter((o) => o.status === "pending").length;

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
          الباقات المعروضة تجريبية — الأسعار تحتاج تثبيت من الإدارة (الخطط الحقيقية من لوحة الداشبورد)
        </p>
      ) : null}

      {/* حالة الحساب */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="باقتك" value={currentPlan} tone={payload?.paying ? "good" : "default"} />
        <StatCard label="الرصيد" value={payload?.credits != null ? `${Number(payload.credits).toFixed(1)}` : "—"} hint="كريدت" />
        <StatCard label="طلبات معلقة" value={pendingCount} tone={pendingCount > 0 ? "warn" : "default"} />
        <StatCard label="المتبقي النهارده" value={payload?.dailyLeft != null ? String(payload.dailyLeft) : "غير محدود"} />
      </div>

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
        ) : (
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
                  : "بلا حدود — كل قوة سيلينا";
              const dailyEg = idx === 0 ? "≈ ٨ ج/يوم" : idx === 1 ? "≈ ١٥ ج/يوم" : "≈ ٢٦ ج/يوم";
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
                    <p className="text-3xl font-extrabold text-sl-ink">{p.priceAr}</p>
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
                    {p.current ? "مفعّلة حاليًا" : hot ? "اشترك دلوقتي" : "اختار الباقة"}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
        <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl border border-sl-line bg-sl-surface p-3 text-[11px] text-sl-dim">
          <span>✓ تغيير الباقة لأعلى أو لأقل بعد نهاية الشهر</span>
          <span>✓ مفيش التزام — تقدر توقف وقت ما تحب</span>
          <span>✓ دفع بالجنيه المصري</span>
        </p>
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
                    <th className="p-2.5 font-extrabold text-amber-200">برو — 250ج</th>
                    <th className="p-2.5 font-extrabold text-violet-200">ماكس — 450ج 🥇</th>
                    <th className="p-2.5 font-extrabold text-sky-200">ألترا — 800ج</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">الرسائل في اليوم</td><td className="border-t border-sl-line p-2.5 text-sl-dim">350</td><td className="border-t border-sl-line p-2.5 text-sl-dim">1,000</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفيش ليميت</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">فاصل بين الرسائل</td><td className="border-t border-sl-line p-2.5 text-sl-dim">دقيقة ونص</td><td className="border-t border-sl-line p-2.5 text-sl-dim">30 ثانية</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفيش انتظار</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">الشات اللايف</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفيش</td><td className="border-t border-sl-line p-2.5 text-sl-dim">10 دقايق</td><td className="border-t border-sl-line p-2.5 text-sl-dim">30 دقيقة يوميًا</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">التجديد</td><td className="border-t border-sl-line p-2.5 text-sl-dim">كل 12 ساعة</td><td className="border-t border-sl-line p-2.5 text-sl-dim">كل 12 ساعة</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفيش</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">مستندات في اليوم</td><td className="border-t border-sl-line p-2.5 text-sl-dim">10</td><td className="border-t border-sl-line p-2.5 text-sl-dim">20</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفيش ليميت شهري</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">صور في اليوم</td><td className="border-t border-sl-line p-2.5 text-sl-dim">10</td><td className="border-t border-sl-line p-2.5 text-sl-dim">20</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفتوح</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">مرفقات مرة واحدة</td><td className="border-t border-sl-line p-2.5 text-sl-dim">10</td><td className="border-t border-sl-line p-2.5 text-sl-dim">10</td><td className="border-t border-sl-line p-2.5 text-sl-dim">10</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">فاصل المرفقات</td><td className="border-t border-sl-line p-2.5 text-sl-dim">1 كل ساعة ونص</td><td className="border-t border-sl-line p-2.5 text-sl-dim">4 كل 45 دقيقة</td><td className="border-t border-sl-line p-2.5 text-sl-dim">10 في الساعة</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">حجم الملف الواحد</td><td className="border-t border-sl-line p-2.5 text-sl-dim">1.5 ميجا</td><td className="border-t border-sl-line p-2.5 text-sl-dim">3 ميجا</td><td className="border-t border-sl-line p-2.5 text-sl-dim">5 ميجا</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">رفع فيديو</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفيش</td><td className="border-t border-sl-line p-2.5 text-sl-dim">فيديو واحد/يوم</td><td className="border-t border-sl-line p-2.5 text-sl-dim">2 فيديو/يوم</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">حجم الفيديو الواحد</td><td className="border-t border-sl-line p-2.5 text-sl-dim">—</td><td className="border-t border-sl-line p-2.5 text-sl-dim">12 ميجا</td><td className="border-t border-sl-line p-2.5 text-sl-dim">25 ميجا</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">توليد صور</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفيش</td><td className="border-t border-sl-line p-2.5 text-sl-dim">صورة/يوم</td><td className="border-t border-sl-line p-2.5 text-sl-dim">4 صور/يوم</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">توليد فيديو</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفيش</td><td className="border-t border-sl-line p-2.5 text-sl-dim">فيديو/يوم</td><td className="border-t border-sl-line p-2.5 text-sl-dim">2 فيديو/يوم</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">توليد صور جوه الملفات</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفيش</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفيش</td><td className="border-t border-sl-line p-2.5 text-sl-dim">بدون حدود</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">أدوات الذكاء الاصطناعي</td><td className="border-t border-sl-line p-2.5 text-sl-dim">حسب الحدود</td><td className="border-t border-sl-line p-2.5 text-sl-dim">حسب الحدود</td><td className="border-t border-sl-line p-2.5 text-sl-dim">مفيش ليميت شهري</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">تلجرام</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">واتساب</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✕</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 text-sl-dim">مهام مجدولة تلقائيًا</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td><td className="border-t border-sl-line p-2.5 text-sl-dim">✓</td></tr>
                  <tr><td className="border-t border-sl-line p-2.5 font-bold text-emerald-300" colSpan={4}>تغيير الباقة لأعلى أو لأقل بعد نهاية الشهر ✓</td></tr>
                </tbody>
              </table>
            </div>

            <h3 className="mt-6 mb-2 text-base font-extrabold text-sl-ink">سيلينا جنب غيرها</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border-2 border-violet-400/60 bg-violet-400/10 p-3">
                <div className="text-sm font-extrabold text-violet-200">🟡 سيلينا</div>
                <div className="mt-1 text-2xl font-extrabold sl-grad-text">250 ج.م</div>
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
