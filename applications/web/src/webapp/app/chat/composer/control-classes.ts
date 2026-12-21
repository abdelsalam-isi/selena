import { hostHas } from '@webapp/lib/host-capabilities'
import { cn } from '@webapp/lib/utils'

// Shared class names for the composer's control row, in a module of their own
// so both the row (`controls.tsx`) and the menus it renders can wear them
// without importing each other in a cycle.

// v2 change 5 + chat-ui comparison: icon-only controls are circles, one size
// (32x32 via --composer-control-size), one calm color; gold only for the
// active element and the send button.
export const ICON_BTN = 'size-(--composer-control-size) shrink-0 rounded-full'

export const GHOST_ICON_BTN = cn(
  ICON_BTN,
  'text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground'
)

// Merged mic/send primary: a solid GOLD circle (40x40 via
// --composer-control-primary-size) with a dark arrow — Selena's primary
// action, echoing the small gold reply dot. (Was a black-on-white /
// white-on-black high-contrast circle; v2 + chat-ui comparison make it gold.
// Was 48x48; the merged mic/send button shrank it to 40x40 — still clearly
// the primary, no longer bulky next to the 32px icon buttons.)
export const PRIMARY_ICON_BTN = cn(
  'size-(--composer-control-primary-size,var(--composer-control-size)) shrink-0 rounded-full p-0',
  'bg-primary text-primary-foreground hover:bg-primary/90',
  'disabled:bg-primary/30 disabled:text-primary-foreground disabled:opacity-100'
)

/** A toggle that is currently ON — dictation, spoken replies, the wake word. */
export const ACTIVE_ICON_BTN = 'bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary'

// iOS fires mousedown after touchend, and its default blurs the editor before
// submit runs. The browser-hosted Desktop keeps focus where it was so a send
// leaves the keyboard as it was. Native Desktop keeps the press's blur, which
// closes an open completion list and clears a composition the IME never ended.
export const keepEditorFocus = (event: { preventDefault: () => void }) => {
  if (hostHas('keepFocusOnPress')) {
    event.preventDefault()
  }
}
