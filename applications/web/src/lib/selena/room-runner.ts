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
import { checkDailyBudgetGate } from "./budget-gate";
import { waitForTurnSettled } from "./turn-settled";

// TEAMROOMS-2 — the old 5s poll is kept as an exported constant for
// compatibility only; waitForAssistant no longer sleeps on it.
export const TURN_POLL_MS = 5_000;
export const TURN_WAIT_MAX_MS = 280_000;
// Safety-net interval: if a settle event is missed (turn finalised in
// another process, or notify landed just before the row write —
// finishTurn runs before the terminal row update in the Hermes
// branches), the waiter re-reads the row at most this late. 50ms keeps
// the extra DB load trivial (one single-row lookup per outstanding
// turn, only while that turn is outstanding) while the common case
// wakes on the event within milliseconds plus at most one grace read.
export const TURN_EVENT_FALLBACK_MS = 50;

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
    // Event-driven wait: finishTurn() notifies the moment the Hermes
    // WS turn finalises (same process); the timeout is only the
    // safety net for a missed event — never the primary mechanism.
    await waitForTurnSettled(messageId, TURN_EVENT_FALLBACK_MS);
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
  // UX-429-MESSAGE (2026-11-04) — optional: the friendly gate sentence,
  // present only on the defense-in-depth budget-gate failure below.
  messageAr?: string;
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
  // BILLING-INTEGRITY FIX (2026-11-04) — defense in depth: the tick route
  // gates too, but any direct caller of advanceRoomTurn must also be
  // budget-gated BEFORE session creation / runTurn. Admin exemption and
  // welcome/bank-rollover semantics preserved; exhausted -> no turn, no
  // RoomMessage, round does not advance.
  {
    const gate = await checkDailyBudgetGate(uid, user.plan, user.role);
    if (!gate.ok) {
      // UX-429-MESSAGE (2026-11-04) — additive only: carry the friendly
      // gate sentence alongside the UNCHANGED error code, so the race-only
      // path (route gate passed, runner gate fires) also surfaces the
      // sentence instead of a bare code. Code/status semantics unchanged.
      return { ok: false, error: gate.status === 503 ? "quota_unavailable" : "quota_exceeded", messageAr: gate.messageAr };
    }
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
  // One turn attempt on a session. Separated so a Hermes session-lock
  // failure can be recovered by rotating to a fresh session (below).
  const attempt = async (sid: string) => {
    const mid = await runTurn({
      sessionId: sid,
      userText: prompt,
      mode: "chat",
      cookie,
      userId: uid,
      botPersona: botPersonaText(bot),
      user: { userId: uid, plan: user.plan, role: user.role, credits: user.credits ?? null },
    });
    return { messageId: mid, settled: await waitForAssistant(mid) };
  };
  const noteFailure = async (settled: { status: string; error: string | null }) => {
    await db.roomMessage.create({
      data: {
        roomId,
        role: "system",
        content: `تعذّر دور البوت «${bot.name}» — لم تُنشر رسالة وهمية.`,
        round,
      },
    }).catch(() => undefined);
  };
  let first = await attempt(chatSessionId);
  if (first.settled.status !== "done") {
    await noteFailure(first.settled);
    // Hermes session-lock recovery (live-proven 2026-11-02): after one
    // gateway_error, Hermes rejects every later submit on that session
    // with "This chat is open in another Hermes window/terminal", which
    // would wedge this bot's round-robin slot forever. The room
    // transcript in RoomMessage is the source of truth, so rotating to
    // a fresh session for this (room, bot) loses nothing: the retry
    // prompt carries the transcript + the bot persona is re-sent via
    // session_context on the fresh session. Exactly one retry, only
    // for the lock signature — never for billing/quota failures, and
    // never a loop. The failed tick's billing reservation is the
    // route's single per-tick reservation; the retry reuses it.
    const errText = String(first.settled.error ?? "").toLowerCase();
    if (errText.includes("open in another")) {
      const fresh = await db.chatSession.create({
        data: { title: `غرفة: ${room.title} — ${bot.name}`.slice(0, 80), mode: "chat", userId: uid },
      }).catch(() => null);
      if (fresh) {
        await db.roomParticipant.update({ where: { id: next.id }, data: { chatSessionId: fresh.id } }).catch(() => undefined);
        const second = await attempt(fresh.id);
        if (second.settled.status === "done") {
          const rm = await db.roomMessage.create({
            data: { roomId, botId: bot.id, role: "bot", content: second.settled.content, round },
          });
          await db.room.update({ where: { id: roomId }, data: { currentRound: round } }).catch(() => undefined);
          return { ok: true, botId: bot.id, botName: bot.name, messageId: second.messageId, roomMessageId: rm.id, status: "done", round };
        }
        await noteFailure(second.settled);
        return { ok: false, botId: bot.id, botName: bot.name, messageId: second.messageId, status: second.settled.status, error: second.settled.error ?? second.settled.status, round };
      }
    }
    return { ok: false, botId: bot.id, botName: bot.name, messageId: first.messageId, status: first.settled.status, error: first.settled.error ?? first.settled.status, round };
  }
  const settled = first.settled;
  const assistantMessageId = first.messageId;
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
      // WORKER-C — room-orchestrated cancel: the room system cancels
      // the turn (not the turn's own stop button) → reason "system".
      await cancelTurn(m.id, { reason: "system" });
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
