# TASK 2 — Local Selena production inspection (READ-ONLY via SSH)

- Host: selena.example.com (hostname ANOV), SSH as root (key accepted for root only; selena/ubuntu/debian/admin denied).
- Host fingerprint VERIFIED before any SSH: server presented SHA256:KT6qxuSIm5eZkmXq/2SkY4IM1O+goROOs+Oj00sgrBQ — exact match to task.
  (Initial "Host key verification failed" was only ssh reading /root/.ssh instead of /home/user/.ssh/known_hosts; fixed with -o UserKnownHostsFile=/home/user/.ssh/known_hosts.)
- Window: start 2026-11-04 20:01 EET (18:01 UTC) → end 20:04 EET (18:04 UTC). Host clock UTC; EET = UTC+2.
- No writes/restarts/builds/deploys/POSTs/test accounts; no secret VALUES read (names/sizes only); one-gym not inspected.
- Disk: / 75G, 71G used, 3.3G free (96%) at start → 3.2G at end (parallel tracks writing, not this inspection); /srv/selena-data 51G free.

## Headline: production UNCHANGED during this inspection
- Live web BUILD_ID verified twice: gtn5FQb3SSMAhaT8NRJ3P (matches 2026-11-04 ~19:51 EET wave-3 value). /opt/selena-web/.next/BUILD_ID mtime 2026-11-04 17:38:29 UTC.
- Hermes HEAD verified twice: 364757d96d299cb306cf604e155eff5055bceb1b, "Selena V70.1: upstream plugin pin 20261031", detached HEAD. Working tree 45 porcelain lines at both checks.
- UNVERIFIED TRANSIENT: a string 76f6e7e5145b5f39 appeared once in the first batch output; it matches NO checked tree (phase-b vTOWQN2XUnu2rqfcuiZIa, rearch o1Eyw0IT_1na0XOvqcXP_, deploy-merge an8oT4gH3iH4Lbcb5fOYp, combined-fix3 sCL66KrEMwZ0VoEZCk-Ht) and /srv/selena-data/.next does not exist on re-check. Do NOT treat it as a production build.

