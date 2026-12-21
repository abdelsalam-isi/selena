# Showcase class inventory — Selena Webapp candidate CSS

Source: candidate copies under `~/workspace/selena-css-restyle/src/` (grep over all
`*.css` files, 2026-11-06). Every selector below is copied verbatim from those
files. Nothing here is invented. Where a surface has NO selector in the CSS,
that is stated explicitly — the styling lives in TSX/Tailwind instead.

File key: `styles.css` = `src/styles.css`, `catalog.css` =
`src/app/capabilities/catalog/catalog.css`, `catalog-discovery.css` =
`src/app/capabilities/catalog/catalog-discovery.css`,
`status-stack.css` = `src/components/chat/status-stack.css`,
`app-tour.css` = `src/lib/tour/app-tour.css`, `kanban.css` =
`src/plugins/kanban/kanban.css`.

## (a) Sidebar / navigation

- `[data-slot='sidebar-wrapper']` — `styles.css` (glass scope rule)
- `[data-slot='sidebar-container']` — `styles.css`
- `[data-contrib-shell]` — `styles.css` (shell wrapper around sidebar + content)
- Sidebar surface tokens (no class selectors; the sidebar is painted via tokens):
  `--ui-bg-sidebar`, `--ui-sidebar-surface-background`, `--dt-sidebar-bg`,
  `--dt-sidebar-border`, `--sidebar`, `--sidebar-foreground`, `--sidebar-border`
- NOTE: no `.sidebar-*` class selectors and no sidebar nav-item selectors exist
  in any candidate CSS file. Nav items are styled in TSX/Tailwind.

## (b) Chat message bubbles

User bubble (it is a `<button>`, click → edit):

- `[data-slot='aui_user-message-root']`
- `[data-slot='aui_user-message-root'] button`
- `[data-slot='aui_user-message-root'] [role='button']`
- `[data-slot='aui_user-message-root'] [data-slot='aui_user-touch-edit']`
- `[data-slot='aui_user-message-root'] [data-slot='aui_user-touch-expand']`
- User-bubble fill/border tokens: `--dt-user-bubble`, `--dt-user-bubble-border`
  (the fill is applied as `bg-(--dt-user-bubble)` on `USER_BUBBLE_BASE_CLASS`
  in TSX, per the comment in `styles.css`)

Assistant message:

- `[data-slot='aui_assistant-message-root']`
- `[data-slot='aui_assistant-message-content']`
- `[data-slot='aui_assistant-message-content'] .aui-md`
- `[data-slot='aui_assistant-message-content'] .aui-md :where(p, li, blockquote, table, pre)`
- `[data-slot='aui_assistant-message-content'] .aui-md :where(p, [data-tool-media-paragraph])`
- `[data-slot='aui_assistant-message-content'] .aui-md :where(h1, h2, h3, h4)`
- `[data-slot='aui_assistant-message-content'] .aui-md > :first-child`
- `html[data-hermes-desktop-host='browser'] [data-slot='aui_assistant-message-content'] :is(p, pre, code)`

System message:

- `[data-slot='aui_system-message-root']`

Shared bubble tokens: `--ui-chat-bubble-background`,
`--ui-chat-bubble-opaque-background`, `--theme-bubble-seed`,
`--theme-mix-bubble`

## (c) Composer box and SEND button

Composer:

- `[data-slot='composer-dock']`
- `[data-slot='composer-dock'][data-popped-out]`
- `[data-slot='composer-root']`
- `[data-slot='composer-root'][data-popped-out]`
- `[data-slot='composer-root'][data-thread-scrolled-up]`
- `[data-slot='composer-surface']`
- `[data-slot='composer-rich-input']`
- `[data-slot='composer-rich-input']:is(:empty, [data-empty])::before`
- `[data-slot='composer-fade']`
- `[data-slot='composer-drag-region']`
- `[data-slot='composer-drag-region']:hover`
- `[data-slot='composer-drag-region'][data-dragging]`
- `[data-slot='composer-root'] > .pointer-events-none`
- `[data-slot='composer-bounds']`
- `[data-slot='composer-status-stack']`
- `[data-slot='composer-completion-drawer']`
- `[data-slot='aui_edit-composer-root'] [data-slot='composer-rich-input']`
- `[data-hud-shell] [data-slot='composer-dock']`
- `[data-hud-shell] [data-slot='composer-bounds']`
- Composer fill var: `--composer-fill` (set on `[data-slot='composer-root']`)
- Composer sizing vars: `--composer-width`, `--composer-control-size`,
  `--composer-control-primary-size`, `--composer-surface-pad-x`,
  `--composer-surface-pad-y`, `--composer-input-min-height`,
  `--composer-input-max-height`, `--composer-fallback-height`,
  `--composer-measured-height`, `--composer-ring-strength`,
  `--dt-composer-ring`, `--shadow-composer`
- Status-stack cards docked to the composer (`status-stack.css`):
  `[data-slot='composer-status-stack'] .status-section-body`,
  `[data-slot='composer-status-stack'] .status-row`,
  `[data-slot='composer-status-stack'] .status-row-icon`,
  `[data-slot='composer-status-stack'] .status-row-content`,
  `[data-slot='composer-status-stack'] .status-row-dismiss`,
  `[data-slot='composer-status-stack'] .status-row-actions`,
  `[data-slot='composer-status-stack'] .status-row-actions > button`,
  `[data-slot='composer-status-stack'] .status-section-icon`,
  `[data-slot='composer-status-stack'] .status-artifacts > .status-row:first-child`,
  `[data-slot='composer-status-stack'] .status-artifacts > .status-row:last-child`,
  `[data-slot='composer-status-stack'] .status-control-row`,
  `[data-slot='composer-status-stack'] .status-subagent-detail`,
  `[data-slot='composer-dock']:not(:has([data-slot='composer-status-stack'], .coding-status-bar)) .status-drawer-toggle`

