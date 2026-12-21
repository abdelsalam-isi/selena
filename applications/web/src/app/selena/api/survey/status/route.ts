// GET /selena/api/survey/status — هل يظهر الاستطلاع لهذا المستخدم الآن؟
// ثبت 2026-11-11 (إصلاح الاستطلاع، المرحلة أ — مرشّح فقط، بلا نشر).
// التغييرات عن النسخة السابقة:
//   1. إصلاح السبب الجذري: مقارنة "الاستخدام السابق" كانت
//      substr(createdAt,1,19) < '2026-11-04T16:15:34' — وبما أن كل
//      createdAt في ChatSession/Message عدد epoch-ms، كان substr يرجع
//      أرقامًا تبدأ بـ"1" < "2" فتُحسب كل مستخدم "قديمًا" وينفتح المودال
//      على أول تحميل للجميع. الآن المقارنة رقمية: createdAt يُطبَّع إلى
//      epoch-ms داخل SQL (أعداد epoch-ms أو نصوص ISO) ويُقارن بـ
//      unixepoch(launchAt)*1000. لا تغيير في مسار الكتابة.
//   2. البوابة موحّدة للجميع: لا ظهور قبل ≥10 رسائل مستخدم + رد مساعد
//      واحد done على الأقل + ≥24 ساعة منذ أول جلسة (24 ساعة قيمة بداية
//      بلا دعم مقاس — راجع REPORT.md). "قديم" لم يعد يفتح المودال وحده.
//   3. الفصل: variant يقرر الشكل — full (Q1–Q5) عند استخدام مستدام
//      (قديم حقيقي، أو ≥7 أيام منذ أول جلسة — 7 أيام قيمة بداية)،
//      satisfaction (Q1–Q4 فقط) لغيره، intent_followup (Q5 وحده) لمن
//      أجاب Q1–Q4 من قبل وبلغ نافذة Q5؛ awaiting_intent إن لم يبلغها.
//   4. التأجيل: لا ظهور بعد دور فاشل/ملغًى مباشرة (defer_after_failure)
//      حتى يأتي دور done، ولا ظهور أثناء تأجيل المستخدم (snoozed).
//   5. الإجابة الكاملة (Q5 بقيمة حقيقية) تُخفي للأبد كما السابق؛ صف
//      satisfaction-only (subscriptionIntent='pending') يُعامَل "أجاب جزءًا"
//      لا "أكمل" — يبقى مؤهلًا لمتابعة Q5.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import {
  ensureSurveyTables,
  getSurveyResponseByUser,
  getSurveySnooze,
  getLaunchAt,
} from "@/lib/selena/survey-db";
import { createdAtMsSql, evaluateSurveyGate, toEpochMs, SURVEY_INTENT_PENDING } from "@/lib/selena/survey-gate-logic";

export const dynamic = "force-dynamic";

