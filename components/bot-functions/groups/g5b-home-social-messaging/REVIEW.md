# G5b — INDEPENDENT REVIEW

**Group:** G5b (home, social/music, messaging, vault/export). **Reviewer:** independent subagent (did not build this).
**Date:** 2026-11-11 ~02:45 EET. **Work dir:** `~/workspace/selena-bot-functions-20261111/groups/g5b-home-social-messaging/`
**Candidate only — NOT live. Nothing was changed by the reviewer (read-only).**

## Verdict: CONDITIONAL PASS

The candidate is real, stub-proven, and well-tested for what it claims — but the
send gate's approval binding is broken in a way I proved live in code (D1), and
four further material defects (D2–D5) must be fixed before this group can be
called safe to integrate. Conditions C1–C6 below. No defect touches live
systems: everything is candidate-only.

## 1. Test re-run (fresh copy)

- In place: `python3 -m pytest tests/ -q` → **58 passed in 0.31s**.
- Fresh copy (`cp -r candidate tests` to `/tmp/g5b-review-fresh`, re-run there) → **58 passed in 0.15s**. Confirmed, not taken on trust.
- I read all six test files. They test what REPORT.md says: `test_base.py`
  (interface/transports/surrogate handling, incl. the vault-repr NOTE),
  `test_home.py` (pairing/grants/control refusals/camera metadata-only/§36),
  `test_social.py` (all three providers, page-token surrogate, two-step
  container publish), `test_messaging.py` (full propose→approve→execute,
  once-grant consumption, deny/expiry = no send, direct-send refusal on all
  three channels, template rules, follow-up state machine incl. expiry +
  unmatched replies), `test_vault_export.py` (blind-store guarantee, verifier
  lockout, ZIP/manifest/redaction/tripwire/rate-limit, W23 byte-identity),
  `test_tools.py` (risk-table completeness, wrapper §36, park→execute).
- No network in tests: `UrllibTransport` is imported in `test_base.py` but
  never instantiated anywhere in `tests/`; every provider call goes through
  `StubTransport`. All test tokens are fake (`tok-*`, `ha-token-*`).

## 2. Per-claim verdicts

