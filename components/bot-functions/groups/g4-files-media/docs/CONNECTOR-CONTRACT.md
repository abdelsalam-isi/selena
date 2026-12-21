# Shared Connector Interface — alignment contract (G3a ↔ G4)

**Status:** 2026-11-11 ~03:00+ EET — FIX ROUND. **DECISION (coordinator):
G3a's `INTERFACE.md` v1 is CANONICAL** — it is the designated shared
interface for Hermes. G4 is adapted to it (see the table below). The
pre-fix claim in this file and in REPORT.md gap 1 ("G3a must adopt
G4's interface; only the import path changes") was FALSE and is
withdrawn here — the reviewer proved the two interfaces diverged in
every load-bearing dimension, and the coordinator's decision settles
which side is canonical.

## The one rule

There is exactly ONE connector interface in Hermes. It lives in
G3a's tree (`groups/g3a-connectors/candidate/hermes/tools/connectors/`,
`INTERFACE.md` v1) and G4 builds against it via
`candidate/hermes/g4/connectors/g3a_compat.py` — a local implementation
of the G3a v1 contract (same class names, signatures, error codes,
transport and guard semantics). At integration, `g3a_compat.py` is
deleted and G4's imports swap to `hermes.tools.connectors.*`
(import-only change; see `g3a_compat.py` for the swap map).

## Adaptation plan (what changed in G4, per dimension)

| Dimension | G4 before (wrong) | Canonical G3a v1 (now) | G4 status |
|---|---|---|---|
| Base class | `Connector` ABC, generic ops | `BaseConnector` (concrete); each connector defines service-specific methods | ADAPTED — G4 connectors subclass `BaseConnector` / `GoogleApiConnector`; `search/list/get/get_text/create/update/delete` are the service-specific methods |
| Connector ctor | `Connector(ctx, transport)` — transport separate | `BaseConnector(ctx)` — transport lives **in** the context | ADAPTED — `ConnectorContext(user_id, vault, transport, guard=None, token_cache={})` |
| Context shape | `ConnectorContext(user_id, vault, sandbox=False)`; `require_user()` only, narrow refusal set | `__post_init__` runs `validate_user_id()` (rejects `"anonymous"`, `"null"`, `"none"`, non-`str`, >128 chars) | ADAPTED — `sandbox` flag REMOVED (dead config, D9); refusal set aligned everywhere (`Library`, `tools._require_user`, context) |
| Transport | `request(..., json_body, data, timeout_s) -> (status, payload)` tuple; HTTP errors RAISED | `request(..., body, timeout) -> HttpResponse` (`.status`, `.json()`, `.text()`); HTTP errors RETURNED | ADAPTED — `transports.py` re-exports the canonical shape |
| Stub transport | `StubTransport(routes dict, add(method, needle, status, payload))`, longest-needle match, `.calls` with UNREDACTED headers | `StubTransport(add(method, prefix, response))`, first-prefix match, `.recorded` with REDACTED `Authorization` | ADAPTED — first-prefix match (register specific routes first); redaction (D6) |
| Real transport errors | `UrllibTransport` RAISES `ProviderError` on HTTP errors | Returns an `HttpResponse` with the error status; the connector decides | ADAPTED |
| Error model | 4 classes: `Refused` / `NotConnected` / `NotFound` / `ProviderError` | Single `ConnectorError(code, message, status, retryable, approval_id)` with 7 codes (`not_connected`, `denied`, `invalid_args`, `provider_error`, `rate_limited`, `auth_expired`, `not_found`) | ADAPTED — `ConnectorError` is the single type (`g4/errors.py`); the 4 old names are thin subclasses fixing the code, so files/share/tools call sites work unchanged |
| Registry / dispatch | `get_connector(name, ctx, transport)` returns a client; RAISES on failure; `TOOL_DEFS` `{name, args: [strings], desc}` | `dispatch(ctx, tool, args)` returns a JSON string `{"ok": …}` and NEVER raises; `TOOL_DEFINITIONS` are `{name, description, parameters: JSON-schema}` | ADAPTED — `dispatch` + 17 `TOOL_DEFINITIONS` added; `get_connector` kept as a G4-local raising constructor helper (agent surface is `dispatch`) |
| Vault credential names | `google_refresh_token`, `google_oauth_client_id`, `google_oauth_client_secret` (client id/secret stored PER USER), `notion_token` | `google.refresh_token` (dotted); client id/secret owned by user **`selena-app`** (`google.client_id` / `google.client_secret`); `github.token` | ADAPTED — dotted names; app secrets under `selena-app`; Notion renamed to `notion.token` (dotted convention; G3a defines no Notion name) |
| Google token flow | Per-connector-instance cache, 30 s early expiry; JSON body to the token endpoint (Google rejects JSON); `GoogleDocsConnector` creates a NEW `GoogleDriveConnector` per `search()`/`create()` call | Shared `refresh_google_access_token(ctx)` + `ctx.token_cache`, 60 s skew, form-encoded body, one refresh + one retry on 401 | ADAPTED — form-encoded refresh via the shared context cache; Docs reuses one `self._drive` (D10g) |
| Write guard | NONE — `notes.create/update` and Drive `delete` went straight through | Writes require `guard.decide()` (`_require_write_allowed`); no guard ⇒ write denied; `ALWAYS_ASK_ACTIONS` | ADAPTED — all 7 G4 writes guard-gated; G4 actions added to the compat guard's `ALWAYS_ASK_ACTIONS` (merge into canonical `guard.py` at integration) |
| Result shape | `ConnectorItem` dataclasses | Plain JSON-safe dicts (run through `vault.redact`) | RETAINED, RECORDED — `ConnectorItem` serialises via `dataclasses.asdict` in `dispatch`; same public fields, no credential. One `asdict` call at integration if strict dicts are wanted |
| Surrogate safety | No check against sending an unresolved surrogate in a body/URL | `_request()` refuses if a `{{vault:…}}` surrogate appears in a body/URL; error text redacted via `_safe_text` | ADAPTED (in `g3a_compat.BaseConnector._request`) |
| `sandbox` flag | Declared on the context; no provider read it | No sandbox flag on the context | REMOVED (D9) |

