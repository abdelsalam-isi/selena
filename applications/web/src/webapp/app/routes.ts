import { atom, onMount } from 'nanostores'
import type { ReactNode } from 'react'

import { noteActiveTreeGroup, revealTreePane } from '@webapp/components/pane-shell/tree/store'
import { registry } from '@webapp/contrib/registry'
import type { Contribution } from '@webapp/contrib/types'
import type { InterfaceTier } from '@webapp/store/interface-mode'

type NavigateLike = (to: string, options?: { replace?: boolean }) => void

export const SESSION_ROUTE_PREFIX = '/'
export const NEW_CHAT_ROUTE = '/'
export const SETTINGS_ROUTE = '/settings'
export const COMMAND_CENTER_ROUTE = '/command-center'
export const SESSION_IMPORT_ROUTE = '/session-import'
export const CAPABILITIES_ROUTE = '/capabilities'
export const MESSAGING_ROUTE = '/messaging'
export const WEBHOOKS_ROUTE = '/webhooks'
export const ARTIFACTS_ROUTE = '/artifacts'
export const CRON_ROUTE = '/cron'
export const PROFILES_ROUTE = '/profiles'
export const AGENTS_ROUTE = '/agents'
export const STARMAP_ROUTE = '/starmap'
export const FILES_ROUTE = '/files'
// Track 8 (Media model, 2026-11-06): the user's own media area.
export const MEDIA_ROUTE = '/media'
// Role 5 (2026-11-06): these five hashes used to parse as chat session ids
// and resume phantom sessions (same router family as Kanban / #/files).
// Each now has a real destination below; /onboarding is a trigger route
// (see app/contrib/onboarding-route.tsx) and /generation-tree is the
// Agents "Spawn tree" under its palette-searchable name.
export const BLUEPRINTS_ROUTE = '/blueprints'
export const PROJECTS_ROUTE = '/projects'
export const ONBOARDING_ROUTE = '/onboarding'
export const CALLS_ROUTE = '/calls'
export const LEADERBOARD_ROUTE = '/leaderboard'
export const USAGE_ROUTE = '/usage'
export const GENERATION_TREE_ROUTE = '/generation-tree'
// Legacy deep link / bookmark alias for the starmap view (never a session):
// `#/memory-graph` used to resume a phantom "memory-graph" session (404s on
// /api/sessions/memory-graph*). It redirects to /starmap in surfaces.tsx.
export const MEMORY_GRAPH_ROUTE = '/memory-graph'

export type AppView =
  | 'session-import'
  | 'agents'
  | 'artifacts'
  | 'capabilities'
  | 'calls'
  | 'chat'
  | 'command-center'
  | 'leaderboard'
  | 'cron'
  // A contributed (plugin) full page at its own route — NOT chat. Without this
  // distinction contributed paths fell through appViewForPath's 'chat' default,
  // so the sidebar kept a session highlighted and the titlebar kept the
  // session-title dropdown while a plugin page was showing.
  | 'extension'
  | 'files'
  | 'messaging'
  | 'media'
  | 'profiles'
  | 'projects'
  | 'settings'
  | 'starmap'
  | 'usage'
  | 'webhooks'

export type AppRouteId =
  | 'session-import'
  | 'agents'
  | 'artifacts'
  | 'blueprints'
  | 'calls'
  | 'capabilities'
  | 'command-center'
  | 'cron'
  | 'files'
  | 'generation-tree'
  | 'leaderboard'
  | 'messaging'
  | 'media'
  | 'new'
  | 'profiles'
  | 'projects'
  | 'settings'
  | 'starmap'
  | 'usage'
  | 'webhooks'

export interface AppRoute {
  id: AppRouteId
  path: string
  view: AppView
}

