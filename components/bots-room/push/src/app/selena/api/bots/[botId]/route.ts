import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import { authFail, notFound, ownerIdOf, ownBot, botPublic } from "@/lib/selena/bots-room";

export const dynamic = "force-dynamic";

async function auth(req: NextRequest) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return null;
  return { user, uid };
}

// GET /selena/api/bots/:id — owner only, else 404 (no existence leak)
export async function GET(req: NextRequest, ctx: { params: Promise<{ botId: string }> }) {
  const a = await auth(req);
  if (!a) return NextResponse.json(authFail().body, { status: 401 });
  const { botId } = await ctx.params;
  const bot = await ownBot(a.uid, botId);
  if (!bot) return NextResponse.json(notFound().body, { status: 404 });
  return NextResponse.json({ bot: botPublic(bot) }, { headers: { "Cache-Control": "no-store" } });
}

// DELETE /selena/api/bots/:id — owner only; participants cascade, room
// transcripts keep their text with bot attribution cleared (SetNull).
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ botId: string }> }) {
  const a = await auth(req);
  if (!a) return NextResponse.json(authFail().body, { status: 401 });
  const { botId } = await ctx.params;
  const bot = await ownBot(a.uid, botId);
  if (!bot) return NextResponse.json(notFound().body, { status: 404 });
  await db.bot.delete({ where: { id: botId } });
  return NextResponse.json({ ok: true, deleted: botId });
}
