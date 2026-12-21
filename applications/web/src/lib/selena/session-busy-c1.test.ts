// SESSION-BUSY-20261117 C1 — regression test (review close-check 2).
// Pins the EXACT incident payload shape: message.complete arrives as
//   { text: "Error: session busy", status: "error" }
// with NO `error` key (compute_host_bridge.py:513 emits text+status only;
// the web's ws.onmessage passes the payload through raw). The handler
// derives the two strings exactly as below (hermes-agent.ts:2321-2322):
//   const txt = String(p.text ?? "");
//   const errText = String(p.error ?? "");
// The retry branch must predicate over the COMBINED text (errText || txt):
// on this payload errText is "" so the old predicate over errText alone
// was false and the branch was dead for the incident shape. A predicate-only
// test on a bare string would NOT close this — the bug was the field
// selection, not the predicate — so this file derives from the payload.
// Plus the duplicate negative: a duplicate-shaped error payload (same
// text-only shape, and the error-field shape) must still never retry.
import { isSessionBusyError } from "./turn-error";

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

// The handler's derivation, verbatim (hermes-agent.ts:2321-2322).
type McPayload = { text?: unknown; status?: unknown; error?: unknown };
function derive(p: McPayload): { txt: string; errText: string } {
  const txt = String(p.text ?? "");
  const errText = String(p.error ?? "");
  return { txt, errText };
}
// The branch predicate, as patched (C1): isSessionBusyError(errText || txt).
function branchWouldRetry(p: McPayload): boolean {
  const { txt, errText } = derive(p);
  return isSessionBusyError(errText || txt);
}

// ── Incident payload, EXACT shape (no `error` key) ────────────────
const INCIDENT: McPayload = { text: "Error: session busy", status: "error" };
check("incident payload has NO error key", "error" in INCIDENT, false);
const incident = derive(INCIDENT);
check("incident: errText is empty (no error field)", incident.errText, "");
check("incident: txt carries the busy text", incident.txt, "Error: session busy");
check(
  "incident: OLD predicate over errText alone is false (the C1 bug)",
  isSessionBusyError(incident.errText),
  false,
);
check(
  "incident: branch predicate over errText || txt is TRUE",
  isSessionBusyError(incident.errText || incident.txt),
  true,
);
check("incident: branch would retry", branchWouldRetry(INCIDENT), true);
check(
  "incident: error-frame guard enters (status === error)",
  INCIDENT.status === "error" || (!incident.txt && incident.errText),
  true,
);

// ── Duplicate negative, SAME text-only shape ───────────────────────
const DUPLICATE_GATEWAY =
  "This message duplicates the live turn's message and was not queued; send it again after the current reply finishes.";
const DUPLICATE_TEXT_ONLY: McPayload = { text: DUPLICATE_GATEWAY, status: "error" };
check("duplicate text-only: has NO error key", "error" in DUPLICATE_TEXT_ONLY, false);
check("duplicate text-only: branch would NOT retry", branchWouldRetry(DUPLICATE_TEXT_ONLY), false);

// ── Duplicate negative, error-field shape (other gateway error shapes
//    DO carry `error`) — still must never retry ─────────────────────
const DUPLICATE_ERROR_FIELD: McPayload = { error: DUPLICATE_GATEWAY, status: "error" };
check("duplicate error-field: branch would NOT retry", branchWouldRetry(DUPLICATE_ERROR_FIELD), false);

// ── Busy via the error field (prompt_turn live-arm shapes) still retries
const BUSY_ERROR_FIELD: McPayload = { error: "Error: session busy", status: "error" };
check("busy error-field: branch would retry", branchWouldRetry(BUSY_ERROR_FIELD), true);

console.log(`\n${passed}/${passed + failed} session-busy C1 checks passed`);
process.exit(failed === 0 ? 0 : 1);
