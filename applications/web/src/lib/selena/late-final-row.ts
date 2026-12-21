// ═══════════════════════════════════════════════════════════════════
// TRACK-C-20261118 — Late-final row selection (pure module, no imports).
// F2: the server turn finished 8.8 min AFTER the client's recovery
// window gave up, and its final text sat in Hermes session messages,
// undelivered. The sweep re-polls those messages for recovery-timeout
// rows; this is the row picker, kept identical in rule to the in-turn
// recovery's finalAssistantRow (hermes-agent.ts) so a late delivery
// delivers exactly what in-turn recovery would have delivered:
// the final assistant row — assistant + non-empty text + newer than the
// turn start (5 s clock slack) + NOT an intermediate tool-call row.
// Priority: finish_reason="stop" wins; otherwise the newest text row
// without tool calls. Providers sometimes leave finish empty, so an
// empty finish still counts when the row has text and no tools.
// ═══════════════════════════════════════════════════════════════════

export const RECOVERY_TS_SLACK_S = 5;

export interface HermesSessionMessage {
  role?: unknown;
  content?: unknown;
  timestamp?: unknown;
  finish_reason?: unknown;
  tool_calls?: unknown;
}

export function selectLateFinalRow(
  msgs: unknown[],
  turnStartEpoch: number | null,
  endEpochExclusive: number | null = null,
): { content: string; finish: string } | null {
  let best: { content: string; finish: string; ts: number } | null = null;
  for (const raw of msgs) {
    const m = raw as HermesSessionMessage;
    if (m?.role !== "assistant") continue;
    const content = typeof m.content === "string" ? m.content : "";
    if (!content.trim()) continue;
    const ts = typeof m.timestamp === "number" ? m.timestamp : 0;
    if (turnStartEpoch != null && ts <= turnStartEpoch - RECOVERY_TS_SLACK_S) continue;
    // Upper bound: the next gateway turn's start in this session. A
    // failed-then-healed turn can finish on the server AFTER the next
    // gateway turn started; its final row then falls outside its own
    // window and must NOT be delivered (safe miss, never a wrong
    // attribution to the newer turn).
    if (endEpochExclusive != null && ts >= endEpochExclusive) continue;
    const finish = String(m.finish_reason ?? "");
    if (finish === "tool_calls" || m.tool_calls != null) continue; // intermediate
    if (
      !best ||
      (finish === "stop" && best.finish !== "stop") ||
      (finish === best.finish && ts > best.ts)
    ) {
      best = { content, finish, ts };
    }
  }
  return best ? { content: best.content, finish: best.finish } : null;
}
