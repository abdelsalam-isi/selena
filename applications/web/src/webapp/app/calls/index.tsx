/**
 * Calls page (C19 — /calls backend, 2026-11-09).
 *
 * Replaces the honest not-built placeholder (not-built-page.tsx): a call
 * is a voice call with Selena or one of the user's bots, and the ledger
 * behind this page is GET/POST /api/calls + PATCH/DELETE /api/calls/:id
 * (src/lib/selena/calls-store.ts — per-user SQLite, fail-closed auth).
 *
 * The page lets the user start a call (live timer until it is ended),
 * log a past call (including a missed one), filter the history, end an
 * active call, and delete a record. It never claims a call happened
 * that the user did not start or log — there is no automatic call
 * recording in Hermes to read from (see the store's seam note).
 */
import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { Alert, AlertDescription, AlertTitle } from '@webapp/components/ui/alert'
import { Button } from '@webapp/components/ui/button'
import { Input } from '@webapp/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@webapp/components/ui/select'
import { RefreshCw } from '@webapp/lib/icons'
import { $lastRoster } from '@webapp/plugins/hermes-bots/data'

import { Panel, PanelEmpty, PanelHeader, PanelPill, PanelSectionLabel } from '../overlays/panel'
import { NEW_CHAT_ROUTE } from '../routes'

type CallStatus = 'active' | 'ended' | 'missed' | 'cancelled'
type CallDirection = 'outgoing' | 'incoming'
type Filter = 'all' | CallStatus

interface ApiCall {
  id: string
  peer: string
  peerKind: 'selena' | 'bot' | 'other'
  direction: CallDirection
  status: CallStatus
  startedAt: string
  endedAt: string | null
  durationMs: number | null
  note: string
  createdAt: string
  updatedAt: string
}

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'الكل' },
  { id: 'active', label: 'جارية' },
  { id: 'ended', label: 'منتهية' },
  { id: 'missed', label: 'فائتة' }
]

const STATUS_LABEL: Record<CallStatus, string> = {
  active: 'جارية',
  ended: 'منتهية',
  missed: 'فائتة',
  cancelled: 'ملغاة'
}

const STATUS_TONE: Record<CallStatus, 'bad' | 'good' | 'muted' | 'warn'> = {
  active: 'good',
  ended: 'muted',
  missed: 'warn',
  cancelled: 'muted'
}

