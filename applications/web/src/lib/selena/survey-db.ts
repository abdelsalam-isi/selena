// ═══════════════════════════════════════════════════════════════════
// استطلاع "شاركنا رأيك" — تخزين إضافي فقط (ADDITIVE ONLY).
// لا يُعدَّل أي جدول موجود ولا يُشغَّل prisma db push/migrate أبدًا.
// الجداول الثلاثة تُنشأ بـ CREATE TABLE IF NOT EXISTS عند أول استدعاء،
// وكل القيم تُمرَّر كمعاملات (لا سلاسل SQL مبنية من مدخلات المستخدم).
// ═══════════════════════════════════════════════════════════════════
import { randomUUID } from "crypto";
import { db } from "@/lib/db";

const DDL = [
  `CREATE TABLE IF NOT EXISTS "SurveyResponse" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "benefited" TEXT NOT NULL,
    "taskDone" TEXT NOT NULL,
    "hadProblem" TEXT NOT NULL,
    "problemText" TEXT,
    "testimonial" TEXT,
    "subscriptionIntent" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'submitted',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "SurveyResponse_userId_key" ON "SurveyResponse"("userId")`,
  `CREATE TABLE IF NOT EXISTS "SurveyReply" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "surveyResponseId" TEXT NOT NULL,
    "replierUserId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "SurveyReply_response_idx" ON "SurveyReply"("surveyResponseId", "createdAt")`,
  `CREATE TABLE IF NOT EXISTS "SurveyCreditGrant" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "surveyResponseId" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "grantedByUserId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "walletBalanceBefore" REAL,
    "walletBalanceAfter" REAL,
    "ledgerAmount" REAL
  )`,
  `CREATE INDEX IF NOT EXISTS "SurveyCreditGrant_recipient_idx" ON "SurveyCreditGrant"("recipientUserId", "createdAt")`,
  // SURVEY-FIX 2026-11-11 (إصلاح الاستطلاع، المرحلة أ — مرشّح فقط):
  //   • SurveySnooze: تأجيل المستخدم الواحد (userId مفتاح) — يصمد أمام
  //     إعادة التشغيل والأجهزة (خادمي، لا localStorage).
  //   • SurveyImpression: سجل ظهور المودال الفعلي (shownAt + السبب +
  //     المتغير + الزناد)، منزوع التكرار لكل مستخدم في اليوم الواحد.
  // جدولان إضافيان فقط — بلا تعديل لأي جدول قائم، وبلا prisma db push/migrate.
  `CREATE TABLE IF NOT EXISTS "SurveySnooze" (
    "userId" TEXT NOT NULL PRIMARY KEY,
    "snoozedAt" TEXT NOT NULL,
    "snoozeUntil" TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS "SurveyImpression" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "shownAt" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "day" TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "SurveyImpression_user_day_key" ON "SurveyImpression"("userId", "day")`,
  `CREATE INDEX IF NOT EXISTS "SurveyImpression_user_idx" ON "SurveyImpression"("userId", "shownAt")`,
];

// حالات المنح التي تُحتسب فعلًا في رصيد المستخدم — أي حالة أخرى
// (recorded_pending_billing القديمة، wallet_failed) تدقيق فقط ولا تُجمع.
//  • applied_local_ledger: وضع الساندبوكس (بلا داشبورد).
//  • applied_wallet: منح حقيقي في دفتر محفظة الداشبورد (FINISH-SURVEY).
export const APPLIED_GRANT_STATUSES = ["applied_local_ledger", "applied_wallet"] as const;

