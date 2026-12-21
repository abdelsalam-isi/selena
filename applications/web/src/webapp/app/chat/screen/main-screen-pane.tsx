/**
 * Main-session Screen pane — live view of Selena's own headless desktop with
 * Take over / Hand back. Adapted from the Bot Screen's
 * `plugins/hermes-bots/screen-pane.tsx`: same noVNC attach/lease/eviction
 * logic, same backend-owned state (`display.status`, pushed as `display.lease`
 * events), but over the main session's ambient socket (see
 * `main-screen-connection.ts`) and with a responsive toolbar.
 *
 * 360px: the Bot Screen's tab asks for 448px (`minWidth: '28rem'`) and its
 * toolbar is one no-wrap row, so at 360px the right-hand controls are cut
 * off by 88px. This pane's tab asks for 320px (`main-screen-open.tsx`) and
 * its toolbar WRAPS (`flex-wrap`): secondary info (display/geometry,
 * placement, lease reason) hides below 420px/560px, and the Take over /
 * Hand back / Reconnect controls are `shrink-0`, so they are always fully
 * visible — wrapping to a second row rather than ever being cut off.
 *
 * State authority: the BACKEND owns runtime + lease (`display.status`,
 * pushed as `display.lease` events); this pane paints a cache of it. The RFB
 * stream is a sibling WebSocket handed to noVNC's RFB; `viewOnly` here is UX
 * only — the gateway drops input from anyone but the lease holder.
 *
 * Every attach spends a single-use ticket, so a lease flip that the bridge
 * answers with close 4000 (`control-taken`) re-attaches in watch mode on a
 * fresh ticket under a brief caption; a bridge that keeps evicting fresh
 * attaches is bounded to a few rapid retries before the error state.
 */

import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useGatewayRequest } from '@webapp/app/gateway/hooks/use-gateway-request'
import { Button } from '@webapp/components/ui/button'
import { Codicon } from '@webapp/components/ui/codicon'
import { EmptyState } from '@webapp/components/ui/empty-state'
import { GlyphSpinner } from '@webapp/components/ui/glyph-spinner'
import { Tip } from '@webapp/components/ui/tooltip'
import { onGatewayEvent } from '@webapp/contrib/events'
import { $activeSessionId } from '@webapp/store/session'
import { useViewerIsAdmin } from '@webapp/lib/viewer-role'
import type { GatewayEvent } from '@hermes/shared'

import {
  isDisplayUnavailable,
  isEventForMainScreen,
  leaseHeldBy,
  mainDisplayRequest,
  resolveMainScreenWsUrl,
  viewerHash,
  type DisplayLease,
  type DisplayObserveResult,
  type DisplayStatus,
  type ScreenViewer
} from './main-screen-connection'
import { MainScreenInstallCard } from './main-screen-install'
import {
  $mainScreenState,
  beginMainScreenStatusRequest,
  setMainScreenLease,
  setMainScreenStatus,
  setMainScreenUnavailable,
  setMainScreenViewer
} from './main-screen-state'
import { MAIN_SCREEN_STRINGS } from './main-screen-strings'

type RfbLike = {
  viewOnly: boolean
  scaleViewport: boolean
  resizeSession: boolean
  focusOnClick: boolean
  background: string
  qualityLevel: number
  addEventListener: (type: string, handler: (event: { detail?: { clean?: boolean; reason?: string } }) => void) => void
  disconnect: () => void
  focus: () => void
  clipboardPasteFrom: (text: string) => void
}

type ConnState = 'idle' | 'attaching' | 'live' | 'error'

/** Bridge close code when another viewer took the lease (mirrors tui_gateway display bridge). */
const CLOSE_CONTROL_TAKEN = 4000
/** Evictions arriving this soon after dialing count toward the loop budget; slower ones reset it. */
const EVICTION_LOOP_WINDOW_MS = 10_000
const MAX_RAPID_EVICTIONS = 3
/** Mirrors tools/bot_desktop/rfb_filter.py's _MAX_CUT_TEXT: the bridge closes the display
 *  socket on any ClientCutText over this, so an oversized paste must never reach the client. */
const MAX_PASTE_CUT_TEXT = 256 * 1024

async function loadRfb(): Promise<
  new (target: HTMLElement, socket: WebSocket, options?: Record<string, unknown>) => RfbLike
> {
  const mod = (await import('@novnc/novnc')) as unknown as { default: new (...args: never[]) => RfbLike }

  return mod.default as unknown as new (
    target: HTMLElement,
    socket: WebSocket,
    options?: Record<string, unknown>
  ) => RfbLike
}

