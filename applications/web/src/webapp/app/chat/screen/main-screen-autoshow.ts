/**
 * Main-session Screen AUTO-SHOW — pure decision logic (no React, no DOM).
 *
 * Owner order (2026-11-07 ~22:27 EET): the Screen must APPEAR automatically
 * when the AI is doing something on the desktop, so the user sees the work
 * without opening the Screen manually.
 *
 * Trigger signal — TOOL ACTIVITY, not mere turn-busy: the first `tool-call`
 * part in this session's live `$messages` (see `main-screen-autoshow.tsx`)
 * that was NOT already present when the turn started. A plain chat turn that
 * only streams text has no `tool-call` part, so it never auto-opens.
 *
 * Once per turn: after the first auto-open, `openedThisTurn` stays true
 * until the turn ends (`busy` falls), so later tool calls in the same turn
 * do not re-open. `openMainScreen()` itself refocuses if the tab is already
 * open, so even a double call is a no-op — but this layer never makes it.
 *
 * History can never trigger: the component baselines `seen` to every
 * tool-call key present at mount / at turn start, so tool calls from
 * earlier turns (or a resumed transcript) are already seen. Only a key
 * that appears DURING a live busy turn counts.
 *
 * Key shape: providers reuse tool-call ids (`call_0`) across turns and
 * chats, so the key is `<message id>\0<tool call id>` — never the call id
 * alone. (Same reuse warning as `store/tool-progress.ts`.)
 *
 * End of turn: nothing closes the Screen. It stays open; the user closes
 * it. Least surprising: closing it for the user would hide the result of
 * the work they just watched.
 */

import type { ChatMessage } from '@webapp/lib/chat-messages'

const KEY_SEPARATOR = '\u0000'

/** Every tool call in `messages`, in transcript order, as turn-stable keys. */
export function toolCallKeys(messages: readonly ChatMessage[]): string[] {
  const keys: string[] = []

  for (const message of messages) {
    if (message.role !== 'assistant') {
      continue
    }

    for (const part of message.parts ?? []) {
      if (part.type === 'tool-call' && part.toolCallId) {
        keys.push(`${message.id}${KEY_SEPARATOR}${part.toolCallId}`)
      }
    }
  }

  return keys
}

/**
 * The key that should auto-open the Screen now, or null.
 *
 * - `busy` false (turn over / idle) → null, always: history and text-only
 *   turns never open.
 * - `openedThisTurn` true → null: at most one auto-open per turn.
 * - Otherwise the first key not already in `seen` (i.e. a tool call that
 *   appeared during this turn), or null when there is none.
 */
export function nextAutoShowKey(
  messages: readonly ChatMessage[],
  busy: boolean,
  seen: ReadonlySet<string>,
  openedThisTurn: boolean
): string | null {
  if (!busy || openedThisTurn) {
    return null
  }

  for (const key of toolCallKeys(messages)) {
    if (!seen.has(key)) {
      return key
    }
  }

  return null
}
