/**
 * Open the main session's Screen as a main-window workspace tab — the core
 * equivalent of the Bot Screen's `plugins/hermes-bots/screen-open.tsx`
 * (`openBotScreen`), one tab for the main session; a second open refocuses
 * the existing tab.
 *
 * Core code cannot call the plugin SDK's `host.openWorkspace`, so this uses
 * the core pane registry directly (`@/contrib/registry` +
 * `@/components/pane-shell/tree/store`) with the same contribution shape the
 * SDK's `openWorkspace` builds: a `panes` contribution docked `center` into
 * the workspace, `placement: 'main'`, rendered by `<MainScreenPane />`.
 *
 * 360px: the Bot Screen opens with `minWidth: '28rem'` (448px) — 88px wider
 * than a 360px phone, cutting off the right-hand controls. The main Screen
 * opens with `minWidth: '20rem'` (320px), inside a 360px viewport with room
 * to spare; the pane's toolbar wraps (see `main-screen-pane.tsx`), so the
 * Take over / Hand back controls stay fully visible.
 */

import { registerPaneCloser, removeTreePane, revealTreePane } from '@webapp/components/pane-shell/tree/store'
import { registry } from '@webapp/contrib/registry'

import { MainScreenPane } from './main-screen-pane'

const PANE_ID = 'main-screen:screen'

let closeTab: (() => void) | null = null

export function openMainScreen(): void {
  if (closeTab) {
    revealTreePane(PANE_ID)

    return
  }

  const dispose = registry.register({
    area: 'panes',
    data: {
      dock: { pane: 'workspace', pos: 'center' },
      minWidth: '20rem',
      placement: 'main'
    },
    id: PANE_ID,
    render: () => <MainScreenPane />,
    title: 'Selena · Screen'
  })

  const close = () => {
    dispose()
    removeTreePane(PANE_ID)
    closeTab = null
  }

  // Route the tab's Close through OUR teardown: without a closer, closing a
  // core-sourced contributed pane only dismisses it and the registration
  // would leak past the surface that owns it.
  registerPaneCloser(PANE_ID, close)
  revealTreePane(PANE_ID)

  closeTab = close
}
