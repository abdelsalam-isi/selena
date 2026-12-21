# G3a — REPORT: Connector framework + connected services (function 13)

**Group:** G3a (Selena bot functions program, owner order 2026-11-11 ~02:36 EET).
**Status:** CANDIDATE ONLY — built on a separate copy, nothing live, no
deploys, no restarts, no live writes. An independent reviewer verifies
after this report; **no PASS is claimed here**.
**Scope source:** `~/workspace/selena-bot-functions-20261111/MAPPING.md`
(function 13, MISSING). **Build dir:**
`~/workspace/selena-bot-functions-20261111/groups/g3a-connectors/`.

## 1. What was built

### (a) Hermes connector framework

| File | What it is |
|---|---|
| `candidate/hermes/tools/connectors/base.py` | Shared interface: `ConnectorContext` (one user per call, fail-closed `validate_user_id`), `BaseConnector` (connect/401-refresh-once/retry, `_check` error mapping incl. GitHub-403 rate limits and 403/429 `Retry-After` secondary limits, write-guard hook, surrogate-leak refusal in body **and** URL), `GoogleApiConnector` (vault refresh flow, access token in memory only), `GitHubApiConnector` (vault token, `X-GitHub-Api-Version: 2022-11-28`), `refresh_google_access_token()` (boundary-only resolution; rejects empty resolved values before any network call; Google token POSTs are `application/x-www-form-urlencoded` per D1/C1). `is_connected()` resolves each required credential and requires a non-empty value (a revoked/emptied entry counts as disconnected). Least-privilege scopes: Gmail `readonly` + `send`; Calendar `freebusy` + `events.owned`; GitHub `repo` + `read:user`. |
| `candidate/hermes/tools/connectors/http.py` | `HttpTransport` protocol, `UrllibTransport` (stdlib only, 15 s timeout, never logs), `StubTransport` (routes + redacted recordings; unmatched = loud 404). `HttpResponse.json()` accepts objects and arrays (GitHub list endpoints). |
| `candidate/hermes/tools/connectors/errors.py` | `ConnectorError` with stable codes: `not_connected`, `denied`, `invalid_args`, `provider_error`, `rate_limited` (retryable), `auth_expired`, `not_found`. |
| `candidate/hermes/tools/connectors/guard.py` | `DefaultGuard` + `GrantStore`: writes in `ALWAYS_ASK_ACTIONS` need a scoped grant (one connector + action + destination + expiry, `once` grants single-use); grants default to a 10-minute expiry (never never-expiring); `"*"` destination is an owner-only wildcard and is refused unless explicitly flagged (`allow_wildcard=True`); no grant ⇒ ASK with minted `approval_id` ⇒ deny in non-interactive contexts; guard failure ⇒ deny. |
| `candidate/hermes/tools/connectors/oauth.py` | `ConnectFlow`: `start_connect` (Google PKCE S256 + `access_type=offline` + `prompt=consent`; GitHub state-only), `finish_connect` (state bound to user+service, 10-min expiry, single-use; code exchange via transport — Google branch form-encoded per D1/C1; refresh/token stored in vault only, access token memory-only via `take_access_token()`, never in the connection record or file), `list_connections` (public fields only), `revoke` (vault entries overwritten to empty — W23 Vault has no delete API — + record marked revoked; connectors treat empty resolved credentials as disconnected). `ConnectionStore` (in-memory + atomic JSON per user, no secrets; files 0600 under 0700 per-user dirs). |
| `candidate/hermes/tools/connectors/registry.py` | 14 tool definitions (`gmail.search/read/send/list_labels`, `calendar.list_events/freebusy/create_event/delete_event`, `github.list_repos/get_repo/list_issues/create_issue/get_file`, `connectors.list`) + `dispatch()` returning `{"ok": true/false, ...}` JSON, never raising, never leaking secrets. |
| `candidate/hermes/tools/connectors/{gmail,calendar,github}.py` | Provider clients (raw REST, see §2). |
| `candidate/hermes/sentinel/vault.py` | W23 vault, **verbatim de-linked copy**: plain `cp` (no `--link`), md5 `e9b99161f3cd7f14a3aa6d175f05c673` identical to source, inode differs (5424543 vs 5191725). Hardlink scan of the group dir: 0 files with link count > 1. Foundation tree untouched. |
| `candidate/hermes/tools/__init__.py`, `candidate/hermes/tools/connectors/__init__.py` | Side-effect-free package namespaces (same rule as existing `tools/__init__.py`). |

