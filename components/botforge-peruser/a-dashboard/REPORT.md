# Worker A report — per-user bot-forge, dashboard/Hermes layer (CANDIDATE ONLY)

**Status: BUILT + VERIFIED ON CANDIDATE. NOT deployed. Production untouched.**
No production file, database, or service was changed, restarted, or read
for content. Production was only observed read-only (process list,
listening sockets, PIDs) to confirm it stayed intact afterwards.

## 1. What was built

A single choke-point helper implementing Rank 1 of the design report
(`~/workspace/research_notes/per-user-botforge-isolation-20261104-1102/report.md`):
per-user Hermes roots, routed only through a server-side helper, never
through a shared root or a list filter.

- **Candidate helper (exact path in this deliverable tree):**
  `~/workspace/botforge-peruser-work/a-dashboard/scripts/botforge-user.py`
- **Host test-tree copy (where verification actually ran):**
  `/tmp/botforge-peruser-a/scripts/botforge-user.py`
  (same file; host `/tmp` copy kept for the parent to re-run, local
  workspace copy is the durable deliverable)
- **Golden template (synthetic, zero credentials):**
  `template/default-profile/{config.yaml, SOUL.md, profile.yaml}`
- **Verification suite:** `tests/test-suite.py` (28 checks)
- **Diff:** `botforge-a.diff` (new-file diff of all five files above)

### Contract (unchanged, as specified — worker B calls this shape)

- stdin JSON: `{"op": "create|list|check|update|delete|ask|share|import|hide",
  "bot_id": "...", ...}` plus `"user_root"` — filled in by the WEB
  LAYER from the authenticated session, never from client input.
- stdout JSON: `{"ok": true, "data": ...}` or `{"ok": false, "error": ...}`;
  non-zero exit on failure.
- Bot ids must match `[a-z0-9_-]+` (max 64 chars); `default` is reserved.
- Spawned hermes processes get a CLEAN env containing only a minimal
  `PATH` plus `HERMES_HOME=<user root>`, `HOME=<user root>/home`, and
  `BOTFORGE_OWNER_USER_ID=<opaque id derived from the validated root
  basename>`. Inherited `HERMES_HOME`/`HOME` are deliberately ignored.
- Fail-closed: missing/empty `user_root`, unset users base, or a root
  outside `<users-base>/users/` → non-zero exit, never a fallback to
  `~/.hermes` or any global root.
- Missing vs foreign bots return the identical generic error
  `"not found"` (foreign bots are simply not under the caller's root,
  so no existence oracle exists by construction).
- Credentials: each root gets its own `.env` (0600, key-free at
  provisioning); `auth.json` is created only on that user's own sign-in.
  `share_login.py` and any "copy the root auth" helper across user
  boundaries are BANNED — the ban is written in code comments and there
  is no code path that copies `.env`/`auth.json` between roots. The
  template contains no credentials, and provisioning copies it (never
  symlinks it); symlinked profile dirs/credential files are refused.
- Code bots: `code: true` requires `sandbox="docker"`, probed for real
  (`docker info`); unsandboxed shell Bots are refused, docker Bots on a
  host without working docker are refused — never silently downgraded.
  `check` output surfaces the stored sandbox flag (`terminal.backend`).
- Model-driven creation stays BLOCKED: no create/update-style tool is
  re-enabled inside bot turns; creation goes only through this helper.

## 2. Step 1 recon findings (read-only, host ANOV)

- Host fingerprint check FIRST: `ssh-keygen -lf ~/.ssh/known_hosts`
  returned `SHA256:KT6qxuSIm5eZkmXq/2SkY4IM1O+goROOs+Oj00sgrBQ` —
  **exact match** to the required 43-char fingerprint, so recon proceeded.
  (Key values are never printed in this report; names only.)
- Production dashboard: PID 1405585, `hermes -p default dashboard
  --host 127.0.0.1 --port 8000`, env `HERMES_HOME=/home/selena/.hermes`,
  `HOME=/home/selena`. Production gateway: PID 1433774, `gateway run`,
  same global `HERMES_HOME`, listening on 127.0.0.1:8642.
- Turn path (verified from code, not assumed): Selena web
  (`/opt/selena-web/src/lib/selena/hermes-agent.ts`,
  `SELENA_API_BASE || http://127.0.0.1:8000`) opens a dashboard WS and
  uses `session.create|resume` → `prompt.submit`. Bot-forge tools run
  IN-PROCESS in that dashboard agent (default profile); `tools.py`
  documents that creation runs `forge.py` in a subprocess with a clean
  env, and `forge.py:run()` → `hermes profile create <id> --clone-from
  default` (forge.py lines ~77–85, ~532), then SOUL/config/cron, then a
  per-Bot gateway install (step 7). Existing production Bots:
  `profiles/daqqa/`, `profiles/markting/` under the single global root.
