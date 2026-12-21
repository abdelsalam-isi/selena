# G5b — Home, social/music, messaging, vault/export — IMPLEMENTATION REPORT

**Group:** G5b (functions 23, 24, 25, 26-missing-parts). **Candidate only — NOT live.**
**Date:** 2026-11-11 ~02:40–02:55 EET. **Implementer:** subagent 718a8a23.
**Work dir:** `~/workspace/selena-bot-functions-20261111/groups/g5b-home-social-messaging/`
**Design:** `DESIGN.md` (research-by-meaning synthesis + architecture).

## What was built

### Hermes side (backend) — `candidate/hermes/`

**Shared connector interface — `connectors/base.py`**
- `BaseConnector`: mandatory `user_id` (§36, fail-closed), vault-surrogate
  credentials resolved only at the network boundary, injectable transport
  (`StubTransport` / `SandboxTransport` / `UrllibTransport`), uniform
  `Response` envelope with a `provenance` field (`stub` | `sandbox` |
  `live`) so a stub result can never be mistaken for live proof.
- `SandboxTransport` refuses any host not on the provider's sandbox list.

**Function 23 — home — `connectors/home/`**
- `pairing.py` — per-user hub pairing + per-device grants. Token goes
  straight into the vault; the store holds metadata only. Camera/lock
  grants require `sensitive=True`. Unpair deletes pairing + grants +
  revokes the credential.
- `home_control.py` — Home Assistant REST API client (`/api/states`,
  `/api/services/{domain}/{service}`, camera proxy). Every control call
  re-checks the user's device grant **before** any network call.
  Cameras return a proxy URL + metadata only — image bytes never pass
  through the agent.

**Function 24 — social/music — `connectors/social/`**
- `facebook.py` — Meta Graph API v21.0: profile, pages, posts, page
  publish (page-token surrogate resolved at the boundary).
- `instagram.py` — Instagram Graph API: profile, media, two-step
  container publish, comment replies.
- `spotify.py` — Spotify Web API: profile, search, playlists, playback,
  play/pause (gate-required).

**Function 25 — messaging — `connectors/messaging/`**
- `whatsapp.py` — WhatsApp Business Cloud API. Enforces Meta's rules
  in code: opt-in record, 24 h window for free-form text, approved
  template only outside the window, idempotency keys.
- `messenger.py` — Messenger Send API (approval-only, opt-in-checked).
- `slack.py` — Slack Web API `chat.postMessage` (approval-only).
- `followup.py` — conversation follow-up tracker: state machine
  `pending → sent → awaiting_reply → replied → resolved | expired`;
  inbound replies matched by thread id; unmatched replies kept, never
  dropped; expiry is a recorded terminal outcome. Per-user scoped.
- `send_gate.py` — **the single send path.** Policy pre-check → Sentinel
  approval request (fingerprint-bound) → turn parks → user settles via
  the out-of-chat approval channel → grant verified → credential
  resolved → one idempotent send → conversation tracked. Any execute
  without an APPROVED approval raises `SendNotApproved`. There is no
  other send path: every connector's send refuses calls without an
  approval id. The live WhatsApp fast-chat (user↔bot) was **not** touched.

**Function 26 missing parts — `sentinel/`**
- `user_vault.py` — user-facing vault, **blind store**: ciphertext blobs
  + metadata only. There is NO decrypt function in the module (a test
  asserts this by regex). Master password never reaches Hermes; the
  client derives a separate auth verifier (5-failure lockout, 15 min).
  `export_blobs()` returns ciphertext only.
- `export.py` — data-export endpoint (`handle_export`, `GET
  /api/v1/users/me/export` shape): ZIP of per-user JSON sections +
  manifest; providers registered per domain; secret shapes redacted via
  W23 `vault.redact`; cross-user id tripwire fails the whole build;
  1 export/user/hour; audit record returned for the Sentinel log.