| Claim | Verdict | Evidence |
|---|---|---|
| 58/58 pytest pass, stub-only, no network | **Verified** | Re-ran twice (in place + fresh copy), both 58 passed |
| §36 isolation enforced in code | **Verified** | Cross-user tests pass; `_check_user`/`_require_user` on every public method I read; surrogate bound to (user, name) in `vault.resolve` |
| Pairing: per-user hub + per-device grants, isolation in Selena's layer not the hub | **Verified** | `pairing.py` read; grant-required-before-network in `home_control.control`; camera/lock grants require `sensitive=True` |
| Home Assistant client re-checks grants before any network call; cameras return proxy URL only, never bytes | **Verified** | `home_control.py` read; `test_control_refused_without_grant` asserts `stub.calls == []`; `camera_snapshot` returns URL + note, no fetch (see D4 for the UI side) |
| Shared connector interface: mandatory user_id, vault surrogates at boundary only, Stub/Sandbox/Urllib, provenance labeling | **Verified** | `connectors/base.py` read; provenance `stub`/`sandbox`/`live` derived from transport; `SandboxTransport` refuses non-allow-listed hosts; resolved secret lives only in a local header dict |
| Facebook Graph page-publish with page-token surrogate | **Verified** | `facebook.py` read; test asserts page token resolves to `Bearer page-secret-token`, unresolvable surrogate refused, no call made |
| Instagram two-step container publish | **Verified** | `instagram.py` read; test exercises create-container → publish with distinct canned responses (this test also pins the longest-prefix fix, §4) |
| Spotify search/playlists/playback | **Verified** | `spotify.py` read; test asserts play body + token + endpoint |
| WhatsApp opt-in + 24h window + approved-template + idempotency in code | **Partially Verified** | Opt-in/window/template rules are in code and tested — but the idempotency key ignores `template_params` (D2) |
| Messenger, Slack behind the single send path; direct sends without approval id refused on all three channels | **Partially Verified** | Refusal is real and tested on all three channels — but the gate's approval binding is crossable (D1), so "no unapproved send" is true only in the weak sense "no send without *some* approval" |
| Send gate: policy → fingerprint-bound approval → park → grant verified → one idempotent send → follow-up tracking | **Partially Verified** | Flow exists and the happy path + deny/expiry paths are tested — but `execute()` never checks the approval against the conversation (D1); fingerprint ignores `template_params` (D2) |
| Follow-up state machine through resolved/expired; unmatched replies kept | **Partially Verified** | `followup.py` read; reply-match/resolve/expiry/unmatched tests pass — but the `SENT` state is never entered (m3); `mark_sent` jumps PENDING → AWAITING_REPLY |
| Live WhatsApp fast-chat NOT touched | **Verified** | No reference to the live fast-chat in candidate code beyond the docstring disclaimer; all candidate files inside the group dir; no live file modified (see §7) |
| Vault is server-blind (no decrypt in `user_vault.py`) | **Verified** | Grep + read: no `def *decrypt`, no decrypt call, no crypto import server-side; test asserts this by regex. `export_blobs()` returns ciphertext only |
| Browser PBKDF2-600k + AES-256-GCM in Selena vault UI | **Verified** | `vault-client.ts` read: `deriveKey({PBKDF2, 600_000, SHA-256})` → AES-GCM 256, fresh 12-byte IV per entry. But the verifier/unlock flow around it is broken (D3) |
| Export: per-user ZIP + manifest, secret redaction, cross-user tripwire, 1/hour limit, audit record | **Verified** | `export.py` read; tests cover ZIP shape, manifest, redaction of surrogate + Bearer shapes, tripwire raising `IsolationViolation`, rate limit at +60s / allowed at +3601s, failing provider → `failed` section, audit dict shape. One wart: m5 (failed build still burns the hour) |
| Selena `/selena/vault` + `/selena/home` routes only, TSX syntax-clean in isolation | **Partially Verified** | Routes are new files only (§7). tsc reproduced by reviewer: TypeScript 5.9.3, **139 errors, zero syntax errors** (no TS1xxx). All errors trace to missing React in isolation (TS2307 react ×2, TS7026 JSX ×120, TS2875 jsx-runtime ×4, TS7006 implicit-any ×12) plus one TS7053 in `vault-view.tsx:289` to re-check in the real tree. Full type-check inside the Next.js tree still owed, as REPORT says |
| De-linked copy: `cp -r`, no shared inodes; `vault.py` byte-identical to W23 original | **Verified** | `vault.py` md5 `e9b99161f3cd7f14a3aa6d175f05c673` — identical to the W23 original at `~/workspace/muse-replication-program-20261110/parallel/sentinel-surfaces/candidate/hermes/sentinel/vault.py` (also the md5 recorded in the G3a/G5a reviews); the test `test_w23_vault_copy_is_byte_identical_to_source` reads that same original and passes. Inode cross-check vs the W23 tree: no shared inode; no file in the group dir has nlink > 1 |
| 4 bugs found and fixed in testing | **Verified** | See §4 — all four confirmed fixed in current code, and the relevant tests would fail on the buggy versions |
| `py_compile` clean; no plaintext credentials anywhere | **Verified** | `py_compile` on all candidate + test `.py` files: OK. Credential grep: only the docstring placeholder `xoxb-…` and fake `tok-*`/`ha-token-*` test values; no real secret material |
| REST routes serve the UI | **Unknown** (named gap) | Correctly NOT claimed: no route definitions exist in candidate code; only docstring mentions of `/api/v1/...`. Handlers exist as tool functions + `handle_export` |
| Any provider works against its live API | **Unknown** (named gap) | Correctly NOT claimed: all evidence is `provenance: "stub"` |

## 3. The 4 bugs found and fixed — confirmed fixed

1. **Fingerprint `.encode()` precedence crash** — `send_gate.py` now formats the
   string first, then `.encode()`s it (`("%s|%s|%s|%s" % (...)).encode()`).
   The end-to-end propose→approve→execute test exercises this path and passes.
2. **Stub shortest-prefix shadowing** — `base.py` `StubTransport.request`
   now takes `max(matches, key=len(prefix))`. Pinned by tests: Facebook
   `/me` vs `/me/accounts` and Instagram `/ig1/media` vs `/ig1/media_publish`
   are both registered and both resolve correctly.
3. **Missing `_require_user` in the export builder** — `export.py` now defines
   `_require_user` and `build()` calls it first.
4. **Missing `TOOL_RISK` entry** — `message_send_execute: "always_ask"` is
   present in `g5b_tools.py`; `test_tool_risk_table_covers_every_wrapper`
   passes (17 wrappers, all covered).

