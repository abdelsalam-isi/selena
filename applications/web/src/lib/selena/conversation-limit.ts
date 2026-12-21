// PHASE2-CONT — Pure conversation-detail limit parser (no DB, no imports).
// Extracted verbatim from the GET handler in
// src/app/selena/api/conversations/[id]/route.ts so the PHASE2 limit
// fix is regression-guarded by a unit test instead of living only as
// a comment in the route.
// The bug this guards: Number(null) === 0, so a missing ?limit= used
// to resolve to limit=1 (newest message only) instead of the
// documented default 500 (full thread). The fix is the explicit
// null check below — absence means 500, NOT Number(null).
// Behaviour is preserved exactly, including pre-existing edges that
// are NOT part of this fix and must not be "improved" silently:
//   • ?limit=0 clamps to 1 (Math.max(..., 1)); ?limit=2000 clamps to 1000.
//   • A non-numeric value (NaN) falls back to 500.
//   • ?limit= (empty string) parses as Number("") === 0, then clamps
//     to 1 — the same as before; only the null case was the bug.

export const CONVERSATION_LIMIT_DEFAULT = 500;
export const CONVERSATION_LIMIT_MAX = 1000;

export function resolveConversationLimit(rawLimitParam: string | null): number {
  const rawLimit = rawLimitParam === null ? CONVERSATION_LIMIT_DEFAULT : Number(rawLimitParam);
  return Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.floor(rawLimit), 1), CONVERSATION_LIMIT_MAX)
    : CONVERSATION_LIMIT_DEFAULT;
}
