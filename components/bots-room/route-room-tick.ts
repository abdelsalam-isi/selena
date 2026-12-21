import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, forwardCookie } from "@/lib/selena/auth";
import { reserveBillable, billingDeniedResponse } from "@/lib/selena/credits";
import { authFail, notFound, ownerIdOf, ownRoom } from "@/lib/selena/bots-room";
import { advanceRoomTurn } from "@/lib/selena/room-runner";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// POST /selena/api/rooms/:id/tick — advance ONE bot turn (round-robin).
// The route waits for the turn to settle before replying, so the caller
// can poll GET room for the live transcript. Paused/stopped rooms refuse.
export async function POST(req: NextRequest, ctx: { params: Promise<{ roomId: string }> }) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return NextResponse.json(authFail().body, { status: 401 });
  const { roomId } = await ctx.params;
  const room = await ownRoom(uid, roomId);
  if (!room) return NextResponse.json(notFound().body, { status: 404 });
  if (room.status !== "active") {
    return NextResponse.json({ error: { code: 400, message: `الغرفة ليست نشطة (الحالة: ${room.status})` } }, { status: 400 });
  }
  const reserve = await reserveBillable({ user, req, action: "chat", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  const result = await advanceRoomTurn(roomId, uid, forwardCookie(req), {
    plan: user.plan, role: user.role, credits: user.credits ?? null,
  });
  if (result.messageId && reserve.usageId) {
    await db.creditUsage.update({ where: { id: reserve.usageId }, data: { messageId: result.messageId } }).catch(() => undefined);
  }
  if (result.error === "not_found") return NextResponse.json(notFound().body, { status: 404 });
  return NextResponse.json({ tick: result });
}