## 4. The inherited __repr__ finding — REAL, and the disposition is wrong

**Verified by direct experiment in this review** (not just by reading):

```
>>> v = Vault(); v.store('u1','home_assistant','SECRET-TOKEN-ABC123')
>>> repr(v)
"Vault(_secrets={('u1', 'home_assistant'): 'SECRET-TOKEN-ABC123'})"
```

`sentinel/vault.py` is a `@dataclass` with `_secrets: dict` and no `__repr__`
override and no `field(repr=False)`. Worse than REPORT states: **every**
connector dataclass holds the vault, so `repr(connector)`,
`repr(PairingStore)`, `repr(HomeAssistantConnector)`, etc. all print every
user's real tokens too (confirmed: `repr(BaseConnector(...))` printed the
same secret). The tests only assert the connector holds no token attribute
*of its own, excluding the vault* (`test_base.py:67`, `test_home.py:33`) —
both tests carry a NOTE acknowledging the leak.

**Is it true nothing in this group logs those reprs?** For G5b's own new
code, yes — I found no `repr(vault)`/`repr(connector)`/`repr(store)` logging
in the new modules. But the copied W23 `gate.py:176` logs `repr(exc)` into
the Sentinel audit on *every* gate decision error, and `audit.py:38` prints
audit records to stdout as a fallback. No current G5b code path raises an
exception carrying a Vault/connector, so the leak is not firing today — but
it is one careless `%r`/f-string/`repr(exc)` in any future wiring or
exception away from dumping all users' tokens into a log. The dangerous
repr exists on the exact objects most likely to be logged while debugging.

**Judgment on the implementer's claim** ("a `__repr__` override belongs in
the W23 module at deploy time", copy left byte-identical): **rejected as a
disposition for this group.** Byte-identity is a de-link hygiene property,
not a safety property; it must not outrank a known live secret leak in the
artifact under review. "Fix it at deploy time" means: whoever integrates
this group inherits a loaded gun with no owner and no ticket — exactly how
such findings get shipped. The fix is two lines (`_secrets: dict =
field(default_factory=dict, repr=False)`), it belongs in this group's copy
now (recorded as a deliberate, named divergence from W23, with the
byte-identity test updated to assert the repr fix instead of byte-identity),
and the same fix must be filed against the W23 module so the next re-copy
converges. This is condition C3. See D5.

## 5. Named gaps — real and complete (with one count correction)

REPORT lists **five** gaps, not four (my brief said four; #5 is real and was
in REPORT's table). All five check out:

1. **Live provider proof for all 8 connectors** — each module's
   `requires_live()` lists account + credential + verification unblockers
   (WhatsApp additionally lists templates; Spotify records no-sandbox +
   Premium-for-playback). Lists are complete for stub→live purposes; they
   mostly also point at gaps #2/#3. Extra unblockers not in the lists:
   token-refresh/expiry handling and rate-limit behaviour (m9).
2. **Per-service OAuth (PKCE) connect flow not built** — confirmed: no
   redirect/callback/token-exchange code anywhere in the group. Interim
   pasted-token path for Home Assistant exists (`pair()` stores the token
   straight into the vault; UI input is `type="password"`, cleared after
   pairing; tool response carries no token — test asserts). It is safe as
   an interim path *for the UI*, but see m7: the `home_pair_hub` tool
   wrapper accepts the raw token as an agent-visible argument.
3. **REST route wiring not built** — confirmed: no route definitions in
   candidate code. Handlers exist as tool functions + `handle_export`; the
   vault UI expects `GET /api/v1/vault/salt` (unbuilt — unlock is blocked
   until it exists, fail-closed) and the home UI expects `/api/v1/home/*`.
   Gap #3 as stated omits the camera-proxy route the home UI assumes (D4).
4. **G3a framework overlap** — confirmed real; see §6. This base is
   self-contained by design.
5. **Webhook signature verification for inbound replies** — confirmed:
   `followup.ingest_inbound` assumes the caller verified the provider
   signature; no verification code exists in the group.

## 6. G3a overlap — DIVERGENT, not mechanical (contrary to REPORT)

REPORT/DESIGN claim re-basing onto G3a is "mechanical (same contract)".
I compared this group's `connectors/base.py` against G3a's `INTERFACE.md`
v1 *and* G3a's `candidate/hermes/tools/connectors/base.py`. The principles
agree, the interfaces do not. Position, exactly:

**What is the same (contract level):** mandatory per-user identity;
vault surrogates resolved only at the network boundary after an allow
decision; injectable stub/sandbox/live transport; provenance so stubs can
never pass as live; §36 keying by `user_id`; stdlib only; live proof as a
named gap. G3a's INTERFACE.md §6 also explicitly does *not* cover the
user-facing vault + export — so `user_vault.py`/`export.py` stay outside
G3a either way, and G5b's messaging sits in a grey area (outbound from
user accounts, not W03 chat transports, which G3a excludes).

