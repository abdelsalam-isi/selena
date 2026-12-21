// ═══════════════════════════════════════════════════════════════════
// Turn queue (Track 5 — six-ideas) — طابور رسائل لكل محادثة.
//
// لماذا طابور بدل 409؟ المسار الحالي كان يرفض أي رسالة ثانية أثناء
// دور نشط («فيه رد لسه بيولد — استنى»). الطابور يقبلها ويرتّبها:
//   • دور بوابة واحد نشط لكل محادثة (جلسة Hermes واحدة —
//     prompt.submit متزامنان على نفس hermesSid يتداخلان).
//   • MMWAIT-20261115: دور Phase 1 واحد موازٍ مسموح (محرك مختلف،
//     بلا جلسة Hermes): رسالة سريعة مستقلة (isFast + dependsOn فارغة
//     + مؤهلة لـPhase 1) بتشتغل على Phase 1 بالتوازي مع دور البوابة
//     النشط — بدل ما تستنى ٢١–٦٠ ثانية على رد من كلمة واحدة.
//     الرسائل التابعة (dependsOn.length > 0) تستنى دورها كما هي.
//   • رسالة تعتمد على إجابة سابقة تستنى دورها (pickNext من
//     multi-message.ts)؛ المستقلة لا تنتظر دورًا محظورًا — بتتخطاه.
//   • القصيرة المستقلة (fast) تقفز قدام الطويلة في الطابور.
//   • الفوترة تُحجز وقت التشغيل لا وقت الإدخال (startTurn /
//     startPhase1Turn)، فالرسالة المؤجلة لا تخصم قبل أن تعمل فعلًا.
//   • فاصل الرسائل (plan-limits) يُفحص وقت التشغيل أيضًا: المضخة
//     تنتظر انقضاءه بدل رفض الرسالة.
//
// MMWAIT-20261115 — الحفظ عند الإدخال: رسالة المستخدم بتتحفظ صفًا
// في DB (status "queued") + صف QueuedTurn لحالة الطابور، لحظة الـ202
// (route.ts) — فإعادة تشغيل العملية مبقتش تضيّع الرسالة نفسها
// بصمت (نصها في التاريخ). الاستئناف التلقائي بعد إعادة التشغيل
// لسه غير منفذ: الكوكي (اعتماد التشغيل) مبيتحفظش في DB عمدًا،
// فصفوف QueuedTurn اللي بتفضل queued/active بعد إعادة تشغيل بتتكنس
// بـsweepStaleQueuedRows (REWORK C2): بتتعلّم failed بخطأ صادق
// وصف المستخدم بيتعلّم cancelled — فمفيش شارة "في الانتظار" دائمة
// لرسالة مفيش وراها طابور حيّ.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import { pickNext, pickParallelFast, type QueueItemInput } from "./multi-message";
import { isPhase1Eligible } from "./phase1-eligibility";
import { isPhase1RunActiveForSession, getPhase1Run } from "./phase1";
import { startTurn, startPhase1Turn, type ChatBodyInput } from "./turn-dispatch";
import { checkMessageInterval } from "./plan-limits";
import { welcomeRemaining } from "./credits";
import type { PlatformUser } from "./types";

export interface QueuedTurn {
  queueId: string;
  sessionId: string;
  /** سياق التشغيل — في الذاكرة فقط، لا يُسجَّل ولا يُرجَع في أي API */
  user: PlatformUser;
  uid: string | null;
  cookie: string;
  body: ChatBodyInput;
  dependsOnUserMessageIds: string[];
  isFast: boolean;
  enqueuedAt: number;
  status: "queued" | "blocked" | "active" | "done" | "failed";
  attempts: number;
  lastError?: string;
  assistantMessageId?: string;
  /** MMWAIT-20261115 — id صف رسالة المستخدم المحفوظ عند الإدخال (DB) */
  userMessageId?: string | null;
  /** MMWAIT-20261115 — المحرك اللي شغّل الرسالة (لتمييز دور Phase 1
   *  الموازي عن دور البوابة في فحص "دور شغال") */
  engine?: "gateway" | "phase1";
}

