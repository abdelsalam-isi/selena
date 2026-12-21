// ═══════════════════════════════════════════════════════════════════
// P0 Rate limiting (أمر المالك P0/32) — حدود على مستوى التطبيق نفسه،
// مش الاعتماد على nginx وحده. نافذة منزلقة بالذاكرة لكل مفتاح
// (userId أو IP). المصروف الحقيقي (LLM/TTS/صور/بحث) له حدود أضيق.
// ═══════════════════════════════════════════════════════════════════

type Bucket = { hits: number[] };

const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

function sweep(now: number, windowMs: number) {
  // تنظيف دوري خفيف — كل دقيقة أو لو عدد المفاتيح كبر
  if (now - lastSweep < 60_000 && buckets.size < 5000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    bucket.hits = bucket.hits.filter((t) => now - t < windowMs);
    if (bucket.hits.length === 0) buckets.delete(key);
  }
}

export interface RateVerdict {
  ok: boolean;
  remaining: number;
  retryAfterSec: number;
}

/**
 * نافذة منزلقة: `limit` طلب خلال `windowMs`.
 * ترجع ok:false لو تجاوز — مع retryAfter محسوب فعليًا.
 */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now()
): RateVerdict {
  sweep(now, Math.max(windowMs, 60_000));
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { hits: [] };
    buckets.set(key, bucket);
  }
  bucket.hits = bucket.hits.filter((t) => now - t < windowMs);
  if (bucket.hits.length >= limit) {
    const oldest = bucket.hits[0] ?? now;
    return {
      ok: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000)),
    };
  }
  bucket.hits.push(now);
  return { ok: true, remaining: limit - bucket.hits.length, retryAfterSec: 0 };
}

/** مفتاح موحّد: هوية المستخدم أولًا وإلا IP */
export function rateKey(req: Request, uid?: string | null): string {
  if (uid) return `u:${uid}`;
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  return `ip:${ip}`;
}

// ── presets (قيم متحفظة تحمي الإنفاق بدون كسر الاستخدام الطبيعي) ──
export const LIMITS = {
  /** شات/مهام — 20 دورة كل دقيقة */
  chat: { limit: 20, windowMs: 60_000 },
  /** توليد صور — 8 كل دقيقة */
  imageGen: { limit: 8, windowMs: 60_000 },
  /** TTS — 15 كل دقيقة */
  tts: { limit: 15, windowMs: 60_000 },
  /** تفريغ صوتي — 15 كل دقيقة */
  transcribe: { limit: 15, windowMs: 60_000 },
  /** بحث/قراءة ويب — 20 كل دقيقة */
  web: { limit: 20, windowMs: 60_000 },
  /** رؤية — 15 كل دقيقة */
  vision: { limit: 15, windowMs: 60_000 },
  /** RPC العام — 60 كل دقيقة */
  rpc: { limit: 60, windowMs: 60_000 },
  /** رفع ملفات — 20 كل دقيقة */
  upload: { limit: 20, windowMs: 60_000 },
  /** محاولات حساسة (login/logout/tokens) — 30 كل 5 دقائق */
  authy: { limit: 30, windowMs: 300_000 },
} as const;

/** 429 موحّد بحد retry-after حقيقي */
export function tooMany(verdict: RateVerdict): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: 429,
        message: "طلبات كتير أوي في وقت قصير — استنى شوية وجرّب تاني",
        retryAfterSec: verdict.retryAfterSec,
      },
    }),
    {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": String(verdict.retryAfterSec),
      },
    }
  );
}
