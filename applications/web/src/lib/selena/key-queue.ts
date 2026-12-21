// ═══════════════════════════════════════════════════════════════════
// KEY QUEUE — طابور تنفيذ عادل ومتوازٍ (PROMPT3-FINAL — الملحق 4، البند 3)
//
// ما أُزيل جذريًا ولم يُستبدل برقم أكبر:
//   - العدّاد العالمي المشترك `globalHits` وسقف `195 طلب/دقيقة`
//     (`KEY_QUEUE_LIMIT_PER_MIN`) — كان مستخدمًا يستهلك فرصة مستخدم
//     آخر: امتلاء النافذة الدقيقة كان يؤجّل/يمنع طلبات لا علاقة لها
//     بصاحب الطلبات الأولى. لا يوجد هنا أي عدّاد دقيقة ولا أي
//     `tryTakeSlot` ولا `globalCapacity` بعد الآن.
//   - حد الدخول `6 طلبات/دقيقة` على مسار الطابور نفسه (أُزيل من
//     `src/app/selena/api/api/queue/route.ts`): اندفاع مستخدم واحد
//     لم يعد يُرفض — يُصفّ في دوره، والجدولة العادلة تمنعه من
//     تجويع غيره.
//
// ما حلّ محلّه (تشغيل متوازٍ حقيقي، لا حصة دقيقة):
//   - كل تنفيذ له سياقه وحالته الخاصة: `QueueJob` مستقل (مالكه،
//     محاولاته، مهلة إعادة محاولته) — لا حالة مشتركة تُستهلك عبر
//     المستخدمين، ولا عدّاد عام.
//   - عمّال متوازون: حتى `MAX_IN_FLIGHT` تنفيذًا متزامنًا. هذا حدّ
//     على التنفيذات المتزامنة لحظيًا (ذاكرة/اتصالات) وليس على عدد
//     التشغيلات في الدقيقة: الإنتاجية عبر الزمن غير محدودة بسقف
//     دقيقة، والطلب الزائد ينتظر دوره ولا يُرفض ولا يُحسب على أحد.
//   - عدالة لكل مالك: حتى `PER_OWNER_IN_FLIGHT` تنفيذًا متزامنًا
//     للمالك الواحد، والضخ يتخطّى مالكًا بلغ سقفه ليُشغّل وظيفة
//     المالك التالي (round-robin ضمني بترتيب الوصول) — فاندفاع
//     مستخدم واحد لا يحجز كل العمّال ولا يؤخّر غيره.
//   - حدّ المزوّد الحقيقي لا يُخفى ولا يُحوَّل إلى Run Limit داخلي:
//     إن فشل تنفيذ بخطأ مزوّد (429/503/rate-limit) يُعاد صفّ
//     الوظيفة نفسها فقط، بتراجع أُسّي لكل وظيفة على حدة
//     (`attempts` على الوظيفة، لا عدّاد عام)، حتى
//     `MAX_PROVIDER_RETRIES` ثم يُبلَّغ الخطأ بصدق.
//   - ضغط حقيقي فقط: `MAX_QUEUE` عمق طابور لحماية الذاكرة. عند
//     امتلائه يُرجع الطلب فورًا 503 برسالة واضحة «الطابور مليان»
//     مع إعادة المحاولة — لا رفض صامت ولا رسالة Run Limit مضلّلة.
//
// التصميم: in-process singleton (next standalone = عملية واحدة).
// لا يعتمد على حالة موزّعة بين خوادم: لا عدّاد دقيقة مشترك أصلًا
// ليختلف عبر النسخ.
// ═══════════════════════════════════════════════════════════════════

/** تنفيذات متزامنة كحد أقصى — سقف تزامن لحظي، لا حصة زمنية. */
export const MAX_IN_FLIGHT = Number(process.env.SELENA_KEYQUEUE_MAX_IN_FLIGHT || 32) || 32;
/** تنفيذات متزامنة كحد أقصى للمالك الواحد (عدالة، لا حصة). */
export const PER_OWNER_IN_FLIGHT = Number(process.env.SELENA_KEYQUEUE_PER_OWNER_IN_FLIGHT || 8) || 8;
/** عمق الطابور الأقصى — حماية ذاكرة فقط، يُبلَّغ عند بلوغه بـ 503. */
export const MAX_QUEUE = 5000;
/** إعادة محاولة لكل وظيفة على حدة عند خطأ مزوّد (429/503). */
export const MAX_PROVIDER_RETRIES = 5;
const JOB_TTL_MS = 10 * 60_000;

// ── الطابور ──────────────────────────────────────────────────────────

export type JobStatus = "queued" | "running" | "done" | "error";