### (b) First connectors

- **Gmail** (`gmail.py`): `search_messages` (native `q`, pagination, capped), `get_message` (headers, snippet, plain-text body, attachment *metadata only*), `list_labels`, `send_message` (guard-gated; RFC 2822 via stdlib `email`, base64url `raw`; blocks > 1 MB, validates recipients).
- **Google Calendar** (`calendar.py`): `list_events`, `free_busy` (busy blocks only — no titles/attendees), `create_event` (guard-gated; `sendUpdates` defaults to `none`; optional caller `event_id` for idempotent retries, validated charset; grant destination is the calendar id alone), `delete_event` (guard-gated).
- **GitHub** (`github.py`): `list_repos`, `get_repo`, `list_issues`, `create_issue` (guard-gated), `get_file` (file content base64-decoded, capped at 256 KB with `truncated: true`; directory listings).

### (c) Selena side (contract + client, SPEC — not built as working code)

- `candidate/selena/CONTRACT.md` — endpoint contract (`GET /v1/connectors`, `POST /v1/connectors/{service}/start`, callback, `DELETE`), UI behaviour (connect panel, scopes in plain language, approval-card parking for writes), and never-rules.
- `candidate/selena/src/lib/selena/connectors.ts` — thin fetch client (`listConnections`, `startConnect`, `openConnect`, `revokeConnection`). No credential passes through it.

### (d) Shared interface for other groups

- `INTERFACE.md` (v1) — package layout, how to implement a new connector (7 steps), §36 rules, Sentinel wiring plan, research basis, explicit non-scope (chat transports, user password vault, live proof). Booking/commerce (G3b), notes (G4), social/music, messaging, health, finance, home-control build against this, not a second framework.

## 2. Research (by meaning, web search 2026-11-11)

- Per-user OAuth (not service accounts): one grant per end user, refresh token stored encrypted keyed by user id. A service account cannot reach a user's private Gmail/Calendar without domain-wide delegation.
- Gmail scopes: `gmail.send` is Sensitive (not Restricted) — send without a security assessment; `readonly`/`modify` are Restricted. Draft-first sending is the recommended agent pattern; our guard grant/approval is the same control.
- Calendar: `calendar.freebusy` + `calendar.events.owned`, never broad `calendar`; `freebusy.query` returns busy blocks only; deterministic event ids make retried inserts idempotent; keep `sendUpdates=none` until a human has seen the times.
- GitHub: fine-grained PAT or OAuth App token; REST API version `2022-11-28`; authenticated 5,000 req/hour; 403 with `X-RateLimit-Remaining: 0` is the rate-limit signal.
- Sources: Gmail/Calendar/GitHub API docs and agent-integration guides (Agentic Fabriq per-user OAuth pieces; Google quickstart patterns; PyGithub/REST references). All provider facts above are **Partially Verified** (secondary sources + API docs as searched; no live provider call made — see gap G-1).

## 3. Tests run + results

- **Suite:** `tests/test_g3a_connectors.py`, run via `./tests/run_tests.sh`
  (`python3 -m pytest tests/ -q`). **Result: 45 passed, 0 failed** (0.27 s).
  No network, no credentials, no live provider — all provider behaviour
  via `StubTransport` with canned fixtures, plus the real W23 vault
  loaded from the de-linked copy. (32 tests at first build; 13 added in
  the 2026-11-11 fix round — see §8.)
