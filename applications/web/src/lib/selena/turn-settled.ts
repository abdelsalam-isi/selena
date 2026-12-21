// ═══════════════════════════════════════════════════════════════════
// TEAMROOMS-2 — In-process turn-settled events (no migration, no DB).
// waitForAssistant used to sleep on a 5s DB poll; it now wakes on this
// event the moment finishTurn() runs (same process), with a short
// safety-net timeout for a missed/out-of-order notify (a turn
// finalised in another process, or notify landing just before the row
// write — the waiter re-reads the row on wake, so a stale wake costs
// at most one safety-net interval, never a hang, never worse than the
// old poll). Same globalThis-map pattern as turn-timing.ts so a
// duplicated module instance still shares waiters.
// ═══════════════════════════════════════════════════════════════════

type Waiter = () => void;

const waiters: Map<string, Set<Waiter>> =
  ((globalThis as unknown as { __selenaTurnSettled?: Map<string, Set<Waiter>> }).__selenaTurnSettled ??= new Map());

/** Wake every waiter for this turn (called by finishTurn, first). */
export function notifyTurnSettled(messageId: string): void {
  const set = waiters.get(messageId);
  if (!set) return;
  waiters.delete(messageId);
  for (const w of [...set]) {
    try {
      w();
    } catch {
      // A waiter must never break the notifier.
    }
  }
}

/** Resolve when the turn settles, or after fallbackMs at the latest. */
export function waitForTurnSettled(messageId: string, fallbackMs: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      const set = waiters.get(messageId);
      if (set) {
        set.delete(finish);
        if (set.size === 0) waiters.delete(messageId);
      }
      resolve();
    };
    let set = waiters.get(messageId);
    if (!set) {
      set = new Set();
      waiters.set(messageId, set);
    }
    set.add(finish);
    timer = setTimeout(finish, Math.max(0, fallbackMs));
  });
}