export interface QueueJob {
  id: string;
  status: JobStatus;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  initialPosition: number;
  result?: unknown;
  error?: { code: number; message: string };
  ownerKey: string;
  run: () => Promise<unknown>;
  /** محاولات إعادة المحاولة للمزوّد — حالة لكل وظيفة، لا عدّاد عام. */
  attempts: number;
  /** إن كانت في مهلة تراجع بعد خطأ مزوّد: لا تُضخ قبل هذا الوقت. */
  backoffUntil?: number;
}

const jobs = new Map<string, QueueJob>();
const pending: string[] = [];
let runningTotal = 0;
const runningByOwner = new Map<string, number>();
/** أوقات اكتمال حديثة — لقياس الإنتاجية فقط (تقدير انتظار)، لا لحصة. */
let recentCompletions: number[] = [];
let pumping = false;
let pumpTimer: NodeJS.Timeout | null = null;

function nowMs() {
  return Date.now();
}

function sweepJobs(now: number) {
  for (const [id, job] of jobs) {
    const ref = job.finishedAt ?? job.createdAt;
    if (now - ref > JOB_TTL_MS) {
      jobs.delete(id);
      const idx = pending.indexOf(id);
      if (idx >= 0) pending.splice(idx, 1);
    }
  }
}

let lastSweep = 0;

/** رقم المستخدم في الطابور (1-based) — null إن لم يكن مصفوفًا الآن
 *  (قيد التنفيذ، أو في مهلة تراجع بعد خطأ مزوّد). */
export function positionOf(id: string): number | null {
  const idx = pending.indexOf(id);
  return idx >= 0 ? idx + 1 : null;
}

/** عدد اللي واقفين في الطابور دلوقتي (باستثناء قيد التنفيذ والتراجع). */
export function queueDepth(): number {
  return pending.length;
}

/** تنفيذات قيد التشغيل الآن (إجمالي). */
export function runningCount(): number {
  return runningTotal;
}

/** تنفيذات قيد التشغيل الآن لهذا المالك فقط. */
export function ownerRunningCount(ownerKey: string): number {
  return runningByOwner.get(ownerKey) ?? 0;
}

/**
 * ضع الطلب في الطابور العادل. يُشغَّل فورًا إن وُجد عامل شاغر
 * ولم يبلغ مالكه سقفه، وإلا ينتظر دوره — لا رفض ولا عدّاد دقيقة.
 */
