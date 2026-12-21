// POST/GET /selena/api/botforge — explicit user-initiated ops only.
// Client-supplied user_id / HERMES_HOME / profile_path fields are
// NEVER read here; identity and root come from the session only.
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  authBotforge, botforgeAuthFail, botforgeRateCheck,
  countForgeAgents, countTotalBots, listForgeAgents, insertForgeAgent, forgeAgentPublic,
  newAgentId, validateRoutines, ensureUserRoot, dirSizeBytes,
  tryAcquireRun, releaseRun, runBotforgeHelper, cleanName, cleanPersona,
  provisionPlatformKey,
  BOTFORGE_MAX_BOTS_PER_USER, BOTFORGE_MAX_TOTAL_BOTS_PER_USER, BOTFORGE_STORAGE_QUOTA_BYTES,
} from "@/lib/selena/botforge";
import { botPublic } from "@/lib/selena/bots-room";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const a = await authBotforge(req);
  if (!a) return NextResponse.json(botforgeAuthFail().body, { status: 401 });
  const agents = await listForgeAgents(a.uid);
  return NextResponse.json(
    { agents: agents.map(forgeAgentPublic) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const a = await authBotforge(req);
  if (!a) return NextResponse.json(botforgeAuthFail().body, { status: 401 });
  const rate = botforgeRateCheck(a.uid);
  if (!rate.ok) {
    return NextResponse.json(
      { error: { code: 429, message: "طلبات كتير أوي في وقت قصير — استنى شوية وجرّب تاني", retryAfterSec: rate.retryAfterSec } },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
    );
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  // NOTE: body.user_id, body.HERMES_HOME, body.profile_path are
  // deliberately never read. See lib/botforge.ts header.
  const displayName = cleanName(body.displayName ?? body.name);
  const persona = cleanPersona(body.persona);
  if (!displayName) return NextResponse.json({ error: { code: 400, message: "اسم البوت مطلوب (حتى 60 حرفًا)" } }, { status: 400 });
  if (!persona) return NextResponse.json({ error: { code: 400, message: "شخصية البوت مطلوبة (حتى 2000 حرف)" } }, { status: 400 });
  const routinesCheck = validateRoutines(body);
  if (!routinesCheck.ok) return NextResponse.json({ error: { code: 400, message: routinesCheck.message } }, { status: 400 });
  const count = await countForgeAgents(a.uid);
  if (count >= BOTFORGE_MAX_BOTS_PER_USER) {
    return NextResponse.json({ error: { code: 400, message: `وصلت للحد الأقصى (${BOTFORGE_MAX_BOTS_PER_USER} بوت)` } }, { status: 400 });
  }
  // FINISH (owner decision): combined cap — 20 old + 20 forge = 40 total.
  const total = await countTotalBots(a.uid);
  if (total >= BOTFORGE_MAX_TOTAL_BOTS_PER_USER) {
    return NextResponse.json({ error: { code: 400, message: `وصلت للحد الأقصى الإجمالي (${BOTFORGE_MAX_TOTAL_BOTS_PER_USER} بوت)` } }, { status: 400 });
  }
  const root = ensureUserRoot(a.uid);
  if (!root) {
    return NextResponse.json({ error: { code: 503, message: "مساحة البوتات غير متاحة حاليًا" } }, { status: 503 });
  }
  if (dirSizeBytes(root) >= BOTFORGE_STORAGE_QUOTA_BYTES) {
    return NextResponse.json({ error: { code: 403, message: "تجاوزت حصة تخزين البوتات" } }, { status: 403 });
  }
  if (!tryAcquireRun(a.uid)) {
    return NextResponse.json({ error: { code: 429, message: "يوجد تشغيلان جاريان بالفعل لهذا المستخدم" } }, { status: 429 });
  }
  const agentId = newAgentId();
  try {
    const helper = await runBotforgeHelper(root, {
      op: "create",
      bot_id: agentId,
      display_name: displayName,
      persona,
      // WORKER C: the real helper stores persona text only via soul_md
      // (it ignores a bare "persona" field); without this the created
      // profile kept the template SOUL while the DB held the persona.
      soul_md: persona,
      routines: Array.isArray(body.routines) ? body.routines : [],
      explicit_fast_schedule: body.explicitFastSchedule === true,
    });
    if (!helper.ok || helper.bot_id !== agentId) {
      return NextResponse.json({ error: { code: 502, message: "فشل إنشاء البوت" } }, { status: 502 });
    }
    // Forge profile exists now; mirror it as a user-facing Selena Bot
    // row so it shows in بوتاتي. If either DB write fails, roll the
    // helper profile back (best effort) and report 502 — never claim
    // a bot that does not exist in both places.
    let botRow: { id: string; name: string; persona: string; avatar: string; createdAt: Date } | null = null;
    try {
      botRow = await db.bot.create({ data: { userId: a.uid, name: displayName, persona, avatar: "🤖" } });
      const now = new Date().toISOString();
      await insertForgeAgent({
        agentId, ownerUserId: a.uid, selenaBotId: botRow.id,
        displayName, persona, forgeProfileId: agentId, createdAt: now, updatedAt: now,
      });
    } catch {
      if (botRow) await db.bot.delete({ where: { id: botRow.id } }).catch(() => undefined);
      await runBotforgeHelper(root, { op: "delete", bot_id: agentId }).catch(() => undefined);
      return NextResponse.json({ error: { code: 502, message: "فشل تسجيل البوت" } }, { status: 502 });
    }
    // FINISH: provision the platform API key (name/value from server
    // env only) into this user's own root .env, best-effort. The
    // response carries only the boolean, never any key material.
    const platformKeyProvisioned = await provisionPlatformKey(root);
    return NextResponse.json({
      agent: forgeAgentPublic({
        agentId, ownerUserId: a.uid, selenaBotId: botRow.id,
        displayName, persona, forgeProfileId: agentId,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      }),
      bot: botPublic(botRow),
      platformKeyProvisioned,
    });
  } finally {
    releaseRun(a.uid);
  }
}
