// TRACK-C-20261118 — unit tests for the turn-timing reset + stall getter.
// Style: repo convention (session-busy.test.ts) — compiled with tsc,
// run in node, tiny check() harness, no framework.
// Pins the D5 fix: resetTurnStart must NOT restart the clock of a turn
// that is still running. F2: a P2 resume that failed after 3.1 s reset
// the clock of a turn still running on the server, and finishTurn is
// first-finish-wins — so 3,112 ms froze as the row's responseMs while
// the true wall was 1,805,471 ms. A finished turn still gets a fresh
// window on reset, as before. Also pins getStreamStallMs: unknown id
// is null; just-recorded activity has ~zero stall.
import {
  finishTurn,
  getStreamStallMs,
  recordStreamActivity,
  recordTurnStart,
  resetTurnStart,
} from "./turn-timing";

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

function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const RUNNING = "test-timing-running-00000000000000000001";
const DONE = "test-timing-done-0000000000000000000002";

// D5: reset on an UNFINISHED turn keeps the original start.
recordTurnStart(RUNNING);
sleepMs(60);
resetTurnStart(RUNNING); // old code restarted the clock here → ~0 ms
sleepMs(10);
const runningWall = finishTurn(RUNNING);
check("unfinished turn keeps its original start on reset", typeof runningWall === "number" && (runningWall as number) >= 60, true);

// A FINISHED turn still gets a fresh window on reset (old behaviour).
recordTurnStart(DONE);
const firstFinish = finishTurn(DONE);
check("first finish measures the first window", typeof firstFinish === "number" && (firstFinish as number) >= 0, true);
resetTurnStart(DONE);
sleepMs(60);
const secondFinish = finishTurn(DONE);
check("finished turn gets a fresh window on reset", typeof secondFinish === "number" && (secondFinish as number) >= 60, true);

// Stall getter.
check("stall of unknown id is null", getStreamStallMs("test-timing-nope-00000000000000000003"), null);
const ACTIVE = "test-timing-active-00000000000000000004";
recordTurnStart(ACTIVE);
recordStreamActivity(ACTIVE, "message.delta", "hello");
const stall = getStreamStallMs(ACTIVE);
check("stall right after activity is ~zero", typeof stall === "number" && (stall as number) >= 0 && (stall as number) < 5_000, true);

console.log(`turn-timing.test: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
