// ═══════════════════════════════════════════════════════════════════
// TEAMROOMS-2 — Autonomous room driver, THIN by design.
// There is no reimplemented turn logic and no new billing code here:
// the loop calls the EXISTING tick route over loopback HTTP with the
// starting user's cookie, one tick at a time, so every autonomous tick
// goes through the tick route's auth + ownership + per-tick billing
// exactly like a manual tick (identical by construction).
// - No schema change: auto state is in-memory only. A server restart
//   brings every auto room back stopped (fail-safe, no surprise loops;
//   the user re-enables). Single-process assumption: the registry and
//   the ticking claim live in this process (production runs one
//   server process); the loop re-reads room state from the DB every
//   tick, so only the registry/claim would need moving if Selena ever
//   goes multi-process.
// - Stop halts after the in-flight tick finishes (its message stands —
//   billing was already reserved); no further ticks after a stop, even
//   if the stop lands during the inter-tick pause (the loop re-checks
//   before every tick). Pause halts auto (room_paused); resume does
//   NOT restart auto. Cap: the loop pre-checks currentRound >=
//   maxRounds and stops WITHOUT spending a billed no-op tick (the tick
//   route reserves before advanceRoomTurn refuses a capped room), then
//   converges to the manual-cap state by calling the room stop route.
// - Failures: consecutive-failure counter, exponential backoff capped
//   at 30s, stop after 3 with a plain-language system note — never
//   infinite, never fake bot messages. A 409 (claim contention) is a
//   neutral retry, not a failure.
// ═══════════════════════════════════════════════════════════════════
import { db } from "@/lib/db";

export interface AutoState {
  running: boolean;
  startedAt: number | null;
  lastTickAt: number | null;
  failures: number;
  lastError: string | null;
  stoppedReason: string | null;
  pauseMs: number;
}

interface AutoEntry extends AutoState {
  roomId: string;
  userId: string;
  cookie: string;
  baseUrl: string;
  stopRequested: boolean;
  loopActive: boolean;
}

const registry: Map<string, AutoEntry> =
  ((globalThis as unknown as { __selenaAutoRooms?: Map<string, AutoEntry> }).__selenaAutoRooms ??= new Map());

const ticks: Set<string> =
  ((globalThis as unknown as { __selenaRoomTicks?: Set<string> }).__selenaRoomTicks ??= new Set());

/** Per-room ticking claim: a manual tick must never run concurrently
 *  with an autonomous tick (or another manual tick) for the same room
 *  — both pick the next bot by message count, so two concurrent
 *  advances could double-turn or interleave. 409 is a race guard only;
 *  the UI disables the tick button while auto runs. */
export function claimRoomTick(roomId: string): boolean {
  if (ticks.has(roomId)) return false;
  ticks.add(roomId);
  return true;
}

export function releaseRoomTick(roomId: string): void {
  ticks.delete(roomId);
}

export function clampPauseMs(v: unknown): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10);
  if (!Number.isFinite(n)) return 3000;
  return Math.max(1000, Math.min(30000, n));
}

function snapshot(e: AutoEntry): AutoState {
  return {
    running: e.running,
    startedAt: e.startedAt,
    lastTickAt: e.lastTickAt,
    failures: e.failures,
    lastError: e.lastError,
    stoppedReason: e.stoppedReason,
    pauseMs: e.pauseMs,
  };
}

export function getAutoStatus(roomId: string): AutoState | null {
  const e = registry.get(roomId);
  return e ? snapshot(e) : null;
}

function finish(e: AutoEntry, reason: string, error: string | null): void {
  e.running = false;
  e.stoppedReason = reason;
  e.lastError = error;
}

const MAX_FAILURES = 3;
const MAX_BACKOFF_MS = 30000;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Inter-tick pause that wakes promptly on stop: a stop/pause during a
 *  (possibly backed-off) pause must take effect at the next loop-top
 *  check, not after the whole pause elapses — otherwise a stop during
 *  failure backoff would leave the status "running" for up to 30s. */
async function sleepOrStop(e: AutoEntry, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (e.stopRequested) return;
    await sleep(Math.min(250, end - Date.now()));
  }
}

async function stopRoomViaRoute(e: AutoEntry): Promise<void> {
  try {
    await fetch(`${e.baseUrl}/selena/api/rooms/${encodeURIComponent(e.roomId)}/stop`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: e.cookie },
      signal: AbortSignal.timeout(30000),
    }).catch(() => undefined);
  } catch {
    // Best effort only — the auto state already says rounds_exhausted.
  }
}

async function writeStoppedNote(e: AutoEntry): Promise<void> {
  await db.roomMessage
    .create({
      data: {
        roomId: e.roomId,
        role: "system",
        content: "أُوقف التشغيل التلقائي بعد 3 أدوار فاشلة متتالية. لم تُنشر رسائل وهمية — راجع الغرفة ثم أعد التشغيل يدويًا.",
        round: 0,
      },
    })
    .catch(() => undefined);
}

