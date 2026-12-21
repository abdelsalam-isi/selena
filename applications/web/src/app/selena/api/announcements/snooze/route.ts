// POST /selena/api/announcements/snooze — تأجيل الإعلان 24 ساعة ("فكرني بعدين").
// CANDIDATE ONLY — 2026-11-15 (impl-card). لم يُنشر، لم يُركَّب حيًا.
// تأجيل حقيقي خادمي (AnnouncementSnooze، صف واحد لكل مستخدم+إعلان)
// فيصمد أمام إعادة التشغيل والأجهزة؛ status يخفي البطاقة حتى انتهائه.
// ── أمان (عكس شكل الباب الخلفي في /selena/api/survey/snooze، S5 F-D1) ──
// • الهوية من الجلسة فقط (resolveUser + ownerFilterUserId) — لا يُؤخذ
//   أي userId من الجسم إطلاقًا؛ حقل userId في الجسم (إن وُجد) يُتجاهل.
// • الجسم يحمل announcementId فقط، ويجب أن يساوي المعرّف الثابت،
//   وإلا 400 — فلا يمكن تأجيل إعلان آخر أو مستخدم آخر.
// • غير المسجَّل → 401. لا userId في الرد غير هوية المتصل نفسه.
// المدة ثابتة 24 ساعة — لا يأخذ الجسم مدة من العميل.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { ANNOUNCEMENT_ID } from "@/lib/selena/announcement-gate-logic";
import { ensureAnnouncementTables, snoozeAnnouncement } from "@/lib/selena/announcement-db";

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
  const announcementId =
    body && typeof body === "object" && "announcementId" in body
      ? String((body as { announcementId?: unknown }).announcementId ?? "")
      : "";
  if (announcementId !== ANNOUNCEMENT_ID) {
    return NextResponse.json(
      { error: { code: 400, message: "إعلان غير معروف" } },
      { status: 400 },
    );
  }
  await ensureAnnouncementTables();
  // NOTE: any `userId` field in the body is deliberately ignored — the
  // snooze always applies to the authenticated caller (uid) only.
  const row = await snoozeAnnouncement(uid, ANNOUNCEMENT_ID);
  return NextResponse.json({ ok: true, snoozedUntil: row.snoozeUntil });
}
