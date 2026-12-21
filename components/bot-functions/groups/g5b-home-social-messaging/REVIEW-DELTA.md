# G5b — INDEPENDENT DELTA REVIEW (fix-round verification)

**Group:** G5b (home 23, social/music 24, outbound messaging 25, vault + export parts of 26).
**Reviewer:** independent subagent (did not build this, did not run the fix round).
**Date:** 2026-11-11 ~02:50–03:05 EET.
**Against:** original REVIEW.md (CONDITIONAL PASS, defects D1–D5, minors m1–m12, conditions C1–C6)
and REPORT.md including its appended fix-round section, and DESIGN.md.
**Candidate only — NOT live. Read-only: nothing in the group dir was modified by this
reviewer except this file.**

## Verdict: CLEAN PASS

Every condition C1–C6 is verified by my own independent re-run and probes — not taken
from the fix round's word. All minors m1–m12 check out. The recorded residuals are
honestly recorded and none is claimed done. No new material defect was found.
The two observations in §8 are non-blocking notes, not conditions.

## 1. Method and environment

- **Fresh copy, not in place:** `cp -r candidate tests` to
  `~/workspace/.tmp-g5b-delta/` (workspace scratch, because `/tmp` was 100% full —
  512M tmpfs, 4.6M free — as warned; I deleted nothing in `/tmp` and no other
  agent's dirs). All probes below ran against that fresh copy, never the group dir.
- **Suite (fresh copy): `python3 -m pytest tests/ -q` → 77 passed in 3.05s.**
  Matches the claimed 77 (58 original + 19 new); `grep -c "^def test_"` over
  `tests/` independently counts 77 test functions.
- **Independent probes:** I wrote my own probe script (`~/workspace/.tmp-g5b-delta/probe.py`,
  plus `verify_ts.mjs`) reproducing the original reviewer's D1 attack and the C2/C3/C4
  claims from scratch, using fresh fixtures — I did not re-run the fix round's tests
  and call that verification.
- **TypeScript:** isolated `tsc --noEmit --strict` with TypeScript 5.9.3, run via the
  existing read-only install at `/tmp/g5b-tsx/node_modules/typescript/bin/tsc`
  (the fix round's own install; executed read-only, nothing deleted or modified).
- **W23 original:** md5 `e9b99161f3cd7f14a3aa6d175f05c673` — unchanged, exactly the
  md5 the original review recorded. Not touched.
- **De-link:** `find . -type f -links +1` → 0 files; `find . -type l` → 0 symlinks.
  Inodes differ between the copy and the W23 original (expected: the copy now
  deliberately diverges by the one recorded flag; byte-identity is no longer
  claimed and no longer expected).

## 2. Conditions C1–C6 — all PASS (verified independently)

### C1 — D1 fixed: `send_gate.execute()` binds the approval to the conversation — PASS
- **My own reproduction of the original attack:** Slack approval (recipient `C9`,
  body `HELLO-SLACK`, purpose "slack test") executed against a WhatsApp conversation
  (recipient `+201`) → refused with `SendNotApproved`
  ("approval … is for slack to C9 … but conversation … is whatsapp to +201 …
  approval does not authorise this send"), **0 provider calls**. The correct
  Slack execute afterwards still succeeded (1 call, body `HELLO-SLACK` to `C9`) —
  the refused attempt did **not** consume the grant.
- Code read: `execute()` checks, before any provider call and before grant
  consumption, channel (parsed from `action="send_<channel>"`), recipient
  (`destination`) and purpose against the conversation, AND the stashed
  `propose()` args (channel/recipient/purpose/`conversation_id`) against the
  same conversation; an approval with no stashed args authorises nothing.
- **Second bug (re-proposal stash overwrite):** verified — proposing an identical
  send twice returns the same `approval_id` AND the same `conversation_id`
  (fingerprint computed before tracking; pending approval with a live stash is
  reused whole). The fingerprint now includes `template_params` (see C2).
- The fix round's regression tests for this exist and pass in the fresh suite
  (`test_cross_channel_execute_refused_both_directions`,
  `test_cross_recipient_execute_refused`).

### C2 — D2 fixed: `template_params` in the idempotency key AND the fingerprint — PASS
- **Probe, not just reading:** `idempotency_key(...)` for template `hello_world`
  with params `["1001"]` vs `["1002"]` gives different keys
  (`b8342e67…` vs `838c92e0…`). Through the gate, the two proposals get different
  approval ids and **both send** — 2 provider calls, bodies carrying params
  `1001` and `1002` respectively. Identical re-proposal still reuses the pending
  approval (no duplicate send).
- Code read: `whatsapp.py:90` hashes `(user, to, template, body, canonical-JSON(params))`;
  `send_gate.py` fingerprint is `(channel, recipient, template, template_params, body)`;
  params are also carried in the approval record's `args`. `send()` passes params
  through to the key and the payload.

### C3 — D5 fixed: the `__repr__` leak, in this group's copy — PASS
- **Diff (mine, not theirs):** `diff -u <W23 original> candidate/hermes/sentinel/vault.py`
  shows **exactly one changed line** — `_secrets: dict = field(default_factory=dict)`
  → `field(default_factory=dict, repr=False)` (plus the on-line comment recording
  the divergence). Nothing else differs. The replacement test
  `test_w23_vault_copy_differs_only_by_recorded_repr_fix` enforces exactly this
  (constructs the expected text by that single substitution and asserts equality).
- **Leak closed, probed:** `repr(Vault)` after storing `SECRET-TOKEN-ABC123` →
  `Vault()`, no secret. `repr(BaseConnector(...))` and `repr(FacebookConnector(...))`
  and `repr(PairingStore(...))` — none contains the secret (vault field is
  `repr=False` in `base.py:195`, `pairing.py:63`). Defense-in-depth `repr=False`
  confirmed by grep on `UserVault._entries/_verifiers/_failed_unlocks`,
  `FollowUpTracker` stores, `ApprovalChannel._requests`, `GrantStore._grants`.
- **W23 follow-up:** recorded in REPORT.md fix-round §C3 and follow-up #1 as
  FILED HERE, NOT LANDED; the W23 original is untouched (md5 above). Honest.
- **Residual `repr(ApprovalRequest)` / `repr(Grant)`:** confirmed by probe — they
  still show destination / purpose / `args_summary` (e.g. `recipient=+201,
  template=hello_world, template_params=['1001']`). **Judgment: acceptable.**
  No credential material, no token, no blob, no verifier is in them; destination
  and purpose are exactly what an approval UI must display to the user anyway.
  Hardening (redacting the body summary) remains a fair follow-up, not a condition.

### C4 — D3 fixed: verify-before-set unlock + slow verifier — PASS
- **Probe:** first `verify_or_set_auth_verifier(user, good)` → True (setup).
  Wrong verifier → False, and the stored verifier still verifies with the good
  password afterwards (never clobbered). `set_auth_verifier(user, bad)` with a
  different verifier stored → raises `ValueError` (refuses overwrite); re-setting
  the same value is a no-op per code. **Lockout:** 5 consecutive wrong attempts
  via the unlock path → locked; the correct password then also returns False
  until the window passes. `check_auth_verifier` uses `hmac.compare_digest`.
- **Slow KDF, byte-identical both sides — proven, not assumed:**
  `derive_auth_verifier("correct-horse", "c2FsdDEyMw==")` in Python (PBKDF2-HMAC-SHA256,
  600,000 iterations, salt `selena-vault-auth-v2:<salt>`) =
  `9ed12516dd0a5bd5ecc50297d5a7ea0ace7c51375df19222ca9b243d3f33b92b`.
  The identical computation executed in Node 24 WebCrypto (`crypto.subtle.deriveBits`,
  PBKDF2, 600k, SHA-256, same salt bytes, 256 bits, hex) returns the **same**
  `9ed12516…` string. The TS `deriveAuthVerifier` in `vault-client.ts` uses
  exactly those parameters. Single-SHA-256 (v1) differs and is no longer accepted
  (test `test_auth_verifier_is_a_slow_kdf_not_single_sha256` passes).
- **UI flow read:** `vault-view.tsx` `unlock()` calls `vaultApi.verifyVerifier()`
  on every unlock and calls `setVerifier()` **only** when the server reports
  `reason === "no_verifier"`; wrong/locked shows an error and sets no key.
  (Minor note, §8: it derives the vault key before verifying — wasted KDF work
  on a wrong password, but the key is never stored; fail-closed.)
- The `/verifier/verify` HTTP route itself is still deploy wiring (gap #3) —
  honestly recorded in REPORT.md and in `vault-client.ts` ("Server contract
  (REST wiring, gap #3)"). No claim says the route exists.

### C5 — D4 fixed: camera proxy built (preferred option) — PASS
- New handler `connectors/home/camera_proxy.py::proxy_camera_image()` read:
  re-checks the sensitive camera grant before any network call, resolves the
  HA token at the boundary, fetches `GET {hub}/api/camera_proxy/{entity_id}`
  through the connector transport, returns `(status, content_type, bytes)`;
  hub 401 surfaces as "expired or revoked — re-pair the hub".
- `HomeAssistantConnector.camera_snapshot()` now returns the Selena-side URL
  `/api/v1/home/devices/{entity_id}/snapshot-image` (verified via
  `proxy_snapshot_url()` probe and the passing snapshot tests); the raw hub URL
  never reaches the browser. The UI renders `snapshot_url` from the response.
- **Route honestly recorded as wiring, not built:** `camera_proxy.py` docstring,
  `home_control.py:136-137`, `home-client.ts:9-13`, and REPORT.md fix-round §C5 /
  follow-up #3 all state the HTTP route `GET /api/v1/home/devices/{id}/snapshot-image`
  is deploy wiring (gap #3). No claim anywhere says the route exists. The
  handler tests pass (`test_camera_proxy_fetches_bytes_with_token`,
  `test_camera_proxy_refused_without_grant_or_pairing`,
  `test_camera_proxy_401_is_expired_credential`,
  `test_camera_snapshot_returns_proxy_url_not_hub_url`).

### C6 — full suite re-run fresh — PASS
- Fresh copy (`~/workspace/.tmp-g5b-delta`): **77 passed in 3.05s**, stub-only,
  no network (same as the fix round's 77; in-place count not re-taken because the
  fresh copy is the authoritative one and the task forbids running against the
  group dir). `py_compile` clean on the checked candidate files. No plaintext
  credentials in candidate code (only fake `tok-*` / `ha-token-*` / `xoxb-test`
  values and the docstring placeholder).

## 3. Minors m1–m12 — all verified

| # | Disposition | My check |
|---|---|---|
| m1 | FIXED | 21 `TOOL_RISK` entries; 21 public wrappers, exact 1:1 match (my own count: risk-only ∅, wrapper-only = private `_require` + `_pair_hub_for_ui_wiring`). The 5 added wrappers exist. Suite test passes. |
| m2 | FIXED | `grep -rn social_tools candidate/` → zero references. 4 docstring refs now say `tools/g5b_tools.py`. |
| m3 | FIXED | `mark_sent` is PENDING → SENT; new `mark_acknowledged()` is SENT → AWAITING_REPLY; the gate calls both (provider Response = ack). `resolve()` refuses from SENT; `sweep_expired`/`ingest_inbound` handle SENT. Test passes. |
| m4 | FIXED | `is_connected()` resolves the credential and rejects empty / `"__REVOKED__"` (`base.py:213-224`); `_resolve_credential` raises `CredentialMissing` for them too. After unpair, connected is False (test passes). |
| m5 | FIXED | `export.py`: `_last_export_at` stamped only at line 119, after the ZIP is built successfully; tripwire/failing-provider paths return before it. Test passes. |
| m6 | FIXED | `_PROPOSAL_ARGS` entries carry `"at"`, are popped on successful execute, swept by `_evict_stale_proposal_args` after the 600s TTL (run on propose/execute). Test passes. |
| m7 | FIXED by restriction | No `home_pair_hub` tool: absent from `TOOL_RISK`, `hasattr` test asserts absence; pairing enters only via private `_pair_hub_for_ui_wiring` (same implementation, response carries no token). Test passes. |
| m8 | FIXED | `BaseConnector._call` refuses (no transport call) any URL/JSON body containing an unresolved `{{vault:…}}` surrogate (`base.py:259-266`); headers deliberately not scanned (resolved secret lives only in `_auth_headers`). Test passes. |
| m9 | PARTIALLY FIXED, remainder recorded | (a) Placeholder ids (`unknown`/`local`/`anonymous`/`null`, >128 chars) rejected by `validate_user_id` (`base.py:47-61`), used by every `_require_user` and connector construction. (b) No 401→refresh→retry — honestly recorded as a named gap (extends gap #2); a 401 now surfaces fail-closed as "credential expired or revoked — re-connect required" (`base.py:280-290`, camera proxy). Tests pass. A remotely-revoked token still reads as connected until a call 401s — recorded, not hidden. |
| m10 | RE-CHECKED — confirmed | **My own run:** isolated `tsc --noEmit --strict` (TS 5.9.3): **142 errors, zero TS7053, zero syntax errors (no TS1xxx)**. Breakdown exactly as claimed: 120× TS7026 (JSX, no React), 12× TS7006 (implicit-any), 6× TS2307 (missing `@/` alias + React), 4× TS2875 (jsx-runtime) = 142. Every error is in the missing-React classes; no non-React error code appears. The single TS7053 from the original review does not reproduce — artifact of missing React types, as suspected. Full type-check inside the real Next.js tree still owed at install time. |
| m11 | FIXED | Messenger `check_sendable()` enforces opt-in + 24h window, raising `MessengerWindowClosed`; `send()` refuses plain RESPONSE outside the window at send time too; approved `MESSAGE_TAG` is the outside-window path, carried `SendProposal.message_tag` → gate → connector (`messaging_type: MESSAGE_TAG`). Test passes. |
| m12 | RECONCILED | Gap count is **5 and correct**; the brief's "4" was stale (the 5th, webhook signature verification, was in REPORT all along). Gap #3's wording is now extended (also covers `/verifier/verify` and the camera-proxy route) — honest, since those handlers are built but the routes are wiring. |

## 4. G3a overlap — divergence record complete, plan coherent

- REPORT.md's "mechanical (same contract)" claim is **withdrawn** in the fix-round
  section, in DESIGN.md §3, and in `connectors/base.py`'s docstring ("NOT mechanical —
  the reviewer proved the two interfaces divergent … convergence is sequenced
  after the G3a delta review passes"). Verified by reading all three.
- The recorded position is complete and coherent: plain connectors (Facebook,
  Instagram, Spotify, Home Assistant) converge toward G3a v1 (constructor →
  `ConnectorContext`, tuple transport → `HttpResponse`, envelope → coded
  `ConnectorError` + never-raising dispatch, registry authoring); `send_gate`
  stays a separate orchestration layer above connectors (propose/park/execute,
  fingerprint, once-grants, follow-up have no G3a equivalent — extending G3a's
  guard or running two parallel gates would defeat the "one framework" goal);
  user vault + export stay outside G3a by design (G3a INTERFACE.md §6 excludes them).
  Two G3a guarantees were adopted in this round already (m8 surrogate scan, m9a
  strict user-id validation); the remaining two (401→refresh→retry, OAuth refresh)
  are named gaps, not claimed done.
- **Sequencing:** convergence was NOT attempted in this round, and that is
  consistent with the recorded plan (separate integration task after the G3a delta
  review passes). Per the task brief, G3a has ALREADY reached clean PASS, so the
  sequencing condition is now met — but convergence itself remains **outstanding
  integration work**, not a condition for this group's PASS (the original C1–C6
  never included it). It should be scheduled as its own task; this group is
  integratable as-is on its self-contained base in the meantime.

## 5. Residuals — honestly recorded, none claimed done

All four recorded residuals check out as stated in REPORT.md (fix-round follow-ups
#1–#5) and none is claimed done anywhere I read:

1. **W23 `__repr__` fix** — filed, not landed (§C3 above). W23 original untouched.
2. **Token refresh / OAuth refresh flow** — no 401→refresh→retry; fail-closed
   surfacing only (m9 remainder; extends gap #2).
3. **REST route wiring (gap #3)** — handlers built for camera proxy + verifier
   check; HTTP routes (`/snapshot-image`, `/verifier/verify`, `/vault/salt`,
   `/home/*`, export) still deploy wiring.
4. **`repr(ApprovalRequest)` / `repr(Grant)` summaries** — non-secret, hardening only
   (§C3 judgment above).
5. **Live provider proof (gap #1)** and **webhook signature verification (gap #5)** —
   unchanged, still owed. No live claim is made.

## 6. REPORT.md / DESIGN.md hygiene

- **Append-only:** the original report body is intact (58-test claim, byte-identity
  claim, gaps table, findings — all still present as history, matching what the
  original review quoted); the fix-round section is appended after a separator and
  explicitly corrects the record where it changes it ("byte-identical" withdrawn,
  "mechanical" withdrawn, gap #3 extended). History was not rewritten.
- **DESIGN.md:** "mechanical" claim withdrawn (§3 now says DIVERGENT with the
  reviewer's reasons); the send-flow description is corrected (fingerprint now
  `channel+recipient+template+template_params+body`; binding step (4) now states
  channel + recipient + purpose must match on approval record and stashed args).
  The follow-up diagram (`pending → sent → awaiting_reply …`) matches the fixed
  state machine.
- **No claim depends on a failed command.** Every number I re-checked reproduced
  (77 tests, 142 TS errors, one-line vault diff, byte-identical verifier).

## 7. Claim classification (fix-round claims, my verdicts)

| Fix-round claim | Class |
|---|---|
| C1 execute binding + re-proposal reuse | **Verified** (own D1 reproduction + correct-execute-after-refusal + reuse probe) |
| C2 template_params in key + fingerprint, both sends | **Verified** (own probe: keys differ, 2 calls with params 1001/1002) |
| C3 repr leak closed, exactly-one-flag divergence, W23 follow-up filed | **Verified** (own diff, own repr probes incl. connectors/stores; W23 md5 unchanged) |
| C4 verify-before-set + PBKDF2-600k verifier, lockout, UI calls verify first | **Verified** (own probes incl. 5-failure lockout; Node WebCrypto == Python PBKDF2 byte-identical) |
| C5 camera proxy handler + Selena-side snapshot URL, route is wiring | **Verified** (code read + passing tests + route honestly recorded as wiring) |
| C6 77 passed fresh, stub-only, no network | **Verified** (own fresh-copy run: 77 passed in 3.05s) |
| Minors m1–m8, m10, m11 fixed; m9 partial + remainder recorded; m12 reconciled | **Verified** (per-item checks in §3) |
| m10 "every error traces to missing React" | **Verified** for the isolated check (142 errors, all in the four React-missing classes, zero others); full in-tree type-check still owed — as stated |
| G3a divergence record + convergence plan | **Verified** as a record; convergence itself **Unknown / not attempted** (separate task, sequencing condition now met) |
| Residuals (refresh flow, REST wiring, repr summaries, W23 fix, live proof) not done | **Verified** as honestly recorded, not done |
| Any provider works against its live API / REST routes serve the UI | **Unknown** (named gaps #1/#3 — correctly not claimed) |

## 8. Observations (non-blocking, no condition)

1. **`vault-view.tsx` derives the vault key before verifying the password.**
   On a wrong password it runs two 600k PBKDF2 derivations (key + verifier) and
   then returns early without setting the key. Fail-closed and safe; only wasted
   work (~1s of client CPU on a wrong unlock). No change required.
2. **`_PROPOSAL_ARGS` is module-global, shared across gate instances.**
   Approval ids are unique per proposal, so no collision was observed (my C1b
   probe's leftover count of 2 was a previous gate's still-pending entry in the
   same process, evicted by TTL). At deploy time a single gate instance per
   process is the assumed shape; if multiple gates ever share a process, the
   stash should move onto the gate instance. Not a defect in this candidate.
3. **`__pycache__` files (47) exist inside the group dir** from in-place test runs
   by earlier rounds. Harmless build artifacts, not a defect; a clean-up at
   install time would be tidy.

## 9. Remaining work (not conditions for this PASS)

- G3a convergence as its own integration task (sequencing condition now met —
  G3a clean PASS per the program brief; convergence itself not attempted).
- REST route wiring (gap #3), OAuth/token-refresh flow (gaps #1/#2), live provider
  proof (gap #1), webhook signature verification (gap #5), full in-tree type-check
  at install time, W23 `__repr__` fix landing, `ApprovalRequest`/`Grant` repr
  hardening. All already recorded as follow-ups in REPORT.md.
