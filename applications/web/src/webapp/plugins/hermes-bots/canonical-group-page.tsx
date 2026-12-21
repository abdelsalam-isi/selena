/**
 * The `#/groups` page: the real Groups destination (room10 role 2, F2).
 *
 * The sidebar shows the same list inside the Bots pane (`CanonicalGroupList`
 * in `roster-pane.tsx`); this page is that list plus a New group chat button
 * at a real route, so the path is never read as a session id. Before this,
 * `#/groups` resumed a phantom "groups" session: the generic session REST
 * loaders requested `/api/sessions/groups*` (404) and the app showed
 * "Resume failed — not_found" (white page). The hermes-bots UI is
 * core-integrated (no plugin toggle), so there is no disabled-state page —
 * this always renders. The roster comes from `$lastRoster`, populated by the
 * sidebar's own roster fetch, so the create dialog sees the same members.
 */

import { useValue } from '@webapp/sdk'
import { useState } from 'react'

import { CanonicalGroupList } from './canonical-group-registry'
import { CreateGroupChatDialog } from './create-dialog'
import { $lastRoster } from './data'
import { openGroupChat } from './group-chat-view'
import { useBots } from './i18n'

export function GroupChatPage() {
  const { group, roster: rosterLabels } = useBots()
  const roster = useValue($lastRoster)
  const [createOpen, setCreateOpen] = useState(false)

  return (
    <div className="flex h-full flex-col" data-testid="group-chat-page">
      <header className="flex items-center justify-between gap-2 px-4 py-3">
        <h1 className="text-lg font-semibold">{rosterLabels.groupChats}</h1>
        <button
          className="rounded-md border border-border bg-muted px-4 py-2 text-sm font-medium hover:bg-muted/70"
          onClick={() => setCreateOpen(true)}
          type="button"
        >
          {group.newTitle}
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <CanonicalGroupList onOpen={openGroupChat} />
      </div>
      <CreateGroupChatDialog
        onClose={() => setCreateOpen(false)}
        onCreated={(created, origin) => openGroupChat(created, origin)}
        open={createOpen}
        roster={roster}
      />
    </div>
  )
}
