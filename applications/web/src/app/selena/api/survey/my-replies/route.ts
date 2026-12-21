// GET /selena/api/survey/my-replies — ردود فريق سيلينا على استطلاعاتي + منحي.
// المستخدم بيشوف بياناته هو فقط: كل رد مرتبط بنص الشكوى/الكلام اللي بيجاوب
// عليه، مع إجمالي الكريدتس الممنوحة له من الاستطلاعات.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { ensureSurveyTables, type SurveyResponseRow } from "@/lib/selena/survey-db";

export const dynamic = "force-dynamic";

type ReplyRow = { id: string; surveyResponseId: string; replierUserId: string; text: string; createdAt: string };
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
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  await ensureSurveyTables();
  const mine = await db.$queryRawUnsafe<SurveyResponseRow[]>(
    `SELECT * FROM "SurveyResponse" WHERE "userId" = ? ORDER BY "createdAt" DESC`,
    uid,
  );
  const ids = mine.map((r) => r.id);
  let replies: ReplyRow[] = [];
  let grants: GrantRow[] = [];
  if (ids.length) {
    const placeholders = ids.map(() => "?").join(",");
    replies = await db.$queryRawUnsafe<ReplyRow[]>(
      `SELECT * FROM "SurveyReply" WHERE "surveyResponseId" IN (${placeholders}) ORDER BY "createdAt" DESC`,
      ...ids,
    );
    grants = await db.$queryRawUnsafe<GrantRow[]>(
      `SELECT * FROM "SurveyCreditGrant" WHERE "surveyResponseId" IN (${placeholders}) ORDER BY "createdAt" DESC`,
      ...ids,
    );
  }
  // المُطبَّق فعلًا فقط: سجل محلي (ساندبوكس) أو محفظة حقيقية — أي حالة
  // أخرى (recorded_pending_billing القديمة، wallet_failed) تدقيق فقط.
  const appliedTotal = grants
    .filter((g) => g.status === "applied_local_ledger" || g.status === "applied_wallet")
    .reduce((sum, g) => sum + g.amount, 0);
  const withContext = replies.map((r) => {
    const parent = mine.find((m) => m.id === r.surveyResponseId);
    return {
      ...r,
      inReplyTo: parent
        ? {
            problemText: parent.problemText,
            testimonial: parent.testimonial,
            createdAt: parent.createdAt,
          }
        : null,
    };
  });
  return NextResponse.json(
    { replies: withContext, grants, appliedTotal },
    { headers: { "Cache-Control": "no-store" } },
  );
}