/** The viewer hashes its lease id with crypto.subtle and noVNC needs a secure context: over plain
 *  HTTP from another machine there is neither, so the pane says why instead of a stream. */
function ScreenNeedsHttps({ label }: { label: string }) {
  return globalThis.crypto?.subtle ? null : (
    <div className="absolute inset-0 grid place-items-center p-6 text-center text-xs text-white/70">{label}</div>
  )
}

export function MainScreenPane() {
  const t = MAIN_SCREEN_STRINGS
  const { requestGateway } = useGatewayRequest()
  const sessionId = useStore($activeSessionId)
  const state = useStore($mainScreenState)
  const status = state?.status ?? null
  const lease = state?.lease ?? status?.lease ?? null
  // The server mints this window's viewer id per attach (`display.observe`); the lease
  // names its holder by hash, so a reload can never inherit a stale holder's authority.
  const viewer = state?.viewer ?? null
  const iHold = leaseHeldBy(lease, viewer)
  // MITIGATION 2026-11-08 (owner order): Take over is admin-only. Non-admins see the
  // button disabled; the desktop image itself is still visible until the Hermes-side
  // leak fix (Fix A) deploys. Fail-closed: useViewerIsAdmin() defaults to false.
  const isAdmin = useViewerIsAdmin()

  // `display.*` for the main session: the chat's own socket, session-scoped,
  // never a `profile` param (see main-screen-connection.ts).
  const request = useCallback(
    <T,>(method: string, params: Record<string, unknown> = {}) =>
      mainDisplayRequest<T>(requestGateway, sessionId, method, params),
    [requestGateway, sessionId]
  )

  const canvasHost = useRef<HTMLDivElement | null>(null)
  const rfb = useRef<RfbLike | null>(null)
  const socket = useRef<WebSocket | null>(null)
  // Removes the current attach's `paste` listener; torn down on every detach so a stale
  // one never outlives its RFB client.
  const pasteCleanup = useRef<(() => void) | null>(null)
  const [conn, setConn] = useState<ConnState>('idle')
  const [error, setError] = useState<null | string>(null)
  const [busy, setBusy] = useState(false)
  // Caption after a 4000 eviction; cleared once the watch-mode re-attach paints live frames.
  const [evicted, setEvicted] = useState(false)
  const attachGeneration = useRef(0)
  const dialedAt = useRef(0)
  const rapidEvictions = useRef(0)

  const refresh = useCallback(async () => {
    // A reply that a newer request, a start result or a pushed event overtook is dropped by
    // the store; otherwise a slow `running: true` from before a stop repaints a dead screen.
    const token = beginMainScreenStatusRequest()

    try {
      const next = await request<DisplayStatus>('display.status')
      setMainScreenStatus(next, token)
      setError(null)
    } catch (err) {
      if (isDisplayUnavailable(err)) {
        setMainScreenUnavailable()
      }

      setError(err instanceof Error ? err.message : String(err))
    }
  }, [request])

  useEffect(() => {
    void refresh()

    const offLease = onGatewayEvent('display.lease', (event: GatewayEvent) => {
      const payload = event.payload as { lease?: DisplayLease } | undefined

      if (payload?.lease && isEventForMainScreen(event, status?.profile_key)) {
        setMainScreenLease(payload.lease)
      }
    })

    // A start/stop made outside this window (CLI, gateway auto-start, another client) is
    // pushed by the server-side runtime watcher. A stopped pane with no sibling surface
    // mounted has no other way to learn of it.
    const offStatus = onGatewayEvent('display.status', (event: GatewayEvent) => {
      const payload = event.payload as DisplayStatus | undefined

      if (payload?.profile_key && isEventForMainScreen(event, status?.profile_key)) {
        setMainScreenStatus(payload)
      }
    })

    return () => {
      offLease()
      offStatus()
    }
  }, [refresh, status?.profile_key])

  const detach = useCallback((handBack = false) => {
    attachGeneration.current += 1

    // noVNC closes without a status. Intentional pane closure must send 1000
    // first; reconnect teardown must keep the human lease instead.
    if (handBack) {
      socket.current?.close(1000)
    }

    rfb.current?.disconnect()
    rfb.current = null
    socket.current?.close()
    socket.current = null
    pasteCleanup.current?.()
    pasteCleanup.current = null
  }, [])

  const attach = useCallback(
    async (auto = false) => {
      if (!canvasHost.current) {
        return
      }

      if (!auto) {
        rapidEvictions.current = 0
      }

      detach()

      // The viewer hashes its lease id with crypto.subtle, and noVNC needs a secure context too.
      // A Webapp opened over plain HTTP from another machine has neither: never ask for a
      // viewer there (the pane says why) instead of failing on a missing digest afterwards.
      if (!globalThis.crypto?.subtle) {
        setConn('error')

        return
      }

      const generation = attachGeneration.current
      setConn('attaching')
      setError(null)

      try {
        // Load the client BEFORE dialing: noVNC's Websock installs its own `onopen`, so a socket that
        // opened while the dynamic import was still in flight never hands it the open event.
        const Rfb = await loadRfb()

        if (generation !== attachGeneration.current) {
          return
        }

        // Re-present the id this window already minted: a reconnect (network blip, 4000 eviction, Reconnect
        // button) must keep the human's lease bound to THIS pane, or the new stream is watch-only and the
        // old lease can only be cleared by force. The server honours a minted id only on the connection
        // that minted it; a foreign or stale id is silently replaced.
        const priorViewer: ScreenViewer | null = $mainScreenState.get()?.viewer ?? null

        const observe = await request<DisplayObserveResult>(
          'display.observe',
          priorViewer ? { viewer_id: priorViewer.id } : {}
        )

        const minted = { id: observe.viewer_id, hash: await viewerHash(observe.viewer_id) }
        setMainScreenStatus(observe)
        const url = await resolveMainScreenWsUrl(observe.ticket)

        if (generation !== attachGeneration.current || !canvasHost.current) {
          return
        }

        setMainScreenViewer(minted)
        dialedAt.current = Date.now()
        const ws = new WebSocket(url)
        ws.binaryType = 'arraybuffer'
        socket.current = ws
        // noVNC 1.7's `disconnect` detail carries only {clean}; the bridge's verdict lives in
        // the raw close frame (4000 = control-taken). Listen here, before RFB installs its
        // own `onclose`, so the code is known by the time the disconnect event fires.
        let closeCode = 0
        ws.addEventListener('close', event => {
          closeCode = event.code
        })
        const client = new Rfb(canvasHost.current, ws, { shared: true })
        client.scaleViewport = true
        client.resizeSession = false
        client.focusOnClick = true
        client.background = 'transparent'
        client.qualityLevel = 7
        client.viewOnly = !leaseHeldBy(observe.lease, minted)
        client.addEventListener('connect', () => {
          if (generation === attachGeneration.current) {
            setConn('live')
            setEvicted(false)
          }
        })
        client.addEventListener('disconnect', event => {
          // noVNC logs "Tried changing state of a disconnected RFB object" if we later call
          // disconnect() on a client that already closed itself (eviction, stream loss).
          if (rfb.current === client) {
            rfb.current = null
          }

          if (generation !== attachGeneration.current) {
            return
          }

          const reason = event.detail?.reason ?? ''

          if (closeCode === CLOSE_CONTROL_TAKEN || reason.includes('control-taken')) {
            // Evicted: the socket is dead, so the frozen frame must not stay up. Going idle
            // re-attaches in watch mode on a fresh ticket; a bridge that evicts every fresh
            // attach within the window is bounded, then lands in the error state + Reconnect.
            rapidEvictions.current =
              Date.now() - dialedAt.current < EVICTION_LOOP_WINDOW_MS ? rapidEvictions.current + 1 : 1

            if (rapidEvictions.current > MAX_RAPID_EVICTIONS) {
              setEvicted(false)
              setConn('error')
              setError(t.controlTaken)
            } else {
              setEvicted(true)
              setConn('idle')
            }
          } else if (event.detail?.clean) {
            setConn('idle')
          } else {
            setConn('error')
            setError(reason || t.streamLost)
          }

          void refresh()
        })
        rfb.current = client
        // Explicit user paste only: a native `paste` event on the canvas (never polling, never
        // logged) forwarded as noVNC ClientCutText. `viewOnly` is read live off `client`, so a
        // paste after control changes hands mid-session is silently dropped, same as the gateway's
        // own lease-gated RFB filter would drop it.
        const pasteTarget = canvasHost.current

        const handlePaste = (event: ClipboardEvent) => {
          if (client.viewOnly) {
            return
          }

          const text = event.clipboardData?.getData('text')

          if (text && text.length <= MAX_PASTE_CUT_TEXT) {
            event.preventDefault()
            client.clipboardPasteFrom(text)
          }
        }

        pasteTarget.addEventListener('paste', handlePaste)
        pasteCleanup.current = () => pasteTarget.removeEventListener('paste', handlePaste)
      } catch (err) {
        if (generation === attachGeneration.current) {
          setConn('error')
          setError(err instanceof Error ? err.message : String(err))
        }
      }
    },
    [detach, refresh, request, t.controlTaken, t.streamLost]
  )

  // Visibility is not lifecycle: the stream stays attached while the pane is
  // hidden; only unmount tears it down (and hands control back server-side).
  useEffect(() => () => detach(true), [detach])

  useEffect(() => {
    if (status?.running && conn === 'idle') {
      void attach(true)
    }
  }, [attach, conn, status?.running])

  useEffect(() => {
    if (rfb.current) {
      rfb.current.viewOnly = !iHold

      if (iHold) {
        rfb.current.focus()
      }
    }
  }, [iHold])

  const start = useCallback(async () => {
    setBusy(true)

    try {
      const next = await request<DisplayStatus>('display.start')
      setMainScreenStatus(next)
      setConn('idle')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [request])

  // The pending default-image switch: both answers pin an image server-side, so the card
  // disappears after either; approve leaves the container to be recreated on next terminal use.
  const decideImageSwitch = useCallback(
    async (approve: boolean) => {
      setBusy(true)

      try {
        const next = await request<DisplayStatus>('display.switchSandboxImage', { approve })
        setMainScreenStatus(next)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    },
    [request]
  )

  const takeOver = useCallback(async () => {
    // The button is disabled without a viewer; the guard keeps a keyboard-activated
    // stale closure from sending an empty viewer_id the server rejects.
    if (!viewer) {
      return
    }

    setBusy(true)

    try {
      const result = await request<{ lease: DisplayLease }>('display.lease.acquire', {
        viewer_id: viewer.id
      })

      setMainScreenLease(result.lease)

      if (conn !== 'live') {
        void attach()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [attach, conn, request, viewer])

  // `force` is the escape hatch for a lease this window no longer owns (a reload
  // minted a fresh viewer id; the old one still holds): the server refuses a
  // plain release from anyone but the holder.
  const handBack = useCallback(
    async (force = false) => {
      setBusy(true)

      try {
        const params = force ? { force: true } : { viewer_id: viewer?.id }
        const result = await request<{ lease: DisplayLease }>('display.lease.release', params)
        setMainScreenLease(result.lease)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    },
    [request, viewer?.id]
  )

  if (state?.unavailable) {
    return <EmptyState description={t.unavailableBody} title={t.unavailableTitle} />
  }

  if (status && !status.supported) {
    return <EmptyState description={t.unsupportedBody} title={t.unsupportedTitle} />
  }

  if (status && !status.installed) {
    return <MainScreenInstallCard onInstalled={next => setMainScreenStatus(next)} request={request} status={status} />
  }

  if (status && !status.running && status.image_switch) {
    const sw = status.image_switch

    return (
      <div className="grid min-h-48 place-items-center p-6 text-center">
        <div className="flex max-w-md flex-col items-center gap-2">
          <div className="text-sm font-medium">{t.imageSwitchTitle}</div>
          <div className="text-xs text-muted-foreground">{t.imageSwitchBody(sw.current_image, sw.target_image)}</div>
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => void decideImageSwitch(true)} size="sm">
              {busy ? <GlyphSpinner /> : <Codicon name="arrow-swap" />}
              {t.imageSwitchApprove}
            </Button>
            <Button disabled={busy} onClick={() => void decideImageSwitch(false)} size="sm" variant="ghost">
              {t.imageSwitchKeep}
            </Button>
          </div>
          {error ? <div className="text-xs text-red-500">{error}</div> : null}
        </div>
      </div>
    )
  }

  if (status && !status.running) {
    return (
      <div className="grid min-h-48 place-items-center p-6 text-center">
        <div className="flex flex-col items-center gap-2">
          <div className="text-sm font-medium">{t.stoppedTitle}</div>
          <div className="text-xs text-muted-foreground">{status.blocker ?? t.stoppedBody}</div>
          <Button disabled={busy || Boolean(status.blocker)} onClick={() => void start()} size="sm">
            {busy ? <GlyphSpinner /> : <Codicon name="play" />}
            {t.start}
          </Button>
          {error ? <div className="text-xs text-red-500">{error}</div> : null}
        </div>
      </div>
    )
  }

  // A failed display.status (denied, unreachable) must say so: without a
  // status the toolbar below would render over a black viewport with a
  // disabled Take over and no explanation.
  if (!status && error) {
    return <EmptyState description={error} title={t.statusFailedTitle} />
  }

  const humanOther = lease?.holder === 'human' && !iHold

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {/* Responsive toolbar (360px): wraps instead of cutting off. Secondary info
          (display/geometry, placement, lease reason) hides below 420px/560px;
          the status pill and the Take over / Hand back / Reconnect controls are
          shrink-0, so they stay fully visible on a second row if needed. */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1.5 text-xs">
        <Codicon name="device-desktop" />
        <span className="font-medium">{t.title}</span>
        {status?.display ? (
          <span className="hidden text-muted-foreground min-[420px]:inline">
            {status.display} · {status.geometry}
          </span>
        ) : null}
        {status?.placement?.startsWith('terminal:') ? (
          // Where the desktop lives matters for what a takeover can reach: inside the terminal's sandbox,
          // not on the gateway host.
          <span className="hidden rounded bg-(--ui-bg-tertiary) px-1.5 py-0.5 text-muted-foreground min-[420px]:inline">
            {t.placementSandbox(status.placement.slice('terminal:'.length))}
          </span>
        ) : null}
        <span className="grow" />
        {lease?.holder === 'human' && lease.reason ? (
          // Why control was taken stays readable while the human acts.
          <span
            className="hidden max-w-[40%] truncate rounded bg-amber-500/15 px-2 py-0.5 text-amber-600 dark:text-amber-400 min-[560px]:inline-flex"
            title={lease.reason}
          >
            <Codicon name="bell" /> {lease.reason}
          </span>
        ) : null}
        {iHold ? (
          <span className="shrink-0 rounded bg-red-500/15 px-2 py-0.5 font-medium text-red-600 dark:text-red-400">
            {t.youControl}
          </span>
        ) : humanOther ? (
          <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-muted-foreground">{t.otherControls}</span>
        ) : (
          <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-muted-foreground">{t.agentControls}</span>
        )}
        {iHold ? (
          <Button className="shrink-0" disabled={busy} onClick={() => void handBack()} size="sm" variant="secondary">
            <Codicon name="debug-continue" /> {t.handBack}
          </Button>
        ) : (
          <>
            {humanOther ? (
              <Tip label={t.handBackForceHint}>
                <Button
                  className="shrink-0"
                  disabled={busy}
                  onClick={() => void handBack(true)}
                  size="sm"
                  variant="secondary"
                >
                  <Codicon name="debug-continue" /> {t.handBackForce}
                </Button>
              </Tip>
            ) : null}
            {/* The lease is granted to a server-minted viewer id; until `display.observe` has
                minted one for this attach a Take over could only send an empty id and dead-end
                on "viewer_id required". Reconnect is the way to mint one. */}
            <Button
              className="shrink-0"
              disabled={busy || conn === 'attaching' || !viewer || !isAdmin}
              onClick={() => void takeOver()}
              size="sm"
            >
              <Codicon name="record-keys" /> {t.takeOver}
            </Button>
          </>
        )}
        <Tip label={t.reconnect}>
          <Button
            aria-label={t.reconnect}
            className="shrink-0"
            disabled={conn === 'attaching'}
            onClick={() => void attach()}
            size="sm"
            variant="ghost"
          >
            <Codicon name="refresh" />
          </Button>
        </Tip>
      </div>
      <div
        className={
          iHold ? 'relative min-h-0 grow bg-black ring-2 ring-inset ring-red-500/70' : 'relative min-h-0 grow bg-black'
        }
      >
        {/* data-terminal: the same keyboard-ownership marker the terminal pane uses, so the app's
            type-to-focus / bare-key shortcuts never steal keystrokes meant for the remote screen.
            data-remote-screen: tells the ⌘W close-tab router this is NOT a local terminal tab —
            the chord belongs to the remote desktop, nothing local should close. */}
        <div className="absolute inset-0" data-remote-screen="" data-terminal="" ref={canvasHost} />
        {conn === 'attaching' ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-white/70">
            <GlyphSpinner /> {t.attaching}
          </div>
        ) : null}
        {evicted ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 bg-amber-950/80 px-3 py-1.5 text-center text-xs text-amber-100">
            {t.controlTaken}
          </div>
        ) : null}
        {conn === 'error' && error ? (
          <div className="absolute inset-x-0 bottom-0 bg-red-950/80 px-3 py-1.5 text-xs text-red-200">{error}</div>
        ) : null}
        <ScreenNeedsHttps label={t.needsHttps} />
      </div>
    </div>
  )
}
