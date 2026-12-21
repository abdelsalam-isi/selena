// ═══════════════════════════════════════════════════════════════════
// plan-limits.ts — نظام حدود الباقات المركزي (أمر المالك 2026-10-07:
// «بالنسبة للباقات طبق بقا النظام اللي احنا قولنا برمجيا»).
//
// المصدر الحقيقي للأسعار/الميزات = /opt/data/selena-billing/canonical-plans.json
// والخريطة هنا مرآة ليه (بلا اختراع: كل رقم من لسان المالك).
// free مش عنده حدود معلنة → intervalSec=0 يعني «الحد العام بس»،
// عشان ممنوع نخترع أرقام للمجاني.
// ═══════════════════════════════════════════════════════════════════

export interface PlanLimits {
  /** 0 = مفيش انتظار */
  intervalSec: number;
  /** 0 = بلا حد يومي */
  messagesPerDay: number;
  refreshHours: number;
  liveChatMinutesPerDay: number;
  maxFileMb: number;
  videoPerDay: number;
  maxVideoMb: number;
  imageGenPerDay: number;
  videoGenPerDay: number;
  /** سقف الرفع اليومي (0 = بلا حدود) */
  docsPerDay: number;
  photosPerDay: number;
  attachmentsAtOnce: number;
  /** 0 = مش محدد */
  attachmentIntervalMinutes: number;
  attachmentsPerHour: number;
  /** نافذة المرفقات: عرض النافذة بالدقايق + عدد المرفقات المسموح جواها */
  attachmentWindowMinutes: number;
  attachmentsPerWindow: number;
  channels: readonly string[];
}

const GENERAL: PlanLimits = {
  intervalSec: 0, messagesPerDay: 0, refreshHours: 12, liveChatMinutesPerDay: 0,
  maxFileMb: 1, videoPerDay: 0, maxVideoMb: 0, imageGenPerDay: 0, videoGenPerDay: 0,
  docsPerDay: 0, photosPerDay: 0,
  attachmentsAtOnce: 3, attachmentIntervalMinutes: 0, attachmentsPerHour: 0,
  attachmentWindowMinutes: 0, attachmentsPerWindow: 0,
  channels: ["telegram"],
};

export const PLAN_LIMITS: Record<string, PlanLimits> = {
  free: {
    intervalSec: 600, messagesPerDay: 0, refreshHours: 6, liveChatMinutesPerDay: 0,
    maxFileMb: 200, videoPerDay: 0, maxVideoMb: 0, imageGenPerDay: 0, videoGenPerDay: 0,
    docsPerDay: 3, photosPerDay: 2,
    attachmentsAtOnce: 3, attachmentIntervalMinutes: 0, attachmentsPerHour: 0,
    attachmentWindowMinutes: 1440, attachmentsPerWindow: 3,
    channels: ["telegram"],
  },
  pro: {
    intervalSec: 45, messagesPerDay: 350, refreshHours: 12, liveChatMinutesPerDay: 0,
    maxFileMb: 1.5, videoPerDay: 0, maxVideoMb: 0, imageGenPerDay: 0, videoGenPerDay: 0,
    docsPerDay: 10, photosPerDay: 10,
    attachmentsAtOnce: 10, attachmentIntervalMinutes: 90, attachmentsPerHour: 0,
    attachmentWindowMinutes: 90, attachmentsPerWindow: 3,
    channels: ["telegram"],
  },
  max: {
    intervalSec: 10, messagesPerDay: 1000, refreshHours: 12, liveChatMinutesPerDay: 10,
    maxFileMb: 3, videoPerDay: 1, maxVideoMb: 12, imageGenPerDay: 1, videoGenPerDay: 1,
    docsPerDay: 20, photosPerDay: 20,
    attachmentsAtOnce: 10, attachmentIntervalMinutes: 45, attachmentsPerHour: 0,
    attachmentWindowMinutes: 45, attachmentsPerWindow: 4,
    channels: ["telegram", "whatsapp"],
  },
  ultra: {
    intervalSec: 0, messagesPerDay: 0, refreshHours: 0, liveChatMinutesPerDay: 30,
    maxFileMb: 5, videoPerDay: 2, maxVideoMb: 25, imageGenPerDay: 4, videoGenPerDay: 2,
    docsPerDay: 0, photosPerDay: 0,
    attachmentsAtOnce: 10, attachmentIntervalMinutes: 0, attachmentsPerHour: 10,
    attachmentWindowMinutes: 60, attachmentsPerWindow: 10,
    channels: ["telegram", "whatsapp"],
  },
};

export function limitsFor(plan?: string | null): PlanLimits {
  return PLAN_LIMITS[(plan ?? "").toLowerCase()] ?? GENERAL;
}

