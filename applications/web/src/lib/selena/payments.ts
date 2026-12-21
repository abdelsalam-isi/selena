// ═══════════════════════════════════════════════════════════════════
// BILLMAN-1 (أمر المالك ٢٥ سبتمبر #٥) — الاشتراك بالتحويل اليدوي:
// المستخدم يختار باقة → صفحة الاشتراك: رقم الفون + اسم المحوّل +
// المبلغ + وصل الدفع → الإدارة تشوف الطلب في صفحة الإدارة وتقبله أو
// ترفضه مع ملاحظة توصل المستخدم على حسابه.
// الحقيقة على الإنتاج في selena-billing (direct orders)؛ في المعاينة
// نفس التدفق بالكامل على جدول PaymentOrder — قابل للاختبار زي الإنتاج.
// ═══════════════════════════════════════════════════════════════════

export const VODAFONE_CASH_NUMBER = "01000000000";

export const PLAN_LABELS: Record<string, string> = {
  free: "المجانية",
  plus: "بلس",
  pro: "برو",
  max: "ماكس", // AUDIT-C: كانت غائبة — الطلبات كانت تعرض "max" خامًا
  trial: "تجربة مجانية",
  ultra: "ألترا",
  boss: "بوس",
  team: "فريق",
};

export const PLAN_PRICE_HINTS: Record<string, number> = {
  plus: 100,
  pro: 200,
  ultra: 399,
  boss: 450,
  team: 600,
};

/** IMPL-A1 (2026-10-18) — استخراج المبلغ الشهري (ج.م) من نص السعر الجاي
 *  من plans API (مثال: «250 ج.م / سنويًا 2500 ج.م» → 250): أول رقم في
 *  النص، بيتعامل مع الأرقام العربية-الشرقية (باقات الديمو) والغربية
 *  (كتالوج الفوترة). مفيش رقم → null (المستخدم بيكتب المبلغ بنفسه). */
export function priceEgpFromAr(priceAr: unknown): number | null {
  const s = String(priceAr ?? "").replace(
    /[٠-٩]/g,
    (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))
  );
  const m = /(\d+(?:\.\d+)?)/.exec(s);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** عرض الطلب الموحّد — نفس الشكل من الإنتاج (orderPublic) والمعاينة */
export interface ManualOrder {
  id: string;
  userId: string;
  userName: string;
  planId: string;
  planNameAr: string;
  cycle: string;
  phone: string | null;
  senderName: string | null;
  amountEgp: number | null;
  status: "pending" | "approved" | "rejected";
  adminNote: string | null;
  createdAt: string;
  submittedAt: string;
  reviewedAt: string | null;
  transferRef: string | null;
  hasProof: boolean;
  state?: string | null; // الحالة الخام من الإنتاج (checkout_open/paid/…)
  /** OFFER-50 — من orderPublic في selena-billing (null/undefined = بلا عرض). */
  offerClaimed?: boolean;
  offerPriceEgp?: number | null;
  /** المبلغ المطلوب من المستخدم = سعر العرض المختوم على الطلب. */
  expectedAmountEgp?: number | null;
  /** المستخدم دفع مبلغًا غير سعر العرض (DELTA 2026-11-15: حظر صلب عند
   *  القبول — 409 amount_mismatch — لا مجرد علامة؛ الوصل هو الدليل). */
  amountMismatch?: boolean;
  /** نص عربي يظهر في «طلباتي» عند عدم تطابق المبلغ: الطلب لم يُؤكَّد
   *  وسيتم إرجاع المبلغ (استرداد يدوي من المالك عبر فودافون كاش). */
  amountMismatchMessage?: string | null;
  /** القبول محظور من السيرفر: طلب عرض غير محسوب والسقف مكتمل. */
  approveBlocked?: boolean;
}

/** حالات الإنتاج → الحالات الموحّدة */
export function mapState(state: unknown): ManualOrder["status"] {
  const s = String(state ?? "");
  if (s === "paid" || s === "active") return "approved";
  if (s === "rejected") return "rejected";
  return "pending"; // pending | checkout_open | غير معروف
}

/** تطبيع صف من الإنتاج (orderPublic من selena-billing) */
export function normalizeProdOrder(o: Record<string, unknown>): ManualOrder {
  const planId = String(o.planId ?? "");
  return {
    id: String(o.id ?? ""),
    userId: String(o.userId ?? ""),
    userName: String(o.senderName ?? o.userId ?? "مستخدم"),
    planId,
    planNameAr: String(o.planName ?? PLAN_LABELS[planId] ?? planId),
    cycle: String(o.cycle ?? "monthly"),
    phone: o.senderPhone != null ? String(o.senderPhone) : null,
    senderName: o.senderName != null ? String(o.senderName) : null,
    amountEgp: o.amountPaid != null && Number.isFinite(Number(o.amountPaid)) ? Number(o.amountPaid) : null,
    status: mapState(o.state),
    adminNote: o.adminNote != null && String(o.adminNote).trim() ? String(o.adminNote) : null,
    createdAt: String(o.createdAt ?? new Date().toISOString()),
    submittedAt: String(o.submittedAt ?? o.createdAt ?? new Date().toISOString()),
    reviewedAt: o.updatedAt != null ? String(o.updatedAt) : null,
    transferRef: o.transferRef != null ? String(o.transferRef) : null,
    hasProof: Boolean(o.hasProof),
    state: o.state != null ? String(o.state) : null,
    /* OFFER-50 — من orderPublic (selena-billing يملك العدّاد). */
    offerClaimed: o.offerClaimed === true,
    offerPriceEgp: o.offerPriceEgp != null && Number.isFinite(Number(o.offerPriceEgp)) ? Number(o.offerPriceEgp) : null,
    expectedAmountEgp: o.expectedAmountEgp != null && Number.isFinite(Number(o.expectedAmountEgp)) ? Number(o.expectedAmountEgp) : null,
    amountMismatch: o.amountMismatch === true,
    amountMismatchMessage: o.amountMismatchMessage != null && String(o.amountMismatchMessage).trim()
      ? String(o.amountMismatchMessage)
      : null,
    approveBlocked: o.approveBlocked === true,
  };
}