export const APP_ROUTES = [
  { id: 'session-import', path: SESSION_IMPORT_ROUTE, view: 'session-import' },
  { id: 'new', path: NEW_CHAT_ROUTE, view: 'chat' },
  { id: 'settings', path: SETTINGS_ROUTE, view: 'settings' },
  { id: 'command-center', path: COMMAND_CENTER_ROUTE, view: 'command-center' },
  { id: 'capabilities', path: CAPABILITIES_ROUTE, view: 'capabilities' },
  { id: 'messaging', path: MESSAGING_ROUTE, view: 'messaging' },
  { id: 'webhooks', path: WEBHOOKS_ROUTE, view: 'webhooks' },
  { id: 'artifacts', path: ARTIFACTS_ROUTE, view: 'artifacts' },
  // Track 8: Media area — the user's own media (delivered + uploaded + jail).
  { id: 'media', path: MEDIA_ROUTE, view: 'media' },
  // T1 fix (2026-11-06): #/files is a real page now — the user's own files
  // list (same /api/files/media source as #/media). It used to fall through
  // to the chat view and only open the Files side panel, whose jail root is
  // empty for users whose files live only as uploads / agent deliveries.
  { id: 'files', path: FILES_ROUTE, view: 'files' },
  { id: 'cron', path: CRON_ROUTE, view: 'cron' },
  { id: 'profiles', path: PROFILES_ROUTE, view: 'profiles' },
  { id: 'agents', path: AGENTS_ROUTE, view: 'agents' },
  { id: 'starmap', path: STARMAP_ROUTE, view: 'starmap' },
  // Role 5: /blueprints opens the Cron overlay (Blueprints live there);
  // /generation-tree opens the Agents "Spawn tree" (that IS the tree view).
  { id: 'blueprints', path: BLUEPRINTS_ROUTE, view: 'cron' },
  { id: 'generation-tree', path: GENERATION_TREE_ROUTE, view: 'agents' },
  { id: 'projects', path: PROJECTS_ROUTE, view: 'projects' },
  { id: 'leaderboard', path: LEADERBOARD_ROUTE, view: 'leaderboard' },
  // Track 3 (2026-11-06): the Usage page — the owner's own plan,
  // consumption, replies and backend/video status, all real data.
  { id: 'usage', path: USAGE_ROUTE, view: 'usage' },
  // Role 5: /calls has no implementation anywhere (no page, no API, no data
  // source) — a reserved workspace page with an honest not-built state, so
  // it can never spin on a phantom session again. See not-built-page.tsx.
  { id: 'calls', path: CALLS_ROUTE, view: 'calls' }
] as const satisfies readonly AppRoute[]

const APP_VIEW_BY_PATH = new Map<string, AppView>(APP_ROUTES.map(route => [route.path, route.view]))
const RESERVED_PATHS: ReadonlySet<string> = new Set(APP_ROUTES.map(route => route.path))

// Page paths owned by plugins, reserved even while the plugin is disabled.
// Without this, a disabled plugin's route is parsed as a session id
// (routeSessionId) and the app resumes a phantom session. Source of truth:
// each plugin's RouteContribution `path`; keep in sync when a plugin adds one.
export const KNOWN_PLUGIN_PATHS: ReadonlySet<string> = new Set(['/groups', '/kanban'])

// Every known single-segment path that is NOT a chat session, including
// /files (a real page since the T1 fix — kept here as belt-and-braces so it
// can never be parsed as a session id again). Consulted by routeSessionId()
// so these words never become phantom session ids, and by the Webapp deep
// link so they still deep-link.
export const KNOWN_NON_SESSION_PATHS: ReadonlySet<string> = new Set([...KNOWN_PLUGIN_PATHS, FILES_ROUTE, MEDIA_ROUTE, MEMORY_GRAPH_ROUTE, ONBOARDING_ROUTE])