async function runLoop(e: AutoEntry): Promise<void> {
  e.loopActive = true;
  try {
    while (!e.stopRequested) {
      const room = await db.room
        .findFirst({
          where: { id: e.roomId, userId: e.userId },
          select: { id: true, status: true, maxRounds: true, currentRound: true },
        })
        .catch(() => null);
      if (!room) {
        finish(e, "room_gone", "room_gone");
        break;
      }
      if (room.status === "paused") {
        finish(e, "room_paused", null);
        break;
      }
      if (room.status !== "active") {
        finish(e, "room_stopped", null);
        break;
      }
      if (room.currentRound >= room.maxRounds) {
        finish(e, "rounds_exhausted", null);
        await stopRoomViaRoute(e);
        break;
      }
      if (e.stopRequested) break;
      let status = 0;
      let tick: { ok?: boolean; error?: string } | null = null;
      try {
        const res = await fetch(`${e.baseUrl}/selena/api/rooms/${encodeURIComponent(e.roomId)}/tick`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: e.cookie },
          body: "{}",
          signal: AbortSignal.timeout(295000),
        });
        status = res.status;
        const body = await res.json().catch(() => null);
        tick = (body as { tick?: { ok?: boolean; error?: string } } | null)?.tick ?? null;
      } catch {
        status = 0;
        tick = null;
      }
      e.lastTickAt = Date.now();
      if (e.stopRequested) break;
      if (status === 409) {
        // Neutral retry: another tick holds the claim right now.
      } else if (status >= 200 && status < 300 && tick?.ok) {
        e.failures = 0;
        e.lastError = null;
      } else if (status >= 200 && status < 300 && tick && !tick.ok) {
        const err = tick.error ?? "turn_failed";
        if (err === "rounds_exhausted") {
          // advanceRoomTurn already stopped the room itself.
          finish(e, "rounds_exhausted", null);
          break;
        }
        if (err === "not_found") {
          finish(e, "room_gone", "room_gone");
          break;
        }
        if (err.startsWith("room_not_active")) {
          finish(e, "room_stopped", "room_not_active");
          break;
        }
        if (err === "room_needs_two_bots") {
          e.failures += 1;
          e.lastError = "room_needs_two_bots";
        } else {
          e.failures += 1;
          e.lastError = "turn_failed";
        }
      } else if (status === 401) {
        finish(e, "auth_expired", "auth_expired");
        break;
      } else if (status === 404) {
        finish(e, "room_gone", "room_gone");
        break;
      } else if (status === 402 || status === 403 || status === 429) {
        e.failures += 1;
        e.lastError = "billing_denied";
      } else {
        e.failures += 1;
        e.lastError = "turn_failed";
      }
      if (e.failures >= MAX_FAILURES) {
        await writeStoppedNote(e);
        finish(e, "repeated_errors", e.lastError);
        break;
      }
      const backoff = e.failures > 0 ? Math.min(MAX_BACKOFF_MS, e.pauseMs * 2 ** e.failures) : e.pauseMs;
      await sleepOrStop(e, backoff);
    }
  } catch {
    finish(e, "loop_error", "loop_error");
  } finally {
    e.loopActive = false;
    // A stop that landed while the loop was exiting keeps its reason.
    if (e.stopRequested && e.running) {
      e.running = false;
      e.stoppedReason = "user_stopped";
    }
  }
}

/** Start (or return the current status of) the autonomous driver for
 *  a room. The caller (route) must already have owner-checked the room.
 *  Never throws for a duplicate start: an active loop is returned as-is. */
export function startAutoRoom(
  roomId: string,
  userId: string,
  cookie: string,
  pauseMs: number,
  baseUrl: string,
): AutoState {
  const existing = registry.get(roomId);
  if (existing && (existing.loopActive || existing.running)) return snapshot(existing);
  const entry: AutoEntry = {
    roomId,
    userId,
    cookie,
    baseUrl,
    pauseMs: clampPauseMs(pauseMs),
    running: true,
    startedAt: Date.now(),
    lastTickAt: null,
    failures: 0,
    lastError: null,
    stoppedReason: null,
    stopRequested: false,
    loopActive: false,
  };
  registry.set(roomId, entry);
  void runLoop(entry);
  return snapshot(entry);
}

/** Stop the driver. Halts after the in-flight tick finishes (its
 *  message stands); no further ticks, even from a stop during sleep. */
export function stopAutoRoom(roomId: string): { auto: AutoState | null; wasRunning: boolean } {
  const e = registry.get(roomId);
  if (!e) return { auto: null, wasRunning: false };
  const wasRunning = e.running || e.loopActive;
  if (wasRunning) {
    e.stopRequested = true;
    e.running = false;
    e.stoppedReason = "user_stopped";
  }
  return { auto: snapshot(e), wasRunning };
}