**What differs (integration requires changes):**

1. **Construction:** G5b `BaseConnector(user_id, vault, transport,
   credential_name)` built directly, concrete `from sentinel.vault import
   Vault`. G3a `BaseConnector(ctx: ConnectorContext)` with
   `validate_user_id()` (rejects `""`/`unknown`/`local`/`anonymous`/`null`
   and >128 chars) and a duck-typed `VaultLike`. Every one of the 8 G5b
   connectors needs its constructor call sites rewritten.
2. **Transport signature:** G5b `Transport.request(...) -> (status,
   payload)` tuple. G3a `HttpTransport.request(...) -> HttpResponse`
   (`.status`/`.json()`/`.headers`, `timeout` param). A G5b connector
   cannot run on a G3a transport (or vice versa) without an adapter.
3. **Error model:** G5b returns a `Response` envelope and raises
   `IsolationViolation`/`CredentialMissing`/`SendNotApproved`. G3a raises
   `ConnectorError` with stable codes (`not_connected`, `denied`, …),
   `_check()` maps statuses, and `dispatch` never raises — failures are
   `{"ok": false, "error": {...}}` JSON. Different contract for callers.
4. **Write gating:** G5b uses an informational `TOOL_RISK` table plus its
   own `send_gate` propose/park/execute flow with fingerprint-bound
   Sentinel approvals, once-grant consumption, and follow-up tracking.
   G3a uses `guard.DefaultGuard._require_write_allowed` +
   `ALWAYS_ASK_ACTIONS` + `registry.dispatch`. G3a's guard has **no**
   propose/park/execute, no fingerprint, no once-grant consumption, no
   follow-up tracker — G5b's send flow cannot be expressed in it without
   extending G3a's guard (or keeping `send_gate` as a second, parallel
   gate, which defeats the "one framework" goal).
5. **Registration:** G5b tools are free functions taking connector
   instances (`tools/g5b_tools.py`, 17 wrappers, no registry). G3a
   requires `TOOL_DEFINITIONS` + `dispatch()` branches in `registry.py`.
   None of G5b's 17 wrappers is registered anywhere.
6. **Guarantees G5b lacks that G3a has:** no surrogate scan of
   body/URL before sending (G3a `_request` refuses unresolved surrogates
   in payloads and URLs); no 401→refresh→retry; no OAuth refresh flow at
   all (static/long-lived tokens only); `is_connected()` is `has()`-only
   (a revoked/empty credential still counts — same class as G3a's fixed
   D2, and confirmed live here for unpair, m4); placeholder user ids pass
   G5b's `_require_user` (only empty/non-str rejected).
7. **Layout:** G5b `connectors/` at the hermes root vs G3a
   `tools/connectors/`; G3a's INTERFACE.md says "do not invent a second
   framework" — G5b did, deliberately.

**Conclusion:** re-basing is a real rewrite task (constructor migration ×8,
transport adapter or `_call` rewrite, error-model conversion, registry
authoring, guard extension for park/execute/fingerprint/once-grants, vault
import de-coupling), not a mechanical port. It should be scoped and
scheduled as its own integration task, with D1 fixed first (it is in the
code being rebased).

## 7. No live writes / deploys / restarts; Hermes-side only

- Every candidate file lives under the group dir
  (`candidate/hermes/...`, `candidate/selena/src/...`, `tests/`). No file
  outside the group dir was created or modified by this group (the only
  reads outside it are the W23-original byte-identity test and my own
  review scratch in `/tmp`).
- No live service, config, nginx, or restart is referenced anywhere in
  the new code; the only live-path strings are inside the copied W23
  docstrings (`/srv/selena-users`, `:3100`).
- Selena side is two new routes only:
  `src/app/selena/{vault,home}/page.tsx`,
  `src/components/selena/{vault,home}/*-view.tsx`,
  `src/lib/selena/{vault,home}-client.ts`. No existing live file is
  modified, moved, or restyled (the pages say so in their headers, and
  the file list confirms there is nothing else under `candidate/selena`).

