// GET /selena/api/survey/reports — صندوق المالك: كل ردود الاستطلاع.
// للإدارة فقط (نفس حارس الإدارة الموجود في المنصة: admin/superadmin،
// وإلا 403). يعرض ردود الاستطلاع فقط — أبدًا أي محادثات أو بيانات أخرى.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import { ensureSurveyTables, isAdminRole, type SurveyResponseRow } from "@/lib/selena/survey-db";

export const dynamic = "force-dynamic";

type ReplyRow = { id: string; surveyResponseId: string; replierUserId: string; text: string; createdAt: string };
type UserReplyRow = { id: string; surveyResponseId: string; userId: string; messageId: string; text: string; createdAt: string };
type GrantRow = {
  id: string;
  surveyResponseId: string;
  recipientUserId: string;
  grantedByUserId: string;
  amount: number;
  status: string;
  note: string | null;
  createdAt: string;
};

export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated || !isAdminRole(user.role)) {
    return NextResponse.json({ error: { code: 403, message: "صندوق الاستطلاعات للإدارة فقط" } }, { status: 403 });
  }
  await ensureSurveyTables();
  const responses = await db.$queryRawUnsafe<SurveyResponseRow[]>(
    `SELECT * FROM "SurveyResponse" ORDER BY "createdAt" DESC LIMIT 200`,
  );
  const replies = await db.$queryRawUnsafe<ReplyRow[]>(
    `SELECT * FROM "SurveyReply" ORDER BY "createdAt" ASC`,
  );
  const grants = await db.$queryRawUnsafe<GrantRow[]>(
    `SELECT * FROM "SurveyCreditGrant" ORDER BY "createdAt" ASC`,
  );
  // SURVEY-REPLY-TO-CHAT — ردود المستخدم اللي رجعت من الشات لخيط الاستطلاع.
  const userReplies = await db.$queryRawUnsafe<UserReplyRow[]>(
    `SELECT * FROM "SurveyUserReply" ORDER BY "createdAt" ASC`,
  );
  const byResponse = (id: string) => ({
    replies: replies.filter((r) => r.surveyResponseId === id),
    grants: grants.filter((g) => g.surveyResponseId === id),
    userReplies: userReplies.filter((u) => u.surveyResponseId === id),
  });
  return NextResponse.json(
    { responses: responses.map((r) => ({ ...r, ...byResponse(r.id) })) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
