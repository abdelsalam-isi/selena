// POST /selena/api/botforge/:agentId/share — export a readable
// template for the owner's OWN agent only (display name + persona,
// never history, never keys, never another user's data). This does
// NOT deliver the template to another user: cross-user sharing is
// not built, matching the bots-room rule.
import { NextRequest, NextResponse } from "next/server";
import {
  authBotforge, botforgeAuthFail, botforgeNotFound, botforgeRateCheck,
  ownForgeAgent, resolveUserRoot, tryAcquireRun, releaseRun,
  runBotforgeHelper,
} from "@/lib/selena/botforge";
import * as fs from "node:fs";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Ctx = { params: Promise<{ agentId: string }> };

export async function POST(req: NextRequest, ctx: Ctx) {
  const a = await authBotforge(req);
  if (!a) return NextResponse.json(botforgeAuthFail().body, { status: 401 });
  const rate = botforgeRateCheck(a.uid);
  if (!rate.ok) {
    return NextResponse.json(
      { error: { code: 429, message: "طلبات كتير أوي في وقت قصير — استنى شوية وجرّب تاني", retryAfterSec: rate.retryAfterSec } },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
    );
  }
  const { agentId } = await ctx.params;
  const row = await ownForgeAgent(a.uid, agentId);
  if (!row) return NextResponse.json(botforgeNotFound().body, { status: 404 });
  const resolved = resolveUserRoot(a.uid);
  if (!resolved || !fs.existsSync(resolved.root)) {
    return NextResponse.json({ error: { code: 503, message: "مساحة البوتات غير متاحة حاليًا" } }, { status: 503 });
  }
  if (!tryAcquireRun(a.uid)) {
    return NextResponse.json({ error: { code: 429, message: "يوجد تشغيلان جاريان بالفعل لهذا المستخدم" } }, { status: 429 });
  }
  try {
    const helper = await runBotforgeHelper(resolved.root, { op: "share", bot_id: agentId });
    if (!helper.ok) return NextResponse.json({ error: { code: 502, message: "فشل تصدير قالب البوت" } }, { status: 502 });
    return NextResponse.json({ agentId, template: helper.template ?? null });
  } finally {
    releaseRun(a.uid);
  }
}
