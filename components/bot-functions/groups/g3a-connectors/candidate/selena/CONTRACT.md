# Connected services — Selena-side contract (candidate, G3a)

**Status: SPEC + client library only.** The Hermes side (connectors,
connect flow, guard) is BUILT in this group dir. The HTTP endpoints and
the Selena connect UI below are a contract for the gateway/ Selena
implementers — NOT built here, NOT live. Nothing in this file may be
quoted as working until the endpoints exist and are live-proven.

## Endpoints (Hermes gateway — to be built)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/connectors` | List this user's connections (service, scopes, status, connected_at). Never returns credentials. §36: scoped to the requesting user. |
| `POST` | `/v1/connectors/{service}/start` | Body: `{redirect_uri}`. Returns `{auth_url, state, scopes}`. User is sent to the provider consent screen. |
| `GET` | `/v1/connectors/callback?code=…&state=…` | Provider redirect target. Exchanges the code, stores the credential in the Sentinel vault, redirects back to Selena with `?connected={service}` or `?connect_error=…`. |
| `DELETE` | `/v1/connectors/{service}` | Revoke: vault credential overwritten, record marked revoked. |

`{service}` ∈ `gmail` | `calendar` | `github`. All endpoints require
the requesting user's session (same auth as chat); a request without a
resolvable user is denied (fail-closed, §36).

## Selena UI behaviour

- A **Connected services** panel (Settings) lists services with
  Connect / Disconnect buttons and the granted scopes in plain language
  (e.g. "Read your Gmail, send email on your behalf").
- Connect opens the provider consent page in a new tab/window; on
  return Selena shows "Gmail connected" (or the error) — the token is
  never visible in the UI, the URL, or local storage.
- Disconnect asks once ("Disconnect Gmail? Selena will no longer read
  or send your email.") and calls `DELETE`.
- When the agent needs a service that is not connected, it replies with
  a connect prompt (link to Settings), NOT an error dump.
- When a write (send email / create event / create issue) needs
  approval, Selena renders an approval card (W08 ask-as-choices pattern)
  with the exact destination and purpose; the turn parks until the user
  chooses. Timeout = deny.

## Tool names the front agent may call (Hermes `tools/connectors/registry.py`)

`gmail.search`, `gmail.read`, `gmail.send` (approval), `gmail.list_labels`,
`calendar.list_events`, `calendar.freebusy`, `calendar.create_event` (approval),
`calendar.delete_event` (approval), `github.list_repos`, `github.get_repo`,
`github.list_issues`, `github.create_issue` (approval), `github.get_file`,
`connectors.list`.

## What must never happen

- No credential, token, or `{{vault:…}}` surrogate in any UI text,
  URL, log line, or chat message (W23 `vault.redact`).
- No cross-user connection listing: user A never sees user B's services.
- No silent send: `gmail.send` / `calendar.create_event` /
  `github.create_issue` without an approval are denied, never queued.
