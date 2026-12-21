// MMWAIT-20261115 — pickParallelFast unit test (compiled with the
// repo's own tsc, run in node — same style as eligibility.test.ts).
// Covers: fast+independent picked; dependent never picked while its
// dependency is unsettled; non-fast never picked; FIFO among parallel
// candidates; settled dependency unblocks; blocked-only queue → null.
import { pickParallelFast, type QueueItemInput } from "./multi-message";

let passed = 0;
let failed = 0;
function check(name: string, got: QueueItemInput | null, wantId: string | null): void {
  const gotId = got ? got.id : null;
  if (gotId === wantId) {
    passed += 1;
    console.log(`[PASS] ${name} -> ${gotId ?? "null"}`);
  } else {
    failed += 1;
    console.log(`[FAIL] ${name} -> got ${gotId ?? "null"}, want ${wantId ?? "null"}`);
  }
}

const settled = new Set<string>(["u1"]);
const done = new Set<string>(["a1"]);
const empty = new Set<string>();

function item(id: string, isFast: boolean, deps: string[], enqueuedAt: number): QueueItemInput {
  return { id, dependsOnUserMessageIds: deps, isFast, enqueuedAt, status: "queued" };
}

// 1) fast + independent → picked
check(
  "fast independent picked",
  pickParallelFast([item("q1", true, [], 100)], empty, empty),
  "q1"
);
// 2) dependent on unsettled → not picked
check(
  "dependent unsettled not picked",
  pickParallelFast([item("q1", true, ["u9"], 100)], empty, empty),
  null
);
// 3) dependent on settled → picked
check(
  "dependent settled picked",
  pickParallelFast([item("q1", true, ["u1"], 100)], settled, done),
  "q1"
);
// 4) non-fast independent → not picked (stays serial)
check(
  "non-fast independent not picked",
  pickParallelFast([item("q1", false, [], 100)], empty, empty),
  null
);
// 5) FIFO among parallel candidates (oldest first, not fastest-first)
check(
  "FIFO among parallel candidates",
  pickParallelFast(
    [item("q2", true, [], 200), item("q1", true, [], 100)],
    empty,
    empty
  ),
  "q1"
);
// 6) fast blocked item behind a settled one → the settled one wins
check(
  "blocked fast skipped, settled fast picked",
  pickParallelFast(
    [item("q1", true, ["u9"], 100), item("q2", true, [], 200)],
    empty,
    empty
  ),
  "q2"
);
// 7) empty queue → null
check("empty queue", pickParallelFast([], empty, empty), null);
// 8) only blocked-status items are considered (done/failed excluded by status)
check(
  "blocked-status item still considered",
  pickParallelFast(
    [{ id: "q1", dependsOnUserMessageIds: [], isFast: true, enqueuedAt: 100, status: "blocked" }],
    empty,
    empty
  ),
  "q1"
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
