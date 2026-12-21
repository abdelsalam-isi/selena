# G3a — INDEPENDENT REVIEW: Connector framework + connected services (function 13)

**Reviewer:** independent reviewer (did not build this). **Date:** 2026-11-11 ~02:40+ EET.
**Work dir:** `~/workspace/selena-bot-functions-20261111/groups/g3a-connectors/`.
**Scope source:** `MAPPING.md` function 13, "Connected services (email, calendar,
other accounts)" — MISSING, Verified. The build matches that scope (per-user
OAuth/credential connect flow + Hermes connector tools, gated by §36 isolation;
chat transports correctly excluded).

**Method:** read `REPORT.md`, `INTERFACE.md`, `candidate/selena/CONTRACT.md`,
all candidate Python, `connectors.ts`, and the full test file; re-ran the suite
from a fresh copy; re-verified the vault de-link against the W23 source;
ran targeted probes (revoke behaviour, grep, py_compile); checked the Google
token-endpoint wire format against Google's own docs (web search 2026-11-11).
Nothing in the candidate was modified. All verification work was done in
`/tmp/g3a-fresh`; nothing outside the group dir was touched by this review.

## Verdict: CONDITIONAL PASS

The framework is real, well-structured, and mostly as claimed — 32/32 tests
re-run green from a fresh copy, §36 isolation and the write guard behave as
specified, and the de-link claim checks out exactly. But there is **one
material defect that breaks the Google half against the real provider**
(D1: Google token endpoint sent JSON instead of the required
`application/x-www-form-urlencoded`), plus a **revoke-semantics defect**
(D2: `is_connected()` still returns True after revoke). Both are fixable
without redesign, and the conditions below name them. Nothing here is
live-proven — that is correctly stated as gaps G-1…G-3, not claimed.

### Conditions for PASS (all must be met)

1. **C1 (D1):** Send Google token-endpoint bodies as
   `application/x-www-form-urlencoded` in both `base.refresh_google_access_token`
   and `oauth.finish_connect` (Google branch). Add stub tests asserting the
   Content-Type and that the body parses as form data (not JSON).
2. **C2 (D2):** After `revoke()`, `is_connected()` must be False and no
   provider call may be attempted with an emptied credential:
   treat `""` as absent in `vault.has()`/refresh (or delete the key), and
   reject empty/`None` resolved values in `refresh_google_access_token`
   before any network call.
3. **C3:** Fix the REPORT per-area test counts (Gmail 8→10, OAuth 5→4;
   total 32 is correct) and either register `gmail.list_labels` /
   `github.get_repo` in `registry.py` + `CONTRACT.md` or remove them from
   the REPORT §1(b) feature list.
4. **C4:** Record the approval→grant loop as a named gap (see D3): no code
   path today turns an answered `approval_id` into a `GrantStore` grant,
   so writes are deny-only until gateway/Selena work lands.
5. **C5:** Re-run the suite after C1–C2 and confirm 32/32 (plus any new
   tests) from a fresh copy; no live proof is required for PASS — G-1…G-3
   still stand as named gaps.

---

## 1. Test re-run (fresh copy)

- Copied the group dir to `/tmp/g3a-fresh`, ran `./tests/run_tests.sh`:
  **32 passed, 0 failed (0.75 s). Exit 0.** Matches REPORT.md.
- `py_compile` on all candidate Python + the test file: **OK**.
- I read every test (`tests/test_g3a_connectors.py`, 32 `def test_*`) and
  confirmed each tests what REPORT §3 says it tests — with two counting
  errors in REPORT (see m1 below): Gmail is **10** tests, not 8
  (search, get-parse, get-bad-id, send-no-guard, send-no-grant+approval_id,
  send-once-grant+consumed, grant-other-recipient, 401-refresh-once,
  refresh-failure, unmatched-stub); OAuth is **4**, not 5
  (start-PKCE, finish-Google+list+revoke, state-binding, finish-GitHub).
  §36 = 4, Vault = 1, Calendar = 6, GitHub = 5, Registry = 1, Guard = 1.
  Total 4+1+10+6+5+4+1+1 = **32 — the total is correct**.