export interface QueueSnapshotItem {
  queueId: string;
  sessionId: string;
  status: QueuedTurn["status"];
  position: number;
  isFast: boolean;
  dependsOnUserMessageIds: string[];
  enqueuedAt: number;
  lastError?: string;
  assistantMessageId?: string;
  /** MMWAIT-20261115 — id صف رسالة المستخدم المحفوظ (للربط مع التاريخ) */
  userMessageId?: string | null;
  /** MMWAIT-20261115 — مللي ثانية منذ الإدخال */
  elapsedMs: number;
  /** MMWAIT-20261115 — تقدير تقريبي (مللي ثانية) حتى بدء الدور — من
   *  متوسط زمن أدوار المحادثة الأخيرة + زمن الدور النشط المنقضي.
   *  تقدير فقط، مش وعد؛ null = لا تقدير (مفيش دور نشط ولا سجل). */
  etaMs: number | null;
}

const queues = new Map<string, QueuedTurn[]>();
const pumps = new Map<string, ReturnType<typeof setInterval>>();
const pumping = new Set<string>();

const PUMP_INTERVAL_MS = 2000;

/** MMWAIT-20261115 — Phase 1 واقع مؤقتًا (تبادل فشل): حتى متى يبقى
 *  المسار التسلسلي مسموحًا ياخد الرسائل السريعة على البوابة بدل ما
 *  تستنى فتحة Phase 1. 30 ثانية، وبعدها المضخة تعيد المحاولة. */
const PHASE1_DOWN_MS = 30_000;
const phase1DownUntil = new Map<string, number>();
/** MMWAIT-20261115 — متوسط زمن دور احتياطي لما مفيش سجل أدوار (15 ث). */
const FALLBACK_MEDIAN_RESPONSE_MS = 15_000;
/** MMWAIT-20261115 — تقدير زمن دور Phase 1 (أول توكن ~1-3 ث). */
const PHASE1_TYPICAL_MS = 4000;

function queueOf(sessionId: string): QueuedTurn[] {
  let q = queues.get(sessionId);
  if (!q) {
    q = [];
    queues.set(sessionId, q);
  }
  return q;
}

/** MMWAIT-20261115 — توليد id طابور (مشترك بين route.ts اللي بيحفظ
 *  صف QueuedTurn قبل الإدخال في الذاكرة، وenqueueTurn). */
