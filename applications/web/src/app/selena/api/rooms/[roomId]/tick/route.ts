import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, forwardCookie } from "@/lib/selena/auth";
import { reserveBillable, billingDeniedResponse } from "@/lib/selena/credits";
import { authFail, notFound, ownerIdOf, ownRoom } from "@/lib/selena/bots-room";
import { advanceRoomTurn } from "@/lib/selena/room-runner";
import { checkDailyBudgetGate } from "@/lib/selena/budget-gate";
import { claimRoomTick, releaseRoomTick } from "@/lib/selena/room-autorunner";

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
    return NextResponse.json({ error: { code: 400, message: `الغرفة ليست نشطة الآن.` } }, { status: 400 });
  }
  // TEAMROOMS-2 — per-room ticking claim: a manual tick must never run
  // concurrently with an autonomous tick (or another manual tick) for
  // the same room — both pick the next bot by message count, so two
  // concurrent advances could double-turn or interleave. 409 is a
  // race guard only; the UI disables the tick button while auto runs.
  if (!claimRoomTick(roomId)) {
    return NextResponse.json({ error: { code: 409, message: "دور آخر شغّال الآن لهذه الغرفة — انتظر انتهاءه ثم أعد المحاولة" } }, { status: 409 });
  }
  try {
    return await runTick(req, user, uid, roomId);
  } finally {
    releaseRoomTick(roomId);
  }
}

async function runTick(req: NextRequest, user: Awaited<ReturnType<typeof resolveUser>>, uid: string, roomId: string) {
  // BILLING-INTEGRITY FIX (2026-11-04) — daily+bank pre-check before
  // any reserve/turn (room tick previously had none; round must not
  // advance on an exhausted account). Admin/welcome/rollover preserved.
  const gate = await checkDailyBudgetGate(uid, user.plan, user.role);
  if (!gate.ok) {
    return NextResponse.json(
      { error: { code: gate.status, type: gate.status === 503 ? "quota_unavailable" : "quota_exceeded", messageAr: gate.messageAr }, quota: gate.quota },
      { status: gate.status }
    );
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
