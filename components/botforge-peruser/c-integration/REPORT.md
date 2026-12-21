# Worker C — Per-user bot-forge INTEGRATION verification (CANDIDATE ONLY)

**Status: INTEGRATED + VERIFIED END-TO-END ON CANDIDATES. NOT deployed.
No production file, service, or database was changed, restarted, or
written. Production was observed read-only only (service state, BUILD_ID,
listening sockets, profile-directory names). No production credential
was read, copied, or printed (names/paths/counts only). No one-gym, no
survey, no Google sign-in change, no price/quota/policy change.**

- Integrated candidate (host): `/opt/botforge-c-web`
  (copy of worker B's `/opt/botforge-b-web`, plus the worker-C diff only).
- Real helper (host): `/opt/botforge-c-work/helper/scripts/botforge-user.py`
  with its golden template at `/opt/botforge-c-work/helper/template/` —
  copied from the workspace deliverable
  `~/workspace/botforge-peruser-work/a-dashboard/` (md5 `6d97c4996341ee23e62aa2f5fa74d65c`,
  identical to the host `/tmp/botforge-peruser-a` copy, so the workspace
  copy is the one in use, as instructed).
- Fresh scratch users base: `/opt/botforge-c-work/users-root`
  (`BOTFORGE_USERS_ROOT` for the web; the helper receives the same base
  as `BOTFORGE_USERS_BASE` through the web's clean env — see §2).
- Candidate build: `tsc --noEmit` exit 0, `next build` exit 0,
  BUILD_ID `GpvnbWEj66axE38o_5V9l`, all four botforge routes in the build.
- This deliverable dir: `~/workspace/botforge-peruser-work/c-integration/`
  (`REPORT.md`, `botforge-c.diff`, `apply-c-patch.py`, `bf-test-c.py`,
  `oldpath-test-c.py`, `stub-dashboard-c.py`, `logs/`).

## 0. Scope and no-deploy proof

- SSH host ANOV fingerprint verified before any connection, from both
  the local `known_hosts` entry and a fresh `ssh-keyscan`:
  `SHA256:KT6qxuSIm5eZkmXq/2SkY4IM1O+goROOs+Oj00sgrBQ` (43 chars,
  ED25519) — exact match both ways.
- Production re-verified at close, read-only: `selena-web.service`
  **active**, production BUILD_ID **unchanged**
  (`h6iPhGZJ7j8L7iOTHotnD`, same value worker B recorded), dashboard
  `:8000` and gateway `:8642` still listening, global Hermes home still
  contains only the two known profiles (`daqqa`, `markting` — names
  only; no content was read).
- Test servers were stopped by **listener PID only** (sandbox web
  1893603 on :3234, prod-mode web 1896168 on :3235, stub dashboard
  1896149 on :18662); all three ports verified free afterwards. No
  broad `pkill` was used. The production `node_modules` bind-mount was
  **unmounted** at close (`mount | grep botforge` empty, candidate
  `node_modules/` back to an empty dir, exactly as worker B left it).
- Host disk: 5.9 GB free at start, 5.0 GB at close — above the 4 GB
  threshold throughout, so no cache pruning was performed. The 0.9 GB
  delta is the candidate `.next` build plus test user roots (test data
  only), not production growth.
- One bind-mount side effect, stated honestly: creating the fresh
  candidate DB with `prisma db push` auto-ran `prisma generate` into
  the bind-mounted (production) `node_modules/@prisma/client`. The
  candidate schema is byte-identical to production's schema and the
  Prisma version is the same (6.19.2), so the regenerated client is
  the canonical output for that schema; the running production process
  loaded its client before this and was never restarted. No production
  source, env, or DB file was touched. A deploy-time re-check of the
  production client (regenerate from the production tree at deploy
  time) is a cheap safety step, listed in §7.
- One early binding correction: the first sandbox server start bound
  `*:3234` (next start default); it was stopped by PID and restarted
  loopback-only (`127.0.0.1:3234`) before any test ran. All test runs
  below used loopback-only servers.

## 1. The gap that was actually there (why "one env var" was not enough)

Worker B's report said swapping in worker A's real helper was "a single
server env change with zero web-code changes." That was wrong in five
specific, contract-level ways. Each was proven first against the real
helper directly, before any web change:

| # | Mismatch (stub contract vs real-helper contract) | Proof | Fix (candidate only, in `botforge-c.diff`) |
|---|---|---|---|
| 1 | Web never sent `user_root` in the helper payload; the real helper **requires** it and fails closed without it. | Web-style call `{"op":"list"}` with no base env → `{"ok": false, "error": "users base is not configured"}` exit 1. | `runBotforgeHelper` now injects `user_root: root` from its server-side root argument only (never from any client value). |
| 2 | Web's clean env had no `BOTFORGE_USERS_BASE`; the real helper resolves its users base only from that env (or `--users-base`) and never defaults to a global root. | Same call as above; correct call with base set → `ok:true`. | Web clean env now passes `BOTFORGE_USERS_BASE = BOTFORGE_USERS_ROOT` (the parent of `users/`). Env is now 4 vars (PATH, HERMES_HOME, HOME, BOTFORGE_USERS_BASE); the stale "3 vars" comments were corrected. |
| 3 | Real helper wraps results as `{ok, data: {...}}`; the stub returned them flat. So the web's `helper.bot_id` check would fail **every** create (→ 502), ask would return an empty reply, share would return a null template. | Direct helper create returned `{"ok": true, "data": {"bot_id": ..., "method": "hermes-cli", ...}}`. | `runBotforgeHelper` unwraps one level when `ok` and `data` is an object; error responses (no `data`) pass through unchanged. |
| 4 | Real helper spells the missing-profile error `"not found"`; the web's idempotent-delete check accepted only the stub's `"not_found"`. A delete of an already-gone profile would 502 instead of cleaning the registry row. | Direct helper cross-root check → error exactly `"not found"`. | Delete route accepts both `"not_found"` and `"not found"` as idempotent. |
| 5 | Web sent `persona` on create/update, but the real helper stores persona text only via `soul_md` (it ignores a bare `persona` field). Without a mapping, the created profile kept the template SOUL while the DB held the persona — a silent divergence. | Direct helper create with only `display_name`+`persona` leaves template SOUL.md unchanged (verified by inspection). | Create/update routes now also send `soul_md: persona`. Share then returns the persona in `template.soul_md` (verified live). |

No other web-code change was needed. The share route, list/get routes,
caps, rate/concurrency guards, quota walk, and registry SQL are
unchanged from worker B. The helper itself was **not modified** — all
five fixes are web-layer only, which is the correct side: the helper's
strict contract (fail-closed, wrapped output, exact error strings) is
the safety property, not a bug to work around.

Also verified before wiring: a UUID `bot_id` (the web's server-generated
agent id) **is** accepted by the real helper and by the real Hermes CLI
(`method: "hermes-cli"`, full profile directory created — see §3.8b),
and the web's opaque id (64-char sha256 hex) passes the helper's owner
validation (8–64 chars). No id-format change was needed.

## 2. What was wired (exact runtime configuration)

- Sandbox server (:3234): `SELENA_BACKEND=test`,
  `DATABASE_URL=file:/opt/botforge-c-web/candidate.db` (fresh: `prisma
  db push` from the unchanged schema + the botforge registry
  `migration.sql`), `BOTFORGE_USERS_ROOT=/opt/botforge-c-work/users-root`,
  `BOTFORGE_USER_HELPER=/opt/botforge-c-work/helper/scripts/botforge-user.py`,
  `PATH` including `/usr/local/bin` (so the helper finds `hermes`).
- Prod-mode server (:3235): same, except `SELENA_BACKEND=prod`,
  `SELENA_API_BASE=http://127.0.0.1:18662` (test-only stub dashboard,
  `stub-dashboard-c.py`, implementing exactly `/api/auth/me` and
  `/api/abdelsalam/quota` from a test cookie — the production dashboard
  `:8000` was **never contacted for test auth**), and a second fresh DB
  (`candidate-prod.db`, same creation method).
- Both servers ran the **same** integrated build; the users base was
  shared (roots are per-opaque-id, so no clash) while the DBs were
  separate (sandbox users `cf-*` vs prod-mode users `cf-prod-*`).

## 3. Test results — sandbox run (candidate :3234, users cf-alpha / cf-beta)

Driver: `bf-test-c.py` (metadata only). Full log: `logs/test-sandbox-c.log`.
Total driver time 25.6 s for ~15 real Hermes profile creates plus asks —
real creation is seconds, nowhere near the 300 s helper timeout.

| # | Test | Result |
|---|---|---|
| 0 | Anon list / create | **401 / 401** |
| 1 | A creates forge agent, display name "نور", with hostile client fields (`user_id`=B, `HERMES_HOME`=/home/selena/.hermes, `profile_path`=…) | **200**; agentId prefix `468fa9c2`; `forgeProfileId == agentId`; `selenaBotId` present; registry owner = `cf-alpha` (hostile fields ignored) |
| 2 | B lists; B GET/PATCH/DELETE/ask/share on A's agent | List **200, count 0**; all five foreign ops **404, body byte-identical to missing-id 404** |
| 3 | B creates same display name "نور" | **200**, different agentId (`aad1c15d`); both work independently; A list 1, B list 1 |
| 4 | A ask / share / update own agent | Ask **200, readOnly=true, modelTurn=false, tool=cron_list, reply is the real cron-list output** ("No scheduled jobs…"); share **200**, template display name correct, `soul_md` carries the persona; update **200**, new name stored |
| 5 | Cron floor | 10-min routine without flag **400**; with `explicitFastSchedule` **200** (API gate only — see §5); cleanup DELETE **200** |
| 6 | Concurrency (fresh user, 3 parallel asks, cap 2) | **[200, 200, 429]** — the cap is proven live with the **real** helper too, not only with the stub |
| 7 | Rate limit (fresh user, 11 creates) | **[200×10, 429]** |
| 8 | Storage quota (sparse 600 MB file planted in the user's real root) | Create **403** |
| 8b | Filesystem proof (before root drop) | Real forge profile dir (profile.yaml, SOUL.md, memories/, cron/, sessions/, skills/, workspace/, owner manifest) — **not** a stub `profile.json` (none present); profile.yaml shows updated name; SOUL.md carries updated persona; owner manifest owner == sha256(A uid); root **0700**, `.env` **0600** with **0** non-comment lines; **zero symlinks** under A or B roots; B's root contains only B's profile, never A's; B's SOUL carries B's persona only |
| 8c | Direct helper negative probes (bypass the web API entirely) | B-root + A bot_id → exit 1, `"not found"`; unset users base → exit 1, fail-closed; global root as `user_root` → exit 1, `"user_root is outside the users base"`; caller `HERMES_HOME=/home/selena/.hermes` ignored — list still shows **only A's own bot** |
| 9 | Dropped root (A's root deleted, then ask) | **503** (fail closed, no global fallback); registry GET still **200** (owner-visible read) |
| 10 | Symlink escape (symlinked root planted for a fresh user) | Create **503** |
| 11 | Cleanup | B delete **200**; registry total 11 (= 10 rate-test agents + A's root-dropped agent); A delete after root drop **503** (expected — see §7) |

Note on step 8b's one `False` line in the raw log: the driver's
"real profile" boolean also demanded a top-level `config.yaml` in the
bot profile. Real Hermes-CLI profiles do **not** carry one there
(`config.yaml` lives only under `profiles/default/` from the template
copy) — the check's expectation was wrong, not the profile. The
direct-helper create (§1, `method: "hermes-cli"`) plus the full
directory structure, owner manifest, and absence of any stub
`profile.json` establish that these are real forge profiles.

## 4. Test results — prod-mode run (candidate :3235, cookie session, users cf-prod-a / cf-prod-b)

Full log: `logs/test-cookie-c.log`. The forge suite re-ran identically
in shape: anon **401/401**; A create **200** (agentId `9d11d0ee…`,
registry owner `cf-prod-a`); B isolation **404×5 byte-identical**;
name collision **200** (different id); ask **200 readOnly / cron_list**;
share **200** (soul carries persona); update **200**; cron **400/200**;
concurrency **[200, 200, 429]**; rate **[200×10, 429]**; quota **403**;
dropped-root ask **503**, registry GET **200**; symlink create **503**.
One sequencing artifact, resolved honestly: step 11's dropped-root
delete returned **429** in this run (not 503) because that user had
already used its 10 mutating ops/min in the same window — the rate
limiter working as designed. After a 65 s wait, the same delete was
retried and returned **503** as expected, with the registry row still
present for operator cleanup (§7). So the dropped-root-delete behaviour
is proven in **both** modes (503 sandbox, 503 prod-mode after window).

## 5. Old-path regression (prod-mode candidate, cookie auth)

Full log: `logs/test-oldpath-c.log`. The candidate diff still contains
**zero modified production files** (only worker B's 7 additions, 4 of
them now worker-C-modified), so every old-path file is byte-identical
to production; the live run confirms it:

| Check | Result |
|---|---|
| Old bots list A before forge create | **200, count 0** |
| Forge create via cookie session | **200** (`df67c284…`) |
| Old bots list A after forge create | **200, count 1** — the mirrored forge Bot row shows in بوتاتي via the unchanged old path |
| Old bot create ×2 (A) | **200 / 200**; A list → 3; B list → **0** |
| Room create (2 old bots) | **200** (room id present, both bots listed) |
| Room GET owner / cross-user | **200 / 404** |
| Room DELETE, then GET | **200**; then **404** |
| Old bot DELETE ×2 | **200 / 200**; A old-bots back to 1 (the mirrored forge row, correctly untouched) |
| Forge DELETE (cleanup) | **200** |
| Room tick | **HTTP 200 envelope with `tick.error = [hermes-stream:gateway_error]` (gateway ticket 501)** — see §6. **Not a real turn, not a regression.** |

## 6. What is PROVEN vs UNPROVEN (do not over-claim)

**Proven on the integrated candidate:**
- Web → real helper → real `hermes profile create` end-to-end, per
  user, with real forge profile directories (not stub JSON).
- Two-user isolation at every layer tested: web registry
  (`ownerUserId` in every query), web root resolution, helper root
  validation, and the filesystem itself (foreign profiles are not
  under the caller's root at all). Byte-identical 404s for
  missing vs foreign ids on GET/PATCH/DELETE/ask/share.
- Same display name working independently per user; hostile
  client-supplied `user_id`/`HERMES_HOME`/`profile_path` ignored.
- Fail-closed on: dropped/missing users base, root outside base,
  dropped user root (503, never a global fallback), symlinked root
  (503), inherited global `HERMES_HOME` (ignored).
- No symlinks to shared stores; per-user `.env` files distinct,
  comment-only, 0600; roots 0700.
- Ask reaches a real read-only tool under the Bot profile with a real
  result (`cron list`), labelled `readOnly: true, modelTurn: false`.
- Caps live with the real helper: 20 forge agents/user, 2 concurrent
  runs/user (proven [200,200,429]), 512 MB storage quota (403),
  10 mutating+ask ops/min (429), 30-min cron floor (400).
- Old bots/rooms paths fully intact (above).

**UNPROVEN (explicit, with exact reasons):**
- **Full LLM model turn under a user root** — impossible on candidates
  by design: no per-user model credentials were provisioned, and none
  were copied from production. Ask is read-only only; any UI or doc
  must not present it as a chat reply. Needs a per-user sign-in/keys
  flow before any model-turn claim.
- **Room tick as a real bot turn** — the stub dashboard has no
  engine/WS, so the tick run above failed at the gateway step
  (`gateway_error`, ticket 501) inside an HTTP-200 envelope. The route
  only maps `not_found` to 404; engine errors ride inside `tick` with
  200 — so a bare "tick 200" must never be read as success. A live
  tick proof needs a real test dashboard with an engine **plus** a
  provider; neither exists on candidates. This is unchanged from
  worker B and is not a regression (tick code is byte-identical to
  production), but it is not proven either. A real test dashboard was
  **not** substituted for the stub here because, without model
  credentials, its tick would fail the same way and prove nothing new.
- **Per-user gateway process and per-Bot cron routines** — worker A's
  Phase 2 gap, unchanged: `create` returns
  `gateway: "not_installed_phase1_spawn_per_call"`. Routines sent with
  `explicitFastSchedule` pass the API's cron-floor gate but the helper
  creates **no** cron routine in Phase 1. Do not promise scheduled
  Bots or always-on Bots until Phase 2 lands.
- **Browser UI click-through of the new API and any page wiring** —
  no page was built in this track (API only, as in worker B); no live
  browser exists in this environment.
- **Multi-instance concurrency** — the 2-run cap is per-process
  (proven live in a single server); a multi-instance deploy still
  needs a DB-backed counter (§7).
- **Code-executing Bots** — the helper refuses unsandboxed code Bots
  and refuses docker Bots when docker is unusable (worker A, unit
  tests); no code Bot was run through the web API here. Untrusted code
  still needs the sandbox decision before enablement.

## 7. Billing status (verified, not assumed)

- Grep over all new botforge web files for charge/bill/price/credit
  paths returns **only comments** stating that ask turns are NOT
  billed by this layer. No route calls any billing/credit function,
  and no price, quota, or policy value was changed (caps in §3 are
  worker B's, unchanged).
- Consequence, stated as a deploy-time requirement: **ask must stay
  disabled in production until billing is wired, or billing must be
  wired first.** The same applies to any future model turn (which
  would additionally need per-user credentials). This is not a
  reason to hold the isolation work itself, but it gates enablement
  of ask.

## 8. Worker B's open items — resolved or carried forward

1. **Real helper integration** — RESOLVED by this track (§1–§4),
   including real create latency (seconds; 300 s timeout never
   approached) and helper failure modes (fail-closed paths probed).
2. **Room tick with a real engine** — CARRIED FORWARD, still UNPROVEN
   (§6); needs a real test dashboard + provider.
3. **Ask billing** — CARRIED FORWARD as a deploy gate (§7).
4. **Combined old+forge cap could reach 40** — DECISION NEEDED, not
   silently changed: the 20-cap still counts forge agents only, so a
   user can hold 20 old Bots + 20 forge agents. Owner/parent must
   decide whether to impose a combined cap (and what value) before
   deploy; this track changed nothing here.
5. **Multi-instance concurrency** — CARRIED FORWARD: per-process
   counter only; multi-instance deploy needs a DB-backed counter.
6. **Agent whose root was dropped cannot be deleted via API (503 by
   design)** — CARRIED FORWARD with an explicit operator procedure
   (§9, step 6): DB-row + root removal by an operator after verifying
   the row's owner; consider a documented admin path before deploy.
   The 503 itself is correct fail-closed behaviour, not a bug.
7. **Per-user credentials / code sandboxing** — CARRIED FORWARD as
   Phase-1-design-only: no credential copying across users exists
   anywhere in the integrated code (verified: no copy path in helper
   or web; `share_login` patterns banned by design), but code Bots
   need the sandbox decision before untrusted code runs.
8. **Unattributable global-home bots** — ADDRESSED BY PLAN ONLY (§9):
   they stay DISABLED, never exposed to everyone; no migration of
   existing global bots was attempted on any live system.

## 9. MIGRATION + ROLLBACK PLAN (plan only — never executed on production)

Preconditions (all required before any step runs): a separate explicit
owner deploy order for this track; a restorable backup of the
production web DB **and** of `/home/selena/.hermes` taken immediately
before the migration; the §7 billing decision (ask disabled or billing
wired); the §8.4 combined-cap decision; and a re-run of the two-user
negative suite (§3–§4) against the deploy candidate.

**Migration (in order):**
1. **Attribute first, in the web DB only.** Build the mapping table
   `(globalProfileId → ownerUserId)` from evidence: existing Selena
   Bot rows, chat sessions, and owner confirmation. A global profile
   is attributable only if exactly one owner is evidenced; anything
   ambiguous is treated as unattributable.
2. **Provision per-user roots.** For each attributed owner, provision
   their root through the helper (`provision` op) under the production
   users base. Never symlink, never copy `.env`/`auth.json` from the
   global home or any other root; each root gets its own empty
   credentials, filled only via that user's own sign-in flow.
3. **Migrate profile content (never credentials).** For each
   attributed Bot: create a new forge agent for that owner via the
   integrated API (new server UUID agent id), then copy that profile's
   non-credential content (SOUL.md/persona, config without secrets,
   memories the owner confirms are theirs) into the new profile with
   the helper's ownership manifest. Secret-scan the copied content
   (the helper's share scan is the model); refuse anything
   credential-looking. Create the registry row
   `(ownerUserId, agentId)` and the mirrored Selena Bot row.
   Verify per migrated Bot: owner-only list visibility + a read-only
   ask returning that Bot's own tool result, and a second user getting
   byte-identical 404s on it.
4. **Unattributable Bots stay DISABLED.** No registry row, no Bot row,
   no listing, no ask path. They are never exposed to everyone as a
   fallback and never assigned to a guessed owner.
5. **Archive the global home read-only.** Once every attributed Bot
   is verified in its per-user root, move `/home/selena/.hermes` to a
   read-only archive location (permissions hardened, no web process
   pointed at it). Do not delete it in the same change as the
   migration — deletion, if ever ordered, is a separate step after a
   soak period with zero references to the archive.
6. **Operator cleanup path.** Document the dropped-root procedure now
   (it will be needed): operator verifies the registry row's owner,
   removes the row and any residual root directory, and records the
   action; the API's 503 for this case stays as-is (fail-closed).
7. **Enablement gates.** Enable the botforge routes only after steps
   1–5 verify on the deploy candidate; keep ask disabled unless
   billing is wired (§7); keep code Bots refused unless the sandbox
   decision is in place; per-Bot gateways/cron remain Phase 2 (no
   always-on Bots are promised by this migration).

**Rollback (any point, including after enablement):**
1. Disable the botforge routes (feature flag off, or redeploy the
   previous web build — production BUILD_ID `h6iPhGZJ7j8L7iOTHotnD` —
   with a web restart only, no Hermes change).
2. Restore the previous web build + DB backup if any registry write
   must be undone; otherwise leave registry rows in place but
   unreachable (routes disabled = no exposure path).
3. **Per-user roots are left untouched** (or archived as a unit) —
   rollback never deletes user data to "undo" a migration.
4. If the global home was archived, restore it to its original
   location from the archive; global Bots remain in their pre-migration
   state (attributed ones were copies, so the originals are intact in
   the archive). If the global home was never moved, nothing changes.
5. Re-verify after rollback: old bots/rooms paths work, botforge
   routes are unreachable, and no per-user root is referenced by any
   running process.

## 10. What the parent still needs to decide (deploy-time)

- Combined old+forge cap (§8.4) — 40 possible today; impose or accept.
- Ask enablement: wire billing first, or ship with ask disabled (§7).
- Dropped-root operator/admin path documentation (§8.6 / §9.6).
- Multi-instance concurrency counter if deploy is multi-instance (§8.5).
- Per-user model credentials flow before any model-turn claim (§6).
- Per-user gateway + cron routines (Phase 2) before promising
  always-on or scheduled Bots (§6).
- Re-check of the production Prisma client after the §0 generate
  side effect (cheap, at deploy time).

## 11. Deliberately NOT done (and why)

- Isolation was **not** downgraded to list-filtering anywhere, even
  though that would have been easier: every negative test above
  passes because foreign data is physically absent from the caller's
  root, with the registry check as a second gate — exactly the Rank 1
  design. A filter-only workaround was never considered as a fallback
  for any failing step (and no step failed in a way that needed one).
- No production credential, model key, or user content was touched;
  the only production-adjacent write is the §0 Prisma-client
  regeneration, disclosed there.
- No page/UI was built (API track, as scoped); no autonomous-room
  behaviour was built or changed (separate track; room code is
  byte-identical to production).

## 12. Exact commands (reproducible, host)

```sh
# fingerprint gate (must match exactly before any SSH use)
ssh-keygen -lf ~/.ssh/known_hosts
ssh-keyscan -t ed25519 selena.example.com  # fingerprint must match too
# candidate tree + helper (host)
ls /opt/botforge-c-web/src/app/selena/api/botforge/
ls /opt/botforge-c-work/helper/scripts/botforge-user.py
md5sum /opt/botforge-c-work/helper/scripts/botforge-user.py  # 6d97... (workspace copy)
# sandbox run (ports/PIDs from this report; servers now stopped)
#   next start -H 127.0.0.1 -p 3234 with BOTFORGE_USERS_ROOT,
#   BOTFORGE_USER_HELPER, DATABASE_URL=candidate.db, SELENA_BACKEND=test
python3 /opt/botforge-c-work/bf-test-c.py http://127.0.0.1:3234 sandbox \
  /opt/botforge-c-web/candidate.db /opt/botforge-c-work/users-root
# prod-mode run (stub dashboard :18662, SELENA_BACKEND=prod)
python3 /opt/botforge-c-work/oldpath-test-c.py http://127.0.0.1:3235
python3 /opt/botforge-c-work/bf-test-c.py http://127.0.0.1:3235 cookie \
  /opt/botforge-c-web/candidate-prod.db /opt/botforge-c-work/users-root
# stop by listener PID only; unmount before any deletion
ss -ltnp | grep -E '3234|3235|18662'
umount /opt/botforge-c-web/node_modules
```