- Tests are stub-only (StubTransport + real W23 vault copy), no network,
  no credentials, no live provider — as REPORT states. They bite where
  claimed (see §4).

## 2. Per-claim verdicts

| # | Claim (REPORT.md) | Verdict | Basis |
|---|---|---|---|
| 1 | Framework + 3 connectors built as specified, candidate-only | **Verified** | All files in REPORT §7 exist; 32/32 tests pass from a fresh copy; no live paths referenced |
| 2 | Fail-closed identity validation, one user per call | **Verified** | `base.validate_user_id` rejects `""`/`unknown`/`local`/`anonymous`/`null`/`none`/non-str/>128 chars; `ConnectorContext.__post_init__` enforces it; test covers `""`, `unknown`, `local`, `anonymous`, `"  "` |
| 3 | Vault surrogate cross-user unresolvable | **Verified** | Vault keyed `(user, name)`; test: bob resolves alice's surrogate to `None`, `has` False; other user `is_connected` False + `not_connected` on read |
| 4 | 401 → refresh-once → retry | **Verified** | `base._request`: one `refresh_auth()` + one retry, second 401 → `auth_expired`. Test pre-warms a stale token: exactly 2 GETs, exactly 1 token-endpoint call. GitHub has no refresh (401 → `auth_expired`), as designed |
| 5 | Error mapping incl. GitHub-403 rate limits | **Partially Verified** | `_check` maps 404→`not_found`, 403+`X-RateLimit-Remaining: 0`→`rate_limited` (retryable), 429→`rate_limited`, else→`provider_error`; detail parsed once, redacted. **But:** only the primary-limit 403 form is covered; GitHub secondary rate limits (403/429 with `Retry-After`, remaining ≠ 0) fall through to `provider_error` (see m10). Error codes exist and are enforced by `ConnectorError` |
| 6 | Surrogate-leak refusal | **Verified** (with a doc overclaim, m8) | `_request` refuses a surrogate in the JSON body; `refresh_google_access_token` re-checks the serialised body; `StubTransport` records redacted `Authorization`; test asserts the live token never appears in recorded headers or results. URL surrogates are *not* checked despite INTERFACE §3 step 2 saying "body/URL" |
| 7 | Least-privilege scopes | **Verified** (code) / **Partially Verified** (provider facts) | Constants in `base.py` are exactly Gmail `readonly`+`send`, Calendar `freebusy`+`events.owned`, GitHub `repo`+`read:user`; auth URL carries them (test). Whether Google treats these scopes as claimed is web-research only — no live call (G-1) |
| 8 | Stdlib-only transport, 15 s timeout, StubTransport | **Verified** | `http.py`: `urllib` only, `DEFAULT_TIMEOUT_SECONDS = 15.0` passed to `urlopen`; `StubTransport` routes + redacted recordings, unmatched → 404 (loud). No third-party imports anywhere in `candidate/hermes` (checked) |
| 9 | Write guard: scoped, expiring, single-use grants; ALWAYS_ASK writes; no grant ⇒ ASK with `approval_id` ⇒ deny non-interactively | **Verified** (behaviour) | `guard.ALWAYS_ASK_ACTIONS` = gmail.send, calendar.create_event, calendar.delete_event, github.create_issue. `DefaultGuard.decide` finds scoped grant (user+connector+action+destination, expiry-pruned, `once` consumed) or mints `approval_id`; `base._require_write_allowed` converts ASK → `denied` + `approval_id`. Tests: denied send = **zero provider calls**; once-grant consumed on second send; wrong-recipient grant does not cover; expired grant denied. Note: the *deny* happens in the caller, not in `decide()` itself (which returns ASK); net behaviour at the connector call is deny, as claimed |
| 10 | OAuth: Google PKCE S256 + offline access | **Verified** (start) / **Partially Verified** (finish — see D1) | `start_connect` builds S256 challenge (`sha256(verifier)`, base64url), `access_type=offline`, `prompt=consent`, https-only redirect; test asserts S256 + scopes in URL. `finish_connect` **sends the code exchange as JSON — the real Google endpoint requires form-encoded (D1)** |
| 11 | OAuth: GitHub state flow; state bound to user+service, single-use, 10-min expiry | **Verified** (code + tests, except expiry untested) | `_PendingState` popped on use (single-use, tested); user+service binding enforced and tested; `STATE_TTL_SECONDS = 600` checked in `finish_connect` (read — **no test exercises expiry**) |
| 12 | Credentials in vault only; access token memory-only | **Verified** | `finish_connect` stores refresh/token in vault, access token only on `ConnectFlow._last_access_token` (memory); test asserts neither appears in `connections.json` or `list_connections` output |
| 13 | `revoke()` invalidates | **Partially Verified** — see **D2** | Vault entries overwritten to `""` and record marked revoked; `list_connections` then empty (tested). **But `is_connected()` stays True after revoke** (proven by probe, §5), and a refresh is attempted with an empty token |
| 14 | Registry: 12 tool definitions + `dispatch()` returns JSON, never raises | **Verified** | Counted 12 unique definitions in `registry.py`; test asserts 12 unique + routing + unknown-tool JSON error + `connectors.list`. `dispatch` catches `ConnectorError` and generic `Exception` → JSON; `tool_error` shape matches the existing convention. `gmail.list_labels` and `github.get_repo` exist as methods but are **not** registered/dispatched (m2) |
| 15 | Gmail send gating (zero provider calls when denied; once-grant consumed) | **Verified** | Tests assert `calls_to(send URL) == []` on both deny paths; grant consumed (second send denied). Guard check precedes any `_request`, so no token refresh happens either on the denied path |
| 16 | Calendar freebusy privacy + idempotent create/delete | **Partially Verified** | freebusy returns busy start/end only — test asserts no title leaks. Create: `sendUpdates=none` default (tested), caller `event_id` validated (`^[a-z0-9][a-z0-9-]{4,1023}$`) and sent as body `id` (tested), invalid rejected. **Delete is not idempotent:** a repeat delete returns 404 → `not_found` (read from code; `_check` with ok `(200,204)`). REPORT itself only claims idempotency for create; the brief's "idempotent delete" does not hold |
| 17 | GitHub file-read 256 KB cap | **Verified** | `MAX_FILE_BYTES = 256*1024`; test: 300,000-byte file → `truncated: true`, returned content exactly 262,144 bytes; small file decoded; directory listing typed `dir` |
| 18 | Vault de-link (plain `cp`, md5, inode differs, 0 hardlinks, foundation untouched) | **Verified** | See §3 |
| 19 | No credential literals in `candidate/`; py_compile clean | **Verified** | Broad grep (sk-/ghp_/gho_/ya29/AIza/xox/PEM/`password=`/`api_key=` literals) over `candidate/`: 0 hits. `py_compile` OK. (Test fixtures contain `test-client-id` etc. — in `tests/`, not `candidate/`, and they are inert placeholders) |
| 20 | Selena side is SPEC only; Hermes-side only; Selena frontend-only respected | **Verified** (with wording note) | Hermes side: real Python under `candidate/hermes/`. Selena side: `CONTRACT.md` (spec) + `connectors.ts` (thin fetch client over endpoints that do not exist — it fails with a normal HTTP error if called, as its header says). No live Selena code touched; no gateway endpoints built. Note: REPORT calls the Selena side "not built as working code" — `connectors.ts` *is* written code, just unwired/unusable without the endpoints; the substance of the claim (nothing works, nothing live) holds |
| 21 | Provider API shapes (endpoints, scopes, headers, rate-limit signals) | **Partially Verified** | Gmail/Calendar/GitHub REST shapes, version header `2022-11-28`, and rate-limit signals match docs as searched; **D1 falsifies the Google token-endpoint shape** (JSON vs required form-encoded). No live provider call anywhere (G-1) |
| 22 | Live Gmail/Calendar/GitHub behaviour; gateway endpoints + Selena connect UI work | **Unknown** (correctly not claimed) | Named gaps G-1…G-3; SPEC only |

