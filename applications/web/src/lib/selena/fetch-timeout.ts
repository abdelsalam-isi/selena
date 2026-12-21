// SESSION-ERRORS-TIMEOUTS (2026-11-17) - named abortable fetches.
// Problem (Nov 16, 05:04 + 18:43 EN timeouts): the turn failed with the
// raw JS text "The operation was aborted due to timeout" - a bare
// AbortError from an AbortSignal.timeout fetch - with nothing saying
// WHICH fetch aborted (WS-ticket 30s? file-read 20s? recovery 6s?).
// Fix: every abortable fetch on the turn submit/admission/recovery path
// goes through fetchWithNamedTimeout, which rethrows an abort as an
// Error named "FetchTimeout" with a machine-readable `code`
// (FETCH_TIMEOUT_<LABEL>) and a message carrying the label + timeout,
// e.g. "[fetch:ws-ticket] The operation was aborted due to timeout (30000ms)".
// Non-abort failures pass through untouched. No timeout value changes
// here: SUBMIT_TIMEOUT_MS stays 30s, RECOVERY_FETCH_MS stays 6s.
// Out of scope for this track: the ~60 other AbortSignal.timeout sites
// outside the turn path (llm.ts, tools.ts, routes, ...) - their aborts
// surface with different context and are not the Nov 16 ambiguity.

export type NamedFetchLabel = string;

/** True for the errors AbortSignal.timeout / fetch-abort produce.
 * Also true for the NAMED errors fetchWithNamedTimeout itself throws
 * (name "FetchTimeout", code FETCH_TIMEOUT_<LABEL>): getWsTicket's
 * retry-on-abort check runs on the error the helper threw, so the
 * helper's own output must classify as an abort - otherwise the retry
 * never fires (caught by staging test, 2026-11-17). */
export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: unknown; code?: unknown };
  if (e.name === "TimeoutError" || e.name === "AbortError" || e.name === "FetchTimeout") return true;
  if (e.code === "ABORT_ERR" || e.code === 20) return true;
  if (typeof e.code === "string" && e.code.startsWith("FETCH_TIMEOUT_")) return true;
  return false;
}

/**
 * fetch with a timeout that names itself on abort. `label` is a short
 * kebab-case id of the call site (e.g. "ws-ticket", "file-read") - it
 * becomes part of the thrown error's message and `code`, so the next
 * measurement can tell the aborting fetch apart in logs and rows.
 * The timeout itself is unchanged from the call site's old value.
 */
export async function fetchWithNamedTimeout(
  label: NamedFetchLabel,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (!isAbortError(err)) throw err;
    const code = `FETCH_TIMEOUT_${label.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
    const named = new Error(`[fetch:${label}] The operation was aborted due to timeout (${timeoutMs}ms)`);
    named.name = "FetchTimeout";
    (named as Error & { code?: string }).code = code;
    throw named;
  }
}
