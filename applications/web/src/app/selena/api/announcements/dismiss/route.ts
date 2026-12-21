// POST /selena/api/announcements/dismiss — قبول/رفض نهائي للإعلان.
// CANDIDATE ONLY — 2026-11-15 (impl-card). لم يُنشر، لم يُركَّب حيًا.
// • action "accepted": ضغطة "اشترك" (تُستدعى قبل فتح صفحة الاشتراكات).
// • action "dismissed": ضغطة ✕ (إغلاق البطاقة).
// القرار الأول يُحفَظ ولا يُستبدَل؛ status يخفي البطاقة للأبد بعدها.
// الأمان كـ snooze تمامًا: الهوية من الجلسة فقط، لا userId من الجسم،
// غير المسجَّل → 401، وannouncementId يجب أن يساوي المعرّف الثابت.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { ANNOUNCEMENT_ID } from "@/lib/selena/announcement-gate-logic";
import { ensureAnnouncementTables, recordAnnouncementDecision } from "@/lib/selena/announcement-db";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const obj = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const announcementId = String(obj.announcementId ?? "");
  const action = String(obj.action ?? "");
  if (announcementId !== ANNOUNCEMENT_ID) {
    return NextResponse.json(
      { error: { code: 400, message: "إعلان غير معروف" } },
      { status: 400 },
    );
  }
  if (action !== "accepted" && action !== "dismissed") {
    return NextResponse.json(
      { error: { code: 400, message: "إجراء غير معروف" } },
      { status: 400 },
    );
  }
  await ensureAnnouncementTables();
  const row = await recordAnnouncementDecision({ userId: uid, action });
  return NextResponse.json({ ok: true, action: row.action });
}