- **Coverage (by area):** §36 — invalid user ids denied; cross-user vault
  surrogate unresolvable; other user has no connection; dispatch never
  raises and is scoped (4 tests). Vault — redact strips Bearer tokens,
  surrogates, reset links (1). Gmail — search/get (headers, body decode,
  attachment metadata), send denied without guard, denied without grant
  (approval_id minted, zero provider calls), allowed with once-grant +
  grant consumed, grant for another recipient does not cover, 401 →
  refresh → single retry, refresh failure → `auth_expired`, unmatched
  stub fails loudly (10). Calendar — freebusy returns busy-only, list
  parsing, create defaults `sendUpdates=none`, idempotent `event_id` +
  invalid rejected, create/delete denied without grant, grant for a
  calendar covers a create with attendees (7). GitHub —
  list repos (+ version header, redacted auth), issues + gated create,
  file decode + 256 KB cap + dir listing, rate-limit (403/0 → retryable)
  + not-found, path validation, malformed base64 → `provider_error`,
  secondary rate limit (403 + `Retry-After`) → `rate_limited` (7).
  OAuth — start (https-only, PKCE S256, scopes in URL), finish Google
  (vault stored, access token never in record/file, state single-use,
  other user sees nothing, revoke invalidates), state bound to
  user+service, finish GitHub, **form-encoded code exchange (C1)**,
  **revoke ⇒ disconnected (C2)**, **state expiry**, **connection-store
  file modes 0600/0700**, **`take_access_token` accessor** (9). Registry
  — **14** unique definitions, dispatch routing, `connectors.list`,
  **new tools `gmail.list_labels` / `github.get_repo` routed** (2).
  Guard — expired grant denied, wildcard covers (owner-flagged), **grant
  default expiry + unflagged-wildcard refusal** (2). Google token
  refresh — **form-encoded refresh (C1)**, **empty resolved values
  rejected before any network call (C2)**, **surrogate in URL refused**
  (3). Total 4+1+10+7+7+9+2+2+3 = **45**.
- **Bugs found by the tests and fixed (evidence the suite bites):**
  1. `HttpResponse.json()` rejected JSON arrays → GitHub list endpoints
     would have failed; fixed to accept arrays.
  2. `connectors/__init__.py` imported `from .connectors.base` (nonexistent);
     fixed to `from .base`.
  3. Vault loaded via `importlib` without `sys.modules` registration broke
     `@dataclass`; fixed loader (test-only).
  4. GitHub rate limit (403 + `Remaining: 0`) surfaced as generic
     `provider_error`; fixed in `base._check` (general) and removed the
     duplicate special-case in `github.get_file`.
  5. 401-retry test initially counted the cold-cache refresh as the
     retry refresh; test corrected to pre-warm a stale token so only the
     401-triggered refresh is counted.
- **Static checks:** `py_compile` on all Python files OK; grep over
  `candidate/` finds 0 test-secret strings and 0 literal credential
  assignments; `vault.py` md5 matches W23; 0 hardlinked files in the
  group dir. Two defects were also fixed pre-test by code review: the
  guard's action key double-prefixed the connector name
  (`gmail.gmail.send`); `_check` called `resp.json()` twice on error
  paths (now once, list-safe).

## 4. Claim classification

| Claim | Class | Basis |
|---|---|---|
| Framework + 3 connectors built as specified, candidate-only | Verified | Files listed in §1 exist in the group dir; 45/45 tests pass |
| §36 isolation in code (user-bound contexts, vault keying, scoped records) | Verified | Tests §3 (cross-user, invalid ids); no live multi-user probe exists (G-2) |
| Writes fail closed without grant/approval | Verified | Tests: zero provider calls on denied sends. The *approval* path has no redemption loop yet — an answered `approval_id` is not turned into a grant by any code in this tree (gap G-8); the claim is about failing closed, which holds |
| Provider API shapes (endpoints, scopes, headers, rate-limit signals) | Partially Verified | Web research (§2); no live provider call made. Google token-endpoint shape corrected in the fix round (form-encoded, §8); live proof still owed (G-1) |
| Live Gmail/Calendar/GitHub behaviour in Selena | Unknown | Named gaps G-1–G-3; not claimed |
| Gateway endpoints + Selena connect UI work | Unknown | SPEC only (CONTRACT.md); not built |

## 5. Named gaps (what unblocks each)

