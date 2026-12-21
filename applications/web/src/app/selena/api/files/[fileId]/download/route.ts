import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { readFileBytes } from "@/lib/selena/user-files";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ fileId: string }> };

// GET /selena/api/files/:fileId/download — تنزيل الملف (attachment)
// FILES-FIX 2026-10-05: listUserFiles بترجّع downloadUrl للنزلة دي،
// لكن المسار نفسه مكنش موجود خالص (404) — اتضاف هنا. نفس قواعد
// الملكية بالظبط بتاعة /raw: مش ملكك = 404 بدون أي تسريب.
export async function GET(req: NextRequest, { params }: Params) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const { fileId } = await params;
  const data = await readFileBytes(uid, fileId);
  if (!data) {
    return NextResponse.json({ error: { code: 404, message: "الملف غير موجود" } }, { status: 404 });
  }
  const buf = Buffer.from(data.buf);
  const safeName = String(data.name || "file").replace(/[\r\n"\\]/g, "_").slice(0, 180);
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": data.mime || "application/octet-stream",
      "Content-Length": String(buf.length),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