## 3. De-link verification (vault.py)

- **Source:** `~/workspace/muse-replication-program-20261110/parallel/sentinel-surfaces/candidate/hermes/sentinel/vault.py`
  (the W23 vault named in MAPPING.md function 26).
- **md5:** source `e9b99161f3cd7f14a3aa6d175f05c673` = copy
  `e9b99161f3cd7f14a3aa6d175f05c673`; `cmp` reports **IDENTICAL**.
- **Inodes differ:** source `5191725` vs copy `5424543` — a real separate
  file, not a link.
- **Hardlinks:** `find . -type f -links +1` in the group dir returns
  **nothing** — 0 hardlinked files (all 19 files link count 1).
- **Foundation untouched:** source mtime `2026-11-10 22:18` (before this
  group started); no file under `parallel/sentinel-surfaces/` is newer
  than the group REPORT; group dir contains exactly the 19 files REPORT
  §7 lists, no `__pycache__`/`.pyc` artefacts. No writes outside the group
  dir were made by this build or by this review (review scratch in
  `/tmp/g3a-fresh` only).

## 4. The 5 bugs the tests allegedly caught — verified fixed

1. **`HttpResponse.json()` rejected arrays** — fixed: `json.loads` returns
   dict or list; `github.list_repos`/`list_issues` rely on it. **Verified.**