- **G-1 — Live provider proof (all three connectors).** Unblocks: a Google Cloud project with Gmail + Calendar APIs enabled and an OAuth client (Web application), a GitHub OAuth App (or fine-grained PAT), and owner approval to run a live probe with a real account. Until then, provider behaviour is stub-proven only. **Do not claim live proof.**
- **G-2 — Live §36 / multi-user proof.** Unblocks: deploy to a staging gateway with two real user sessions + the Sentinel gate wired; then prove user B cannot list, read, or send as user A.
- **G-3 — Gateway wiring.** Unblocks: implement `GET/POST/DELETE /v1/connectors*` in the gateway behind `sentinel/gate.py`, wire `registry.dispatch` behind the gate, and seed `ctx.token_cache` from `finish_connect`'s access token via `ConnectFlow.take_access_token(user_id)` (today the first call simply refreshes from the vault — correct, just one extra token call). Selena connect UI per CONTRACT.md is also unbuilt.
- **G-4 — Gmail attachment download.** Not implemented (metadata only). Unblocks: owner decision (attachments can be large/sensitive; download should be explicit + capped) + `users.messages.attachments.get` implementation.
- **G-5 — Google verification / restricted scopes.** `gmail.readonly` is Restricted: a production Google app needs verification + a security assessment (CASA) before real users beyond test users; Testing-mode refresh tokens expire after 7 days. `gmail.send` alone avoids the assessment. Unblocks: owner decision on scope set + Google verification process.
- **G-6 — Vault delete.** W23 Vault has no delete API; `revoke()` invalidates by overwriting entries with `""`. Deploy-time vault must support real deletion; verify overwrite-to-empty is honoured by the deploy vault. (Note: connectors now treat an empty resolved credential as disconnected, so the overwrite-to-empty invalidation is effective at the connector layer even without a delete API.)
- **G-7 — Draft-first send (optional).** Research recommends building the draft in-product and sending on click; our guard approval is equivalent control, but a `gmail.compose`-based draft flow (Restricted scope) is a possible later refinement, not built.
- **G-8 — Approval → grant redemption loop (added in the fix round, REVIEW.md D3).** No code path exists today that turns an answered `approval_id` into a `GrantStore` grant: `DefaultGuard` mints the id, `_require_write_allowed` denies with it, and nothing ever redeems it. Writes are therefore deny-only end-to-end unless a grant was minted in code (per-call `grant_once` in tests is not a user-approval flow). G-3 covers the gateway wiring and the Selena UI, but not this loop itself. Unblocks: the gateway (or a Selena approval service) must, on the user's answer, mint the scoped grant (`connector` + `action` + `destination` + expiry) — with `allow_wildcard=True` only for an explicit owner grant — and the ask-as-choices parking (W08) must park the turn until the answer arrives. Until then, do not describe an approval as able to authorise a write.

## 6. Deliberately NOT built (scope boundaries)

- W03 one-routing chat transports (WhatsApp/Telegram user↔Selena) — channels, not user-account connectors; untouched.
- Muse-app (this deployment) Gmail/Drive/GitHub connections — Selena's own connectors were built from scratch; nothing was copied from them.
- Live Gmail/Drive/GitHub credentials, Google Cloud / GitHub App registrations — no accounts created, no secrets generated (none exist in this tree).
- Gateway endpoints, Selena connect UI, Sentinel-gate wiring — SPEC/contract only (see G-3).
- Booking/commerce, notes, social/music, messaging, health, finance, home-control connectors — other groups build them on INTERFACE.md.

## 7. Files (group dir)

`README.md`, `INTERFACE.md`, `REPORT.md` (this file),
`candidate/hermes/tools/connectors/{__init__,base,calendar,errors,gmail,github,guard,http,oauth,registry}.py`,
`candidate/hermes/tools/__init__.py`,
`candidate/hermes/sentinel/{__init__,vault}.py`,
`candidate/selena/CONTRACT.md`, `candidate/selena/src/lib/selena/connectors.ts`,
`tests/{test_g3a_connectors.py,run_tests.sh}`.

## 8. Fix round, 2026-11-11 (REVIEW.md — CONDITIONAL PASS → conditions addressed)

**Implementer:** fix-round implementer, 2026-11-11 ~02:50 EET. All work inside
this group dir only; no live writes, deploys, restarts, or service stops.
The W23 vault copy was NOT touched (md5 still
`e9b99161f3cd7f14a3aa6d175f05c673`, identical to the W23 source; 0
hardlinked files in the group dir). No PASS is claimed here — an
independent delta reviewer re-checks these fixes.

### Conditions C1–C5