// Session-id shapes, mirrored from `hermes_state_ids.SESSION_ID_RECOGNIZERS`
// (Python) plus two shapes that tuple misses but live sessions actually use —
// measured on the live state.db (2,241 sessions, 2026-11-05): `local-<64 hex>`
// (277 rows; the canonical local id, gateway_session_store._CANONICAL_LOCAL_ID)
// and 12-hex portability imports (8 rows; new_session_id(hex_len=12)). A guard
// built on the Python tuple alone would have refused to open 285 real sessions.
export const SESSION_ID_RECOGNIZERS: readonly RegExp[] = [
  // new_session_id(): `YYYYMMDD_HHMMSS_<hex>` (prefix only — hex width varies).
  /^\d{8}_\d{6}_/,
  // cron/scheduler.py: `cron_<job_id>_YYYYMMDD_HHMMSS`.
  /^cron_[A-Za-z0-9][A-Za-z0-9._-]*_\d{8}_\d{6}$/,
  // /bg: `bg_<HHMMSS>_<hex6>` or `bg_<hex6>` (9 chars — never length-gate this).
  /^bg_(?:\d{6}_)?[0-9a-f]{6}$/,
  // api_server_room_dispatch.py: `room_<sha256[:32]>`.
  /^room_[0-9a-f]{32}$/,
  // api_server.py: `api_<epoch>_<hex8>` / `api-<sha256[:16]>`.
  /^api_\d{9,}_[0-9a-f]{8}$/,
  /^api-[0-9a-f]{16}$/,
  // api_server_runs.py: `run_<uuid4 hex>`.
  /^run_[0-9a-f]{32}$/,
  // acp_adapter/session.py, /v1/responses: `str(uuid4())`.
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  // Canonical local id (see above): `local-<64 hex>`.
  /^local-[0-9a-f]{64}$/,
  // Portability-import id (see above): 12 hex chars.
  /^[0-9a-f]{12}$/
]

/** True when `id` has the shape of an id one of this repo's surfaces really
 *  mints (see SESSION_ID_RECOGNIZERS). The shape side of the minting contract:
 *  a bare word such as `kanban` matches no recognizer, while every minted id
 *  does. NOTE — this is deliberately NOT a hard gate in routeSessionId() yet:
 *  unknown single-segment words still route as session ids, as today
 *  (coordinator decision, diag-kanban verification #2), and the app's own
 *  tests + drift detection rely on routeSessionId round-tripping arbitrary
 *  strings. The static KNOWN_NON_SESSION_PATHS set above is what keeps known
 *  page words out of the session path; wire this in as a hard gate only with
 *  the test-id updates that requires (see NOTES.md). */
export function isSessionIdShape(id: string): boolean {
  return SESSION_ID_RECOGNIZERS.some(pattern => pattern.test(id))
}

// ── Contributed routes — the `routes` registry area ─────────────────────────
// A contribution mounts a FULL PAGE in the workspace pane at `data.path`
// (`render` on the contribution itself, like every other area). Contributed
// paths are reserved exactly like APP_ROUTES so the session-id parser never
// mistakes them for a session route. Navigate with `host.navigate(path)`.

export const ROUTES_AREA = 'routes'

/** Payload of a `routes` contribution's `data`. */
export interface RouteContribution {
  /** Absolute path, e.g. `/kanban`. One segment; no params. */
  path: string
}

/** Bumps whenever the `routes` area mutates. For non-React consumers that
 *  derive from `contributedRoutes()` outside a render (paneMirror titles):
 *  hand it to `also` so a plugin route registering after its tile opened
 *  re-syncs the tab title. Subscribes to the registry only while listened to. */
export const $routesVersion = atom(0)
onMount($routesVersion, () => registry.subscribeArea(ROUTES_AREA, () => $routesVersion.set($routesVersion.get() + 1)))

// React consumers must pass their `useContributions(ROUTES_AREA)` snapshot in:
// with React Compiler enabled, an independently-called `contributedRoutes()`
// can stay memoized across a late registration the subscription DID deliver.
export function contributedRoutes(
  contributions: readonly Contribution[] = registry.getArea(ROUTES_AREA)
): Array<{ key: string; path: string; title?: string; render: () => ReactNode }> {
  return contributions
    .map(c => ({
      key: `${c.source ?? 'core'}:${c.id}`,
      path: (c.data as RouteContribution | undefined)?.path ?? '',
      title: c.title,
      render: c.render!
    }))
    .filter(route => Boolean(route.path.startsWith('/') && route.render) && !RESERVED_PATHS.has(route.path))
}

