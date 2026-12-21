// ═══════════════════════════════════════════════════════════════════
// محرك المهام المجدولة (أمر المالك نقطة ٤) — تنفيذ حقيقي معزول بالمستخدم:
//   Create → Schedule (interval/daily/weekly/monthly) → Tick →
//   runTurn حقيقي (وكيل كامل بأدواته) → الناتج بيتحفظ في الداتابيز
//   ويرتبط بالمستخدم — User A ميريش/مشغل مهام User B أبدًا.
// المحرك بيشتغل من instrumentation.ts (heartbeat كل ٣٠ ثانية).
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import { settleUsage } from "./credits";
// LAST100 — coded error classes for settlement + in-memory latency.
// settleUsage's signature is unchanged (no billing-semantics change).
import { parseTurnErrorCode } from "./turn-error";
import { consumeTurnLatency } from "./turn-timing";
// WORKER-C (last200 §10 item 4) — billing latency fallback from the
// persisted row timing (measurement only, no billing-semantics change).
import { latencyFromRow } from "./cancel-reason";
import {
  SCHEDULED_ENGINE,
  scheduledClaimWhere,
  scheduledTaskFilesKey,
  scheduledTaskRunKey,
  parseScheduledTaskFiles,
  parseScheduledTaskRun,
  resolveScheduledExecutionContext,
  lateRunTaskUpdate,
  formatScheduledTurnFailure,
  type StoredScheduledFiles,
} from "./scheduled-context";

export interface ScheduleSpec {
  kind: "once" | "interval" | "daily" | "weekly" | "monthly";
  intervalMinutes?: number;
  atTime?: string | null; // "HH:MM"
  atDays?: string | null; // weekly: "0,1,2" (Sun=0) · monthly: "1,15"
}

/** حساب التشغيل القادم من الآن (أو من نقطة بداية) */
export function computeNextRun(spec: ScheduleSpec, from = new Date()): Date | null {
  const d = new Date(from);
  switch (spec.kind) {
    // V34 — نوع «مرة واحدة»: التذكير الواحد («فكّرني بعد ١٠ دقايق»/
    // «نبهيني بكرة ٩ص») مش بيتكرر — أول تشغيل وبس، وبعده المهمة
    // بتتقفل (enabled=false) من executeScheduledTask.
    // intervalMinutes هنا = تأخير بالدقايق من الآن · atTime = وقت مطلق.
    case "once": {
      if (spec.atTime) {
        const [h, m] = parseAtTime(spec.atTime);
        const next = new Date(d);
        next.setHours(h, m, 0, 0);
        if (next <= d) next.setDate(next.getDate() + 1);
        return next;
      }
      const delayMin = Math.max(1, Math.min(Number(spec.intervalMinutes) || 5, 60 * 24 * 30));
      d.setMinutes(d.getMinutes() + delayMin, 0, 0);
      return d;
    }
    case "interval": {
      const mins = Math.max(1, Math.min(Number(spec.intervalMinutes) || 60, 60 * 24 * 30));
      d.setMinutes(d.getMinutes() + mins, 0, 0);
      return d;
    }
    case "daily": {
      const [h, m] = parseAtTime(spec.atTime);
      const next = new Date(d);
      next.setHours(h, m, 0, 0);
      if (next <= d) next.setDate(next.getDate() + 1);
      return next;
    }
    case "weekly": {
      const days = parseDays(spec.atDays, 0, 6);
      const [h, m] = parseAtTime(spec.atTime);
      for (let i = 0; i <= 8; i++) {
        const cand = new Date(d);
        cand.setDate(cand.getDate() + i);
        cand.setHours(h, m, 0, 0);
        if (cand > d && days.includes(cand.getDay())) return cand;
      }
      return null;
    }
    case "monthly": {
      const days = parseDays(spec.atDays, 1, 31);
      const [h, m] = parseAtTime(spec.atTime);
      for (let i = 0; i <= 62; i++) {
        const cand = new Date(d);
        cand.setDate(cand.getDate() + i);
        cand.setHours(h, m, 0, 0);
        if (cand > d && days.includes(cand.getDate())) return cand;
      }
      return null;
    }
    default:
      return null;
  }
}

function parseAtTime(atTime?: string | null): [number, number] {
  const m = String(atTime ?? "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return [9, 0];
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const mm = Math.min(59, Math.max(0, Number(m[2])));
  return [h, mm];
}

function parseDays(s: string | null | undefined, min: number, max: number): number[] {
  const set = String(s ?? "")
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isFinite(n) && n >= min && n <= max);
  return set.length ? Array.from(new Set(set)) : [min];
}

/** مواصفة الجدولة من صف الداتابيز */
export function specOf(t: {
  scheduleKind: string;
  intervalMinutes: number;
  atTime: string | null;
  atDays: string | null;
}): ScheduleSpec {
  return {
    kind: (["once", "interval", "daily", "weekly", "monthly"].includes(t.scheduleKind)
      ? t.scheduleKind
      : "interval") as ScheduleSpec["kind"],
    intervalMinutes: t.intervalMinutes,
    atTime: t.atTime,
    atDays: t.atDays,
  };
}

