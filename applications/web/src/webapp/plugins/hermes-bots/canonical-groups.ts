import { host, randomUuid } from '@webapp/sdk'

import { CONTROL_READ_TIMEOUT_MS, withControlReadRetry } from '../../lib/gateway-request-retry'

import { memberAuthorityConnection } from './canonical-group-capabilities'
import type { GroupMember } from './types'

export interface CanonicalGroupRoute {
  connectionId: string
  profile: string
}

export interface CanonicalGroupBinding extends CanonicalGroupRoute {
  roomId: string
  roomName?: string
}

export interface CanonicalRoomMember {
  member_id: string
  profile: string
  handle: string
  display_name?: string
  target?: Record<string, unknown>
}

export interface CanonicalRoomContext {
  purpose: string
  notes: string
  /** Absent on runtimes without lead routing (they behave as `everyone`). */
  routing?: 'everyone' | 'lead'
  lead_member_id?: string
}

/** The backend's cap on shared notes (UTF-8 bytes after trimming; `validate_context`). */
export const MAX_ROOM_NOTES_BYTES = 4096

export const roomNotesBytes = (notes: string) => new TextEncoder().encode(notes.trim()).length

export interface CanonicalRoom {
  room_id: string
  name: string
  members: CanonicalRoomMember[]
  disbanded_at?: number | null
}

export interface CanonicalPendingAction {
  kind: string
  member_id: string
  task_id: string
  execution_generation: number
  request_id?: string
}

function requireRoute(route: CanonicalGroupRoute): void {
  if (!route.connectionId?.trim() || !route.profile?.trim()) {
    throw new Error('Canonical groups require an explicit connection and profile')
  }
}

export function captureCanonicalGroupRoute(): CanonicalGroupRoute {
  const connectionId = host.state.connectionId.get()

  if (connectionId === null) {throw new Error('Canonical groups require an explicit connection')}
  const route = { connectionId, profile: host.state.profile.get() }
  requireRoute(route)

  return route
}

export async function canonicalGroupRequest<T>(
  route: CanonicalGroupRoute,
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs?: number
): Promise<T> {
  requireRoute(route)

  if (params.profile !== undefined && params.profile !== route.profile) {
    throw new Error('Canonical group profile does not match its authority')
  }

  // The descriptor overload never falls back to the foreground gateway.
  // `timeoutMs` opts one call out of the pool's generic 30 s deadline;
  // callers pass it only for reads (see discoverCanonicalGroups) — never
  // for mutations, which must not be retried or re-budgeted here.
  // Pass timeoutMs only when a caller set it: mutations call without one
  // and must keep the exact 3-arg call shape (a trailing `undefined` 4th
  // arg changes the call identity the roster tests assert on).
  if (timeoutMs === undefined) {
    return host.requestProfile<T>({
      connectionId: route.connectionId,
      profile: route.profile,
      targetProfile: route.profile,
      mode: route.connectionId === 'local' ? 'local' : 'remote'
    }, method, { ...params, profile: route.profile })
  }
  return host.requestProfile<T>({
    connectionId: route.connectionId,
    profile: route.profile,
    targetProfile: route.profile,
    mode: route.connectionId === 'local' ? 'local' : 'remote'
  }, method, { ...params, profile: route.profile }, timeoutMs)
}

export async function discoverCanonicalGroups(
  route: CanonicalGroupRoute
): Promise<{ driver: boolean; rooms: CanonicalRoom[] }> {
  // Room10 chat-turns: both reads are idempotent, so a gateway stall that
  // times one out at 30 s is retried (60 s per attempt, 3 attempts) instead
  // of surfacing as "request timed out after 30s: groups.list".
  const capabilities = await withControlReadRetry(() =>
    canonicalGroupRequest<{ driver: boolean }>(route, 'groups.capabilities', {}, CONTROL_READ_TIMEOUT_MS)
  )
  const rooms: CanonicalRoom[] = []
  let offset = 0

  for (;;) {
    const page = await withControlReadRetry(() =>
      canonicalGroupRequest<{ rooms: CanonicalRoom[]; next_offset: number | null }>(
        route, 'groups.list', { limit: 100, offset }, CONTROL_READ_TIMEOUT_MS
      )
    )

    rooms.push(...page.rooms)

    if (page.next_offset === null) {break}

    if (!Number.isSafeInteger(page.next_offset) || page.next_offset <= offset) {
      throw new Error('Invalid canonical group pagination cursor')
    }

    offset = page.next_offset
  }

  return { driver: capabilities.driver === true, rooms }
}

export async function createCanonicalGroup(
  route: CanonicalGroupRoute,
  name: string,
  members: GroupMember[]
): Promise<{ binding: CanonicalGroupBinding; room: CanonicalRoom }> {
  requireRoute(route)

  if (!name.trim() || members.length < 2 || members.length > 6) {
    throw new Error('A canonical group needs a name and two to six members')
  }

  const profiles = new Set<string>()
  const handles = new Set(['all', 'everyone'])

  const roster = members.map(member => {
    // One authority resolution for the router and the validator alike: a
    // member with no recorded connection counts as being on this route (the
    // router's fallback), so the two can never disagree again. The second
    // check is the affirmative-elsewhere claim: a member that says its
    // source is remote but names no connection cannot be seated here — it
    // is not a bare local member, which carries no such claim.
    const recordedConnectionId = member.route?.connectionId ?? member.connectionId
    const connectionId = memberAuthorityConnection(member, route.connectionId)

    if (connectionId !== route.connectionId ||
      (!recordedConnectionId && member.remoteSource === true)) {
      throw new Error('Group members must belong to the same authority connection')
    }

    const profile = member.route?.targetProfile ?? member.targetProfile ?? member.name
    const handle = member.handle ?? profile

    if (!profile.trim() || !handle.trim() || profiles.has(profile.toLowerCase()) || handles.has(handle.toLowerCase())) {
      throw new Error('Group members need unique profiles and non-reserved handles')
    }

    profiles.add(profile.toLowerCase())
    handles.add(handle.toLowerCase())

    return {
      member_id: profile, profile, handle,
      target: { kind: 'local', profile },
      ...(member.display_name ? { display_name: member.display_name } : {})
    }
  })

  const { room } = await canonicalGroupRequest<{ room: CanonicalRoom }>(route, 'groups.create', {
    room_id: randomUuid(), name, members: roster
  })

  return { binding: { ...route, roomId: room.room_id }, room }
}

export async function actCanonicalGroup(
  binding: CanonicalGroupBinding,
  action: CanonicalPendingAction,
  choice?: 'once' | 'deny'
): Promise<Record<string, unknown>> {
  const methods: Record<string, string> = { retry: 'groups.retry', discard: 'groups.discard', approval: 'groups.approve' }
  const method = Object.hasOwn(methods, action.kind) ? methods[action.kind] : undefined

  if (!method || !binding.roomId || !action.member_id || !action.task_id ||
    !Number.isSafeInteger(action.execution_generation) || action.execution_generation < 1) {
    throw new Error('Invalid canonical group pending action')
  }

  const params: Record<string, unknown> = {
    room_id: binding.roomId,
    member_id: action.member_id,
    task_id: action.task_id,
    execution_generation: action.execution_generation
  }

  if (action.kind === 'approval') {
    if (!action.request_id || (choice !== 'once' && choice !== 'deny')) {
      throw new Error('Approval requires its exact request ID and an explicit choice')
    }

    params.request_id = action.request_id
    params.choice = choice
  }

  return canonicalGroupRequest(binding, method, params)
}