- **De-linked copy:** the whole W23 `sentinel/` package was copied with
  plain `cp -r` (no `--link`) into `candidate/hermes/sentinel/`;
  hardlink scan vs the foundation tree: **no shared inodes**.
  `vault.py` is byte-identical to the W23 original (test asserts it);
  `user_vault.py` / `export.py` are new additions in the same package.

**Tool wrappers — `tools/g5b_tools.py`**
- 17 wrappers with a `TOOL_RISK` table (safe / ask / always_ask);
  `send`, publish, camera snapshot and payment-adjacent actions are
  `always_ask`. Every wrapper takes `user_id` first and fails closed.

### Selena side (frontend only) — `candidate/selena/src/`
- `/selena/vault` (`app/selena/vault/page.tsx` +
  `components/selena/vault/vault-view.tsx` + `lib/selena/vault-client.ts`):
  zero-knowledge vault UI. Web Crypto PBKDF2-SHA256 600k iterations →
  AES-256-GCM; unlock, list (metadata only), add (encrypted in-browser),
  reveal/copy (in-memory only), delete, and a "تصدير بياناتي (ZIP)"
  export button. Arabic UI, following the W39 surface conventions.
- `/selena/home` (`app/selena/home/page.tsx` +
  `components/selena/home/home-view.tsx` + `lib/selena/home-client.ts`):
  pair hub (URL + long-lived token), device list with grant flags,
  toggle granted lights/switches, camera snapshot via the authenticated
  proxy. New routes only; nothing existing moved or restyled.

## Tests run (all in-candidate, stdlib-only pytest, no network)

```
python3 -m pytest tests/ -q
58 passed in 0.39s
```

Coverage by file: `test_base.py` (interface/transports/vault-surrogate
handling), `test_home.py` (pairing, grants, control refusals, camera
metadata-only, §36), `test_social.py` (all three providers, page-token
surrogate, container publish flow), `test_messaging.py` (full
propose→approve→execute flow, once-grant consumption, deny/expiry =
no send, direct-send refusal on all three channels, template rules,
follow-up state machine incl. expiry + unmatched replies),
`test_vault_export.py` (blind-store guarantee, verifier lockout,
ZIP/manifest/redaction/tripwire/rate-limit), `test_tools.py` (risk table
completeness, wrapper §36, park→execute via tools).

TSX check: `tsc --noEmit` (TypeScript 5.9.3, isolated, no Next.js
project): **no syntax errors**; only TS2792 "cannot find module"
for the `@/` alias and React types, which resolve inside the Selena
Next.js project, not in this isolated check. Full type-check inside
the web tree is still owed at install time.

Bugs found and fixed during testing (not shipped): fingerprint
`.encode()` bound to the tuple instead of the formatted string
(would have crashed every send proposal); `StubTransport` matched the
shortest URL prefix first (`/me` shadowed `/me/accounts` and
`/ig1/media` shadowed `/ig1/media_publish`) — fixed to
longest-prefix-first; `ExportBuilder` called a missing
`_require_user`; `message_send_execute` was missing from `TOOL_RISK`.

## Named gaps (not faked, not claimed live)

| # | Gap | What unblocks it |
|---|---|---|
| 1 | **Live provider proof for all 8 connectors** (Home Assistant, Facebook, Instagram, Spotify, WhatsApp, Messenger, Slack) | A real hub / Meta app + test page / Spotify app + test account (Premium for playback) / WhatsApp Business number + approved template / Slack test workspace + per-user OAuth credentials. Each module's `requires_live()` records its own list. All test evidence is `provenance: "stub"`. |
| 2 | **Per-service OAuth (PKCE) connect flow UI** | Provider app registration + redirect URI (owner decision). Interim path built: pasted long-lived token for Home Assistant; token storage/use is done, the redirect dance is not. |
| 3 | **REST route wiring** (`/api/v1/vault/*`, `/api/v1/home/*`, `/api/v1/users/me/export`, `/api/v1/vault/salt`) | Deploy wiring: handlers exist as tool functions + `handle_export`; the HTTP routes + the per-user salt store are not built. The vault UI expects `GET /api/v1/vault/salt` to return the user's salt. |
| 4 | **G3a framework overlap** | G3a builds a connector framework in parallel. This group's `base.py` is self-contained by design; re-basing these connectors onto G3a's framework is mechanical (same contract) and is owed once G3a lands. |
| 5 | **Webhook signature verification** for inbound replies | Deploy wiring: `followup.ingest_inbound` assumes the caller verified the provider signature. |

