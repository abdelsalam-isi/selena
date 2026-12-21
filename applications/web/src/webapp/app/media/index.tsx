/**
 * Media area (track 8, 2026-11-06) — the user's own media, nothing else.
 *
 * Lists what GET /api/files/media returns: files the agent sent this user,
 * files the user uploaded in their own conversations, and their own files
 * jail. Other users' files never appear here (the endpoint enforces it);
 * a sensitive host file never appears either. Download is a plain anchor to
 * the entry's download_url (same-origin cookies authenticate it); image
 * previews fetch the entry's preview_url (a base64 data URL), audio/video
 * previews stream inline from theirs.
 *
 * Reachable at #/media. No sidebar entry yet: per the owner's standing rule
 * (never move/add a navigation button without a decision) the nav placement
 * is a follow-up decision — see the track-8 report.
 */
import { memo, useCallback, useEffect, useState } from 'react'

import { hermesApi } from '@webapp/api/client'
import { PageLoader } from '@webapp/components/page-loader'
import { Button } from '@webapp/components/ui/button'
import { ErrorState } from '@webapp/components/ui/error-state'
import { FileImage, FileText } from '@webapp/lib/icons'
import { cn } from '@webapp/lib/utils'

import type { SetStatusbarItemGroup } from '../shell/statusbar-controls'

export interface MediaEntry {
  name: string
  path: string
  size: number
  mtime: number
  mime_type: string
  kind: 'audio' | 'file' | 'image' | 'video'
  source: 'delivered' | 'jail' | 'upload'
  download_url: string
  preview_url: null | string
}

interface MediaListing {
  count: number
  entries: MediaEntry[]
  user: string
}

const SOURCE_LABEL: Record<MediaEntry['source'], string> = {
  delivered: 'أرسلها الوكيل',
  upload: 'رفعتها أنت',
  jail: 'ملفاتك'
}

const KIND_LABEL: Record<MediaEntry['kind'], string> = {
  audio: 'صوت',
  file: 'ملف',
  image: 'صورة',
  video: 'فيديو'
}

function formatSize(bytes: number): string {
  if (bytes < 1024) {return `${bytes} B`}

  if (bytes < 1024 * 1024) {return `${(bytes / 1024).toFixed(1)} KB`}

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatTime(mtime: number): string {
  try {
    return new Date(mtime * 1000).toLocaleString()
  } catch {
    return ''
  }
}

function MediaRow({ entry }: { entry: MediaEntry }) {
  const [preview, setPreview] = useState<null | string>(null)
  const [previewError, setPreviewError] = useState(false)
  const [previewLoading, setPreviewLoading] = useState(false)

  const loadImagePreview = useCallback(async () => {
    if (!entry.preview_url || preview || previewLoading) {return}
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
    <li className="flex flex-col gap-2 border-b border-(--ui-border) px-4 py-3 last:border-b-0">
      <div className="flex items-center gap-3">
        {entry.kind === 'image' ? (
          <FileImage className="size-5 shrink-0 text-(--ui-text-tertiary)" />
        ) : (
          <FileText className="size-5 shrink-0 text-(--ui-text-tertiary)" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={entry.name}>{entry.name}</p>
          <p className="truncate text-xs text-(--ui-text-tertiary)" title={entry.path}>
            {KIND_LABEL[entry.kind]} · {SOURCE_LABEL[entry.source]} · {formatSize(entry.size)}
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
        <img alt={entry.name} className="max-h-64 max-w-full self-start rounded-lg border border-(--ui-border) object-contain" src={preview} />
      )}
      {entry.kind === 'image' && previewError && (
        <p className="text-xs text-(--ui-text-tertiary)">تعذّر تحميل المعاينة</p>
      )}
      {entry.kind === 'video' && entry.preview_url && (
        <video className="max-h-64 max-w-full self-start rounded-lg" controls preload="metadata" src={entry.preview_url} />
      )}
      {entry.kind === 'audio' && entry.preview_url && (
        <audio className="w-full" controls preload="metadata" src={entry.preview_url} />
      )}
    </li>
  )
}

export interface MediaViewProps {
  setStatusbarItemGroup?: SetStatusbarItemGroup
  /** Page title — "الوسائط" by default; the Files page reuses this listing as "الملفات". */
  title?: string
  /** Page subtitle — defaults to the Media copy. */
  subtitle?: string
  /** Empty-state copy — defaults to the Media copy. */
  emptyText?: string
}

export const MediaView = memo(function MediaView({
  emptyText = 'لا وسائط بعد — ارفع ملفًا في محادثة، أو اطلب من الوكيل أن يرسل لك ملفًا، وسيظهر هنا.',
  setStatusbarItemGroup: _setStatusbarItemGroup,
  subtitle = 'ملفاتك أنت فقط: ما أرسله لك الوكيل، وما رفعته في محادثاتك، وملفاتك الخاصة.',
  title = 'الوسائط'
}: MediaViewProps) {
  const [listing, setListing] = useState<MediaListing | null>(null)
  const [error, setError] = useState<null | string>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const result = await hermesApi<MediaListing>({ path: '/api/files/media' })
      setListing(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذّر تحميل الوسائط')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col px-4 py-6">
      <div className="mb-4 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold">{title}</h1>
          <p className="text-sm text-(--ui-text-tertiary)">
            {subtitle}
          </p>
        </div>
        <Button onClick={() => void load()} size="sm" variant="outline">تحديث</Button>
      </div>
      {loading && <PageLoader />}
      {!loading && error && (
        <ErrorState title="تعذّر تحميل الوسائط">
          <p className="text-sm text-(--ui-text-tertiary)">{error}</p>
          <Button onClick={() => void load()} size="sm" variant="outline">إعادة المحاولة</Button>
        </ErrorState>
      )}
      {!loading && !error && listing && listing.entries.length === 0 && (
        <p className="py-12 text-center text-sm text-(--ui-text-tertiary)">
          {emptyText}
        </p>
      )}
      {!loading && !error && listing && listing.entries.length > 0 && (
        <div className={cn('rounded-xl border border-(--ui-border)')}>
          <p className="border-b border-(--ui-border) px-4 py-2 text-xs text-(--ui-text-tertiary)">
            {listing.count} عنصر
          </p>
          <ul>
            {listing.entries.map(entry => <MediaRow entry={entry} key={entry.path} />)}
          </ul>
        </div>
      )}
    </div>
  )
})
