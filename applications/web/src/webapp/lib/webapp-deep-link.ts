// The Webapp runs the same renderer as Desktop under a HashRouter, so the
// address bar carries the route after `#` (`/#/settings`). A link shared as
// a plain server path (`/settings`) still serves the SPA, but the router
// reads only the hash and lands on home. On first boot in a plain browser,
// fold a known server path into the hash so the link opens the page it names.
//
// Unknown paths are left alone: a bare single segment is how the router
// spells a session id, and rewriting junk would turn a typo into a
// "session not found" instead of a fresh chat. The gateway's own pages
// (`/login`, `/webapp/launch`) never boot the SPA, so they never reach here.
import { APP_ROUTES, contributedRoutes, KNOWN_NON_SESSION_PATHS, routeSessionId } from '@webapp/app/routes'

// Electron loads the renderer from file:// (or a custom scheme); only a
// real http(s) page is the Webapp. `window.hermesDesktop` is NOT the
// discriminator — the Webapp's loopback browser host installs a bridge
// under the same name (browser-desktop-bridge.ts).
export function isWebappLocation(protocol: string): boolean {
  return protocol === 'http:' || protocol === 'https:'
}

export function serverPathHashTarget(pathname: string, hash: string): string | null {
  // A hash route already names the page; never fight it.
  if (hash && hash !== '#' && hash !== '#/') {
    return null
  }

  const path = pathname.replace(/\/+$/, '') || '/'

  if (path === '/') {
    return null
  }

  // Known pages include plugin pages whose plugin is currently disabled
  // (/kanban) and known non-session destinations (/files): with the router
  // fix, routeSessionId() returns null for those, so they need the explicit
  // set to deep-link at all — now to the disabled-state page / Files panel,
  // never to a phantom session.
  const isKnownPage =
    APP_ROUTES.some(route => route.path === path) ||
    contributedRoutes().some(route => route.path === path) ||
    KNOWN_NON_SESSION_PATHS.has(path)

  if (!isKnownPage && !routeSessionId(path)) {
    return null
  }

  return `/#${path}`
}

/** Browser-only boot step (Webapp): rewrite a server-path deep link into a hash route in place, no reload. */
export function redirectServerPathToHash(): void {
  if (typeof window === 'undefined' || !isWebappLocation(window.location.protocol)) {
    return
  }

  const target = serverPathHashTarget(window.location.pathname, window.location.hash)

  if (!target) {
    return
  }

  window.history.replaceState(null, '', `${target}${window.location.search}`)
}