// أعمدة أُضيفت بعد إنشاء الجدول الأولي: لقواعد بيانات شغّلت نسخة
// الاستطلاع القديمة (جدول بلا أعمدة المحفظة) نضيفها بأمان — خطأ
// "duplicate column" المتوقع يُتجاهل عمدًا.
const WALLET_ALTERS = [
  `ALTER TABLE "SurveyCreditGrant" ADD COLUMN "walletBalanceBefore" REAL`,
  `ALTER TABLE "SurveyCreditGrant" ADD COLUMN "walletBalanceAfter" REAL`,
  `ALTER TABLE "SurveyCreditGrant" ADD COLUMN "ledgerAmount" REAL`,
  // SURVEY-REPLY-TO-CHAT — توصيل رد المالك لشات المستخدم + رجوع رد
  // المستخدم لخيط الاستطلاع (جداول إضافية فقط — بلا تعديل لأي جدول قائم).
  `CREATE TABLE IF NOT EXISTS "SurveyChatDelivery" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "surveyReplyId" TEXT NOT NULL,
    "surveyResponseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "SurveyChatDelivery_reply_idx" ON "SurveyChatDelivery"("surveyReplyId")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "SurveyChatDelivery_message_idx" ON "SurveyChatDelivery"("messageId")`,
  `CREATE TABLE IF NOT EXISTS "SurveyUserReply" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "surveyResponseId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "SurveyUserReply_message_idx" ON "SurveyUserReply"("messageId")`,
  `CREATE INDEX IF NOT EXISTS "SurveyUserReply_response_idx" ON "SurveyUserReply"("surveyResponseId", "createdAt")`,
];

let ensured = false;

export async function ensureSurveyTables(): Promise<void> {
  if (ensured) return;
  for (const sql of DDL) {
    await db.$executeRawUnsafe(sql);
  }
  for (const sql of WALLET_ALTERS) {
    try {
      await db.$executeRawUnsafe(sql);
    } catch {
      // العمود موجود أصلًا — تجاهل.
    }
  }
  ensured = true;
}

export type SurveyResponseRow = {
  id: string;
  userId: string;
  benefited: string;
  taskDone: string;
  hadProblem: string;
  problemText: string | null;
  testimonial: string | null;
  subscriptionIntent: string;
  status: string;
  createdAt: string;
};

export async function getSurveyResponseByUser(userId: string): Promise<SurveyResponseRow | null> {
  await ensureSurveyTables();
  const rows = await db.$queryRawUnsafe<SurveyResponseRow[]>(
    `SELECT * FROM "SurveyResponse" WHERE "userId" = ? LIMIT 1`,
    userId,
  );
  return rows[0] ?? null;
}

// ═══════════════════════════════════════════════════════════════════
// SURVEY-FIX 2026-11-11 — تأجيل المودال + سجل ظهوره (إضافي فقط).
// ── SurveySnooze: صف واحد لكل مستخدم؛ الإغلاق/«ذكّرني بعدين» يضبط
//    snoozeUntil = الآن + 7 أيام. status يخفي المودال حتى انتهائه.
// ── SurveyImpression: صف عند كل فتح فعلي للمودال (من العميل فقط —
//    استدعاء status كل 60 ثانية لا يُسجَّل لأنه يبالغ في العد).
//    مفتاح فريد (userId, day) يمنع تكرار اليوم الواحد.
// ═══════════════════════════════════════════════════════════════════

export type SurveySnoozeRow = {
  userId: string;
  snoozedAt: string;
  snoozeUntil: string;
};

export async function getSurveySnooze(userId: string): Promise<SurveySnoozeRow | null> {
  await ensureSurveyTables();
  const rows = await db.$queryRawUnsafe<SurveySnoozeRow[]>(
    `SELECT * FROM "SurveySnooze" WHERE "userId" = ? LIMIT 1`,
    userId,
  );
  return rows[0] ?? null;
}

export async function snoozeSurvey(userId: string, days: number = 7): Promise<SurveySnoozeRow> {
  await ensureSurveyTables();
  const now = new Date();
  const until = new Date(now.getTime() + days * 24 * 3600 * 1000);
  const row: SurveySnoozeRow = {
    userId,
    snoozedAt: now.toISOString(),
    snoozeUntil: until.toISOString(),
  };
  await db.$executeRawUnsafe(
    `INSERT INTO "SurveySnooze" ("userId","snoozedAt","snoozeUntil") VALUES (?,?,?)
     ON CONFLICT("userId") DO UPDATE SET "snoozedAt"=excluded."snoozedAt", "snoozeUntil"=excluded."snoozeUntil"`,
    row.userId,
    row.snoozedAt,
    row.snoozeUntil,
  );
  return row;
}