export function newQueueId(): string {
  return `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** P409-20261115 — هل فيه أدوار مؤجلة/نشطة للمحادثة دي في الطابور؟
 *  بيستخدمه مسار الويب المباشر: لو فيه طابور، الرسالة الجديدة
 *  تتأجل (202) بدل ما تتخطى الطابور وتشتغل مباشر — وإلا رسالة
 *  واصلة متأخر بتخلص قبل رسائل أقدم منها (مثبت في staging:
 *  الرسالة العاشرة كانت بتاخد 200 مباشر وتخلص تالتة). */
export function hasPendingQueued(sessionId: string): boolean {
  const q = queues.get(sessionId) ?? [];
  return q.some((i) => i.status === "queued" || i.status === "blocked" || i.status === "active");
}

export function enqueueTurn(item: Omit<QueuedTurn, "queueId" | "status" | "attempts"> & { queueId?: string }): {
  queueId: string;
  position: number;
} {
  const q = queueOf(item.sessionId);
  // MMWAIT-20261115 — queueId ممكن يتولد في route.ts (عشان صف
  // QueuedTurn المحفوظ ياخد نفس الـid قبل الإدخال في الذاكرة).
  const queueId = item.queueId ?? newQueueId();
  q.push({ ...item, queueId, status: "queued", attempts: 0 });
  const position = q.filter((i) => i.status === "queued" || i.status === "blocked").length;
  return { queueId, position };
}

/** MMWAIT-20261115 — تحديث حالة صف QueuedTurn المحفوظ (best-effort:
 *  فشل الكتابة لا يوقف المضخة ولا يغيّر حالة الذاكرة). */
function markQueuedRow(
  queueId: string,
  data: { status?: string; assistantMessageId?: string | null; error?: string | null; startedAt?: Date }
): void {
  void db.queuedTurn
    .update({ where: { id: queueId }, data })
    .catch(() => undefined);
}

export async function getQueueSnapshot(sessionId: string): Promise<QueueSnapshotItem[]> {
  const q = queues.get(sessionId) ?? [];
  const now = Date.now();
  const items = q.filter((i) => i.status === "queued" || i.status === "blocked" || i.status === "active");
  if (!items.length) return [];
  // MMWAIT-20261115 — تقدير زمن الانتظار: متوسط زمن أدوار المحادثة
  // الأخيرة (responseMs) + زمن الدور النشط المنقضي. مصدر واحد
  // (DB) لكل اللقطة — مش لكل عنصر.
  let medianMs: number | null = null;
  let activeElapsedMs = 0;
  try {
    const recent = await db.message.findMany({
      where: { sessionId, role: "assistant", status: "done", responseMs: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { responseMs: true },
    });
    const vals = recent.map((r) => r.responseMs as number).filter((v) => typeof v === "number" && v > 0).sort((a, b) => a - b);
    if (vals.length) medianMs = vals[Math.floor(vals.length / 2)];
    const active = await db.message.findFirst({
      where: { sessionId, role: "assistant", status: "streaming" },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });
    if (active) activeElapsedMs = Math.max(0, now - active.createdAt.getTime());
  } catch {
    medianMs = null;
  }
  const median = medianMs ?? FALLBACK_MEDIAN_RESPONSE_MS;
  // هل فيه دور Phase 1 حيّ (الرسائل السريعة هتستنى فتحته بدل البوابة)؟
  const phase1Active = isPhase1RunActiveForSession(sessionId);
  let pos = 0;
  return items.map((i) => {
    if (i.status !== "active") pos += 1;
    const elapsedMs = Math.max(0, now - i.enqueuedAt);
    let etaMs: number | null;
    if (i.status === "active") {
      etaMs = 0;
    } else if (i.isFast && i.dependsOnUserMessageIds.length === 0 && !phase1Active) {
      // سريعة مستقلة وفتحة Phase 1 فاضية → هتبدأ فورًا على Phase 1.
      etaMs = PHASE1_TYPICAL_MS;
    } else {
      // الباقي: باقي زمن الدور النشط + متوسط زمن كل رسالة قدامه.
      etaMs = Math.max(0, median - activeElapsedMs) + (pos - 1) * median;
    }
    return {
      queueId: i.queueId,
      sessionId: i.sessionId,
      status: i.status,
      position: i.status === "active" ? 0 : pos,
      isFast: i.isFast,
      dependsOnUserMessageIds: i.dependsOnUserMessageIds,
      enqueuedAt: i.enqueuedAt,
      lastError: i.lastError,
      assistantMessageId: i.assistantMessageId,
      userMessageId: i.userMessageId ?? null,
      elapsedMs,
      etaMs,
    };
  });
}

/** إلغاء رسالة مؤجلة لم يبدأ دورها بعد (النشط لا يُلغى من هنا — زرار الإيقاف يلغي الدور) */
export function cancelQueued(sessionId: string, queueId: string): boolean {
  const q = queues.get(sessionId);
  if (!q) return false;
  const idx = q.findIndex((i) => i.queueId === queueId && (i.status === "queued" || i.status === "blocked"));
  if (idx < 0) return false;
  const [removed] = q.splice(idx, 1);
  // MMWAIT-20261115 — الصفوف المحفوظة: صف المستخدم بيتعلّم cancelled
  // (إلغاء صريح من المستخدم — مش فقدان)، وصف الطابور بيتعلّم
  // cancelled. best-effort، بلا انتظار.
  if (removed?.userMessageId) {
    void db.message
      .update({ where: { id: removed.userMessageId }, data: { status: "cancelled" } })
      .catch(() => undefined);
  }
  markQueuedRow(queueId, { status: "cancelled" });
  return true;
}

// ── حالة الدور من DB (مصدر الحقيقة — نفس فحص 409 القديم) ───────────
// MMWAIT-20261115 — دور "بوابة" نشط = صف assistant بـstreaming مش
// مملوك لدور Phase 1 حيّ. دور Phase 1 الموازي لا يحجب المضخة
// التسلسلية (وإلا رجعنا لـmaxActive=1 الفعلي)، ولا يمنع بدء دور
// بوابة جديد جنبه (1 بوابة + 1 Phase 1 كحد أقصى لكل محادثة).
async function isGatewayTurnActive(sessionId: string): Promise<boolean> {
  const streaming = await db.message
    .findMany({
      where: { sessionId, role: "assistant", status: "streaming" },
      select: { id: true },
    })
    .catch(() => [] as { id: string }[]);
  if (!streaming.length) return false;
  const q = queues.get(sessionId) ?? [];
  const pumpPhase1Ids = new Set(
    q.filter((i) => i.status === "active" && i.engine === "phase1" && i.assistantMessageId).map((i) => i.assistantMessageId as string)
  );
  for (const row of streaming) {
    // دور Phase 1 حيّ مسجّل في phase1.ts (المسار المباشر + المضخة)،
    // أو مرسَل من المضخة ولسه التسجيل معلّق — مش دور بوابة.
    if (getPhase1Run(row.id)) continue;
    if (pumpPhase1Ids.has(row.id)) continue;
    return true;
  }
  return false;
}

/** ids رسائل المستخدم اللي دورها انتهى (done/failed/cancelled) + ids ردود المساعد المنتهية */
async function getSettled(sessionId: string): Promise<{ settledUserIds: Set<string>; doneMessageIds: Set<string> }> {
  const rows = await db.message
    .findMany({
      where: { sessionId, role: "assistant", status: { in: ["done", "failed", "cancelled"] } },
      select: { id: true, parentMessageId: true },
    })
    .catch(() => [] as { id: string; parentMessageId: string | null }[]);
  const settledUserIds = new Set<string>();
  const doneMessageIds = new Set<string>();
  for (const r of rows) {
    doneMessageIds.add(r.id);
    if (r.parentMessageId) settledUserIds.add(r.parentMessageId);
  }
  return { settledUserIds, doneMessageIds };
}

/**
 * تحديث حالات الطابور (queued/blocked) من التبعيات المنتهية — رخيص
 * ويشتغل في كل دورة مضخة حتى أثناء دور نشط، عشان اللقطة تعرض
 * «محظورة على إجابة سابقة» بصدق. منفصل عن التشغيل: التشغيل نفسه
 * محمي بـpumping (دور واحد في المرة) ولا يصح أن يحجبه دور طويل.
 */
async function refreshStatuses(sessionId: string): Promise<QueueItemInput[]> {
  const q = queues.get(sessionId);
  if (!q) return [];
  const { settledUserIds, doneMessageIds } = await getSettled(sessionId);
  const inputs: QueueItemInput[] = q
    .filter((i) => i.status === "queued" || i.status === "blocked")
    .map((i) => ({
      id: i.queueId,
      dependsOnUserMessageIds: i.dependsOnUserMessageIds,
      isFast: i.isFast,
      enqueuedAt: i.enqueuedAt,
      // الفلتر أعلاه يضمن queued/blocked فقط — التضييق الصريح للـtype
      status: (i.status === "blocked" ? "blocked" : "queued") as "queued" | "blocked",
    }));
  const picked = pickNext(inputs, settledUserIds, doneMessageIds, 0);
  for (const b of picked.blocked) {
    const item = q.find((i) => i.queueId === b.id);
    if (item && item.status !== "blocked") item.status = "blocked";
  }
  for (const e of inputs) {
    if (picked.blocked.some((b) => b.id === e.id)) continue;
    const it = q.find((i) => i.queueId === e.id);
    if (it && it.status === "blocked") it.status = "queued";
  }
  return inputs;
}

// ── MMWAIT-20261115 — التوازي عبر Phase 1 ──────────────────────────
/** هل عنصر الطابور ده مرشح موازي كامل (سريع + مستقل + مؤهل لـPhase 1)؟ */
function isParallelCandidate(item: QueuedTurn): boolean {
  if (!item.isFast) return false;
  if (item.dependsOnUserMessageIds.length > 0) return false;
  const body = item.body;
  const text = String(body.message ?? body.content ?? "").trim();
  const origMode = body.origMode ?? body.mode;
  const mode = origMode === "work" ? "work" : origMode === "fast" ? "fast" : "chat";
  const thinking = typeof body.thinking === "string" ? body.thinking : "none";
  const hasAttachments = Array.isArray(body.attachments) && body.attachments.length > 0;
  const hasLibraryFiles = Array.isArray(body.fileIds) && body.fileIds.length > 0;
  const elig = isPhase1Eligible({
    text,
    mode,
    thinking,
    attachmentCount: hasAttachments ? body.attachments!.length : 0,
    fileIdCount: hasLibraryFiles ? body.fileIds!.length : 0,
    hasImage: hasAttachments && body.attachments!.some((a) => String(a.mime || "").startsWith("image/")),
    replyToMessageId:
      typeof body.replyToMessageId === "string" && body.replyToMessageId ? body.replyToMessageId : null,
    hasDependency: false,
    botPersona: null,
  });
  return elig.eligible;
}

/**
 * فرع التوازي: شغّل أول رسالة سريعة مستقلة مؤهلة على Phase 1.
 * يرجع true لو بدأ دورًا أو فشّل رسالة نهائيًا. الفشل المؤقت
 * (تبادل/خدمة واقعة) بيبقي الرسالة في الطابور للمسار التسلسلي.
 * بلا دور Phase 1 نشط أصلًا للمحادثة، وبلا إعادة محاولة أثناء
 * نافذة الواقع (30 ث).
 */
async function pumpParallelPhase1(sessionId: string): Promise<boolean> {
  const q = queues.get(sessionId);
  if (!q) return false;
  if (Date.now() < (phase1DownUntil.get(sessionId) ?? 0)) return false;
  if (isPhase1RunActiveForSession(sessionId)) return false;
  const { settledUserIds, doneMessageIds } = await getSettled(sessionId);
  const inputs: QueueItemInput[] = q
    .filter((i) => i.status === "queued" || i.status === "blocked")
    .map((i) => ({
      id: i.queueId,
      dependsOnUserMessageIds: i.dependsOnUserMessageIds,
      isFast: i.isFast,
      enqueuedAt: i.enqueuedAt,
      status: (i.status === "blocked" ? "blocked" : "queued") as "queued" | "blocked",
    }));
  const picked = pickParallelFast(inputs, settledUserIds, doneMessageIds);
  if (!picked) return false;
  const item = q.find((i) => i.queueId === picked.id);
  if (!item || !isParallelCandidate(item)) return false;

  const welcomeLeft = item.uid ? await welcomeRemaining(item.uid).catch(() => 0) : 0;
  if (welcomeLeft <= 0 && item.uid) {
    const iv = checkMessageInterval(item.uid, item.user.plan);
    if (!iv.ok) return false; // لسه بدري — الدورة الجاية تعيد الفحص
  }
  item.status = "active";
  item.engine = "phase1";
  item.attempts += 1;
  markQueuedRow(item.queueId, { status: "active", startedAt: new Date() });
  const res = await startPhase1Turn({
    user: item.user,
    uid: item.uid,
    cookie: item.cookie,
    sessionId: item.sessionId,
    body: item.body,
    welcomeLeft,
    userMessageId: item.userMessageId ?? null,
  });
  if (res.ok) {
    item.status = "done";
    item.assistantMessageId = res.messageId;
    markQueuedRow(item.queueId, { status: "done", assistantMessageId: res.messageId });
    return true;
  }
  if (res.reason === "phase1-down" || res.reason === "phase1-ineligible") {
    // مؤقت (تبادل فشل) أو غير مؤهلة لحظيًا: رجّعها للطابور —
    // المسار التسلسلي هياخدها (غير المؤهلة أصلًا مش مستثناة منه،
    // والواقعة بتتاخد فورًا لو نافذة الواقع مسجّلة).
    item.status = "queued";
    item.engine = undefined;
    markQueuedRow(item.queueId, { status: "queued" });
    if (res.reason === "phase1-down") {
      phase1DownUntil.set(sessionId, Date.now() + PHASE1_DOWN_MS);
    }
    return false;
  }
  // فشل نهائي (فوترة/غيره) — نهائي لهذه الرسالة (بلا إعادة
  // تلقائية)، والطابور يكمل للي بعدها.
  item.status = "failed";
  item.engine = undefined;
  const body = res.body as { error?: { message?: string } } | undefined;
  item.lastError = body?.error?.message ?? `dispatch-failed:${res.status}`;
  markQueuedRow(item.queueId, { status: "failed", error: item.lastError });
  return true;
}

async function pumpTick(sessionId: string): Promise<void> {
  // حالة الطابور أولًا — حتى لو دور طويل شاغل التشغيل (pumping)
  await refreshStatuses(sessionId).catch(() => undefined);
  if (pumping.has(sessionId)) return;
  const q = queues.get(sessionId);
  if (!q || !q.some((i) => i.status === "queued" || i.status === "blocked" || i.status === "active")) {
    const timer = pumps.get(sessionId);
    if (timer) {
      clearInterval(timer);
      pumps.delete(sessionId);
    }
    return;
  }
  pumping.add(sessionId);
  try {
    // MMWAIT-20261115 — الفرع الموازي أولًا: رسالة سريعة مستقلة
    // بتشتغل على Phase 1 حتى ودور البوابة شغال (دور Phase 1 واحد
    // كحد أقصى لكل محادثة). الفرع التسلسلي بعده بيتعامل مع الباقي.
    await pumpParallelPhase1(sessionId).catch(() => undefined);
    if (await isGatewayTurnActive(sessionId)) return; // دور بوابة شغال — استنى الدورة الجاية
    const { settledUserIds, doneMessageIds } = await getSettled(sessionId);
    const inputs: QueueItemInput[] = q
      .filter((i) => i.status === "queued" || i.status === "blocked")
      .map((i) => ({
        id: i.queueId,
        dependsOnUserMessageIds: i.dependsOnUserMessageIds,
        isFast: i.isFast,
        enqueuedAt: i.enqueuedAt,
        // الفلتر أعلاه يضمن queued/blocked فقط — التضييق الصريح للـtype
        status: (i.status === "blocked" ? "blocked" : "queued") as "queued" | "blocked",
      }));
    // MMWAIT-20261115 — الفرع التسلسلي بيتخطى المرشحين الموازيين
    // الكاملين (هياخدوا فتحة Phase 1 لما تفضى — أسرع من البوابة
    // بكتير) إلا لو Phase 1 واقع (نافذة 30 ث): ساعتها البوابة
    // هي الفولباك والرسالة متستناش على الفاضي.
    const phase1Down = Date.now() < (phase1DownUntil.get(sessionId) ?? 0);
    const serialInputs = phase1Down
      ? inputs
      : inputs.filter((inp) => {
          const item = q.find((i) => i.queueId === inp.id);
          return !item || !isParallelCandidate(item);
        });
    const picked = pickNext(serialInputs, settledUserIds, doneMessageIds, 0);
    if (!picked.next) return; // الكل محظور على تبعية — استنى
    const item = q.find((i) => i.queueId === picked.next!.id);
    if (!item) return;

    // فاصل الرسائل (يُفحص وقت التشغيل؛ رسائل الترحيب معفاة كما في POST)
    const welcomeLeft = item.uid ? await welcomeRemaining(item.uid).catch(() => 0) : 0;
    if (welcomeLeft <= 0 && item.uid) {
      const iv = checkMessageInterval(item.uid, item.user.plan);
      if (!iv.ok) return; // لسه بدري — الدورة الجاية تعيد الفحص (لا تسجيل عند الرفض)
    }

    item.status = "active";
    item.engine = "gateway";
    item.attempts += 1;
    markQueuedRow(item.queueId, { status: "active", startedAt: new Date() });
    const res = await startTurn({
      user: item.user,
      uid: item.uid,
      cookie: item.cookie,
      sessionId: item.sessionId,
      body: item.body,
      welcomeLeft,
      userMessageId: item.userMessageId ?? null,
    });
    if (res.ok) {
      item.status = "done";
      item.assistantMessageId = res.messageId;
      markQueuedRow(item.queueId, { status: "done", assistantMessageId: res.messageId });
    } else {
      // فشل التشغيل (فوترة/غيره) — نهائي لهذه الرسالة (بلا إعادة
      // تلقائية: إعادة الفوترة المرفوضة حلقة مفرغة)، والطابور يكمل
      // للي بعدها. الخطأ يظهر للعميل عبر GET /chat/queue.
      item.status = "failed";
      item.engine = undefined;
      const body = res.body as { error?: { message?: string } } | undefined;
      item.lastError = body?.error?.message ?? `dispatch-failed:${res.status}`;
      markQueuedRow(item.queueId, { status: "failed", error: item.lastError });
    }
  } finally {
    pumping.delete(sessionId);
  }
}

export function ensurePump(sessionId: string): void {
  // REWORK C2 (2026-11-15): sweep stale rows once per process, at the
  // first ensurePump call — before any pump work for this session.
  // (Second trigger: route.ts POST calls ensureStaleSweep() on the
  // first authenticated request after boot, so the sweep also runs when
  // the first post-restart message takes the direct path and never
  // starts a pump. Both call the same once-only sweep.)
  void sweepStaleQueuedRows();
  if (pumps.has(sessionId)) return;
  const timer = setInterval(() => {
    void pumpTick(sessionId);
  }, PUMP_INTERVAL_MS);
  // لا تمنع إيقاف العملية (الطابور في الذاكرة أصلًا — انظر الحدود أعلاه)
  if (typeof timer === "object" && timer !== null && "unref" in timer) {
    (timer as unknown as { unref: () => void }).unref();
  }
  pumps.set(sessionId, timer);
  void pumpTick(sessionId);
}

/**
 * REWORK C2 (2026-11-15) — public trigger for the once-per-process stale
 * sweep: route.ts POST calls this on the first authenticated request
 * after boot (the direct path never starts a pump, so ensurePump alone
 * would not cover it). No-op after the first call (flag inside
 * sweepStaleQueuedRows); best-effort, never blocks the request.
 */
export function ensureStaleSweep(): void {
  void sweepStaleQueuedRows();
}

/**
 * REWORK C2 (2026-11-15) — كنس صفوف QueuedTurn اليتيمة: أي صف لسه
 * `queued`/`active` في DB ومش موجود في طابور الذاكرة بتاع العملية دي
 * فهو من عملية سابقة ماتت (إعادة تشغيل / عطل / deploy) — الدور ده
 * عمره ما هيشتغل لأن الكوكي (اعتماد التشغيل) مبيتحفظش في DB عمدًا،
 * فالصف بيتعلّم `failed` بخطأ صادق وصف رسالة المستخدم بيتعلّم
 * `cancelled`، عشان العميل ميعرضش شارة "في الانتظار" دائمة لرسالة
 * مفيش وراها طابور حيّ. مرة واحدة لكل عملية (flag)؛ best-effort:
 * أي فشل في DB (منها غياب جدول QueuedTurn قبل تطبيق الـmigration)
 * مبيوقفش المضخة. ترتيب القراءتين مقصود: findMany أولًا ثم لقطة
 * الـids الحيّة — فأي رسالة اتحفظت واتدخلت الذاكرة قبل اللقطة
 * بتتستثنى، وأي رسالة اتحفظت بعدها مكانتش في نتيجة findMany أصلًا.
 *
 * TRACK-G (2026-11-18) — كنس صفوف المستخدم اليتيمة: صف رسالة مستخدم
 * بـ`queued` بلا صف QueuedTurn يشاور عليه (المسار بيحفظ صف المستخدم
 * أولًا ثم صف الطابور — عطل/فشل بين الخطوتين يسيب الصف يتيمًا) لا
 * يراه الكنس أعلاه إطلاقًا، فيفضل "في الانتظار" للأبد (مثبت حيًا: 4
 * صفوف من 15 نوفمبر، بلا أي صف طابور). يُكنس هنا بشرط العمر (15
 * دقيقة — فلا يتأثر إدخال جارٍ في عملية تانية) + غياب صف الطابور +
 * غياب عنصر حي في الذاكرة.
 */
let staleSweepDone = false;
async function sweepStaleQueuedRows(): Promise<void> {
  if (staleSweepDone) return;
  staleSweepDone = true;
  const STALE_ERROR = "انتهت الجلسة قبل بدء الرد — أعد إرسال الرسالة";
  // TRACK-G: orphaned `queued` user rows are only swept when older
  // than this — a concurrent enqueue in another process is seconds
  // old at most (user row first, QueuedTurn row right after).
  const ORPHAN_AGE_MS = 15 * 60 * 1000;
  try {
    const stale = await db.queuedTurn.findMany({
      where: { status: { in: ["queued", "active"] } },
      select: { id: true, userMessageId: true },
    });
    // لقطة الـids الحيّة بعد قراءة DB (انظر التعليق أعلاه).
    const liveIds = new Set<string>();
    for (const q of queues.values()) {
      for (const item of q) liveIds.add(item.queueId);
    }
    let swept = 0;
    for (const row of stale) {
      if (liveIds.has(row.id)) continue;
      await db.queuedTurn
        .update({ where: { id: row.id }, data: { status: "failed", error: STALE_ERROR } })
        .catch(() => undefined);
      if (row.userMessageId) {
        await db.message
          .updateMany({ where: { id: row.userMessageId, status: "queued" }, data: { status: "cancelled" } })
          .catch(() => undefined);
      }
      swept++;
    }
    // TRACK-G: orphaned `queued` user rows (no QueuedTurn row at all).
    // Date comparison happens in JS (createdAt is a ms-epoch value in
    // this DB, not a Prisma DateTime) — fetch the small `queued` set
    // and filter by age locally.
    const orphanCandidates = await db.message
      .findMany({
        where: { role: "user", status: "queued" },
        select: { id: true, createdAt: true },
      })
      .catch(() => [] as { id: string; createdAt: Date }[]);
    if (orphanCandidates.length) {
      const cutoff = Date.now() - ORPHAN_AGE_MS;
      const old = orphanCandidates.filter((r) => r.createdAt.getTime() < cutoff);
      if (old.length) {
        const liveUserIds = new Set<string>();
        for (const q of queues.values()) {
          for (const item of q) if (item.userMessageId) liveUserIds.add(item.userMessageId);
        }
        const referenced = new Set(
          (
            await db.queuedTurn
              .findMany({
                where: { userMessageId: { in: old.map((r) => r.id) } },
                select: { userMessageId: true },
              })
              .catch(() => [] as { userMessageId: string | null }[])
          )
            .map((r) => r.userMessageId)
            .filter((v): v is string => typeof v === "string" && !!v),
        );
        for (const row of old) {
          if (liveUserIds.has(row.id) || referenced.has(row.id)) continue;
          await db.message
            .update({ where: { id: row.id }, data: { status: "cancelled" } })
            .catch(() => undefined);
          swept++;
        }
      }
    }
    if (swept > 0) console.warn(`[mmwait] stale-queue sweep: ${swept} row(s) marked failed`);
  } catch {
    // best-effort: never block the pump (incl. QueuedTurn table absent)
  }
}
