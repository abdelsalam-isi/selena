import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { useEffect } from 'react'

import { hermesApi } from '@webapp/api/client'

// Whether the signed-in viewer is an owner/admin. Fail-closed: false until
// /api/auth/me proves otherwise — the model picker stays hidden for normal
// users, and the owner sees it only once the role is known.
export const $viewerIsAdmin = atom<boolean>(false)
export const $viewerRoleLoaded = atom<boolean>(false)

let viewerRolePromise: Promise<boolean> | null = null

export interface ViewerMeResponse {
  is_admin?: boolean
  provider?: string
}

/**
 * Parse the /api/auth/me payload. `is_admin` comes from the server (the
 * session's org_id carries the role — see hermes_cli/dashboard_auth). A
 * loopback identity (Desktop, no auth) is the local operator, so it counts
 * as admin when the field is absent (older server).
 */
export function parseViewerIsAdmin(data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return false
  const me = data as ViewerMeResponse
  if (typeof me.is_admin === 'boolean') return me.is_admin
  return me.provider === 'loopback'
}

/**
 * Fetch the viewer role once (memoized). Never rejects; a failure leaves the
 * role at its fail-closed default (not admin) and allows a retry on the next
 * mount.
 */
export function ensureViewerRoleLoaded(): Promise<boolean> {
  if (!viewerRolePromise) {
    viewerRolePromise = Promise.resolve()
      .then(() => hermesApi<ViewerMeResponse>({ path: '/api/auth/me' }))
      .then(data => {
        const isAdmin = parseViewerIsAdmin(data)
        $viewerIsAdmin.set(isAdmin)
        $viewerRoleLoaded.set(true)
        return isAdmin
      })
      .catch(() => {
        viewerRolePromise = null
        return false
      })
  }
  return viewerRolePromise
}

/** Test helper: set the role directly without a network round-trip. */
export function setViewerRoleForTests(isAdmin: boolean): void {
  viewerRolePromise = Promise.resolve(isAdmin)
  $viewerIsAdmin.set(isAdmin)
  $viewerRoleLoaded.set(true)
}

/** Subscribe to the viewer role; starts the one-time fetch on first mount. */
export function useViewerIsAdmin(): boolean {
  useEffect(() => {
    void ensureViewerRoleLoaded()
  }, [])
  return useStore($viewerIsAdmin)
}
