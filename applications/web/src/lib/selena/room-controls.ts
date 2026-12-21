import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import { authFail, notFound, ownerIdOf, ownRoom } from "@/lib/selena/bots-room";
import { cancelRoomTurns } from "@/lib/selena/room-runner";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ roomId: string }> };

async function authRoom(req: NextRequest, ctx: Ctx) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return { err: 401 as const };
  const { roomId } = await ctx.params;
  const room = await ownRoom(uid, roomId);
  if (!room) return { err: 404 as const };
  return { uid, room };
}

export async function pauseRoom(req: NextRequest, ctx: Ctx) {
  const a = await authRoom(req, ctx);
  if ("err" in a) return NextResponse.json(a.err === 401 ? authFail().body : notFound().body, { status: a.err });
  if (a.room.status !== "active") {
    return NextResponse.json({ error: { code: 400, message: `لا يمكن الإيقاف المؤقت من حالة ${a.room.status}` } }, { status: 400 });
  }
  await db.room.update({ where: { id: a.room.id }, data: { status: "paused" } });
  return NextResponse.json({ ok: true, status: "paused" });
}

export async function resumeRoom(req: NextRequest, ctx: Ctx) {
  const a = await authRoom(req, ctx);
  if ("err" in a) return NextResponse.json(a.err === 401 ? authFail().body : notFound().body, { status: a.err });
  if (a.room.status !== "paused") {
    return NextResponse.json({ error: { code: 400, message: `لا يمكن الاستئناف من حالة ${a.room.status}` } }, { status: 400 });
  }
  await db.room.update({ where: { id: a.room.id }, data: { status: "active" } });
  return NextResponse.json({ ok: true, status: "active" });
}

export async function stopRoom(req: NextRequest, ctx: Ctx) {
  const a = await authRoom(req, ctx);
  if ("err" in a) return NextResponse.json(a.err === 401 ? authFail().body : notFound().body, { status: a.err });
  const cancelled = await cancelRoomTurns(a.room.id, a.uid);
  await db.room.update({ where: { id: a.room.id }, data: { status: "stopped" } });
  return NextResponse.json({ ok: true, status: "stopped", cancelled: cancelled.cancelled.length });
}

export async function cancelRoom(req: NextRequest, ctx: Ctx) {
  const a = await authRoom(req, ctx);
  if ("err" in a) return NextResponse.json(a.err === 401 ? authFail().body : notFound().body, { status: a.err });
  const cancelled = await cancelRoomTurns(a.room.id, a.uid);
  return NextResponse.json({ ok: true, cancelled: cancelled.cancelled, skipped: cancelled.skipped });
}
