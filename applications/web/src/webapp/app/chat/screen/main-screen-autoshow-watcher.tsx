/**
 * Main-session Screen AUTO-SHOW — the watcher component (renders nothing).
 *
 * Mounted once in the primary chat view (`app/chat/index.tsx`), primary
 * surface + chat route only — the same gating as the Screen titlebar tool,
 * so it never auto-opens on other routes or in tiles.
 *
 * How it watches without re-rendering the chat: it subscribes IMPERATIVELY
 * to the session view's `$messages` / `$busy` atoms (nanostores `.subscribe`,
 * no `useStore`), so the ~30×/s streaming flushes never re-render this
 * component or the chat shell around it. The chat view's perf contract
 * ("ChatView must not subscribe to $messages") is preserved: this component
 * is a separate, null-rendering leaf.
 *
 * Turn lifecycle (see `main-screen-autoshow.ts` for the pure decision):
 * - mount / turn start (`busy` false → true): baseline `seen` to every
 *   tool-call key already in the transcript, so history never triggers.
 * - while busy: the first tool-call key NOT in `seen` → `openMainScreen()`
 *   once, and `openedThisTurn` blocks any further auto-open this turn.
 * - turn end (`busy` true → false): `openedThisTurn` resets; the Screen is
 *   NOT closed — it stays open for the user to inspect / close.
 *
 * Residual race (documented, not hidden): if a tool-call part is published
 * in the same flush BEFORE the `busy` rise is delivered to this subscriber,
 * it lands in the turn-start baseline and that turn does not auto-open.
 * `busy` is asserted from the turn-start event, which precedes tool-call
 * streaming in the normal gateway order, so this should not occur in
 * practice; the browser proof (turn with a terminal call) covers the
 * normal order.
 */

import { useEffect, useRef } from 'react'

import { useSessionView } from '../session-view'
import { nextAutoShowKey, toolCallKeys } from './main-screen-autoshow'
import { openMainScreen } from './main-screen-open'

export function MainScreenAutoShow({ enabled }: { enabled: boolean }) {
  const view = useSessionView()
  // Baselines are refs, not state: they must never trigger a render, and
  // the imperative subscribers below must always read the live values.
  const seenRef = useRef<Set<string>>(new Set())
  const openedRef = useRef(false)
  const busyRef = useRef(false)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled

  useEffect(() => {
    if (!enabled) {
      return undefined
    }

    const baseline = () => new Set(toolCallKeys(view.$messages.get()))

    // Baseline at mount: a turn already running (or a resumed transcript
    // full of old tool calls) must not open on mount.
    busyRef.current = view.$busy.get()
    seenRef.current = baseline()
    openedRef.current = false

    const offBusy = view.$busy.subscribe(busy => {
      const wasBusy = busyRef.current
      busyRef.current = busy

      if (busy && !wasBusy) {
        // Turn started: everything already in the transcript is old work.
        seenRef.current = baseline()
      } else if (!busy && wasBusy) {
        // Turn ended: the next turn may auto-open once. The Screen itself
        // is deliberately NOT closed here.
        openedRef.current = false
      }
    })

    const offMessages = view.$messages.subscribe(messages => {
      if (!enabledRef.current || !busyRef.current) {
        return
      }

      const key = nextAutoShowKey(messages, true, seenRef.current, openedRef.current)

      if (key) {
        openedRef.current = true
        seenRef.current.add(key)
        openMainScreen()
      }
    })

    return () => {
      offBusy()
      offMessages()
    }
  }, [enabled, view])

  return null
}