/** V34 — مهمة «مرة واحدة» بعد أول تشغيل بتنتهي (مش تتكرر أبدًا) */
function nextRunAfterCompletion(task: { scheduleKind: string; intervalMinutes: number; atTime: string | null; atDays: string | null }): {
  nextRunAt: Date | null;
  enabled: boolean;
} {
  const spec = specOf(task);
  if (spec.kind === "once") return { nextRunAt: null, enabled: false };
  return { nextRunAt: computeNextRun(spec), enabled: true };
}

// ─── هوية تنفيذ المهام المجدولة + تتبّع التشغيلة (PROMPT3-FINAL) ────
// واجهة DB مصغّرة — ثقب اختبار: كود الإنتاج يمرّر db الحقيقي،
// والاختبارات تمرّر بديلًا وهميًا بنفس الشكل (بلا Prisma حي).
export interface ScheduledDbLike {
  scheduledTask: {
    updateMany: (args: { where: unknown; data: unknown }) => Promise<{ count: number }>;
    update: (args: { where: unknown; data: unknown }) => Promise<unknown>;
    findMany: (args: { where?: unknown; take?: number; orderBy?: unknown }) => Promise<Array<{ id: string; lastStatus?: string | null }>>;
  };
  message: {
    findUnique: (args: { where: unknown }) => Promise<{ id: string; status: string | null; content: string | null; error?: string | null } | null>;
  };
  setting: {
    findUnique: (args: { where: unknown }) => Promise<{ value: string } | null>;
    upsert: (args: { where: unknown; update: unknown; create: unknown }) => Promise<unknown>;
    delete: (args: { where: unknown }) => Promise<unknown>;
  };
}

/**
 * المطالبة الذرية بالتشغيلة: UPDATE واحد بشرط «ليست running»
 * (NULL-aware). يرجع true فقط للمطالب الوحيد — تشغيلان متزامنان
 * لنفس المهمة (tick + Run-Now، أو tick مزدوج) لا ينتجان دورين:
 * الثاني يرى count=0 ويرجع «شغالة أصلًا» بلا runTurn وبلا فوترة.
 * بيان واحد في SQL = ذري (قفل كاتب SQLite)، لا قراءة-ثم-كتابة.
 * ملاحظة: lastRunAt تُختم هنا (بدء التشغيلة) — قبل ذلك كانت
 * تُختم عند الاكتمال فقط، فشفاء الـtick بعد 10 دقائق كان يقلب
 * تشغيلة جديدة لتوّها إلى failed لأن lastRunAt القديمة مرّ عليها
 * أكثر من 10 دقائق (سباق شفاء). الآن ساعة اليتيم تبدأ من المطالبة.
 */
export async function claimScheduledTaskRun(
  dbLike: ScheduledDbLike,
  taskId: string
): Promise<boolean> {
  const r = await dbLike.scheduledTask.updateMany({
    where: scheduledClaimWhere(taskId),
    data: { lastStatus: "running", lastRunAt: new Date() },
  });
  return r.count > 0;
}

/** قراءة اختيار الملفات المحفوظ للمهمة (Setting — بلا ترحيل مخطط). */
export async function loadScheduledTaskFiles(
  dbLike: ScheduledDbLike,
  taskId: string
): Promise<StoredScheduledFiles | null> {
  const row = await dbLike.setting
    .findUnique({ where: { key: scheduledTaskFilesKey(taskId) } })
    .catch(() => null);
  if (!row) return null;
  return parseScheduledTaskFiles(row.value);
}

/** حفظ اختيار ملفات المهمة بعد التحقق من الملكية في مسار الـAPI. */
export async function saveScheduledTaskFiles(
  dbLike: ScheduledDbLike,
  taskId: string,
  ownerUserId: string,
  fileIds: string[]
): Promise<void> {
  await dbLike.setting.upsert({
    where: { key: scheduledTaskFilesKey(taskId) },
    update: { value: JSON.stringify({ ownerUserId, fileIds }) },
    create: { key: scheduledTaskFilesKey(taskId), value: JSON.stringify({ ownerUserId, fileIds }) },
  });
}

/** مسح اختيار ملفات المهمة (عند حذفها أو إفراغ الاختيار). */
export async function clearScheduledTaskFiles(dbLike: ScheduledDbLike, taskId: string): Promise<void> {
  await dbLike.setting.delete({ where: { key: scheduledTaskFilesKey(taskId) } }).catch(() => undefined);
}

/** تتبّع التشغيلة الجارية: messageId الدور — لاسترداد النبضة التالية. */
async function trackScheduledRun(dbLike: ScheduledDbLike, taskId: string, messageId: string): Promise<void> {
  await dbLike.setting
    .upsert({
      where: { key: scheduledTaskRunKey(taskId) },
      update: { value: JSON.stringify({ messageId }) },
      create: { key: scheduledTaskRunKey(taskId), value: JSON.stringify({ messageId }) },
    })
    .catch(() => undefined);
}

