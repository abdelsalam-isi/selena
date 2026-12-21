// ═══════════════════════════════════════════════════════════════════
// TRACK-C-20261118 — In-memory registry of turns inside T7 recovery.
// Why: healStuckStreams / recoverInterruptedTurns decide liveness from
// the buffer stream's updatedAt, which goes stale on TEXT silence even
// while the turn is alive on the server (F2: vision 196 s + model calls
// of 303 s / 762 s, only 5 text deltas in 15 min). A turn that entered
// recovery is alive on Hermes BY DEFINITION — the recovery loop exists
// precisely because the turn is still running there — so the heal and
// the P2 resume must never touch it. Same globalThis-map pattern as
// turn-timing.ts / buffer.ts so a duplicated module instance still
// shares the set. In-process only: a restart clears it, and a restarted
// process re-derives liveness from the DB row age, as before.
// ═══════════════════════════════════════════════════════════════════

const active: Set<string> =
  ((globalThis as unknown as { __selenaRecoveryActive?: Set<string> }).__selenaRecoveryActive ??= new Set());

/** Mark a turn as inside T7 recovery (called once, on startRecovery entry). */
export function markRecoveryActive(messageId: string): void {
  active.add(messageId);
}

/** Clear the mark (called on every recovery exit — success, timeout, cancel). */
export function clearRecoveryActive(messageId: string): void {
  active.delete(messageId);
}

/** True while the turn's recovery loop is running. */
export function isRecoveryActive(messageId: string): boolean {
  return active.has(messageId);
}
