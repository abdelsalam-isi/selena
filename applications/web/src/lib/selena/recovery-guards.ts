// ═══════════════════════════════════════════════════════════════════
// Recovery guards — pure logic for the D-gemini-429 fix (2026-11-18).
// No imports: unit-testable with the repo's own tsc + node, same pattern
// as src/lib/selena/eligibility.test.ts / survey-fix.test.ts.
//
// Background (session 805342c9, 2026-11-17 09:36 EET): a healthy work
// turn whose Hermes parent had COMPLETED and whose PDF-skill subagent
// was still running was misread as "interrupted" by the scheduler
// sweep (streaming row + no live WS buffer + age > 120s) and re-run on
// the LOCAL engine. The local run called Gemini on the exhausted
// 20/day free tier → 429 → the healthy turn's row was overwritten as
// failed [provider:quota]. The LiteLLM main-path chain could not have
// caught it: it is staging-only (flag OFF, no live top-level
// fallback_providers) and it wraps Hermes' perform_api_call, while
// this 429 came from the webapp's own llm.ts Gemini client.
// ═══════════════════════════════════════════════════════════════════

/**
 * Non-terminal delegation task statuses. Keep in sync with
 * DELEGATION_TERMINAL in ./hermes-tool-labels.ts (terminal:
 * completed|failed|error|timeout|interrupted|stalled). A task in one
 * of these states means the subagent is still working.
 */
export const DELEGATION_PENDING_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "running",
]);

/**
 * How long a delegation-pending row is treated as alive by the healer.
 * Covers the longest observed delegated work (27 min for the 17-page
 * PDF-skill subagent in session 805342c9; slowest done parent turns
 * ~17 min) with margin. After this, normal healing applies, so a
 * silently-dead delegation still fails honestly instead of hanging
 * the conversation forever.
 */
export const DELEGATION_PENDING_MAX_AGE_MS = 2 * 60 * 60 * 1000;

/**
 * True when a Message row's moaMeta shows an async delegation with at
 * least one task still queued/running AND the row is younger than
 * DELEGATION_PENDING_MAX_AGE_MS. Such a row is NOT an interrupted
 * turn — its Hermes parent completed and the subagent result is still
 * coming. Never throws: unparseable input means "no delegation
 * evidence" (old behaviour) rather than a crashed sweep.
 */
export function hasPendingDelegation(
  moaMeta: string | null | undefined,
  createdAtMs: number,
  nowMs: number = Date.now(),
): boolean {
  if (!moaMeta) return false;
  if (!Number.isFinite(createdAtMs) || !Number.isFinite(nowMs)) return false;
  if (nowMs - createdAtMs >= DELEGATION_PENDING_MAX_AGE_MS) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(moaMeta);
  } catch {
    return false;
  }
  const tasks = (parsed as { delegation?: { tasks?: unknown } } | null)?.delegation
    ?.tasks;
  if (!Array.isArray(tasks)) return false;
  return tasks.some(
    (t) =>
      t !== null &&
      typeof t === "object" &&
      typeof (t as { status?: unknown }).status === "string" &&
      DELEGATION_PENDING_STATUSES.has(
        (t as { status: string }).status,
      ),
  );
}

/**
 * True when a Gemini error message is a DAILY free-tier quota
 * exhaustion (20 generate_content requests/day), as opposed to a
 * transient per-minute burst. The daily cap cannot recover inside
 * this turn (the Nov 16 21:11 instance said "retry in 10h49m"), so
 * retrying Gemini again is futile — the caller must fall through to
 * the free rotation chain or fail honestly instead of burning another
 * call on the same exhausted quota.
 *
 * Matched signals (from real stored errors):
 * - the free-tier metric generativelanguage.googleapis.com/
 *   generate_content_free_tier_requests (quotaId
 *   GenerateRequestsPerDayPerProjectPerModel-FreeTier — the daily one)
 * - explicit "per day" wording ("Generate content requests per day
 *   limit exceeded")
 * A bare "429" / "quota" without these signals is NOT daily (it may
 * be a per-minute burst, where the existing retry still helps).
 */
export function isDailyQuotaError(message: string | null | undefined): boolean {
  const msg = String(message ?? "");
  if (!msg) return false;
  return (
    /generate_content_free_tier_requests/i.test(msg) ||
    /GenerateRequestsPerDay/i.test(msg) ||
    /requests per day limit exceeded/i.test(msg)
  );
}
