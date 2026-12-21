// ═══════════════════════════════════════════════════════════════════
// SESSION-BUSY-20261117 — bounded retry for gateway 4009 "session busy"
// on the Selena chat pump (src/lib/selena).
//
// Incident: 2026-11-16 21:19:14 EET, whabiba.852007, session 3584e5f9.
// Her turn was dispatched 24 s after the previous turn ended, while the
// gateway still held `running` for that session, and failed in 915 ms
// with `[hermes-stream:unknown] Error: session busy` (row 717ee563…,
// moaMeta.error "Error: session busy"). The turn never started on Hermes
// — no tokens spent, no model output — and the web had zero handling:
// no retry, no re-queue, just a failure card.
//
// Gateway sources of that exact string (both mean "no turn started"):
//   - tui_gateway/compute_host.py:694 — the compute-host child replies
//     `turn.error` "session busy" when the previous turn's `_run_thread`
//     is still alive; the parent surfaces it as `message.complete`
//     {text: "Error: session busy", status: "error"}
//     (compute_host_bridge.py:515-517). This is the incident path:
//     the submit ACKed (so the row codes hermes-stream, not
//     hermes-submit) and the error arrived as message.complete.
//   - tui_gateway/methods_prompt.py:1208 — the truncation path returns
//     `_err(rid, 4009, "session busy")` as the prompt.submit RPC error,
//     which the WS layer rejects as Error("session busy").
//
// THE OTHER 4009 — never retried. The duplicate-submit guard returns
// 4009 "This message duplicates the live turn's message and was not
// queued; send it again after the current reply finishes."
// (session_auto_continue.py:445-448). That is the guard WORKING: the
// first copy is running and will deliver. Retrying it would double-send.
// The two variants are distinguished ONLY by message text (the WS layer
// drops the numeric code — see hermes-agent.ts `pending` reject), so
// `isSessionBusyError` (turn-error.ts) excludes the duplicate wording
// explicitly, first, before matching "session busy". The unit tests pin
// both exact gateway strings.
//
// Budget: 4 attempts total (initial + 3 retries), backoff 15 s + 20 s +
// 25 s = 60 s. The observed stale window was 24 s; attempt 2 lands at
// +15 s (may still be busy), attempt 3 at +35 s (past the observed
// window), attempt 4 at +60 s (last chance). The budget is PER TURN and
// SHARED across the two retry surfaces in hermes-agent.ts (the submit
// rejection and the message.complete error) via `sessionBusyRetries` —
// a turn can never spend more than 60 s on busy retries in total.
// A user Stop cancels the wait: the helper throws Error("cancelled"),
// which the turn settles as cancelled, never failed.
//
// Known artifact (pre-existing, same as the live-fallback re-submit):
// every prompt.submit persists a fresh user row in the Hermes-side
// transcript (`_write_submit_user_row` does not dedupe), so a retried
// turn leaves a second identical user row in Hermes' state.db history.
// The Selena-side user bubble is written once by the web and is
// unaffected; exactly one assistant reply is delivered. A Hermes-side
// dedupe is a separate gateway change, not attempted here.
// ═══════════════════════════════════════════════════════════════════
import { isSessionBusyError } from "./turn-error";

/** Total submit attempts per turn for a session-busy rejection. */
export const SESSION_BUSY_MAX_ATTEMPTS = 4;

/** Backoff between attempts (ms). Sums to the ~60 s total budget. */
export const SESSION_BUSY_RETRY_DELAYS_MS: readonly number[] = [15_000, 20_000, 25_000];

export type SessionBusyRetryOpts = {
  /** Total attempts including the first (default SESSION_BUSY_MAX_ATTEMPTS). */
  maxAttempts?: number;
  /** Backoff per retry index (default SESSION_BUSY_RETRY_DELAYS_MS). */
  delaysMs?: readonly number[];
  /** Injectable clock for tests (default real setTimeout). */
  sleep?: (ms: number) => Promise<void>;
  /** Abort the wait (default never). Throwing "cancelled" settles the turn as cancelled. */
  isCancelled?: () => boolean;
  /** Called before each retry with (retryIndexStartingAt1, delayMs). */
  onRetry?: (retry: number, delayMs: number, err: unknown) => void;
};

/**
 * Run `attempt` once; on a session-busy rejection only, wait out the
 * backoff and try again, bounded by `maxAttempts`. Any other error —
 * including the duplicate-submit guard — is rethrown immediately with
 * no retry and no wait. Returns the value plus how many attempts ran.
 */
export async function withSessionBusyRetry<T>(
  attempt: () => Promise<T>,
  opts?: SessionBusyRetryOpts,
): Promise<{ value: T; attempts: number }> {
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? SESSION_BUSY_MAX_ATTEMPTS);
  const delays = opts?.delaysMs ?? SESSION_BUSY_RETRY_DELAYS_MS;
  const sleep = opts?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const isCancelled = opts?.isCancelled ?? (() => false);
  let lastErr: unknown = null;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      return { value: await attempt(), attempts: i + 1 };
    } catch (err) {
      lastErr = err;
      // Not the busy variant (duplicate guard, timeout, gateway error,
      // anything else): never retry, never wait.
      if (!isSessionBusyError(err instanceof Error ? err.message : String(err))) throw err;
      if (i + 1 >= maxAttempts) throw err;
      if (isCancelled()) throw new Error("cancelled");
      const delay = delays[Math.min(i, delays.length - 1)];
      opts?.onRetry?.(i + 1, delay, err);
      await sleep(delay);
      if (isCancelled()) throw new Error("cancelled");
    }
  }
  throw lastErr;
}
