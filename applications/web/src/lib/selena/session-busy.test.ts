// SESSION-BUSY-20261117 — unit tests (compiled with the repo's own tsc,
// run in node — same style as eligibility.test.ts).
// Pins the two 4009 variants apart with their EXACT gateway strings
// (verified live, read-only: custom.db rows 717ee563… [busy] and the
// duplicate moaMeta), and pins the retry contract: busy retries bounded
// and delivers exactly once; duplicate never retries (retrying it would
// double-send); anything else never retries; Stop cancels the wait.
import { classifyTurnError, isDuplicateLiveTurnError, isSessionBusyError } from "./turn-error";
import {
  SESSION_BUSY_MAX_ATTEMPTS,
  SESSION_BUSY_RETRY_DELAYS_MS,
  withSessionBusyRetry,
} from "./session-busy";

let passed = 0;
let failed = 0;
function check(name: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) {
    passed += 1;
    console.log(`[PASS] ${name}`);
  } else {
    failed += 1;
    console.log(`[FAIL] ${name} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}

// Exact gateway strings (live DB, read-only).
const BUSY_MOAMETA = "Error: session busy"; // incident row 717ee563…, 2026-11-16 21:19:14 EET, 915 ms
const BUSY_STORED = "[hermes-stream:unknown] Error: session busy";
const BUSY_RPC = "session busy"; // methods_prompt.py:1208 RPC 4009
const BUSY_HANDOFF = "session busy — wait for the current turn to finish, then retry the handoff";
const DUPLICATE_GATEWAY =
  "This message duplicates the live turn's message and was not queued; send it again after the current reply finishes.";
const DUPLICATE_AR = "الرسالة دي اتبعتت قبل كده والرد الأول لسه شغال — استنى يخلص وهيوصلك";
const SUBAGENT_BUSY = "subagent still running — wait for it to finish"; // a THIRD 4009: not retryable

// ── 1. Classifier: busy vs duplicate stay distinct ──────────────────
check("busy moaMeta text is busy", isSessionBusyError(BUSY_MOAMETA), true);
check("busy stored row text is busy", isSessionBusyError(BUSY_STORED), true);
check("busy bare RPC text is busy", isSessionBusyError(BUSY_RPC), true);
check("busy handoff text is busy", isSessionBusyError(BUSY_HANDOFF), true);
check("busy typed reason session_busy is busy", isSessionBusyError("session_busy"), true);
check("busy Error object is busy", isSessionBusyError(new Error(BUSY_RPC)), true);
check("duplicate gateway text is NOT busy", isSessionBusyError(DUPLICATE_GATEWAY), false);
check("duplicate arabic text is NOT busy", isSessionBusyError(DUPLICATE_AR), false);
check("duplicate gateway text IS duplicate", isDuplicateLiveTurnError(DUPLICATE_GATEWAY), true);
check("duplicate arabic text IS duplicate", isDuplicateLiveTurnError(DUPLICATE_AR), true);
check("busy text is NOT duplicate", isDuplicateLiveTurnError(BUSY_MOAMETA), false);
check("subagent-busy 4009 is NOT session-busy", isSessionBusyError(SUBAGENT_BUSY), false);
check("timeout is NOT busy", isSessionBusyError("The operation was aborted due to timeout"), false);
check("empty is NOT busy", isSessionBusyError(""), false);
check("null is NOT busy", isSessionBusyError(null), false);

// ── 2. Classification code for exhausted busy failures ──────────────
check(
  "busy stream codes hermes-stream:session_busy",
  classifyTurnError(BUSY_MOAMETA, "hermes-stream"),
  { stage: "hermes-stream", cls: "session_busy" },
);
check(
  "busy submit codes hermes-submit:session_busy",
  classifyTurnError(BUSY_RPC, "hermes-submit"),
  { stage: "hermes-submit", cls: "session_busy" },
);
check(
  "duplicate never codes session_busy",
  classifyTurnError(DUPLICATE_GATEWAY, "hermes-submit").cls !== "session_busy",
  true,
);

// ── 3. Retry contract ────────────────────────────────────────────────
const fakeSleep = (seen: number[]) => (ms: number) => {
  seen.push(ms);
  return Promise.resolve();
};

async function runAsyncTests(): Promise<void> {
  // busy, busy, success → one delivery, 3 attempts, backoff 15s + 20s.
  {
    const sleeps: number[] = [];
    const retries: Array<[number, number]> = [];
    let calls = 0;
    const r = await withSessionBusyRetry(
      () => {
        calls += 1;
        if (calls < 3) return Promise.reject(new Error(BUSY_RPC));
        return Promise.resolve("DELIVERED");
      },
      { sleep: fakeSleep(sleeps), onRetry: (n, d) => retries.push([n, d]) },
    );
    check("busy, busy, ok → delivered", r.value, "DELIVERED");
    check("busy, busy, ok → 3 attempts", r.attempts, 3);
    check("busy, busy, ok → submit ran 3×", calls, 3);
    check("busy, busy, ok → slept 15s then 20s", sleeps, [15_000, 20_000]);
    check("busy, busy, ok → onRetry fired twice", retries, [[1, 15_000], [2, 20_000]]);
  }

  // busy forever → exactly MAX_ATTEMPTS tries, then the busy error, sleeps 15+20+25.
  {
    const sleeps: number[] = [];
    let calls = 0;
    let thrown: unknown = null;
    try {
      await withSessionBusyRetry(
        () => {
          calls += 1;
          return Promise.reject(new Error(BUSY_MOAMETA));
        },
        { sleep: fakeSleep(sleeps) },
      );
    } catch (e) {
      thrown = e;
    }
    check("busy forever → 4 attempts total", calls, SESSION_BUSY_MAX_ATTEMPTS);
    check("busy forever → sleeps sum to 60s budget", sleeps, [...SESSION_BUSY_RETRY_DELAYS_MS]);
    check("busy forever → throws the busy error", (thrown as Error)?.message, BUSY_MOAMETA);
  }

  // duplicate → NO retry, NO wait: one attempt, error surfaces at once.
  {
    const sleeps: number[] = [];
    let calls = 0;
    let thrown: unknown = null;
    try {
      await withSessionBusyRetry(
        () => {
          calls += 1;
          return Promise.reject(new Error(DUPLICATE_GATEWAY));
        },
        { sleep: fakeSleep(sleeps) },
      );
    } catch (e) {
      thrown = e;
    }
    check("duplicate → exactly 1 attempt (no retry)", calls, 1);
    check("duplicate → never slept", sleeps, []);
    check("duplicate → throws the duplicate error", (thrown as Error)?.message, DUPLICATE_GATEWAY);
  }

  // any other error → no retry, no wait.
  {
    const sleeps: number[] = [];
    let calls = 0;
    let thrown: unknown = null;
    try {
      await withSessionBusyRetry(
        () => {
          calls += 1;
          return Promise.reject(new Error("The operation was aborted due to timeout"));
        },
        { sleep: fakeSleep(sleeps) },
      );
    } catch (e) {
      thrown = e;
    }
    check("timeout → exactly 1 attempt", calls, 1);
    check("timeout → never slept", sleeps, []);
    check("timeout → throws the timeout error", (thrown as Error)?.message, "The operation was aborted due to timeout");
  }

  // Stop before the wait starts → "cancelled", no sleep at all.
  {
    const sleeps: number[] = [];
    let calls = 0;
    let thrown: unknown = null;
    try {
      await withSessionBusyRetry(
        () => {
          calls += 1;
          return Promise.reject(new Error(BUSY_RPC));
        },
        { sleep: fakeSleep(sleeps), isCancelled: () => true },
      );
    } catch (e) {
      thrown = e;
    }
    check("cancel before busy wait → 1 attempt", calls, 1);
    check("cancel before busy wait → never slept", sleeps, []);
    check("cancel before busy wait → throws cancelled", (thrown as Error)?.message, "cancelled");
  }

  // Stop DURING the wait (Stop closes the WS; the helper notices on wake)
  // → the wait ends, "cancelled", no second attempt.
  {
    const sleeps: number[] = [];
    let calls = 0;
    let cancelled = false;
    let thrown: unknown = null;
    const sleepSetsCancelled = (ms: number) => {
      sleeps.push(ms);
      cancelled = true; // Stop pressed mid-wait
      return Promise.resolve();
    };
    try {
      await withSessionBusyRetry(
        () => {
          calls += 1;
          return Promise.reject(new Error(BUSY_RPC));
        },
        { sleep: sleepSetsCancelled, isCancelled: () => cancelled },
      );
    } catch (e) {
      thrown = e;
    }
    check("cancel during busy wait → 1 attempt", calls, 1);
    check("cancel during busy wait → one wait entered then aborted", sleeps, [15_000]);
    check("cancel during busy wait → throws cancelled", (thrown as Error)?.message, "cancelled");
  }

  // maxAttempts=1 → single attempt even for busy.
  {
    const sleeps: number[] = [];
    let calls = 0;
    let thrown: unknown = null;
    try {
      await withSessionBusyRetry(
        () => {
          calls += 1;
          return Promise.reject(new Error(BUSY_RPC));
        },
        { maxAttempts: 1, sleep: fakeSleep(sleeps) },
      );
    } catch (e) {
      thrown = e;
    }
    check("maxAttempts=1 → 1 attempt", calls, 1);
    check("maxAttempts=1 → never slept", sleeps, []);
    check("maxAttempts=1 → throws busy", (thrown as Error)?.message, BUSY_RPC);
  }
}

runAsyncTests()
  .then(() => {
    console.log(`\n${passed}/${passed + failed} session-busy checks passed`);
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch((e) => {
    console.log(`[FAIL] async harness threw: ${String(e)}`);
    process.exit(1);
  });
