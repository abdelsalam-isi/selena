// POST /selena/api/survey/snooze — CLOSED (S5 2026-11-14).
// The 2026-11-11 survey fix removed every snooze path from the modal UI
// (no X, no "ذكّرني بعدين", no ESC, no backdrop close) — but this
// server endpoint stayed LIVE: any signed-in user (or script) could
// still POST here and hide the mandatory modal for 7 days, and the
// status route still honors SurveySnooze rows. SurveySnooze held 0 rows
// at inspection, so nothing is snoozed today — but the backdoor was
// open. It now answers 410 Gone. The status route keeps honoring
// pre-existing rows (none exist); deleting the SurveySnooze table is a
// separate, owner-approved data decision — NOT done here.
// (Target tree: /opt/selena-web — patch kept with the S5 candidates
// for one review pass; apply + deploy under the standing protocol.)
import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  return NextResponse.json(
    { error: { code: 410, message: "التأجيل مغلق — الاستطلاع إجباري" } },
    { status: 410 }
  );
}
