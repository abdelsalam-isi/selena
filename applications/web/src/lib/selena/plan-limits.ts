// ═══════════════════════════════════════════════════════════════════
// plan-limits.ts — LEGACY (DAILY-TOKEN REVISION 2026-11-02): مصدر
// حقيقة الباقات اليوم هو plans.ts + plan-quota.ts. هذا الملف بقي
// فقط لأن tools.ts يستورد منه مساعدي الترحيب (welcomeKey وغيرها)
// ولأدوات الذاكرة القديمة؛ جداوله العددية (PLAN_LIMITS) غير
// مستخدَمة في أي فرض حالي (لا مستورِد لها خارج هذا الملف) ولا
// تُعدَّل أرقامها — أي تغيير باقات يذهب إلى plans.ts حصرًا.
// (QUOTA-LOCKS-REMOVAL 2026-11-18 — استكمال 2026-11-10) حُذفت حقول
// أقفال الملفات الميتة من الواجهة والجداول (maxFileMb / videoPerDay /
// maxVideoMb / imageGenPerDay / videoGenPerDay / docsPerDay /
// photosPerDay / attachmentsAtOnce / attachmentIntervalMinutes /
// attachmentsPerHour / attachmentWindowMinutes / attachmentsPerWindow)
// وحُذفت مساعدات فرضها الميتة (dailyCapFor / fileCapMb / videoAllowed /
// dailyAllow / planDenied / uploadCapFor / checkAttachments /
// attachTooSoon) — بلا مستورِد لها خارج هذا الملف، وبلا تغيير سلوكي.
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
  channels: readonly string[];
}

const GENERAL: PlanLimits = {
  intervalSec: 0, messagesPerDay: 0, refreshHours: 12, liveChatMinutesPerDay: 0,
  channels: ["telegram"],
};

export const PLAN_LIMITS: Record<string, PlanLimits> = {
  free: {
    intervalSec: 600, messagesPerDay: 0, refreshHours: 6, liveChatMinutesPerDay: 0,
    channels: ["telegram"],
  },
  pro: {
    intervalSec: 45, messagesPerDay: 350, refreshHours: 12, liveChatMinutesPerDay: 0,
    channels: ["telegram"],
  },
  max: {
    intervalSec: 10, messagesPerDay: 1000, refreshHours: 12, liveChatMinutesPerDay: 10,
    channels: ["telegram", "whatsapp"],
  },
  ultra: {
    intervalSec: 0, messagesPerDay: 0, refreshHours: 0, liveChatMinutesPerDay: 30,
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
