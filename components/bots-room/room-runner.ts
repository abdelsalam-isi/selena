// BOTS-ROOM MVP — room turn orchestration, Selena-side only.
// No Hermes groups backend is used (it is admin-gated and refuses
// normal users — see the report). Each (room, bot) pair owns one Selena
// ChatSession, so each bot keeps its own Hermes context; the shared
// room transcript is carried in the tick prompt + stored in RoomMessage.
// Bounds: maxRounds (default 10, hard max 20) — no infinite loops.
// A tick is ONE bot turn; the caller polls the route, which waits for
// the turn to settle (≤280s) before persisting the bot message, so a
// RoomMessage is never written from a turn that did not complete.
import { db } from "@/lib/db";
import { runTurn, cancelTurn } from "./engine";
import { botPersonaText, ownRoom, MAX_ROOM_ROUNDS } from "./bots-room";

export const TURN_POLL_MS = 5_000;
export const TURN_WAIT_MAX_MS = 280_000;

export async function waitForAssistant(messageId: string, maxMs = TURN_WAIT_MAX_MS) {
  const t0 = Date.now();
  for (;;) {
    const row = await db.message.findUnique({
      where: { id: messageId },
      select: { status: true, content: true, error: true },
    }).catch(() => null);
    if (!row) return { status: "missing" as const, content: "", error: "message row missing" };
    if (row.status === "done" || row.status === "failed" || row.status === "cancelled") {
      return { status: row.status as "done" | "failed" | "cancelled", content: row.content ?? "", error: row.error ?? null };
    }
    if (Date.now() - t0 > maxMs) return { status: "timeout" as const, content: row.content ?? "", error: "turn wait timeout" };
    await new Promise((r) => setTimeout(r, TURN_POLL_MS));
  }
}

export function roomTranscriptLines(messages: { role: string; content: string; botId: string | null; botName?: string }[]): string {
  return messages
    .map((m) => {
      const who = m.role === "user" ? "المستخدم" : m.role === "system" ? "النظام" : m.botName ? `البوت «${m.botName}»` : "بوت";
      return `${who}: ${String(m.content).slice(0, 500)}`;
    })
    .join("\n");
}

export interface AdvanceResult {
  ok: boolean;
  botId?: string;
  botName?: string;
  messageId?: string;
  roomMessageId?: string;
  status?: string;
  error?: string;
  round?: number;
}

export async function advanceRoomTurn(
  roomId: string,
  uid: string,
  cookie: string,
  user: { plan: string; role: string; credits: number | null },
): Promise<AdvanceResult> {
  const room = await ownRoom(uid, roomId);
  if (!room) return { ok: false, error: "not_found" };
  if (room.status !== "active") return { ok: false, error: `room_not_active:${room.status}` };
  if (room.participants.length < 2) return { ok: false, error: "room_needs_two_bots" };
  if (room.currentRound >= room.maxRounds) {
    await db.room.update({ where: { id: roomId }, data: { status: "stopped" } }).catch(() => undefined);
    return { ok: false, error: "rounds_exhausted" };
  }
  const botCount = await db.roomMessage.count({ where: { roomId, role: "bot" } });
  const next = room.participants[botCount % room.participants.length];
  const bot = next.bot;
  const round = Math.floor(botCount / room.participants.length) + 1;
  const recent = await db.roomMessage.findMany({
    where: { roomId },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  const botNames = new Map(room.participants.map((p) => [p.botId, p.bot.name]));
  const tail = recent.slice(-12).map((m) => ({
    role: m.role,
    content: m.content,
    botId: m.botId,
    botName: m.botId ? botNames.get(m.botId) : undefined,
  }));
  const prompt =
    `أنت تشارك في غرفة محادثة جماعية مع بوتات أخرى ومستخدم. ` +
    `اسمك في الغرفة: «${bot.name}». ردّ بصفتك هذا البوت فقط، برسالة واحدة قصيرة وطبيعية ` +
    `تواصل الحوار، ولا تخرج عن شخصيتك، ولا تدّعِ أنك المستخدم أو بوت آخر.\n` +
    `آخر رسائل الغرفة:\n${roomTranscriptLines(tail) || "(الغرفة فارغة — ابدأ أنت الحوار بترحيب قصير)"}\n` +
    `اكتب رسالتك التالية الآن.`;
  let chatSessionId = next.chatSessionId;
  if (!chatSessionId) {
    const session = await db.chatSession.create({
      data: { title: `غرفة: ${room.title} — ${bot.name}`.slice(0, 80), mode: "chat", userId: uid },
    });
    chatSessionId = session.id;
    await db.roomParticipant.update({ where: { id: next.id }, data: { chatSessionId } }).catch(() => undefined);
  }
  const assistantMessageId = await runTurn({
    sessionId: chatSessionId,
    userText: prompt,
    mode: "chat",
    cookie,
    userId: uid,
    botPersona: botPersonaText(bot),
    user: { userId: uid, plan: user.plan, role: user.role, credits: user.credits ?? null },
  });
  const settled = await waitForAssistant(assistantMessageId);
  if (settled.status !== "done") {
    await db.roomMessage.create({
      data: {
        roomId,
        role: "system",
        content: `تعذّر دور البوت «${bot.name}» (الحالة: ${settled.status}${settled.error ? ` — ${String(settled.error).slice(0, 120)}` : ""}). لم تُنشر رسالة بوت وهمية.`,
        round,
      },
    }).catch(() => undefined);
    return { ok: false, botId: bot.id, botName: bot.name, messageId: assistantMessageId, status: settled.status, error: settled.error ?? settled.status, round };
  }
  const rm = await db.roomMessage.create({
    data: { roomId, botId: bot.id, role: "bot", content: settled.content, round },
  });
  await db.room.update({ where: { id: roomId }, data: { currentRound: round } }).catch(() => undefined);
  return { ok: true, botId: bot.id, botName: bot.name, messageId: assistantMessageId, roomMessageId: rm.id, status: "done", round };
}

export async function cancelRoomTurns(roomId: string, uid: string): Promise<{ cancelled: string[]; skipped: string[] }> {
  const room = await ownRoom(uid, roomId);
  if (!room) return { cancelled: [], skipped: [] };
  const sessionIds = room.participants.map((p) => p.chatSessionId).filter((x): x is string => !!x);
  if (!sessionIds.length) return { cancelled: [], skipped: [] };
  const streaming = await db.message.findMany({
    where: { sessionId: { in: sessionIds }, status: { in: ["streaming", "waiting"] } },
    select: { id: true },
  });
  const cancelled: string[] = [];
  const skipped: string[] = [];
  for (const m of streaming) {
    try {
      await cancelTurn(m.id);
      cancelled.push(m.id);
    } catch {
      skipped.push(m.id);
    }
  }
  return { cancelled, skipped };
}

export function clampRounds(v: unknown): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10);
  if (!Number.isFinite(n)) return 10;
  return Math.max(1, Math.min(MAX_ROOM_ROUNDS, n));
}
