import { TITLEBAR_HEIGHT, TOUCH_TITLEBAR_HEIGHT } from '@webapp/app/shell/titlebar'
import { useMediaQuery } from '@webapp/hooks/use-media-query'
import { hostHas } from '@webapp/lib/host-capabilities'
import { TOUCH_POINTER_QUERY } from '@webapp/lib/touch-interaction'

/** Browser touch chrome needs a 44px band, not Electron's compact 34px band. */
export function useTouchTitlebar(): boolean {
  const touch = useMediaQuery(TOUCH_POINTER_QUERY)

  return hostHas('touchSizedControls') && touch
}

export function useTitlebarHeight(): number {
  return useTouchTitlebar() ? TOUCH_TITLEBAR_HEIGHT : TITLEBAR_HEIGHT
}
