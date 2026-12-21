// ═══════════════════════════════════════════════════════════════════
// استعادة آخر جلسة — طبقة قاعدة البيانات (PROMPT3-FINAL / الملحق 4، البند 5)
// لا تغيير في مخطط قاعدة البيانات (ممنوع): السجل يُحفظ في جدول
// Setting الموجود أصلًا (key/value) تحت مفتاح لكل مستخدم:
//   last-session.<safeUserId>
// القيمة JSON صغيرة (<1KB). Setting بلا updatedAt، لذلك يُحفظ الطابع
// الزمني داخل JSON، وآخر كتابة بتوقيت السيرفر تفوز (D6).
// المنطق النقي في last-session-resolve.ts — هذه الطبقة تتحقق من
// الملكية والوجود فقط ثم تفوّض القرار.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";
import { safeUserId } from "./user-files";
import {
  validateRecord,
  resolveRestoreTarget,
  type DeepLink,
  type LastSessionRecord,
  type RestoreDecision,
  type SessionMode,
} from "./last-session-resolve";

export function lastSessionKey(userId: string): string {
  return `last-session.${safeUserId(userId)}`;
}

export type LastSessionPatch = Partial<
  Pick<LastSessionRecord, "conversationId" | "mode" | "chatMode" | "view" | "page" | "activeTaskId" | "deviceId">
>;

/** قراءة السجل الخام — تالف/مفقود = null (لا رمي أخطاء للواجهة). */
export async function readLastSessionRecord(userId: string): Promise<LastSessionRecord | null> {
  try {
    const row = await db.setting.findUnique({ where: { key: lastSessionKey(userId) } });
    if (!row?.value) return null;
    const { record } = validateRecord(JSON.parse(row.value) as unknown);
    return record;
  } catch {
    return null;
  }
}

/** حفظ/دمج آخر جلسة — آخر كتابة بتوقيت السيرفر تفوز. */
export async function saveLastSession(
  userId: string,
  patch: LastSessionPatch
): Promise<LastSessionRecord | null> {
  try {
    const uid = safeUserId(userId);
    // AUDIT-C: تحقق ملكية عند الكتابة (كان أي conversationId/activeTaskId
    // يُحفظ بلا فحص، والحماية كانت عند القراءة فقط في resolveLastSession).
    // معرف لمحادثة/مهمة غير مملوكة للمُرسل يُسقط من السجل بدل تخزين
    // رابط عابر للمستخدمين؛ فشل الاستعلام نفسه يُبقي القيمة كما قبل
    // حتى لا يكسر الحفظ بعطل DB عابر. القيم null (مسح) لا تُفحص.
    const cleanPatch: LastSessionPatch = { ...patch };
    if (cleanPatch.conversationId) {
      try {
        const owned = await db.chatSession.findFirst({ where: { id: cleanPatch.conversationId, userId: uid } });
        if (!owned) cleanPatch.conversationId = null;
      } catch {
        /* keep on lookup error */
      }
    }
    if (cleanPatch.activeTaskId) {
      try {
        const owned = await db.task.findFirst({ where: { id: cleanPatch.activeTaskId, userId: uid } });
        if (!owned) cleanPatch.activeTaskId = null;
      } catch {
        /* keep on lookup error */
      }
    }
    const prev = await readLastSessionRecord(uid);
    const merged = validateRecord({
      ...(prev ?? {}),
      ...cleanPatch,
      version: 1,
      updatedAt: new Date().toISOString(),
    });
    if (!merged.record) return null;
    // activeTaskId المنتهية لا تُحفظ كنشطة: تُنقل لـ lastTask* عند الحفظ
    // التالي عبر resolve؛ هنا نحفظ ما أُرسل بعد تنظيف الأشكال فقط.
    await db.setting.upsert({
      where: { key: lastSessionKey(uid) },
      update: { value: JSON.stringify(merged.record) },
      create: { key: lastSessionKey(uid), value: JSON.stringify(merged.record) },
    });
    return merged.record;
  } catch {
    return null;
  }
}

