// ═══════════════════════════════════════════════════════════════════
// FIX-RESEND (2026-11-08) — Duplicate re-send storm, client-side.
//
// Proven (Phase A §6, §2): users re-send identical text while a turn
// is live because the live turn gives no visible progress for tens of
// seconds (median full-turn 20s). 171 identical re-send pairs in 7d.
// Each re-send used to travel to the server as a second turn: it was
// queued behind the live turn and then ran as a duplicate turn (a
// second user row + a second answer for the same text), and — when it
// reached Hermes while the first turn was still live — hit the
// gateway duplicate guard (error 4009) and wrote a failed assistant
// row, so each re-send looked like an error.
//
// Fix (client only — the gateway guard stays as the backstop): while
// a turn for the SAME text is already live or queued in THIS
// conversation, an identical pure-text re-send is NOT submitted at
// all. The user is told, in plain Arabic, that the first reply is
// still coming (DUPLICATE_LIVE_TURN_AR — the same string the
// TEMP-ERROR-FIX already surfaces for this case). Nothing is dropped
// silently: the original message and its live reply stay visible,
// the send button for that exact text is disabled with the same
// explanation, and pressing Enter shows the same notice.
// Non-identical text still queues normally (Track 5 behaviour,
// unchanged). Text with attachments / library files is never treated
// as a duplicate (the payload differs).
//
// Pure module: no DB, no imports — safe for the store and composer.
// ═══════════════════════════════════════════════════════════════════

/** Minimal shape of a chat message — structural, so store + composer
 *  can pass UiMessage[] without importing the client module. */
export interface LiveTurnMessageLike {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: string;
  parentMessageId?: string | null;
  attachments?: { name?: string }[] | null;
}

/** Normalise for duplicate comparison: trim + collapse all whitespace
 *  runs (spaces, newlines, tabs) to one space. Case is kept: "اهه" and
 *  "اهه " are the same send; different wording is not. */
export function normalizeDuplicateText(text: string): string {
  return String(text ?? "")
    .trim()
    .replace(/\s+/g, " ");
}

function hasAttachments(m: LiveTurnMessageLike): boolean {
  return Array.isArray(m.attachments) && m.attachments.length > 0;
}

/**
 * Normalised texts of the pure-text user messages whose turn is
 * currently in flight in this conversation:
 *  • the user message behind a streaming/waiting assistant reply
 *    (via parentMessageId, else the nearest preceding user message);
 *  • a user message already queued (Track 5) whose turn has not
 *    started yet — re-sending it would queue a second identical turn.
 * User messages with attachments are excluded (payload differs).
 */
export function liveTurnUserTexts(messages: readonly LiveTurnMessageLike[]): Set<string> {
  const out = new Set<string>();
  const byId = new Map(messages.map((m) => [m.id, m]));
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === "assistant" && (m.status === "streaming" || m.status === "waiting")) {
      let userMsg: LiveTurnMessageLike | undefined;
      if (m.parentMessageId) userMsg = byId.get(m.parentMessageId);
      if (!userMsg) {
        for (let j = i - 1; j >= 0; j--) {
          if (messages[j].role === "user") {
            userMsg = messages[j];
            break;
          }
        }
      }
      if (userMsg && !hasAttachments(userMsg)) {
        const t = normalizeDuplicateText(userMsg.content);
        if (t) out.add(t);
      }
    } else if (m.role === "user" && m.status === "queued" && !hasAttachments(m)) {
      const t = normalizeDuplicateText(m.content);
      if (t) out.add(t);
    }
  }
  return out;
}

/**
 * True when this pure-text send duplicates a turn already live or
 * queued in this conversation. `hasFiles` must be true when the send
 * carries attachments / library files (then it is never a duplicate).
 */
export function isDuplicateOfLiveTurn(
  text: string,
  messages: readonly LiveTurnMessageLike[],
  hasFiles = false
): boolean {
  if (hasFiles) return false;
  const t = normalizeDuplicateText(text);
  if (!t) return false;
  return liveTurnUserTexts(messages).has(t);
}