- **C1 (D1) — Google token endpoint form-encoded.** Both Google token
  calls now POST `application/x-www-form-urlencoded` (`urllib.parse.urlencode`):
  `base.refresh_google_access_token()` and `oauth.finish_connect()`
  (Google branch). GitHub's token endpoint is unchanged (JSON + `Accept:
  application/json` is its documented form). Two new stub tests assert
  the Content-Type header and that the body parses as form data (and is
  NOT JSON): `test_google_refresh_sends_form_encoded`,
  `test_oauth_finish_google_sends_form_encoded`.
- **C2 (D2) — revoke disconnects.** `BaseConnector.is_connected()` now
  resolves each required credential and requires a non-empty value, so
  after `revoke()` overwrites the vault entry with `""` the connector
  reports disconnected and `require_connected()` blocks any call before
  a provider is touched. `refresh_google_access_token()` resolves the
  client id/secret/refresh token to locals and rejects empty/`None`
  values with `not_connected` before any network call. GitHub already
  raised `not_connected` on an empty resolved token, so the two
  connectors are now consistent. New tests:
  `test_revoke_disconnects_connector` (is_connected True → False across
  revoke; subsequent read denied with zero token-endpoint calls),
  `test_refresh_rejects_empty_resolved_values`.
- **C3 — counts + unregistered methods.** REPORT §3 counts corrected:
  Gmail 8→**10**, OAuth 5→**4** (total was already correct at 32; now 45
  with the 13 new tests — see §3). `gmail.list_labels` and
  `github.get_repo` are now registered in `registry.py` (14 tool
  definitions, up from 12) + `CONTRACT.md`, with dispatch branches and a
  routing test (`test_registry_new_tools_routing`).
- **C4 — approval→grant loop recorded as a named gap.** Added **G-8**
  (§5): no code path turns an answered `approval_id` into a `GrantStore`
  grant; writes are deny-only end-to-end until gateway/Selena work lands.
  Also noted in `INTERFACE.md` §3 step 4 and §5, and in the §4 claim
  table (the "writes fail closed" claim stands for the deny path only).
- **C5 — suite re-run fresh.** Copied the group dir to `/tmp/g3a-fix-fresh`
  and ran `./tests/run_tests.sh`: **45 passed, 0 failed (0.14 s), exit 0.**
  In-place run: 45 passed, 0 failed (0.27 s). `py_compile` clean on all
  candidate + test Python. G-1…G-3 still stand as named gaps — no live
  proof is claimed.

### Minor defects m1–m12

- **m1** — REPORT §3 counts fixed (see C3 above).
- **m2** — `list_labels` / `get_repo` registered (see C3 above).
- **m3** — Calendar create grant destination is now the calendar id alone
  (was `calendar_id+N attendees`); delete already used the plain id.
  Test: `test_calendar_create_grant_covers_attendees`.
- **m4** — Grants default to a 10-minute expiry (`Grant.__post_init__`
  fills `expires_at=0.0` with `now + 600s`); the wildcard rule is now
  enforced — `GrantStore.add` / `grant_once` refuse a `"*"` destination
  unless explicitly flagged (`allow_wildcard=True` /
  `owner_wildcard=True`), and `covers()` only honours `"*"` on a flagged
  grant. Test: `test_grant_default_expiry_and_wildcard_enforced`; the
  pre-existing wildcard test now passes `allow_wildcard=True`.
- **m5** — Access-token handoff is now a defined API:
  `ConnectFlow.take_access_token(user_id)` — per-user, consume-once —
  replacing the ad-hoc `_last_access_token` attribute (removed).
  `INTERFACE.md` §5 + REPORT G-3 now name it as the gateway seeding
  point. Test: `test_take_access_token_accessor`.
- **m6** — `ConnectionStore._save_file` now creates the per-user dir with
  mode 0700 and writes the JSON file with mode 0600 (explicit `chmod`,
  since `makedirs` mode is masked by umask). Test:
  `test_connection_store_file_modes`.
- **m7** — Callback-path mismatch fixed: `connectors.ts` now uses
  `<origin>/v1/connectors/callback`, matching `CONTRACT.md`.
- **m8** — `BaseConnector._request()` now refuses a surrogate in the URL
  as well as the body, so `INTERFACE.md` §3 step 2's "body/URL" wording
  is now accurate. Test: `test_request_refuses_surrogate_in_url`.
- **m9** — `github.get_file` wraps `base64.b64decode` (whitespace-stripped,
  strict) so malformed provider content raises `ConnectorError`
  (`provider_error`), not a raw `binascii.Error`. Newline-wrapped GitHub
  base64 still decodes. Test: `test_github_get_file_malformed_base64`.
- **m10** — `_check` now maps 403/429 with a `Retry-After` header to
  `rate_limited` (retryable) — GitHub secondary rate limits no longer
  fall through to `provider_error`. Test:
  `test_github_secondary_rate_limit`.
- **m11** — State expiry is now exercised by a test:
  `test_oauth_state_expiry` (expired pending state ⇒ `denied`, zero
  token-endpoint calls).
- **m12** — `StubTransport.add_json` type hint corrected to
  `payload: dict | list`.

### What was NOT fixed (nothing — all 12 minors addressed)

- Nothing left open from REVIEW.md. Remaining named gaps are G-1…G-8
  (§5), all pre-existing or newly recorded, none introduced by this
  round. The `delete_event` non-idempotency noted in REVIEW §2 claim 16
  (repeat delete → 404 `not_found`) was left as-is: REPORT only ever
  claimed idempotent *create*, and changing delete semantics is a
  provider-behaviour decision, not a review condition — recorded here
  so the delta reviewer sees it was considered, not missed.

## 9. Fix round 2, 2026-11-11 (REVIEW-DELTA.md — CONDITIONAL PASS → one remaining condition C6/d1)

**Implementer:** fix-round-2 implementer, 2026-11-11 ~02:50 EET. All work
inside this group dir only; no live writes, deploys, restarts, or
service stops. No PASS is claimed here — an independent delta reviewer
re-checks this fix.

### Condition C6 (d1) — `finish_connect`'s Google no-refresh-token fallback used key-existence

- **Defect:** `oauth.py:260` (old) — the Google branch of
  `finish_connect` checked `vault.has(user_id, "google.refresh_token")`
  to decide whether a token response with no `refresh_token` could still
  count as a connection. `revoke()` invalidates by overwriting the vault
  entry with `""` (W23 Vault has no delete API, G-6), so the key still
  exists and `has()` still returned True. The delta reviewer proved it
  by probe: connect → revoke → reconnect with a token response
  containing no `refresh_token` → `finish_connect` returned a
  connection, `list_connections` showed `['gmail']`, yet
  `is_connected()` was `False` and the resolved refresh value was `""`.
  It was the only `has()` call site in candidate code and the one clause
  of original C2 the fix round missed.
- **Fix:** in `oauth.py`, the fallback now resolves the stored refresh
  token via its surrogate (`surrogate_for` + `resolve`) and requires a
  non-empty value before treating the connection as established; if the
  resolved value is empty/`None` (or no surrogate exists), it raises
  `ConnectorError("provider_error")` and records no connection. The
  parked access token is also not seeded on that path (the raise happens
  before the `take_access_token` parking), so nothing usable is left
  behind. `vault.py` was NOT touched — md5 still
  `e9b99161f3cd7f14a3aa6d175f05c673`, identical to the W23 source.
  Candidate code now contains zero `.has()` call sites (grep verified;
  the only remaining `vault.has` mentions are pre-existing test
  assertions in `tests/`, not candidate code).
- **Test added:** `test_reconnect_without_refresh_token_after_revoke`
  reproduces the delta reviewer's probe exactly: connect → revoke
  (`is_connected` False, listing empty) → reconnect with a token
  response containing only `access_token` → `finish_connect` raises
  `provider_error`, `list_connections` stays `[]`, `is_connected()`
  stays `False`, the resolved refresh value stays `""`, and no access
  token is parked. (Note: the reconnect uses a fresh `StubTransport` —
  the stub serves the first matching route, so a second registration
  for the same token URL would never be reached.)
- **Test results:** fresh copy (`/tmp/g3a-fix2-fresh`), `./tests/run_tests.sh`:
  **46 passed, 0 failed (0.26 s), exit 0** — 45 prior tests + the new one.
  `py_compile` clean on the changed files. The new test was also run
  against the old `vault.has()` line (reverted in the scratch copy
  only): it **fails** there (`DID NOT RAISE`), proving the test bites
  on the defect and passes only because of the fix.
- **Suite total is now 46** (32 original + 13 fix-round + 1 fix-round-2);
  §3 counts above (45) are pre-round-2 and are superseded by this
  section for the total. Nothing else was touched: C1, C3, C4, C5 and
  m1–m12 are as verified in REVIEW-DELTA.md, and the `delete_event`
  non-idempotency decision stands as accepted.
