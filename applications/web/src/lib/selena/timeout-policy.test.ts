// TRACK-C-20261118 — unit tests for the timeout policy.
// Style: repo convention (session-busy.test.ts) — compiled with tsc,
// run in node, tiny check() harness, no framework.
// Pins: work recovery window 30 min (F2 needed 24 min past the guard);
// chat/fast stay 15 min; guard recovers on unknown silence (fail-closed)
// and on true silence >= 15 min, but re-arms on recent activity;
// ticket retries are 3 with 15 s / 30 s backoff; the holding message is
// plain Arabic, <= 80 chars (hermesStatusText cap), with no error code,
// no Latin letters, no technical term; the stored F2 error is the CODED
// form of the recovery text (see the block at the bottom) and late
// delivery matches it with endsWith, never exact equality.
import {
  HOLDING_MESSAGE_DELAY_MS,
  HOLDING_MESSAGE_TEXT,
  LATE_RECOVERY_MAX_AGE_MS,
  RECOVERY_TIMEOUT_ERROR,
  TURN_GUARD_STALL_MS,
  WS_TICKET_MAX_ATTEMPTS,
  WS_TICKET_RETRY_DELAYS_MS,
  WS_TICKET_TIMEOUT_MS,
  matchesRecoveryTimeoutError,
  recoveryWindowMs,
  shouldRecoverOnGuard,
} from "./timeout-policy";

let passed = 0;
let failed = 0;
function check(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  }
}

check("recovery window work = 30 min", recoveryWindowMs("work"), 1_800_000);
check("recovery window chat = 15 min", recoveryWindowMs("chat"), 900_000);
check("recovery window fast = 15 min", recoveryWindowMs("fast"), 900_000);

check("guard: unknown silence recovers (fail-closed)", shouldRecoverOnGuard(null), true);
check("guard: fresh activity re-arms", shouldRecoverOnGuard(0), false);
check("guard: 1 min silence re-arms", shouldRecoverOnGuard(60_000), false);
check("guard: 14:59 silence re-arms", shouldRecoverOnGuard(899_000), false);
check("guard: exactly 15 min silence recovers", shouldRecoverOnGuard(900_000), true);
check("guard: 30 min silence recovers", shouldRecoverOnGuard(1_800_000), true);
check("guard stall threshold is 15 min", TURN_GUARD_STALL_MS, 900_000);

check("ticket timeout is 30 s", WS_TICKET_TIMEOUT_MS, 30_000);
check("ticket max attempts is 3", WS_TICKET_MAX_ATTEMPTS, 3);
check("ticket retry delays are 15 s then 30 s", [...WS_TICKET_RETRY_DELAYS_MS], [15_000, 30_000]);
// Worst case 30+15+30+30+30 = 135 s — covers a gateway warm-up (45.2 s
// turn machinery in F1) with margin, all pre-submit.
check(
  "ticket worst case covers gateway warm-up",
  WS_TICKET_TIMEOUT_MS * WS_TICKET_MAX_ATTEMPTS +
    WS_TICKET_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0) >= 100_000,
  true,
);

check("holding delay is 60 s", HOLDING_MESSAGE_DELAY_MS, 60_000);
check("holding text fits the 80-char status cap", HOLDING_MESSAGE_TEXT.length <= 80, true);
check("holding text has no Latin letters", /[A-Za-z]/.test(HOLDING_MESSAGE_TEXT), false);
for (const banned of ["timeout", "error", "hermes", "404", "409", "500", "code", "خطأ", "فشل"]) {
  check(`holding text has no ${JSON.stringify(banned)}`, HOLDING_MESSAGE_TEXT.includes(banned), false);
}
check("holding text is the agreed wording", HOLDING_MESSAGE_TEXT, "الرد اتأخر شوية، لسه شغال عليه وهرد عليك");

check("late window is 2 h", LATE_RECOVERY_MAX_AGE_MS, 2 * 60 * 60 * 1000);

// The `error` COLUMN on the F2 row 021bf44a (custom.db, read 2026-11-18
// 04:11 UTC) stores the CODED form — the failure-write path
// (hermes-agent.ts → codeTurnError → codedFailureData) prepends
// `[hermes-stream:timeout] ` (24 chars) before storing. The bare
// RECOVERY_TIMEOUT_ERROR constant is only the in-memory value (and
// moaMeta.error). Late delivery must therefore match with endsWith,
// never exact equality: exact equality matched ZERO current rows
// (reviewer B1 — of 34 assistant failed rows containing the recovery
// text, only the 16 bare ones from 2026-10-31 matched exactly; all 18
// coded rows, Nov 12–17, including F2's, did not).
// The coded string below is copied VERBATIM from the live DB query of
// row 021bf44a-75b1-4a7d-b40f-2cf59563134f (length 142), not invented.
const F2_STORED_ERROR =
  "[hermes-stream:timeout] انقطع الاتصال بخدمة هيرمس وأكملنا الانتظار بدون رد — الدور ممكن يكون خلص على السيرفر؛ افتح الجلسة تاني أو جرّب من جديد";
check(
  "stored F2 error is the coded form of the recovery text",
  F2_STORED_ERROR,
  `[hermes-stream:timeout] ${RECOVERY_TIMEOUT_ERROR}`,
);
check("stored F2 error is 142 chars", F2_STORED_ERROR.length, 142);
check("bare recovery text is 118 chars", RECOVERY_TIMEOUT_ERROR.length, 118);

// Matcher (B1): the Prisma query in deliverLateRecoveredTurns uses
// `error: { endsWith: RECOVERY_TIMEOUT_ERROR }` — matchesRecoveryTimeoutError
// is the identical endsWith, run here against the real stored strings
// (read-only DB values as fixtures, no live writes).
check("matcher selects the coded F2 row", matchesRecoveryTimeoutError(F2_STORED_ERROR), true);
check("matcher selects a legacy bare row", matchesRecoveryTimeoutError(RECOVERY_TIMEOUT_ERROR), true);
check(
  "matcher rejects a different timeout row",
  matchesRecoveryTimeoutError("[hermes-stream:timeout] The operation was aborted due to timeout"),
  false,
);
check("matcher rejects a null error", matchesRecoveryTimeoutError(null), false);
check(
  "matcher rejects an unrelated error",
  matchesRecoveryTimeoutError("انقطع الاتصال لحظة — جرّب تاني"),
  false,
);

console.log(`timeout-policy.test: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