function isContributedPath(pathname: string): boolean {
  return contributedRoutes().some(route => route.path === pathname)
}

// ── Contributed sidebar nav — the `sidebar.nav` registry area ────────────────
// A DATA contribution adds a row to the sidebar's top nav (below Artifacts).
// Pair with a ROUTES_AREA page: the row navigates to `path` and lights up
// while the app is there.

export const SIDEBAR_NAV_AREA = 'sidebar.nav'

/** Payload of a `sidebar.nav` data contribution. */
export interface SidebarNavContribution {
  /** Codicon name, e.g. `'project'`. */
  codicon: string
  label: string
  /** Route to navigate to (usually a contributed page's path). */
  path: string
  /** `'advanced'` keeps the row out of Simple mode; unset shows it everywhere. */
  tier?: InterfaceTier
}

// ── Contributed profile-group header — the `sidebar.profileGroup.header` area ─
// A RENDER contribution mounted at the top of each gateway/profile group in the
// Sessions sidebar (above its session rows) while the group is expanded. The
// contribution's `data` is a `ProfileGroupHeaderContribution`; core calls
// `render(route)` with the group's connection + profile so one contribution
// serves every group. First consumer: the Bots plugin's Screen portal.

export const SIDEBAR_PROFILE_GROUP_HEADER_AREA = 'sidebar.profileGroup.header'

export interface ProfileGroupRoute {
  connectionId: null | string
  profile: string
}

/** Payload of a `sidebar.profileGroup.header` data contribution. */
export interface ProfileGroupHeaderContribution {
  render: (route: ProfileGroupRoute) => ReactNode
}

// Views that render as a full-screen modal card (OverlayView) over the shell.
// While one is open the app's titlebar control clusters must hide so they don't
// bleed over the overlay (they sit at a higher z-index than the overlay card).
export const OVERLAY_VIEWS: ReadonlySet<AppView> = new Set([
  'session-import',
  'agents',
  'command-center',
  'cron',
  'leaderboard',
  'profiles',
  'projects',
  'settings',
  'starmap',
  'usage',
  'webhooks'
])

export function isOverlayView(view: AppView): boolean {
  return OVERLAY_VIEWS.has(view)
}

/** True when TitlebarControls may hide the app's fixed tool clusters.
 *  Overlays already own the window (clusters AND titleBar slots unmount).
 *  Contributed full pages (`extension`) hide the app clusters only while the
 *  page actually mounts `titleBar.*` chrome — those slots are mount-scoped, so
 *  a plugin page with no titlebar contribution keeps the app controls.
 *  First-party workspace pages (capabilities/messaging/artifacts) keep the clusters. */
export function hidesFixedTitlebarClusters(view: AppView): boolean {
  return isOverlayView(view) || view === 'extension'
}

/** The pathname of a router target. Every classifier below reasons about a
 *  PATH, but callers navigate to full targets (`/capabilities?tab=connectors`), and an
 *  unstripped query reaches the session-id parser — `/capabilities?tab=connectors` reads
 *  as the session `skills?tab=connectors`, so Capabilities classifies as a chat.
 *  `sessionRoute` percent-encodes ids, so `?`/`#` can only start a query or a
 *  hash. */
