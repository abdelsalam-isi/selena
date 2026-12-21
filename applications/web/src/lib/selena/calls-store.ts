// ═══════════════════════════════════════════════════════════════════
// Calls ledger store (C19 — /calls backend, 2026-11-09).
//
// A "call" is a voice call with Selena or one of the user's bots (Live
// Mode voice). Hermes records no call history anywhere, so this ledger
// IS the record: the page starts a call, ends it, or logs a past one,
// and the rows live here.
//
// Storage: one SQLite file (node:sqlite, no new dependency) at
// CALLS_DB_PATH or <app>/db/calls.db. One table, every row owned by a
// userId, every query scoped by it — the same per-user isolation shape
// as MemoryNote.userId. No quota/billing touch: calls are not billed.
//
// Seam note (AGENTS.md: Selena is frontend, Hermes is backend): this
// store is the working implementation the /calls page needs now. Its
// durable home is Hermes — this module is deliberately small and
// self-contained (create/list/end/delete + row mapping) so the page and
// the API routes move unchanged when a Hermes calls endpoint exists.
// ═══════════════════════════════════════════════════════════════════
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export type CallStatus = 'active' | 'ended' | 'missed' | 'cancelled'
export type CallDirection = 'outgoing' | 'incoming'
export type CallPeerKind = 'selena' | 'bot' | 'other'

export interface CallRecord {
  id: string
  peer: string
  peerKind: CallPeerKind
  direction: CallDirection
  status: CallStatus
  startedAt: string
  endedAt: string | null
  durationMs: number | null
  note: string
  createdAt: string
  updatedAt: string
}

export interface NewCallInput {
  peer: string
  peerKind?: CallPeerKind
  direction?: CallDirection
  /** ISO timestamp; default now. */
  startedAt?: string
  /** ISO timestamp; when present the call is created already ended. */
  endedAt?: string | null
  /** Only 'missed' may be set on create (a logged missed call). */
  status?: 'missed'
  note?: string
}

export interface EndCallInput {
  status: 'ended' | 'missed' | 'cancelled'
  note?: string
}

const VALID_STATUSES: readonly CallStatus[] = ['active', 'ended', 'missed', 'cancelled']
const VALID_DIRECTIONS: readonly CallDirection[] = ['outgoing', 'incoming']
const VALID_PEER_KINDS: readonly CallPeerKind[] = ['selena', 'bot', 'other']

let db: DatabaseSync | null = null

function dbPath(): string {
  if (process.env.CALLS_DB_PATH) return process.env.CALLS_DB_PATH
  return path.join(process.cwd(), 'db', 'calls.db')
}

export function getCallsDb(): DatabaseSync {
  if (db) return db
  const file = dbPath()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const handle = new DatabaseSync(file)
  handle.exec('PRAGMA journal_mode=WAL')
  handle.exec(
    `CREATE TABLE IF NOT EXISTS calls (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      peer TEXT NOT NULL,
      peerKind TEXT NOT NULL DEFAULT 'other',
      direction TEXT NOT NULL DEFAULT 'outgoing',
      status TEXT NOT NULL DEFAULT 'active',
      startedAt INTEGER NOT NULL,
      endedAt INTEGER,
      durationMs INTEGER,
      note TEXT NOT NULL DEFAULT '',
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    )`
  )
  handle.exec('CREATE INDEX IF NOT EXISTS calls_user_started_idx ON calls (userId, startedAt DESC)')
  db = handle
  return handle
}

interface CallRow {
  id: string
  userId: string
  peer: string
  peerKind: string
  direction: string
  status: string
  startedAt: number
  endedAt: number | null
  durationMs: number | null
  note: string
  createdAt: number
  updatedAt: number
}

function toRecord(row: CallRow): CallRecord {
  return {
    id: row.id,
    peer: row.peer,
    peerKind: (VALID_PEER_KINDS as readonly string[]).includes(row.peerKind)
      ? (row.peerKind as CallPeerKind)
      : 'other',
    direction: (VALID_DIRECTIONS as readonly string[]).includes(row.direction)
      ? (row.direction as CallDirection)
      : 'outgoing',
    status: (VALID_STATUSES as readonly string[]).includes(row.status)
      ? (row.status as CallStatus)
      : 'ended',
    startedAt: new Date(row.startedAt).toISOString(),
    endedAt: row.endedAt == null ? null : new Date(row.endedAt).toISOString(),
    durationMs: row.durationMs,
    note: row.note,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  }
}

function parseMs(value: string | undefined, fallback: number): number | null {
  if (!value) return fallback
  const ms = Date.parse(value)
  return Number.isNaN(ms) ? null : ms
}

