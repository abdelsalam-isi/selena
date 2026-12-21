// ═══════════════════════════════════════════════════════════════════
// LAST100 — In-memory turn timing (no migration, no schema change).
// Why this exists: Message has no completion/duration field and
// CreditUsage.latencyMs was NULL on all 264 linked rows in the
// last-100 cohort, because settleUsage() accepts latencyMs but NO
// caller ever passed it — the chat turn finalises detached (in
// hermes-agent/engine) while settlement happens later in the
// scheduler sweep, which only reads the message status.
// Fix without touching billing semantics: the turn records its start
// when its assistant message is created and its wall time when it
// finalises; the sweep consumes that finished value and passes it
// to the existing settleUsage latencyMs parameter (signature
// unchanged). If the process restarts mid-turn the entry is gone
// and latency stays NULL — honest absence, never an inflated
// sweep-delay estimate (sweep time minus createdAt would include
// queue/heartbeat delay and is deliberately NOT used).
// Entries are consumed (deleted) by the sweep; a 2h prune on record
// bounds the map if a turn finalises without ever being settled.
// Pure in-process module: no DB. TEAMROOMS-2: this module now imports
// exactly one event hook (turn-settled) so finishTurn() — already called
// at every terminal finalisation — also wakes waitForAssistant. The
// timing behaviour itself is unchanged.
// ═══════════════════════════════════════════════════════════════════

import { notifyTurnSettled } from "./turn-settled";

interface TimingEntry {
  startedAt: number;
  finishedMs: number | null;
}

const timings: Map<string, TimingEntry> =
  ((globalThis as unknown as { __selenaTurnTimings?: Map<string, TimingEntry> }).__selenaTurnTimings ??= new Map());

const MAX_AGE_MS = 2 * 60 * 60 * 1000;

function prune(): void {
  const now = Date.now();
  for (const [id, e] of timings) {
    if (now - e.startedAt > MAX_AGE_MS) timings.delete(id);
  }
}

/** Call when the assistant message row for a turn is created. A second
 *  record for the same turn (e.g. bridge entry after runTurn) keeps the
 *  original, earlier start — the wall time must cover file preparation
 *  as well as generation. */
export function recordTurnStart(messageId: string): void {
  prune();
  if (!timings.has(messageId)) timings.set(messageId, { startedAt: Date.now(), finishedMs: null });
}

/**
 * A resumed (waiting) turn is a new execution window: restart its clock
 * — but ONLY when the previous window already finished.
 * TRACK-C-20261118 (D5): the old unconditional reset let a fast-failing
 * P2 resume (3.1 s) restart the clock of a turn that was still running
 * on the server; finishTurn is first-finish-wins, so that 3.1 s froze
 * as the row's responseMs while the true wall was 1,805,471 ms (F2).
 * An unfinished turn keeps its original start — the wall time must
 * cover the whole turn, resume included. A finished turn (or a missing
 * entry) gets a fresh window, as before.
 */
export function resetTurnStart(messageId: string): void {
  prune();
  const e = timings.get(messageId);
  if (e && e.finishedMs == null) return; // still running — keep the original start
  timings.set(messageId, { startedAt: Date.now(), finishedMs: null });
}

/**
 * TRACK-C-20261118 (D2) — ms since the turn's last stream activity
 * (any WS event: text/thinking/tool/subagent), or null when no activity
 * was ever recorded for this turn. The turn guard uses it to tell a
 * live-but-slow turn (recent activity) from a truly stalled one.
 * Relative to the turn wall start, like lastStreamActivityMs.
 */
export function getStreamStallMs(messageId: string): number | null {
  const e = streams.get(messageId);
  if (!e) return null;
  const last = e.lastActivityMs;
  if (last == null) {
    // No activity yet at all: stalled since the turn start.
    const w = timings.get(messageId);
    if (!w) return null;
    return Math.max(0, Date.now() - w.startedAt);
  }
  const w = timings.get(messageId);
  const start = w ? w.startedAt : e.startedAt;
  return Math.max(0, Date.now() - (start + last));
}

/**
 * Call at every terminal finalisation (done/failed/cancelled).
 * Idempotent: the first finish wins, so a late duplicate finaliser
 * (race catch after the bridge already finalised) cannot overwrite
 * the true wall time.
 */
