// POST /selena/api/announcements/impression — تسجيل ظهور البطاقة الفعلي.
// CANDIDATE ONLY — 2026-11-15 (impl-card). لم يُنشر، لم يُركَّب حيًا.
// على نمط /selena/api/survey/impression: الظهور الفعلي وحده يُسجَّل
// (لا استدعاء status)، منزوع التكرار لكل مستخدم في اليوم الواحد.
// الأمان كـ snooze تمامًا: الهوية من الجلسة فقط، غير المسجَّل → 401.
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { ANNOUNCEMENT_ID } from "@/lib/selena/announcement-gate-logic";
import { ensureAnnouncementTables, recordAnnouncementImpression } from "@/lib/selena/announcement-db";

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
  const trigger = String(obj.trigger ?? "unknown");
  if (announcementId !== ANNOUNCEMENT_ID) {
    return NextResponse.json(
      { error: { code: 400, message: "إعلان غير معروف" } },
      { status: 400 },
    );
  }
  await ensureAnnouncementTables();
  await recordAnnouncementImpression({ userId: uid, trigger });
  return NextResponse.json({ ok: true });
}
