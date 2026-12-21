// ═══════════════════════════════════════════════════════════════════
// صفحة شحن الرصيد (🪙) — باقات الكريدت. بتقرأ GET /api/billing/
// credit-packages (نداء حقيقي عبر platform.call على الإنتاج): كروت
// الباقات (المبلغ بالكريدت + السعر بالجنيه + الهدية) + ملخص الباقة
// المختارة + نموذج إثبات التحويل + رقم التحويل فودافون كاش.
// V36: باقات المعاينة معلّمة بوضوح «باقات معاينة — الأسعار تحتاج
// تثبيت من الإدارة» — ومفيش باقات وهمية على مسار الخطأ.
// FIX-B2: «تأكيد الشحن» بقى طلب دفع يدوي حقيقي — POST
// /selena/api/subscriptions/submit (PaymentOrder بيتسجل فعليًا
// pending لحد مراجعة الإدارة). ممنوع توست نجاح من غير 2xx حقيقي.
// IMPL-A1 (2026-10-18): وضع «دفع اشتراك باقة» — لو المستخدم جاي من
// صفحة الاشتراكات بباقة مختارة (id + اسم + سعر من plans API) الصفحة
// بتعرض ملخص الباقة + نفس نموذج التحويل وتبعت planId الصحيح؛ ومن غير
// باقة (شحن رصيد) سلوك الكريدتس زي ما هو بالظبط.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useEffect, useState } from "react";
import { BadgeCheck, Copy, Gem, Wallet, FileImage, CheckCircle2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useSelena, type PlanPaymentIntent } from "@/lib/selena/store";
import { selenaApi } from "@/lib/selena/client";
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
  usePlatformData,
} from "./page-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { VODAFONE_CASH_NUMBER } from "@/lib/selena/payments";

// ─── العقد (رد الإنتاج selena-billing + الهدية الديمو) ───────────
interface CreditPackage {
  id: string;
  label?: string | null;
  credits?: number | null;
  priceEgp?: number | null;
  bonus?: number | null; // كريدت هدية (بيجي من الباك-إند لو مدعم)
}

interface TopupPayload {
  preview?: boolean;
  packages?: CreditPackage[];
}

// رقم التحويل من صفحة الشحن الحقيقية على الإنتاج (فودافون كاش — مصر)
// B5-PATCH (٢): المصدر الموحّد — نفس ثابت payments.ts (المستخدم في
// الاشتراكات) بدل نسخة مكررة محلية تنحرف عن الحقيقة.
const VF_CASH_NUMBER = VODAFONE_CASH_NUMBER;

// باقات المعاينة — بتشغّل نموذج الدفع اليدوي الحقيقي (PaymentOrder)
// في وضع المعاينة، ومعلّمة بوضوح «باقات معاينة — الأسعار تحتاج تثبيت
// من الإدارة». الإنتاج بيرجع باقات billing الحقيقية من نفس المسار.
const DEMO: TopupPayload = {
  preview: true,
  packages: [
    { id: "p50", label: "الباقة الأساسية", credits: 50, priceEgp: 25, bonus: 0 },
    { id: "p100", label: "الباقة الشعبية", credits: 100, priceEgp: 45, bonus: 10 },
    { id: "p250", label: "باقة الشغل", credits: 250, priceEgp: 100, bonus: 40 },
    { id: "p500", label: "باقة الاستوديو", credits: 500, priceEgp: 175, bonus: 125 },
  ],
};

// ─── مساعدات عرض ──────────────────────────────────────────────────
function pkgTitle(p: CreditPackage): string {
  return String(p.label || p.id || "باقة");
}

function numAr(n: unknown): string {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString("en-US") : "—";
}

/** قراءة صورة الإيصال → data URL (PNG/JPG/WebP ≤ 2.5 ميجا) */
function readReceipt(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type)) {
      reject(new Error("ارفع صورة إثبات الدفع (PNG/JPG/WebP)"));
      return;
    }
    if (file.size > 2.5 * 1024 * 1024) {
      reject(new Error("الصورة كبيرة — الحد 2.5 ميجا"));
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      const r = String(reader.result ?? "");
      resolve(r.includes(",") ? r : `data:${file.type};base64,${r}`);
    };
    reader.onerror = () => reject(new Error("فشل قراءة الصورة — جرّب تاني"));
    reader.readAsDataURL(file);
  });
}

