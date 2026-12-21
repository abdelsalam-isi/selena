// ═══════════════════════════════════════════════════════════════════
// صفحة الباقات (الأدمن 💼) — مدير باقات المنصة: كروت لكل باقة (الاسم،
// السعر، المميزات، عدد المشتركين) + محرر تعديل حقيقي. الداتا من
// dashboard GET /api/admin/plans. V36: مفيش بيانات وهمية — الفشل/
// المعاينة = حالة خطأ/فراغ صادقة.
// FIX-B2: «تعديل» بقى محرر حقيقي — PUT /api/admin/plans عبر
// platform.call (حقول بيضاء فقط + تحقق صارم من السيرفر + باك أب +
// إعادة تشغيل الفوترة). أي رفض (هامش خارج النطاق/صيغة سعر) بيتعرض
// بصدق — النجاح الوحيد = 2xx من السيرفر. ممنوع أي تغيير في قيم
// التسعير المعروضة — التوصيل بس.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Check, Pencil, Users2, Crown, Save, X } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { usePlatformData, PageFrame, RefreshBtn, SectionCard, StatCard, PreviewNote, PageSkeleton, EmptyState, ErrorBanner } from "./page-kit";
import { selenaApi } from "@/lib/selena/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// ─── الأنواع + تطبيع داتا الإنتاج ──────────────────────────────────
interface AdminPlan {
  id: string;
  nameAr: string;
  priceAr: string;
  featuresAr: string[];
  subscribers: number;
}
type Raw = Record<string, unknown>;
type PlansRaw = AdminPlan[] | Raw;

function asList(payload: unknown): Raw[] {
  if (Array.isArray(payload)) return payload as Raw[];
  if (payload && typeof payload === "object") {
    const obj = payload as Raw;
    for (const k of ["plans", "items", "list", "results", "data"]) {
      if (Array.isArray(obj[k])) return obj[k] as Raw[];
    }
    if (obj.data && typeof obj.data === "object" && !Array.isArray(obj.data)) return asList(obj.data);
    for (const v of Object.values(obj)) {
      if (Array.isArray(v)) return v as Raw[];
    }
  }
  return [];
}
function str(v: unknown, fb = "—"): string {
  if (typeof v === "string" && v.trim()) return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return fb;
}
function normPlan(p: Raw): AdminPlan {
  const rawFeatures = (p.featuresAr ?? p.features ?? p.perks ?? p.benefits) as unknown;
  const featuresAr = Array.isArray(rawFeatures)
    ? rawFeatures.map((f) => str(f, "ميزة")).filter(Boolean)
    : typeof rawFeatures === "string" && rawFeatures.trim()
      ? rawFeatures.split(/[,،\n]/).map((f) => f.trim()).filter(Boolean)
      : [];
  const rawPrice = p.priceAr ?? p.price ?? p.priceEgp ?? p.amount;
  const priceNum = typeof rawPrice === "number" ? rawPrice : Number(String(rawPrice ?? "").replace(/[^\d.]/g, ""));
  const priceAr = Number.isFinite(priceNum) && priceNum > 0 ? `${priceNum.toLocaleString("ar-EG")} ج.م/شهر` : str(rawPrice, "—");
  return {
    id: str(p.id ?? p.key ?? p.planId ?? p.name ?? p.nameAr, ""),
    nameAr: str(p.nameAr ?? p.name ?? p.displayName ?? p.label, "باقة"),
    priceAr,
    featuresAr,
    subscribers: typeof p.subscribers === "number" ? p.subscribers : Number(p.subscriberCount ?? p.users ?? p.count ?? 0) || 0,
  };
}

// شارة تاج للباقة الأعلى
const TOP_PLAN = "boss";

// ─── محرر الباقة (FIX-B2 — PUT /api/admin/plans) ──────────────────
interface PlanDraft {
  id: string;
  nameAr: string;
  tagline: string;
  priceMonthly: string;
  messageQuota: string;
  workTasksMonthly: string;
  modelTier: string; // free | paid | all | ""
  active: boolean;
  highlight: boolean;
}

