import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { deleteUserFile, getFileStatus } from "@/lib/selena/user-files";

export const dynamic = "force-dynamic";

// PROMPT3-FINAL — GET /selena/api/files/[fileId]: حالة ملف واحد كاملة
// (status/ready/extraction/conversationId) — بلا بايتات. الواجهة يجب أن
// تقرأ ready من هنا قبل اعتبار الملف قابلًا للإرسال للمحرك؛ ظهوره في
// GET /files وحده ليس دليل جاهزية.
export async function GET(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const { fileId } = await params;
  const status = await getFileStatus(uid, fileId);
  if (!status) {
    return NextResponse.json({ error: { code: 404, message: "الملف غير موجود" } }, { status: 404 });
  }
  return NextResponse.json({ file: status }, { headers: { "Cache-Control": "no-store" } });
}

// ═══════════════════════════════════════════════════════════════════
// V28 — DELETE /selena/api/files/[fileId]
// حذف ملف من مساحة المستخدم (من القرص + سجل FileAsset) — ملكه بس:
// deleteUserFile بتفلتر بـ userId وبترجّع false لو مش ملكه → 404.
// ═══════════════════════════════════════════════════════════════════

type Params = { params: Promise<{ fileId: string }> };

export async function DELETE(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json(
      { error: { code: 401, message: "سجّل الدخول الأول" } },
      { status: 401 }
    );
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const { fileId } = await params;
  const ok = await deleteUserFile(uid, fileId);
  if (!ok) {
    // مش موجود أو مش بتاعك — نفس الرد (بدون تسريب وجود الملف)
    return NextResponse.json({ error: { code: 404, message: "الملف غير موجود" } }, { status: 404 });
  }
  return NextResponse.json({ deleted: true, fileId });
}