## 8. Defects

### Material

- **D1 — `send_gate.execute()` does not bind the approval to the conversation (proven live).**
  `execute(user_id, approval_id, conversation_id)` verifies the approval is
  APPROVED and that *a* live grant exists for the approval's
  (tool, destination, purpose) — then sends via the *conversation's*
  channel/recipient with the approval's stashed body, never checking that
  `conv.channel` matches the approval's channel, `conv.recipient` matches
  `req.destination`, or the purposes match. I proved it: a Slack approval
  (recipient `C9`, body `HELLO-SLACK`) executed against a WhatsApp
  conversation (recipient `+201`) sent a WhatsApp message to `+201`
  containing `HELLO-SLACK`, `ok: True`. An approval granted for send X
  authorizes send Y. This breaks REPORT's "the approval is the authority"
  and "grant verified for this exact send" claims, and the "no unapproved
  send path" claim in its strong sense. Fix: `execute()` must verify
  channel/recipient/purpose agreement (or resolve the conversation from
  the approval — store `conversation_id` on the proposal/approval), and
  add a test that cross-channel/cross-recipient execute is refused with
  no provider call.
- **D2 — WhatsApp idempotency key (and approval fingerprint) ignore `template_params`.**
  `idempotency_key(user_id, to, body, template)` and the `propose()`
  fingerprint hash `(channel, recipient, template, body)` both omit
  `template_params`. Two template sends to the same recipient with the same
  template but different params (e.g. two different order numbers) share a
  key: the second returns the first result and is never sent. Silent
  drop of a legitimate send. Fix: include `template_params` in both hashes,
  with a test.
- **D3 — Vault UI verifier flow is broken end-to-end.**
  (a) `vault-view.tsx` `unlock()` calls `vaultApi.setVerifier(verifier)` on
  *every* unlock and never verifies: a wrong master password "unlocks"
  locally (garbage only surfaces at decrypt time) and **clobbers the
  stored verifier** with the wrong password's hash. (b) The server-side
  `check_auth_verifier` + 5-failure/15-min lockout is unreachable: no REST
  route calls it and the UI never calls it. (c) The verifier itself is a
  single SHA-256 of `password+salt` — fast offline brute-force if the
  verifier store leaks (it is salted per-user, but not slow). Fix:
  verify-before-set (a check endpoint the UI calls before overwriting),
  and derive the verifier through the slow KDF (e.g. HMAC with the
  PBKDF2-derived key) instead of raw SHA-256.
