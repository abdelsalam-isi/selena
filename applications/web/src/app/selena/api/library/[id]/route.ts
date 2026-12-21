import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { getFileStatus } from "@/lib/selena/user-files";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

// العزل: العنصر بيتقرا/يتمسح بمالكه بس — صفوف الميراث (null) بتاعة
// السندبوكس متاحة لمستخدم الـdev. المستخدم الحقيقي عمره ما يوصل
// لأصول مستخدم تاني (404 بدل التسريب).
function canAccess(item: { userId: string | null }, uid: string | null): boolean {
  if (item.userId === uid) return true;
  if (uid === "dev" && item.userId === null) return true;
  return false;
}

export async function GET(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  const { id } = await params;
  const item = await db.libraryItem.findUnique({ where: { id } });
  if (!item || !canAccess(item, uid)) {
    return NextResponse.json({ error: { code: 404, message: "العنصر مش موجود" } }, { status: 404 });
  }
  // PROMPT3-FINAL — حالة الأصل المرتبط بعقد الملفات الموحّد (إضافي فقط).
  let fileStatus: unknown = undefined;
  if (item.fileId) {
    const st = await getFileStatus(uid ?? "", item.fileId).catch(() => null);
    fileStatus = st ? { status: st.status, ready: st.ready, extraction: st.extraction } : { status: "failed", ready: false };
  } else if (item.dataBase64) {
    fileStatus = { status: "ready", ready: true, extraction: "pending" };
  } else {
    fileStatus = { status: "unknown", ready: false };
  }
  return NextResponse.json({
    id: item.id,
    fileId: item.fileId,
    fileStatus,
    type: item.type,
    origin: item.origin,
    name: item.name,
    url: item.url,
    mime: item.mime,
    size: item.size,
    dataBase64: item.dataBase64 ?? undefined,
    dataUrl:
      item.dataBase64 && item.mime
        ? `data:${item.mime};base64,${item.dataBase64}`
        : item.url ?? undefined,
    createdAt: item.createdAt.toISOString(),
  });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  const { id } = await params;
  const item = await db.libraryItem.findUnique({ where: { id } });
  if (!item || !canAccess(item, uid)) {
    return NextResponse.json({ error: { code: 404, message: "العنصر مش موجود" } }, { status: 404 });
  }
  await db.libraryItem.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