export type SurveyImpressionRow = {
  id: string;
  userId: string;
  shownAt: string;
  reason: string;
  variant: string;
  trigger: string;
  day: string;
};

export async function recordSurveyImpression(args: {
  userId: string;
  reason: string;
  variant: string;
  trigger: string;
}): Promise<boolean> {
  await ensureSurveyTables();
  const shownAt = new Date().toISOString();
  const clean = (v: string): string => v.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "unknown";
  try {
    await db.$executeRawUnsafe(
      `INSERT OR IGNORE INTO "SurveyImpression"
        ("id","userId","shownAt","reason","variant","trigger","day") VALUES (?,?,?,?,?,?,?)`,
      randomUUID(),
      args.userId,
      shownAt,
      clean(args.reason),
      clean(args.variant),
      clean(args.trigger),
      shownAt.slice(0, 10),
    );
    return true;
  } catch {
    return false;
  }
}

export async function getLaunchAt(): Promise<string> {
  await ensureSurveyTables();
  const rows = await db.$queryRawUnsafe<{ value: string }[]>(
    `SELECT "value" FROM "Setting" WHERE "key" = 'survey.launchAt' LIMIT 1`,
  );
  if (rows[0]) return rows[0].value;
  const now = new Date().toISOString();
  await db.$executeRawUnsafe(
    `INSERT OR IGNORE INTO "Setting" ("key", "value") VALUES ('survey.launchAt', '${now}')`,
  );
  return now;
}

export function isAdminRole(role: string | undefined | null): boolean {
  return role === "admin" || role === "superadmin";
}

export const SURVEY_AR: Record<string, string> = {
  benefited_yes: "أيوه",
  benefited_no: "لأ",
  taskDone_yes: "أيوه",
  taskDone_no: "لأ",
  taskDone_partial: "جزئيًا",
  hadProblem_yes: "أيوه",
  hadProblem_no: "لأ",
  subscriptionIntent_interested: "أيوه، مهتم",
  subscriptionIntent_thinking: "لسه بفكر",
  subscriptionIntent_no: "لأ",
};

// ═══════════════════════════════════════════════════════════════════
// SURVEY-REPLY-TO-CHAT — رد المالك بيوصل لشات المستخدم كرسالة عائمة،
// ورد المستخدم عليها بيرجع لخيط الاستطلاع في الصندوق.
//   • SurveyChatDelivery: ربط رد إداري واحد ↔ رسالة شات واحدة.
//   • SurveyUserReply: رد المستخدم في الشات على رسالة رد الاستطلاع.
// الجدولان إضافيان فقط (CREATE TABLE IF NOT EXISTS) — بلا تعديل لأي
// جدول قائم، وبلا prisma db push/migrate.
// ═══════════════════════════════════════════════════════════════════

// نص الرسالة اللي بتظهر في شات المستخدم — بلغة عادية بلا أي تفاصيل تقنية.
export const SURVEY_CHAT_PREFIX = "رد فريق سيلينا على رسالتك في الاستطلاع:";
// معرّف داخلي على صف الرسالة (engine) — لا يظهر للمستخدم أبدًا؛
// الواجهة بتشوف علم surveyReply بس (boolean) عشان زرار «رد».
export const SURVEY_CHAT_ENGINE = "survey-reply";

export type SurveyChatDeliveryRow = {
  id: string;
  surveyReplyId: string;
  surveyResponseId: string;
  userId: string;
  sessionId: string;
  messageId: string;
  createdAt: string;
};

export type SurveyUserReplyRow = {
  id: string;
  surveyResponseId: string;
  userId: string;
  messageId: string;
  text: string;
  createdAt: string;
};

export async function findSurveyDeliveryByMessageId(messageId: string): Promise<SurveyChatDeliveryRow | null> {
  await ensureSurveyTables();
  const rows = await db.$queryRawUnsafe<SurveyChatDeliveryRow[]>(
    `SELECT * FROM "SurveyChatDelivery" WHERE "messageId" = ? LIMIT 1`,
    messageId,
  );
  return rows[0] ?? null;
}

