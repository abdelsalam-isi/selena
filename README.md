# سيلينا — Selena

**Find Your Greatness — «أوجد عظمتك».**

Selena is the original ISI personal-AI platform designed and led by
**Abdelsalam Mohamed**: a gold-on-dark, Arabic-first AI assistant interface
(web app + Android) where the front end is purely an interface and **Hermes**
is the backend foundation — every backend capability appears in Selena because
Selena displays Hermes' backend.

## Product principles

- **Frontend/interface only** — no backend logic in the web tree; the backend
  (Hermes) owns agents, tools, memory, scheduling and quotas.
- **Stable interface** — button positions never move; shape and style evolve,
  muscle memory doesn't break.
- **Real functions only** — nothing decorative pretending to work.
- **Gold-on-dark identity** — obsidian background, gold gradient mark,
  black robot mascot, FYG «Find Your Greatness».

## What's here

- `BRAND-IDENTITY.md` — the full visual identity system: 12 numbered mark
  versions, official colour system, usage rules.
- `src/` — the design-system CSS layer of the web interface: shell, chat
  composer and status stack, assistant thread timeline, capabilities catalog,
  onboarding, particle field, tips, glyph spinner, masonry, tooltip, kanban
  plugin and app tour styles.

## Architecture (summary)

```
Selena web / Android (interface only)
        │  displays backend state, sends intent
        ▼
Hermes backend (foundation)
  agent loop · subagents · tools · memory files
  scheduler · connectors · quotas/plans · gateway
```

The program built Selena toward a full personal-agent capability set —
supervisor + subagents, file-based memory, skills, artifacts, browser agent,
multi-channel transports and a hardening gate — each phase shipped only after
reviewer pass + live proof.

## Repo notes

Curated public snapshot: brand identity and the interface design-system layer.
The production application source, backend, credentials, user data and
deployment configuration are not published.
