// ═══════════════════════════════════════════════════════════════════
// WORKER-C (last200 §10 item 4) — Cancel reason + universal response time.
// Pure module: no DB, no imports, so every mapping here is unit-testable
// without Hermes, Prisma, or a live turn.
//
// TAXONOMY (exact strings — analysis reads them verbatim):
//   "user-pressed" — the user pressed stop. All current cancel pins trace
//     here: the chat stop route → engine.cancelTurn → cancelHermesTurn /
//     the local cancel flag → the finalisation guards. A cancel that
//     arrives while a timeout is also firing still counts as
//     user-pressed: the user did press stop (see reasonForRaceCatch).
//   "timeout" — NO user press; the system closed the turn because its
//     own deadline fired. The only producer today is the engine chat
//     watchdog (290 s, chat mode only): previously it wrote "failed",
//     now a watchdog-only expiry writes "cancelled"/"timeout" with the
//     watchdog message preserved in `error` so the user still sees WHY.
//     Work mode has no watchdog (deadline Infinity) and therefore no
//     timeout-cancel producer — a work turn that runs long is not a
//     timeout cancel, and must not be labelled one.
//   "system" — neither user nor timeout: the turn was cancelled by
//     server-side orchestration. The only producer today is
//     cancelRoomTurns (room teardown cancels its bot turns); the chat
//     stop route never uses this value.
//
// RESPONSE TIME (two fields, one meaning):
//   completedAt — wall timestamp of the terminal write (done/failed/
//     cancelled alike). Message previously had NO completion timestamp,
//     which is why the cancel surge could not be attributed.
//   responseMs — completedAt − createdAt in milliseconds (turn wall
//     time from the assistant row's creation, which is the turn start:
//     the row is created before generation begins). It is NOT a
//     provider/token latency and NOT the billing sweep delay: when the
//     in-process turn-timing entry survives, callers prefer its
//     finishTurn() value (same wall, measured from recordTurnStart);
//     createdAt-derived time is the fallback that keeps coverage at
//     100% even after a process restart. NULL is never written by the
//     pin helpers below — a caller that cannot supply createdAt must
//     fetch it; the only honest NULL is a row whose createdAt could
//     not be read at all, which the helpers surface as null rather
//     than inventing a number.
// BILLING: the scheduler sweep settles CreditUsage.latencyMs from the
//   turn-timing entry first and falls back to latencyFromRow() (the
//   persisted responseMs / completedAt−createdAt). latencyMs is a
//   measurement only — no price, quota, or routing value changes.
// ═══════════════════════════════════════════════════════════════════

export type CancelReason = "user-pressed" | "timeout" | "system";

export const CANCEL_REASONS: readonly CancelReason[] = [
  "user-pressed",
  "timeout",
  "system",
] as const;

export function isCancelReason(v: unknown): v is CancelReason {
  return v === "user-pressed" || v === "timeout" || v === "system";
}

/** Terminal timing fields for ANY terminal write (done/failed/cancelled). */
export interface TerminalTiming {
  completedAt: Date;
  responseMs: number | null;
}

export function terminalTimingFields(
  createdAt: Date | null | undefined,
  now: Date = new Date(),
): TerminalTiming {
  if (!createdAt) return { completedAt: now, responseMs: null };
  const ms = now.getTime() - createdAt.getTime();
  return { completedAt: now, responseMs: ms >= 0 ? ms : 0 };
}

/** Full data for a guarded `cancelled` pin (spread into the DB update). */
export interface CancelPinFields extends TerminalTiming {
  status: "cancelled";
  cancelledAt: Date;
  cancelReason: CancelReason;
}

export function cancelPinFields(
  reason: CancelReason,
  createdAt: Date | null | undefined,
  now: Date = new Date(),
): CancelPinFields {
  const t = terminalTimingFields(createdAt, now);
  return {
    status: "cancelled",
    cancelledAt: now,
    cancelReason: reason,
    completedAt: t.completedAt,
    responseMs: t.responseMs,
  };
}

/** The engine chat watchdog error starts with this marker (engine.ts). */
export function isWatchdogError(message: string): boolean {
  return message.startsWith("P7-WATCHDOG:");
}

/**
 * Which cancel reason (if any) the engine race-catch must pin.
 * Priority is deliberate and documented: a user press wins over a
 * concurrent watchdog expiry (the user DID press stop); a watchdog
 * expiry with no user press is a timeout cancel; any other error is
 * NOT a cancel at all (null → the existing failed path runs).
 */
export function reasonForRaceCatch(args: {
  watchdogFired: boolean;
  userCancelRequested: boolean;
}): CancelReason | null {
  if (args.userCancelRequested) return "user-pressed";
  if (args.watchdogFired) return "timeout";
  return null;
}

/**
 * Terminal timing preferring an in-process wall measurement
 * (turn-timing finishTurn()) over the createdAt derivation. Both
 * measure the same wall (message creation → terminal write); the
 * in-process value wins when present because it survives message
 * re-creation edge cases, the derivation guarantees coverage when
 * the process restarted mid-turn and the map entry is gone.
 */
export function terminalTimingWithWall(
  wallMs: number | null,
  createdAt: Date | null | undefined,
  now: Date = new Date(),
): TerminalTiming {
  const derived = terminalTimingFields(createdAt, now);
  return {
    completedAt: derived.completedAt,
    responseMs:
      typeof wallMs === "number" && Number.isFinite(wallMs) && wallMs >= 0
        ? wallMs
        : derived.responseMs,
  };
}
/**
 * Billing latency fallback from a persisted row. Prefers the stored
 * responseMs; derives completedAt−createdAt when responseMs is missing
 * (pre-fix rows backfilled by a terminal write); null only when neither
 * is derivable — never a sweep-delay estimate.
 */
export function latencyFromRow(row: {
  responseMs?: number | null;
  completedAt?: Date | null;
  createdAt?: Date | null;
}): number | null {
  if (typeof row.responseMs === "number" && Number.isFinite(row.responseMs)) {
    return row.responseMs >= 0 ? row.responseMs : 0;
  }
  if (row.completedAt && row.createdAt) {
    const ms = row.completedAt.getTime() - row.createdAt.getTime();
    return ms >= 0 ? ms : 0;
  }
  return null;
}

/**
 * Client/server stall predicate (pure, shared by the SSE silence timer
 * in client.ts). A turn counts as stalled only while it is still
 * streaming AND no stream activity arrived for thresholdMs. The
 * threshold default (75 s) matches the Hermes compute-host stall
 * watchdog default (HERMES_COMPUTE_HOST_STALL_NOTICE_S): below ~65 s,
 * slow first builds false-positive.
 */
export const STALL_SILENCE_MS_DEFAULT = 75_000;

export function shouldShowStall(
  lastActivityMs: number | null | undefined,
  nowMs: number,
  thresholdMs: number = STALL_SILENCE_MS_DEFAULT,
): boolean {
  if (lastActivityMs == null) return false;
  return nowMs - lastActivityMs >= thresholdMs;
}

export type StallSource = "hermes" | "client-silence";

export interface StallInfo {
  silentS: number;
  thinkingSeen: boolean;
  source: StallSource;
}
