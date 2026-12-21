/**
 * Files page (T1 fix, 2026-11-06) — the signed-in user's own files as a list.
 *
 * `#/files` used to be no page at all: the route fell through to the chat view
 * and only opened the workspace Files panel, whose jail root is empty for
 * users whose files live only as uploads / agent deliveries. This page lists
 * exactly what `GET /api/files/media` returns — the same source `#/media`
 * uses, with the same server-side isolation (own jail + own uploads + files
 * the agent sent this user; other users' files never appear). No new data
 * source, no new endpoint: the listing component is shared with Media.
 *
 * Reachable at #/files.
 */
import { memo } from 'react'

import { MediaView } from '../media'
import type { SetStatusbarItemGroup } from '../shell/statusbar-controls'

export interface FilesViewProps {
  setStatusbarItemGroup?: SetStatusbarItemGroup
}

export const FilesView = memo(function FilesView({ setStatusbarItemGroup }: FilesViewProps) {
  return (
    <MediaView
      emptyText="لا ملفات بعد — ارفع ملفًا في محادثة، أو اطلب من الوكيل أن يرسل لك ملفًا، وسيظهر هنا."
      setStatusbarItemGroup={setStatusbarItemGroup}
      title="الملفات"
    />
  )
})
