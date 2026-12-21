# Worker B — Per-user bot-forge WEB LAYER (candidate only)

**Status: BUILT + VERIFIED on candidates. NOT deployed. No production
file, service, or database was touched at any point.**

- Candidate source (preserved on host): `/opt/botforge-b-web`
  (source copy of `/opt/selena-web`; its `node_modules/` is an empty
  dir now — a rebuild needs the production bind-mount restored first).
- Host evidence/logs: `/opt/botforge-b-work/` (drivers, logs, diff).
- This deliverable dir: `~/workspace/botforge-peruser-work/b-web/`
  (`botforge-b.diff`, this report, and md5-identical copies of every
  new file — verified, see §8).

## 0. Scope and no-deploy proof

- Owner order executed: **build on candidate only**. Deploy needs a
  separate explicit order (not given, not assumed).
- SSH host ANOV fingerprint verified before any connection, from both
  the local `known_hosts` entry and a fresh `ssh-keyscan`:
  `SHA256:KT6qxuSIm5eZkmXq/2SkY4IM1O+goROOs+Oj00sgrBQ` (43 chars,
  ED25519) — exact match. No key/secret value is printed anywhere
  in this report, the diff, or the logs (names/paths/counts only).
- Production re-verified at close, read-only: `selena-web.service`
  **active**, production BUILD_ID **unchanged**
  (`h6iPhGZJ7j8L7iOTHotnD`), production web PID **unchanged**
  (1610667), production `next.config.ts` md5 identical to the
  candidate's restored copy (`ca4d1d8bd98b682fddda71a5a2fb4521`).
  No production service was restarted; no production file or DB row
  was written. Test servers were stopped by **listener PID only**
  (web 1886502 → 1887811, stub dashboard 1887808 → 1888114); no
  broad `pkill` was used. The production bind-mount was **unmounted
  before any deletion** (`mount | grep botforge` empty at close).
- No survey, no one-gym, no prices/quotas/policies changed — **except
  the new per-user bot-forge caps in §3, which are the authorised
  subject of this track and are stated exactly there**.
- The existing bot-turn text fencing in `src/lib/selena/hermes-context.ts`
  is **UNCHANGED**: read-only `list_agents`/`check_agents`/`check_install`
  allowed in text; `create_agent`/`update_agent`/`copy_agent`/`share_agent`/
  `import_agent`/`hide_agent`/`delete_agent`/`teach_agent`/`create_team`/
  `ask_agent` remain forbidden there. Model-driven creation stays
  BLOCKED. Only explicit user-initiated calls to the new choke-point
  API below create forge state.

## 1. Recon (read-only, production source)

| Item | Verified finding |
|---|---|
| Auth | Web mints no sessions: it forwards browser cookies to the dashboard (`SELENA_API_BASE`, :8000) `/api/auth/me`; `userId` = that session's `user_id` verbatim (`src/lib/selena/auth.ts`, `resolveUser`). Quota fetch (`/api/abdelsalam/quota`) is optional. Prod fail-closed: `NODE_ENV=production` without `SELENA_BACKEND=prod` ⇒ unauthenticated, never DEV. |
| Existing bot cap | `src/lib/selena/bots-room.ts`: `MAX_BOTS_PER_USER = 20`, `MAX_ROOM_BOTS = 6`, `MAX_ROOM_ROUNDS = 20`. Ownership denial is always the identical 404 body (`غير موجود`), never 403. |
| Bot schema | `prisma/schema.prisma` `model Bot`: `id, userId (owner), name, persona, avatar, chatSessionId?, createdAt, updatedAt`, index on `(userId, createdAt)`. `prisma db push` was **never run** anywhere. |
| Bots/rooms routes | `src/app/selena/api/bots[/[botId][/chat]]`, `rooms[/[roomId][/message|tick|pause|resume|stop|cancel]]` — all present including the 2026-11-04 delete fix (in-app card + room DELETE). |
| Helper (worker A) | **Not found on the host at build time**: no `scripts/botforge-user.py` under `/home/selena/.hermes` or the Hermes tree (searched). See §5 for the consequence and the swap-in path. |
| Host disk | 6.0 GB free at build start (above the 4 GB threshold), 5.9 GB at close — no cache pruning was needed. |

## 2. What was built (additive only — zero modified files)

`diff -rq` (production vs candidate, build/env/DB artefacts excluded)
shows **only additions**; the full content diff is `botforge-b.diff`
(886 lines, `diff -ruN`). No existing route, lib, schema, config,
page, price, or policy file was modified.

