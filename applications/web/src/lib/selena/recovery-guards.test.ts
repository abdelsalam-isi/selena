// D-gemini-429 (2026-11-18) — pure-logic unit test for recovery-guards.
// Pattern: compiled with the repo's own tsc, run in node (same as
// src/lib/selena/eligibility.test.ts / survey-fix.test.ts).
// Run: ./run-recovery-guards-tests.sh
import {
  hasPendingDelegation,
  isDailyQuotaError,
  DELEGATION_PENDING_MAX_AGE_MS,
} from "./recovery-guards";

let passed = 0;
let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) {
    passed++;
    console.log(`[PASS] ${name}`);
  } else {
    failed++;
    console.log(`[FAIL] ${name} -> got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
  }
}

const NOW = 1794901000000; // 2026-11-17 ~09:36 EET, the incident minute
const YOUNG = NOW - 10 * 60_000; // 10 min old: inside the 2h window
const OLD = NOW - 3 * 60 * 60_000; // 3h old: past the 2h window

const meta = (tasks: Array<{ status: string } | null> | null, extra?: object) =>
  JSON.stringify({ engine: "hermes-agent", delegation: tasks === null ? null : { id: "deleg_x", tasks, ...(extra ?? {}) } });

// --- hasPendingDelegation ---
check("null moaMeta -> false", hasPendingDelegation(null, YOUNG, NOW), false);
check("undefined moaMeta -> false", hasPendingDelegation(undefined, YOUNG, NOW), false);
check("empty moaMeta -> false", hasPendingDelegation("", YOUNG, NOW), false);
check("malformed JSON -> false (never throws)", hasPendingDelegation("{not json", YOUNG, NOW), false);
check("no delegation key -> false", hasPendingDelegation(JSON.stringify({ engine: "hermes-agent" }), YOUNG, NOW), false);
check("delegation null -> false", hasPendingDelegation(meta(null), YOUNG, NOW), false);
check("delegation tasks [] -> false", hasPendingDelegation(meta([]), YOUNG, NOW), false);
check("one running task -> true (the incident row)", hasPendingDelegation(meta([{ status: "running" }]), YOUNG, NOW), true);
check("one queued task -> true", hasPendingDelegation(meta([{ status: "queued" }]), YOUNG, NOW), true);
check("running + completed mix -> true", hasPendingDelegation(meta([{ status: "completed" }, { status: "running" }]), YOUNG, NOW), true);
check("all completed -> false", hasPendingDelegation(meta([{ status: "completed" }]), YOUNG, NOW), false);
check("all terminal (failed/error/timeout/interrupted/stalled) -> false",
  hasPendingDelegation(meta([{ status: "failed" }, { status: "error" }, { status: "timeout" }, { status: "interrupted" }, { status: "stalled" }]), YOUNG, NOW), false);
check("unknown status -> false", hasPendingDelegation(meta([{ status: "mystery" }]), YOUNG, NOW), false);
check("null task entry -> false", hasPendingDelegation(meta([null]), YOUNG, NOW), false);
check("running task but row 3h old -> false (backstop: old rows still heal)", hasPendingDelegation(meta([{ status: "running" }]), OLD, NOW), false);
check("running task, row just under 2h -> true", hasPendingDelegation(meta([{ status: "running" }]), NOW - DELEGATION_PENDING_MAX_AGE_MS + 1000, NOW), true);
check("completed marker + no pending tasks -> false",
  hasPendingDelegation(meta([], { completed: { display_text: "done", task_count: 1, completed_count: 1, failed_count: 0 } }), YOUNG, NOW), false);
check("non-finite createdAt -> false", hasPendingDelegation(meta([{ status: "running" }]), NaN, NOW), false);

// --- isDailyQuotaError ---
const STORED_TRUNCATED =
  "[provider:quota] Gemini API 429: {\n  \"error\": {\n    \"code\": 429,\n    \"message\": \"You exceeded your current quota, please check your plan and billing details. " +
    "For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. " +
    "To monitor your current usage, head to: https://ai.dev/rate-limit. \\n* Quota exceeded for metric: " +
    "generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, mode";
check("stored incident error (truncated) -> true", isDailyQuotaError(STORED_TRUNCATED), true);
check("full per-day wording -> true",
  isDailyQuotaError("Gemini API 429: {\"error\":{\"message\":\"Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-3.8-flash, description: Generate content requests per day limit exceeded on Free Tier.\"}}"), true);
check("GenerateRequestsPerDay quotaId -> true",
  isDailyQuotaError("quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier, quotaValue: 20"), true);
check("bare 429 -> false (may be per-minute burst)", isDailyQuotaError("Gemini API 429: Too Many Requests"), false);
check("quota word alone -> false", isDailyQuotaError("Error code: 429 - quota exceeded"), false);
check("503 overloaded -> false", isDailyQuotaError("Gemini API 503: The model is overloaded"), false);
check("empty -> false", isDailyQuotaError(""), false);
check("null -> false", isDailyQuotaError(null), false);
check("OpenRouter 429 -> false", isDailyQuotaError("OpenRouter 429: rate limited by provider"), false);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