async function clearScheduledRun(dbLike: ScheduledDbLike, taskId: string): Promise<void> {
  await dbLike.setting.delete({ where: { key: scheduledTaskRunKey(taskId) } }).catch(() => undefined);
}

/**
 * استرداد التشغيلات المتأخرة الاكتمال (callback النبضة التالية):
 * أي مهمة lastStatus=running ولها تتبّع تشغيلة، ورسالة دورها وصلت
 * حالة نهائية (done/failed/cancelled) بعد مهلة الـ240 ثانية، يُحدَّث
 * صفها فورًا (ok/failed + عدّاد) بدل بقائها running حتى شفاء
 * الـ10 دقائق الذي كان يقلبها failed ظلمًا. لا يمسّ nextRunAt/
 * enabled (فرع الـ240 ثانية حسبهما)، ولا يمسّ الفوترة (sweep
 * الاستخدام يسوّيها من حالة الرسالة نفسها). يرجع عدد الصفوف المحدَّثة.
 * مهام running بلا تتبّع (من قبل هذا التغيير) تُترك لشفاء الـ10 دقائق.
 */
export async function reconcileLateScheduledRuns(
  dbLike: ScheduledDbLike = db as unknown as ScheduledDbLike
): Promise<number> {
  let settled = 0;
  let running: Array<{ id: string }>;
  try {
    running = await dbLike.scheduledTask.findMany({ where: { lastStatus: "running" }, take: 50 });
  } catch {
    return 0;
  }
  for (const t of running) {
    try {
      const trackRow = await dbLike.setting
        .findUnique({ where: { key: scheduledTaskRunKey(t.id) } })
        .catch(() => null);
      if (!trackRow) continue; // بلا تتبّع — ليست تشغيلة من هذا المسار
      const tracked = parseScheduledTaskRun(trackRow.value);
      if (!tracked) {
        await clearScheduledRun(dbLike, t.id);
        continue;
      }
      const msg = await dbLike.message.findUnique({ where: { id: tracked.messageId } }).catch(() => null);
      if (!msg) continue; // الرسالة لسه مش موجودة/اتمسحت — النبضة الجاية
      const update = lateRunTaskUpdate(msg);
      if (!update) continue; // لسه شغالة فعلًا — استنى
      const r = await dbLike.scheduledTask.updateMany({
        where: { id: t.id, lastStatus: "running" },
        data: update,
      });
      if (r.count > 0) {
        settled++;
        await clearScheduledRun(dbLike, t.id);
        console.log(`[scheduler] task ${t.id}: late turn settled as ${update.lastStatus} (reconciled next tick)`);
      } else {
        // سباق: شفاء آخر قلبها قبله — التتبّع عفا عليه
        await clearScheduledRun(dbLike, t.id);
      }
    } catch {
      // مهمة واحدة تفشل مش بتوقف الباقي — النبضة الجاية تعيد
    }
  }
  return settled;
}