- **:8642 involvement in bot turns: NO (within the evidence).**
  The web `gateway.ts` defines an `hermes` service at
  `http://127.0.0.1:8642`, but a grep of `/opt/selena-web/src` found
  **zero static callers** of that service, while bot turns go through
  the dashboard :8000 WS path above. :8642 is the default-profile
  gateway's `api_server` (port 8642 in the default profile's
  `config.yaml`). The :8642 gateway was NOT modified in any way; the
  new choke point is this separate helper, not a change to it.
  Caveat: "zero static callers" is grep evidence, not a runtime proof
  that nothing ever calls :8642 — worker B should keep that distinction
  if it wires anything near the gateway service.
- Upstream sandbox list in `forge.py`: `local, docker, singularity,
  apptainer`; `share_login.py` refuses symlinked profile dirs (the
  same refusal this helper applies to user roots).

## 3. Design decisions + deviations from the design report

1. **No persistent per-Bot gateway in Phase 1 (explicit deviation).**
   Upstream `forge.py` step 7 installs a per-Bot gateway. This helper
   deliberately does NOT run `gateway install`: a long-lived gateway
   per Bot would be a new always-on actor outside a per-call spawn.
   `create` returns `gateway: "not_installed_phase1_spawn_per_call"`,
   and every spawned process carries `BOTFORGE_OWNER_USER_ID` plus an
   owner manifest (`.botforge-owner.json` per root and per Bot).
   **Phase 2 gap (stated, not hidden):** a per-user gateway process is
   still needed for always-on Bots and scheduled routines; until then
   there are no Bot cron routines on the candidate either.
2. **"ask" is read-only only (honest limit, not a downgrade of
   isolation).** A full LLM `ask_agent` turn needs per-user model
   credentials, which the candidate deliberately does not provision
   and must never copy from production. So `ask` executes a real
   read-only tool under the Bot profile — `hermes -p <bot> cron list`
   with the clean env — and returns its real output. A free-text
   `prompt` is refused with
   `model_turn_unavailable_in_candidate` instead of a fabricated
   answer. Worker B must NOT present `ask` output as a model turn.
3. **"hide" uses a candidate-local marker file**
   (`profiles/<bot>/.botforge-hidden`), excluded from `list` unless
   `include_hidden` is set. This is not upstream forge's `hide_agent`
   semantics; it is internal to this helper, so it cannot leak across
   the helper boundary. Documented here so worker B does not assume
   forge-native hiding.
4. **Extra op `provision`** (beyond the 9 contracted ops) for explicit
   first-use provisioning; `create`/`import` also provision lazily.
   The 9 contracted ops are otherwise unchanged.
5. **Template-copy fallback for `create`:** if the `hermes` CLI binary
   is absent, `create` copies the user's own default profile directory
   (true copy, method reported as `template-copy`). A CLI *failure*
   is NOT papered over — it fails. Isolation is identical either way
   (same root, same perms). On the host candidate the CLI path was
   used (`method: hermes-cli` in all tests).
6. **Owner-id validation** is `[a-z0-9][a-z0-9_-]{7,63}` (no dots, no
   `@`), so a username/email string cannot pass as an opaque id even
   if the web layer ever mis-supplies one; the prefix check under
   `<users-base>/users/` is the primary guard.

## 4. Step 3 verification (evidence, host candidate, test data only)