## The interface (summary — the code is authoritative)

- `ConnectorContext(user_id, vault, transport, guard=None, token_cache={})`
  — per-call context; `__post_init__` validates the user id (G3a set).
- `BaseConnector` — `service`, `required_vault_names`, `_auth_headers()`
  (resolved, real headers — never surrogates), `refresh_auth()`,
  `_request()` + `_check()`, `_require_write_allowed()`,
  `is_connected()` / `require_connected()` (a credential counts only
  if it resolves to a NON-empty value — revoked `""` is disconnected).
- `GoogleApiConnector` — shared Google OAuth (form-encoded refresh,
  `ctx.token_cache`, 60 s skew).
- `HttpTransport` / `HttpResponse` / `UrllibTransport` / `StubTransport`
  — `request(method, url, *, headers, body, timeout) -> HttpResponse`.
- `ConnectorError` — 7 stable codes; `as_dict()` for the dispatch JSON.
- `DefaultGuard` / `GrantStore` / `ALWAYS_ASK_ACTIONS` — scoped grants
  (one user + connector + action + destination + expiry), ask degrades
  to deny without a handler, fail-closed. NOTE (G3a gap G-8, inherited):
  no code path turns an answered `approval_id` into a grant yet — writes
  are deny-only until the gateway/Selena side builds the
  approval→grant redemption loop.
- `dispatch(ctx, tool, args)` — never raises; `TOOL_DEFINITIONS` are
  JSON-schema. Tool names: `google_drive.*` (search/list/get/get_text/
  create/delete), `google_docs.*` (search/get/get_text/create/update),
  `notion.*` (search/list/get/get_text/create/update).
  `google_drive.upload_bytes` has NO dispatch entry (multipart bytes
  are not JSON-arg shaped — code-called only).

## Auth patterns (researched 2026-11-11)

- **Per-user OAuth refresh-token grant** (Google): the vault holds the
  `refresh_token` for the user; the app's client id/secret are vault
  entries owned by `selena-app`; the transport mints a fresh access
  token at the network boundary (form-encoded POST) and caches it in
  `ctx.token_cache` only until expiry. The LLM never sees a literal
  credential (Vectara connector-auth pattern).
- **Per-user static bearer** (Notion PAT / OAuth access token): the
  vault holds the token; it travels only in the `Authorization` header
  at the boundary.
- **Platform keys** (image/audio generation): vault-held, boundary-only,
  same rule — they are NOT user secrets but they are still never logged
  or returned to the agent.

## §36 isolation (binding)

Every call is scoped to the requesting user; no cross-user reads;
unscoped identity → deny-all. A surrogate is bound to
`(user, credential name, purpose)` — a Gmail surrogate cannot be
swapped into a Stripe call. Credential resolution happens ONLY after
an allow decision, at the network boundary.

## Providers built against this contract (G4)

| Provider | Module | Credentials (vault names) |
|---|---|---|
| Google Drive | `g4/connectors/google_drive.py` | `google.refresh_token` (user) + `google.client_id` / `google.client_secret` (`selena-app`) |
| Google Docs | `g4/connectors/google_docs.py` | same Google identity as Drive |
| Notion | `g4/connectors/notion.py` | `notion.token` |

G3a's Gmail/Calendar/GitHub connectors register in the same dispatch
shape with the same semantics. On integration the only G4 change is
the import source (`g3a_compat` → `hermes.tools.connectors.*`) plus
merging G4's 7 write actions into the canonical guard's
`ALWAYS_ASK_ACTIONS` — behaviour is unchanged.
