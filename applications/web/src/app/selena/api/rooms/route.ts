import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import {
  authFail, ownerIdOf, cleanName, MAX_ROOM_BOTS,
} from "@/lib/selena/bots-room";
import { clampRounds } from "@/lib/selena/room-runner";

export const dynamic = "force-dynamic";

async function auth(req: NextRequest) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return null;
  return { user, uid };
}

// GET /selena/api/rooms — own rooms only
export async function GET(req: NextRequest) {
  const a = await auth(req);
  if (!a) return NextResponse.json(authFail().body, { status: 401 });
  const rooms = await db.room.findMany({
    where: { userId: a.uid },
    orderBy: { createdAt: "desc" },
    include: { participants: { include: { bot: true }, orderBy: { order: "asc" } } },
  });
  return NextResponse.json(
    {
      rooms: rooms.map((r) => ({
        id: r.id, title: r.title, status: r.status, maxRounds: r.maxRounds,
        currentRound: r.currentRound, createdAt: r.createdAt.toISOString(),
        bots: r.participants.map((p) => ({ id: p.bot.id, name: p.bot.name, avatar: p.bot.avatar })),
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

// POST /selena/api/rooms — create a room from OWN bots only (2..6).
// A bot id that is not owned makes the whole create 404 — the caller
// cannot probe which ids exist.
export async function POST(req: NextRequest) {
  const a = await auth(req);
  if (!a) return NextResponse.json(authFail().body, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const title = cleanName(body.title, 80) ?? "غرفة وكلاء";
  const rawBotIds: unknown = (body as { botIds?: unknown }).botIds;
  const rawIds = Array.isArray(rawBotIds) ? rawBotIds.filter((x): x is string => typeof x === "string") : [];
  const botIds = Array.from(new Set(rawIds));
  if (botIds.length < 2 || botIds.length > MAX_ROOM_BOTS) {
    return NextResponse.json({ error: { code: 400, message: `الغرفة تحتاج من 2 إلى ${MAX_ROOM_BOTS} بوتات` } }, { status: 400 });
  }
  const owned = await db.bot.findMany({ where: { id: { in: botIds }, userId: a.uid }, select: { id: true } });
  if (owned.length !== botIds.length) {
    return NextResponse.json({ error: { code: 404, message: "غير موجود" } }, { status: 404 });
  }
  const maxRounds = clampRounds(body.maxRounds);
  const room = await db.room.create({
    data: {
      userId: a.uid, title, maxRounds,
      participants: { create: botIds.map((botId, i) => ({ botId, order: i })) },
    },
    include: { participants: { include: { bot: true }, orderBy: { order: "asc" } } },
  });
  return NextResponse.json({
    room: {
      id: room.id, title: room.title, status: room.status, maxRounds: room.maxRounds,
      currentRound: room.currentRound,
      bots: room.participants.map((p) => ({ id: p.bot.id, name: p.bot.name, avatar: p.bot.avatar })),
    },
  });
}
