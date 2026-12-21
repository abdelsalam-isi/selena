// ═══════════════════════════════════════════════════════════════════
// هوية تنفيذ المهام المجدولة — منطق نقي (بلا DB، بلا استيرادات):
//   PROMPT3-FINAL — القرار الهندسي الموثّق في
//   ~/workspace/engineering-takeover/prompt3-final-SCHEDULER.md:
//
//   المهام المجدولة تنفذ على المحرك المحلي الكامل السياق، بهوية
//   مالك المهمة نفسها — لا كوكي متصفح، لا هوية خدمة مخترعة،
//   لا تنفيذ بهوية مستخدم آخر.
//
//   لماذا ليس Hermes؟ جسر Hermes يتطلب كوكي جلسة مستخدم حقيقي
//   (effectiveHermesCookie(undefined) = "" في الإنتاج، وكوكي التطوير
//   في السندبوكس يخص جلسة أخرى) — وتمرير أيٍّ منهما لمهمة مجدولة
//   يعني تنفيذًا بهوية غير مالك المهمة، وهو مرفوض. ولا توجد هوية
//   خدمة موثقة في الكود الحالي لدورات الوكيل عبر WS (مفتاح
//   HERMES_API_KEY يخص REST الداشبورد، لا دور WS) — فاختراعها
//   يحتاج عقد Hermes + قرار مالك، وهو خارج هذه الجولة.
//   المحرك المحلي يقبل userId صريحًا + سياق الملفات/الذاكرة
//   بملكية المالك، ويعمل بلا متصفح — فهو المسار الصحيح هنا،
//   مع تسجيل صريح للمحرك المستخدم في كل تشغيل (scheduler.ts).
//
//   تخزين اختيار الملفات: لا ترحيل مخطط في هذه الجولة، فالاختيار
//   يُحفظ في جدول Setting الموجود أصلًا (نفس نمط voice.user.*
//   وpages.visibility) بمفتاح scheduled-task.files.<taskId>،
//   ويُعاد التحقق من ملكيته عند القراءة وعند التنفيذ (runTurn
//   يعيد التحقق عبر getFileForUser أيضًا — دفاع بالعمق).
//   بلا اختيار محفوظ: المهمة تعمل بعقد ملفات المالك العام
//   (قائمة ملفاته) + ذاكرته — كما قبل، بلا ادعاء ملفات مختارة.
// ═══════════════════════════════════════════════════════════════════

/** المحرك الوحيد المستخدم للمهام المجدولة في هذه الجولة. */
export const SCHEDULED_ENGINE = "local" as const;

/** سقف ملفات المكتبة المختارة — نفس سقف runTurn (8). */
export const MAX_SCHEDULED_FILES = 8;

/** نمط معرّفات الملفات المقبولة — نفس نمط مسار الشات. */
const FILE_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

/** تطبيع قائمة معرّفات ملفات: نصوص صالحة فقط، بلا تكرار، بسقف 8. */
export function normalizeScheduledFileIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (const v of input) {
    if (typeof v !== "string" || !FILE_ID_RE.test(v)) continue;
    if (!out.includes(v)) out.push(v);
    if (out.length >= MAX_SCHEDULED_FILES) break;
  }
  return out;
}

/** مفتاح Setting لاختيار ملفات المهمة (taskId معقّم — uuid آمن). */
export function scheduledTaskFilesKey(taskId: string): string {
  return `scheduled-task.files.${String(taskId).replace(/[^A-Za-z0-9_-]/g, "")}`;
}

/** مفتاح Setting لتتبّع التشغيلة الجارية (messageId للدور). */
export function scheduledTaskRunKey(taskId: string): string {
  return `scheduled-task.run.${String(taskId).replace(/[^A-Za-z0-9_-]/g, "")}`;
}

export interface StoredScheduledFiles {
  ownerUserId: string;
  fileIds: string[];
}

/** تحليل قيمة Setting المحفوظة لاختيار الملفات — null عند أي تلف. */
export function parseScheduledTaskFiles(value: unknown): StoredScheduledFiles | null {
  try {
    const o = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
    if (!o || typeof o !== "object") return null;
    const ownerUserId = (o as { ownerUserId?: unknown }).ownerUserId;
    if (typeof ownerUserId !== "string" || !ownerUserId) return null;
    return { ownerUserId, fileIds: normalizeScheduledFileIds((o as { fileIds?: unknown }).fileIds) };
  } catch {
    return null;
  }
}

export interface StoredScheduledRun {
  messageId: string;
}

/** تحليل قيمة Setting لتتبّع التشغيلة — null عند أي تلف. */
export function parseScheduledTaskRun(value: unknown): StoredScheduledRun | null {
  try {
    const o = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
    if (!o || typeof o !== "object") return null;
    const messageId = (o as { messageId?: unknown }).messageId;
    if (typeof messageId !== "string" || !messageId) return null;
    return { messageId };
  } catch {
    return null;
  }
}

export interface ScheduledExecutionContext {
  taskId: string;
  /** هوية التنفيذ الوحيدة: مالك المهمة من صفها في DB. */
  ownerUserId: string;
  engine: typeof SCHEDULED_ENGINE;
  /** ملفات مختارة محفوظة ومُتحقق من ملكيتها — أو [] بلا اختيار. */
  fileIds: string[];
  /** تحذيرات غير قاتلة (اختيار تالف/لمالك آخر → أُهمل، بلا فشل). */
  warnings: string[];
}

/**
 * حلّ هوية تنفيذ المهمة من صفها + اختيارها المحفوظ.
 * القواعد الصارمة (أي خرق يمنع التنفيذ، لا يبدّله بهوية أخرى):
 *   • مالك فارغ/مفقود → رفض (لا تنفيذ مجهول، لا DEV_USER).
 *   • اختيار محفوظ لمالك آخر أو تالف → يُهمل كاملًا مع تحذير،
 *     والمهمة تعمل بلا ملفات مختارة (لا خلط ملكيات).
 */
