// ═══════════════════════════════════════════════════════════════════
// LAST200 — Empty-done guard, shared definition (worker B, fixes 2+5).
// POLICY (decided once, applied identically on every done-write path):
//   NEVER mark an assistant turn `done` with zero real output. An
//   empty completion is recorded as `failed` with the coded error
//   [stage:empty_result] — there is NO automatic retry. Rationale:
//   an empty completion is a generation failure, not a transient
//   transport error: re-running the same prompt on the same engine
//   costs a second full turn and can return the same degenerate
//   output. The retry, if any, is the user's explicit next message,
//   which starts clean. (The Hermes path already failed fast this
//   way; this module makes the rule explicit and shared instead of
//   re-implemented per path with different holes.)
// WHAT COUNTS AS REAL OUTPUT (a turn is `done` iff ANY holds):
//   1. Non-blank model text. (Whitespace-only text is empty.)
//   2. A delivered file/media artifact attached to the turn's
//      message row (Attachment count > 0) — e.g. a generated file
//      the user can open, even when the model wrote no text.
//   3. A COMPLETED delivery tool event: status "done" AND tool in
//      DELIVERY_TOOLS (write_file / patch / image_generate /
//      text_to_speech). A completed read/search/fetch is NOT a
//      delivery: the user received nothing they can use.
//   4. A delegation-completion marker carrying non-blank display
//      text (the subagent summary card the user actually sees).
// WHAT EXPLICITLY DOES NOT COUNT (holes in the previous Hermes
// guard, which counted ANY tool event or ANY delegation task):
//   - tool events with status "running" (started, never finished)
//     or "failed";
//   - internal scaffolding chips: gap_recover, result_verify —
//     recovery/verification bookkeeping, not user output;
//   - delegation tasks in any state (queued/running/completed):
//     a spawned subagent is not, by itself, an answer. Only the
//     completion marker's display text counts (rule 4).
//   - an attach-failure notice appended after the guard: it is
//     never fed into this check (callers run the guard BEFORE
//     appending any notice), so it can never mask an empty turn.
// Pure module: no DB, no imports — safe for hermes-agent, engine,
// routes and tests alike. Attachment counts are supplied by the
// caller (a DB count at finalise time), never guessed here.
// ═══════════════════════════════════════════════════════════════════

/** Tools whose completed run delivers a user-visible artifact. */
export const DELIVERY_TOOLS: ReadonlySet<string> = new Set([
  "write_file",
  "patch",
  "image_generate",
  "text_to_speech",
]);

/** Internal scaffolding chips: never user output on their own. */
export const SCAFFOLD_TOOLS: ReadonlySet<string> = new Set([
  "gap_recover",
  "result_verify",
]);

export interface GuardToolEvent {
  tool: string;
  status: string;
}

export interface GuardDelegation {
  /** Non-blank display text of the delegation-complete marker, if any. */
  completedDisplayText?: string | null;
}

export interface TurnOutputEvidence {
  /** Final model text (before any attach-failure notice is appended). */
  text: string | null | undefined;
  /** Tool-chip events accumulated during the turn. */
  toolEvents?: readonly GuardToolEvent[] | null;
  /** Delegation state, if the turn used subagents. */
  delegation?: GuardDelegation | null;
  /** Attachment rows on the turn's message at finalise time. */
  attachmentCount?: number | null;
}

/** True iff the evidence contains at least one real output (see header). */
export function hasRealTurnOutput(ev: TurnOutputEvidence): boolean {
  if (typeof ev.text === "string" && ev.text.trim().length > 0) return true;
  if ((ev.attachmentCount ?? 0) > 0) return true;
  for (const e of ev.toolEvents ?? []) {
    if (e.status === "done" && DELIVERY_TOOLS.has(e.tool)) return true;
  }
  if (typeof ev.delegation?.completedDisplayText === "string" &&
      ev.delegation.completedDisplayText.trim().length > 0) return true;
  return false;
}

/** Inverse of hasRealTurnOutput: true iff the turn must NOT be `done`. */
export function isEmptyTurnOutput(ev: TurnOutputEvidence): boolean {
  return !hasRealTurnOutput(ev);
}

/** Counts only (no content) for the failed row's audit metadata. */
export function emptyTurnAudit(ev: TurnOutputEvidence): {
  toolEventCount: number;
  deliveryToolDoneCount: number;
  attachmentCount: number;
} {
  const events = ev.toolEvents ?? [];
  return {
    toolEventCount: events.length,
    deliveryToolDoneCount: events.filter(
      (e) => e.status === "done" && DELIVERY_TOOLS.has(e.tool),
    ).length,
    attachmentCount: ev.attachmentCount ?? 0,
  };
}
