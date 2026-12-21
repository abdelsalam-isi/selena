import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { resolveUser, forwardCookie } from "@/lib/selena/auth";
import { reserveBillable, billingDeniedResponse } from "@/lib/selena/credits";
import { runTurn } from "@/lib/selena/engine";
import { checkDailyBudgetGate } from "@/lib/selena/budget-gate";
import { authFail, notFound, ownerIdOf, ownBot, botPersonaText } from "@/lib/selena/bots-room";
import { waitForAssistant } from "@/lib/selena/room-runner";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function auth(req: NextRequest) {
  const user = await resolveUser(req);
  const uid = ownerIdOf(user);
  if (!uid) return null;
  return { user, uid };
}

// GET /selena/api/bots/:id/chat — owner's 1:1 history with this bot
export async function GET(req: NextRequest, ctx: { params: Promise<{ botId: string }> }) {
  const a = await auth(req);
  if (!a) return NextResponse.json(authFail().body, { status: 401 });
  const { botId } = await ctx.params;
  const bot = await ownBot(a.uid, botId);
  if (!bot) return NextResponse.json(notFound().body, { status: 404 });
  if (!bot.chatSessionId) return NextResponse.json({ messages: [] }, { headers: { "Cache-Control": "no-store" } });
  const messages = await db.message.findMany({
    where: { sessionId: bot.chatSessionId },
    orderBy: { createdAt: "asc" },
    take: 200,
    select: { id: true, role: true, content: true, status: true, createdAt: true },
  });
  return NextResponse.json(
    { messages: messages.map((m) => ({ ...m, createdAt: m.createdAt.toISOString() })) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

// POST /selena/api/bots/:id/chat — REAL agent turn with the bot's persona.
// First turn of the bot's session carries the persona via session_context
// (proven channel); later turns reuse the same Hermes session history.
export async function POST(req: NextRequest, ctx: { params: Promise<{ botId: string }> }) {
  const a = await auth(req);
  if (!a) return NextResponse.json(authFail().body, { status: 401 });
  const { botId } = await ctx.params;
  const bot = await ownBot(a.uid, botId);
  if (!bot) return NextResponse.json(notFound().body, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const text = typeof body.message === "string" ? body.message.trim() : "";
  if (!text || text.length > 20000) {
    return NextResponse.json({ error: { code: 400, message: "رسالة مطلوبة (حتى 20000 حرف)" } }, { status: 400 });
  }
  // BILLING-INTEGRITY FIX (2026-11-04) — daily+bank pre-check before
  // any reserve/session/model call (bot chat previously had none).
  // Admin exemption and welcome/bank-rollover semantics preserved by
  // checkDailyBudgetGate; exhausted regular account -> 429/503, nothing created.
  const gate = await checkDailyBudgetGate(a.uid, a.user.plan, a.user.role);
  if (!gate.ok) {
    return NextResponse.json(
      { error: { code: gate.status, type: gate.status === 503 ? "quota_unavailable" : "quota_exceeded", messageAr: gate.messageAr }, quota: gate.quota },
      { status: gate.status }
    );
  }
  const reserve = await reserveBillable({ user: a.user, req, action: "chat", n: 1 });
  if (!reserve.ok) {
    const denied = billingDeniedResponse(reserve);
    return NextResponse.json(denied.body, { status: denied.status });
  }
  let chatSessionId = bot.chatSessionId;
  if (!chatSessionId) {
    const session = await db.chatSession.create({
      data: { title: `بوت: ${bot.name}`.slice(0, 80), mode: "chat", userId: a.uid },
    });
    chatSessionId = session.id;
    await db.bot.update({ where: { id: botId }, data: { chatSessionId } }).catch(() => undefined);
  }
  const assistantMessageId = await runTurn({
    sessionId: chatSessionId,
    userText: text,
    mode: "chat",
    cookie: forwardCookie(req),
    userId: a.uid,
    botPersona: botPersonaText(bot),
    user: { userId: a.uid, plan: a.user.plan, role: a.user.role, credits: a.user.credits ?? null },
  });
  if (reserve.usageId && assistantMessageId) {
    await db.creditUsage.update({ where: { id: reserve.usageId }, data: { messageId: assistantMessageId } }).catch(() => undefined);
  }
  const settled = await waitForAssistant(assistantMessageId);
  return NextResponse.json({
    messageId: assistantMessageId,
    sessionId: chatSessionId,
    status: settled.status,
    content: settled.status === "done" ? settled.content : "",
    error: settled.status === "done" ? null : settled.error,
  });
}
