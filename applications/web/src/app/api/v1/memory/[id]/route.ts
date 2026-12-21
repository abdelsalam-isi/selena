// DELETE /api/v1/memory/{id} — حذف ملاحظة (مالكها فقط)
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authenticateApiRequest } from "@/lib/selena/api-auth";

export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await authenticateApiRequest(req, "memory");
  if (!auth.ok) return NextResponse.json({ error: { code: auth.code, message: auth.message } }, { status: auth.status });
  const uid = String(auth.caller.user.userId);
  const { id } = await ctx.params;
  const row = await db.memoryNote.findFirst({ where: { id: String(id).slice(0, 80), userId: uid } });
  if (!row) return NextResponse.json({ error: { code: 404, message: "الملاحظة مش موجودة" } }, { status: 404 });
  await db.memoryNote.delete({ where: { id: row.id } });
  return NextResponse.json({ deleted: true, id: row.id });
}