2. **`connectors/__init__.py` imported `from .connectors.base`** — fixed:
   now `from .base import ConnectorContext`. **Verified.**
3. **Vault loader without `sys.modules` registration broke `@dataclass`** —
   test loader registers `sys.modules["g3a_vault_under_test"]`. **Verified
   (test-only fix).**
4. **GitHub 403/Remaining:0 surfaced as generic `provider_error`** — fixed
   in `base._check` (general path); `github.get_file` holds no duplicate
   special-case (only its 404 pre-check). **Verified.**
5. **401-retry test counted the cold-cache refresh as the retry refresh** —
   test now pre-warms a stale token; exactly 1 token-endpoint call
   asserted. **Verified.**
   Also verified the two pre-test review fixes: grant lookup uses
   (`connector`, `action`) with no double prefix (`gmail.send` matches
   `grant_once("alice","gmail","gmail.send",…)`), and `_check` calls
   `resp.json()` exactly once on error paths.

## 5. Defects

### Material

- **D1 — Google token endpoint called with a JSON body; Google requires
  `application/x-www-form-urlencoded`.**
  `base.refresh_google_access_token()` and `oauth.finish_connect()`
  (Google branch) both do `json.dumps({...})` with
  `Content-Type: application/json` to `https://oauth2.googleapis.com/token`.
  Google's own docs ("Using OAuth 2.0 for Web Server Applications") show
  the sample request as `Content-Type: application/x-www-form-urlencoded`
  with a form body, and multiple corroborating sources state JSON bodies
  are rejected with `invalid_request` / `unsupported_grant_type`. This is
  not a test artefact: **every** Google connect and **every** token refresh
  would fail against the real endpoint, so the Gmail/Calendar half cannot
  connect or refresh live as written. The stub tests cannot catch it
  (StubTransport ignores Content-Type/body format), which is exactly why
  the "verified against provider docs" line in `base.py` is wrong for this
  call. GitHub's token endpoint is unaffected (JSON + `Accept:
  application/json` is its documented form). Fix: `urllib.parse.urlencode`
  the payload in both places; add stub assertions on Content-Type and
  form-decodability. (Condition C1.)
- **D2 — `revoke()` does not disconnect at the connector layer.**
  `Vault.has()` is pure key-existence, so after `revoke()` overwrites
  `google.refresh_token` with `""`, `GmailConnector.is_connected()` still
  returns **True** (proven by probe: True before revoke, True after;
  `vault.has` True; `resolve` returns `""`). A subsequent call then
  attempts a real refresh with `"refresh_token": ""` in the body — the
  probe captured exactly that JSON — and only fails because Google
  rejects it (`auth_expired`), not because the connector refuses.
  GitHub does not share this hole (`_auth_headers` raises `not_connected`
  on an empty resolved token), so the two connectors are inconsistent.
  Also feeds on the missing check in `refresh_google_access_token`, which
  validates surrogate *presence* but never the *resolved* values
  (`None`/`""` pass through into the request). Fix per condition C2.

### Minor

- **m1 — REPORT §3 per-area test counts are wrong:** Gmail **10**, not 8;
  OAuth **4**, not 5. Total 32 is correct (verified by counting
  `def test_*`).
- **m2 — Dead surface:** `GmailConnector.list_labels` and
  `GitHubConnector.get_repo` are implemented but absent from
  `TOOL_DEFINITIONS`, `dispatch()`, and `CONTRACT.md` — unreachable
  through the tool surface, while REPORT §1(b) lists `list_labels` as a
  Gmail feature. Register them or drop the claim (C3).
- **m3 — Calendar grant destination is attendee-count-dependent:**
  `create_event` destination is `calendar_id` without attendees but
  `calendar_id+N attendees` with them, so a grant minted for one
  attendee count does not cover another, and two different attendee
  sets with the same count share a grant. `delete_event` uses the plain
  `calendar_id`. Inconsistent and fragile.
- **m4 — Grant lifetime/wildcard unenforced:** `Grant()` defaults to
  `expires_at=0.0`, which `covers()` treats as never-expiring; and any
  caller of `GrantStore.grant_once(..., "*")` can mint a wildcard —
  the "only an owner grant may hold `*`" rule in `guard.py` is a comment,
  not a check.
- **m5 — Access-token handoff is ad hoc:** `finish_connect` parks the
  fresh access token on the private `ConnectFlow._last_access_token`
  attribute — no accessor, never cleared, not mentioned in INTERFACE.md
  — while G-3 says the gateway should "seed `ctx.token_cache`" from it.
  There is no defined API for that seeding.
- **m6 — Connection-store files have no restrictive permissions:**
  `ConnectionStore._save_file` uses default `os.makedirs`/open modes.
  Low risk (records contain no secrets by design), but the deploy note
  promises 0700 workspace files.
- **m7 — Callback-path mismatch:** CONTRACT.md specifies
  `GET /v1/connectors/callback`, but `connectors.ts` sends
  `redirect_uri = <origin>/api/connectors/callback`.
- **m8 — INTERFACE.md §3 step 2 overclaims:** "`_request()` refuses to
  send [a surrogate] in a body/URL" — the code checks the **body** only;
  a surrogate smuggled into a URL is not checked.
- **m9 — `github.get_file` lets `base64.b64decode` errors escape raw:**
  a malformed `content` raises `binascii.Error`, not `ConnectorError`
  (only `dispatch()`'s generic catch converts it to JSON).
- **m10 — Rate-limit detection is primary-limit-only:** `_check` maps
  403→`rate_limited` only when `X-RateLimit-Remaining: 0`; GitHub
  secondary rate limits (403/429 with `Retry-After`, remaining ≠ 0)
  surface as generic `provider_error`.
- **m11 — No test exercises OAuth state expiry:** `STATE_TTL_SECONDS =
  600` is enforced in code (read), but no test sets an expired pending
  state; expiry is therefore unproven by the suite.
- **m12 — Trivial:** `StubTransport.add_json` type-hints `payload: dict`
  but is called with lists (GitHub list fixtures); works, hint is wrong.

## 6. Gaps G-1…G-7 — real and complete, with two understatements

- **G-1 (live provider proof), G-2 (live §36/multi-user), G-3 (gateway
  wiring), G-4 (attachment download), G-5 (Google verification/restricted
  scopes), G-6 (vault delete), G-7 (draft-first send): all real,**
  accurately stated, and nothing claimed in REPORT is left uncovered by
  them — except the two points below.
- **Understatement 1 (D3): the approval→grant loop is unbuilt and not
  named.** Today there is *no code path anywhere* that turns an answered
  `approval_id` into a `GrantStore` grant: `DefaultGuard` mints the id,
  `_require_write_allowed` denies with it, and nothing ever redeems it.
  Writes are therefore deny-only end-to-end (a per-call `grant_once` in
  test code is not a user-approval flow). G-3 covers "gateway wiring"
  and the Selena UI, but not this loop itself. Record it as a named gap
  (C4).
- **Understatement 2: D1 is not a gap, it is a defect.** G-1 frames the
  Google behaviour as "stub-proven only, needs a live probe" — but the
  token-endpoint wire format is already verifiably wrong from the docs,
  so a live probe would fail for a fixable code reason, not merely for
  lack of credentials. C1 must land before any live probe is meaningful.
- **Not a gap (correctly scoped):** `token_cache` being per-context
  (first call per context refreshes) is disclosed in G-3; in-memory
  `GrantStore` not surviving restarts is the same deploy-time swap the
  guard docstring already describes; `list_events` returning full event
  content is the documented read surface (freebusy is the private
  default).

## 7. INTERFACE.md as the shared interface for other groups

Coherent and usable for its role, with the caveats above: layout, the
7-step new-connector recipe, §36 rules, and the Sentinel-wiring plan all
match the code (verified step by step against `base.py`/`guard.py`/
`registry.py`). Three things a group building on it should know:
(1) it inherits D1 via the shared Google refresh path — fix C1 first;
(2) step 2's "body/URL" surrogate refusal is body-only (m8); (3) step 4's
"add to `ALWAYS_ASK_ACTIONS`" is the *only* enforcement point for new
writes, and the approval→grant redemption loop (D3) does not exist yet —
a new group cannot assume an approval ever becomes a grant. Also note
INTERFACE §5's deploy-time vault ("readable only by Sentinel — never by
agent code") contradicts the candidate pattern where connector code calls
`vault.resolve` directly; the substitution boundary is duck-typed
(`VaultLike`), which is the right seam, but the doc should say so.

## 8. No live writes / deploys / restarts; Hermes-side only

- **Verified to the extent checkable:** every file in the group dir is
  inside `candidate/`/`tests/`/docs; the W23 foundation source is
  byte-identical and untouched (§3); no `__pycache__` or stray artefacts;
  no live service paths, PIDs, or restart commands appear anywhere in
  the build. Nothing outside the group dir was touched by this review
  except `/tmp/g3a-fresh`.
- **Selena frontend-only respected:** the only Selena-side artefacts are
  `CONTRACT.md` (spec) and an unwired `connectors.ts` client over
  not-yet-existing endpoints. All behaviour lives in Hermes (`candidate/
  hermes/`). No backend logic was added to any web tree.

## 9. Claim-classification corrections to REPORT §4

- "§36 isolation in code — Verified": stands.
- "Writes fail closed without grant/approval — Verified": stands for the
  deny path; the *approval* path has no redemption loop (D3) — the claim
  is about failing closed, which holds.
- "Provider API shapes — Partially Verified": stands, **weakened by D1**
  (Google token-endpoint shape is wrong, not merely unproven).
- "Live behaviour / gateway endpoints — Unknown": stands, correctly
  unclaimed.

---

**Final verdict: CONDITIONAL PASS** (conditions C1–C5 in the header).
The build is honest about being candidate-only and its gaps are real;
fix the Google wire format and the revoke semantics, record the
approval→grant loop as a gap, correct the two test counts and the two
unregistered methods, re-run the suite, and it passes.
