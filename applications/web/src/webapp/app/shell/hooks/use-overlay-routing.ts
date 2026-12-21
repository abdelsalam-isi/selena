import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { type CommandCenterSection } from '@webapp/app/command-center'
import { useViewerIsAdmin } from '@webapp/lib/viewer-role'
import {
  AGENTS_ROUTE,
  appViewForPath,
  COMMAND_CENTER_ROUTE,
  isOverlayView,
  NEW_CHAT_ROUTE,
  STARMAP_ROUTE
} from '@webapp/app/routes'

const SECTIONS = ['sessions', 'system', 'usage'] as const

export function useOverlayRouting() {
  const location = useLocation()
  const navigate = useNavigate()

  // Phase 2 (selena-webapp-merge): the settings overlay is superadmin-only
  // (owner standing rule 2026-11-07; same useViewerIsAdmin gate the profiles
  // overlay already uses). Fail-closed: while the role is still loading, or
  // if /api/auth/me fails, a non-admin at #/settings sees the underlying
  // chat -- the overlay, its full section nav, and its data stay invisible.
  const isAdmin = useViewerIsAdmin()
  const currentView = appViewForPath(location.pathname)
  const settingsOpen = currentView === 'settings' && isAdmin
  const commandCenterOpen = currentView === 'command-center'
  const agentsOpen = currentView === 'agents'
  const starmapOpen = currentView === 'starmap'
  const cronOpen = currentView === 'cron'
  const leaderboardOpen = currentView === 'leaderboard'
  // Track 3 (2026-11-06): the Usage page (#/usage).
  const usageOpen = currentView === 'usage'
  // Phase 2 (selena-webapp-merge): the profiles overlay is superadmin-only
  // (owner standing rule 2026-11-07; same useViewerIsAdmin gate the command
  // palette already uses for its Profiles entry). Fail-closed: while the
  // role is still loading, or if /api/auth/me fails, a non-admin at
  // #/profiles sees the underlying chat -- profiles are invisible.
  // Desktop is unaffected: loopback provider counts as admin.
  const profilesOpen = currentView === 'profiles' && isAdmin
  const projectsOpen = currentView === 'projects'
  const webhooksOpen = currentView === 'webhooks'
  const chatOpen = currentView === 'chat'
  const overlayOpen = isOverlayView(currentView)

  // Overlay routes (settings/command-center/agents) stash the underlying path
  // so closing them returns there instead of bouncing to /.
  const returnPathRef = useRef(NEW_CHAT_ROUTE)

  // eslint-disable-next-line no-restricted-syntax -- legitimate non-atom ref write (see eslint rule comment)
  useEffect(() => {
    if (!overlayOpen) {
      returnPathRef.current = `${location.pathname}${location.search}${location.hash}`
    }
  }, [location.hash, location.pathname, location.search, overlayOpen])

  const commandCenterInitialSection = useMemo<CommandCenterSection | undefined>(
    () => SECTIONS.find(value => value === new URLSearchParams(location.search).get('section')),
    [location.search]
  )

  const openCommandCenterSection = useCallback(
    (section: CommandCenterSection) => navigate(`${COMMAND_CENTER_ROUTE}?section=${section}`),
    [navigate]
  )

  const resetOverlayReturnRoute = useCallback(() => {
    returnPathRef.current = NEW_CHAT_ROUTE
  }, [])

  const closeOverlayToPreviousRoute = useCallback(
    () => navigate(returnPathRef.current || NEW_CHAT_ROUTE, { replace: true }),
    [navigate]
  )

  const toggleCommandCenter = useCallback(() => {
    if (commandCenterOpen) {
      closeOverlayToPreviousRoute()
    } else {
      navigate(COMMAND_CENTER_ROUTE)
    }
  }, [closeOverlayToPreviousRoute, commandCenterOpen, navigate])

  const openAgents = useCallback(() => navigate(AGENTS_ROUTE), [navigate])
  const openStarmap = useCallback(() => navigate(STARMAP_ROUTE), [navigate])

  return {
    agentsOpen,
    chatOpen,
    closeOverlayToPreviousRoute,
    commandCenterInitialSection,
    commandCenterOpen,
    cronOpen,
    currentView,
    leaderboardOpen,
    openAgents,
    openCommandCenterSection,
    openStarmap,
    profilesOpen,
    projectsOpen,
    resetOverlayReturnRoute,
    settingsOpen,
    starmapOpen,
    toggleCommandCenter,
    usageOpen,
    webhooksOpen
  }
}