export function resolveScheduledExecutionContext(
  task: { id: string; userId: string | null | undefined },
  storedFilesValue: unknown
): { ok: true; ctx: ScheduledExecutionContext } | { ok: false; error: string } {
  const ownerUserId = typeof task.userId === "string" ? task.userId.trim() : "";
  if (!ownerUserId) {
    return { ok: false, error: "المهمة بلا مالك — التنفيذ مرفوض (لا تنفيذ بهوية مجهولة أو افتراضية)" };
  }
  const warnings: string[] = [];
  let fileIds: string[] = [];
  if (storedFilesValue !== null && storedFilesValue !== undefined) {
    const stored = parseScheduledTaskFiles(storedFilesValue);
    if (!stored) {
      warnings.push("اختيار الملفات المحفوظ تالف — أُهمل، والمهمة تعمل بلا ملفات مختارة");
    } else if (stored.ownerUserId !== ownerUserId) {
      warnings.push("اختيار الملفات المحفوظ يخص مالكًا آخر — أُهمل، والمهمة تعمل بلا ملفات مختارة");
    } else {
      fileIds = stored.fileIds;
    }
  }
  return {
    ok: true,
    ctx: { taskId: task.id, ownerUserId, engine: SCHEDULED_ENGINE, fileIds, warnings },
  };
}

/** شرط المطالبة الذرية: UPDATE واحد ينجح فقط لو المهمة ليست running.
 *  (NULL-aware — نفس منطق tick: lastStatus NULL تعني «لم تعمل بعد»
 *  ويجب أن تُطابَق صراحةً، لأن NOT في Prisma/SQL ثلاثي القيم
 *  يستثني NULL.) */
export function scheduledClaimWhere(taskId: string): {
  id: string;
  OR: [{ lastStatus: null }, { lastStatus: { not: string } }];
} {
  return { id: taskId, OR: [{ lastStatus: null }, { lastStatus: { not: "running" } }] };
}

/** ترجمة حالة رسالة الدور المتأخر إلى حالة صف المهمة.
 *  null = لسه شغالة (streaming/waiting/resumed/created/غير معروفة) —
 *  لا تحديث. cancelled تُترجم failed لأن قيم lastStatus المعروضة
 *  هي ok/failed/running فقط (السبب مكتوب في lastResult). */
export function mapLateMessageStatusToTask(
  status: string | null | undefined
): "ok" | "failed" | null {
  if (status === null || status === "" || status === undefined) return "ok";
  if (status === "done") return "ok";
  if (status === "failed" || status === "cancelled") return "failed";
  return null;
}

/**
 * POST-LIVEFIX3 — صياغة نتيجة فشل دور مجدول من حقل الخطأ المخزّن
 * على الرسالة نفسها (Message.error — يكتبه المحرك عند كل فشل)، لا
 * من المحتوى وحده. القاعدة: محتوى موجود → المحتوى (سلوك قديم)؛
 * محتوى فارغ + خطأ موجود → الخطأ مع مرحلته ومعرّف الرسالة؛
 * محتوى فارغ + بلا خطأ → نص صريح يحمل المرحلة ومعرّف الرسالة،
 * لا عبارة «(فشل بدون ناتج)» العارية أبدًا. نقية — قابلة للاختبار.
 */
export function formatScheduledTurnFailure(input: {
  content?: string | null;
  error?: string | null;
  messageId?: string | null;
  stage?: string;
}): string {
  const content = (input.content ?? "").trim();
  if (content) return content.slice(0, 4000);
  const err = (input.error ?? "").trim();
  const stage = input.stage ?? "نتيجة الدور";
  const mid = input.messageId ? ` · رسالة ${input.messageId}` : "";
  if (err) return `فشل: ${err.slice(0, 500)} (مرحلة: ${stage}${mid})`.slice(0, 4000);
  return `فشل بدون ناتج ولا رسالة خطأ مخزنة (مرحلة: ${stage}${mid}) — راجع سجل الخادم [scheduler]`;
}

/**
 * بيانات تحديث صف المهمة عند اكتمال متأخر (لـreconcile في النبضة).
 * لا تعيد حساب nextRunAt/enabled — فرع الـ240 ثانية حسبهما أصلًا.
 * null = الدور لسه شغال → لا تحديث.
 * POST-LIVEFIX3: يقبل error من الرسالة ويمرّره عبر
 * formatScheduledTurnFailure — كان يُتجاهل فيُنتج فشلًا بلا تفاصيل.
 */
export function lateRunTaskUpdate(
  message: { status: string | null | undefined; content: string | null | undefined; error?: string | null }
): {
  lastStatus: "ok" | "failed";
  lastResult: string;
  runCount?: { increment: number };
  failCount?: { increment: number };
} | null {
  const st = mapLateMessageStatusToTask(message.status);
  if (!st) return null;
  const content = (message.content ?? "").slice(0, 4000);
  if (st === "ok") {
    return {
      lastStatus: "ok",
      lastResult: content || "(تم التنفيذ — اكتمل بعد مهلة الانتظار)",
      runCount: { increment: 1 },
    };
  }
  const reason = message.status === "cancelled" ? " (الدور أُلغي أثناء التنفيذ المتأخر)" : "";
  const failure = formatScheduledTurnFailure({
    content: message.content,
    error: message.error ?? null,
    stage: "اكتمال متأخر (reconcile)",
  });
  return {
    lastStatus: "failed",
    lastResult: `${failure}${reason}`.slice(0, 4000),
    failCount: { increment: 1 },
  };
}