/** قناة مسموحة للباقة؟ (برو تلجرام بس · ماكس/ألترا تلجرام + واتساب) */
export function channelAllowed(plan: string | null | undefined, channel: string): boolean {
  const l = limitsFor(plan);
  return l.channels.includes(channel.toLowerCase());
}

// آخر وقت إرسال لكل مستخدم (ذاكرة العملية)
const lastSend = new Map<string, number>();

export interface IntervalVerdict {
  ok: boolean;
  waitSec: number;
  intervalSec: number;
}

/**
 * فرض فاصل الرسايل: برو كل ٩٠ ثانية · ماكس كل ٣٠ ثانية · ألترا بلا انتظار.
 * مش بيسجّل الوقت لو مرفوض (إرسال فاشل ما ياكلش الطابور).
 */
export function checkMessageInterval(
  uid: string,
  plan: string | null | undefined,
  now: number = Date.now()
): IntervalVerdict {
  const intervalSec = limitsFor(plan).intervalSec;
  if (!intervalSec || intervalSec <= 0) return { ok: true, waitSec: 0, intervalSec: 0 };
  const prev = lastSend.get(uid);
  if (prev !== undefined) {
    const elapsed = (now - prev) / 1000;
    if (elapsed < intervalSec) {
      return { ok: false, waitSec: Math.ceil(intervalSec - elapsed), intervalSec };
    }
  }
  lastSend.set(uid, now);
  return { ok: true, waitSec: 0, intervalSec };
}

// ═══════════════════════════════════════════════════════════════════
// WELCOME-1 (أمر المالك 2026-10-20): رسالة الترحيب الواحدة —»
// «هات رقمك» → «لا هات إنت رقمك» → نبعتله رسالة واحدة.
// رسالة واحدة لكل مستخدم، **مستقلة عن الباقة تمامًا**: المجاني والمدفوع
// سواء — مرة واحدة بس في عمر الحساب. مفيش حصة ولا فاصل 600 ثانية.
// التخزين: Setting key = welcome_sent:<uid> (بقاء عبر إعادة التشغيل
// والنشر — عشان ما يتبعتش مرتين لو المستخدم عاد بعد شهور).
// ═══════════════════════════════════════════════════════════════════
const WELCOME_PREFIX = "welcome_sent:";
/** ذاكرة داخل العملية للسرعة (مصدر الحقيقة الدائم = Setting) */
const welcomeSentCache = new Set<string>();

export function welcomeKey(uid: string): string {
  return `${WELCOME_PREFIX}${uid}`;
}

/** اتبعتت قبل كده؟ (الذاكرة أولاً ثم الداتابيز في المستدعي) */
export function welcomeAlreadySentCached(uid: string): boolean {
  return welcomeSentCache.has(uid);
}

export function markWelcomeSentCached(uid: string): void {
  welcomeSentCache.add(uid);
}

/** 429 موحّد لفاصل الرسايل */
export function intervalTooSoon(v: IntervalVerdict): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: 429,
        message: `استنى ${v.waitSec} ثانية — باقتك بتسمح برسالة كل ${v.intervalSec} ثانية`,
        retryAfterSec: v.waitSec,
        reason: "message_interval",
      },
    }),
    {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": String(v.waitSec) },
    }
  );
}


// ═══ موّقت الحدود اليومية + بوّابة القنوات ═══════════════════════════
// قاعدة صريحة: الباقة اللي مالهاش `limits` معلنة (free/مجهولة) —
// ممنوع نخترعلها سقفًا، فالفرض بيتخطاها (return null = «مفيش سقف باقة»).

export function hasPlanLimits(plan?: string | null): boolean {
  return !!PLAN_LIMITS[(plan ?? "").toLowerCase()];
}

/** سقف يومي من الباقة؛ null = مفيش سقف معلن (متفرضش) */
export function dailyCapFor(
  plan: string | null | undefined,
  key: "imageGenPerDay" | "videoGenPerDay" | "videoPerDay" | "docsPerDay" | "photosPerDay" | "attachmentsPerHour"
): number | null {
  const l = PLAN_LIMITS[(plan ?? "").toLowerCase()];
  if (!l) return null;
  const v = l[key];
  return typeof v === "number" ? v : null;
}

/** سقف حجم الملف بالميجا؛ null = مفيش سقف باقة معلن */
export function fileCapMb(plan?: string | null): number | null {
  const l = PLAN_LIMITS[(plan ?? "").toLowerCase()];
  return l ? l.maxFileMb : null;
}

/** الفيديو مسموح للباقة؟ */
export function videoAllowed(plan?: string | null): boolean {
  const l = PLAN_LIMITS[(plan ?? "").toLowerCase()];
  if (!l) return true; // مش معلن → متمنعش
  return l.videoPerDay > 0;
}

