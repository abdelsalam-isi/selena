// /api/calls/[id] — إنهاء مكالمة / تعديل ملاحظتها / حذفها.
// Same auth + per-user scoping as the collection route: an id that is
// not the caller's own reads as 404 (no existence leak).
import { NextRequest, NextResponse } from 'next/server'

import { ownerFilterUserId, resolveUser } from '@/lib/selena/auth'
import { deleteCall, endCall, getCall, updateCallNote } from '@/lib/selena/calls-store'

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

function notFound() {
  return NextResponse.json(
    { error: { code: 'not_found', message: 'المكالمة مش موجودة' } },
    { status: 404 }
  )
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req)
  if (!userId) return unauthenticated()
  const { id } = await ctx.params
  const current = getCall(userId, id)
  if (!current) return notFound()
  const body = (await req.json().catch(() => null)) as { status?: unknown; note?: unknown } | null
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: { code: 'bad_request', message: 'جسم الطلب غير صالح' } }, { status: 400 })
  }
  if (body.status === 'ended' || body.status === 'missed' || body.status === 'cancelled') {
    if (current.status !== 'active') {
      return NextResponse.json(
        { error: { code: 'call_already_closed', message: 'المكالمة دي اتقفلت قبل كده' } },
        { status: 409 }
      )
    }
    const call = endCall(userId, id, {
      status: body.status,
      note: typeof body.note === 'string' ? body.note : undefined,
    })
    return NextResponse.json({ call }, { headers: { 'Cache-Control': 'no-store' } })
  }
  if (typeof body.note === 'string') {
    const call = updateCallNote(userId, id, body.note)
    return NextResponse.json({ call }, { headers: { 'Cache-Control': 'no-store' } })
  }
  return NextResponse.json({ error: { code: 'bad_request', message: 'مفيش حاجة تتعدل' } }, { status: 400 })
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req)
  if (!userId) return unauthenticated()
  const { id } = await ctx.params
  if (!deleteCall(userId, id)) return notFound()
  return NextResponse.json({ deleted: true }, { headers: { 'Cache-Control': 'no-store' } })
}
