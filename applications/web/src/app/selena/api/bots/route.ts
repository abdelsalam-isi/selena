import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser } from "@/lib/selena/auth";
import {
  authFail, ownerIdOf, cleanName, cleanPersona,
  botPublic, MAX_BOTS_PER_USER,
} from "@/lib/selena/bots-room";
import {
  countOldOnlyBots, countForgeAgents, BOTFORGE_MAX_TOTAL_BOTS_PER_USER,
} from "@/lib/selena/botforge";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const AVATARS = ["🤖", "🦾", "✨", "🌟", "🧠", "💡"];

async function auth(req: NextRequest) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return null;
  return { user, uid };
}

// GET /selena/api/bots — own bots only
export async function GET(req: NextRequest) {
  const a = await auth(req);
  if (!a) return NextResponse.json(authFail().body, { status: 401 });
  const bots = await db.bot.findMany({ where: { userId: a.uid }, orderBy: { createdAt: "desc" } });
  return NextResponse.json({ bots: bots.map(botPublic) }, { headers: { "Cache-Control": "no-store" } });
}

// POST /selena/api/bots — create own bot (self-service; owner-scope only)
export async function POST(req: NextRequest) {
  const a = await auth(req);
  if (!a) return NextResponse.json(authFail().body, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const name = cleanName(body.name);
  const persona = cleanPersona(body.persona);
  const avatar = AVATARS.includes(body.avatar) ? body.avatar : "🤖";
  if (!name) return NextResponse.json({ error: { code: 400, message: "اسم البوت مطلوب (حتى 60 حرفًا)" } }, { status: 400 });
  if (!persona) return NextResponse.json({ error: { code: 400, message: "شخصية البوت مطلوبة (حتى 2000 حرف)" } }, { status: 400 });
  // FINISH (owner decision): old-bot allowance counts OLD bots only
  // (mirrored forge rows excluded), plus the combined 40 total.
  // If the forge registry table is absent (pre-migration), fall back
  // to the plain Bot count so the old cap still holds; the combined
  // check then simply does not apply yet (deploy must run the
  // registry migration before relying on it).
  let oldOnly: number;
  let forgeCount = 0;
  let registryOk = true;
  try {
    oldOnly = await countOldOnlyBots(a.uid);
  } catch {
    oldOnly = await db.bot.count({ where: { userId: a.uid } });
    registryOk = false;
  }
  if (oldOnly >= MAX_BOTS_PER_USER) {
    return NextResponse.json({ error: { code: 400, message: `وصلت للحد الأقصى (${MAX_BOTS_PER_USER} بوت)` } }, { status: 400 });
  }
  if (registryOk) {
    try {
      forgeCount = await countForgeAgents(a.uid);
    } catch {
      registryOk = false;
    }
  }
  if (registryOk && oldOnly + forgeCount >= BOTFORGE_MAX_TOTAL_BOTS_PER_USER) {
    return NextResponse.json({ error: { code: 400, message: `وصلت للحد الأقصى الإجمالي (${BOTFORGE_MAX_TOTAL_BOTS_PER_USER} بوت)` } }, { status: 400 });
  }
  const bot = await db.bot.create({ data: { userId: a.uid, name, persona, avatar } });
  return NextResponse.json({ bot: botPublic(bot) });
}