/** رسايل أخطاء selena-billing بالعربي */
export function billingErrorAr(code: unknown, fallback: string): string {
  switch (String(code ?? "")) {
    case "too_many_pending": return "عندك طلبات اشتراك معلقة كتير — استنى الإدارة تحسمها الأول";
    case "rate_limited": return "محاولات كتير على بعضها — استنى شوية وجرّب تاني";
    case "offer_cap_reached": return "عرض الـ50% خلص — أول 20 مشترك بس، اكتمل العدد";
    case "amount_mismatch": return "المبلغ المحوّل غير مطابق لسعر الباقة، فالطلب لم يُؤكَّد وسيتم إرجاع المبلغ إليك";
    case "order_not_pending": return "الطلب ده اتحسم خلاص";
    case "plan_not_found": return "الباقة دي مش متاحة للاشتراك";
    case "order_not_found": return "الطلب مش موجود";
    case "invalid_phone": return "رقم التليفون غير صالح";
    case "invalid_name": return "اسم المحوِّل مطلوب (2-80 حرف)";
    case "invalid_amount": return "المبلغ المحوَّل لازم رقم موجب";
    case "invalid_image": return "ارفع صورة إثبات الدفع (PNG/JPG/WebP)";
    case "image_too_large": return "الصورة كبيرة — الحد 2.5 ميجا";
    case "auth_required": return "سجّل الدخول الأول";
    case "admin_only": return "الأدمن بس اللي يقدر يحسم الطلبات";
    case "not_your_order": return "ده مش طلبك";
    default: return fallback;
  }
}

/** تحقق موحّد من بيانات نموذج الدفع (نفس قواعد selena-billing) */
export interface PaymentDraft {
  planId: string;
  cycle: "monthly" | "yearly";
  phone: string;
  senderName: string;
  amount: number;
  proofImage: string; // data URL
  /** SUBFIX-20261117 — رقم عملية فودافون كاش (اختياري، من رسالة التأكيد). */
  transferRef: string | null;
}

export function validateDraft(
  planId: unknown,
  cycle: unknown,
  phone: unknown,
  senderName: unknown,
  amount: unknown,
  proofImage: unknown,
  transferRef?: unknown
): { ok: true; draft: PaymentDraft } | { ok: false; message: string } {
  const p = String(planId ?? "").trim();
  if (!/^[a-z0-9_]{1,32}$/.test(p) || p === "free") {
    return { ok: false, message: "اختر باقة مدفوعة صحيحة" };
  }
  const c = String(cycle ?? "monthly") === "yearly" ? "yearly" : "monthly";
  const ph = String(phone ?? "").trim();
  if (!/^[0-9+\s-]{8,20}$/.test(ph)) {
    return { ok: false, message: "رقم التليفون غير صالح — اكتب رقم المحفظة اللي حوّلت منها" };
  }
  const nm = String(senderName ?? "").trim();
  if (nm.length < 2 || nm.length > 80) {
    return { ok: false, message: "اسم المحوِّل مطلوب (2-80 حرف)" };
  }
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0 || amt > 100000) {
    return { ok: false, message: "المبلغ المحوَّل لازم رقم موجب" };
  }
  const img = String(proofImage ?? "");
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/.exec(img);
  if (!m) {
    return { ok: false, message: "ارفع صورة إثبات الدفع (PNG/JPG/WebP)" };
  }
  const bytes = Math.floor((m[2].length * 3) / 4);
  if (bytes > 2.5 * 1024 * 1024) {
    return { ok: false, message: "الصورة كبيرة — الحد 2.5 ميجا" };
  }
  // SUBFIX-20261117 — رقم العملية اختياري؛ لو اتكتب لازم يكون 4-40 حرف/رقم
  // (نفس قواعد نقطة /direct/order/:id/transfer-ref في selena-billing).
  const refRaw = String(transferRef ?? "").trim();
  const ref = refRaw.replace(/[^A-Za-z0-9 _-]/g, "").slice(0, 40);
  if (refRaw && ref.length < 4) {
    return { ok: false, message: "رقم العملية لازم 4 حروف/أرقام على الأقل" };
  }
  return { ok: true, draft: { planId: p, cycle: c, phone: ph, senderName: nm, amount: amt, proofImage: img, transferRef: ref || null } };
}
