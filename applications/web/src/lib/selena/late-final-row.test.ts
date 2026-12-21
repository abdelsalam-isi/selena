// TRACK-C-20261118 — unit tests for the late-final row picker.
// Style: repo convention (session-busy.test.ts) — compiled with tsc,
// run in node, tiny check() harness, no framework.
// Pins the picker to the in-turn recovery rule (finalAssistantRow in
// hermes-agent.ts): final assistant row, non-empty text, newer than the
// turn start (5 s clock slack), never an intermediate tool-call row;
// finish_reason="stop" wins, otherwise the newest text row. Plus the
// late-delivery upper bound: rows at/after the next gateway turn's
// start are excluded, so a newer turn's final is never delivered as
// this turn's reply.
import { selectLateFinalRow } from "./late-final-row";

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

const T0 = 1_000_000; // turn start epoch seconds

check("empty list is null", selectLateFinalRow([], T0), null);
check(
  "single final row is picked",
  selectLateFinalRow([{ role: "assistant", content: "done text", timestamp: T0 + 10, finish_reason: "stop" }], T0),
  { content: "done text", finish: "stop" },
);
check(
  "stop wins over a newer plain row",
  selectLateFinalRow(
    [
      { role: "assistant", content: "final", timestamp: T0 + 10, finish_reason: "stop" },
      { role: "assistant", content: "later plain", timestamp: T0 + 20, finish_reason: "" },
    ],
    T0,
  ),
  { content: "final", finish: "stop" },
);
check(
  "newest plain row wins without a stop",
  selectLateFinalRow(
    [
      { role: "assistant", content: "first", timestamp: T0 + 10, finish_reason: "" },
      { role: "assistant", content: "second", timestamp: T0 + 20, finish_reason: "" },
    ],
    T0,
  ),
  { content: "second", finish: "" },
);
check(
  "tool_calls rows are skipped",
  selectLateFinalRow(
    [
      { role: "assistant", content: "tool text", timestamp: T0 + 30, finish_reason: "tool_calls" },
      { role: "assistant", content: "real final", timestamp: T0 + 10, finish_reason: "stop" },
    ],
    T0,
  ),
  { content: "real final", finish: "stop" },
);
check(
  "rows with tool_calls set are skipped even without the finish value",
  selectLateFinalRow(
    [{ role: "assistant", content: "x", timestamp: T0 + 10, finish_reason: "", tool_calls: [{ id: "1" }] }],
    T0,
  ),
  null,
);
check(
  "empty content is skipped",
  selectLateFinalRow([{ role: "assistant", content: "   ", timestamp: T0 + 10, finish_reason: "stop" }], T0),
  null,
);
check(
  "user rows are skipped",
  selectLateFinalRow([{ role: "user", content: "hi", timestamp: T0 + 10 }], T0),
  null,
);
check(
  "rows at or before turn start (5 s slack) are skipped",
  selectLateFinalRow(
    [
      { role: "assistant", content: "old", timestamp: T0 - 5, finish_reason: "stop" },
      { role: "assistant", content: "also old", timestamp: T0 - 6, finish_reason: "stop" },
    ],
    T0,
  ),
  null,
);
check(
  "rows just after the slack count",
  selectLateFinalRow([{ role: "assistant", content: "new", timestamp: T0 - 4, finish_reason: "stop" }], T0),
  { content: "new", finish: "stop" },
);
check(
  "upper bound excludes the next turn's final",
  selectLateFinalRow(
    [
      { role: "assistant", content: "mine", timestamp: T0 + 10, finish_reason: "stop" },
      { role: "assistant", content: "next turn", timestamp: T0 + 100, finish_reason: "stop" },
    ],
    T0,
    T0 + 50,
  ),
  { content: "mine", finish: "stop" },
);
check(
  "final after the upper bound is a safe miss, not a wrong delivery",
  selectLateFinalRow(
    [{ role: "assistant", content: "too late", timestamp: T0 + 100, finish_reason: "stop" }],
    T0,
    T0 + 50,
  ),
  null,
);
check(
  "null turn start accepts any row (no floor)",
  selectLateFinalRow([{ role: "assistant", content: "any", timestamp: 5, finish_reason: "stop" }], null),
  { content: "any", finish: "stop" },
);

console.log(`late-final-row.test: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
