// ═══════════════════════════════════════════════════════════════════
// CHAT-FILES-BOX 2026-10-06 (أمر المالك): ملفات المهمة — الصندوق اللي
// في الشات. GET /selena/api/sessions/{id}/files
//   → كل مرفقات الجلسة (اللي الوكيل عملها أو المستخدم رفعها) بملكية
//     محققة (الجلسة لازم تكون بتاعة المستخدم)، مع رابطي تحميل/معاينة.
// ═══════════════════════════════════════════════════════════════════
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const { id } = await params;
  const sid = String(id ?? "").trim().slice(0, 120);
  if (!sid || /[\/\\]|\.\./.test(sid)) {
    return NextResponse.json({ error: { code: 400, message: "معرّف جلسة غير صالح" } }, { status: 400 });
  }
  // الملكية: الجلسة لازم تكون بتاعة المستخدم (نفس رد غير الموجود — بلا تسريب)
  const sess = await db.chatSession.findFirst({ where: { id: sid, userId: String(uid) } });
  if (!sess) {
    return NextResponse.json({ error: { code: 404, message: "الجلسة غير موجودة" } }, { status: 404 });
  }
  const rows = await db.attachment.findMany({
    where: { sessionId: sid },
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json({
    sessionId: sid,
    count: rows.length,
    files: rows.map((r) => ({
      id: r.id,
      fileId: r.fileId ?? null,
      name: r.name,
      mime: r.mime,
      size: r.size,
      // DBLWRITE-20261116: "has bytes" now means retrievable bytes —
      // an inline blob OR a fileId pointer (bytes via
      // /files/:id/download — disk, else the single LibraryItem
      // copy). Rows written after fix #1 carry dataBase64="" by
      // design; that is not "no bytes".
      hasBytes: Boolean(r.fileId || (r.dataBase64 && r.dataBase64.length > 0)),
      downloadUrl: r.fileId ? `/selena/api/files/${encodeURIComponent(r.fileId)}/download` : null,
      previewUrl: r.fileId ? `/selena/api/files/${encodeURIComponent(r.fileId)}/raw` : null,
      createdAt: r.createdAt,
    })),
  });
}