type LastTurn = "done" | "failed" | "cancelled" | null;

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  await ensureSurveyTables();

  const existing = await getSurveyResponseByUser(uid);
  // إكمال حقيقي (Q5 بقيمة) → لا يظهر أبدًا. صف pending = أجاب Q1–Q4 فقط.
  const completed = !!existing && existing.subscriptionIntent !== SURVEY_INTENT_PENDING;
  const hasSatisfactionOnly = !!existing && existing.subscriptionIntent === SURVEY_INTENT_PENDING;
  if (completed) {
    return NextResponse.json(
      { show: false, reason: "completed", variant: null, completed: true, userMessageCount: null },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const launchAt = await getLaunchAt();
  const launchMs = Date.parse(launchAt);
  const nowMs = Date.now();
  const sMs = createdAtMsSql(`"s"."createdAt"`);
  const mMs = createdAtMsSql(`"m"."createdAt"`);

  // استخدام سابق حقيقي = جلسة أو رسالة مستخدم بـ createdAt رقميًا قبل الإطلاق.
  const priorSessionRows = await db.$queryRawUnsafe<{ c: number }[]>(
    `SELECT COUNT(*) AS "c" FROM "ChatSession" AS "s" WHERE "s"."userId" = ? AND ${sMs} < ?`,
    uid,
    launchMs,
  );
  const priorMessageRows = await db.$queryRawUnsafe<{ c: number }[]>(
    `SELECT COUNT(*) AS "c" FROM "Message" AS "m"
      JOIN "ChatSession" AS "s" ON "s"."id" = "m"."sessionId"
      WHERE "s"."userId" = ? AND "m"."role" = 'user' AND ${mMs} < ?`,
    uid,
    launchMs,
  );
  const hasPriorUsage =
    Number(priorSessionRows[0]?.c ?? 0) > 0 || Number(priorMessageRows[0]?.c ?? 0) > 0;

  // عدّادات البوابة (عدّ فقط — بلا قراءة محتوى).
  const userMessageCount = await db.message.count({
    where: { session: { userId: uid }, role: "user" },
  });
  const doneReplyRows = await db.$queryRawUnsafe<{ c: number }[]>(
    `SELECT COUNT(*) AS "c" FROM "Message" AS "m"
      JOIN "ChatSession" AS "s" ON "s"."id" = "m"."sessionId"
      WHERE "s"."userId" = ? AND "m"."role" = 'assistant' AND "m"."status" = 'done'`,
    uid,
  );
  const hasDoneReply = Number(doneReplyRows[0]?.c ?? 0) > 0;

  const firstSessionRows = await db.$queryRawUnsafe<{ v: number | bigint | null }[]>(
    `SELECT MIN(${sMs}) AS "v" FROM "ChatSession" AS "s" WHERE "s"."userId" = ?`,
    uid,
  );
  // Prisma يعيد الصحيح الخام BigInt — يمر عبر toEpochMs قبل أي مقارنة.
  const firstSessionMs = toEpochMs(firstSessionRows[0]?.v ?? null);
  const firstSessionAgeMs = firstSessionMs !== null ? nowMs - firstSessionMs : null;

  // حالة آخر دور: آخر رد مساعد في أحدث جلسة (تعريف تقرير التحليل §5.4 نفسه).
  // لا رد بعد في أحدث جلسة = null (الدور شغال أو لم يبدأ؛ بوابة العميل
  // تمنع الفتح أثناء الدور الشغال أصلًا).
  const lastTurnRows = await db.$queryRawUnsafe<{ st: string | null }[]>(
    `SELECT "m"."status" AS "st" FROM "Message" AS "m"
      WHERE "m"."sessionId" = (
        SELECT "s2"."id" FROM "ChatSession" AS "s2"
        WHERE "s2"."userId" = ? ORDER BY ${createdAtMsSql(`"s2"."createdAt"`)} DESC LIMIT 1
      )
      AND "m"."role" = 'assistant'
      ORDER BY ${mMs} DESC LIMIT 1`,
    uid,
  );
  const lastTurnStatus: LastTurn =
    lastTurnRows[0]?.st === "done" || lastTurnRows[0]?.st === "failed" || lastTurnRows[0]?.st === "cancelled"
      ? lastTurnRows[0].st
      : null;

  const snooze = await getSurveySnooze(uid);
  const snoozedUntilMs = snooze ? Date.parse(snooze.snoozeUntil) : null;

  const decision = evaluateSurveyGate({
    completed,
    hasPriorUsage,
    userMessageCount,
    hasDoneReply,
    firstSessionAgeMs,
    lastTurnStatus,
    snoozedUntilMs,
    hasSatisfactionOnly,
    nowMs,
  });

  return NextResponse.json(
    {
      show: decision.show,
      reason: decision.reason,
      variant: decision.variant,
      completed: decision.completed,
      userMessageCount: decision.userMessageCount,
      gating: decision.gating,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
