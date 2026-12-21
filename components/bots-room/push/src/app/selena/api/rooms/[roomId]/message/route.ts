import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import { authFail, notFound, ownerIdOf, ownRoom } from "@/lib/selena/bots-room";

export const dynamic = "force-dynamic";

// POST /selena/api/rooms/:id/message — owner sends a message into the room.
// It lands in the transcript; the next tick makes the bots respond to it.
// Sending into a stopped room is refused (the room is over).
export async function POST(req: NextRequest, ctx: { params: Promise<{ roomId: string }> }) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return NextResponse.json(authFail().body, { status: 401 });
  const { roomId } = await ctx.params;
  const room = await ownRoom(uid, roomId);
  if (!room) return NextResponse.json(notFound().body, { status: 404 });
  if (room.status === "stopped") {
    return NextResponse.json({ error: { code: 400, message: "الغرفة متوقفة — لا يمكن إرسال رسائل جديدة" } }, { status: 400 });
  }
  const body = await req.json().catch(() => ({}));
  const text = typeof body.message === "string" ? body.message.trim() : "";
  if (!text || text.length > 4000) {
    return NextResponse.json({ error: { code: 400, message: "رسالة مطلوبة (حتى 4000 حرف)" } }, { status: 400 });
  }
  const m = await db.roomMessage.create({ data: { roomId, role: "user", content: text, round: room.currentRound } });
  return NextResponse.json({ message: { id: m.id, role: m.role, content: m.content, createdAt: m.createdAt.toISOString() } });
}