| New file (candidate path) | Purpose |
|---|---|
| `src/lib/selena/botforge.ts` | Caps, opaque-id mapping, root resolution/provisioning, storage walk, registry (raw SQL), rate/concurrency guards, clean-env helper spawn. |
| `src/app/selena/api/botforge/route.ts` | `GET` list (owner only) · `POST` create. |
| `src/app/selena/api/botforge/[agentId]/route.ts` | `GET` · `PATCH` update · `DELETE`. |
| `src/app/selena/api/botforge/[agentId]/ask/route.ts` | `POST` ask (explicit turn, via helper only). |
| `src/app/selena/api/botforge/[agentId]/share/route.ts` | `POST` share = export a readable template (name + persona only). Cross-user delivery is **not** built. |
| `prisma/migrations/20261104_botforge_registry/migration.sql` | Registry DDL (raw SQL, idempotent `IF NOT EXISTS`). |
| `scripts/botforge-user-stub.py` | **Candidate-only contract stub** for worker A's helper (§5). Deliberately NOT named `botforge-user.py`, so it can never be mistaken for the real helper. |

### Choke-point rules (every route, no exceptions)

1. Authenticate via the existing session auth (§6): prod = dashboard
   session; candidate/sandbox = the existing `x-selena-user` sandbox
   identity **header, required** — the `DEV_USER` fallback that
   `resolveUser` would otherwise return is never trusted here, so a
   header-less candidate request is 401 even though the old routes
   would see DEV in sandbox mode.
2. Resolve the opaque user id **server-side** from the session only.
   `user_id`, `HERMES_HOME`, and `profile_path` sent by a client are
   **never read** (not even parsed into variables). A hostile-fields
   create was tested live and still landed under the session user (§7).
3. Map to the root server-side: `root = <BOTFORGE_USERS_ROOT>/users/<opaqueId>`
   where `BOTFORGE_USERS_ROOT` comes from **server env only**.
4. For bot-scoped ops, check `(ownerUserId, agentId)` in the registry
   (`WHERE agentId = ? AND ownerUserId = ?`); missing vs foreign ⇒
   **identical 404** (same body as a nonexistent id, verified byte-equal
   in tests).
5. Enforce quotas (§3), then spawn the helper with a **clean env**
   (§5). No route calls any forge tool, Hermes CLI, or profile path
   directly.

## 3. Exact implemented caps (the only new quota/policy values)

