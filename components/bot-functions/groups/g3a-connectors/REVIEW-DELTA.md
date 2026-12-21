# G3a — DELTA REVIEW: fix-round verification (REVIEW.md CONDITIONAL PASS → re-check)

**Reviewer:** independent delta reviewer (did not build this, did not
implement the fix round). **Date:** 2026-11-11 ~02:50 EET.
**Work dir:** `~/workspace/selena-bot-functions-20261111/groups/g3a-connectors/`.
**Scope:** verify the fix round's §8 claims against REVIEW.md conditions
C1–C5, material defects D1–D2, and minors m1–m12, independently —
by reading the code and re-running the suite from a fresh copy, plus
independent probes written for this review (not the suite's own tests).
Nothing in the group dir was modified by this review. All verification
work was done in `/tmp/g3a-delta` (fresh copy); nothing outside the
group dir was touched except that scratch copy.

## Verdict: CONDITIONAL PASS

Everything the fix round claims is verified — C1–C5 hold, all 12 minors
are fixed in code and covered by tests, the suite re-runs 45/45 green
from a fresh copy, and the `delete_event` non-idempotency decision is
accepted. One genuine gap remains, found by an independent probe
outside the suite: **d1 — `finish_connect` still uses key-existence
`vault.has()` for its Google no-refresh-token fallback** (the one
`vault.has()` call site left in candidate code), so a
revoke-then-reconnect in which Google omits the refresh token records
a "connected" connection that `is_connected()` reports as disconnected.
That is the one clause of original C2 the fix round did not apply.
It is narrow, fail-closed at the connector layer, and a one-line fix —
but it is real, proven by probe, and therefore the single remaining
condition (C6). Nothing here is live-proven — G-1…G-8 stand as named
gaps, correctly unclaimed.

### Remaining condition for PASS

- **C6 (d1):** In `oauth.finish_connect` (Google branch), replace the
  fallback check `elif not self.vault.has(user_id,
  "google.refresh_token")` (`oauth.py:260`) with a resolve-and-nonempty
  check (resolve the stored refresh token and require a non-empty
  value), so a revoked-then-reconnected account with no new refresh
  token raises `provider_error` and records no connection. Add a test:
  revoke → reconnect with a token response containing no
  `refresh_token` → `finish_connect` raises, `list_connections` stays
  empty, `is_connected()` stays False. (This is the only `vault.has()`
  call site in candidate code; `vault.py` itself must stay a verbatim
  W23 copy, so the fix belongs in `oauth.py`, not the vault.)

---

## 1. Test re-run (fresh copy, by this reviewer)

- Copied the group dir to `/tmp/g3a-delta`, ran `./tests/run_tests.sh`:
  **45 passed, 0 failed (0.79 s). Exit 0.** (REPORT §8 claims 0.14 s
  for its fresh run — timing differs by machine load; the count is
  what matters and it matches.)
- `py_compile` on all candidate Python + the test file (run in the
  fresh copy): **OK**.
- Counted `def test_*` in `tests/test_g3a_connectors.py`: **45** test
  functions. Per-area recount (this reviewer, by test name): §36 **4**,
  Vault **1**, Gmail **10**, Calendar **7** (6 original + m3
  `test_calendar_create_grant_covers_attendees`), GitHub **7** (5
  original + m9 + m10), OAuth **9** (4 original + C1-form-encoded,
  C2-revoke, m11-expiry, m6-file-modes, m5-take_access_token), Registry
  **2**, Guard **2**, Google refresh **3**. Total
  4+1+10+7+7+9+2+2+3 = **45**. New tests = **13** (32 original + 13 =
  45), matching REPORT §3 and §8. Every area count in REPORT §3 is now
  correct; the m1 counting errors are gone.
- Tests remain stub-only (StubTransport + real W23 vault copy), no
  network, no credentials, no live provider — as REPORT states.

## 2. Per-condition verdicts

| # | Condition | Verdict | Basis (this reviewer's own checks) |
|---|---|---|---|
| C1 (D1) | Both Google token calls POST `application/x-www-form-urlencoded`; GitHub untouched (JSON is its documented form); two new stub tests assert Content-Type + form-parsable, non-JSON body | **Verified** | Read `base.py:146–155` (`urlencode` + `Content-Type: application/x-www-form-urlencoded` in `refresh_google_access_token`) and `oauth.py:247–250` (same in `finish_connect` Google branch). GitHub branch `oauth.py:275–276` still JSON + `Accept: application/json`. Only other `application/json` in the token path is `base.py:242`, the generic `_request` body default — not a token call. Tests `test_google_refresh_sends_form_encoded` and `test_oauth_finish_google_sends_form_encoded` assert the header, `parse_qs` equality (incl. `grant_type`, `code`, `code_verifier`), and that `json.loads` raises `ValueError`. Both pass in the fresh run. |
| C2 (D2) | `revoke()` → `is_connected()==False`; resolution rejects empty/`None` pre-network (no provider touch); `refresh_google_access_token()` resolves to locals first, rejects empty with `not_connected`; GitHub consistent with Google | **Verified, except one call site (see d1/C6)** | Read `base.py` `is_connected()` (resolves each required name, requires non-empty) and `refresh_google_access_token()` (resolves client id/secret/refresh to locals, `not_connected` if any is empty/`None`, before `transport.request`). `GitHubApiConnector._auth_headers` raises `not_connected` on an empty resolved token, and GitHub shares the same `BaseConnector.is_connected`. Independent probes (not suite tests): (A) GitHub revoke → `is_connected` True→False, subsequent `list_repos` raises `not_connected` with **0** provider calls; (B) empty `selena-app` client id → `not_connected`, **0** token calls; empty client secret → same. Suite tests for C2 pass. **Gap:** `oauth.py:260` still uses key-existence `vault.has()` in the Google no-refresh-token fallback — d1 below. That call site is a record-consistency hole, not a provider-call hole: no emptied credential is ever sent. |
| C3 | REPORT §3 counts corrected; `gmail.list_labels` + `github.get_repo` registered in `registry.py` (14 definitions) + CONTRACT.md, with dispatch branches + routing test | **Verified** | Counts verified by recount (§1). `registry.py`: 14 `TOOL_DEFINITIONS` (counted; test asserts 14 unique), `gmail.list_labels` entry + dispatch branch (`registry.py:68`, `:166–167`), `github.get_repo` entry + branch (`:110`, `:191–192`). CONTRACT.md tool list includes both. `test_registry_new_tools_routing` passes (dispatch returns real stubbed results for both). README.md also updated (14 tools, 45 tests). |
| C4 | Approval→grant loop recorded as named gap G-8; notes in INTERFACE.md §3/§5 and §4 claim table | **Verified** | REPORT §5 G-8 states the gap precisely (no code path turns an answered `approval_id` into a grant; writes deny-only end-to-end). INTERFACE.md §3 step 4 (warning) and §5 (gateway owns the loop) carry it. REPORT §4 "writes fail closed" row now qualifies the claim to the deny path. Grep over `candidate/` confirms no redemption path exists: `approval_id` is only minted in `guard.py` and surfaced in `base.py:311`; no `grant_once`/`GrantStore` call exists in candidate code outside `guard.py` itself. G-8 is accurate, not aspirational. |
| C5 | Suite re-run fresh — 45 passing (32 + 13), breakdown as claimed | **Verified** | Fresh-copy run by this reviewer: **45 passed, 0 failed, exit 0** (§1). Breakdown recount matches the claimed 4/1/10/7/7/9/2/2/3. No live proof claimed or required for PASS; G-1…G-3 still stand. |

## 3. Minors m1–m12 — all verified fixed

| # | Minor | Verdict | Basis |
|---|---|---|---|
| m1 | Test counts | **Fixed, verified** | §1 recount: all REPORT §3 per-area counts now correct; total 45. |
| m2 | Unregistered `list_labels` / `get_repo` | **Fixed, verified** | See C3. |
| m3 | Calendar grant destination attendee-count-dependent | **Fixed, verified** | `calendar.py`: `destination = calendar_id` (comment explains the old `calendar_id+N attendees` flaw); `delete_event` already used plain id. `test_calendar_create_grant_covers_attendees` (grant for `primary` covers a create with 2 attendees) passes. |
| m4 | Grants never-expiring by default; wildcard unenforced | **Fixed, verified** | `guard.py`: `Grant.__post_init__` fills `expires_at=0.0` with `now + 600s` (`DEFAULT_GRANT_TTL_SECONDS = 600.0`); `GrantStore.add` raises `ValueError` on unflagged `"*"`; `grant_once` raises unless `allow_wildcard=True`; `covers()` honours `"*"` only when `owner_wildcard` is True. `test_grant_default_expiry_and_wildcard_enforced` passes (default expiry within (0, 600]; both unflagged mint paths raise; flagged wildcard covers). Pre-existing wildcard test now passes `allow_wildcard=True`. |
| m5 | Access-token handoff ad hoc (`_last_access_token`) | **Fixed, verified** | `ConnectFlow.take_access_token(user_id)` (`oauth.py:191`) — per-user, consume-once (`pop`). Grep: `_last_access_token` appears nowhere in `candidate/` (only in the test's comment + `assert not hasattr(flow, "_last_access_token")`). INTERFACE.md §5 + REPORT G-3 name it as the gateway seeding point. Test passes (first take returns the token, second returns `None`, other user returns `None`). |
| m6 | Connection-store file modes | **Fixed, verified** | `oauth.py` `_save_file`: `makedirs` + explicit `os.chmod(dir, 0o700)`; temp file opened with `0o600`, `chmod` 0600 before/after `os.replace`. `test_connection_store_file_modes` asserts `0o600` file / `0o700` dir and passes. |
| m7 | Callback-path mismatch | **Fixed, verified** | `connectors.ts` now uses `` `${window.location.origin}/v1/connectors/callback` ``, matching CONTRACT.md `GET /v1/connectors/callback`. |
| m8 | Surrogate refusal body-only, doc said body/URL | **Fixed, verified** | `base.py` `_request`: `SURROGATE_RE.search(url)` check added alongside the body check, before any transport call. `test_request_refuses_surrogate_in_url` passes (denied, zero transport calls to that host). INTERFACE.md §3 step 2 wording is now accurate. |
| m9 | `github.get_file` raw `binascii.Error` on malformed base64 | **Fixed, verified** | `github.py` `get_file`: whitespace-stripped, `b64decode(..., validate=True)` wrapped in try/except → `ConnectorError("provider_error")`. `test_github_get_file_malformed_base64` passes: `"!!!not-base64!!!"` → `provider_error`; newline-wrapped real GitHub base64 still decodes to `"hello world"`. |
| m10 | 403/429 + `Retry-After` secondary limits fell through to `provider_error` | **Fixed, verified** | `base.py` `_check`: `403/429` with a `retry-after` header → `rate_limited` (retryable) before the primary-limit `403 + Remaining: 0` branch; bare `429` still maps to `rate_limited`. Header lookups use lower-cased keys, matching both transports (both lowercase headers). `test_github_secondary_rate_limit` passes (403 + `Retry-After: 120`, Remaining 4999 → `rate_limited`, retryable, message contains `120`). |
| m11 | State expiry untested | **Fixed, verified** | `test_oauth_state_expiry` sets a pending state's `expires_at` in the past → `finish_connect` raises `denied`, zero token-endpoint calls. Passes. |
| m12 | `add_json` type hint `dict` but called with lists | **Fixed, verified** | `http.py`: `payload: dict | list`. |

## 4. The deliberate non-fix: `delete_event` non-idempotency — ACCEPTED

The fix round left repeat-delete behaviour unchanged (repeat delete →
404 `not_found`), on the grounds that REPORT only ever claimed
idempotent *create* and changing delete semantics is a
provider-behaviour decision, not a review condition. **I agree.**
Independent probe (fresh copy): first delete → `{"deleted": True}`;
repeat delete against a 404 stub → `ConnectorError("not_found")`.
Verification: original REVIEW §2 claim 16 already recorded that
REPORT claims idempotency for create only; no condition C1–C5 required
idempotent delete. Treating 404-as-success would mask genuine
wrong-id / wrong-calendar errors (a 404 cannot distinguish "already
deleted" from "never existed"), and Google's own API returns 404/410
for a deleted event — the connector faithfully surfaces provider
semantics. If the program later wants idempotent delete, that is a
deliberate product decision (e.g. treat 404 as success only when the
event id was previously deleted by this system), not a defect to fix
silently. **Not a condition. No defect recorded.**

## 5. New defect found by this review

### d1 (minor, remaining condition C6) — `finish_connect`'s Google no-refresh-token fallback still uses key-existence `vault.has()`

- **Location:** `candidate/hermes/tools/connectors/oauth.py:260`:
  `elif not self.vault.has(user_id, "google.refresh_token"):` — the
  only `vault.has()` call site in candidate code.
- **Why it matters:** `revoke()` invalidates by overwriting the vault
  entry with `""` (W23 Vault has no delete API, G-6), so the key still
  exists and `has()` still returns True. If a later `finish_connect`
  gets a token response with **no** `refresh_token`, the fallback
  treats the empty entry as a valid pre-existing credential and records
  the connection as `connected` — while `is_connected()` (correctly,
  per C2) resolves the entry, finds `""`, and reports disconnected.
- **Proven by independent probe** (fresh copy, not a suite test):
  connect → revoke (`is_connected` False) → reconnect with a token
  response containing only `access_token` → `finish_connect` returned
  a connection, `list_connections` showed `['gmail']`, yet
  `is_connected()` was `False` and the resolved refresh value was `""`.
- **Severity:** minor and fail-closed at the connector layer — no
  emptied credential is ever sent, and every connector call is denied
  with `not_connected`. The harm is a stale "connected" record (plus a
  parked access token the gateway could seed, usable for ~1 h before
  calls start failing). Trigger is narrow: Google returns a fresh
  refresh token on re-connect when `prompt=consent` is set (as here),
  so the fallback fires only if Google omits it anyway — but the
  fallback branch exists precisely for that case, and it is exactly
  where fail-closed matters. It is also the one clause of original C2
  ("treat `""` as absent in `vault.has()`/refresh") the fix round did
  not apply to this call site.
- **Fix:** in `oauth.py`, replace the `has()` check with a
  resolve-and-nonempty check (resolve the stored refresh token via its
  surrogate and require a non-empty value). Do **not** change
  `vault.py` — it must stay a verbatim W23 copy. Add the test
  described in C6. (One line of logic + one test; no redesign.)

No other new defects found. In particular, probes confirmed: GitHub
revoke parity (probe A), empty app client id/secret rejected
pre-network (probe B), and no approval→grant redemption path exists
 anywhere in candidate code (§2, C4).

## 6. Hygiene / de-link / cleanliness (re-verified)

- **Group dir:** exactly **21 files**, matching REPORT §7 (20 listed)
  + `REVIEW.md`; none added or removed by the fix round. **0**
  `__pycache__` / `.pytest_cache` / `*.pyc` artefacts. This review ran
  the suite only from `/tmp/g3a-delta`, never against the group dir;
  the group dir is clean after this review (re-checked: 0 artefacts,
  21 files).
- **Vault de-link:** copy md5 `e9b99161f3cd7f14a3aa6d175f05c673` =
  W23 source md5; inodes differ (source `5191725`, copy `5424543`);
  **0** hardlinked files in the group dir; W23 source mtime
  `2026-11-10 22:18` unchanged since the original review; copy inode
  unchanged from the original review — the fix round did not touch the
  vault copy. (`cmp`-identical was established in the original review;
  md5 equality re-verified here.)
- **No plaintext credentials:** tightened grep over `candidate/` +
  `tests/` for `ghp_`/`gho_`/`ya29.`/`AIza`/`xox[baprs]-`/PEM
  `password=`/`api_key=` literals → **0 hits**. (A loose `sk-` grep
  matches only the words "ask-as-choices" and "task" — false
  positives, not secrets. Test fixtures use inert placeholders like
  `test-client-id`, in `tests/`, not `candidate/`.)
- **No live writes:** no live paths, PIDs, or restart commands in the
  build; nothing outside the group dir was touched by the fix round as
  far as the group dir shows, and this review wrote only
  `REVIEW-DELTA.md` (this file) into the group dir plus scratch in
  `/tmp`.
- **No claim depends on a failed command:** the fresh suite run passed
  (45/45, exit 0); every probe in §2/§4/§5 returned a definitive
  result; the one "failure" observed is probe C demonstrating defect
  d1 — a successful probe of a defect, not a failed verification step.

## 7. Claim classification (fix-round claims in REPORT §8)

| Fix-round claim | Class | Basis |
|---|---|---|
| C1: both Google token calls form-encoded; GitHub untouched; two new stub tests | **Verified** | Code read + tests pass (§2, C1). |
| C2: revoke disconnects; refresh rejects empty resolved values pre-network; GitHub consistent | **Partially Verified** | All operative checks verified by code read, suite tests, and independent probes A/B (§2, C2). Weakened by **d1**: the `finish_connect` fallback still uses key-existence `vault.has()` (one call site), proven to yield a connected-record/disconnected-connector inconsistency. |
| C3: counts corrected; both methods registered (14 tools) + CONTRACT + routing test | **Verified** | Recount + registry/CONTRACT read + routing test (§2, C3). |
| C4: G-8 recorded; INTERFACE §3/§5 + §4 table noted | **Verified** | G-8 + INTERFACE + claim table read; grep confirms no redemption path (§2, C4). |
| C5: suite re-run fresh, 45 passed | **Verified** | This reviewer's own fresh-copy run: 45 passed, 0 failed, exit 0 (§1). |
| m1–m12 all fixed | **Verified** | Each verified in code + its test (§3). |
| `delete_event` non-idempotency deliberately left as-is | **Verified as a decision; accepted** | Probe confirms repeat delete → `not_found`; reasoning judged sound (§4). |
| W23 vault copy NOT modified; 0 hardlinked files; no live writes | **Verified** | §6. |
| "Nothing left open from REVIEW.md" (§8 footer) | **Partially Verified** | True for C1–C5 and m1–m12 as listed — except d1/C6, the one `vault.has()` call site from original C2's letter, which §8 does not mention. |

## 8. Gaps

G-1…G-8 stand exactly as in REPORT §5 (live provider proof, live
§36/multi-user, gateway wiring, attachment download, Google
verification, vault delete, draft-first send, approval→grant loop).
Nothing in this delta review claims live proof, and nothing in the fix
round added a live claim. d1/C6 is a candidate-level fix, not a live
gap; it should land before any live probe that exercises
revoke-then-reconnect, so the live probe does not inherit a stale
"connected" record.

---

**Final verdict: CONDITIONAL PASS** — one remaining condition, C6 (d1):
replace the `vault.has()` fallback in `oauth.finish_connect` with a
resolve-and-nonempty check and add the revoke→reconnect-without-refresh-token
test. Everything else from REVIEW.md (C1–C5, D1–D2 as fixed, m1–m12)
is verified by this reviewer from a fresh copy.