## Service states (start = end, same PIDs)
- selena-web active, PID 2128084 (root, next-server v16.1.3, cwd /opt/selena-web), :3100, since 2026-11-04 17:38:45 UTC.
- hermes-dashboard active, PID 1916109 (selena), :8000, since 14:47:04 UTC; cmdline: hermes -p default dashboard --host 127.0.0.1 --port 8000 --no-open, tree /usr/local/lib/hermes-agent.
- selena-billing active, PID 160990 (node /opt/selena-billing/index.js), :8087, since 2026-11-02 14:58 UTC — unchanged since wave 3.
- hermes-gateway active, PID 2136817 (selena), since 2026-11-04 17:58:51 UTC (i.e. restarted ~2 min BEFORE this inspection started — parallel gateway track activity); cmdline: hermes gateway run (WorkingDirectory /home/selena/.hermes, User=selena). Listens on 127.0.0.1:43035 ONLY. :8642 and :8644 have NO listener at start or end.
- tui_gateway.compute_host PID 1916843 (selena, since 14:47:50 UTC, cwd /usr/local/lib/hermes-agent) — no TCP listener found.
- Other active: selena-live, video-forge, selena-swarm, selena-doc-forge, selena-tts-local, selena-llm-local, selena-plugins-catalog, selena-admin-gate. FAILED: selena-free-models-scan, selena-register-files.
- nginx (80/443) → / :3100; /app-ws/ :3103; /api/work|swarm :8300; /api/billing/ :8087; /webhooks|/p/ :8644 (dead port); /api/hermes|auth|studio|assets :8000; server_name selena.example.com + anov.ddns.net.
- Aux ports: :3103 /opt/selena-live-engine (bun); :3105 /opt/doc-forge-engine (bun); :8300 /opt/selena-swarm (bun); :8022 /opt/selena-tools/admin_gate.py; :8645 hermes proxy --provider nous; :8950 llama-server (local LLM); :8940 supertonic; :8942 plugins-catalog; :3306 mariadbd (purpose for Selena web unverified).
- Parallel-track activity observed (not touched): /opt/phase-b-test dashboard :18771 (PID 2138058) + web :18773 (PID 2135011, cwd /opt/phase-b-web), many MCP servers spawned 17:59–18:00 UTC under the gateway cgroup, a du -sh over /opt/* running, /home/selena/.hermes mtime 18:03 UTC.

## Hermes (production tree /usr/local/lib/hermes-agent)
- HEAD 364757d96d (above); describe v0.22.5+canary.20261030T064851Z-92-g364757d96d. Local origin/main = f30105a0b4; local branches main, selena-backup-20261030, selena-reconcile-20261007, pre-update-backup-20260914-233827. Upstream latest 785c2e51/v0.22.7 NOT present locally — not verified (no fetch performed: that would write).
- Working tree: 43 tracked modified/deleted files (+2084/−909) + 2 untracked (selena_self_heal.py 51KB Nov 3; tools/mcp_trace.py Nov 1). Modified areas: tui_gateway/* (incl. selena_credits/identity/isolation/sandbox/learning/session*, ws.py, compute_host*.py, host_supervisor.py), agent/{model_metadata,prompt_builder,system_prompt,turn_context,turn_request_assembly}.py, hermes_cli/{browser_runtime,plugins_loader,web_server,web_routers/chat_ws,dashboard_auth/routes}.py, tools/{approval,file_tools,mcp_tool_common,mcp_tool_handlers,terminal_tool}.py, apps/shared gateway-contract (generated ts + openrpc json), plugins/dashboard_auth/{google_oauth,selena_users} (both __init__ layers). Deleted: 4 plugins/platforms/bluebubbles files.
- Fork diff vs local origin/main: 204 files, +87747/−265 (starting point said 205 — off by one by counting method; Partially Verified).
- Selena-specific modules in-tree: tui_gateway/selena_{credits,identity,isolation,learning,live,provider_guard,sandbox}.py + many .bak-* files (patch clutter). plugins/dashboard_auth/: basic, drain, google_oauth, nous, selena_users, self_hosted, session_token (+_shared.py).
- .git/hermes-update-recovery/ exists (Oct 23, parent mtime Nov 4 18:02 UTC — touched around the gateway restart); no .git/hermes-update-pull marker now.

## Web (production tree /opt/selena-web, NOT a git repo)
- Next.js 16.1.3 standalone (output standalone; server.js + .next/standalone/server.js exist). package.json name "nextjs_tailwind_shadcn_ts" v0.2.1 (template name retained).
- Frontend: src/app/page.tsx is a client SPA boot ("use client" → boot() → <AppShell/>; splash with Selena brand). layout.tsx: html lang=ar dir=rtl, PWA manifest /manifest.webmanifest, apple-touch-icon, viewport device-width/initialScale 1 (maximumScale:1 deliberately removed for pinch-zoom), RegisterSW + VersionGuard mounted.
- Routes: 167 route.ts total = 146 under src/app/selena/api/* (53 subdirs) + 20 under src/app/api/v1/* + 1 sentry. Only 1 page.tsx (no multi-page app-router pages; UI is the SPA shell + component pages).
- API integration: web→dashboard via HTTP base env SELENA_API_BASE default http://127.0.0.1:8000 + WebSocket ${base}/api/ws?ticket=... (hermes-rpc.ts, hermes-agent.ts both implement WS client; gateway.ts adds Bearer header from env NAME SELENA_DASHBOARD_TOKEN — value never read). 57 src files mention 8000. Chat route imports auth, credits, engine, hermes-agent, hermes-catalog, llm, models, rate-limit, user-files.
- Backend-ish logic IN THE WEB TREE (vs owner principle "Selena = frontend only, backend in Hermes"): src/lib/selena/* is a full backend layer — budget-gate.ts, scheduler.ts, botforge.ts, bots-room.ts, room-runner.ts, room-autorunner.ts, credits.ts, plan-quota.ts, plans.ts, payments.ts, trial-codes.ts, auth.ts, api-auth.ts, api-bridge.ts, gateway.ts, hermes-rpc.ts, hermes-agent.ts, keypool.ts, key-queue.ts, rate-limit.ts, sandbox.ts, scheduled-context.ts, room-controls.ts, skill-auto*.ts, mcp-routing-guard.ts, survey-db.ts, survey-grant.ts, persona.ts, gemini-live.ts, live-auth.ts, sentry-server.ts, etc. API dirs include botforge, bots, rooms, scheduled-tasks, sandbox, subscriptions, survey, tts, voices, video-lectures, workout, pets, moa, live, live-history, live-commit, channels, catalog, skills, mcp, memory, files, tasks, sessions, conversations. mini-services/: edge-tts-engine, selena-live.
- Auth/user management: web routes auth/me, auth/trial-login, auth/logout + lib auth.ts/trial-codes.ts (Google + trial-code login, per task starting point; Google OAuth plugin lives Hermes-side in dashboard_auth/google_oauth; user store in dashboard_auth/selena_users with tokens.py/platform.py). Version route returns NEXT_PUBLIC_APP_BUILD env (not probed over HTTP — read-only SSH scope).
- Database (names/paths/sizes only, NO content read): live file is /opt/selena-web/db/custom.db (652,222,464 bytes, mtime Nov 4 17:49 UTC); /opt/selena-web/selena.db, db/selena.db, /srv/selena-data/selena.db are 0 bytes. prisma/schema.prisma + migrations/ exist; Hermes-side state: /home/selena/.hermes/state.db (+shm/wal), selena_webagent.db, shared-state.db, verification_state.db; sessions dir 633 entries (count only).
- MCP config (names/counts only): /home/selena/.hermes/mcp-catalog.json = list of 323 entries; plugin-catalog.json = dict with 5 top-level keys; /home/selena/.hermes/plugins/ = 363 entries (installed dirs; NOT the same as "enabled" count); gateway cgroup at inspection time had ~20+ MCP child processes (chrome-devtools, duckduckgo, finance, arxiv, airbnb, paper-search, bank-of-canada, news, memory, everything, openstreetmap, markitdown, geolabel, hackernews, fetch, medical-terminologies, academic-research).
- Local skills: /home/selena/.hermes/skills/ = 7,120 entries; Hermes tree skills/ categories: apple, autonomous-ai-agents, creative, devops, email, index-cache, media, note-taking, productivity; /srv/selena-data/selena-skills/ = 3 entries (anthropics_skills, index.json, k-dense-ai). /opt/selena-plugins-home/plugins/ = 363 entries; /srv/selena-data/hermes-plugins/ = 363 entries.
- Local patches/clutter: web src has 0 *.bak files; Hermes tree and ~/.hermes carry many .bak-*/.pre-* files. Web .env (1085B, Oct 17) + selena.env (2055B, Nov 4 16:12 UTC) exist — values NEVER read. ~/.hermes/.env (4799B, Nov 3) + ~20 .env.bak-* — values never read.
- Mobile support: PWA exists (manifest.webmanifest, sw.js, RegisterSW, icons incl. 192/180px, appleWebApp capable) + responsive viewport; only 2 component files use useMediaQuery/isMobile. No desktop wrapper: no electron/tauri/capacitor in package.json.
- UI components: src/components/{chat (empty dir listing), pwa, selena, ui}; selena/ = 14 entries + subdirs chat, library, live, pages, rpc, settings, tasks + app-shell.tsx, conversations-sidebar.tsx, floating-controls.tsx, survey-gate/modal, version-guard.tsx; ui/ = full shadcn set (button, dialog, sidebar, table, tabs, toast, etc.).

## Could not access / not verified
- Upstream latest 785c2e51/v0.22.7 (no fetch — would write; not present in local refs).
- Exact 205-file fork-diff figure (measured 204 vs local origin/main).
- Transient 76f6e7e5145b5f39 string from first batch (unattributed, unreproduced).
- Live HTTP behaviour (version endpoint, WS handshake, login flows, on-screen rendering) — not probed over HTTP in this SSH-only task.
- Gateway :8642/:8644 serving behaviour beyond "no listener" (why gateway run binds only :43035; what :43035 serves) — not determined from read-only inspection.
- What serves mariadbd :3306 for Selena web (if anything); what :3103 live-engine vs selena-live.service mapping is exactly (cwd matches live-engine; service file not read in full).
- MCP "enabled" count vs installed counts; plugin enabled subset; skill enabled subset.
- DB content, user data, session contents (deliberately not read).
- systemctl show property output (returned empty twice — start times taken from systemctl status instead).
- one-gym: excluded per task (only incidentally present in systemd list output).