export async function clearLastSession(userId: string): Promise<boolean> {
  try {
    await db.setting.delete({ where: { key: lastSessionKey(userId) } }).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

/** عند حذف محادثة: إن كانت هي المسجلة، تُفرَّغ من السجل (لا بديل قديم). */
export async function noteConversationDeleted(userId: string, conversationId: string): Promise<void> {
  try {
    const rec = await readLastSessionRecord(userId);
    if (!rec || rec.conversationId !== conversationId) return;
    const patch: LastSessionPatch = { conversationId: null };
    // مهمة مرتبطة بالمحادثة المحذوفة تُسقط من النشطة أيضًا.
    if (rec.activeTaskId) {
      const task = await db.task.findUnique({ where: { id: rec.activeTaskId } }).catch(() => null);
      if (task && task.sessionId === conversationId) patch.activeTaskId = null;
    }
    await saveLastSession(userId, patch);
  } catch {
    /* best-effort — الحذف نفسه لا يتأثر */
  }
}

/**
 * حل الاستعادة الكامل: قراءة السجل + التحقق من الوجود والملكية +
 * التحقق من حالة المهمة + الاستنتاج عند غياب السجل. فشل DB =
 * قرار failed بمسودة (D7) — لا يُحظر الإقلاع أبدًا.
 */
export async function resolveLastSession(
  userId: string,
  deepLink: DeepLink | null
): Promise<RestoreDecision & { recordPresent: boolean }> {
  const draftFailed = (reasons: string[]): RestoreDecision & { recordPresent: boolean } => ({
    target: {
      conversationId: null,
      mode: "work",
      chatMode: "work",
      view: "chat",
      page: null,
      activeTaskId: null,
      lastTaskId: null,
      lastTaskStatus: null,
      liveAutoStart: false,
      liveWasOpen: false,
    },
    source: "failed",
    reasons,
    conflict: null,
    recordPresent: false,
  });
  try {
    const uid = safeUserId(userId);
    const record = await readLastSessionRecord(uid);
    const convIds = new Set<string>();
    if (deepLink?.conversationId) convIds.add(deepLink.conversationId);
    if (record?.conversationId) convIds.add(record.conversationId);
    const convRows = convIds.size
      ? await db.chatSession.findMany({
          where: { id: { in: [...convIds] }, userId: uid, archived: false },
          select: { id: true, mode: true },
        })
      : [];
    const convMap: Map<string, SessionMode> = new Map(convRows.map((c) => [c.id, (c.mode as SessionMode) ?? "work"]));
    let derived: { id: string; mode: SessionMode } | null = null;
    if (!record) {
      // ترحيل فقط: مستخدم قديم بلا سجل → أحدث محادثة غير مؤرشفة.
      const latest = await db.chatSession.findFirst({
        where: { userId: uid, archived: false },
        orderBy: { updatedAt: "desc" },
        select: { id: true, mode: true },
      });
      if (latest) derived = { id: latest.id, mode: (latest.mode as SessionMode) ?? "work" };
    }
    const taskIds = new Set<string>();
    if (record?.activeTaskId) taskIds.add(record.activeTaskId);
    const taskRows = taskIds.size
      ? await db.task.findMany({
          where: { id: { in: [...taskIds] }, userId: uid },
          select: { id: true, status: true },
        })
      : [];
    const taskMap: Map<string, string> = new Map(taskRows.map((t) => [t.id, t.status]));
    const decision = resolveRestoreTarget({
      record,
      derivedConversation: derived,
      deepLink,
      conversationExists: (id) => convMap.has(id),
      conversationMode: (id) => convMap.get(id) ?? null,
      taskRunning: (id) => taskMap.get(id) === "running",
      taskStatus: (id) => taskMap.get(id) ?? null,
    });
    return { ...decision, recordPresent: record !== null };
  } catch {
    return draftFailed(["restore_db_error"]);
  }
}