export function routePathname(to: string): string {
  const cut = to.search(/[?#]/)

  return cut === -1 ? to : to.slice(0, cut)
}

export function isNewChatRoute(pathname: string): boolean {
  return routePathname(pathname) === NEW_CHAT_ROUTE
}

export function routeSessionId(pathname: string): string | null {
  const path = routePathname(pathname)

  if (
    !path.startsWith(SESSION_ROUTE_PREFIX) ||
    RESERVED_PATHS.has(path) ||
    KNOWN_NON_SESSION_PATHS.has(path) ||
    isContributedPath(path)
  ) {
    return null
  }

  const id = path.slice(SESSION_ROUTE_PREFIX.length)

  return id && !id.includes('/') ? decodeURIComponent(id) : null
}

/**
 * The primary composer's durable scope key candidate: the route is the source
 * of truth for which chat is on screen, so prefer its (stable) stored session
 * id over a store selection that can be momentarily null/stale mid-switch
 * (#59305). A genuine new-chat route always wins with `null`, never falling
 * back to a leftover selection from the chat just left. A non-chat route
 * (settings, an overlay) has no session opinion, so the store selection passes
 * through unchanged.
 */
export function primaryRouteSelectedSessionId(pathname: string, storeSelectedSessionId: string | null): string | null {
  if (isNewChatRoute(pathname)) {
    return null
  }

  return routeSessionId(pathname) ?? storeSelectedSessionId
}

export function sessionRoute(sessionId: string): string {
  return `${SESSION_ROUTE_PREFIX}${encodeURIComponent(sessionId)}`
}

export function appViewForPath(pathname: string): AppView {
  const path = routePathname(pathname)

  if (isNewChatRoute(path) || routeSessionId(path)) {
    return 'chat'
  }

  if (isContributedPath(path) || KNOWN_PLUGIN_PATHS.has(path)) {
    return 'extension'
  }

  return APP_VIEW_BY_PATH.get(path) ?? 'chat'
}

/** Does `to` land on a full page rendered INSIDE the workspace pane
 *  (skills/messaging/artifacts/contributed routes)? Overlays don't count —
 *  they float over whatever the workspace is already showing. */
export function isWorkspacePageRoute(to: string): boolean {
  const view = appViewForPath(to)

  return view !== 'chat' && !isOverlayView(view)
}

/** True while the workspace pane shows a FULL PAGE (skills/messaging/
 *  artifacts/plugin routes) instead of the chat. Published by the wiring
 *  (which owns the router location); the workspace pane contribution mirrors
 *  it as `headerVeto` so the zone tab bar stands down on pages. Overlays
 *  (settings/…) don't count — the chat stays beneath them. */
export const $workspaceIsPage = atom(false)

/** Page-owned controls (kanban's board switcher) projected into the workspace
 *  panel's tab-header space while `$workspaceIsPage` holds — the page's title
 *  row, not the native band. Distinct from `titleBar.*`, whose slots stay
 *  mounted on every route so plugin components never remount on navigation. */
export const WORKSPACE_PAGE_HEADER_AREA = 'workspace.pageHeader'

function revealWorkspacePane(): void {
  noteActiveTreeGroup(null)
  revealTreePane('workspace')
}

/**
 * Point the workspace at `pathname`: mirror "showing a full page" into
 * `$workspaceIsPage`, and FRONT the pane when it is one.
 *
 * A page renders inside `workspace`, so a main zone parked on a session tile
 * keeps the tile on screen while the route and the page content change behind
 * it — the navigation looks dead (#72602). Session switches already front the
 * pane in `store/session-states.ts`; pages had no equivalent.
 *
 * The router location drives this, so every entry point gets it without opting
 * in: sidebar, keybinds, command palette, Command Center, contributed
 * statusbar/titlebar `to` targets, back/forward, and cold-start restore.
 */
export function syncWorkspaceRoute(pathname: string): void {
  const isPage = isWorkspacePageRoute(pathname)

  if (isPage !== $workspaceIsPage.get()) {
    $workspaceIsPage.set(isPage)
  }

  if (isPage) {
    revealWorkspacePane()
  }
}

/**
 * Navigate to `to`, fronting the workspace pane when it is a page route.
 *
 * `syncWorkspaceRoute` covers route CHANGES; this covers the RE-CLICK, the one
 * case it can't see — hitting Capabilities while already on `/capabilities` with a
 * tile focused leaves the location untouched, so no effect fires and only an
 * imperative reveal brings the page back. Use it wherever a nav affordance can
 * be triggered from the page it targets.
 */
export function navigateToWorkspacePage(navigate: NavigateLike, to: string, options?: { replace?: boolean }): void {
  navigate(to, options)

  if (isWorkspacePageRoute(to)) {
    revealWorkspacePane()
  }
}
