/**
 * Main-session Screen — connection plumbing for Selena's OWN headless desktop
 * (the normal chat's session, not a bot).
 *
 * This mirrors `plugins/hermes-bots/screen-connection.ts`, but the route is
 * different in exactly one load-bearing way: the main session connects to the
 * gateway DIRECTLY on the chat's own socket — there is no bot profile route,
 * so `display.*` must NOT go through `host.requestProfile`.
 *
 * Why no `profile` param, ever: every `display.*` handler is `@_profile_scoped`
 * (`tui_gateway/server.py`). With an explicit `profile` it binds THAT named
 * profile's home — and `profile: 'default'` resolves to the LAUNCH home
 * (`/home/selena/.hermes`), i.e. the owner's desktop. An isolated user
 * (profile home under `/srv/selena-users/…`) sent with `profile: 'default'`
 * would be shown — and could take over — the OWNER's screen. That is a
 * privacy/isolation breach, not a fallback.
 *
 * With NO `profile` param the server scopes to the live session (`session_id`
 * → that session's `profile_home`), else to the connection ticket's profile
 * home (`ws_legacy_fallback.connection_profile_home()`), else the launch
 * profile. That is the session's own desktop in every topology, and it needs
 * NO backend change: the backend already supports a main-session target
 * through this session/ticket scoping.
 *
 * Two legs share one authenticated origin, exactly like the Bot Screen:
 * JSON-RPC (`display.*`) rides the chat's ambient gateway socket (via
 * `useGatewayRequest`'s `requestGateway`, which passes params through
 * untouched); the RFB stream rides a SIBLING WebSocket to `/api/display/ws`,
 * minted per attach by `display.observe` (single-use, 30 s ticket). The
 * ticket carries the scoped `hermes_home`, so the bridge dials THIS
 * session's RFB socket. The main socket needs no `retainProfile`: it is the
 * chat's own socket, kept open by the app while the chat is open.
 *
 * Core code cannot import the plugin module (`plugins/hermes-bots/` is behind
 * the plugin fence: plugins import only `@hermes/plugin-sdk`, core never
 * imports plugin code), so the two tiny pure helpers (`viewerHash`,
 * `leaseHeldBy`) are duplicated here with the same semantics — 12 hex chars
 * of sha256(viewer_id) — and the wire types come from `@hermes/shared`
 * (the generated contract), the same source the SDK re-exports.
 */

import { resolveSiblingWsUrl } from '@webapp/lib/sibling-ws-url'
import type { DisplayLease, DisplayObserveResult, DisplayStatus, GatewayEvent } from '@hermes/shared'

export type { DisplayLease, DisplayObserveResult, DisplayStatus } from '@hermes/shared'

/** This window's identity for one attach: the minted id plus its lease-payload hash. */
export interface ScreenViewer {
  id: string
  hash: string
}

/** An ambient-socket requester: `useGatewayRequest()`'s `requestGateway`. */
export type MainDisplayRequester = <T>(method: string, params?: Record<string, unknown>) => Promise<T>

const VIEWER_HASH_HEX = 12

/** `viewer_hash` as the lease broadcasts it: first 12 hex of sha256(viewer_id). */
export async function viewerHash(viewerId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(viewerId))

  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, VIEWER_HASH_HEX)
}

/** Does `viewer` (this window's attach) hold `lease`? The gateway names the holder by hash only
 *  (the raw id is a capability and never travels). */
export function leaseHeldBy(lease: DisplayLease | null | undefined, viewer: ScreenViewer | null | undefined): boolean {
  if (!lease || !viewer || lease.holder !== 'human') {
    return false
  }

  return lease.viewer_hash === viewer.hash
}

/** JSON-RPC method-not-found: the backend predates the `display.*` surface. */
export function isDisplayUnavailable(error: unknown): boolean {
  const record = typeof error === 'object' && error !== null ? (error as { code?: unknown; message?: unknown }) : null

  if (record?.code === -32601) {
    return true
  }

  const message = typeof record?.message === 'string' ? record.message.toLowerCase() : ''

  return message.includes('method not found') || message.includes('method-not-found')
}

/**
 * `display.*` for the MAIN session, on the chat's own socket.
 *
 * NEVER adds a `profile` param (see the header comment: `profile: 'default'`
 * would scope an isolated user to the owner's launch home). The active
 * session id is attached when the chat has one, so the server scopes to that
 * session's `profile_home`; a draft (no session yet) falls back to the
 * connection ticket's profile home — still this user's own desktop.
 */
export function mainDisplayRequest<T>(
  request: MainDisplayRequester,
  sessionId: string | null,
  method: string,
  params: Record<string, unknown> = {}
): Promise<T> {
  return request<T>(method, sessionId ? { ...params, session_id: sessionId } : params)
}

/**
 * Does a `display.*` event belong to THIS session's screen? The main socket
 * also carries other profiles' broadcasts, and two profiles can share a home
 * path only never — `profile_key` (the scoped home) is the discriminator.
 * No connection check: the main socket is one connection for this user.
 */
export function isEventForMainScreen(event: GatewayEvent, profileKey: null | string | undefined): boolean {
  if (!profileKey) {
    return false
  }

  const payload = event.payload as { profile_key?: string } | undefined

  return payload?.profile_key === profileKey
}

/**
 * Resolve the RFB WebSocket URL for the MAIN session: this window's own
 * gateway `/api/ws` origin (fresh credential for OAuth remotes) with the path
 * swapped for the display bridge and the single-use display ticket attached.
 * No connection/profile: the main route is the window's current one.
 */
export async function resolveMainScreenWsUrl(ticket: string): Promise<string> {
  // The /api/ws credential authenticated the RPC that minted the display ticket;
  // the bridge authenticates on the ticket alone, so the gateway credential is
  // dropped rather than spending a second one-shot ticket.
  const url = new URL(
    await resolveSiblingWsUrl({ connectionId: null, profile: null }, '/api/display/ws', {
      stripGatewayCredential: true
    })
  )

  url.searchParams.set('display_ticket', ticket)

  return url.toString()
}
