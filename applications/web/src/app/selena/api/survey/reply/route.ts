// POST /selena/api/survey/reply — رد المالك على شكوى/رسالة استطلاع.
// للإدارة فقط. الرد مرتبط برقم الاستطلاع الأصلي، والمستخدم بيشوفه في
// صفحة "ردود فريق سيلينا" مع نص الشكوى اللي بيجاوب عليها.
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { deliverSurveyReplyToChat, ensureSurveyTables, isAdminRole } from "@/lib/selena/survey-db";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated || !isAdminRole(user.role)) {
    return NextResponse.json({ error: { code: 403, message: "الرد على الاستطلاعات للإدارة فقط" } }, { status: 403 });
  }
  const uid = ownerFilterUserId(user);
  await ensureSurveyTables();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const surveyResponseId = typeof body.surveyResponseId === "string" ? body.surveyResponseId.trim() : "";
  const text =
    typeof body.text === "string" ? body.text.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 2000) : "";
  if (!surveyResponseId || !text) {
    return NextResponse.json(
      { error: { code: 400, message: "نص الرد مطلوب" } },
      { status: 400 },
    );
  }
  const target = await db.$queryRawUnsafe<{ id: string; userId: string }[]>(
    `SELECT "id", "userId" FROM "SurveyResponse" WHERE "id" = ? LIMIT 1`,
    surveyResponseId,
  );
  if (!target[0]) {
    return NextResponse.json({ error: { code: 404, message: "الاستطلاع مش موجود" } }, { status: 404 });
  }
  const id = randomUUID();
  await db.$executeRawUnsafe(
    `INSERT INTO "SurveyReply" ("id","surveyResponseId","replierUserId","text","createdAt") VALUES (?,?,?,?,?)`,
    id,
    surveyResponseId,
    uid ?? "admin",
    text,
    new Date().toISOString(),
  );
  // SURVEY-REPLY-TO-CHAT — الرد بيوصل لشات المستخدم كرسالة عائمة
  // (مش مجرد صف في جدول). فشل التوصيل لا يلغي حفظ الرد — الواجهة
  // بتقولها بلغة عادية بدل علامة الإرسال.
  let deliveredToChat = false;
  try {
    const delivery = await deliverSurveyReplyToChat({
      surveyReplyId: id,
      surveyResponseId,
      userId: target[0].userId,
      text,
    });
    deliveredToChat = delivery.delivered;
  } catch {
    deliveredToChat = false;
  }
  return NextResponse.json({ ok: true, reply: { id, surveyResponseId, text }, deliveredToChat });
}