export function listCalls(
  userId: string,
  opts: { status?: CallStatus | 'all'; limit?: number } = {}
): CallRecord[] {
  const handle = getCallsDb()
  const limit = Math.min(Math.max(opts.limit ?? 100, 1), 200)
  const status = opts.status && opts.status !== 'all' ? opts.status : null
  if (status && !(VALID_STATUSES as readonly string[]).includes(status)) {
    throw new Error('invalid status filter')
  }
  const rows = status
    ? handle
        .prepare('SELECT * FROM calls WHERE userId = ? AND status = ? ORDER BY startedAt DESC LIMIT ?')
        .all(userId, status, limit)
    : handle
        .prepare('SELECT * FROM calls WHERE userId = ? ORDER BY startedAt DESC LIMIT ?')
        .all(userId, limit)
  return (rows as unknown as CallRow[]).map(toRecord)
}

export function getCall(userId: string, id: string): CallRecord | null {
  const handle = getCallsDb()
  const row = handle.prepare('SELECT * FROM calls WHERE id = ? AND userId = ?').get(id, userId) as unknown as
    | CallRow
    | undefined
  return row ? toRecord(row) : null
}

export function createCall(userId: string, input: NewCallInput): CallRecord {
  const peer = String(input.peer ?? '').trim().slice(0, 120)
  if (!peer) throw new Error('peer is required')
  const peerKind: CallPeerKind =
    input.peerKind && (VALID_PEER_KINDS as readonly string[]).includes(input.peerKind)
      ? input.peerKind
      : peer === 'Selena'
        ? 'selena'
        : 'other'
  const direction: CallDirection =
    input.direction && (VALID_DIRECTIONS as readonly string[]).includes(input.direction)
      ? input.direction
      : 'outgoing'
  const note = String(input.note ?? '').trim().slice(0, 500)
  const now = Date.now()
  const startedAt = parseMs(input.startedAt, now)
  if (startedAt == null) throw new Error('invalid startedAt')
  if (startedAt > now + 60_000) throw new Error('startedAt is in the future')
  const endedAt = input.endedAt ? parseMs(input.endedAt, now) : null
  if (input.endedAt && endedAt == null) throw new Error('invalid endedAt')
  if (endedAt != null && endedAt < startedAt) throw new Error('endedAt is before startedAt')
  const missed = input.status === 'missed'
  // One active call per peer: starting a second call with the same peer
  // ends the previous one (it was cut off, not missed) instead of
  // leaving two live rows.
  const handle = getCallsDb()
  if (!missed && endedAt == null) {
    const previous = handle
      .prepare("SELECT id, startedAt FROM calls WHERE userId = ? AND peer = ? AND status = 'active'")
      .all(userId, peer) as Array<{ id: string; startedAt: number }>
    for (const row of previous) {
      handle
        .prepare("UPDATE calls SET status = 'ended', endedAt = ?, durationMs = ?, updatedAt = ? WHERE id = ?")
        .run(now, Math.max(0, now - row.startedAt), now, row.id)
    }
  }
  const id = randomUUID()
  const status: CallStatus = missed ? 'missed' : endedAt != null ? 'ended' : 'active'
  const durationMs = endedAt != null ? Math.max(0, endedAt - startedAt) : null
  const createdAt = now
  handle
    .prepare(
      'INSERT INTO calls (id, userId, peer, peerKind, direction, status, startedAt, endedAt, durationMs, note, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(id, userId, peer, peerKind, direction, status, startedAt, endedAt, durationMs, note, createdAt, now)
  const row = handle.prepare('SELECT * FROM calls WHERE id = ?').get(id) as unknown as CallRow
  return toRecord(row)
}

export function endCall(userId: string, id: string, input: EndCallInput): CallRecord | null {
  const handle = getCallsDb()
  const current = getCall(userId, id)
  if (!current) return null
  if (current.status !== 'active') return current
  const now = Date.now()
  const startedMs = Date.parse(current.startedAt)
  const durationMs = Math.max(0, now - startedMs)
  const note = input.note !== undefined ? String(input.note).trim().slice(0, 500) : current.note
  handle
    .prepare('UPDATE calls SET status = ?, endedAt = ?, durationMs = ?, note = ?, updatedAt = ? WHERE id = ? AND userId = ?')
    .run(input.status, now, durationMs, note, now, id, userId)
  return getCall(userId, id)
}

export function updateCallNote(userId: string, id: string, note: string): CallRecord | null {
  const handle = getCallsDb()
  const current = getCall(userId, id)
  if (!current) return null
  handle
    .prepare('UPDATE calls SET note = ?, updatedAt = ? WHERE id = ? AND userId = ?')
    .run(String(note).trim().slice(0, 500), Date.now(), id, userId)
  return getCall(userId, id)
}

export function deleteCall(userId: string, id: string): boolean {
  const handle = getCallsDb()
  const result = handle.prepare('DELETE FROM calls WHERE id = ? AND userId = ?').run(id, userId)
  return result.changes > 0
}
