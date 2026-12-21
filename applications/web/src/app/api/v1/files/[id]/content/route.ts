// GET /api/v1/files/{id}/content — تنزيل محتوى الملف (ملكية محققة قبل أي قراءة)
import { NextRequest, NextResponse } from "next/server";
import { authenticateApiRequest } from "@/lib/selena/api-auth";
import { readFileBytes } from "@/lib/selena/user-files";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await authenticateApiRequest(req, "files");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const { id } = await ctx.params;
  const data = await readFileBytes(String(auth.caller.user.userId), String(id).slice(0, 80));
  if (!data) return NextResponse.json({ error: { code: 404, message: "الملف مش موجود" } }, { status: 404 });
  return new NextResponse(new Uint8Array(data.buf), {
    headers: {
      "Content-Type": data.mime || "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(data.name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}