export function enqueue(ownerKey: string, run: () => Promise<unknown>): QueueJob {
  const now = nowMs();
  if (now - lastSweep > 60_000) {
    lastSweep = now;
    sweepJobs(now);
  }

  const id = `kq_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const job: QueueJob = {
    id,
    status: "queued",
    createdAt: now,
    initialPosition: pending.length + 1,
    ownerKey,
    run,
    attempts: 0,
  };
  jobs.set(id, job);

  if (pending.length >= MAX_QUEUE) {
    // ضغط حقيقي على الذاكرة فقط — رفض صريح بـ 503، لا عدّاد دقيقة.
    job.status = "error";
    job.error = { code: 503, message: "الطابور مليان — جرّب تاني بعد دقيقة" };
    job.finishedAt = now;
    return job;
  }
  pending.push(id);
  schedulePump();
  return job;
}

function isProviderBusy(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code;
  if (code === 429 || code === 503) return true;
  const msg = String((err as Error)?.message ?? err ?? "");
  return /429|503|rate.?limit|too many requests|resource.?exhausted/i.test(msg);
}

async function execute(job: QueueJob) {
  runningTotal += 1;
  runningByOwner.set(job.ownerKey, (runningByOwner.get(job.ownerKey) ?? 0) + 1);
  job.status = "running";
  job.startedAt = nowMs();
  try {
    job.result = await job.run();
    job.status = "done";
    job.finishedAt = nowMs();
    recentCompletions.push(job.finishedAt);
    const cutoff = job.finishedAt - 60_000;
    recentCompletions = recentCompletions.filter((t) => t >= cutoff);
  } catch (e) {
    // خطأ مزوّد حقيقي → إعادة صفّ هذه الوظيفة وحدها بتراجع أُسّي،
    // لا عدّاد عام ولا تحويله إلى Run Limit داخلي.
    if (isProviderBusy(e) && job.attempts < MAX_PROVIDER_RETRIES) {
      job.attempts += 1;
      const backoffMs = Math.min(30_000, 1000 * 2 ** job.attempts);
      job.status = "queued";
      job.backoffUntil = nowMs() + backoffMs;
      const timer = setTimeout(() => {
        job.backoffUntil = undefined;
        pending.push(job.id);
        schedulePump();
      }, backoffMs);
      timer.unref?.();
    } else {
      job.status = "error";
      job.error = {
        code: 500,
        message: (e as Error)?.message ?? "فشل تنفيذ طلب المفتاح",
      };
      job.finishedAt = nowMs();
    }
  } finally {
    runningTotal -= 1;
    const left = (runningByOwner.get(job.ownerKey) ?? 1) - 1;
    if (left <= 0) runningByOwner.delete(job.ownerKey);
    else runningByOwner.set(job.ownerKey, left);
    schedulePump();
  }
}

/** المضخة العادلة: تشغّل حتى سقف التزامن، متخطّيةً أي مالك بلغ
 *  سقفه لتشغيل وظيفة المالك التالي — اندفاع مالك لا يجوع غيره. */
function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (runningTotal < MAX_IN_FLIGHT && pending.length > 0) {
      // أول وظيفة مصفوفة مالكها تحت سقفه (ترتيب الوصول + عدالة).
      let pick = -1;
      for (let i = 0; i < pending.length; i++) {
        const candidate = jobs.get(pending[i]);
        if (!candidate || candidate.status !== "queued") continue;
        if ((runningByOwner.get(candidate.ownerKey) ?? 0) >= PER_OWNER_IN_FLIGHT) continue;
        pick = i;
        break;
      }
      if (pick === -1) break; // كل المالكين المصفوفين عند سقفهم — انتظار تحرّر عامل.
      const id = pending.splice(pick, 1)[0];
      const job = jobs.get(id);
      if (!job || job.status !== "queued") continue;
      void execute(job);
    }
  } finally {
    pumping = false;
    if (pending.length > 0 && runningTotal < MAX_IN_FLIGHT) schedulePump();
  }
}

function schedulePump() {
  if (pumpTimer) return;
  pumpTimer = setTimeout(() => {
    pumpTimer = null;
    pump();
  }, 0);
  pumpTimer.unref?.();
}

/** تقدير انتظار مقاس من الإنتاجية الفعلية الأخيرة، لا رقمًا مختلقًا:
 *  null = غير معروف بعد (لا اكتمالات مقاسة) — لا يُعرض كرقم وهمي. */
function estimatedWaitSec(pos: number | null): number | null {
  if (!pos) return null;
  const now = nowMs();
  const cutoff = now - 60_000;
  const done = recentCompletions.filter((t) => t >= cutoff).length;
  const perSec = done / 60;
  if (perSec <= 0) return null;
  return Math.max(1, Math.ceil(pos / perSec));
}

/** حالة جوب للمستخدم — من غير كشف الـrun */
export function getStatus(id: string) {
  const job = jobs.get(id);
  if (!job) return null;
  const pos = positionOf(id);
  const retrying = job.status === "queued" && job.backoffUntil !== undefined;
  return {
    id: job.id,
    status: job.status,
    createdAt: job.createdAt,
    startedAt: job.startedAt ?? null,
    finishedAt: job.finishedAt ?? null,
    initialPosition: job.initialPosition,
    result: job.status === "done" ? job.result : undefined,
    error: job.status === "error" ? job.error : undefined,
    position: pos,
    ahead: pos ? pos - 1 : 0,
    depth: queueDepth(),
    retrying,
    retryInSec: retrying && job.backoffUntil ? Math.max(0, Math.ceil((job.backoffUntil - nowMs()) / 1000)) : 0,
    attempts: job.attempts,
    estimatedWaitSec: estimatedWaitSec(pos),
    ownerRunning: ownerRunningCount(job.ownerKey),
    running: runningTotal,
  };
}

/** FIXES-8-9 (queue ownership): does this job belong to this owner
 *  key (format `u:<userId>`, as set by the queue POST route)? The
 *  owner key itself is never returned to clients — only a boolean. */
export function isJobOwner(id: string, ownerKey: string): boolean {
  const job = jobs.get(id);
  if (!job) return false;
  return job.ownerKey === ownerKey;
}

/** لقطة عامة للـadmin — بلا أي سقف دقيقة ولا «متبقّي من النافذة». */
export function queueStats() {
  let running = 0;
  let done = 0;
  let failed = 0;
  let retrying = 0;
  for (const j of jobs.values()) {
    if (j.status === "running") running++;
    else if (j.status === "done") done++;
    else if (j.status === "error") failed++;
    else if (j.backoffUntil !== undefined) retrying++;
  }
  return {
    maxInFlight: MAX_IN_FLIGHT,
    perOwnerInFlightCap: PER_OWNER_IN_FLIGHT,
    maxQueue: MAX_QUEUE,
    queueDepth: queueDepth(),
    running,
    done,
    failed,
    retrying,
    trackedJobs: jobs.size,
  };
}

/** اختبارات فقط: تصفير حالة الطابور بين الحالات. لا يُستدعى من أي مسار. */
export function __resetKeyQueueForTests(): void {
  jobs.clear();
  pending.length = 0;
  runningTotal = 0;
  runningByOwner.clear();
  recentCompletions = [];
  pumping = false;
  if (pumpTimer) {
    clearTimeout(pumpTimer);
    pumpTimer = null;
  }
}
