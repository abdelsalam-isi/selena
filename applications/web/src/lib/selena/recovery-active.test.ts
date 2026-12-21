// TRACK-C-20261118 — unit tests for the recovery-activity registry.
// Style: repo convention (session-busy.test.ts) — compiled with tsc,
// run in node, tiny check() harness, no framework.
// Pins: mark → active; clear → inactive; double-mark is idempotent;
// clearing an unknown id is a no-op; distinct ids are independent.
import { clearRecoveryActive, isRecoveryActive, markRecoveryActive } from "./recovery-active";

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

const A = "test-msg-a-0000000000000000000000000001";
const B = "test-msg-b-0000000000000000000000000002";

check("unknown id is inactive", isRecoveryActive(A), false);
markRecoveryActive(A);
check("marked id is active", isRecoveryActive(A), true);
check("other id still inactive", isRecoveryActive(B), false);
markRecoveryActive(A);
check("double mark stays active", isRecoveryActive(A), true);
markRecoveryActive(B);
check("second id active independently", isRecoveryActive(B), true);
clearRecoveryActive(A);
check("cleared id is inactive", isRecoveryActive(A), false);
check("second id unaffected by clear", isRecoveryActive(B), true);
clearRecoveryActive(A);
check("clearing unknown id is a no-op", isRecoveryActive(A), false);
clearRecoveryActive(B);
check("all cleared", isRecoveryActive(B), false);

console.log(`recovery-active.test: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