function draftFromRaw(p: Raw): PlanDraft {
  return {
    id: str(p.id ?? "", ""),
    nameAr: str(p.nameAr ?? p.name ?? "", ""),
    tagline: str(p.tagline ?? "", ""),
    priceMonthly: str(p.priceMonthly ?? "", ""),
    messageQuota: p.messageQuota == null ? "" : String(p.messageQuota),
    workTasksMonthly: p.workTasksMonthly == null ? "" : String(p.workTasksMonthly),
    modelTier: ["free", "paid", "all"].includes(String(p.modelTier ?? "")) ? String(p.modelTier) : "",
    active: p.active === undefined ? true : Boolean(p.active),
    highlight: Boolean(p.highlight),
  };
}

/** بناء جسم PUT من المحرر — الحقول الفاضية متشالة (عقد السيرفر: حقول موجودة فقط) */
function putBodyFromDraft(d: PlanDraft, confirmMarginOut: boolean): Record<string, unknown> {
  const item: Record<string, unknown> = { id: d.id };
  if (d.nameAr.trim()) item.nameAr = d.nameAr.trim();
  if (d.tagline.trim()) item.tagline = d.tagline.trim();
  if (d.priceMonthly.trim()) item.priceMonthly = d.priceMonthly.trim();
  item.active = d.active;
  item.highlight = d.highlight;
  if (d.modelTier) item.modelTier = d.modelTier;
  if (d.messageQuota.trim()) {
    const q = Number(d.messageQuota);
    if (Number.isFinite(q)) item.messageQuota = Math.min(100000, Math.max(1, Math.round(q)));
  }
  if (d.workTasksMonthly.trim()) {
    const w = Number(d.workTasksMonthly);
    if (Number.isFinite(w)) item.workTasksMonthly = Math.min(100000, Math.max(0, Math.round(w)));
  }
  const body: Record<string, unknown> = { plans: [item] };
  if (confirmMarginOut) body.confirmMarginOut = true;
  return body;
}

const PRICE_RE = /^\$?\d{1,5}(\.\d{1,2})?$/;

function PlanEditor({
  draft,
  onChange,
}: {
  draft: PlanDraft;
  onChange: (d: PlanDraft) => void;
}) {
  const field = "flex h-11 w-full rounded-2xl border border-sl-line bg-sl-surface px-3 text-sm text-sl-ink placeholder:text-sl-dim";
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-violet-400/40 bg-violet-400/[0.06] p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-bold text-sl-dim">الاسم العربي</span>
          <Input value={draft.nameAr} onChange={(e) => onChange({ ...draft, nameAr: e.target.value })} aria-label="الاسم العربي للباقة" className={field} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-bold text-sl-dim">السعر الشهري (مثال: $4 أو $2.99)</span>
          <Input dir="ltr" value={draft.priceMonthly} onChange={(e) => onChange({ ...draft, priceMonthly: e.target.value })} aria-label="السعر الشهري" placeholder="$4" className={field} />
        </label>
        <label className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="text-[11px] font-bold text-sl-dim">الوصف المختصر (tagline)</span>
          <Input value={draft.tagline} onChange={(e) => onChange({ ...draft, tagline: e.target.value })} aria-label="الوصف المختصر" className={field} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-bold text-sl-dim">حد الرسائل اليومي (1-100000)</span>
          <Input dir="ltr" inputMode="numeric" value={draft.messageQuota} onChange={(e) => onChange({ ...draft, messageQuota: e.target.value })} aria-label="حد الرسائل اليومي" className={field} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-bold text-sl-dim">مهام الوورك الشهرية (0-100000)</span>
          <Input dir="ltr" inputMode="numeric" value={draft.workTasksMonthly} onChange={(e) => onChange({ ...draft, workTasksMonthly: e.target.value })} aria-label="مهام الوورك الشهرية" className={field} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-bold text-sl-dim">طاقم الموديلات</span>
          <select
            value={draft.modelTier}
            onChange={(e) => onChange({ ...draft, modelTier: e.target.value })}
            aria-label="طاقم الموديلات"
            className={field}
          >
            <option value="">— زي ما هو —</option>
            <option value="free">free (المجانيين)</option>
            <option value="paid">paid (المدفوعين)</option>
            <option value="all">all (الكل)</option>
          </select>
        </label>
        <div className="flex items-end gap-4">
          <label className="flex items-center gap-2 text-xs font-bold text-sl-dim">
            <input type="checkbox" checked={draft.active} onChange={(e) => onChange({ ...draft, active: e.target.checked })} aria-label="الباقة مفعّلة" className="h-4 w-4 accent-violet-400" />
            مفعّلة
          </label>
          <label className="flex items-center gap-2 text-xs font-bold text-sl-dim">
            <input type="checkbox" checked={draft.highlight} onChange={(e) => onChange({ ...draft, highlight: e.target.checked })} aria-label="تمييز الباقة" className="h-4 w-4 accent-violet-400" />
            مميّزة
          </label>
        </div>
      </div>
    </div>
  );
}