export function finishTurn(messageId: string): number | null {
  // TEAMROOMS-2 — wake any waitForAssistant waiter FIRST, before the
  // early return below: a turn whose start was never recorded (or that
  // finalised in a path without recordTurnStart) still settles, and the
  // waiter must hear about it. The waiter re-reads the row on wake, so
  // a notify that lands just before the row write is harmless (one
  // extra safety-poll interval at most).
  notifyTurnSettled(messageId);
  const e = timings.get(messageId);
  if (!e) return null;
  if (e.finishedMs == null) e.finishedMs = Date.now() - e.startedAt;
  return e.finishedMs;
}

/**
 * Consume the finished wall time for settlement (deletes the entry).
 * Returns null when the turn never recorded a finish in this process
 * (restart, or a pre-fix turn) — the caller must then leave
 * latencyMs NULL rather than inventing a value.
 */
export function consumeTurnLatency(messageId: string): number | null {
  const e = timings.get(messageId);
  if (!e || e.finishedMs == null) return null;
  timings.delete(messageId);
  return e.finishedMs;
}

// ═══════════════════════════════════════════════════════════════════
// FIX-TELEMETRY (2026-11-08 · session-analysis Fix B) — per-turn
// stream-lifecycle telemetry. TTFT was UNMEASURED: no first-token
// timing existed anywhere in stored data, so the ≤2s bar could not
// be evaluated, and the 27 stream-timeout / empty-result failures in
// 7d had an unknown mechanism (dead provider call vs dropped socket
// vs agent finishing with no output). The stream reader
// (hermes-agent.ts) records, per assistant message id: the first
// text token, the first thinking token, the last stream activity,
// event counts, the WS-close reason, and a bounded tail of the last
// stream events; terminal finalisation consumes the record into the
// Message row (ttftMs … streamTail). Same in-process, best-effort
// pattern as the wall-time map above: no DB here, entries are
// consumed (deleted) at finalisation, pruned after 2h, and a missing
// entry reads as "unknown" (NULL), never an invented value. The tail
// holds event types + the first 200 chars of text (tool NAMES only,
// never tool args — args can carry file contents / secrets), capped
// at 2048 chars of JSON, and is persisted ONLY on turns that ended
// with no text token (empty result / failed before first token) —
// normal turns store NULL.
// ═══════════════════════════════════════════════════════════════════

export interface StreamTailEvent {
  t: number;
  type: string;
  text?: string;
  tool?: string;
}

interface StreamEntry {
  startedAt: number;
  firstTokenMs: number | null;
  firstThinkingMs: number | null;
  lastActivityMs: number | null;
  deltaCount: number;
  eventCount: number;
  wsCloseCode: number | null;
  wsCloseReason: string | null;
  tail: StreamTailEvent[];
}

export interface StreamTelemetryFields {
  ttftMs?: number;
  firstThinkingMs?: number;
  lastStreamActivityMs?: number;
  streamDeltaCount?: number;
  streamEventCount?: number;
  wsCloseCode?: number;
  wsCloseReason?: string;
  streamTail?: string;
}

const STREAM_TAIL_EVENTS = 8;
const STREAM_TAIL_TEXT_CHARS = 200;
const STREAM_TAIL_JSON_CHARS = 2048;

const streams: Map<string, StreamEntry> =
  ((globalThis as unknown as { __selenaStreamTelemetry?: Map<string, StreamEntry> }).__selenaStreamTelemetry ??= new Map());

function streamEntry(messageId: string): StreamEntry {
  const now = Date.now();
  const existing = streams.get(messageId);
  if (existing) return existing;
  // t0 = the turn wall-time start when known (same t0 as responseMs),
  // else "now" — TTFT is then a lower bound, never invented.
  const w = timings.get(messageId);
  const e: StreamEntry = {
    startedAt: w ? w.startedAt : now,
    firstTokenMs: null,
    firstThinkingMs: null,
    lastActivityMs: null,
    deltaCount: 0,
    eventCount: 0,
    wsCloseCode: null,
    wsCloseReason: null,
    tail: [],
  };
  streams.set(messageId, e);
  return e;
}

function pruneStreams(): void {
  const now = Date.now();
  for (const [id, e] of streams) {
    if (now - e.startedAt > MAX_AGE_MS) streams.delete(id);
  }
}

/**
 * One turn-activity event (delta / thinking / tool / complete /
 * stalled / subagent progress). Sets the first-token time on the
 * first non-empty message.delta, the first-thinking time on the
 * first thinking/reasoning delta, and always updates the last
 * activity, the counts, and the bounded tail. Never throws.
 */
