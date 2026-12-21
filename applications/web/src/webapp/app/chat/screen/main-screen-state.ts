/**
 * Main-session Screen cache: backend truth (`display.status`) plus the last
 * `display.lease` event, for the ONE main screen. Renderer-owned cache of
 * backend state — never the authority. Mirrors
 * `plugins/hermes-bots/screen-state.ts`, keyed by the single main screen
 * instead of a bot (core code cannot import the plugin module).
 */

import { atom } from 'nanostores'

import type { DisplayLease, DisplayStatus, ScreenViewer } from './main-screen-connection'

export interface MainScreenState {
  status: DisplayStatus | null
  lease: DisplayLease | null
  /** This window's server-minted identity for the current attach; null until the pane observes. */
  viewer: ScreenViewer | null
  /** The backend has no `display.*` methods (older backend): nothing to check, ever. */
  unavailable?: boolean
}

const EMPTY: MainScreenState = { status: null, lease: null, viewer: null }

export const $mainScreenState = atom<MainScreenState>(EMPTY)

/** A lease whose epoch is below the one we hold is a slower response about the
 *  past (a `display.status` reply overtaken by a `display.lease` event). */
function isOlderLease(prev: DisplayLease | null | undefined, next: DisplayLease): boolean {
  return prev != null && next.epoch < prev.epoch
}

/**
 * Generation of the latest `display.status`-shaped write. A request takes a
 * token from `beginMainScreenStatusRequest` and hands it back with its reply;
 * a reply whose token was superseded (a newer request, a pushed event, a
 * start/observe result) is a slower answer about the past and is dropped.
 */
let statusGeneration = 0

export function beginMainScreenStatusRequest(): number {
  statusGeneration += 1

  return statusGeneration
}

/** Apply a status snapshot. Without `request` the write is authoritative (an event or a fresh
 *  mutation result) and invalidates every status request still in flight. */
export function setMainScreenStatus(status: DisplayStatus, request?: number): void {
  if (request === undefined) {
    statusGeneration += 1
  } else if (request !== statusGeneration) {
    return
  }

  const prev = $mainScreenState.get()
  const lease = status.lease && !isOlderLease(prev?.lease, status.lease) ? status.lease : (prev?.lease ?? null)
  $mainScreenState.set({ status, lease, viewer: prev?.viewer ?? null })
}

/** `display.status` answered method-not-found: remember it so no surface keeps "checking". */
export function setMainScreenUnavailable(): void {
  const prev = $mainScreenState.get()

  if (prev?.unavailable) {
    return
  }

  $mainScreenState.set({ status: null, lease: null, viewer: null, unavailable: true })
}

export function setMainScreenLease(lease: DisplayLease): void {
  const prev = $mainScreenState.get()

  if (isOlderLease(prev?.lease, lease)) {
    return
  }

  if (
    prev?.lease &&
    prev.lease.holder === lease.holder &&
    prev.lease.viewer_hash === lease.viewer_hash &&
    prev.lease.epoch === lease.epoch
  ) {
    return
  }

  // Same presentation, newer epoch still has to be recorded: otherwise a delayed older event (human@1
  // after agent@0 → agent@2) compares against the stale epoch and rolls the pane back.
  $mainScreenState.set({ status: prev?.status ?? null, lease, viewer: prev?.viewer ?? null })
}

/** Record the identity `display.observe` minted for this window's attach. */
export function setMainScreenViewer(viewer: ScreenViewer | null): void {
  const prev = $mainScreenState.get()

  if ((prev?.viewer ?? null) === viewer) {
    return
  }

  $mainScreenState.set({ status: prev?.status ?? null, lease: prev?.lease ?? null, viewer })
}
