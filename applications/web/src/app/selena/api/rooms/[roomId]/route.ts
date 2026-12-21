import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import { authFail, notFound, ownerIdOf, ownRoom } from "@/lib/selena/bots-room";

export const dynamic = "force-dynamic";

// DELETE /selena/api/rooms/:id — owner only, else 404 (no existence leak).
// Participants + transcripts cascade via schema; the participants'
// room-scoped ChatSessions (created per participant by room-runner)
// are deleted too so no orphan sessions remain.
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ roomId: string }> }) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return NextResponse.json(authFail().body, { status: 401 });
  const { roomId } = await ctx.params;
  const room = await ownRoom(uid, roomId);
  if (!room) return NextResponse.json(notFound().body, { status: 404 });
  const sessionIds = room.participants
    .map((p) => p.chatSessionId)
    .filter((x): x is string => !!x);
  if (sessionIds.length > 0) {
    await db.chatSession.deleteMany({ where: { id: { in: sessionIds }, userId: uid } }).catch(() => undefined);
  }
  await db.room.delete({ where: { id: roomId } });
  return NextResponse.json({ ok: true, deleted: roomId });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ roomId: string }> }) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return NextResponse.json(authFail().body, { status: 401 });
  const { roomId } = await ctx.params;
  const room = await ownRoom(uid, roomId);
  if (!room) return NextResponse.json(notFound().body, { status: 404 });
  const messages = await db.roomMessage.findMany({
    where: { roomId }, orderBy: { createdAt: "asc" }, take: 200,
  });
  const names = new Map(room.participants.map((p) => [p.botId, p.bot.name]));
  return NextResponse.json(
    {
      room: {
        id: room.id, title: room.title, status: room.status, maxRounds: room.maxRounds,
        currentRound: room.currentRound, createdAt: room.createdAt.toISOString(),
        bots: room.participants.map((p) => ({ id: p.bot.id, name: p.bot.name, avatar: p.bot.avatar })),
      },
      messages: messages.map((m) => ({
        id: m.id, role: m.role, content: m.content, round: m.round,
        botId: m.botId, botName: m.botId ? (names.get(m.botId) ?? null) : null,
        createdAt: m.createdAt.toISOString(),
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
