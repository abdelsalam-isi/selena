import { NextRequest, NextResponse } from "next/server";
import { resolveUser } from "@/lib/selena/auth";
import { authFail, notFound, ownerIdOf, ownRoom } from "@/lib/selena/bots-room";
import { stopAutoRoom } from "@/lib/selena/room-autorunner";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST /selena/api/rooms/:id/auto/stop — stop the autonomous driver
// (owner only). Halts after the in-flight tick finishes; its message
// stands. Stopping an already-stopped driver is a no-op success.
export async function POST(req: NextRequest, ctx: { params: Promise<{ roomId: string }> }) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return NextResponse.json(authFail().body, { status: 401 });
  const { roomId } = await ctx.params;
  const room = await ownRoom(uid, roomId);
  if (!room) return NextResponse.json(notFound().body, { status: 404 });
  const { auto, wasRunning } = stopAutoRoom(roomId);
  return NextResponse.json({ auto, wasRunning });
}