interface SubmittedOrder {
  orderId: string;
  messageAr: string;
  mode: string;
}

// ─── الصفحة ───────────────────────────────────────────────────────
export default function TopupPage() {
  const user = useSelena((s) => s.user);
  const { data, loading, error, preview, refresh } = usePlatformData<TopupPayload>(
    "billing",
    "/credit-packages",
    "GET",
    DEMO
  );

  // V36: الباقات الحقيقية من الإنتاج بس — في المعاينة بنعرض باقات
  // المعاينة (معلّمة بوضوح تحت) عشان نموذج الدفع الحقيقي يفضل شغال.
  // الفشل من غير معاينة = فراغ صادق (مفيش ?? DEMO على مسار الخطأ).
  const isPreview = preview || Boolean(data?.preview);
  const raw = isPreview ? DEMO : (data ?? null);
  // ── تحصين: الباقات لازم مصفوفة فعلًا — أي شكل تاني (خريطة/عدد)
  // بيتسقط لفاضي بدل ما .find/.map/.reduce يوقعوا الصفحة.
  const packages: CreditPackage[] = Array.isArray(raw)
    ? (raw as CreditPackage[])
    : (Array.isArray(raw?.packages) ? raw.packages : []);

  // الباقة المختارة افتراضيًا: الأكثر طلبًا (250) لو موجودة
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected =
    packages.find((p) => p.id === selectedId) ??
    packages.find((p) => Number(p.credits) === 250) ??
    packages[2] ??
    packages[0] ??
    null;

  // ── FIX-B2 — نموذج الدفع اليدوي الحقيقي (PaymentOrder) ──
  const [senderName, setSenderName] = useState("");
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState<string>("");
  const [receipt, setReceipt] = useState<{ name: string; dataUrl: string } | null>(null);
  // SUBFIX-20261117 — رقم عملية فودافون كاش (اختياري).
  const [transferRef, setTransferRef] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [order, setOrder] = useState<SubmittedOrder | null>(null);

  // ── IMPL-A1 (2026-10-18) — وضع «دفع اشتراك باقة» ──
  // المستخدم جاي من صفحة الاشتراكات وباقة مختارة (id + اسم + سعر من
  // plans API): الصفحة بتعرض ملخص الباقة + نفس نموذج التحويل اليدوي وتبعت
  // planId الصحيح على /subscriptions/submit. النية بتتاخد مرة واحدة عند
  // الفتح — أي دخول تاني للصفحة (شحن رصيد من القايمة) = باقات الكريدتس.
  const [planOrder, setPlanOrder] = useState<PlanPaymentIntent | null>(null);
  useEffect(() => {
    const p = useSelena.getState().takePlanPayment();
    if (p) {
      setPlanOrder(p);
      if (p.priceEgp != null) setAmount(String(p.priceEgp)); // prefilled — قابل للتعديل
    }
  }, []);

  const onPickReceipt = async (file: File | null) => {
    if (!file) return;
    try {
      const dataUrl = await readReceipt(file);
      setReceipt({ name: file.name, dataUrl });
      setSubmitError(null);
    } catch (err) {
      setReceipt(null);
      setSubmitError((err as Error).message);
    }
  };

  /**
   * تأكيد الدفع — POST /selena/api/subscriptions/submit:
   * PaymentOrder بيتسجل فعليًا على السيرفر (pending) مع الإثبات —
   * في وضع الباقة (IMPL-A1) planId = الباقة المختارة نفسها، وفي وضع
   * الشحن planId = باقة الكريدتس. النجاح الوحيد = 2xx من السيرفر برقم
   * طلب — أي رفض بيتعرض بصدق.
   */
  const confirmTopup = async () => {
    const targetPlanId = planOrder ? planOrder.planId : selected?.id;
    if (!targetPlanId || submitting) return;
    setSubmitError(null);
    const amt = Number(amount || (planOrder ? planOrder.priceEgp : selected?.priceEgp));
    if (!senderName.trim() || senderName.trim().length < 2) {
      setSubmitError("اكتب اسم المحوِّل (زي ما هو في المحفظة)");
      return;
    }
    if (!/^[0-9+\s-]{8,20}$/.test(phone.trim())) {
      setSubmitError("اكتب رقم المحفظة اللي حوّلت منها صح");
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setSubmitError("اكتب المبلغ اللي حوّلته فعليًا");
      return;
    }
    if (!receipt) {
      setSubmitError("ارفق صورة إيصال التحويل (PNG/JPG/WebP)");
      return;
    }
    setSubmitting(true);
    try {
      const res = await selenaApi.submitManualOrder({
        planId: targetPlanId,
        cycle: "monthly",
        phone: phone.trim(),
        senderName: senderName.trim(),
        amount: amt,
        proofImage: receipt.dataUrl,
        transferRef: transferRef.trim() || undefined,
      });
      if (res?.ok && res.orderId) {
        setOrder({
          orderId: String(res.orderId),
          messageAr: String(res.messageAr ?? "طلبك وصل للإدارة — قيد المراجعة"),
          mode: String(res.mode ?? ""),
        });
        toast({
          title: planOrder ? "طلب الاشتراك اتسجل فعليًا ✅" : "طلب الشحن اتسجل فعليًا ✅",
          description: `طلب رقم ${res.orderId} — قيد مراجعة الإدارة (24 ساعة). تابع حالته من «طلباتي» في صفحة الاشتراكات.`,
        });
      } else {
        const msg = "السيرفر رجّع رد غير متوقع — اتأكد من البيانات وجرّب تاني";
        setSubmitError(msg);
        toast({ title: "الطلب ماتسجلش", description: msg, variant: "destructive" });
      }
    } catch (err) {
      const msg = (err as Error).message ?? "تعذر إرسال الطلب";
      setSubmitError(msg);
      toast({ title: "الطلب ماتسجلش", description: msg, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const resetOrder = () => {
    setOrder(null);
    setSenderName("");
    setPhone("");
    setAmount("");
    setReceipt(null);
    setTransferRef("");
    setSubmitError(null);
    setPlanOrder(null); // IMPL-A1 — بعد طلب ناجح نرجع لوضع شحن الكريدتس
  };

  const copyNumber = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(VF_CASH_NUMBER);
        toast({ title: "رقم المحفظة اتنسخ ✓", description: VF_CASH_NUMBER });
        return;
      }
    } catch {
      /* نسخ يدوي */
    }
    toast({ title: "انسخ الرقم يدويًا", description: VF_CASH_NUMBER });
  };

  // SUBFIX-20261117 — نسخ المبلغ بنقرة واحدة (للصقه في تطبيق الكاش).
  const copyAmount = async (value: string) => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard && value) {
        await navigator.clipboard.writeText(value);
        toast({ title: "المبلغ اتنسخ ✓", description: `${value} جنيه` });
        return;
      }
    } catch {
      /* نسخ يدوي */
    }
    toast({ title: "انسخ المبلغ يدويًا", description: value || "—" });
  };

  const maxBonus = packages.reduce((acc, p) => Math.max(acc, Number(p.bonus ?? 0)), 0);

  return (
    <PageFrame
      title={planOrder ? "دفع الاشتراك" : "شحن الرصيد"}
      icon={planOrder ? "💳" : "🪙"}
      subtitle={
        planOrder
          ? "اشتراك باقة شهرية بالتحويل اليدوي على فودافون كاش — بتتأكد من الإدارة"
          : "باقات الكريدت — اشتري واستخدمها على أي موديل، الدفع بفودافون كاش"
      }
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={isPreview} />

      {error ? <ErrorBanner error={error} onRetry={refresh} /> : null}

      {/* رصيدك */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="رصيدك الحالي" value={user?.credits != null ? numAr(user.credits) : "—"} hint="كريدت" tone="good" />
        <StatCard label="باقتك" value={user?.plan ?? "—"} />
        {planOrder ? (
          <StatCard label="الباقة المختارة" value={planOrder.planNameAr} />
        ) : (
          <StatCard label="الباقات المتاحة" value={packages.length} />
        )}
        {planOrder ? (
          <StatCard
            label="المطلوب"
            value={planOrder.priceEgp != null ? `${numAr(planOrder.priceEgp)} ج.م` : "—"}
            hint="شهريًا · فودافون كاش"
          />
        ) : (
          <StatCard label="أكبر هدية" value={maxBonus > 0 ? `+${numAr(maxBonus)}` : "—"} hint="كريدت هدية" />
        )}
      </div>

      {loading ? (
        <PageSkeleton rows={4} />
      ) : order ? (
        /* ── الحالة الصادقة بعد الإرسال: قيد المراجعة ── */
        <SectionCard title="طلبك قيد المراجعة">
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-6 text-center">
            <CheckCircle2 className="h-10 w-10 text-emerald-300" aria-hidden="true" />
            <p className="text-sm font-extrabold text-emerald-200">
              اتسجل طلبك على السيرفر — {order.messageAr}
            </p>
            <p dir="ltr" className="rounded-lg bg-black/30 px-3 py-1.5 font-mono text-xs font-bold text-emerald-200">
              ORDER {order.orderId}
            </p>
            <p className="max-w-sm text-[11px] leading-5 text-emerald-200/80">
              {planOrder
                ? "الإدارة بتراجع إثبات التحويل وبتفعّل الباقة على حسابك — مفيش تفعيل تلقائي، وهتلاقي حالة الطلب في «طلباتي» بصفحة الاشتراكات."
                : "الإدارة بتراجع إثبات التحويل وبتضيف الرصيد يدويًا — مفيش تفعيل تلقائي، وهتلاقي حالة الطلب في صفحة الاشتراكات."}
            </p>
            <Button variant="outline" onClick={resetOrder} className="h-11 rounded-full px-6 text-xs font-bold">
              {planOrder ? "طلب جديد" : "طلب شحن جديد"}
            </Button>
          </div>
        </SectionCard>
      ) : (
        <>
          {/* SUBFIX-20261117 — خطوة الدفع أولًا: الرقم + المبلغ بنسخة واحدة،
              وكود USSD جاهز للاتصال. قبل كده الرقم كان تحت النموذج خالص،
              والمستخدم كان لازم يحفظ المبلغ من ذاكرته وهو بيحوّل. */}
          {planOrder ? (
            <div className="rounded-2xl border border-amber-300/40 bg-amber-300/10 p-4">
              <p className="text-sm font-extrabold text-amber-200">١ — حوّل المبلغ على فودافون كاش</p>
              <p className="mt-1 text-[11px] leading-5 text-amber-200/80">
                حوّل بالظبط المبلغ ده — وبعدها ارجع هنا واضغط «أنا حوّلت». التفعيل يدوي من الإدارة خلال ٢٤ ساعة.
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div className="rounded-2xl border border-amber-300/25 bg-black/20 p-3">
                  <p className="text-[11px] font-bold text-amber-200/80">رقم المحفظة</p>
                  <p dir="ltr" className="mt-1 font-mono text-xl font-extrabold tracking-wider text-amber-100">{VF_CASH_NUMBER}</p>
                  <Button variant="outline" onClick={() => void copyNumber()} className="mt-2 h-9 gap-1.5 rounded-full border-amber-300/40 bg-transparent px-4 text-xs font-bold text-amber-200 hover:bg-amber-300/10">
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" /> نسخ الرقم
                  </Button>
                </div>
                <div className="rounded-2xl border border-amber-300/25 bg-black/20 p-3">
                  <p className="text-[11px] font-bold text-amber-200/80">المبلغ بالظبط</p>
                  <p dir="ltr" className="mt-1 font-mono text-xl font-extrabold tracking-wider text-amber-100">
                    {planOrder.priceEgp != null ? `${numAr(planOrder.priceEgp)} ج.م` : "—"}
                  </p>
                  <Button variant="outline" disabled={planOrder.priceEgp == null} onClick={() => void copyAmount(String(planOrder.priceEgp ?? ""))} className="mt-2 h-9 gap-1.5 rounded-full border-amber-300/40 bg-transparent px-4 text-xs font-bold text-amber-200 hover:bg-amber-300/10 disabled:opacity-50">
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" /> نسخ المبلغ
                  </Button>
                </div>
              </div>
              {planOrder.priceEgp != null ? (
                <div className="mt-3 rounded-2xl border border-amber-300/25 bg-black/20 p-3">
                  <p className="text-[11px] font-bold text-amber-200/80">أو اتصل بالكود مباشرة (من موبايلك — الرقم والمبلغ جاهزين):</p>
                  <p dir="ltr" className="mt-1 font-mono text-base font-extrabold tracking-wider text-amber-100">
                    *9*7*{VF_CASH_NUMBER}*{planOrder.priceEgp}#
                  </p>
                  <a
                    href={`tel:*9*7*${VF_CASH_NUMBER}*${planOrder.priceEgp}%23`}
                    className="mt-2 inline-flex h-10 items-center gap-1.5 rounded-full sl-grad-bg px-5 text-xs font-extrabold text-white hover:opacity-90"
                  >
                    📞 اتصل بالكود وحوّل
                  </a>
                  <p className="mt-2 text-[10px] leading-5 text-amber-200/80">
                    بعد الاتصال هتدخل الرقم السري بتاع محفظتك بنفسك على موبايلك — الرقم السري مابيتكتبش في سيلينا أبدًا. لو الكود مشتغلش، اطلب *9# واختار «تحويل أموال» أو حوّل من تطبيق أنا فودافون.
                  </p>
                </div>
              ) : null}
              <p className="mt-3 text-[11px] font-bold text-amber-200">٢ — ارجع هنا · ٣ — املا النموذج تحت واضغط «أنا حوّلت — تأكيد الاشتراك»</p>
            </div>
          ) : null}
          {/* الباقات — IMPL-A1 (2026-10-18): بتتخفى في وضع «دفع اشتراك باقة» */}
          {planOrder ? null : (
          <SectionCard
            title="اختار باقة الشحن"
            desc={isPreview ? "باقات معاينة — الأسعار تحتاج تثبيت من الإدارة" : undefined}
          >
            {isPreview ? (
              <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-[10px] font-bold text-amber-300">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                باقات معاينة — الأسعار تحتاج تثبيت من الإدارة
              </p>
            ) : null}
            {packages.length === 0 ? (
              <EmptyState
                icon="🪙"
                text={
                  error
                    ? "تعذّر تحميل الباقات من خدمة الفوترة — جرّب التحديث."
                    : "مفيش باقات شحن متاحة حاليًا — كلّم الإدارة أو جرّب التحديث."
                }
              />
            ) : (
              <div role="group" aria-label="باقات شحن الرصيد" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {packages.map((p) => {
                  const isSelected = selected?.id === p.id;
                  const credits = Number(p.credits);
                  const bonus = Number(p.bonus ?? 0);
                  const perCredit = credits > 0 && Number.isFinite(Number(p.priceEgp)) ? Number(p.priceEgp) / credits : null;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={isSelected}
                      aria-label={`باقة ${pkgTitle(p)}: ${numAr(p.credits)} كريدت بـ ${numAr(p.priceEgp)} جنيه${bonus > 0 ? ` مع ${bonus} كريدت هدية` : ""}`}
                      onClick={() => setSelectedId(p.id)}
                      className={cn(
                        "flex min-h-[44px] flex-col gap-2 rounded-2xl border p-4 text-start transition-all",
                        isSelected
                          ? "border-violet-400/60 bg-violet-400/10 shadow-[0_0_22px_var(--sl-glow)]"
                          : "border-sl-line bg-sl-surface2 hover:border-violet-400/40 hover:bg-white/[0.06]"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-extrabold text-sl-ink">{pkgTitle(p)}</h3>
                        {credits === 250 ? (
                          <span className="sl-grad-bg rounded-full px-2 py-0.5 text-[10px] font-bold text-white">الأكثر طلبًا</span>
                        ) : credits === 500 ? (
                          <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">الأوفر</span>
                        ) : null}
                      </div>
                      <p className="text-2xl font-extrabold tabular-nums sl-grad-text">
                        {numAr(p.credits)}
                        <span className="ms-1.5 text-sm font-bold">كريدت</span>
                      </p>
                      <p className="text-sm font-bold tabular-nums text-sl-ink">
                        {numAr(p.priceEgp)} <span className="text-xs font-semibold text-sl-dim">جنيه</span>
                      </p>
                      {bonus > 0 ? (
                        <span className="rounded-full bg-emerald-400/10 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                          +{numAr(bonus)} كريدت هدية
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-sl-dim">من غير هدية</span>
                      )}
                      {perCredit != null ? (
                        <span className="mt-auto text-[10px] tabular-nums text-sl-dim">
                          ≈ {perCredit.toFixed(2)} قرش للكريدت
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </SectionCard>
          )}

          {/* ملخص الطلب + نموذج إثبات التحويل — IMPL-A1: في وضع الباقة
              الملخص بيتحول لخطة الاشتراك المختارة بنفس نموذج التحويل */}
          {(planOrder || selected) ? (
            <SectionCard
              title={planOrder ? "ملخص الاشتراك وإثبات التحويل" : "ملخص الطلب وإثبات التحويل"}
              desc={
                planOrder
                  ? "الخطة والتحويل بيتسجلوا على السيرفر — الإدارة بتراجع الإثبات قبل تفعيل الباقة"
                  : "الحقلول دي بتتبعت للسيرفر مع طلبك — الإدارة بتراجعها قبل إضافة الرصيد"
              }
              actions={
                <span className="flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
                  <Gem className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
                  {planOrder ? planOrder.planNameAr : selected ? pkgTitle(selected) : ""}
                </span>
              }
            >
              {planOrder ? (
                <>
                  <DataRow label="الخطة" value={planOrder.planNameAr} />
                  <DataRow label="الدورة" value="شهري" />
                  <DataRow
                    label="المبلغ المطلوب"
                    value={
                      <span className="sl-grad-text font-extrabold">
                        {planOrder.priceEgp != null ? `${numAr(planOrder.priceEgp)} ج.م (فودافون كاش)` : "اكتبه تحت زي ما حوّلت"}
                      </span>
                    }
                  />
                  {/* OFFER-50 — السعر الأصلي قبل الخصم (المطلوب = سعر العرض). */}
                  {planOrder.offerLabelAr && planOrder.originalPriceEgp != null ? (
                    <DataRow
                      label="العرض"
                      value={
                        <span className="font-extrabold text-amber-200">
                          {planOrder.offerLabelAr} — السعر الأصلي {numAr(planOrder.originalPriceEgp)} ج.م
                        </span>
                      }
                    />
                  ) : null}
                </>
              ) : selected ? (
                <>
                  <DataRow label="الباقة" value={pkgTitle(selected)} />
                  <DataRow label="الكريدت" value={`${numAr(selected.credits)} كريدت`} />
                  <DataRow
                    label="الهدية"
                    value={Number(selected.bonus ?? 0) > 0 ? `+${numAr(selected.bonus)} كريدت` : "—"}
                  />
                  <DataRow
                    label="هتحصل على"
                    value={
                      <span className="sl-grad-text font-extrabold">
                        {numAr(Number(selected.credits) + Number(selected.bonus ?? 0))} كريدت
                      </span>
                    }
                  />
                  <DataRow label="المبلغ المطلوب" value={`${numAr(selected.priceEgp)} جنيه (فودافون كاش)`} />
                </>
              ) : null}

              {/* نموذج الإثبات */}
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold text-sl-dim">اسم المحوِّل (زي المحفظة)</span>
                  <Input
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    placeholder="مثال: أحمد محمد"
                    aria-label="اسم المحوِّل"
                    className="h-11 rounded-2xl border-sl-line bg-sl-surface text-sm text-sl-ink placeholder:text-sl-dim"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold text-sl-dim">رقم المحفظة اللي حوّلت منها</span>
                  <Input
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01xxxxxxxxx"
                    aria-label="رقم المحفظة"
                    className="h-11 rounded-2xl border-sl-line bg-sl-surface text-sm text-sl-ink placeholder:text-sl-dim"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold text-sl-dim">المبلغ المحوَّل (جنيه)</span>
                  <Input
                    dir="ltr"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder={String((planOrder ? planOrder.priceEgp : selected?.priceEgp) ?? "")}
                    aria-label="المبلغ المحوَّل بالجنيه"
                    className="h-11 rounded-2xl border-sl-line bg-sl-surface text-sm text-sl-ink placeholder:text-sl-dim"
                  />
                  {planOrder?.priceEgp != null ? (
                    <span className="text-[10px] font-bold text-sl-dim">
                      المطلوب: {numAr(planOrder.priceEgp)} ج.م — عدّل الرقم لو حوّلت مبلغ مختلف
                    </span>
                  ) : null}
                </label>
                {planOrder ? (
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-bold text-sl-dim">رقم عملية التحويل (اختياري — بييجي في رسالة فودافون كاش بعد التحويل)</span>
                    <Input
                      dir="ltr"
                      value={transferRef}
                      onChange={(e) => setTransferRef(e.target.value)}
                      placeholder="مثال: 9876543210"
                      maxLength={40}
                      aria-label="رقم عملية التحويل"
                      className="h-11 rounded-2xl border-sl-line bg-sl-surface text-sm text-sl-ink placeholder:text-sl-dim"
                    />
                    <span className="text-[10px] font-bold text-sl-dim">
                      بيساعد الإدارة تلاقي تحويلك بسرعة — لو مش معاك سيبه فاضي.
                    </span>
                  </label>
                ) : null}
                <label className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-bold text-sl-dim">صورة إيصال التحويل (إجباري)</span>
                  <span className="flex h-11 items-center gap-2 rounded-2xl border border-dashed border-sl-line bg-sl-surface px-3 text-xs text-sl-dim">
                    <FileImage className="h-4 w-4 shrink-0 text-violet-300" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">
                      {receipt ? receipt.name : "اختار صورة PNG/JPG/WebP (حد 2.5 ميجا)"}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void onPickReceipt(e.target.files?.[0] ?? null)}
                      aria-label="رفع صورة إيصال التحويل"
                      className="sr-only"
                    />
                  </span>
                </label>
              </div>

              {submitError ? (
                <p className="mt-3 rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200" role="alert">
                  {submitError}
                </p>
              ) : null}

              <Button
                onClick={() => void confirmTopup()}
                disabled={submitting}
                className="mt-3 h-11 w-full gap-2 rounded-full sl-grad-bg text-white hover:opacity-90 disabled:opacity-60"
                aria-label={planOrder ? `تأكيد دفع اشتراك ${planOrder.planNameAr}` : `تأكيد شحن باقة ${selected ? pkgTitle(selected) : ""}`}
              >
                <Wallet className={cn("h-4 w-4", submitting && "animate-pulse")} aria-hidden="true" />
                {submitting
                  ? "بيتبعت للسيرفر…"
                  : planOrder
                    ? `أنا حوّلت — تأكيد الاشتراك • ${numAr(amount || planOrder.priceEgp)} جنيه`
                    : `تأكيد الشحن — ${numAr(amount || (selected?.priceEgp ?? 0))} جنيه`}
              </Button>
            </SectionCard>
          ) : null}

          {/* رقم التحويل */}
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300/25 bg-amber-300/10 p-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-300/15 text-lg" aria-hidden="true">
              💬
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-extrabold text-amber-200">حوّل على فودافون كاش</p>
              <p dir="ltr" className="font-mono text-lg font-extrabold tracking-wider text-amber-100">
                {VF_CASH_NUMBER}
              </p>
              <p className="text-[11px] leading-5 text-amber-200/80">
                محفظة فودافون على الرقم نفسه (مصر) — احتفظ بإيصال التحويل وصورته.
              </p>
            </div>
            <Button
              variant="outline"
              onClick={() => void copyNumber()}
              className="h-10 gap-1.5 rounded-full border-amber-300/40 bg-transparent px-4 text-xs font-bold text-amber-200 hover:bg-amber-300/10"
              aria-label="نسخ رقم محفظة فودافون كاش"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              نسخ الرقم
            </Button>
          </div>

          <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
            <strong className="text-sl-ink">
              <BadgeCheck className="ms-1 inline h-3.5 w-3.5 align-[-2px] text-emerald-300" aria-hidden="true" />
              {planOrder ? "الاشتراك مُراجَع يدويًا:" : "الدفع مُراجَع يدويًا:"}
            </strong>{" "}
            {planOrder ? (
              <>
                بعد التحويل على فودافون كاش ارفع صورة الإيصال من النموذج فوق واضغط «تأكيد الاشتراك» —
                الطلب بيتسجل على السيرفر ويوصل للإدارة اللي بتفعّل الباقة بعد المراجعة. تابع حالته من
                «طلباتي» في صفحة الاشتراكات. مفيش قبول تلقائي، وأرقام العمليات المكررة بتترفض على السيرفر.
              </>
            ) : (
              <>
                الكريدتس بتخصم على استهلاكك الفعلي من التوكنز حسب الموديل اللي تختاره. بعد التحويل ارفع
                صورة الإيصال من النموذج فوق واضغط «تأكيد الشحن» — الطلب بيتسجل على السيرفر ويوصل
                للإدارة اللي بتضيف الرصيد بعد المراجعة. مفيش قبول تلقائي، وأرقام العمليات المكررة
                بتترفض على السيرفر.
              </>
            )}
          </p>
        </>
      )}
    </PageFrame>
  );
}
