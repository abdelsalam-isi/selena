// ═══════════════════════════════════════════════════════════════════
// إعلان العرض — منطق خالص بلا أي استيراد (يُختبَر بـ node مباشرة).
// CANDIDATE ONLY — 2026-11-15 (impl-card). لم يُنشر، لم يُركَّب حيًا.
// ── القرارات المثبّتة هنا ──
// • معرّف الإعلان الواحد: "unlimited-offer-20261115".
// • نهاية العرض: آخر يوم 18 نوفمبر 2026 بتوقيت القاهرة (EET = UTC+2
//   في نوفمبر) = 2026-11-18T22:00:00Z. السيرفر يقارن بـ Date.now().
// • التأجيل ("فكرني بعدين"): 24 ساعة بالضبط، ثم يعود الإعلان إن كان
//   العرض ما زال حيًا (قرار تصميم مسجَّل — أمر المهمة).
// • القبول/الرفض: نهائي لهذا الإعلان (لا يعود حتى بانتهاء التأجيل).
// • لا رقم هاتف في أي نص — "الرقم التاني" غير محسوم (لا رقم ثانٍ في
//   مصدر الواجهة؛ تأكيد المالك معلَّق)، فالبطاقة لا تدّعي أي رقم.
// ═══════════════════════════════════════════════════════════════════

/** The single announcement this release carries. A new offer = a new id. */
export const ANNOUNCEMENT_ID = "unlimited-offer-20261115";

/** Offer ends at the end of Nov 18, 2026 Cairo time (EET = UTC+2). */
export const ANNOUNCEMENT_EXPIRES_AT_MS = Date.parse("2026-11-18T22:00:00.000Z");

/** "فكرني بعدين" hides the card for exactly 24 hours. */
export const ANNOUNCEMENT_SNOOZE_MS = 24 * 3600 * 1000;

/** First-20 cap (owner order). Slots are counted by the offer track. */
export const ANNOUNCEMENT_SLOTS_TOTAL = 20;

/** Discounted prices, EGP/month (50% off 250 / 450 / 900). */
export const ANNOUNCEMENT_PRICES = [
  { planId: "pro", nameAr: "برو", was: 250, now: 125 },
  { planId: "max", nameAr: "ماكس", was: 450, now: 225 },
  { planId: "ultra", nameAr: "ألترا", was: 900, now: 450 },
] as const;

export type AnnouncementHideReason =
  | "live"
  | "paid-plan"
  | "accepted"
  | "dismissed"
  | "snoozed"
  | "expired"
  | "slots-exhausted";

/** Copy variant the client renders. null = card hidden. */
export type AnnouncementCopyVariant = "full" | "last-slots" | "no-slots-claim";

/**
 * Client-side announcement state (what the gate stores in zustand and
 * the card renders). Server-owned fields arrive from status; the client
 * never invents them.
 */
export interface AnnouncementState {
  announcementId: string;
  /** True only when every hide rule passed server-side. */
  show: boolean;
  reason: AnnouncementHideReason;
  expiresAt: string;
  /** Remaining first-20 slots; null = counter not wired yet (offer track). */
  slotsRemaining: number | null;
  slotsTotal: number;
  slotsKnown: boolean;
  copyVariant: AnnouncementCopyVariant | null;
  snoozedUntil: string | null;
  isPaidPlan: boolean;
}

export interface AnnouncementGateInput {
  nowMs: number;
  /** Stored plan id; anything other than "free" hides the card. */
  planId: string | null;
  /** "accepted" | "dismissed" | null — a decision hides forever. */
  decision: "accepted" | "dismissed" | null;
  /** Active snooze end (epoch ms) or null. */
  snoozedUntilMs: number | null;
  /** Remaining first-20 slots; null = counter not wired yet. */
  slotsRemaining: number | null;
}

/**
 * The single hide/show decision. Order matters (cheapest, most stable
 * reasons first so `reason` is deterministic for logs/tests):
 * expired → decision → snooze → paid plan → slots.
 */
export function evaluateAnnouncementGate(input: AnnouncementGateInput): {
  show: boolean;
  reason: AnnouncementHideReason;
  copyVariant: AnnouncementCopyVariant | null;
} {
  if (input.nowMs >= ANNOUNCEMENT_EXPIRES_AT_MS) {
    return { show: false, reason: "expired", copyVariant: null };
  }
  if (input.decision === "accepted") {
    return { show: false, reason: "accepted", copyVariant: null };
  }
  if (input.decision === "dismissed") {
    return { show: false, reason: "dismissed", copyVariant: null };
  }
  if (input.snoozedUntilMs !== null && input.nowMs < input.snoozedUntilMs) {
    return { show: false, reason: "snoozed", copyVariant: null };
  }
  if (input.planId !== null && input.planId !== "free") {
    return { show: false, reason: "paid-plan", copyVariant: null };
  }
  if (input.slotsRemaining !== null && input.slotsRemaining <= 0) {
    return { show: false, reason: "slots-exhausted", copyVariant: null };
  }
  if (input.slotsRemaining === null) {
    // Counter unwired: show the offer, but the copy must NOT claim
    // "first 20" — an unwired counter cannot back the claim.
    return { show: true, reason: "live", copyVariant: "no-slots-claim" };
  }
  if (input.slotsRemaining <= 5) {
    return { show: true, reason: "live", copyVariant: "last-slots" };
  }
  return { show: true, reason: "live", copyVariant: "full" };
}

/** Arabic copy lines, keyed by variant. Prices come from ANNOUNCEMENT_PRICES. */
export const ANNOUNCEMENT_COPY: Record<
  AnnouncementCopyVariant,
  { headline: string; body: string; slotsLine: string | null }
> = {
  full: {
    headline: "كل حاجة بلا حدود لحد آخر يوم ١٨ نوفمبر",
    body: "اشترك دلوقتي بخصم ٥٠٪ — برو ١٢٥ بدل ٢٥٠، ماكس ٢٢٥ بدل ٤٥٠، ألترا ٤٥٠ بدل ٩٠٠. وبعد ١٨ نوفمبر مفيش تجربة مجانية.",
    slotsLine: "أول ٢٠ مشترك بس — الحق مكانك",
  },
  "last-slots": {
    headline: "كل حاجة بلا حدود لحد آخر يوم ١٨ نوفمبر",
    body: "اشترك دلوقتي بخصم ٥٠٪ — برو ١٢٥ بدل ٢٥٠، ماكس ٢٢٥ بدل ٤٥٠، ألترا ٤٥٠ بدل ٩٠٠. وبعد ١٨ نوفمبر مفيش تجربة مجانية.",
    // "{n}" is replaced client-side with slotsRemaining.
    slotsLine: "باقي {n} من ٢٠ بس — الحق مكانك",
  },
  "no-slots-claim": {
    headline: "كل حاجة بلا حدود لحد آخر يوم ١٨ نوفمبر",
    body: "اشترك دلوقتي بخصم ٥٠٪ — برو ١٢٥ بدل ٢٥٠، ماكس ٢٢٥ بدل ٤٥٠، ألترا ٤٥٠ بدل ٩٠٠. وبعد ١٨ نوفمبر مفيش تجربة مجانية.",
    slotsLine: null,
  },
};