- **D4 — Camera "authenticated proxy" does not exist.**
  The connector correctly returns a URL only, but `home-view.tsx` renders
  `<img src={snapshot_url}>` where the URL is the raw hub URL
  (`https://hub:8123/api/camera_proxy/...`). A real Home Assistant hub
  requires a Bearer token, which an `<img>` cannot send, and there is no
  Selena-side proxy route in the candidate. Camera display cannot work
  live as built; the "authenticated proxy" is assumed, not built. Fix:
  build the proxy route (extends gap #3) or re-scope cameras to
  metadata-only and record the proxy as a named gap.
- **D5 — W23 Vault dataclass `__repr__` leaks real secrets (inherited).**
  See §4. Proven: `repr(vault)` and `repr(any connector)` print every
  stored secret in cleartext. The implementer's "fix it in W23 at deploy
  time" disposition is rejected. Fix in this group's copy now
  (`field(repr=False)` on `_secrets`, or a `__repr__` override), update
  the byte-identity test to assert the repr fix instead of byte-identity,
  and file the same fix against the W23 module.

### Minor

- **m1 — `TOOL_RISK` over-claims the tool surface.** Five risk entries have
  no wrapper function: `social_list_posts`, `social_list_playlists`,
  `social_publish_media`, `spotify_pause`, `vault_delete_entry`. Instagram
  publish, Spotify pause, and vault delete are unreachable via tools
  (connector-only). Add the wrappers or drop the entries.
- **m2 — Wrong module path in docstrings.** `facebook.py` (×2),
  `instagram.py`, `spotify.py` refer to `tools/social_tools.py`, which does
  not exist; the file is `tools/g5b_tools.py`.
- **m3 — Follow-up `SENT` state is dead.** DESIGN/REPORT claim
  `pending → sent → awaiting_reply`, but `mark_sent` jumps PENDING →
  AWAITING_REPLY; `ConvState.SENT` is never entered. Fix the state machine
  or the documented diagram.
- **m4 — `unpair()` leaves `is_connected()` True.** `unpair` overwrites the
  vault entry with `"__REVOKED__"` instead of deleting it (W23 vault has no
  delete); `has()` stays True and `resolve()` returns `"__REVOKED__"`.
  Proven in this review. Blast radius is limited (the deleted pairing makes
  `_hub_url` raise `NotConnected` before any call), but the connected state
  is wrong — same class as G3a's fixed D2. A `resolve()`-then-reject-empty
  check in `is_connected`/`_resolve_credential` fixes it.
- **m5 — Failed export burns the hourly slot.** `ExportBuilder.build`
  stamps `_last_export_at` before providers run, so a tripwire failure
  consumes the user's one-export-per-hour. Stamp after a successful build.
- **m6 — `_PROPOSAL_ARGS` is a module-global dict that is never evicted.**
  Approved send args persist for the process lifetime (unbounded growth;
  stale bodies retained in memory).
- **m7 — `home_pair_hub` tool wrapper takes the raw long-lived token as an
  agent-visible argument.** The token should enter only via the UI connect
  flow; as a tool argument it can land in turn transcripts/logs. Either
  restrict the wrapper or record the deploy-wiring constraint.
- **m8 — No surrogate scan of request bodies/URLs.** G3a's `_request`
  refuses an unresolved `{{vault:…}}` in a payload or URL; G5b's `_call`
  does not. A surrogate inside a message body would be sent to the
  provider as literal text (not resolved — not a leak, but no fail-closed
  refusal either).
- **m9 — No token refresh / 401 handling; weak user-id validation.**
  No connector handles 401→refresh→retry (static/long-lived tokens only);
  `is_connected()` is `has()`-only; `_require_user` rejects only empty /
  non-string ids, so placeholder ids (`"unknown"`, `"local"`,
  `"anonymous"`) pass — G3a rejects them.
- **m10 — TS7053 in `vault-view.tsx:289`.** One non-React-attributable
  type error in the isolated check (indexing `KIND_LABEL`); likely an
  artifact of the missing React types, but it must be re-checked inside
  the real Next.js tree.
- **m11 — Messenger 24h window asserted but not enforced.** The docstring
  says `messaging_type` mirrors the window, but `messenger.send` never
  checks `last_inbound`; outside the window it still sends `RESPONSE`,
  which Meta rejects. Either enforce the window (or a tag requirement)
  like WhatsApp or correct the docstring.
- **m12 — REPORT gap count.** REPORT's table lists 5 gaps; the program
  brief for this review said 4. The 5th (webhook signature verification)
  is real and correctly recorded here as gap #5 — no content is missing.

## 9. Conditions for PASS

- **C1 — Fix D1** (execute binding) + a regression test: cross-channel and
  cross-recipient execute refused, zero provider calls.
- **C2 — Fix D2** (template_params in idempotency key + fingerprint) +
  a regression test: same template, different params, both send.
- **C3 — Fix D5** in this group's copy (`repr=False` on `_secrets`) +
  a test asserting `repr(vault)`/`repr(connector)` contains no secret +
  the W23-module fix filed (or the W23 fix landed and the copy re-taken).
- **C4 — Fix D3** (verify-before-set unlock + slow verifier derivation) +
  a test that a wrong master password does not overwrite the verifier and
  that the lockout path is reachable.
- **C5 — Fix D4** (camera proxy route built, or cameras re-scoped to
  metadata-only with the proxy recorded as a named gap).
- **C6 — Re-run the full suite from a fresh copy after C1–C5** and confirm
  58+ tests green (count will grow with the new regression tests).
- Minors m1–m11: fix or record; m1/m2/m3 at minimum should be recorded
  before integration, since they are contradictions between code, risk
  table, and docs.

## 10. What is genuinely good here (for the record)

- The test suite is honest and well-targeted: 58 tests, stub-only, and the
  tests I spot-checked would fail on the buggy versions of the fixed bugs.
- The de-link is exact (md5-verified against the real W23 original, zero
  shared inodes) and the blind-store guarantee is enforced by absence
  (regex-asserted), not by policy.
- The report's own claim classification is mostly accurate — it does not
  claim live proof or REST wiring it doesn't have, and the gaps are named
  with concrete unblockers.