type DayBucket = { day: string; n: number };
const dayCounts = new Map<string, DayBucket>();

function dayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * عدّاد يومي (UTC) لكل مستخدم/نوع. cap = 0 يعني **ممنوع** (زي البرو
 * في التوليد)، cap = null يعني مفيش سقف باقة → مسموح دايماً.
 */
export function dailyAllow(
  uid: string,
  kind: string,
  cap: number | null,
  now: number = Date.now()
): { ok: boolean; used: number; cap: number | null } {
  if (cap === null) return { ok: true, used: 0, cap: null };
  const key = `${uid}|${kind}`;
  const d = dayKey(now);
  let b = dayCounts.get(key);
  if (!b || b.day !== d) {
    b = { day: d, n: 0 };
    dayCounts.set(key, b);
  }
  if (cap === 0) return { ok: false, used: b.n, cap: 0 };
  if (b.n >= cap) return { ok: false, used: b.n, cap };
  b.n += 1;
  return { ok: true, used: b.n, cap };
}

/** 403 موحّد لخروج الباقة عن حدها المعلن */
export function planDenied(kind: string, cap: number | null, plan: string | null | undefined): Response {
  const msg =
    cap === 0
      ? `باقتك (${plan ?? "free"}) مش بتسمح بـ${kind}`
      : `وصلت حد ${kind} لباقتك (${plan ?? "free"}): ${cap} في اليوم`;
  return new Response(JSON.stringify({ error: { code: 403, message: msg, reason: "plan_limit", kind } }), {
    status: 403,
    headers: { "Content-Type": "application/json" },
  });
}


/**
 * سقف الرفع اليومي. فرق مهم عن التوليد: هنا 0 = **بلا حدود** (زي الألترا)
 * فبيتحول لـ null (مفيش سقف) بدل ما يتفسّر «ممنوع».
 */
export function uploadCapFor(
  plan: string | null | undefined,
  key: "docsPerDay" | "photosPerDay"
): number | null {
  const l = PLAN_LIMITS[(plan ?? "").toLowerCase()];
  if (!l) return null;
  const v = l[key];
  if (typeof v !== "number") return null;
  return v === 0 ? null : v;
}


type AttachHit = number[];
const attachHits = new Map<string, AttachHit>();

export interface AttachVerdict {
  ok: boolean;
  retryAfterSec: number;
  windowMinutes: number;
  perWindow: number;
}

/**
 * نافذة المرفقات المنزلقة حسب الباقة:
 *   برو  → مرفق واحد كل ٩٠ دقيقة
 *   ماكس → ٤ مرفقات كل ٤٥ دقيقة
 *   ألترا → ١٠ مرفقات كل ساعة
 * الباقة من غير حدود معلنة → ممنوع نفتعل سقف، فبتعدي.
 */
export function checkAttachments(
  uid: string,
  plan: string | null | undefined,
  now: number = Date.now()
): AttachVerdict {
  const l = PLAN_LIMITS[(plan ?? "").toLowerCase()];
  if (!l || !l.attachmentWindowMinutes || !l.attachmentsPerWindow) {
    return { ok: true, retryAfterSec: 0, windowMinutes: 0, perWindow: 0 };
  }
  const winMs = l.attachmentWindowMinutes * 60_000;
  const key = uid;
  const hits = (attachHits.get(key) ?? []).filter((t) => now - t < winMs);
  if (hits.length >= l.attachmentsPerWindow) {
    const oldest = hits[0] ?? now;
    const wait = Math.max(1, Math.ceil((winMs - (now - oldest)) / 1000));
    attachHits.set(key, hits);
    return { ok: false, retryAfterSec: wait, windowMinutes: l.attachmentWindowMinutes, perWindow: l.attachmentsPerWindow };
  }
  hits.push(now);
  attachHits.set(key, hits);
  return { ok: true, retryAfterSec: 0, windowMinutes: l.attachmentWindowMinutes, perWindow: l.attachmentsPerWindow };
}

/** 429 موحّد لنافذة المرفقات */
export function attachTooSoon(v: AttachVerdict): Response {
  const mins = Math.max(1, Math.ceil(v.retryAfterSec / 60));
  return new Response(
    JSON.stringify({
      error: {
        code: 429,
        message: `وصلت حد المرفقات لباقتك (${v.perWindow} كل ${v.windowMinutes} دقيقة) — استنى ${mins} دقيقة`,
        retryAfterSec: v.retryAfterSec,
        reason: "attachment_window",
      },
    }),
    { status: 429, headers: { "Content-Type": "application/json", "Retry-After": String(v.retryAfterSec) } }
  );
}
