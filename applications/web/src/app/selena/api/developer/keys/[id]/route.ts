// DELETE /selena/api/developer/keys/[id] — إلغاء مفتاح (مالكه فقط)
import { NextRequest, NextResponse } from "next/server";
import { resolveUser, ownerFilterUserId } from "@/lib/selena/auth";
import { revokeApiKey } from "@/lib/selena/api-keys";

export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await resolveUser(req);
  if (!user.authenticated) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const uid = ownerFilterUserId(user);
  if (!uid) {
    return NextResponse.json({ error: { code: 401, message: "سجّل الدخول الأول" } }, { status: 401 });
  }
  const { id } = await ctx.params;
  const ok = await revokeApiKey(String(uid), String(id).slice(0, 80));
  if (!ok) {
    return NextResponse.json({ error: { code: 404, message: "المفتاح مش موجود" } }, { status: 404 });
  }
  return NextResponse.json({ revoked: true, id: String(id) });
}