export function recordStreamActivity(
  messageId: string,
  type: string,
  text?: string,
  tool?: string,
): void {
  try {
    pruneStreams();
    const e = streamEntry(messageId);
    const ms = Date.now() - e.startedAt;
    e.eventCount += 1;
    e.lastActivityMs = ms;
    if (type === "message.delta" && text) {
      e.deltaCount += 1;
      if (e.firstTokenMs == null) e.firstTokenMs = ms;
    }
    if ((type === "thinking.delta" || type === "reasoning.delta" || type === "reasoning.available") && text) {
      if (e.firstThinkingMs == null) e.firstThinkingMs = ms;
    }
    e.tail.push({
      t: ms,
      type,
      ...(text ? { text: text.slice(0, STREAM_TAIL_TEXT_CHARS) } : {}),
      ...(tool ? { tool: tool.slice(0, 100) } : {}),
    });
    if (e.tail.length > STREAM_TAIL_EVENTS) e.tail.splice(0, e.tail.length - STREAM_TAIL_EVENTS);
  } catch { /* telemetry never fails a turn */ }
}

/** WS closed mid-turn (called only while the turn is unsettled). */
export function recordWsClose(messageId: string, code: number | null, reason?: string): void {
  try {
    pruneStreams();
    const e = streamEntry(messageId);
    if (e.wsCloseCode == null) {
      e.wsCloseCode = typeof code === "number" && Number.isFinite(code) ? code : null;
      e.wsCloseReason = reason ? String(reason).slice(0, 200) : null;
    }
  } catch { /* telemetry never fails a turn */ }
}

/** A resumed (waiting) turn is a new execution window: restart stream clocks too. */
export function resetStreamTelemetry(messageId: string): void {
  try {
    streams.delete(messageId);
  } catch { /* noop */ }
}

function buildStreamTail(e: StreamEntry): string | null {
  if (!e.tail.length) return null;
  let events = [...e.tail];
  let json = JSON.stringify(events);
  while (json.length > STREAM_TAIL_JSON_CHARS && events.length > 1) {
    events = events.slice(1);
    json = JSON.stringify(events);
  }
  return json.length <= STREAM_TAIL_JSON_CHARS ? json : json.slice(0, STREAM_TAIL_JSON_CHARS);
}

/**
 * Consume the stream record for terminal persistence (deletes the
 * entry). Fields are `undefined` when unknown so Prisma skips them —
 * a late duplicate finaliser can never clobber the first write with
 * NULLs. `includeTail` asks for the bounded tail, but it is persisted
 * ONLY when no text token ever arrived — the diagnosable case (empty
 * result / failed before first token). Normal turns store NULL.
 * Never throws: telemetry must never fail a turn.
 */
export function consumeStreamTelemetry(
  messageId: string,
  opts?: { includeTail?: boolean },
): StreamTelemetryFields {
  // MMWAIT-20261115 — إلغاء C7-FIX: الأعمدة موجودة فعلًا في DB
  // (PRAGMA 2026-11-15: ttftMs…streamTail أعمدة 27–34) وتمت إضافتها
  // لـschema.prisma، فالكتابة النهائية مبقتش بتترفض. التنفيذ الأصلي
  // (قبل C7): بناء الحقول من السجل، undefined للمجهول عشان Prisma
  // يتخطاه — فالمُنهي المتأخر المكرر مبيعكّرش الكتابة الأولى بـNULLs.
  // الـtail بيتحفظ بس لما مفيش توكن نصي وصل أصلًا (الحالة القابلة
  // للتشخيص: نتيجة فارغة / فشل قبل أول توكن)؛ الأدوار العادية NULL.
  try {
    const e = streams.get(messageId);
    if (!e) return {};
    streams.delete(messageId);
    const fields: StreamTelemetryFields = {
      ttftMs: e.firstTokenMs ?? undefined,
      firstThinkingMs: e.firstThinkingMs ?? undefined,
      lastStreamActivityMs: e.lastActivityMs ?? undefined,
      streamDeltaCount: e.deltaCount,
      streamEventCount: e.eventCount,
      wsCloseCode: e.wsCloseCode ?? undefined,
      wsCloseReason: e.wsCloseReason ?? undefined,
    };
    if (opts?.includeTail && e.firstTokenMs == null) {
      const tail = buildStreamTail(e);
      if (tail) fields.streamTail = tail;
    }
    return fields;
  } catch {
    return {};
  }
}
