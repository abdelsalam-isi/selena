// ═══════════════════════════════════════════════════════════════════
// TRACK-C-20261118 — Timeout policy (pure module, no imports).
// One home for every timeout/retry/holding constant on the Hermes WS
// turn path, so the numbers the diagnosis pins down are named, tested,
// and shared by hermes-agent.ts (turn + recovery) and turn-recovery.ts
// (heal + late delivery) instead of living as separate literals.
// ═══════════════════════════════════════════════════════════════════

/**
 * The honest-failure text when the T7 recovery window ends with no final
 * row from Hermes. Moved here (was a local const in hermes-agent.ts) so
 * turn-recovery.ts can match the same rows for late delivery without
 * importing the whole bridge. The Arabic text is UNCHANGED — but note
 * the `error` COLUMN does not store this bare string: the failure-write
 * path (hermes-agent.ts → codeTurnError → codedFailureData) prepends
 * `[hermes-stream:timeout] ` before storing, so a stored row reads
 * `[hermes-stream:timeout] <this text>` (142 chars). The bare text
 * lives in-memory (and in moaMeta.error) only. Match stored rows with
 * endsWith (see matchesRecoveryTimeoutError), never exact equality —
 * exact equality matched ZERO current rows (reviewer B1, 2026-11-18).
 */
export const RECOVERY_TIMEOUT_ERROR =
  "انقطع الاتصال بخدمة هيرمس وأكملنا الانتظار بدون رد — الدور ممكن يكون خلص على السيرفر؛ افتح الجلسة تاني أو جرّب من جديد";

/**
 * Pure matcher for late delivery: true when a stored `error` value is
 * a recovery-timeout failure — either the coded form current live code
 * stores (`[hermes-stream:timeout] ` + the bare text) or a legacy bare
 * row (pre-LAST100 coding, 2026-10-31). The Prisma query in
 * deliverLateRecoveredTurns (turn-recovery.ts) uses the identical
 * `error: { endsWith: RECOVERY_TIMEOUT_ERROR }` filter so the DB does
 * the matching; this is the testable form of the same rule. The bare
 * text is 118 chars of distinctive Arabic — no other timeout message
 * ends with it (verified live 2026-11-18: the only other
 * `[hermes-stream:timeout]` rows are `The operation was aborted due
 * to timeout`, 11 rows, none of which end with this text).
 */
export function matchesRecoveryTimeoutError(error: string | null | undefined): boolean {
  return typeof error === "string" && error.endsWith(RECOVERY_TIMEOUT_ERROR);
}

// ── WS ticket (pre-submit) ──────────────────────────────────────────
// F1 (2026-11-16 22:48 UTC): the turn died on a 30 s ticket abort while
// the gateway was restarting/warming (turn machinery took 45.2 s to
// warm). The Nov 17 fix retries once on abort; one retry still lands
// inside a gateway warm-up. The ticket is fetched BEFORE any turn is
// submitted, so retries can never double-submit — the same safety
// argument as the existing retry, extended to cover a restart window.
export const WS_TICKET_TIMEOUT_MS = 30_000;
export const WS_TICKET_MAX_ATTEMPTS = 3;
/** Backoff before attempts 2 and 3 (ms). Worst case ≈ 30+15+30+30+30 = 135 s. */
export const WS_TICKET_RETRY_DELAYS_MS: readonly number[] = [15_000, 30_000];

// ── T7 recovery window ──────────────────────────────────────────────
// F2 (2026-11-17 21:52 UTC): the server turn ran 38.8 min; the 15-min
// window gave up 8.8 min before it finished. Work turns legitimately
// run long (vision 196 s + model calls of 303 s / 762 s in F2), so the
// work window is 30 min. Chat/fast keep 15 min — their turns are short
// and a longer window would only delay an honest failure.
export function recoveryWindowMs(mode: "chat" | "fast" | "work"): number {
  return mode === "work" ? 1_800_000 : 900_000;
}

// ── Turn guard: elapsed time → stall ────────────────────────────────
// F2: the 15-min guard fired on elapsed time alone (turn-start + 900 s)
// while the WS was connected and events were flowing (last activity
// 22:08:39, guard fired 22:07:59). The guard is a DEAD-HANG guard, not
// a work timer: when it fires, it must check how long the stream has
// actually been silent first.
export const TURN_GUARD_STALL_MS = 900_000; // 15 min of true silence → recover
/** Pure decision: should the guard enter recovery given the silence? */
export function shouldRecoverOnGuard(stallMs: number | null): boolean {
  // Unknown silence (no telemetry entry — e.g. a pre-fix turn): recover,
  // the old behaviour. Fail-closed toward recovery, never toward waiting.
  if (stallMs == null) return true;
  return stallMs >= TURN_GUARD_STALL_MS;
}

// ── Holding message (plain Arabic, no codes) ────────────────────────
// F2: the user waited 7.2 min for the first token in silence, then wrote
// «اشرحيلي يلا» / «مش بتردي ليه». One `hermes.status` event (the UI
// already renders that type as a status line, ≤80 chars via
// hermesStatusText) after this long with no first text token. Fired
// once per turn, never as part of the answer text.
export const HOLDING_MESSAGE_DELAY_MS = 60_000;
export const HOLDING_MESSAGE_TEXT = "الرد اتأخر شوية، لسه شغال عليه وهرد عليك";

// ── Late delivery ───────────────────────────────────────────────────
// F2: the server turn finished 8.8 min AFTER recovery gave up; its
// output sat in Hermes session messages, undelivered. The sweep
// re-checks recovery-timeout-failed rows this young for a late final.
export const LATE_RECOVERY_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 h
