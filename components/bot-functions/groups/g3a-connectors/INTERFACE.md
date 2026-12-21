# Shared connector interface (G3a — for other groups building connectors)

**Version 1, 2026-11-11. Candidate only, NOT live.** This is the interface
every Selena connector implements. Booking/commerce (G3b), notes (G4),
social/music, messaging, health, finance, and home-control build against
this file — do not invent a second framework.

## 1. Layout

```
candidate/hermes/tools/connectors/
  __init__.py      # re-exports ConnectorContext, TOOL_DEFINITIONS, dispatch
  errors.py        # ConnectorError + stable codes
  http.py          # HttpTransport protocol, UrllibTransport, StubTransport
  base.py          # ConnectorContext, BaseConnector, Google/GitHub mixins
  guard.py         # write guard: grants, DefaultGuard, ALWAYS_ASK_ACTIONS
  oauth.py         # ConnectFlow, ConnectionStore (per-user OAuth)
  gmail.py         # GmailConnector      (reference implementation)
  calendar.py      # CalendarConnector   (reference implementation)
  github.py        # GitHubConnector     (reference implementation)
  registry.py      # TOOL_DEFINITIONS + dispatch()
candidate/hermes/sentinel/vault.py   # W23 vault, de-linked verbatim copy
```

## 2. Research basis (web-searched by meaning, 2026-11-11)

- **Per-user OAuth, not service accounts.** One OAuth grant per end
  user, refresh token stored encrypted and keyed by user id; the backend
  refreshes to an access token per call. A service account cannot reach
  a user's private Gmail/Calendar without domain-wide delegation.
- **Least-privilege scopes.** Gmail: `gmail.send` is Sensitive (not
  Restricted) — send without a security assessment; `readonly`/`modify`
  are Restricted. Calendar: `calendar.freebusy` + `calendar.events.owned`,
  never the broad `calendar` scope; `freebusy.query` answers with busy
  blocks only, no titles/attendees. GitHub: fine-grained PAT or OAuth
  App token; `X-GitHub-Api-Version: 2022-11-28`.
- **Draft-first sending** (build the message in-product, send only on
  the user's click) is the recommended agent pattern; our `gmail.send`
  requires a guard grant/approval, which is the same control.
- **Idempotent calendar writes**: a caller-supplied event id makes a
  retried `events.insert` land once; `sendUpdates` stays `none` until a
  human has seen the times.

## 3. Implementing a new connector

1. Subclass `BaseConnector` (or `GoogleApiConnector` / `GitHubApiConnector`
   if the provider uses that auth). Set `service` and
   `required_vault_names` (vault names whose presence means "connected").
2. Implement `_auth_headers()` returning **resolved, real** headers.
   Never return a `{{vault:…}}` surrogate — `_request()` refuses to send
   one in a body or URL (both are checked), and the vault resolve happens
   here, at the boundary.
3. Reads: call `self._request(...)` then `self._check(resp)`; return
   plain JSON-safe dicts, shaped to public fields only (no raw provider
   blobs, no secrets — run results through `vault.redact` if in doubt).
4. Writes: call `self._require_write_allowed("<service>.<action>",
   destination, purpose)` FIRST, then add `"<service>.<action>"` to
   `guard.ALWAYS_ASK_ACTIONS`. No guard configured ⇒ write denied.
   **Warning:** the approval→grant redemption loop does NOT exist yet
   (REPORT.md gap G-8): an answered `approval_id` becomes a grant only
   once the gateway/Selena side builds that path — until then writes
   are deny-only unless a grant was minted in code. Grants expire by
   default (10 min) and a `"*"` destination is an owner-only wildcard
   that must be explicitly flagged (`allow_wildcard=True`).
5. Errors: raise `ConnectorError` with a stable code (`not_connected`,
   `denied`, `invalid_args`, `provider_error`, `rate_limited`,
   `auth_expired`, `not_found`). Never put a credential in the message.
6. Register in `registry.py`: one `TOOL_DEFINITIONS` entry
   (`<service>.<action>`, description, JSON-schema parameters) + one
   `dispatch()` branch. `dispatch` never raises — failures are the
   `{"ok": false, "error": {...}}` JSON shape.
7. Transport: use only `ctx.transport` (raw REST). Stdlib only —
   no new runtime dependency without a recorded decision. Tests prove
   your logic against `StubTransport`; live-provider proof is a NAMED
   GAP until credentials exist (see REPORT.md).

## 4. §36 isolation (non-negotiable)

- Every call is bound to `ConnectorContext.user_id`, validated by
  `validate_user_id()` (empty / `unknown` / `local` / `anonymous` ⇒
  `denied` before any provider call).
- Vault keys are `(user_id, credential_name)`. A surrogate issued for
  user A resolves to nothing for user B (fail-closed).
- Connection records are keyed `(user_id, service)`; `list_connections`
  returns only the requesting user's records.
- A cross-user proposal is denied before policy is consulted
  (same rule as W23 `sentinel/gate.py` §36 = R0).

## 5. Sentinel wiring (deploy-time, NOT built here)

- The gateway wires `registry.dispatch` behind `sentinel/gate.py`:
  the agent proposes, Sentinel decides (allow / deny / ask), and the
  vault resolves surrogates only after an allow decision.
- `guard.DefaultGuard` is the connector-local enforcement point until
  the gate is wired; at deploy time it becomes a thin adapter over
  `gate.decide()`, with `GrantStore` backed by the user's workspace
  approvals dir (`/srv/selena-users/su_<user>/workspace/approvals/`).
  The gateway also owns the approval→grant redemption loop (gap G-8):
  when the user answers an `approval_id`, the gateway mints the scoped
  `GrantStore` grant — nothing in this candidate does that yet.
- The W23 `vault.py` in this tree is a verbatim de-linked copy
  (md5 `e9b99161f3cd7f14a3aa6d175f05c673`); the deploy-time vault is a
  separate service/file under the user's 0700 workspace, readable only
  by Sentinel — never by agent code. Connector code talks to the vault
  only through the duck-typed `VaultLike` protocol
  (`resolve` / `surrogate_for` / `has` / `redact` in `base.py`), so the
  deploy-time Sentinel service substitutes at that seam without
  touching a connector.
- The gateway seeds `ctx.token_cache` from the fresh access token via
  `ConnectFlow.take_access_token(user_id)` (consume-once, per user);
  until it does, the first call per context simply refreshes from the
  vault — correct, just one extra token call.
- Connection-store files are written 0600 under a 0700 per-user
  directory.
- **Google token endpoint:** `application/x-www-form-urlencoded`
  (Google rejects JSON bodies) — see `base.refresh_google_access_token`
  and `oauth.finish_connect`. Any new Google OAuth client must use the
  same form encoding.

## 6. What this interface deliberately does NOT cover

- Chat transports (W03 one-routing: WhatsApp/Telegram user↔Selena) —
  those are channels, not user-account connectors.
- The user-facing password vault + data export (function 26, partial in
  W23) — this framework stores *provider credentials* for connectors,
  not a general password manager.
- Live provider proof: no group may claim it without real credentials,
  a real account, and a live probe. Record it as a named gap.