function formatDuration(ms: number | null): string {
  if (ms == null) return '—'
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours} س ${minutes} د`
  if (minutes > 0) return `${minutes} د ${seconds} ث`
  return `${seconds} ث`
}

function formatTick(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' })
}

function peerLabel(peer: string, peerKind: ApiCall['peerKind']): string {
  if (peerKind === 'selena') return 'سيلينا'
  return peer
}

export function CallsView() {
  const navigate = useNavigate()
  const roster = useStore($lastRoster)
  const [calls, setCalls] = useState<ApiCall[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  // New-call form.
  const [peer, setPeer] = useState('Selena')
  const [otherPeer, setOtherPeer] = useState('')
  const [direction, setDirection] = useState<CallDirection>('outgoing')
  const [mode, setMode] = useState<'start' | 'log'>('start')
  const [pastStartedAt, setPastStartedAt] = useState('')
  const [pastMinutes, setPastMinutes] = useState('5')
  const [pastMissed, setPastMissed] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const confirmTimer = useRef<number | null>(null)

  const peerOptions = useMemo(() => {
    const names = roster
      .filter(row => !row?.ghost)
      .map(row => row.display_name?.trim() || row.name)
      .filter(Boolean)
    return ['Selena', ...Array.from(new Set(names))]
  }, [roster])

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/calls?status=all&limit=100', { credentials: 'same-origin' })
      const data = (await res.json().catch(() => null)) as { calls?: ApiCall[]; error?: { message?: string } } | null
      if (!res.ok) throw new Error(data?.error?.message || `تعذر تحميل المكالمات (${res.status})`)
      setCalls(Array.isArray(data?.calls) ? data.calls : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل المكالمات')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // Live tick for active calls (1s).
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(
    () => () => {
      if (confirmTimer.current != null) window.clearTimeout(confirmTimer.current)
    },
    []
  )

  const filtered = useMemo(
    () => (filter === 'all' ? calls : calls.filter(call => call.status === filter)),
    [calls, filter]
  )
  const activeCalls = useMemo(() => calls.filter(call => call.status === 'active'), [calls])

  const effectivePeer = peer === '__other__' ? otherPeer.trim() : peer

  async function submitNewCall() {
    setFormError(null)
    if (!effectivePeer) {
      setFormError('اختار مين اللي هتكلمه')
      return
    }
    setBusy(true)
    try {
      let body: Record<string, unknown>
      if (mode === 'start') {
        body = { peer: effectivePeer, direction }
      } else {
        if (!pastStartedAt) {
          setFormError('حدد وقت بداية المكالمة')
          setBusy(false)
          return
        }
        const startedMs = Date.parse(pastStartedAt)
        if (Number.isNaN(startedMs)) {
          setFormError('وقت البداية غير صالح')
          setBusy(false)
          return
        }
        const minutes = Math.max(0, Number.parseInt(pastMinutes, 10) || 0)
        body = {
          peer: effectivePeer,
          direction,
          startedAt: new Date(startedMs).toISOString(),
          endedAt: pastMissed ? undefined : new Date(startedMs + minutes * 60_000).toISOString(),
          status: pastMissed ? 'missed' : undefined
        }
      }
      const res = await fetch('/api/calls', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
      if (!res.ok) throw new Error(data?.error?.message || `تعذر تسجيل المكالمة (${res.status})`)
      setOtherPeer('')
      setPastStartedAt('')
      setPastMinutes('5')
      setPastMissed(false)
      await refresh()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر تسجيل المكالمة')
    } finally {
      setBusy(false)
    }
  }

  async function endCall(id: string, status: 'ended' | 'missed' | 'cancelled') {
    setBusy(true)
    try {
      const res = await fetch(`/api/calls/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status })
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
        throw new Error(data?.error?.message || `تعذر إنهاء المكالمة (${res.status})`)
      }
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنهاء المكالمة')
    } finally {
      setBusy(false)
    }
  }

  function askDelete(id: string) {
    if (confirmDeleteId === id) {
      void (async () => {
        setBusy(true)
        try {
          const res = await fetch(`/api/calls/${encodeURIComponent(id)}`, {
            method: 'DELETE',
            credentials: 'same-origin'
          })
          if (!res.ok) {
            const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
            throw new Error(data?.error?.message || `تعذر حذف المكالمة (${res.status})`)
          }
          setConfirmDeleteId(null)
          await refresh()
        } catch (err) {
          setError(err instanceof Error ? err.message : 'تعذر حذف المكالمة')
        } finally {
          setBusy(false)
        }
      })()
      return
    }
    setConfirmDeleteId(id)
    if (confirmTimer.current != null) window.clearTimeout(confirmTimer.current)
    confirmTimer.current = window.setTimeout(() => setConfirmDeleteId(null), 4000)
  }

  return (
    <Panel closeLabel="إغلاق" onClose={() => navigate(NEW_CHAT_ROUTE)}>
      <PanelHeader
        actions={
          <Button disabled={loading} onClick={() => void refresh()} size="sm" variant="outline">
            <RefreshCw className="size-3.5" />
            تحديث
          </Button>
        }
        subtitle="سجل المكالمات الصوتية مع سيلينا والبوتات"
        title="المكالمات"
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>تعذر تحميل المكالمات</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {/* New call */}
      <div className="mb-4 shrink-0 rounded-lg bg-foreground/5 p-3">
        <div className="mb-2 flex items-center gap-2">
          <Button onClick={() => setMode('start')} size="sm" variant={mode === 'start' ? 'default' : 'outline'}>
            ابدأ مكالمة
          </Button>
          <Button onClick={() => setMode('log')} size="sm" variant={mode === 'log' ? 'default' : 'outline'}>
            سجّل مكالمة فاتت
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select onValueChange={value => setPeer(value)} value={peer}>
            <SelectTrigger className="w-44">
              <SelectValue placeholder="مع مين؟" />
            </SelectTrigger>
            <SelectContent>
              {peerOptions.map(name => (
                <SelectItem key={name} value={name}>
                  {name === 'Selena' ? 'سيلينا' : name}
                </SelectItem>
              ))}
              <SelectItem value="__other__">آخر…</SelectItem>
            </SelectContent>
          </Select>
          {peer === '__other__' ? (
            <Input
              className="w-44"
              onChange={event => setOtherPeer(event.target.value)}
              placeholder="اسم الطرف الآخر"
              value={otherPeer}
            />
          ) : null}
          <Select onValueChange={value => setDirection(value as CallDirection)} value={direction}>
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="outgoing">صادرة</SelectItem>
              <SelectItem value="incoming">واردة</SelectItem>
            </SelectContent>
          </Select>
          {mode === 'log' ? (
            <>
              <Input
                className="w-52"
                onChange={event => setPastStartedAt(event.target.value)}
                type="datetime-local"
                value={pastStartedAt}
              />
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                المدة
                <Input
                  className="w-20"
                  disabled={pastMissed}
                  min={0}
                  onChange={event => setPastMinutes(event.target.value)}
                  type="number"
                  value={pastMinutes}
                />
                دقيقة
              </label>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <input
                  checked={pastMissed}
                  onChange={event => setPastMissed(event.target.checked)}
                  type="checkbox"
                />
                فائتة
              </label>
            </>
          ) : null}
          <Button disabled={busy || !effectivePeer} onClick={() => void submitNewCall()} size="sm">
            {mode === 'start' ? 'ابدأ' : 'سجّل'}
          </Button>
        </div>
        {formError ? <p className="mt-2 text-xs text-destructive">{formError}</p> : null}
        {mode === 'start' ? (
          <p className="mt-2 text-xs text-muted-foreground">
            ابدأ المكالمة من هنا وسيبها جارية لحد ما تخلص — اضغط «إنهاء» تحت لما تخلص عشان تتسجل مدتها.
          </p>
        ) : null}
      </div>

      {/* Active calls */}
      {activeCalls.length ? (
        <div className="mb-4 shrink-0">
          <PanelSectionLabel>مكالمات جارية الآن</PanelSectionLabel>
          <div className="mt-1 flex flex-col gap-2">
            {activeCalls.map(call => (
              <div
                className="flex flex-wrap items-center gap-2 rounded-lg bg-foreground/5 px-3 py-2"
                key={call.id}
              >
                <span className="text-sm font-medium">{peerLabel(call.peer, call.peerKind)}</span>
                <span className="font-mono text-sm tabular-nums">
                  {formatTick(now - Date.parse(call.startedAt))}
                </span>
                <PanelPill tone="good">جارية</PanelPill>
                <span className="text-xs text-muted-foreground">
                  بدأت {formatWhen(call.startedAt)} · {call.direction === 'outgoing' ? 'صادرة' : 'واردة'}
                </span>
                <span className="ms-auto flex gap-1.5">
                  <Button disabled={busy} onClick={() => void endCall(call.id, 'ended')} size="sm">
                    إنهاء
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => void endCall(call.id, 'missed')}
                    size="sm"
                    variant="outline"
                  >
                    فائتة
                  </Button>
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* History — single scrolling column (PanelList is a narrow master
          rail for master/detail views, not a full-width list). */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="mb-2 flex shrink-0 flex-wrap items-center gap-1.5">
          {FILTERS.map(item => (
            <Button
              key={item.id}
              onClick={() => setFilter(item.id)}
              size="sm"
              variant={filter === item.id ? 'default' : 'outline'}
            >
              {item.label}
            </Button>
          ))}
        </div>
        {loading ? (
          <PanelEmpty description="جاري تحميل سجل المكالمات…" title="تحميل…" />
        ) : filtered.length === 0 ? (
          <PanelEmpty
            description={
              filter === 'all'
                ? 'لسه مفيش مكالمات متسجلة. ابدأ مكالمة من فوق أو سجّل مكالمة فاتت.'
                : 'مفيش مكالمات بالحالة دي.'
            }
            icon="phone"
            title="مفيش مكالمات"
          />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain">
            {filtered.map(call => (
              <div
                className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-2 hover:bg-foreground/5"
                key={call.id}
              >
                <span className="min-w-0 truncate text-sm font-medium">
                  {peerLabel(call.peer, call.peerKind)}
                </span>
                <PanelPill tone={STATUS_TONE[call.status]}>{STATUS_LABEL[call.status]}</PanelPill>
                <span className="text-xs text-muted-foreground">{formatWhen(call.startedAt)}</span>
                <span className="text-xs text-muted-foreground">
                  {call.direction === 'outgoing' ? 'صادرة' : 'واردة'} ·{' '}
                  {call.status === 'active'
                    ? formatTick(now - Date.parse(call.startedAt))
                    : formatDuration(call.durationMs)}
                </span>
                <span className="ms-auto flex shrink-0 gap-1.5">
                  {call.status === 'active' ? (
                    <Button disabled={busy} onClick={() => void endCall(call.id, 'ended')} size="sm">
                      إنهاء
                    </Button>
                  ) : null}
                  <Button
                    disabled={busy}
                    onClick={() => askDelete(call.id)}
                    size="sm"
                    variant={confirmDeleteId === call.id ? 'destructive' : 'outline'}
                  >
                    {confirmDeleteId === call.id ? 'تأكيد الحذف؟' : 'حذف'}
                  </Button>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  )
}