export default function PlansPage() {
  const { data, loading, error, preview, refresh } = usePlatformData<PlansRaw>(
    "dashboard",
    "/api/admin/plans",
    "GET"
  );

  // الصفوف الخام (للمحرر) + المعروضة
  const rawPlans = useMemo(
    () => asList(data).filter((p) => Boolean(p) && typeof p === "object"),
    [data]
  );
  // تحصين ضد شكل الباك-إند: بنشيل العناصر الفاضية/البدائية قبل التطبيع
  const plans = useMemo(
    () => rawPlans.map(normPlan),
    [rawPlans]
  );
  const totalSubs = plans.reduce((a, p) => a + (p.subscribers || 0), 0);
  const top = plans.reduce<AdminPlan | null>((best, p) => (!best || p.subscribers > best.subscribers ? p : best), null);
  const paidCount = plans.filter((p) => !/مجاني|free/i.test(p.id + p.nameAr)).length;

  // ── FIX-B2 — محرر حقيقي: PUT /api/admin/plans ──
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [marginConfirmNeeded, setMarginConfirmNeeded] = useState(false);

  const editPlan = (p: AdminPlan, idx: number) => {
    const raw = rawPlans[idx] ?? {};
    setEditingId(p.id);
    setSaveError(null);
    setMarginConfirmNeeded(false);
    setDraft(draftFromRaw({ ...raw, id: p.id, nameAr: raw.nameAr ?? p.nameAr }));
  };

  const savePlan = async (confirmMarginOut: boolean) => {
    if (!draft || saving) return;
    setSaveError(null);
    // تحقق محلي بنفس قواعد السيرفر — عشان الرفض يبان قبل النداء
    if (draft.priceMonthly.trim() && !PRICE_RE.test(draft.priceMonthly.trim())) {
      setSaveError("صيغة السعر غير صالحة — اكتبها زي $4 أو $2.99");
      return;
    }
    if (draft.nameAr.trim() && draft.nameAr.trim().length > 200) {
      setSaveError("الاسم طويل — الحد 200 حرف");
      return;
    }
    setSaving(true);
    try {
      const res = (await selenaApi.rpc("platform.call", {
        service: "dashboard",
        path: "/api/admin/plans",
        method: "PUT",
        body: putBodyFromDraft(draft, confirmMarginOut),
      })) as {
        preview?: boolean;
        ok?: boolean;
        status?: number;
        data?: {
          ok?: boolean;
          updated?: string[];
          note?: string;
          error?: string;
          confirmRequired?: boolean;
        };
      };
      if (res?.preview) {
        // معاينة — مفيش حفظ: بصدق بدون ادعاء نجاح
        toast({
          title: "وضع معاينة — الباقة ما اتحفظتش",
          description: "حفظ الباقات بيتم على سيرفر الإنتاج (PUT /api/admin/plans) — جرّبه هناك.",
        });
        return;
      }
      const d = res?.data;
      if (res?.ok && d?.ok) {
        toast({
          title: `اتحفظ فعليًا: ${d.updated?.join("، ") ?? draft.id} ✓`,
          description: d.note ?? "الباك-إند عمل باك أب + إعادة تشغيل الفوترة والتحقق من الكتالوج.",
        });
        setEditingId(null);
        setDraft(null);
        setMarginConfirmNeeded(false);
        refresh();
      } else if (d?.confirmRequired) {
        // (V8-T7) هامش خارج منطقة الهدف 83-100% — لازم اعتراف صريح
        setMarginConfirmNeeded(true);
        setSaveError(String(d.error ?? "هامش الباقة خارج منطقة الهدف — الحفظ ممنوع إلا باعتراف صريح"));
      } else {
        const msg = d?.error ?? `الباك-إند رجّع ${res?.status ?? "خطأ"}`;
        setSaveError(String(msg));
        toast({ title: "السيرفر رفض الحفظ", description: String(msg), variant: "destructive" });
      }
    } catch (err) {
      const msg = (err as Error).message ?? "تعذر الحفظ";
      setSaveError(msg);
      toast({ title: "الحفظ فشل", description: msg, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const submitting = (e: FormEvent) => {
    e.preventDefault();
    void savePlan(marginConfirmNeeded);
  };

  return (
    <PageFrame
      title="الباقات"
      icon="💼"
      subtitle="مدير باقات المنصة — الأسعار، المميزات، والمشتركين لكل باقة"
      actions={<RefreshBtn onClick={refresh} loading={loading} />}
    >
      <PreviewNote show={preview} />
      {error ? (
        <div className="mb-3">
          <ErrorBanner error={`تعذر جلب الباقات من الداشبورد: ${error}`} onRetry={refresh} />
        </div>
      ) : null}

      {/* إحصائيات */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="عدد الباقات" value={plans.length} />
        <StatCard label="إجمالي المشتركين" value={totalSubs.toLocaleString("ar-EG")} hint="على كل الباقات" />
        <StatCard label="الأكتر اشتراكًا" value={top ? top.nameAr : "—"} hint={top ? `${top.subscribers.toLocaleString("ar-EG")} مشترك` : undefined} tone="good" />
        <StatCard label="باقات مدفوعة" value={paidCount} />
      </div>

      {/* الكروت */}
      <SectionCard title="الباقات — عدّل الأسعار والمميزات">
        {loading ? (
          <PageSkeleton rows={4} />
        ) : plans.length === 0 ? (
          <EmptyState text="مفيش باقات راجعة من الداشبورد — جرّب التحديث." icon="💼" />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {plans.map((p, idx) => {
              const isTop = p.id.toLowerCase() === TOP_PLAN || p.nameAr.includes("بوس");
              const editing = editingId === p.id && draft !== null;
              return (
                <div
                  key={p.id || p.nameAr}
                  className={cn(
                    "flex flex-col gap-3 rounded-2xl border p-4",
                    isTop
                      ? "border-violet-400/60 bg-violet-400/10 shadow-[0_0_22px_var(--sl-glow)]"
                      : "border-sl-line bg-sl-surface2"
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-extrabold text-sl-ink">{p.nameAr}</h3>
                      {isTop ? (
                        <span className="sl-grad-bg rounded-full p-1" aria-label="الباقة الأعلى">
                          <Crown className="h-3 w-3 text-white" aria-hidden="true" />
                        </span>
                      ) : null}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => (editing ? (setEditingId(null), setDraft(null), setSaveError(null), setMarginConfirmNeeded(false)) : editPlan(p, idx))}
                      aria-label={editing ? `إغلاق محرر باقة ${p.nameAr}` : `تعديل باقة ${p.nameAr}`}
                      className="h-11 gap-1.5 text-xs"
                    >
                      {editing ? (
                        <>
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                          إغلاق
                        </>
                      ) : (
                        <>
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          تعديل
                        </>
                      )}
                    </Button>
                  </div>

                  {editing && draft ? (
                    <form onSubmit={submitting} className="flex flex-col gap-3">
                      <PlanEditor
                        draft={draft}
                        onChange={(d) => setDraft(d)}
                      />
                      {saveError ? (
                        <p className="rounded-xl border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs font-bold text-red-200" role="alert">
                          {saveError}
                        </p>
                      ) : null}
                      {marginConfirmNeeded ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/30 bg-amber-300/10 px-3 py-2.5">
                          <span className="text-[11px] font-bold leading-5 text-amber-200">
                            الهامش خارج منطقة الهدف (83-100%) — الحفظ ممنوع إلا باعتراف صريح منك.
                          </span>
                          <Button
                            type="button"
                            disabled={saving}
                            onClick={() => void savePlan(true)}
                            className="h-10 gap-1.5 rounded-full border border-amber-300/50 bg-transparent px-4 text-[11px] font-bold text-amber-200 hover:bg-amber-300/10 disabled:opacity-60"
                            aria-label="إعادة الحفظ مع الاعتراف الصريح بالهامش"
                          >
                            حفظ مع الاعتراف الصريح
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="submit"
                          disabled={saving}
                          className="sl-grad-bg h-11 gap-2 rounded-full text-xs text-white hover:opacity-90 disabled:opacity-60"
                          aria-label={`حفظ باقة ${p.nameAr} على السيرفر`}
                        >
                          <Save className={cn("h-4 w-4", saving && "animate-pulse")} aria-hidden="true" />
                          {saving ? "بيحفظ على السيرفر…" : "حفظ على السيرفر (PUT /api/admin/plans)"}
                        </Button>
                      )}
                    </form>
                  ) : (
                    <>
                      <p className="text-lg font-extrabold sl-grad-text">{p.priceAr}</p>

                      {p.featuresAr.length ? (
                        <ul className="flex flex-1 flex-col gap-1.5">
                          {p.featuresAr.map((f, i) => (
                            <li key={i} className="flex items-start gap-1.5 text-[11px] leading-5 text-sl-dim">
                              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
                              {f}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-[11px] text-sl-dim">مفيش مميزات مسجلة للباقة دي.</p>
                      )}

                      <div className="flex items-center justify-between gap-2 border-t border-sl-line/60 pt-2.5">
                        <span className="flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
                          <Users2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {p.subscribers.toLocaleString("ar-EG")} مشترك
                        </span>
                        <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold", isTop ? "bg-rose-400/15 text-rose-300" : "bg-white/10 text-sl-dim")}>
                          {isTop ? "الباقة الأعلى 👑" : "متاحة"}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      <p className="mt-4 rounded-2xl border border-sl-line bg-sl-surface p-4 text-xs leading-6 text-sl-dim">
        <strong className="text-sl-ink">ملاحظة:</strong> زرار «تعديل» بيفتح محرر الباقة الحقيقي — الحفظ
        بيروح لـ <span dir="ltr" className="font-mono">PUT /api/admin/plans</span> (سوبر أدمن): باك أب
        تلقائي، كتابة ذرّية لكتالوج الفوترة، إعادة تشغيل خدمة الفوترة، وتحقق من الكتالوج بعد الإقلاع.
        السعر والمميزات والحدود اليومية بيتحدثوا فورًا للمستخدمين الجداد، والمشتركين الحاليين بيفضلوا
        على شروطهم لحد ما التجديد. الهامش خارج منطقة الهدف (83-100%) بيتعرض بوضوح ومحتاج اعترافك
        الصريح قبل الحفظ.
      </p>
    </PageFrame>
  );
}
