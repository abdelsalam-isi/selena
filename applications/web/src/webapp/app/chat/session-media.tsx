/**
 * Media-in-chat (T8 redirection): the files the agent delivered in THIS
 * conversation, shown right in the chat — no trip to #/media.
 *
 * Reads the per-conversation Media view (`GET /api/files/media?session_id=`):
 * the same entries #/media lists for this conversation (delivered only),
 * with the same download/preview URLs. The endpoint 403s a session the
 * requester does not own, and each entry is re-checked through the Media
 * entitlement — another user's file can never appear here.
 *
 * Renders nothing when the conversation has no delivered files, so the
 * thread layout is unchanged until a file actually arrives. Refetches when
 * the session changes and when a run settles (a delivery lands in the
 * transcript during the turn, so the strip appears right after the reply).
 */
import { memo, useCallback, useEffect, useRef, useState } from 'react'

import { hermesApi } from '@webapp/api/client'
import { Button } from '@webapp/components/ui/button'
import { FileImage, FileText } from '@webapp/lib/icons'

import type { MediaEntry } from '../media/index'

interface SessionMediaListing {
  count: number
  entries: MediaEntry[]
  session_id: string
  user: string
}

const KIND_LABEL: Record<MediaEntry['kind'], string> = {
  audio: 'صوت',
  file: 'ملف',
  image: 'صورة',
  video: 'فيديو'
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatTime(mtime: number): string {
  try {
    return new Date(mtime * 1000).toLocaleString()
  } catch {
    return ''
  }
}

/** One delivered file: the same card shape #/media uses, compacted for the thread. */
function SessionMediaRow({ entry }: { entry: MediaEntry }) {
  const [preview, setPreview] = useState<null | string>(null)
  const [previewError, setPreviewError] = useState(false)
  const [previewLoading, setPreviewLoading] = useState(false)

  const loadImagePreview = useCallback(async () => {
    if (!entry.preview_url || preview || previewLoading) return
    setPreviewLoading(true)
    setPreviewError(false)
    try {
      const result = await hermesApi<{ dataUrl: string }>({ path: entry.preview_url })
      setPreview(result.dataUrl)
    } catch {
      setPreviewError(true)
    } finally {
      setPreviewLoading(false)
    }
  }, [entry.preview_url, preview, previewLoading])

  return (
    <li className="flex flex-col gap-1 border-b border-(--ui-border) px-4 py-2 last:border-b-0">
      <div className="flex min-w-0 items-center gap-3">
        {entry.kind === 'image' ? (
          <FileImage className="size-5 shrink-0 text-(--ui-text-tertiary)" />
        ) : (
          <FileText className="size-5 shrink-0 text-(--ui-text-tertiary)" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={entry.name}>{entry.name}</p>
          <p className="truncate text-xs text-(--ui-text-tertiary)" title={entry.path}>
            {KIND_LABEL[entry.kind]} · {formatSize(entry.size)}
            {formatTime(entry.mtime) ? ` · ${formatTime(entry.mtime)}` : ''}
          </p>
        </div>
        {entry.preview_url && entry.kind === 'image' && (
          <Button onClick={() => void loadImagePreview()} size="sm" variant="ghost">
            {previewLoading ? '…' : preview ? 'إخفاء المعاينة' : 'معاينة'}
          </Button>
        )}
        <Button asChild size="sm" variant="outline">
          <a download={entry.name} href={entry.download_url}>تنزيل</a>
        </Button>
      </div>
      {entry.kind === 'image' && preview && (
        <img alt={entry.name} className="max-h-32 max-w-full self-start rounded-lg border border-(--ui-border) object-contain" src={preview} />
      )}
      {entry.kind === 'image' && previewError && (
        <p className="text-xs text-(--ui-text-tertiary)">تعذّر تحميل المعاينة</p>
      )}
      {entry.kind === 'video' && entry.preview_url && (
        <video className="max-h-32 max-w-full self-start rounded-lg" controls preload="metadata" src={entry.preview_url} />
      )}
      {entry.kind === 'audio' && entry.preview_url && (
        <audio className="w-full" controls preload="metadata" src={entry.preview_url} />
      )}
    </li>
  )
}

export const SessionMedia = memo(function SessionMedia({
  busy,
  sessionId
}: {
  busy: boolean
  sessionId: null | string
}) {
  const [entries, setEntries] = useState<MediaEntry[] | null>(null)

  const load = useCallback(async () => {
    if (!sessionId) {
      setEntries(null)
      return
    }
    // The browser bridge is installed at startup (browser-desktop-bridge);
    // a render without it (jsdom tests, a signed-out paint) simply has no
    // media to show yet — the next refresh retries.
    if (typeof window === 'undefined' || !window.hermesDesktop?.api) {
      return
    }
    try {
      const result = await hermesApi<SessionMediaListing>({
        path: `/api/files/media?session_id=${encodeURIComponent(sessionId)}`
      })
      setEntries(result.entries)
    } catch (error) {
      // A transient failure must not blank files already shown; the strip
      // simply stays as it was until the next refresh.
      console.warn('session media load failed', error)
    }
  }, [sessionId])

  const prevBusy = useRef(busy)
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    if (prevBusy.current && !busy) {
      void load()
    }
    prevBusy.current = busy
  }, [busy, load])

  if (!sessionId || !entries || entries.length === 0) {
    return null
  }

  return (
    <section
      aria-label="ملفات أرسلها الوكيل في هذه المحادثة"
      className="max-h-48 shrink-0 overflow-y-auto border-t border-(--ui-border) bg-(--ui-chat-surface-background)"
      data-slot="session-media"
    >
      <div className="mx-auto w-full max-w-3xl px-4 pt-2">
        <p className="text-xs font-medium text-(--ui-text-tertiary)">
          ملفات أرسلها الوكيل في هذه المحادثة · {entries.length}
        </p>
      </div>
      <ul className="mx-auto w-full max-w-3xl">
        {entries.map(entry => (
          <SessionMediaRow entry={entry} key={entry.path} />
        ))}
      </ul>
    </section>
  )
})
