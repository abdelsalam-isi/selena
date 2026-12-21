// ═══════════════════════════════════════════════════════════════════
// صفحة تأكيد الدفع (الإدارة 💳) — أمر المالك ٢٥ سبتمبر #٥: «نا ف صفحه
// الاداره اشوفه ولما اتاكد منه اقبله او ارفض مع ترك ملاحظه توصله علي
// حسابه». طلبات الاشتراك بالتحويل اليدوي: المستخدم + الباقة + المبلغ +
// رقم الفون + اسم المحوّل + وصل الدفع (صورة) + ملاحظة قبول/رفض بتتخزن
// وتوصل المستخدم على حسابه. الإنتاج: selena-billing؛ المعاينة: نفس
// التدفق بالكامل محليًا.
// ═══════════════════════════════════════════════════════════════════
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check, X, Phone, User, ReceiptText, Hourglass, MessageSquareText, Loader2,
  CircleCheck, CircleX, Eye, Clock,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { PageFrame, RefreshBtn, SectionCard, StatCard, PageSkeleton, EmptyState, ErrorBanner, StatusBadge } from "./page-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { ManualOrder } from "@/lib/selena/payments";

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

type Tab = "pending" | "decided";

export default function PaymentsPage() {
  const [orders, setOrders] = useState<ManualOrder[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [tab, setTab] = useState<Tab>("pending");
  // OFFER-50 — ملخص العرض من الفوترة (مالكة العدّاد).
  const [offer, setOffer] = useState<{
    active?: boolean;
    claimed?: number;
    remaining?: number;
    cap?: number;
    endsAtAr?: string;
    reason?: string | null;
  } | null>(null);

  // حالة الحسم لكل طلب
  const [noteFor, setNoteFor] = useState<Record<string, string>>({});
  const [busyFor, setBusyFor] = useState<Record<string, "approve" | "reject" | undefined>>({});
  const [zoomed, setZoomed] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await fetch("/selena/api/admin/payments", { cache: "no-store" });
      if (res.status === 403) {
        setForbidden(true);
        setOrders([]);
        return;
      }
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        setError(d.error?.message ?? "تعذر جلب طلبات الدفع");
        setOrders([]);
        return;
      }
      const d = (await res.json()) as { orders?: ManualOrder[]; offer?: {
        active?: boolean; claimed?: number; remaining?: number; cap?: number;
        endsAtAr?: string; reason?: string | null;
      } | null };
      setOrders(Array.isArray(d.orders) ? d.orders : []);
      setOffer(d.offer ?? null);
    } catch {
      setError("مفيش اتصال — جرّب تاني");
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const pending = useMemo(() => (orders ?? []).filter((o) => o.status === "pending"), [orders]);
  const decided = useMemo(() => (orders ?? []).filter((o) => o.status !== "pending"), [orders]);
  const visible = tab === "pending" ? pending : decided;
  const pendingTotal = pending.reduce((acc, o) => acc + (o.amountEgp ?? 0), 0);

  // ── حسم الطلب: قبول أو رفض + ملاحظة توصل المستخدم ────────────────
  const review = async (order: ManualOrder, action: "approve" | "reject") => {
    if (busyFor[order.id]) return;
    setBusyFor((b) => ({ ...b, [order.id]: action }));
    try {
      const res = await fetch("/selena/api/admin/payments/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
          action,
          note: (noteFor[order.id] ?? "").trim(),
        }),
      });
      const d = (await res.json()) as { ok?: boolean; error?: { message?: string } };
      if (!res.ok || !d.ok) {
        toast({
          title: action === "approve" ? "تعذر قبول الطلب" : "تعذر رفض الطلب",
          description: d.error?.message ?? "جرّب تاني",
          variant: "destructive",
        });
        return;
      }
      toast({
        title: action === "approve" ? "الطلب اتقبل ✓" : "الطلب اترفض",
        description: (noteFor[order.id] ?? "").trim()
          ? "الملاحظة اتبعت لحساب المستخدم"
          : "الحسم وصل لحساب المستخدم",
      });
      await load();
    } catch {
      toast({ title: "مفيش اتصال — جرّب تاني", variant: "destructive" });
    } finally {
      setBusyFor((b) => ({ ...b, [order.id]: undefined }));
    }
  };

  return (
    <PageFrame
      title="تأكيد الدفع"
      icon="💳"
      subtitle="طلبات الاشتراك بالتحويل اليدوي — راجع الوصل واقبل أو ارفض بملاحظة"
      actions={<RefreshBtn onClick={() => void load()} loading={loading} />}
    >
      {forbidden ? (
        <ErrorBanner error="الصفحة دي للإدارة فقط — سجّل دخولك كأدمن" onRetry={() => void load()} />
      ) : error ? (
        <ErrorBanner error={error} onRetry={() => void load()} />
      ) : null}

      {/* OFFER-50 — عدّاد العرض من الفوترة (السيرفر هو مالك العدّاد). */}
      {offer ? (
        <div
          role="status"
          className={cn(
            "rounded-2xl border p-4 text-center",
            offer.active
              ? "border-amber-400/50 bg-amber-400/10"
              : "border-red-400/40 bg-red-400/10"
          )}
        >
          {offer.active ? (
            <>
              <p className="text-sm font-extrabold text-amber-200">
                🔥 عرض 50% — {offer.claimed ?? 0}/{offer.cap ?? 20} محجوز — باقي {offer.remaining ?? 0} مكان
              </p>
              <p className="mt-1 text-[11px] text-amber-200/80">لحد {offer.endsAtAr ?? "نهاية 18 نوفمبر 2026"} — طلبات العرض بتتحسب من المعلقة + المقبولة؛ المرفوض بيفرّغ مكانه.</p>
            </>
          ) : (
            <>
              <p className="text-sm font-extrabold text-red-200">
                {offer.reason === "cap_reached"
                  ? `اكتمل عدد العرض (${offer.claimed ?? 0}/${offer.cap ?? 20}) — القبول الجديد لطلبات العرض محظور`
                  : "عرض الـ50% مش شغال دلوقتي"}
              </p>
              <p className="mt-1 text-[11px] text-red-200/80">طلبات العرض المعلقة الحالية (واحدة من الـ20) تتقبل عادي — المحظور بس طلب عرض زيادة عن السقف.</p>
            </>
          )}
        </div>
      ) : null}

      {/* الإحصائيات */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="معلقة" value={pending.length} tone={pending.length > 0 ? "warn" : "default"} />
        <StatCard
          label="إجمالي المعلق"
          value={pendingTotal > 0 ? pendingTotal.toLocaleString("ar-EG") : "—"}
          hint="ج.م في انتظار المراجعة"
        />
        <StatCard
          label="مقبولة"
          value={decided.filter((o) => o.status === "approved").length}
          tone="good"
        />
        <StatCard
          label="مرفوضة"
          value={decided.filter((o) => o.status === "rejected").length}
          tone="bad"
        />
      </div>

      {/* التبويبات */}
      <div className="mt-4 flex overflow-hidden rounded-xl border border-sl-line" role="group" aria-label="تبويبات الطلبات">
        {([
          ["pending", `المعلقة (${pending.length})`],
          ["decided", `المحسومة (${decided.length})`],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={tab === key}
            onClick={() => setTab(key as Tab)}
            className={cn(
              "min-h-11 flex-1 px-4 text-xs font-bold transition-colors",
              tab === key ? "sl-grad-bg text-white" : "bg-sl-surface2 text-sl-dim hover:text-sl-ink"
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <SectionCard
        title={tab === "pending" ? "في انتظار قرارك — راجع الوصل واقبله أو ارفضه" : "آخر الطلبات المحسومة"}
      >
        {loading ? (
          <PageSkeleton rows={3} />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={tab === "pending" ? "⏳" : "🗂"}
            text={
              tab === "pending"
                ? "مفيش طلبات معلقة — كل حاجة متراجعة ✓"
                : "مفيش طلبات محسومة لسه."
            }
          />
        ) : (
          <ul className="flex flex-col gap-4">
            {visible.map((o) => {
              const busy = busyFor[o.id];
              return (
                <li
                  key={o.id}
                  className={cn(
                    "rounded-2xl border p-4",
                    o.status === "pending"
                      ? "border-sl-line bg-sl-surface2"
                      : o.status === "approved"
                        ? "border-emerald-400/30 bg-emerald-400/[0.06]"
                        : "border-red-400/30 bg-red-400/[0.06]"
                  )}
                  aria-label={`طلب ${o.planNameAr} من ${o.senderName ?? o.userId}`}
                >
                  {/* رأس الطلب */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full sl-grad-bg text-sm font-extrabold text-white" aria-hidden="true">
                        {(o.senderName ?? o.userName ?? "؟").trim().charAt(0) || "؟"}
                      </span>
                      <div>
                        <p className="text-sm font-extrabold text-sl-ink">{o.senderName ?? o.userName}</p>
                        <p className="text-[11px] text-sl-dim" dir="ltr">{o.userId}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-extrabold text-sl-ink">{o.planNameAr}</span>
                      <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-sl-dim">
                        {o.cycle === "yearly" ? "سنوي" : "شهري"}
                      </span>
                      {/* OFFER-50 — شارة طلب العرض + سعره المختوم. */}
                      {o.offerClaimed ? (
                        <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-extrabold text-amber-200">
                          عرض 50% 🎫
                        </span>
                      ) : null}
                      <StatusBadge status={o.status === "approved" ? "approved" : o.status === "rejected" ? "rejected" : "pending"} />
                    </div>
                  </div>

                  {/* تفاصيل التحويل */}
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div className="rounded-xl border border-sl-line/60 bg-sl-surface p-2.5">
                      <p className="text-[10px] font-semibold text-sl-dim">المبلغ</p>
                      <p dir="ltr" className="text-sm font-extrabold tabular-nums sl-grad-text">
                        {o.amountEgp != null ? `${o.amountEgp.toLocaleString("ar-EG")} ج.م` : "—"}
                      </p>
                      {/* OFFER-50 — المطلوب (سعر العرض) مقابل المدفوع فعلًا. */}
                      {o.offerClaimed && o.expectedAmountEgp != null ? (
                        <p className={cn("mt-1 text-[10px] font-bold", o.amountMismatch ? "text-red-300" : "text-sl-dim")}>
                          المطلوب (سعر العرض): {o.expectedAmountEgp.toLocaleString("ar-EG")} ج.م
                          {o.amountMismatch ? " — ⚠ المبلغ مختلف عن سعر العرض" : ""}
                        </p>
                      ) : null}
                    </div>
                    <div className="rounded-xl border border-sl-line/60 bg-sl-surface p-2.5">
                      <p className="text-[10px] font-semibold text-sl-dim">رقم الفون</p>
                      <p dir="ltr" className="text-sm font-bold text-sl-ink">{o.phone ?? "—"}</p>
                    </div>
                    <div className="rounded-xl border border-sl-line/60 bg-sl-surface p-2.5">
                      <p className="text-[10px] font-semibold text-sl-dim">اسم المحوِّل</p>
                      <p className="truncate text-sm font-bold text-sl-ink">{o.senderName ?? "—"}</p>
                    </div>
                    <div className="rounded-xl border border-sl-line/60 bg-sl-surface p-2.5">
                      <p className="text-[10px] font-semibold text-sl-dim">وقت الإرسال</p>
                      <p className="text-sm font-bold text-sl-ink">{timeAgoAr(o.submittedAt)}</p>
                    </div>
                  </div>

                  {/* الوصل + رقم عملية إن وجد */}
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {o.hasProof ? (
                      <button
                        type="button"
                        onClick={() => setZoomed(o.id)}
                        className="group relative h-24 w-24 overflow-hidden rounded-xl border border-sl-line focus-visible:outline-2 focus-visible:outline-violet-400"
                        aria-label={`عرض وصل الدفع للطلب ${o.planNameAr}`}
                      >
                        { }
                        <img
                          src={`/selena/api/admin/payments/proof?id=${encodeURIComponent(o.id)}`}
                          alt={`وصل دفع ${o.senderName ?? ""} — باقة ${o.planNameAr}`}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                        <span className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
                          <Eye className="h-6 w-6 text-white" aria-hidden="true" />
                        </span>
                      </button>
                    ) : (
                      <div className="flex h-24 w-24 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-sl-line text-[10px] text-sl-dim">
                        <ReceiptText className="h-5 w-5" aria-hidden="true" />
                        مفيش وصل
                      </div>
                    )}
                    <div className="min-w-0 flex-1 text-[11px] leading-6 text-sl-dim">
                      {o.transferRef ? (
                        <p>رقم العملية: <span dir="ltr" className="font-bold text-sl-ink">{o.transferRef}</span></p>
                      ) : null}
                      <p>رقم الطلب: <span dir="ltr" className="font-mono text-sl-ink">{o.id}</span></p>
                      {o.status === "pending" ? (
                        <p className="mt-1 flex items-center gap-1 text-amber-300">
                          <Hourglass className="h-3.5 w-3.5" aria-hidden="true" />
                          المستخدم في انتظار ردك
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {/* الملاحظة + أزرار الحسم (للمعلقة) */}
                  {o.status === "pending" ? (
                    <div className="mt-3 border-t border-sl-line/60 pt-3">
                      <label htmlFor={`note-${o.id}`} className="text-[11px] font-bold text-sl-dim">
                        ملاحظة توصل المستخدم (اختيارية — سبب الرفض أو تأكيد القبول)
                      </label>
                      <Input
                        id={`note-${o.id}`}
                        value={noteFor[o.id] ?? ""}
                        onChange={(e) => setNoteFor((n) => ({ ...n, [o.id]: e.target.value }))}
                        placeholder="مثال: المبلغ ناقص ٥٠ جنيه — كمّل التحويل وابعتي الوصل الجديد"
                        className="mt-1.5 h-11 bg-sl-surface"
                        aria-label="ملاحظة الإدارة على الطلب"
                      />
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <Button
                          disabled={busy !== undefined || o.approveBlocked}
                          title={o.approveBlocked ? "APPROVE BLOCKED — اكتمل عدد العرض (20/20)" : undefined}
                          onClick={() => void review(o, "approve")}
                          className="h-12 bg-emerald-500/90 text-sm font-extrabold text-white hover:bg-emerald-500 disabled:opacity-50"
                          aria-label={`قبول طلب ${o.planNameAr}`}
                        >
                          {busy === "approve" ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <CircleCheck className="h-5 w-5" aria-hidden="true" />
                          )}
                          {o.approveBlocked ? "القبول محظور — اكتمل العدد" : "قبول وتفعيل الباقة"}
                        </Button>
                        <Button
                          disabled={busy !== undefined}
                          onClick={() => void review(o, "reject")}
                          variant="outline"
                          className="h-12 border-red-400/50 text-sm font-extrabold text-red-200 hover:bg-red-400/10"
                          aria-label={`رفض طلب ${o.planNameAr}`}
                        >
                          {busy === "reject" ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <CircleX className="h-5 w-5" aria-hidden="true" />
                          )}
                          رفض
                        </Button>
                      </div>
                    </div>
                  ) : (
                    /* المحسومة — الملاحظة اللي وصلت المستخدم */
                    <div className="mt-3 border-t border-sl-line/60 pt-3">
                      {o.adminNote ? (
                        <div className="rounded-xl border border-sl-line bg-sl-surface p-3">
                          <p className="flex items-center gap-1.5 text-[11px] font-bold text-sl-dim">
                            <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                            الملاحظة اللي وصلت المستخدم:
                          </p>
                          <p className="mt-1 text-sm font-semibold leading-6 text-sl-ink">{o.adminNote}</p>
                        </div>
                      ) : (
                        <p className="text-[11px] text-sl-dim">
                          {o.status === "approved" ? "اتقبل من غير ملاحظة" : "اترفض من غير ملاحظة"}
                          {o.reviewedAt ? ` — ${timeAgoAr(o.reviewedAt)}` : ""}
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      {/* تكبير الوصل */}
      {zoomed ? (
        <div
          role="dialog"
          aria-label="عرض وصل الدفع"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setZoomed(null)}
        >
          <div className="relative max-h-full max-w-full" onClick={(e) => e.stopPropagation()}>
            { }
            <img
              src={`/selena/api/admin/payments/proof?id=${encodeURIComponent(zoomed)}`}
              alt="وصل الدفع بحجم كامل"
              className="max-h-[85vh] max-w-full rounded-2xl border border-sl-line object-contain"
            />
            <button
              type="button"
              onClick={() => setZoomed(null)}
              className="absolute -top-3 -end-3 flex h-11 w-11 items-center justify-center rounded-full bg-sl-surface border border-sl-line text-sl-ink shadow-lg"
              aria-label="إغلاق عرض الوصل"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </PageFrame>
  );
}
