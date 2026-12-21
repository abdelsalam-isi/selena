# Selena — سيلينا

**Selena is a complete AI-agent system, not a single web page.** It is the
Arabic-first interface and product layer built on top of the Hermes agent
backend: the user talks to Selena (web, Android, desktop, robot face), and
Selena displays and drives what the Hermes backend does — chat, tools,
bots, memory, files, scheduling, voice and computer control.

> **Architecture principle:** Selena is the frontend/interface only.
> Hermes is the backend/foundation. Backend changes live in Hermes and
> surface in Selena because Selena renders the Hermes backend.

## System map

```
                        ┌─────────────────────────────────────────┐
   User ───────────────▶│  Selena applications (this repo)        │
                        │  web · Android · desktop · robot face   │
                        └──────────────────┬──────────────────────┘
                                           │ API / WebSocket / proxy
                        ┌──────────────────▼──────────────────────┐
                        │  Hermes backend (server)                │
                        │  agent runtime · gateway · tools ·      │
                        │  memory · bots · scheduler · sandbox    │
                        └─────────────────────────────────────────┘
```

## Applications

| Folder | What it is | Stack |
|---|---|---|
| `applications/web` | The main Selena web application: chat UI, Selena pages (bots, skills, library, subscriptions…), API routes, the embedded Hermes webapp (`src/webapp`, 2,102 files), Electron shell (`src/electron`), Prisma schema, public assets and the `selena-live` voice mini-service. Snapshot of the production tree staged 2026-11-18, completed with the Prisma/public/live-service parts from the 2026-10-31 production snapshot. | Next.js + TypeScript + Tailwind/shadcn + Prisma |
| `applications/web-snapshot-2026-10-31` | Earlier full production snapshot of the same web app (kept as history; shows the system before the November rebuild). | Next.js + TypeScript |
| `applications/android` | Native Android app (`com.selena.app`): chat, login, Hermes API client, alarms/widgets. | Kotlin + Jetpack Compose + Gradle |
| `applications/desktop-hermes-web` | Desktop web shell for Hermes with its own BFF server, pages, state and tests. | Vite + React + TypeScript |
| `applications/robot-tablet` | Tablet robot application skeleton and protocol (face, voice, sensors). | Kotlin + HTML |
| `applications/robot-face` | Robot face web app + Cloudflare Worker. | HTML/JS |

## Components

| Folder | What it is |
|---|---|
| `components/bot-functions` | Bot capability groups: voice, surfaces, connectors, commerce, files/media, health/budgets, home/social/messaging (Python + TypeScript, with tests). |
| `components/botforge-peruser` | BotForge per-user bots: dashboard, web routes and integration. |
| `components/bots-room` | Bots room engine: bot catalog, Hermes agent/context bridge. |
| `components/botpress-host` | Botpress host-tree bot integration with tests. |
| `components/student-mcp` | Student MCP server (quiz bank / study data tools). |
| `components/css-restyle` | Selena CSS design layer. |

## Docs

`docs/` holds the architecture documents (v1/v2), the production
inspection notes and the Alexa integration plan.

## Running the web app

```bash
cd applications/web
cp .env.example .env   # fill in your own values — never commit them
npm install
npm run db:generate
npm run dev
```

The web app expects a reachable Hermes backend (`HERMES_API_BASE` /
`SELENA_BACKEND` in `.env.example`). Without it, the interface loads but
agent features cannot answer.

## Notes on this snapshot

- Secrets, `.env` files, databases, user data, `node_modules`, build
  artifacts and media were excluded before publishing; production
  hostnames and a payment phone number were replaced with placeholders.
- The live production system runs on the owner's server; this repository
  is the fullest source snapshot available locally (web tree of
  2026-11-18 plus the applications/components above). Later production
  fixes and the Hermes server runtime itself are not part of this
  snapshot.
