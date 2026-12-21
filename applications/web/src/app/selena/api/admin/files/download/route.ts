import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { db } from "@/lib/db";
import { readFileBytes } from "@/lib/selena/user-files";

export const dynamic = "force-dynamic";

// GET /selena/api/admin/files/download — B7P1 (20261002): تنزيل حقيقي
// لصفوف ملفات الأدمن (library/attachment) بملكية محققة: الأدمن مسموح،
// والملف بيتقري بمالكه الفعلي (owner-scoped read) أو من نسخته
// المرمزة. مصدر «هرمس» مالوش مسار تنزيل — الواجهة ما بتعرضش زرار
// تنزيل له أصلًا (بدل اللينك الميت اللي كان بيرجع 404).
export async function GET(req: NextRequest) {
  const user = await resolveUser(req);
  if (!user.authenticated || (user.role !== "admin" && user.role !== "superadmin")) {
    return NextResponse.json(
      { error: { code: 403, message: "التنزيل ده متاح للإدارة بس" } },
      { status: 403 },
    );
  }
  const kind = req.nextUrl.searchParams.get("kind") ?? "";
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!id || !["library", "attachment"].includes(kind)) {
    return NextResponse.json(
      { error: { code: 400, message: "kind (library|attachment) و id مطلوبين" } },
      { status: 400 },
    );
  }

  let buf: Buffer | null = null;
  let name = "file";
  let mime = "application/octet-stream";

  try {
    if (kind === "library") {
      const row = await db.libraryItem.findUnique({
        where: { id },
        select: { userId: true, fileId: true, dataBase64: true, name: true, mime: true },
      });
      if (!row) return notFound();
      name = row.name;
      mime = row.mime || mime;
      buf = await ownerScoped(row.userId, row.fileId, row.dataBase64);
    } else {
      // attachment — المالك عبر جلسة الرسالة (السكالار sessionId)
      const row = await db.attachment.findUnique({
        where: { id },
        select: { sessionId: true, dataBase64: true, fileId: true, name: true, mime: true },
      });
      if (!row) return notFound();
      name = row.name;
      mime = row.mime || mime;
      let ownerId: string | null = null;
      if (row.sessionId) {
        const sess = await db.chatSession.findUnique({
          where: { id: row.sessionId },
          select: { userId: true },
        });
        ownerId = sess?.userId ?? null;
      }
      buf = await ownerScoped(ownerId, row.fileId, row.dataBase64);
    }
  } catch {
    return notFound();
  }

  if (!buf) return notFound();
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Content-Length": String(buf.length),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function notFound() {
  return NextResponse.json(
    { error: { code: 404, message: "الملف غير موجود أو محتواه مش متاح للتنزيل" } },
    { status: 404 },
  );
}

/** قراءة بملكية المالك الفعلي (FileAsset) أو فك النسخة المرمزة. */
async function ownerScoped(
  ownerId: string | null,
  fileId: string | null,
  dataBase64: string | null,
): Promise<Buffer | null> {
  if (ownerId && fileId) {
    const data = await readFileBytes(ownerId, fileId);
    if (data) return data.buf;
  }
  if (dataBase64) {
    try {
      return Buffer.from(dataBase64, "base64");
    } catch {
      return null;
    }
  }
  return null;
}
