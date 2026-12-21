# Hermes Desktop Web

Web UI replicating **Hermes Desktop page-for-page** — layout from Desktop,
skin from Selena (gold on Obsidian). Frontend only; Hermes is the backend.
See `PLAN.md` for the full plan and `docs/API-MAP.md` for the backend map.

## Status — foundation + API layer + BFF (stage 1 + Worker 2)

Shell + routing + all 22 pages as honest stubs ("not connected yet").
The API layer (`src/api/`) is built: a real JSON-RPC WS client over the BFF
relay, typed clients for sessions/bots/cron/capabilities/artifacts/files/
settings, and per-profile stores + isolation guard (`src/profiles/`,
`src/state/profileStores.ts`). Pages are not wired to it yet (Wave 1).

The BFF (`server/`) is a thin auth/proxy layer: email+password accounts
(bcrypt), HttpOnly session cookies, SQLite profile store, a profile-scoped
REST/WS proxy to the gateway, one-use WS tickets, and settings writes only
via documented `/` commands. It holds the gateway key server-side only —
the key never reaches the browser. See `server/` + `tests/isolation.test.ts`.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck (frontend + server) + production build
npm test           # vitest — pages + isolation + API smoke
npm run lint       # eslint
```

## Run the BFF

```bash
cp .env.example .env   # fill in API_SERVER_KEY on the host (never commit it)
npm run bff:dev        # tsx server/index.ts — loopback 127.0.0.1:8787
```

The BFF needs the test gateway up (`GATEWAY_URL`, default
`http://127.0.0.1:9120`) and `API_SERVER_KEY` in its environment; without
the key it fails closed (503 on gateway calls). The dev server proxies
`/bff/*` to the BFF — see `vite.config.ts`.

Screenshot the shell (dev server must be running):

```bash
npx playwright install chromium   # once
npm run e2e:screenshot
```

## Decisions (owner, binding)

- Provider keys are **hidden entirely** — no keys UI anywhere.
- Terminal is **AI-only** — the right-rail tab exists as a place and shows an
  honest notice; no interactive shell input, no PTY.
- HUD button exists as a place but is **disabled, "desktop-only"**.
- All colours come from `src/styles/design-tokens.css` only. A hard-coded
  colour inside any component is a review failure.
- No backend is built from scratch. The BFF (`server/`) is a thin
  auth/proxy layer in front of Hermes' gateway — no agent logic, no model
  execution in it.