## Findings for the deploy-time / reviewer record

1. **Inherited W23 finding — Vault dataclass repr leaks secrets.**
   `sentinel/vault.py` (W23, byte-identical copy) is a `@dataclass`
   whose default `__repr__` prints `_secrets`, including real values.
   `repr(connector)` / `repr(store)` therefore leak credentials if ever
   logged. Nothing in this group logs those reprs (tests assert the
   connector holds no token attribute of its own), but the copy was
   deliberately left byte-identical; a `__repr__` override (or
   `field(repr=False)`) belongs in the W23 module at deploy time.
2. **Home Assistant has no RBAC** (verified by web research): isolation
   is enforced in Selena's pairing/grant layer, never delegated to the
   hub. A grant-less device is visible but not controllable; a camera
   without a sensitive grant returns nothing.
3. **Spotify has no sandbox** — read calls need a free account, playback
   proof needs Premium (recorded in `requires_live()`).

## Claim classification

| Claim | Class |
|---|---|
| 58/58 pytest pass, stub-only, no network | Verified |
| §36 isolation enforced in code (cross-user tests) | Verified |
| No unapproved send path exists (direct-send refusal tests on all 3 channels) | Verified |
| Vault is server-blind (no decrypt def/call in `user_vault.py`) | Verified |
| De-linked copy, no shared inodes | Verified |
| TSX syntax-clean (isolated tsc, no syntax errors) | Partially Verified (full type-check inside the Next.js tree still owed) |
| Any provider works against its live API | Unknown (named gap #1 — stub-proven only) |
| REST routes serve the UI | Unknown (named gap #3 — wiring not built) |

## Rules compliance

- Built on a separate copy only, in this group dir; foundation tree and
  original candidates untouched (hardlink scan clean).
- No live writes, no deploys, no restarts, no service stops. No network
  calls in tests or implementation (except the two research web
  searches). No credentials stored or logged in plaintext anywhere in
  this group (all provider tokens in tests are fake `tok-*` values).
- Selena kept frontend-only; all logic is Hermes-side.

---

# FIX ROUND — response to the independent review (REVIEW.md, CONDITIONAL PASS)

**Date:** 2026-11-11 ~02:55–03:05 EET. **Implementer:** fix-round subagent.
**Scope:** this group dir only; no live writes, no deploys, no restarts, no
service stops. The W23 original was NOT touched (see §C3). This section is
appended only — the report above is history and is not rewritten; where it
is corrected, this section says so explicitly.

## Conditions C1–C6 — all fixed

### C1 — D1 fixed: `send_gate.execute()` now binds the approval to the conversation
- `execute()` verifies, BEFORE any provider call and WITHOUT consuming the
  grant: the approval's channel (from `action="send_<channel>"`), recipient
  (`destination`) and purpose all match the conversation, AND the exact send
  args stashed by `propose()` belong to that same conversation id. Any
  mismatch raises `SendNotApproved`. An approval with no stashed args (not
  created by this gate's `propose()`) authorises no send at all.
- Real bug found while fixing: re-proposing an identical send used to create
  a second tracker conversation and OVERWRITE the stash, orphaning the first
  conversation — the binding check made that visible. `propose()` now
  computes the fingerprint first and reuses the whole parked turn
  (approval + conversation + stash) for an identical re-proposal.
- Regression tests (`test_messaging.py`):
  `test_cross_channel_execute_refused_both_directions` (the reviewer's exact
  reproduction — Slack approval C9/HELLO-SLACK against a WhatsApp
  conversation and vice versa: refused, zero provider calls, grants
  unconsumed, both correct executes still work with their own bodies);
  `test_cross_recipient_execute_refused` (same channel, different number).

### C2 — D2 fixed: `template_params` in the idempotency key AND the fingerprint
- `WhatsAppConnector.idempotency_key()` now hashes
  `(user, to, template, body, canonical-JSON(template_params))`; `send()`
  passes the params through. `send_gate`'s fingerprint is
  `(channel, recipient, template, template_params, body)`, and the params are
  also carried in the approval record's `args`.
- Regression test: same template with params `1001` vs `1002` gets different
  approval ids and BOTH send (2 provider calls, params `1001`/`1002` in the
  bodies); identical re-proposal still reuses the pending approval AND the
  same conversation.

### C3 — D5 fixed: the `__repr__` leak, in THIS group's copy (recorded divergence)
- `candidate/hermes/sentinel/vault.py` now sets
  `_secrets: dict = field(default_factory=dict, repr=False)`. The copy
  differs from the W23 original by EXACTLY that one field flag — enforced by
  the replacement test (below). The old "fix it in W23 at deploy time"
  disposition is withdrawn.
- Defense in depth in the same copy: `repr=False` on the vault field of
  `BaseConnector` and `PairingStore`, on `UserVault`'s `_entries` /
  `_verifiers` / `_failed_unlocks`, on `FollowUpTracker`'s conversation /
  unmatched stores, and on `ApprovalChannel._requests` / `GrantStore._grants`
  (user content, not secrets, but it has no business in a repr either).
  `gate.py:176`'s `repr(exc)` audit logging is now harmless for this class
  of leak: no secret-bearing object in the copy prints secrets any more.
- Tests: `test_vault_repr_leaks_no_secret` (vault/connector/store),
  `test_user_vault_repr_leaks_no_blob_or_verifier`, and the byte-identity
  test is REPLACED by
  `test_w23_vault_copy_differs_only_by_recorded_repr_fix` (asserts the copy
  equals the W23 original with exactly the one-line `repr=False` change).
- **Recorded divergence (explicit):** this group's `vault.py` is NO LONGER
  byte-identical to the W23 original, by design. The de-link (no shared
  inodes) is unchanged.
- **Follow-up filed against the W23 module (NOT done here — the W23 original
  is outside this group dir and was not touched):** apply the same
  `field(repr=False)` to `_secrets` in
  `~/workspace/muse-replication-program-20261110/parallel/sentinel-surfaces/candidate/hermes/sentinel/vault.py`
  (and audit any other W23 dataclass holding the vault), so the next re-copy
  converges and no other group inherits the leak. Owner: whoever owns the
  W23 foundation tree. Status: FILED HERE, NOT LANDED.
- Residual, noted honestly: a DIRECT `repr(ApprovalRequest)` /
  `repr(Grant)` still shows its (non-secret) destination / purpose / body
  summary — the request's `args_summary` is not redacted. No credential
  material is in it, but a future hardening pass could redact it.

### C4 — D3 fixed: vault unlock is verify-before-set + slow verifier
- Server (`sentinel/user_vault.py`):
  `verify_or_set_auth_verifier()` is the unlock path — first unlock (no
  verifier stored) establishes it; afterwards the supplied verifier is
  CHECKED (lockout enforced by `check_auth_verifier`, now constant-time via
  `hmac.compare_digest`) and a wrong password NEVER touches the stored
  verifier. `set_auth_verifier()` now refuses to overwrite a different
  stored verifier (first-time setup only; re-setting the same value is a
  no-op). `has_auth_verifier()` exposes first-setup vs verify.
- Slow verifier: `derive_auth_verifier()` — PBKDF2-HMAC-SHA256, 600,000
  iterations, domain `selena-vault-auth-v2` — the same standard as the
  vault key. It is a reference implementation of what the browser computes;
  the server never receives a master password. Single-SHA-256 (v1) verifiers
  are no longer accepted; nothing is live, so there is no v1 store to
  migrate.
- Client (`vault-client.ts` / `vault-view.tsx`): `deriveAuthVerifier` now
  derives 256 bits via PBKDF2-600k (WebCrypto `deriveBits`, hex output,
  byte-identical domain salt to the Python reference); the UI calls the new
  `vaultApi.verifyVerifier()` (POST `/verifier/verify` →
  `{ok, reason: no_verifier|wrong_password|locked}`) on every unlock and
  calls `setVerifier()` ONLY when the server reports `no_verifier`. A wrong
  or locked-out password shows an error and unlocks nothing.
- Tests: `test_verify_before_set_wrong_password_never_clobbers`,
  `test_wrong_password_reaches_the_five_failure_lockout` (5 failures via
  the unlock path → locked; right password fails until the window passes),
  `test_auth_verifier_is_a_slow_kdf_not_single_sha256` (exact PBKDF2
  output, differs from the v1 SHA-256 value). The REST route
  `/verifier/verify` itself is still deploy wiring (gap #3) — the
  server method and the client call are built; the HTTP route is not.

### C5 — D4 fixed: the camera proxy route is BUILT (preferred option)
- New handler `connectors/home/camera_proxy.py::proxy_camera_image()`:
  re-checks the sensitive camera grant before any network call, resolves
  the HA token at the boundary, fetches
  `GET {hub}/api/camera_proxy/{entity_id}` through the connector's
  transport, returns `(status, content_type, bytes)` for the deploy wiring
  to serve. 401 from the hub surfaces as expired/revoked credential.
- `HomeAssistantConnector.camera_snapshot()` now returns the Selena-side
  URL `/api/v1/home/devices/{entity_id}/snapshot-image` — the raw hub URL
  is never exposed to the browser any more (an `<img>` cannot send the
  hub's Bearer token). The UI (`home-client.ts` / `home-view.tsx`) already
  renders `snapshot_url`; its comment now states the proxy contract.
  The HTTP route `GET /api/v1/home/devices/{entity_id}/snapshot-image`
  itself is deploy wiring (gap #3) — the handler is built and tested.
- Tests (`test_home.py`): `test_camera_snapshot_returns_proxy_url_not_hub_url`,
  `test_camera_proxy_fetches_bytes_with_token` (bytes + Bearer header +
  exactly 1 transport call), `test_camera_proxy_refused_without_grant_or_pairing`
  (403, zero calls), `test_camera_proxy_401_is_expired_credential`.

### C6 — full suite re-run from a fresh copy
- In place: `python3 -m pytest tests/ -q` → **77 passed** (58 original + 19
  new regression tests), stub-only, no network.
- Fresh copy (`cp -r candidate tests` to a clean directory, re-run there):
  **77 passed in 2.08 s**. The reviewer's D1 reproduction was additionally
  re-run standalone against the fresh copy: Slack approval (C9,
  HELLO-SLACK) executed against a WhatsApp conversation is refused with
  `SendNotApproved` and 0 provider calls.

## Minors m1–m12 — disposition

| # | Disposition |
|---|---|
| m1 | FIXED — the 5 orphan `TOOL_RISK` entries now have wrappers: `social_list_posts`, `social_list_playlists`, `social_publish_media`, `spotify_pause`, `vault_delete_entry`. New test asserts the risk table and the public wrappers match 1:1 (no orphans either way). |
| m2 | FIXED — all 4 docstring refs `tools/social_tools.py` → `tools/g5b_tools.py` (facebook ×2, instagram, spotify). Grep confirms no `social_tools` reference remains in the candidate. |
| m3 | FIXED — `SENT` is a real state: `mark_sent` is PENDING → SENT, new `mark_acknowledged()` is SENT → AWAITING_REPLY (the gate calls both — the provider Response is the ack). `resolve()` still refuses from SENT; `sweep_expired` and `ingest_inbound` both handle SENT. Test: `test_followup_sent_state_is_entered`. DESIGN.md's diagram was already correct and is unchanged. |
| m4 | FIXED — `is_connected()` now resolves the credential and rejects empty / `"__REVOKED__"` values; `_resolve_credential()` raises `CredentialMissing` for them too. After unpair, `is_connected()` is False and resolving fails (test added). The `"__REVOKED__"` marker itself stays (W23 vault has no delete) but is now treated as absent everywhere. |
| m5 | FIXED — the hourly slot is stamped only AFTER a successful build; a tripwire failure burns nothing. Test: `test_export_failed_build_does_not_burn_hourly_slot`. |
| m6 | FIXED — `_PROPOSAL_ARGS` entries carry a timestamp, are popped on a successful execute, and are swept when older than the 600 s approval TTL (`_evict_stale_proposal_args`, run on propose/execute). Test: `test_proposal_args_evicted_after_execute_and_when_stale`. |
| m7 | FIXED by restriction — `home_pair_hub` is REMOVED as an agent tool (gone from `TOOL_RISK`; `hasattr(T, "home_pair_hub")` is False). Pairing enters only via the UI connect flow, which calls the private wiring helper `_pair_hub_for_ui_wiring` (same implementation, response carries no token). Test updated to the helper + the absence assertions. |
| m8 | FIXED — `BaseConnector._call` refuses (no transport call) any request whose URL or JSON-serialised body contains an unresolved `{{vault:…}}` surrogate. Headers are deliberately not scanned (`_auth_headers` carries the resolved secret there, and only there). Test: `test_unresolved_surrogate_in_body_or_url_refused`. |
| m9 | PARTIALLY FIXED, remainder recorded — (a) placeholder user ids (`unknown`/`local`/`anonymous`/`null`, >128 chars) are now rejected by shared `connectors.base.validate_user_id`, used by every `_require_user` in the group and by connector construction/calls. (b) There is still NO 401→refresh→retry flow — OAuth refresh is not built (gap #2). What changed: a 401 is now surfaced fail-closed as "credential expired or revoked — re-connect required" instead of a generic provider error, in both `_call` and the camera proxy, and `is_connected()` no longer claims a revoked credential is connected. A remotely-revoked (not locally-unpaired) token still reads as connected until a call 401s; full refresh/retry remains a named gap (extends gap #2). Test: `test_401_surfaces_as_expired_credential`, `test_placeholder_user_ids_rejected`. |
| m10 | RE-CHECKED — TS7053 does NOT reproduce. Isolated `tsc --noEmit` re-run with TypeScript 5.9.3 (same version as the reviewer, `--strict`): **142 errors, zero TS7053, zero syntax errors (no TS1xxx)**. Breakdown: 120× TS7026 (JSX, no React), 12× TS7006 (implicit-any, consequence of no React types), 6× TS2307 (missing `@/` alias + React modules), 4× TS2875 (jsx-runtime) — every error traces to missing React in isolation, exactly the reviewer's classes; the single TS7053 was an artifact of the missing React types, as the reviewer suspected. Full type-check inside the real Next.js tree remains owed at install time, as before. |
| m11 | FIXED — Messenger's 24 h window is enforced: new `MessengerConnector.check_sendable()` (opt-in + window, raising `MessengerWindowClosed`), called by the gate at propose time; `send()` refuses a plain RESPONSE outside the window at send time too; an approved `MESSAGE_TAG` is the outside-window path, now carried through `SendProposal.message_tag` → gate → connector (the tag had no gate path before). Test: `test_messenger_window_enforced_and_tag_is_the_escape`. |
| m12 | RECONCILED — REPORT's gaps table lists **5** gaps; the review brief said 4. The count is **5 and correct**: the 5th (webhook signature verification) is real and was in REPORT all along. No gap was added or removed by arithmetic; the brief's "4" was stale. Gap #3's wording is extended by this round (it now also covers the `/verifier/verify` endpoint and the camera-proxy route — handlers built, HTTP wiring still owed). |

## G3a overlap — divergence decision + adaptation plan (finding, NOT a rewrite)

The reviewer proved the overlap DIVERGENT, not mechanical (REPORT §4 above
said "mechanical (same contract)" — that claim is WITHDRAWN here and in
`DESIGN.md` §3 and `connectors/base.py`'s docstring). Recorded position,
consistent with the program's canonical-interface decision (G3a
INTERFACE.md v1 is canonical):

**What converges (G5b parts that should adapt toward G3a v1):**
- The plain provider connectors — Facebook, Instagram, Spotify, Home
  Assistant client (constructor `user_id/vault/transport` →
  `ConnectorContext`; transport `(status, payload)` tuple → `HttpResponse`;
  `Response` envelope → coded `ConnectorError` + never-raising dispatch;
  registration via `TOOL_DEFINITIONS` + `registry.dispatch()` for the 17
  tool wrappers) — plus adopting G3a's guarantees G5b lacks (surrogate scan
  of body/URL — DONE in this round as m8 — 401→refresh→retry, OAuth refresh,
  strict user-id validation — DONE in this round as m9a).

**What stays separate (not a G3a convergence target):**
- `send_gate` is an orchestration LAYER ABOVE connectors, not a connector:
  propose/park/execute, fingerprint-bound approvals, once-grant consumption
  and follow-up tracking have no G3a equivalent — G3a's guard cannot express
  them without being extended, and running two parallel gates would defeat
  the "one framework" goal. The send flow stays as G5b's layer, calling
  whatever connectors exist underneath it.
- The user vault (`user_vault.py`) + export (`export.py`) stay outside G3a
  by design — G3a's INTERFACE.md §6 explicitly excludes the user-facing
  vault + export.

**Sequencing:** the convergence itself is NOT attempted in this fix round.
It is sequenced AFTER the G3a delta review passes, as its own integration
task (constructor migration ×8, transport adapter or `_call` rewrite,
error-model conversion, registry authoring, guard-extension decision for
the send layer), with D1 fixed first — D1 is fixed in this round, on the
code being rebased.

## Test results

- `python3 -m pytest tests/ -q` (in place): **77 passed** (58 original + 19
  new: C1 ×2, C2 ×1, C3 ×2 new + 1 replaced (divergence test), C4 ×3,
  C5 ×3 new + 1 modified (snapshot-URL test), m1 ×1, m3 ×1, m5 ×1, m6 ×1,
  m8 ×1, m9 ×2, m11 ×1). Stub-only, no network in tests.
- Fresh-copy re-run (C6): see §C6 above.
- `py_compile` clean on all candidate + test `.py` files. No `social_tools`
  reference remains; no plaintext credential in candidate code (test tokens
  only, `tok-*` / `ha-token-*` / `xoxb-test`).
- TSX: isolated `tsc --noEmit` (TypeScript 5.9.3, `--strict`) re-run after
  the edits: 142 errors, zero TS7053, zero syntax errors — all errors trace
  to missing React in isolation (see m10). Full type-check inside the
  Next.js tree remains owed at install time.

## Follow-ups recorded (not done in this round)

1. **W23 `__repr__` fix** (see §C3): file/land `repr=False` on `_secrets`
   in the W23 `sentinel/vault.py` original + audit other W23 dataclasses
   holding the vault. FILED HERE, NOT LANDED; the W23 original untouched.
2. **Token refresh / OAuth refresh flow** (m9 remainder): 401→refresh→retry
   + per-service OAuth (PKCE) connect flow remain named gaps (#1/#2).
   Fail-closed surfacing is in place; the flow itself is not built.
3. **REST route wiring** (gap #3): handlers now exist for the camera proxy
   and the verifier check (`verify_or_set_auth_verifier`); the HTTP routes
   (`/api/v1/home/devices/{id}/snapshot-image`, `/api/v1/vault/verifier/verify`,
   `/api/v1/vault/salt`, `/api/v1/home/*`, `/api/v1/users/me/export`) are
   still deploy wiring.
4. **`repr(ApprovalRequest)` / `repr(Grant)` body-summary redaction**
   (see §C3 residual): no credential material, hardening only.
5. **Live provider proof** (gap #1) and **webhook signature verification**
   (gap #5): unchanged, still owed.
