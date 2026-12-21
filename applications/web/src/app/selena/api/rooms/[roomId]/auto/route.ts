import { NextRequest, NextResponse } from "next/server";
import { resolveUser, forwardCookie } from "@/lib/selena/auth";
import { authFail, notFound, ownerIdOf, ownRoom } from "@/lib/selena/bots-room";
import { startAutoRoom, getAutoStatus, clampPauseMs } from "@/lib/selena/room-autorunner";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /selena/api/rooms/:id/auto — autonomous-driver status (owner only).
export async function GET(req: NextRequest, ctx: { params: Promise<{ roomId: string }> }) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return NextResponse.json(authFail().body, { status: 401 });
  const { roomId } = await ctx.params;
  const room = await ownRoom(uid, roomId);
  if (!room) return NextResponse.json(notFound().body, { status: 404 });
  return NextResponse.json({ auto: getAutoStatus(roomId) });
}

// POST /selena/api/rooms/:id/auto — start the autonomous driver
// (owner only). The driver calls the existing tick route over loopback
// HTTP, so billing/auth/ownership stay identical to manual ticks.
// A non-active room refuses here; the loop itself re-checks every tick.
export async function POST(req: NextRequest, ctx: { params: Promise<{ roomId: string }> }) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return NextResponse.json(authFail().body, { status: 401 });
  const { roomId } = await ctx.params;
  const room = await ownRoom(uid, roomId);
  if (!room) return NextResponse.json(notFound().body, { status: 404 });
  if (room.status !== "active") {
    return NextResponse.json({ error: { code: 400, message: "الغرفة ليست نشطة الآن." } }, { status: 400 });
  }
  const body = await req.json().catch(() => ({}));
  const pauseMs = clampPauseMs(body.pauseMs);
  const baseUrl = `http://127.0.0.1:${process.env.PORT ?? "3100"}`;
  const auto = startAutoRoom(roomId, uid, forwardCookie(req), pauseMs, baseUrl);
  return NextResponse.json({ auto });
}
