// ═══════════════════════════════════════════════════════════════════
// catalog-lock.ts — قفل تجديد خدمة الكتالوج (القرار 8).
// بعد 3 إخفاقات متتالية عبر الطلبات تُعلَّم الخدمة DEGRADED لمدة
// 5 دقائق؛ أثناء القفل لا طلبات جديدة إلا مسبارًا واحدًا كل 30 ثانية،
// وكل طلب مستخدم يتلقى فورًا 502 صادقًا + لافتة — أبدًا بيانات قديمة.
// أول نجاح للمسبار يرفع القفل ويصفّر العدّاد.
// ═══════════════════════════════════════════════════════════════════

const LOCK_MS = 5 * 60_000;
const PROBE_MS = 30_000;
const FAILURES_TO_LOCK = 3;

let consecutiveFailures = 0;
let lockedUntil = 0;
let lastProbeAt = 0;

export function catalogLockState(): { degraded: boolean; failures: number; lockedUntil: number } {
  return { degraded: Date.now() < lockedUntil, failures: consecutiveFailures, lockedUntil };
}

/** هل نسمح بمحاولة جديدة الآن؟ (خارج القفل → نعم؛ داخل القفل → مسبار كل 30 ثانية فقط) */
export function catalogProbeAllowed(): boolean {
  const now = Date.now();
  if (now >= lockedUntil) return true;
  if (now - lastProbeAt >= PROBE_MS) {
    lastProbeAt = now;
    return true;
  }
  return false;
}

export function catalogRecordSuccess(): void {
  consecutiveFailures = 0;
  lockedUntil = 0;
}

export function catalogRecordFailure(): void {
  consecutiveFailures += 1;
  if (consecutiveFailures >= FAILURES_TO_LOCK) {
    lockedUntil = Date.now() + LOCK_MS;
    lastProbeAt = 0;
    console.warn(`[catalog-lock] DEGRADED for ${LOCK_MS / 1000}s after ${consecutiveFailures} consecutive failures`);
  }
}
