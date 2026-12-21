// POST /selena/api/botforge/:agentId/ask — explicit user turn to
// that user's own forge agent, via the choke-point helper only.
// FINISH (2026-11-04): ask turns ARE billed exactly like chat turns:
// (1) the chat daily-budget pre-check (fail-closed 503 on counter
// failure, 429 when the daily+bank budget is exhausted — no admin
// bypass and no welcome bypass in this route, so no free ask slips
// through either exemption); (2) after the turn, the same
// chargeModelUsage() the engine uses, fed with whatever provider
// usage the helper reports, with a per-turn idempotency key. A
// usage-less (read-only) result is skipped by chargeModelUsage with
// no-provider-usage, exactly as usage-less engine turns are — see
// the finish report for the production-enablement gate this leaves.
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  authBotforge, botforgeAuthFail, botforgeNotFound, botforgeRateCheck,
  ownForgeAgent, resolveUserRoot, dirSizeBytes, tryAcquireRun, releaseRun,
  runBotforgeHelper, provisionPlatformKey, BOTFORGE_STORAGE_QUOTA_BYTES,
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
  // FINISH — billing pre-check, mirroring the chat route exactly:
  // daily+bank budget remaining must be > 0; counter failure is
  // fail-closed (503), exhaustion is 429. No admin/welcome bypass
  // in this route (it has no role/welcome concept by design).
  {
    const { resolveUserPlanId, dailyBudgetRemaining } = await import("@/lib/selena/plan-quota");
    const { combinedOverLimitMessage } = await import("@/lib/selena/plans");
    const effPlan = await resolveUserPlanId(a.uid, a.plan ?? null);
    const pre = await dailyBudgetRemaining(a.uid, effPlan);
    if (pre.unavailable) {
      return NextResponse.json(
        { error: { code: 503, type: "quota_unavailable", messageAr: "الخدمة غير متاحة مؤقتًا — لا يمكن بدء إجراء جديد حتى تعود، ولن يُخصم منك شيء عن هذه المحاولة. جرّب بعد قليل." }, quota: { used: 0, limit: pre.budget, source: "local" } },
        { status: 503 },
      );
    }
    if (pre.remaining <= 0) {
      return NextResponse.json(
        { error: { code: 429, type: "quota_exceeded", messageAr: combinedOverLimitMessage(effPlan, pre.used, pre.budget, pre.bank ?? 0) }, quota: { used: pre.used, limit: pre.budget, remaining: 0, bank: pre.bank ?? 0, bankCap: pre.bankCap ?? 0, source: "local" } },
        { status: 429 },
      );
    }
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
  // FINISH: ensure the platform key is present in this root before
  // any model turn (best-effort; a read-only result needs no key).
  await provisionPlatformKey(resolved.root);
  try {
    // WORKER C: the real helper ask is a READ-ONLY tool run
    // (cron list under the Bot profile); it returns result, never a
    // model reply, and the user text is deliberately NOT forwarded as
    // a "prompt" (the helper refuses prompts rather than fabricating
    // a model turn). reply here is that tool output, labelled below.
    // A future model-turn helper reports usage (+modelTurn true) and
    // is charged below exactly like an engine turn.
    const helper = await runBotforgeHelper(resolved.root, { op: "ask", bot_id: agentId, text });
    if (!helper.ok) return NextResponse.json({ error: { code: 502, message: "فشل تنفيذ سؤال البوت" } }, { status: 502 });
    const reply = typeof helper.reply === "string" ? helper.reply
      : typeof helper.result === "string" ? helper.result : "";
    // FINISH — post-turn charge, mirroring engine.ts: only DONE turns
    // with provider usage charge, and a charge failure never fails a
    // delivered turn (chargeModelUsage itself returns a skipped
    // outcome instead of throwing; the catch below is belt-and-braces).
    let billing: { charged: boolean; tokens: number; modelKey: string | null; skipped?: string } =
      { charged: false, tokens: 0, modelKey: null, skipped: "no-provider-usage" };
    try {
      const u = (helper.usage && typeof helper.usage === "object" ? helper.usage : null) as Record<string, unknown> | null;
      const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
      const inTok = u ? num(u.input_tokens ?? u.input) : null;
      const outTok = u ? num(u.output_tokens ?? u.output) : null;
      const reTok = u ? num(u.reasoning_tokens ?? u.reasoning) : null;
      if (inTok != null || outTok != null || reTok != null) {
        const { chargeModelUsage } = await import("@/lib/selena/plan-quota");
        const charged = await chargeModelUsage(
          a.uid,
          {
            model: typeof u?.model === "string" ? (u.model as string) : null,
            inputTokens: inTok, outputTokens: outTok, reasoningTokens: reTok,
          },
          `botforge-ask-${agentId}-${randomUUID()}`,
        );
        billing = { charged: charged.charged, tokens: charged.tokens, modelKey: charged.modelKey, ...(charged.skipped ? { skipped: charged.skipped } : {}) };
      }
    } catch {
      billing = { charged: false, tokens: 0, modelKey: null, skipped: "charge-db-failed" };
    }
    return NextResponse.json({ agentId, status: "done", reply,
      tool: typeof helper.tool === "string" ? helper.tool : null,
      readOnly: true, modelTurn: typeof helper.modelTurn === "boolean" ? helper.modelTurn : false,
      billing });
  } finally {
    releaseRun(a.uid);
  }
}
