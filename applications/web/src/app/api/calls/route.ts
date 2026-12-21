// GET /api/calls — سجل مكالمات المستخدم (صوتية: سيلينا أو بوت).
// POST /api/calls — بدء مكالمة أو تسجيل مكالمة سابقة.
//
// Auth: the SPA session cookie, resolved by resolveUser() against the
// dashboard /api/auth/me — the same production identity path as
// live-history. No cookie / unknown user → 401, fail-closed. Every row
// is scoped by the resolved userId, so a user can only ever see their
// own calls. No quota/billing touch.
import { NextRequest, NextResponse } from 'next/server'

import { ownerFilterUserId, resolveUser } from '@/lib/selena/auth'
import {
  createCall,
  listCalls,
  type CallDirection,
  type CallPeerKind,
  type CallStatus,
} from '@/lib/selena/calls-store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

async function requireUserId(req: NextRequest): Promise<string | null> {
  const user = await resolveUser(req)
  return ownerFilterUserId(user)
}

function unauthenticated() {
  return NextResponse.json(
    { error: { code: 'unauthenticated', message: 'سجّل الدخول أولاً' } },
    { status: 401 }
  )
}

export async function GET(req: NextRequest) {
  const userId = await requireUserId(req)
  if (!userId) return unauthenticated()
  const params = req.nextUrl.searchParams
  const rawStatus = params.get('status') ?? 'all'
  const status: CallStatus | 'all' =
    rawStatus === 'all' || rawStatus === 'active' || rawStatus === 'ended' || rawStatus === 'missed' || rawStatus === 'cancelled'
      ? rawStatus
      : 'all'
  const limit = Number.parseInt(params.get('limit') ?? '100', 10)
  const calls = listCalls(userId, { status, limit: Number.isNaN(limit) ? 100 : limit })
  return NextResponse.json({ calls, total: calls.length }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: NextRequest) {
  const userId = await requireUserId(req)
  if (!userId) return unauthenticated()
  const body = (await req.json().catch(() => null)) as {
    peer?: unknown
    peerKind?: unknown
    direction?: unknown
    startedAt?: unknown
    endedAt?: unknown
    status?: unknown
    note?: unknown
  } | null
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: { code: 'bad_request', message: 'جسم الطلب غير صالح' } }, { status: 400 })
  }
  const peer = typeof body.peer === 'string' ? body.peer.trim() : ''
  if (!peer) {
    return NextResponse.json({ error: { code: 'peer_required', message: 'اختار مين اللي هتكلمه' } }, { status: 400 })
  }
  const peerKind: CallPeerKind | undefined =
    body.peerKind === 'selena' || body.peerKind === 'bot' || body.peerKind === 'other'
      ? body.peerKind
      : undefined
  const direction: CallDirection | undefined =
    body.direction === 'incoming' || body.direction === 'outgoing' ? body.direction : undefined
  try {
    const call = createCall(userId, {
      peer,
      peerKind,
      direction,
      startedAt: typeof body.startedAt === 'string' ? body.startedAt : undefined,
      endedAt: typeof body.endedAt === 'string' ? body.endedAt : undefined,
      status: body.status === 'missed' ? 'missed' : undefined,
      note: typeof body.note === 'string' ? body.note : undefined,
    })
    return NextResponse.json({ call }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'تعذر إنشاء المكالمة'
    return NextResponse.json({ error: { code: 'bad_request', message } }, { status: 400 })
  }
}