| Cap | Value | Notes |
|---|---|---|
| `BOTFORGE_MAX_BOTS_PER_USER` | **20** | Counts `BotForgeAgent` rows per user; matches existing `MAX_BOTS_PER_USER = 20`. |
| `BOTFORGE_MAX_CONCURRENT_RUNS` | **2 per user** | Per-process counter (single standalone server). A multi-instance deploy needs a DB counter — open item (§9). |
| `BOTFORGE_STORAGE_QUOTA_MB` | **512 MB per user root** | Recursive size walk (stat sizes, symlinks never followed, early stop past quota). Create/update/ask refused with 403 past quota. |
| `BOTFORGE_RATE_LIMIT_PER_MIN` | **10 ops/min/user** | Mutating + ask ops only (create/update/delete/ask/share). Reads (list/get) are exempt — they are cheap registry queries; the gated surface is writes and spawns. 429 with real `Retry-After`. |
| `BOTFORGE_CRON_MIN_MINUTES` | **30 min floor** | Routines faster than 30 min are 400 unless `explicitFastSchedule: true` is sent (bot-forge's own rule, kept, enforced at the API and again in the helper). |
| Helper timeout | 300 s | Real forge creation is slow (minutes per the design report); the timeout must not be tightened without measuring real creation time. |

**Combined-cap caveat (explicit):** the 20-cap counts forge agents
only. A user could hold 20 old Selena Bots + 20 forge agents (40
total) because the old and new stores are separate. A combined cap
was NOT imposed unilaterally — it needs a parent/owner decision.

## 4. Registry schema + mapping (raw SQL only)

```sql
CREATE TABLE IF NOT EXISTS BotForgeAgent (
  agentId        TEXT PRIMARY KEY,   -- server UUID, == helper bot_id == forgeProfileId
  ownerUserId    TEXT NOT NULL,      -- dashboard session user_id verbatim
  selenaBotId    TEXT,               -- mirrored Selena Bot row id (بوتاتي)
  displayName    TEXT NOT NULL,      -- may repeat across users
  persona        TEXT NOT NULL,
  forgeProfileId TEXT NOT NULL,
  createdAt      TEXT NOT NULL,      -- ISO strings (no BigInt/JSON problem)
  updatedAt      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS BotForgeAgent_ownerUserId_idx ON BotForgeAgent (ownerUserId);
CREATE INDEX IF NOT EXISTS BotForgeAgent_ownerUserId_createdAt_idx ON BotForgeAgent (ownerUserId, createdAt);
```

Accessed only via Prisma `$queryRaw`/`$executeRaw` with parameterised
`Prisma.sql` — **no Prisma model, no schema change, no `db push`**.

**Mapping implemented (exact):**

```
session user_id (uid)
  └─ opaqueId = sha256(uid) hex (directory name only; reveals nothing)
       └─ root = <BOTFORGE_USERS_ROOT>/users/<opaqueId>/   (0700, home/ 0700)
            └─ helper profile: <root>/profiles/<agentId>/  (agentId = server UUID)
  └─ BotForgeAgent row: (ownerUserId=uid, agentId, forgeProfileId=agentId,
                         selenaBotId=<new Bot row id>)
       └─ Bot row: { userId: uid, name: displayName, persona, avatar: "🤖" }
            → shows in بوتاتي via the UNCHANGED old /selena/api/bots path
```

Create order (all-or-nothing, no claimed-but-missing bot): helper
profile first → Bot row → registry row. Any DB failure rolls the
helper profile back (best effort) and returns 502. Delete order:
helper delete first (`not_found` inside the owner's own root is
treated as idempotent) → Bot row (re-checked `bot.userId === uid`)
→ registry row. Internal identity is always `(ownerUserId, agentId)`;
display names are never used as keys.

**Fail-closed cases:** unauthenticated ⇒ 401; `BOTFORGE_USERS_ROOT`
missing, root escaping the users tree, or root being a symlink ⇒
503; existing agent whose root is missing ⇒ 503 (never silent
re-provision, never any shared/global root). Registry list/get does
not require the root (registry is authoritative for reads); every
forge-state op does.

## 5. Helper invocation path (and the worker-A gap)

Contract (unchanged from the brief; the web layer does not vary it):

```
helper path:  server env BOTFORGE_USER_HELPER only (never a request value,
              never a client-supplied path; missing ⇒ every op 502/503 fail-closed)
stdin:        one JSON object, e.g. {"op": "create", "bot_id": "<agentId>",
              "display_name": ..., "persona": ..., "routines": [...],
              "explicit_fast_schedule": false}
stdout:       exactly one JSON object {"ok": true, ...} / {"ok": false, "error": ...}
clean env:    PATH + HERMES_HOME=<user root> + HOME=<user root>/home ONLY
              (nothing from the web process leaks in; the web layer also
              prefix-checks the root against BOTFORGE_USERS_ROOT, and the
              helper must prefix-check its own root and fail closed)
```

**Worker A's helper was not on the host**, so the candidate was
verified with `scripts/botforge-user-stub.py` — a clearly labelled
**contract stub**, not a forge implementation: it enforces the same
root-shape checks (absolute, no `..`, parent dir `users`, not the
global `/home/selena/.hermes`, not a symlink, `HOME == root/home`,
never prints env values), writes only
`<root>/profiles/<bot_id>/profile.json` (display name + persona),
sleeps 2 s on `ask` (so the concurrency cap is provable live), and
returns share templates with name + persona only (no history/keys).
**Swapping in worker A's real helper is a single server env change**
(`BOTFORGE_USER_HELPER=<real path>`) with zero web-code changes —
but real forge profile creation, real model ask, gateway install,
and per-user credentials/sandboxing are **NOT proven by this track**
(§9). The web layer's isolation (root separation + registry checks)
does not depend on the stub: it holds for any helper that honours
the clean-env contract, and it was never downgraded to list-filtering.

## 6. Auth paths tested

- **Sandbox candidate** (`SELENA_BACKEND=test`, port 3233):
  identity = `x-selena-user` header, required; header-less = 401.
  (The old bots/rooms routes return 401 for everyone in this mode by
  the pre-existing prod-fail-closed rule — that is base behaviour,
  not a regression; see §7 cookie run for old-path proof.)
- **Prod-mode candidate** (`SELENA_BACKEND=prod`, port 3233,
  `SELENA_API_BASE` = a test-only stub dashboard on :18661 written
  for this track, implementing exactly `/api/auth/me` and
  `/api/abdelsalam/quota` from a test cookie; **the production
  dashboard :8000 was never contacted for test auth**): identity =
  dashboard-style session cookie → `user_id` verbatim, exactly as
  production auth works. Anon = 401, unknown cookie = 401.

## 7. Test results (evidence, not claims)

Driver: `bf-test.py` (metadata only — statuses, counts, id prefixes,
booleans; no message/persona content). Two full runs, each in a fresh
rate window and each passing end-to-end; the cleanest single run is
sandbox run 3 (below). Runs 1–2 surfaced two **driver** bugs, fixed
before run 3 and reported honestly here: (a) runs 1–2 computed the
user root with a doubled `users/` segment, so the quota plant and the
root-drop landed in a spurious directory (product behaviour in those
steps was correct for the wrong path); (b) run 2 started inside run
1's 60 s rate window, so several steps legitimately returned 429.
Run 3 (after a 75 s wait, fixed paths) proves every step in one pass.

### Sandbox run 3 (candidate :3233, users bf-alpha / bf-beta)

| # | Test | Result |
|---|---|---|
| 0 | Anon list / create | **401 / 401** |
| 1 | A creates forge agent, display name "نور", with hostile client fields (`user_id`=B, `HERMES_HOME`=/home/selena/.hermes, `profile_path`=…) | **200**; agentId prefix `72ae6573`; `forgeProfileId == agentId`; `selenaBotId` present; registry owner = `bf-alpha` (hostile fields ignored) |
| 2 | B lists; B GET/PATCH/DELETE/ask/share on A's agent | List **200, count = B's own only** (2 prior B agents); all five foreign ops **404, body byte-identical to missing-id 404** |
| 3 | B creates same display name "نور" | **200**, different agentId (`8ceda569`); both work independently; A list 3, B list 3 (cumulative across runs — counts are per-owner, never mixed) |
| 4 | A ask / share / update own agent | Ask **200**, reply names the bot's display name; share **200**, template display name correct; update **200**, new name stored |
| 5 | Cron floor | 10-min routine without flag **400**; with `explicitFastSchedule` **200**; cleanup DELETE **200** |
| 6 | Concurrency (fresh user, stub ask sleeps 2 s, cap 2) | 3 parallel asks → **[200, 200, 429]** |
| 7 | Rate limit (fresh user, 11 creates) | **[200×10, 429]** |
| 8 | Storage quota (sparse 600 MB file planted in the user's real root) | Create **403** (quota enforced) |
| 9 | Dropped root (A's root deleted, then ask) | **503** (fail closed, no global fallback); registry GET still **200** (owner-visible read) |
| 10 | Symlink escape (symlinked root planted for a fresh user) | Create **503** |
| 11 | Cleanup | B delete **200**; A delete after root drop **503** (expected — see residual §9) |

### Prod-mode (cookie) run (candidate :3233, stub dashboard :18661, fresh DB)

Full driver pass, identical shape: anon **401**; A (bf-prod-a) create
**200** (agentId `cdaab3c2`); B isolation **404×5 identical**; name
collision **200** (different id); ask/share/update **200**; cron
**400/200**; concurrency **[200, 200, 429]**; rate **[200×10, 429]**;
quota **403**; dropped-root ask **503**; symlink create **503**.
Direct DB check on the prod-mode DB confirmed: `bf-prod-a|1` forge
agent (`cdaab3c2…`, `selenaBotId 910d84a0…`), `bf-rate|10`.

### Old bots/rooms regression (prod-mode candidate, cookie auth)

| Check | Result |
|---|---|
| Old bots list (A) after forge create | **200, count 1** — the mirrored forge Bot row shows in بوتاتي via the unchanged old path |
| Old bot create ×2 (A) | **200 / 200**; A list → 3 (mirrored + 2); B list → **0** |
| Room create (2 old bots) | **200** (`RegRoom`, both bots listed) |
| Room GET owner / cross-user | **200 / 404** |
| Room DELETE, then GET | **200** (`{ok:true}`); then **404** |
| Old bot DELETE ×2 | **200 / 200**; A old-bots back to 1 (the mirrored forge row, correctly untouched) |
| Room tick | **500 on this candidate** — the stub dashboard has no engine/WS, so a tick cannot run here. **This is not a regression from this track**: the diff contains zero modified files, so every room/engine file is byte-identical to production; tick behaviour is therefore identical to the base candidate. A live tick proof needs a real test dashboard + provider (§9). No autonomous-room behaviour was built or changed here (separate track). |

### Build evidence

- `tsc --noEmit`: **exit 0** (one real fix during the run: Node's
  `ProcessEnv` type demanded `NODE_ENV` in the clean env — fixed with
  a cast only; at runtime the helper env is exactly the 3 contract vars).
- `next build`: **exit 0**, zero `Failed`/`Error` lines, candidate
  BUILD_ID `1hGXOsQDnythiICFQwo0m`. All four botforge routes appear
  in the build output (`/selena/api/botforge`, `[agentId]`, `ask`,
  `share`).
- Build dances (proven pattern, both restored byte-identical):
  Turbopack root pin temporarily pointed at the candidate for the
  build only (the pinned `/opt/selena-web` root panics Turbopack on a
  foreign tree), then restored — md5 `ca4d1d8b…` before and after,
  identical to production's. The 4 `mini-services/edge-tts-engine/venv`
  symlinks (which Turbopack rejects as pointing out of the root) were
  moved out for the build only and restored (same inodes/targets).
  **Neither dance changed any shipped file**: the final diff has
  zero modified files. Disk was never under 4 GB, so no pruning.

## 8. Deliverable file identity

Local copies below are md5-identical to the host candidate files:

| File | md5 (local = candidate) |
|---|---|
| `lib/botforge.ts` | 7495f4190f68dbb6b2e3fe2a25c36375 |
| `routes/route-list-create.ts` → `src/app/selena/api/botforge/route.ts` | 5182d18bcf2942b42a83625cfe676bf7 |
| `routes/route-agent.ts` → `.../botforge/[agentId]/route.ts` | 982a0eaeefa7276af81c51a19efa1323 |
| `routes/route-ask.ts` → `.../botforge/[agentId]/ask/route.ts` | 92d7485fafa7a0f8dc15b485ce2a4d90 |
| `routes/route-share.ts` → `.../botforge/[agentId]/share/route.ts` | a5308d1f0524898f456de5c78020ee4d |
| `scripts/botforge-user-stub.py` | 8e8e846acc956a0def3d92cac0679b5c |
| `scripts/botforge-registry-migration.sql` | 3878ca767e88aa252fb4775b07efc963 |

Also in this dir: `bf-test.py` (driver), `stub-dashboard.py`
(prod-mode stub auth used above). Host candidate source preserved at
`/opt/botforge-b-web` (no `.next`, no test DB, empty `node_modules/`
after unmount); host logs at `/opt/botforge-b-work/`.

## 9. Still unproven / open (do not present as done)

1. **Real worker-A helper integration**: real `botforge-user.py`
   profile creation, gateway install, model ask, and its own
   prefix-check were never exercised (helper absent). Swap-in is one
   env var, but a full re-test with the real helper is mandatory
   before any deploy, including: real create latency (timeout 300 s
   assumption), real ask cost/latency, and helper failure modes.
2. **Room tick with a real engine**: 500 on the engine-less stub
   candidate (expected); needs a real test dashboard + provider.
   Also unproven: browser UI click-through of the new API (no live
   browser in this track) and any page wiring — the API is built, no
   page was added (pages were out of this track's scope).
3. **Ask billing**: botforge ask turns are NOT billed by this layer
   (no price/policy change authorised). Billing must be wired before
   any production enablement of ask, or ask stays disabled.
4. **Combined bot cap**: 20 forge + 20 old Bots possible (§3) —
   needs a parent/owner decision, not a silent change.
5. **Multi-instance concurrency**: the 2-run cap is per-process;
   a multi-instance deploy needs a DB-backed counter.
6. **Dropped-root delete residual**: an agent whose root was dropped
   cannot be deleted via the API (503 by design — the helper state
   cannot be verified). Operator cleanup is a DB-row + root removal;
   consider a documented admin path for this case before deploy.
7. **Per-user credentials / code sandboxing**: Phase-1 design only.
   No credential copying across users is built (and `share_login`
   patterns are banned by design), but code-executing Bots still need
   worker A's sandbox decision (`sandbox="docker"` or Phase-2 cells)
   before untrusted code runs.
8. **Unattributable global-home bots**: out of scope for this layer;
   per the design, they stay disabled, never exposed to everyone.
   No migration of existing global bots was attempted.