SEND button:

- NOT FOUND. No `[data-slot='send...']`, `.send-*`, or send-button selector
  exists in any candidate CSS file. The controls row (model pill, mic, send)
  is mentioned only in a comment in `styles.css` ("the controls row (model
  pill, mic, send) resolves against the nearest positioned ancestor").
  The send control is a Tailwind `Button` in TSX; the preview page cannot
  target it from CSS alone without the TSX class/slot name.

## (d) Primary / secondary buttons

- `[data-slot='button']` — EXISTS as a slot name, but has NO CSS rules in any
  candidate file. `styles.css` states: "Button variant styling lives entirely
  in the cva in components/ui/button.tsx (the single source of truth). Don't
  re-add [data-slot='button'] rules here."
- `button`
- `[role='button']`
- `button, [role='button']` (user-select rules)
- `.btn-arc`
- `.btn-arc:hover:not(:disabled)`
- `.driver-popover-footer-btn` (`app-tour.css`, tour popover buttons)
- `.driver-popover-footer-btn:hover`
- `.driver-popover-footer-btn:focus`
- `.driver-popover-navigation-btns button + button` (`app-tour.css`)
- `.status-dismiss-button` (`status-stack.css`)
- `.status-dismiss-button > .codicon` (`status-stack.css`)
- `.status-row-actions > button` (`status-stack.css`)
- Primary tokens: `--dt-primary`, `--dt-primary-solid`,
  `--dt-primary-foreground`, `--dt-primary-solid-foreground`,
  `--color-primary`, `--color-primary-foreground`, `--theme-primary`

## (e) Cards / tiles

Catalog cards (the main card system in the candidate CSS):

- `[data-catalog-card]`
- `[data-catalog-card][data-catalog-variant]`
- `[data-catalog-card][data-catalog-editorial-art]`
- `[data-catalog-card][data-catalog-variant=showcase]`
- `[data-catalog-card][data-catalog-variant=compact]`
- `[data-catalog-card][data-catalog-variant=hero]`
- `[data-catalog-card][data-catalog-variant=horizontal]`
- `[data-catalog-variant=compact]`
- `[data-catalog-variant=hero]`
- `[data-catalog-variant=horizontal]`
- `[data-catalog-variant=showcase]`
- `[data-catalog-card]:is(:hover, :focus-within)`
- `[data-catalog-card]::after`
- `[data-catalog-card]:is(:hover, :focus-within)::after`
- `[data-catalog-hover-group]:has([data-catalog-card]:hover) [data-catalog-card]`
- `[data-catalog-hover-group]:has([data-catalog-card]:hover) [data-catalog-card]:not(:hover)`
- `[data-catalog-editorial-art]`
- `[data-catalog-editorial-art]::before`
- `[data-catalog-editorial-art] .catalog-card-description`
- `.catalog-card-topline`
- `.catalog-card-copy`
- `.catalog-card-footer`
- `.catalog-card-footer > span:first-child`
- `.catalog-card-footer [data-slot=badge]`
- `.catalog-card-footer > .catalog-hero-action`
- `.catalog-card-description`
- `.catalog-card-title`
- `.catalog-card-metadata`
- `.catalog-card-dates`
- `.catalog-card-image`
- `.catalog-bento > [data-catalog-card]`
- `.catalog-bento:has([data-catalog-editorial-art]) > [data-catalog-card]:not([data-catalog-editorial-art]) .catalog-card-copy`
- `.catalog-feature-row > [data-catalog-card]`
- `.catalog-featured-slide > [data-catalog-card]`
- `.catalog-developer`
- `.catalog-filtered-results > :is(.masonry, .catalog-grid)`
- `.catalog-card-copy button > span` (hero variant, `catalog-discovery.css`)

Other cards:

- `.aui-error-card` (`styles.css`, error card)
- `.kanban-arc` (`kanban.css`, activity ring on kanban cards — NOT the card itself)
- `.kanban-arc--stale` (`kanban.css`)
- NOTE: no generic `.card` class and no kanban card/column selectors
  (`kanban-card`, `kanban-column`) exist in any candidate CSS file. Kanban
  cards/columns are styled in TSX/Tailwind; only the arc ring is in CSS.

## (f) Login form

- NOT FOUND. No `login`, `sign-in`, `signin`, or `auth-form` selectors exist
  in any candidate CSS file (case-insensitive grep over all `*.css` under
  `src/` returned zero hits). The login page's styling lives in TSX/Tailwind
  or in a file outside this candidate copy.

## Notes for the preview page builder

- The app's real styling hooks are mostly `data-slot` attributes and
  `data-catalog-*` attributes, not classes. A faithful preview should reuse
  those attributes, not invent class names.
- Buttons (including SEND) are Tailwind/cva-driven in
  `components/ui/button.tsx`; there is no CSS-side primary/secondary
  selector to copy — the preview will need the TSX variant names.
- The tour popover uses `.driver-popover`, `.driver-popover-title`,
  `.driver-popover-description`, `.driver-popover-footer`,
  `.driver-popover-progress-text`, `.driver-popover-close-btn`,
  `.driver-popover-footer-btn`, `.driver-popover-navigation-btns`,
  `.driver-popover-arrow-side-left`, `.driver-popover-arrow-side-right`,
  `.driver-popover-arrow-side-top`, `.driver-popover-arrow-side-bottom`,
  `.driver-popover.tour-pop-accent`, `.driver-overlay path`,
  `#__hermes-tour-spotlight-blur` (all in `app-tour.css`).