export async function recordSurveyUserReply(args: {
  surveyResponseId: string;
  userId: string;
  messageId: string;
  text: string;
}): Promise<boolean> {
  await ensureSurveyTables();
  const clean = args.text.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 2000);
  if (!clean) return false;
  try {
    await db.$executeRawUnsafe(
      `INSERT OR IGNORE INTO "SurveyUserReply" ("id","surveyResponseId","userId","messageId","text","createdAt") VALUES (?,?,?,?,?,?)`,
      randomUUID(),
      args.surveyResponseId,
      args.userId,
      args.messageId,
      clean,
      new Date().toISOString(),
    );
    return true;
  } catch {
    return false;
  }
}

// توصيل رد إداري لشات المستخدم كرسالة مساعدة عائمة: آخر جلسة للمستخدم،
// وإلا أحدث جلسة غير مؤرشفة، وإلا جلسة جديدة («رد فريق سيلينا») بتتسجل
// كآخر جلسة عشان تفتح للمستخدم على طول. نفس الرد لا يتوصّل مرتين.
export async function deliverSurveyReplyToChat(args: {
  surveyReplyId: string;
  surveyResponseId: string;
  userId: string;
  text: string;
}): Promise<{ delivered: boolean; sessionId?: string; messageId?: string }> {
  await ensureSurveyTables();
  const clean = args.text.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 2000);
  if (!clean) return { delivered: false };
  const existing = await db.$queryRawUnsafe<{ sessionId: string; messageId: string }[]>(
    `SELECT "sessionId", "messageId" FROM "SurveyChatDelivery" WHERE "surveyReplyId" = ? LIMIT 1`,
    args.surveyReplyId,
  );
  if (existing[0]) {
    return { delivered: true, sessionId: existing[0].sessionId, messageId: existing[0].messageId };
  }
  let sessionId: string | null = null;
  let sessionMode = "chat";
  try {
    const { readLastSessionRecord } = await import("./last-session");
    const rec = await readLastSessionRecord(args.userId);
    if (rec?.conversationId) {
      const s = await db.chatSession.findFirst({
        where: { id: rec.conversationId, userId: args.userId, archived: false },
        select: { id: true, mode: true },
      });
      if (s) {
        sessionId = s.id;
        sessionMode = s.mode;
      }
    }
  } catch {
    // بلا آخر جلسة — نكمّل على أحدث جلسة.
  }
  if (!sessionId) {
    const s = await db.chatSession.findFirst({
      where: { userId: args.userId, archived: false },
      orderBy: { updatedAt: "desc" },
      select: { id: true, mode: true },
    });
    if (s) {
      sessionId = s.id;
      sessionMode = s.mode;
    }
  }
  let createdSession = false;
  if (!sessionId) {
    const created = await db.chatSession.create({
      data: { title: "رد فريق سيلينا", mode: "chat", userId: args.userId },
    });
    sessionId = created.id;
    sessionMode = "chat";
    createdSession = true;
  }
  const message = await db.message.create({
    data: {
      sessionId,
      role: "assistant",
      content: `${SURVEY_CHAT_PREFIX}\n\n${clean}`,
      status: "done",
      engine: SURVEY_CHAT_ENGINE,
      mode: sessionMode,
      userId: args.userId,
    },
  });
  await db.chatSession.update({ where: { id: sessionId }, data: { updatedAt: new Date() } }).catch(() => undefined);
  if (createdSession) {
    try {
      const { saveLastSession } = await import("./last-session");
      await saveLastSession(args.userId, { conversationId: sessionId, view: "chat" });
    } catch {
      // الجلسة الجديدة هتتفتح من أحدث جلسة عند التحميل الجاي.
    }
  }
  await db.$executeRawUnsafe(
    `INSERT INTO "SurveyChatDelivery" ("id","surveyReplyId","surveyResponseId","userId","sessionId","messageId","createdAt") VALUES (?,?,?,?,?,?,?)`,
    randomUUID(),
    args.surveyReplyId,
    args.surveyResponseId,
    args.userId,
    sessionId,
    message.id,
    new Date().toISOString(),
  );
  return { delivered: true, sessionId, messageId: message.id };
}
