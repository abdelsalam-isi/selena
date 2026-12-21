// POST /selena/api/botforge/:agentId/ask — explicit user turn to
// that user's own forge agent, via the choke-point helper only.
// NOTE (open item, see REPORT): ask turns are NOT billed by this
// layer — no price/policy change was authorised. Billing must be
// wired before any production enablement of ask.
import { NextRequest, NextResponse } from "next/server";
import {
  authBotforge, botforgeAuthFail, botforgeNotFound, botforgeRateCheck,
  ownForgeAgent, resolveUserRoot, dirSizeBytes, tryAcquireRun, releaseRun,
  runBotforgeHelper, BOTFORGE_STORAGE_QUOTA_BYTES,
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
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 20000) {
    return NextResponse.json({ error: { code: 400, message: "رسالة مطلوبة (حتى 20000 حرف)" } }, { status: 400 });
  }
  const resolved = resolveUserRoot(a.uid);
  if (!resolved || !fs.existsSync(resolved.root)) {
    return NextResponse.json({ error: { code: 503, message: "مساحة البوتات غير متاحة حاليًا" } }, { status: 503 });
  }
  if (dirSizeBytes(resolved.root) >= BOTFORGE_STORAGE_QUOTA_BYTES) {
    return NextResponse.json({ error: { code: 403, message: "تجاوزت حصة تخزين البوتات" } }, { status: 403 });
  }
  if (!tryAcquireRun(a.uid)) {
    return NextResponse.json({ error: { code: 429, message: "يوجد تشغيلان جاريان بالفعل لهذا المستخدم" } }, { status: 429 });
  }
  try {
    const helper = await runBotforgeHelper(resolved.root, { op: "ask", bot_id: agentId, text });
    if (!helper.ok) return NextResponse.json({ error: { code: 502, message: "فشل تنفيذ سؤال البوت" } }, { status: 502 });
    return NextResponse.json({ agentId, status: "done", reply: typeof helper.reply === "string" ? helper.reply : "" });
  } finally {
    releaseRun(a.uid);
  }
}
