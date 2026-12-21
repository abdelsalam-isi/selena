// GET/PATCH/DELETE /selena/api/botforge/:agentId — owner only, else
// the identical 404 for missing vs foreign ids (no existence leak).
import * as fs from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  authBotforge, botforgeAuthFail, botforgeNotFound, botforgeRateCheck,
  ownForgeAgent, updateForgeAgent, deleteForgeAgent, forgeAgentPublic,
  resolveUserRoot, dirSizeBytes, tryAcquireRun, releaseRun,
  runBotforgeHelper, cleanName, cleanPersona, validateRoutines,
  BOTFORGE_STORAGE_QUOTA_BYTES,
} from "@/lib/selena/botforge";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Ctx = { params: Promise<{ agentId: string }> };

function rateDenied(rate: { ok: boolean; retryAfterSec: number }) {
  return NextResponse.json(
    { error: { code: 429, message: "طلبات كتير أوي في وقت قصير — استنى شوية وجرّب تاني", retryAfterSec: rate.retryAfterSec } },
    { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
  );
}

// Root must already exist for an existing agent; a missing root is a
// DROPPED root (fail closed: 503, never re-provision silently, never
// fall back to any shared/global root).
function existingRoot(uid: string): string | null {
  const resolved = resolveUserRoot(uid);
  if (!resolved) return null;
  try {
    if (!fs.existsSync(resolved.root)) return null;
  } catch {
    return null;
  }
  return resolved.root;
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const a = await authBotforge(req);
  if (!a) return NextResponse.json(botforgeAuthFail().body, { status: 401 });
  const { agentId } = await ctx.params;
  const row = await ownForgeAgent(a.uid, agentId);
  if (!row) return NextResponse.json(botforgeNotFound().body, { status: 404 });
  return NextResponse.json({ agent: forgeAgentPublic(row) }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const a = await authBotforge(req);
  if (!a) return NextResponse.json(botforgeAuthFail().body, { status: 401 });
  const rate = botforgeRateCheck(a.uid);
  if (!rate.ok) return rateDenied(rate);
  const { agentId } = await ctx.params;
  const row = await ownForgeAgent(a.uid, agentId);
  if (!row) return NextResponse.json(botforgeNotFound().body, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const displayName = body.displayName !== undefined || body.name !== undefined
    ? cleanName(body.displayName ?? body.name) : row.displayName;
  const persona = body.persona !== undefined ? cleanPersona(body.persona) : row.persona;
  if (displayName === null || persona === null) {
    return NextResponse.json({ error: { code: 400, message: "اسم أو شخصية غير صالحة" } }, { status: 400 });
  }
  const routinesCheck = validateRoutines(body);
  if (!routinesCheck.ok) return NextResponse.json({ error: { code: 400, message: routinesCheck.message } }, { status: 400 });
  const root = existingRoot(a.uid);
  if (!root) return NextResponse.json({ error: { code: 503, message: "مساحة البوتات غير متاحة حاليًا" } }, { status: 503 });
  if (dirSizeBytes(root) >= BOTFORGE_STORAGE_QUOTA_BYTES) {
    return NextResponse.json({ error: { code: 403, message: "تجاوزت حصة تخزين البوتات" } }, { status: 403 });
  }
  if (!tryAcquireRun(a.uid)) {
    return NextResponse.json({ error: { code: 429, message: "يوجد تشغيلان جاريان بالفعل لهذا المستخدم" } }, { status: 429 });
  }
  try {
    const helper = await runBotforgeHelper(root, {
      op: "update", bot_id: agentId, display_name: displayName, persona,
      // WORKER C: same soul_md mapping as create (see create route).
      soul_md: persona,
      routines: Array.isArray(body.routines) ? body.routines : undefined,
      explicit_fast_schedule: body.explicitFastSchedule === true,
    });
    if (!helper.ok) return NextResponse.json({ error: { code: 502, message: "فشل تحديث البوت" } }, { status: 502 });
    await updateForgeAgent(a.uid, agentId, displayName, persona);
    if (row.selenaBotId) {
      await db.bot.update({
        where: { id: row.selenaBotId },
        data: { name: displayName, persona },
      }).catch(() => undefined);
    }
    const updated = await ownForgeAgent(a.uid, agentId);
    return NextResponse.json({ agent: updated ? forgeAgentPublic(updated) : forgeAgentPublic({ ...row, displayName, persona }) });
  } finally {
    releaseRun(a.uid);
  }
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const a = await authBotforge(req);
  if (!a) return NextResponse.json(botforgeAuthFail().body, { status: 401 });
  const rate = botforgeRateCheck(a.uid);
  if (!rate.ok) return rateDenied(rate);
  const { agentId } = await ctx.params;
  const row = await ownForgeAgent(a.uid, agentId);
  if (!row) return NextResponse.json(botforgeNotFound().body, { status: 404 });
  const root = existingRoot(a.uid);
  if (!root) return NextResponse.json({ error: { code: 503, message: "مساحة البوتات غير متاحة حاليًا" } }, { status: 503 });
  if (!tryAcquireRun(a.uid)) {
    return NextResponse.json({ error: { code: 429, message: "يوجد تشغيلان جاريان بالفعل لهذا المستخدم" } }, { status: 429 });
  }
  try {
    const helper = await runBotforgeHelper(root, { op: "delete", bot_id: agentId });
    // "not_found" inside the owner's own root is idempotent: the
    // profile is already gone, so the registry row may be removed.
    // WORKER C: the real helper spells the missing-profile error
    // "not found"; the stub spelled it "not_found". Both mean the
    // profile is already gone, so both are idempotent here.
    if (!helper.ok && helper.error !== "not_found" && helper.error !== "not found") {
      return NextResponse.json({ error: { code: 502, message: "فشل حذف البوت" } }, { status: 502 });
    }
    if (row.selenaBotId) {
      const bot = await db.bot.findUnique({ where: { id: row.selenaBotId } }).catch(() => null);
      if (bot && bot.userId === a.uid) await db.bot.delete({ where: { id: row.selenaBotId } }).catch(() => undefined);
    }
    await deleteForgeAgent(a.uid, agentId);
    return NextResponse.json({ ok: true, deleted: agentId });
  } finally {
    releaseRun(a.uid);
  }
}
