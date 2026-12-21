// ═══════════════════════════════════════════════════════════════════
// LAST200 — Task-to-session linkage WITHOUT any schema migration
// (worker B, fix 5). Finding: Task.sessionId ALREADY exists in the
// Prisma schema AND in the production database (with an FK to
// ChatSession, ON DELETE SET NULL) — the last-200 finding "Task rows
// linked to sessions: 0" is a write-path gap, not a missing column:
// POST /api/tasks never accepted or stored a sessionId, so every row
// was created with sessionId NULL. This module is the whole fix for
// new rows: validate an optional caller-supplied sessionId against
// ownership, then store it in the existing column. NO migration,
// NO new column, NO prisma db push, NO backfill that invents links:
// legacy rows with sessionId NULL stay NULL and are counted as
// unlinked in audits — a link is only ever written when the owning
// session is proven at creation time.
// Fence rules (fail-closed, no leak):
//   - A session links only when its userId EXACTLY equals the
//     authenticated caller. Sessions with a NULL userId (legacy)
//     are NOT linkable: ownership cannot be proven.
//   - An unknown or foreign sessionId rejects the whole task
//     creation with session_not_found (404, no task row, no quota
//     reserve consumed — validation runs BEFORE billing reserve).
//   - Reads filter by BOTH userId and sessionId, so a session
//     filter can never widen a listing across users.
// The TaskStep chain needs no code: TaskStep.taskId already FKs to
// Task, so TaskStep -> Task -> ChatSession traces work delivery
// once Task.sessionId is populated (see linkage queries in the
// worker-B report).
// Typing note: the helper takes `db: unknown` and narrows it
// internally. Prisma's generated findFirst method type is not
// assignable to a hand-written callback type under
// strictFunctionTypes, so a structural parameter type would fail
// tsc at every call site even though the call itself is valid.
// The runtime shape is checked defensively below instead.
// ═══════════════════════════════════════════════════════════════════

export type ResolveTaskSessionResult =
  | { sessionId: string | null }
  | { error: "session_not_found" };

interface SessionFinder {
  chatSession: {
    findFirst: (args: {
      where: { id: string; userId: string };
      select: { id: true };
    }) => Promise<{ id: string } | null>;
  };
}

/**
 * Validate an optional caller-supplied sessionId for task creation.
 * Returns { sessionId: null } when none was supplied (legacy
 * behaviour preserved: the task is created unlinked), { sessionId }
 * when the session exists AND belongs to `uid`, and
 * { error: "session_not_found" } otherwise (unknown id, foreign
 * owner, or unprovable NULL-owner session — indistinguishable by
 * design, so a foreign id leaks nothing).
 */
export async function resolveTaskSessionId(
  db: unknown,
  uid: string,
  rawSessionId: unknown,
): Promise<ResolveTaskSessionResult> {
  const sessionId = typeof rawSessionId === "string" ? rawSessionId.trim() : "";
  if (!sessionId) return { sessionId: null };
  const finder = (db as SessionFinder | null)?.chatSession;
  if (!finder || typeof finder.findFirst !== "function") {
    return { error: "session_not_found" };
  }
  const row = await finder
    .findFirst({ where: { id: sessionId, userId: uid }, select: { id: true } })
    .catch(() => null);
  if (!row || typeof row.id !== "string" || row.id !== sessionId) {
    return { error: "session_not_found" };
  }
  return { sessionId };
}