// ─── تنفيذ مهمة (وكيل حقيقي — runTurn الكامل بأدواته) ─────────────
export async function executeScheduledTask(taskId: string): Promise<{ ok: boolean; messageId?: string; error?: string; running?: boolean; alreadyRunning?: boolean }> {
  const task = await db.scheduledTask.findUnique({ where: { id: taskId } });
  if (!task) return { ok: false, error: "المهمة غير موجودة" };
  // المطالبة الذرية أولًا — قبل أي فوترة أو كتابة: الثاني يرجع بلا تنفيذ
  // (أخطاء DB في المطالبة لا تُترجم «شغالة أصلًا» — تُرمى كما هي،
  //  كما كان فشل تحديث الحالة قبل ذلك؛ فقط count=0 يعني تشغيلًا قائمًا.)
  const claimed = await claimScheduledTaskRun(db as unknown as ScheduledDbLike, task.id);
  if (!claimed) {
    return { ok: false, running: true, alreadyRunning: true, error: "المهمة شغالة أصلًا — التشغيل المتزامن التاني اترفض بلا تكرار" };
  }
  // هوية التنفيذ: مالك المهمة من صفها + اختيارها المحفوظ — لا كوكي،
  // لا هوية افتراضية، لا بديل. أي فشل هنا = فشل صادق، لا تنفيذ مجهول.
  const storedFiles = await loadScheduledTaskFiles(db as unknown as ScheduledDbLike, task.id).catch(() => null);
  const resolved = resolveScheduledExecutionContext(task, storedFiles);
  if (!resolved.ok) {
    await db.scheduledTask.update({
      where: { id: task.id },
      data: { lastRunAt: new Date(), lastStatus: "failed", lastResult: resolved.error, failCount: { increment: 1 } },
    }).catch(() => undefined);
    return { ok: false, error: resolved.error };
  }
  const ctx = resolved.ctx;
  for (const w of ctx.warnings) console.warn(`[scheduler] task ${task.id}: ${w}`);
  // BILLING-INTEGRITY FIX (2026-11-04) — daily+bank pre-check for scheduled
  // runs (previously only a scheduledRuns COUNT cap gated them, then
  // runTurn ran with no token-budget check). Placed BEFORE the run-count
  // consume below so a budget-blocked run consumes no run-count either.
  // Welcome/bank-rollover preserved. NOTE: scheduled runs carry no role
  // (background, no cookie), so the admin exemption cannot be applied
  // here — an admin-owned scheduled task is budget-gated too; chat/bot/
  // room admin exemption is unchanged. A budget-blocked run is recorded
  // failed WITHOUT nextRunAfterCompletion, so a one-time task is NOT
  // marked done by a budget block — it may retry after the budget resets.
  {
    const { resolveUserPlanId } = await import("./plan-quota");
    const { checkDailyBudgetGate } = await import("./budget-gate");
    const ownerPlan = await resolveUserPlanId(ctx.ownerUserId).catch(() => "free" as const);
    const gate = await checkDailyBudgetGate(ctx.ownerUserId, ownerPlan, null);
    if (!gate.ok) {
      await db.scheduledTask.update({
        where: { id: task.id },
        data: { lastRunAt: new Date(), lastStatus: "failed", lastResult: gate.messageAr, failCount: { increment: 1 } },
      }).catch(() => undefined);
      return { ok: false, error: gate.messageAr };
    }
  }
  // V32 — تسجيل الفوترة للتشغيلة المجدولة: قبل كده التشغيلات المجدولة
  // كانت بتعدي بلا أي صف استخدام (فجوة محاسبية). الآن: صف CreditUsage
  // بيتسجل بنفس فعل الشات/الشغل — بلا كوكي (جلسة خلفية) → حصة المنصة
  // غير قابلة للخصم عبر REST فبتتسجل quotaCharged=0 بصدق (نفس سياسة
  // fail-open الموثقة) والعدّ المحلي/التسوية بيكملوا طبيعي.
  // PLANS: سقف تنفيذات المهام المجدولة اليومي (5/20/60/200) — قبل
  // أي تنفيذ. الفشل هنا = التشغيلة لا تنفذ ولا تحسب (fail-closed)،
  // وتتسجل فشلًا بالسبب الصادق. ملاحظة: التشغيلة تستهلك أيضًا وحدة
  // شات/شغل من reserveToolUsage أدناه (سقفان لفعل واحد — كالمستندات
  // في الشات). باقة المالك من مخزن التعيين (Setting) وإلا free.
  {
    const { resolveUserPlanId, checkPlanQuota, consumePlanQuota } = await import("./plan-quota");
    const ownerPlan = await resolveUserPlanId(ctx.ownerUserId).catch(() => "free" as const);
    const runChk = await checkPlanQuota(ctx.ownerUserId, ownerPlan, "scheduledRuns", 1);
    if (runChk.unavailable || !runChk.allowed) {
      const msg = runChk.unavailable
        ? "مرفوضة: خدمة الحصص غير متاحة — التشغيلة أُجّلت ولم تنفذ بلا عدّاد"
        : `مرفوضة من سقف التنفيذات اليومي: ${runChk.messageAr ?? ""}`;
      await db.scheduledTask.update({
        where: { id: task.id },
        data: { lastRunAt: new Date(), lastStatus: "failed", lastResult: msg, failCount: { increment: 1 } },
      }).catch(() => undefined);
      return { ok: false, error: msg };
    }
    const runOk = await consumePlanQuota(ctx.ownerUserId, "scheduledRuns", 1).then(() => true).catch(() => false);
    if (!runOk) {
      await db.scheduledTask.update({
        where: { id: task.id },
        data: { lastRunAt: new Date(), lastStatus: "failed", lastResult: "مرفوضة: خدمة الحصص غير متاحة — التشغيلة أُجّلت ولم تنفذ بلا عدّاد", failCount: { increment: 1 } },
      }).catch(() => undefined);
      return { ok: false, error: "خدمة الحصص غير متاحة" };
    }
  }
  const { reserveToolUsage, settleUsage } = await import("./credits");
  const schedReserve = await reserveToolUsage({
    user: { userId: ctx.ownerUserId },
    action: task.mode === "work" ? "work" : "chat",
    n: 1,
    refId: taskId,
  }).catch(() => null);
  if (schedReserve && !schedReserve.ok) {
    // رفض حقيقي (باقة/حصة محلية) — التشغيلة تتقف فشل بالسبب الصادق
    await db.scheduledTask.update({
      where: { id: task.id },
      data: {
        lastRunAt: new Date(),
        lastStatus: "failed",
        lastResult: `مرفوضة من الفوترة: ${schedReserve.messageAr ?? schedReserve.errorType ?? "غير معروف"}`,
        failCount: { increment: 1 },
        // V34: مهمة «مرة واحدة» مرفوضة من الفوترة = خلاص خلصت محاولتها
        ...nextRunAfterCompletion(task),
      },
    }).catch(() => undefined);
    return { ok: false, error: schedReserve.messageAr ?? "billing denied" };
  }
  try {
    // جلسة مخصوصة للمهمة (بتفضل موجودة بسجلها الكامل) — ملكية المستخدم
    // حارس ملكية الجلسة: جلسة موجودة بمالك آخر (أو بلا مالك) لا يُنفَّذ
    // فيها أبدًا — فشل صادق بدل تنفيذ في سياق مستخدم آخر.
    let session = await db.chatSession.findFirst({
      where: { id: task.id }, // sessionId = taskId لسهولة التتبع
    });
    if (session && session.userId !== ctx.ownerUserId) {
      const why = `جلسة المهمة مملوكة لهوية مختلفة عن مالك المهمة — التنفيذ مرفوض (لا تنفيذ في سياق مستخدم آخر)`;
      await db.scheduledTask.update({
        where: { id: task.id },
        data: { lastRunAt: new Date(), lastStatus: "failed", lastResult: why, failCount: { increment: 1 }, ...nextRunAfterCompletion(task) },
      }).catch(() => undefined);
      return { ok: false, error: why };
    }
    if (!session) {
      session = await db.chatSession.create({
        data: {
          id: task.id,
          title: `⏰ ${task.name}`,
          mode: task.mode === "work" ? "work" : "chat",
          userId: ctx.ownerUserId,
        },
      });
    }
    // PROMPT3-FINAL — المحرك معلن في كل تشغيل (لا رجوع صامت):
    // المهام المجدولة تنفذ على المحرك المحلي الكامل السياق بهوية
    // مالك المهمة (userId من صف المهمة + ملفاته المختارة المحفوظة
    // + ذاكرته عبر المحرك المحلي) — Hermes غير مستخدم هنا عمدًا
    // لأنه يتطلب كوكي جلسة المستخدم، ولا كوكي في تشغيل خلفي،
    // وتمرير كوكي آخر يعني تنفيذًا بهوية غير المالك (مرفوض).
    // (تحذير PROMPT3-P3 القديم استُبدل بهذا السجل الصريح الدائم.)
    console.log(
      `[scheduler] task ${task.id}: engine=${SCHEDULED_ENGINE} owner-run (no browser cookie; Hermes deliberately not used for scheduled runs) files=${ctx.fileIds.length}`
    );
    const { runTurn } = await import("./engine");
    const messageId = await runTurn({
      sessionId: session.id,
      userText: task.prompt,
      mode: task.mode === "work" ? "work" : "chat",
      userId: ctx.ownerUserId,
      // هوية أدوات/فوترة الدور = مالك المهمة صراحةً (لا كوكي، لا بديل)
      user: { userId: ctx.ownerUserId },
      ...(ctx.fileIds.length ? { fileIds: ctx.fileIds } : {}),
    });
    // تتبّع التشغيلة للنبضة التالية (قبل الانتظار — لو مات المنفذ
    // أثناء الانتظار، الـreconcile يلاقي messageId ويحدّث الصف).
    await trackScheduledRun(db as unknown as ScheduledDbLike, task.id, messageId);
    // انتظار نتيجة الدور (بحد أقصى) — الناتج بيتحفظ في الرسالة
    // V30: حالة waiting = الدور لسه شغال بجد (استكمال تلقائي مجدول) —
    // مش بنعتبرها نهاية، بنستنى زي streaming بالظبط.
    const deadline = Date.now() + 240_000;
    let content = "";
    // POST-LIVEFIX3 — حقل الخطأ المخزّن على الرسالة (Message.error):
    // كان يُتجاهل تمامًا هنا، فأي دور يفشل بمحتوى فارغ كان يُسجَّل
    // «(فشل بدون ناتج)» بلا أي تفاصيل — وهو ما حدث حيًا في اختبار
    // LIVE-FIX-3 (lastStatus=failed بلا تفاصيل في السجل). الآن
    // يُقرأ الخطأ ويُمرَّر إلى lastResult وسجل الخادم واستجابة Run-Now.
    let turnError = "";
    let status = "running";
    while (Date.now() < deadline) {
      const msg = await db.message.findUnique({ where: { id: messageId } });
      if (msg && msg.status !== "streaming" && msg.status !== "waiting") {
        // PROMPT3-FINAL: cancelled حالة نهائية غير ناجحة (قبل ذلك كانت
        // تُترجم ok لأن الشرط كان failed فقط) — لا نجاح زائف للإلغاء.
        status = msg.status === "failed" || msg.status === "cancelled" ? "failed" : "ok";
        content = (msg.content ?? "").slice(0, 4000);
        turnError = (msg.error ?? "").slice(0, 500);
        break;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (status === "running") {
      // PROMPT3-P2: لسه شغال في الخلفية — ممنوع إعلان نجاح لمجرد انتهاء
      // مهلة الانتظار (٢٤٠ ثانية). الحالة الصادقة هي "running" بلا عدّ
      // اكتمال. PROMPT3-FINAL: التتبّع المحفوظ أعلاه يجعل النبضة
      // التالية (reconcileLateScheduledRuns) تحدّث الصف فور اكتمال
      // الدور المتأخر — لم يعد الصف عالقًا حتى شفاء الـ10 دقائق.
      // صف الاستخدام بيتفضل executed — التسوية النهائية من حالة الرسالة
      // في الـsweep (refId = الرسالة المساعدة نفسها)
      await db.scheduledTask.update({
        where: { id: task.id },
        data: {
          lastRunAt: new Date(),
          lastStatus: "running",
          lastResult: "(لسه شغالة في الخلفية بعد مهلة الانتظار — الناتج بيتسجل في جلسة المهمة، والحالة دي مش نجاح · المحرك: local)",
          ...nextRunAfterCompletion(task),
        },
      });
      if (schedReserve?.usageId && messageId) {
        await db.creditUsage
          .update({ where: { id: schedReserve.usageId }, data: { messageId } })
          .catch(() => undefined);
      }
      // ok:false + running:true: «لسه شغالة» ليست نجاحًا ولا فشلًا —
      // مستدعي Run-Now يعرضها كذلك (انظر [id]/route.ts).
      return { ok: false, running: true, messageId };
    }
    // V32 — تسوية صف التشغيلة من نتيجتها الفعلية (نجح/فشل)
    // LAST100 — latency from the turn's own finished wall time when
    // this process recorded it; null otherwise (never invented).
    if (schedReserve?.usageId) {
      await settleUsage(schedReserve.usageId, status === "ok" ? "succeeded" : "failed", {
        errorClass: status === "failed" ? "scheduled_run_failed" : undefined,
        latencyMs: consumeTurnLatency(messageId) ?? undefined,
      }).catch(() => undefined);
    }
    // التشغيلة انتهت هنا — امسح تتبّعها (لا reconcile بعد اكتمال مباشر)
    await clearScheduledRun(db as unknown as ScheduledDbLike, task.id);
    // POST-LIVEFIX3 — نتيجة الفشل تحمل الخطأ الحقيقي (أو مرحلة
    // ومعرّف الرسالة عند غيابه)، لا عبارة «(فشل بدون ناتج)» العارية.
    const failureText =
      status === "failed"
        ? formatScheduledTurnFailure({ content, error: turnError, messageId, stage: "نتيجة الدور" })
        : "";
    if (status === "failed") {
      console.error(
        `[scheduler] task ${task.id}: turn failed stage=turn-result messageId=${messageId} messageStatus=failed storedError=${turnError || "none"}`,
      );
    }
    await db.scheduledTask.update({
      where: { id: task.id },
      data: {
        lastRunAt: new Date(),
        lastStatus: status,
        lastResult: status === "ok" ? content || "(تم التنفيذ)" : failureText,
        runCount: status === "ok" ? { increment: 1 } : undefined,
        failCount: status === "failed" ? { increment: 1 } : undefined,
        ...nextRunAfterCompletion(task),
      },
    });
    return { ok: status === "ok", messageId, error: status === "failed" ? failureText : undefined };
  } catch (err) {
    const msg = (err as Error).message?.slice(0, 300) ?? "خطأ غير معروف";
    if (schedReserve?.usageId) {
      await settleUsage(schedReserve.usageId, "failed", { errorClass: "scheduled_run_error" }).catch(() => undefined);
    }
    await clearScheduledRun(db as unknown as ScheduledDbLike, task.id);
    await db.scheduledTask.update({
      where: { id: task.id },
      data: {
        lastRunAt: new Date(),
        lastStatus: "failed",
        lastResult: `فشل: ${msg} (مرحلة: تنفيذ الدور/انتظاره)`,
        failCount: { increment: 1 },
        ...nextRunAfterCompletion(task),
      },
    }).catch(() => undefined);
    return { ok: false, error: msg };
  }
}

// ─── FIX-C2 — تسوية صفوف الاستخدام المرجعية (sweep) ────────────────
// صفوف CreditUsage في حالة executed اللي وراها مرجع تنفيذ
// (messageId = رسالة مساعدة/مهمة) بتتقفل من حالة المصدر الحقيقي:
//   • رسالة: null/"done" = اكتملت → succeeded · "failed" → failed ·
//     "cancelled" → failed بـerrorClass=cancelled (إغلاق صادق —
//     الدور اتلغى ومش هيتقدم) · streaming/waiting/resumed/created =
//     لسه شغالة → تفضل للنبضة الجاية.
//   • مهمة (id أو swarmTaskId): done → succeeded · failed → failed ·
//     cancelled → failed بـcancelled · running → تفضل.
//   • مرجع ضايز (لا رسالة ولا مهمة) بعد ساعة → failed بـorphan
//     (إغلاق صادق للمراجعة/الاسترداد اليدوي — قبلها ممكن يكون سباق
//     إنشاء بين صف الاستخدام والكيان).
// الفشل الداخلي عمره ما بيترمي بره الدالة — النبضة بتكمل دايمًا.
export async function settleBillableUsageSweep(): Promise<number> {
  let settled = 0;
  try {
    // الصفوف الأقدم من ٣٠ ثانية بس — ندي المهمة/الرسالة وقت تنشأ
    // وتخلص (السندبوكس بيحل المهمة بعد ~٢.٥ ثانية بس الإنتاج أطول).
    const cutoff = new Date(Date.now() - 30_000);
    const rows = await db.creditUsage.findMany({
      where: {
        status: "executed",
        messageId: { not: null },
        settledAt: null,
        createdAt: { lt: cutoff },
      },
      take: 100,
      orderBy: { createdAt: "asc" },
    });
    for (const row of rows) {
      const ref = row.messageId;
      if (!ref) continue;
      try {
        // (١) مرجع رسالة؟ — الحالة من الرسالة نفسها
        const msg = await db.message.findUnique({ where: { id: ref } });
        if (msg) {
          // LAST100 — (a) latency: the finished wall time recorded by
          // the turn itself, consumed here (null when the turn ran in
          // another process lifetime — never sweep-delay). (b) the
          // single "message_failed" errorClass is replaced by the
          // coded class from Message.error when present, so the next
          // analysis can split failures by class instead of hitting
          // one bucket again; uncoded pre-fix rows keep message_failed.
          // WORKER-C — latency fallback: the in-process timing entry
          // first; the row's persisted responseMs / completedAt−createdAt
          // second (covers process restarts); NULL only when neither
          // exists — never a sweep-delay estimate. The cast reads the
          // new columns through the pre-regen client type; after
          // `prisma generate` in the deploy unit it is a plain read.
          const rowTiming = latencyFromRow(msg as unknown as {
            responseMs?: number | null;
            completedAt?: Date | null;
            createdAt?: Date | null;
          });
          const latencyMs = consumeTurnLatency(ref) ?? rowTiming ?? undefined;
          if (msg.status === null || msg.status === "done" || msg.status === "") {
            await settleUsage(row.id, "succeeded", { latencyMs });
            settled++;
          } else if (msg.status === "failed") {
            const code = parseTurnErrorCode(msg.error);
            await settleUsage(row.id, "failed", { errorClass: code?.cls ?? "message_failed", latencyMs });
            settled++;
          } else if (msg.status === "cancelled") {
            await settleUsage(row.id, "failed", { errorClass: "cancelled", latencyMs });
            settled++;
          }
          // streaming/waiting/resumed/created → لسه شغالة — استنى
          continue;
        }
        // (٢) مرجع مهمة؟ (id الداتابيز أو swarmTaskId من محرك الإنتاج)
        const task = await db.task.findFirst({
          where: { OR: [{ id: ref }, { swarmTaskId: ref }] },
        });
        if (task) {
          if (task.status === "done") {
            await settleUsage(row.id, "succeeded");
            settled++;
          } else if (task.status === "failed") {
            await settleUsage(row.id, "failed", { errorClass: "task_failed" });
            settled++;
          } else if (task.status === "cancelled") {
            await settleUsage(row.id, "failed", { errorClass: "cancelled" });
            settled++;
          }
          // running → لسه شغالة — استنى
          continue;
        }
        // (٣) مرجع ضايز — أمانةً بيتقفل failed بعد ساعة من الإنشاء
        if (Date.now() - row.createdAt.getTime() > 60 * 60_000) {
          await settleUsage(row.id, "failed", { errorClass: "orphan" });
          settled++;
        }
      } catch {
        // صف واحد يفشل مش بيوقف الباقي — الجاية تعيد
      }
    }
  } catch {
    // فشل الاستعلام نفسه — النبضة الجاية تعيد
  }
  return settled;
}

// ─── الـtick: شغّل كل المهام المستحقة (بيعدي على كل المستخدمين —
// كل مهمة بتنفذ بجلسة مالكها — العزل محفوظ) ────────────────────────
export async function schedulerTick(): Promise<{ executed: number; reconciled: number }> {
  // PROMPT3-FINAL — الاسترداد أولًا: تشغيلة اكتملت بعد مهلة الـ240 ثانية
  // يُحدَّث صفها هنا (النبضة التالية) قبل أن يقلبها شفاء الـ10 دقائق
  // إلى failed. الترتيب مقصود: reconcile ثم heal.
  const reconciled = await reconcileLateScheduledRuns().catch(() => 0);
  const now = new Date();
  const due = await db.scheduledTask.findMany({
    where: {
      enabled: true,
      nextRunAt: { lte: now },
      // FIX (P1) — NULL-aware: `not` في Prisma بيتبع منطق SQL ثلاثي القيم،
      // فـ lastStatus: { not: "running" } بيستثني الصفوف اللي lastStatus
      // فيها NULL — وكل مهمة جديدة بتتنشأ lastStatus=null → عمرها ما
      // كانت هتنفذ. صيغة OR بتطابق NULL صراحةً (تحقق الإنتاج: ٠ → ٢ صف).
      OR: [{ lastStatus: null }, { lastStatus: { not: "running" } }],
    },
    take: 10,
  });
  let executed = 0;
  for (const t of due) {
    // fire-and-forget لكل مهمة — مش互相 blocking
    void executeScheduledTask(t.id).catch(() => undefined);
    executed++;
  }
  // شفاء أي running يتيمة (server restart أثناء تنفيذ) — بعد الـreconcile
  // أعلاه، فالمتبقي هنا فعلًا عالق (دوره لم يصل حالة نهائية). تتبّع
  // التشغيلة يُمسح مع الشفاء حتى لا يستردها reconcile لاحقًا خطأً.
  // (سياسة الـ10 دقائق نفسها لم تتغير — دور أطول من 10 دقائق بلا
  // اكتمال ما زال يُحسب failed هنا؛ قيد موثق، لا تغيير صامت.)
  const stale = await db.scheduledTask.findMany({
    where: { lastStatus: "running", lastRunAt: { lt: new Date(Date.now() - 10 * 60_000) } },
    select: { id: true },
  }).catch(() => [] as Array<{ id: string }>);
  await db.scheduledTask.updateMany({
    where: { lastStatus: "running", lastRunAt: { lt: new Date(Date.now() - 10 * 60_000) } },
    data: { lastStatus: "failed", lastResult: "اتقطعت (إعادة تشغيل) — هتترن في الموعد الجاي" },
  }).catch(() => undefined);
  for (const s of stale) {
    await clearScheduledRun(db as unknown as ScheduledDbLike, s.id);
  }

  // V30 — Critical Repair: شفاء الدورات المنتظرة اليتيمة (شات/شغل).
  // لو السيرفر وقع (OOM/crash) بعد دخول رسالة حالة waiting وقبل ما
  // تايمر الاستكمال يولع، الرسالة كانت بتفضل waiting للأبد والسيرفر
  // شغال (الاسترجاع القديم بيشتغل عند الإقلاع بس). النبضة دي بتقطع
  // أي waiting ملوش بفر حي في الذاكرة وتجدول استكماله فورًا.
  // آمنة للتكرار: waiting سليم دايمًا معاه بفر حي → بيتتخطى.
  try {
    const { recoverWaitingTurns } = await import("./engine");
    const healed = await recoverWaitingTurns();
    if (healed > 0) {
      console.log(`[V30-waiting-heal] جدولة استكمال ${healed} دور منتظر يتيم`);
    }
  } catch {
    // فشل الشفاء مش بيوقف النبضة — الجاية هتعيد المحاولة
  }

  // P2 — استرجاع الدورات المقطوعة بإعادة التشغيل (قبل شفاء الـstreaming
  // أدناه — وإلا كان الشفاء يعلّمها failed قبل ما تُستكمل).
  try {
    const { recoverInterruptedTurns } = await import("./turn-recovery");
    const resumedTurns = await recoverInterruptedTurns();
    if (resumedTurns > 0) {
      console.log(`[P2-interrupt-heal] استكمال ${resumedTurns} دور مقطوع بإعادة تشغيل`);
    }
  } catch {
    // فشل الاسترجاع مش بيوقف النبضة — الجاية هتعيد المحاولة
  }

  // V35 (§18): شفاء streaming العالقة دوريًا — كان بيتنادى بس من مسار
  // الشات لما نفس الجلسة تبعت رسالة جديدة؛ جلسات تانية/مستخدم ساب
  // الصفحة كان بيفضل streaming للأبد (سبينر لا نهائي). النبضة كل 30ث
  // بتعلّم أي streaming ملوش بفر حي (أو ساكت >5 دقايق) failed صادقة.
  try {
    const { healStuckStreams } = await import("./turn-recovery");
    const healedStream = await healStuckStreams();
    if (healedStream > 0) {
      console.log(`[V35-stream-heal] اتعالجت ${healedStream} رسالة streaming معلقة`);
    }
  } catch {
    // فشل الشفاء مش بيوقف النبضة — الجاية هتعيد المحاولة
  }

  // SESSION-ERRORS-TIMEOUTS (2026-11-17) - heartbeat-stall alert: the
  // Nov 16 AR timeouts showed a stale gateway heartbeat with no alert.
  // checkGatewayHeartbeatStall logs (throttled, 10 min) when the
  // heartbeat file is missing or older than 120 s; fresh = silent.
  try {
    const { checkGatewayHeartbeatStall } = await import("./turn-recovery");
    await checkGatewayHeartbeatStall();
  } catch {
    // فشل الفحص مش بيوقف النبضة — الجاية هتعيد المحاولة
  }

  // FIX-C2 — تسوية صفوف الاستخدام المرجعية (مصدر الحقيقة: حالة
  // الرسالة/المهمة) — نفس أسلوب الـsweeps التانية فوق
  try {
    const settled = await settleBillableUsageSweep();
    if (settled > 0) {
      console.log(`[FIX-C2-usage-settle] اتقفلت ${settled} صف استخدام`);
    }
  } catch {
    // فشل التسوية مش بيوقف النبضة — الجاية هتعيد المحاولة
  }
  return { executed, reconciled };
}

// ─── heartbeat: بيتقعد مرة واحدة من instrumentation.ts ────────────
let started = false;
export function startSchedulerHeartbeat(): void {
  if (started) return;
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.SELENA_DISABLE_SCHEDULER === "1") return;
  started = true;
  const TICK_MS = 30_000;
  const run = () => {
    void schedulerTick().catch((e) => console.error("[scheduler]", e?.message ?? e));
  };
  setTimeout(run, 15_000); // أول tick بعد ١٥ ثانية من الإقلاع
  setInterval(run, TICK_MS);
  console.log(`[scheduler] heartbeat كل ${TICK_MS / 1000} ثانية — شغال`);
}