Test base: `/tmp/bf-test-users` (scratch, removed after the run).
Test users: `user-a-11111111`, `user-b-22222222` (opaque test ids).
Helper run: `BOTFORGE_USERS_BASE=/tmp/bf-test-users python3
/tmp/botforge-peruser-a/tests/test-suite.py` → **28/28 checks PASS**
(full output retained in the parent's tool log; summary per item):

| # | Check | Evidence |
|---|---|---|
| 1 | Provision two user roots | both `ok:true`, roots created |
| 2 | Root 0700 / `.env` 0600, no symlink | `0o700` / `0o600`, `is_symlink=False` |
| 3 | No credential values in provisioned `.env` | comment-only file, no key patterns |
| 4 | No symlinks anywhere under root A | full `rglob` walk, none found |
| 5 | Create bot under A via helper | `ok:true, method: hermes-cli` |
| 6 | B's list shows nothing of A's | B list `[]`, A list `['helper-bot']` |
| 7 | Cross-root ask/delete fail identically to missing-bot | all three errors exactly `"not found"` |
| 8 | Dropped/unset users base fails closed | non-zero, `users base is not configured` |
| 9 | Root outside base refused | `user_root is outside the users base` |
| 10 | Empty root refused | `user_root is required (server-side…)` |
| 11 | Bot turn under A reaches a read-only tool, real result | `cron list` output: `No scheduled jobs in profile 'helper-bot'.` |
| 12 | Model turn refused, not fabricated | `model_turn_unavailable_in_candidate` |
| 13 | Unsandboxed code bot refused | `code/terminal Bots require sandbox='docker'` |
| 14 | Bad bot id (`../evil`) refused | regex error |
| 15 | Reserved `default` refused | reserved error |
| 16 | `check` surfaces sandbox flag | `sandbox: local` |
| 17 | `share` excludes secrets/state | `excluded: [memories, journal, history, .env, auth.json, state.db]` |
| 18 | `hide` removes from list, visible on request | list `[]`, then `['helper-bot']` with `include_hidden` |
| 19 | Same-named bot under B independent | B create ok; B delete leaves A's bot intact (`check` ok) |
| 20 | Cleanup: A's bot deleted, list empty | final list `[]` |

Additional probes (outside the 28, same candidate):
- **Docker bot:** `create docker-bot sandbox=docker code=true` →
  `ok:true, method: hermes-cli`, owner manifest written, and the bot's
  `config.yaml` contains `terminal: backend: docker`. Post-create
  `find … -type l` over both test roots: **no symlinks**. The docker
  bot was then deleted via the helper (`ok:true`).
- **Scratch-port dashboard smoke:** a dashboard was started under
  user A's test root only (`HERMES_HOME=<test root>`, port 18731,
  `--skip-build --no-open`): it printed `HERMES_DASHBOARD_READY
  port=18731` and listened on 127.0.0.1:18731; it was stopped by
  listener PID only (wrapper PID killed, port verified free
  afterwards, no stray test processes). This proves a per-user root
  can serve a dashboard; it does NOT prove a dashboard WS bot turn
  (no model turn was run — see §5).
- **Production intact after all work:** PIDs 1405585 (:8000) and
  1433774 (:8642) still running, both ports still listening.
- **Disk:** host `/` had 6.0G free at start, 5.9G at end — above the
  4GB threshold, so no cache pruning was performed (and none was
  needed). Test roots `/tmp/bf-test-users` and the smoke log were
  removed; the candidate tree `/tmp/botforge-peruser-a/` remains on
  the host for re-runs.

## 5. Still unproven / open (do not present as done)

- **Full LLM bot turn under a user root** — impossible on the
  candidate without per-user model credentials, which were
  deliberately never provisioned or copied. Needs worker B + a
  per-user sign-in/keys flow before any model turn claim.
- **Per-user gateway process and per-Bot cron routines** — Phase 2
  gap (§3.1). No always-on gateway or routine exists on the candidate.
- **Dashboard WS bot turn end-to-end** (web → per-user dashboard →
  bot turn) — only a dashboard-ready + listening smoke test was run.
- **:8642 runtime non-involvement** — grep evidence only (§2 caveat).
- **Worker B integration** (web layer calling this helper with a
  server-side `user_root`, web-DB `(owner_user_id, agent_id)` checks,
  migration plan for existing global-home Bots) — explicitly out of
  worker A's layer; unattributable global-home Bots must stay
  disabled, never exposed, per the design report.

## 6. Exact commands (reproducible)

```sh
# fingerprint gate (must match exactly before any SSH use)
ssh-keygen -lf ~/.ssh/known_hosts
# SSH (explicit key + known_hosts, as in prior host work)
ssh -i /home/user/.ssh/id_ed25519 \
  -o UserKnownHostsFile=/home/user/.ssh/known_hosts \
  -o StrictHostKeyChecking=yes -o BatchMode=yes \
  user@example.com '<read-only recon>'
# candidate verification (on host)
rm -rf /tmp/bf-test-users
BOTFORGE_USERS_BASE=/tmp/bf-test-users \
  python3 /tmp/botforge-peruser-a/tests/test-suite.py
# single helper call shape (worker B)
echo '{"op":"list","user_root":"<users-base>/users/<opaque-id>"}' \
  | BOTFORGE_USERS_BASE=<users-base> \
    python3 /tmp/botforge-peruser-a/scripts/botforge-user.py
```

## 7. Handoff to worker B / parent

- Call the helper exactly as in §1/§6; never pass a client-supplied
  `user_root`, `HERMES_HOME`, or bot path through. The helper ignores
  caller `HERMES_HOME`/`HOME` anyway, but the web layer must still
  resolve the root from the authenticated session + web-DB ownership.
- Do not present `ask` as a model turn, do not promise a per-Bot
  gateway or cron routines (Phase 2), and do not deploy anything
  from this candidate without a separate explicit owner order.
