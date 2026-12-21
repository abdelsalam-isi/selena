// GET /api/v1/files/{id} — ميتاداتا ملف (ملكية) · DELETE — حذف ملكي
import { NextRequest, NextResponse } from "next/server";
import { authenticateApiRequest } from "@/lib/selena/api-auth";
import { getFileForUser, deleteUserFile } from "@/lib/selena/user-files";

export const dynamic = "force-dynamic";

// ميتاداتا آمنة — بدون مسار القرص الداخلي
function meta(f: {
  id: string; name: string; mime: string; category: string; origin: string | null;
  size: number; createdAt: Date;
}) {
  return {
    id: f.id,
    name: f.name,
    mime: f.mime,
    category: f.category,
    origin: f.origin ?? null,
    size: f.size,
    createdAt: f.createdAt.toISOString(),
    contentUrl: `/api/v1/files/${f.id}/content`,
  };
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await authenticateApiRequest(req, "files");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const { id } = await ctx.params;
  const file = await getFileForUser(String(auth.caller.user.userId), String(id).slice(0, 80));
  if (!file) return NextResponse.json({ error: { code: 404, message: "الملف مش موجود" } }, { status: 404 });
  return NextResponse.json({ file: meta(file) }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await authenticateApiRequest(req, "files");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const { id } = await ctx.params;
  const ok = await deleteUserFile(String(auth.caller.user.userId), String(id).slice(0, 80));
  if (!ok) return NextResponse.json({ error: { code: 404, message: "الملف مش موجود" } }, { status: 404 });
  return NextResponse.json({ deleted: true, id: String(id) });
}
