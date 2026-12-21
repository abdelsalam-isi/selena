/**
 * Core-owned disabled-state page for a known plugin route whose plugin is
 * currently Off (diag-kanban Fix 2).
 *
 * With the plugin Off it registers nothing, so the router used to read its
 * path as a chat session id and resume a phantom session. `routes.ts` now
 * reserves the path (`KNOWN_PLUGIN_PATHS`) and classifies it as `extension`;
 * this page is what renders there instead of an empty pane. It never
 * auto-enables the plugin and never touches the plugin's own
 * `defaultEnabled: false` — the Off default is intended.
 *
 * Mount (coordinator — see NOTES.md): a static route in the workspace pane
 * route table (`app/contrib/surfaces.tsx`, `ChatRoutesSurface`), e.g.
 *   <Route element={<KanbanDisabledRoute />} path="kanban" />
 * placed with the other page routes. A static route outranks the dynamic
 * `:sessionId` route, so `/kanban` reaches this element even with the plugin
 * Off. When the plugin IS On, `KanbanDisabledRoute` delegates to the
 * plugin's own contributed render (same blast wall as the contributed route),
 * so the mount is safe in both states.
 */

import { useState } from 'react'
import { useNavigate } from 'react-router'

import { setPluginEnabled } from '@webapp/contrib/plugins-store'
import { ContribBoundary, ContribRender } from '@webapp/contrib/react/boundary'
import { useContributions } from '@webapp/contrib/react/use-contributions'

import { CAPABILITIES_ROUTE, contributedRoutes, ROUTES_AREA } from '../routes'

export interface DisabledPluginPageProps {
  /** Plugin id as inventoried (`kanban`), used for the enable toggle. */
  pluginId: string
  /** Route path (`/kanban`), navigated to after enabling. */
  path: string
  /** Page title — the plugin's name. */
  title: string
  /** One-liner from the plugin's own metadata (what it adds). */
  description?: string
}

/**
 * "This plugin is off" empty state, with the enable action inline.
 * Enabling is live (same action as the Capabilities ▸ Plugins toggle):
 * it writes `true` for the plugin into `hermes.desktop.pluginDecisions.v2`
 * and activates the plugin — no reload — then navigates to the board.
 */
export function DisabledPluginPage({ description, path, pluginId, title }: DisabledPluginPageProps) {
  const navigate = useNavigate()
  const [enabling, setEnabling] = useState(false)

  const enable = async () => {
    if (enabling) {
      return
    }

    setEnabling(true)

    try {
      await setPluginEnabled(pluginId, true)
      navigate(path)
    } catch {
      // Stay on the page — the toggle did not take; the user can retry here
      // or use the Capabilities ▸ Plugins link below.
    } finally {
      setEnabling(false)
    }
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center" data-testid="disabled-plugin-page">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="max-w-md text-sm text-(--ui-text-tertiary)">
        The {title} plugin is off, so there is no board to show here.
        {description ? ` ${description}` : ''} Turn it on to open it — no reload needed, and you can turn it
        off again anytime in Capabilities ▸ Plugins.
      </p>
      <button
        className="rounded-md border border-border bg-muted px-4 py-2 text-sm font-medium hover:bg-muted/70 disabled:opacity-50"
        data-testid="disabled-plugin-enable"
        disabled={enabling}
        onClick={() => void enable()}
        type="button"
      >
        {enabling ? 'Enabling…' : `Enable ${title}`}
      </button>
      <button
        className="text-sm text-(--ui-accent) underline-offset-2 hover:underline"
        onClick={() => navigate(`${CAPABILITIES_ROUTE}?tab=plugins&plugin=${encodeURIComponent(pluginId)}`)}
        type="button"
      >
        Open Capabilities ▸ Plugins
      </button>
    </div>
  )
}

/**
 * Route element for `/kanban`: the plugin's board while it is On (delegated
 * to the contributed render, behind the same blast wall), the disabled-state
 * page while it is Off.
 */
export function KanbanDisabledRoute() {
  const routeSnapshot = useContributions(ROUTES_AREA)
  const board = contributedRoutes(routeSnapshot).find(route => route.path === '/kanban')

  if (board) {
    return (
      <ContribBoundary id={board.key}>
        <ContribRender render={board.render} />
      </ContribBoundary>
    )
  }

  return (
    <DisabledPluginPage
      description="Multi-agent task board — board page, sidebar entry, and a live in-flight count in the status bar."
      path="/kanban"
      pluginId="kanban"
      title="Kanban"
    />
  )
}
