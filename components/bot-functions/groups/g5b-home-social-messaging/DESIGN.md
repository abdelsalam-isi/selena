# G5b — Design: Home, social/music, messaging, vault/export

**Group:** G5b (functions 23, 24, 25, 26-missing-parts). **Candidate only — NOT live.**
**Date:** 2026-11-11. **Status:** implemented as candidate; live-provider proof is a named gap.

## 1. Research by meaning (web, 2026-11-11)

| Question (by meaning) | What the clean solution is | What applies to Selena |
|---|---|---|
| How do multi-user products pair smart-home hubs without leaking one home into another? | Home Assistant itself has **no RBAC** (community-verified: "you're in or you're not"; separate instances per household is the recommended fix). Multi-tenant platforms (Paragon pattern) solve it one layer up: per-end-user PKCE OAuth, one encrypted credential per user, every request bound to a server-verified user. | Do NOT trust the hub for isolation. Selena's pairing registry owns isolation: one hub credential per user (vault surrogate), one device-grant list per user, every call re-checks `user_id`. |
| How does sanctioned outbound WhatsApp work? | WhatsApp Business Platform (Cloud API) only: opt-in mandatory, 24 h customer-service window for free-form text, outside it only Meta-approved templates; idempotent sends + queue; quality-rating tiers. | Our WhatsApp sender enforces the same three rules in code (opt-in record, window check, template-only outside window) *before* the Sentinel approval gate — policy first, approval second. |
| How do real password vaults keep the server blind? | Zero-knowledge: AES-256-GCM + PBKDF2 (600k iters) in the browser (Web Crypto); master password never leaves the device; server stores opaque ciphertext blobs; **no `decrypt()` function exists server-side** (vaultctl pattern — enforced by absence, greppable). | User vault is a blind store. Hermes `user_vault.py` has no decrypt path (a test greps for it). The Selena vault UI does all crypto in the browser. Server-side "reveal" is impossible by construction, not by policy. |
| How do GDPR-style exports work? | Machine-readable bundle (JSON/ZIP) of *that user's* data only, audit-logged, rate-limited, secrets exported as ciphertext or excluded — never plaintext. | `export.py` builds a ZIP of per-user JSON sections; vault items export as ciphertext blobs only. |

## 2. Architecture

```
Selena :3100 (frontend ONLY)                Hermes (backend)
─────────────────────────────                ─────────────────────────────
vault/page.tsx ── Web Crypto ──┐             connectors/base.py   (BaseConnector:
  (PBKDF2 600k, AES-256-GCM) │               per-user scope, fail-closed,
home/page.tsx  ──────────────┤               stub/sandbox/live transport)
  (pair hub, devices, cams)  │             connectors/home/     (pairing.py,
                               │               home_control.py — Home Assistant
                               │               REST API client)
                               ▼             connectors/social/   (facebook.py,
Hermes REST: /api/v1/...       │               instagram.py, spotify.py)
  vault/*, export, home/*,   │             connectors/messaging/(whatsapp.py,
  social/*, messaging/*       │               messenger.py, slack.py,
                               │               followup.py, send_gate.py)
                               │             sentinel/vault.py    (W23 stand-in
                               │               pattern, de-linked copy)
                               │             sentinel/user_vault.py (blind store)
                               │             sentinel/export.py   (ZIP builder)
                               │             tools/*              (Hermes tool
                               │               wrappers, §36-checked)
```

**Shared connector interface** (each provider module):
- `ProviderConnector(user_id, vault, transport)` — `user_id` is mandatory on
  every call; a call with a mismatched/empty user fails closed.
- Credentials are vault surrogates (`{{vault:NAME:xxxx}}`); agent code never
  sees plaintext; the real secret is resolved only inside
  `send_gate`/`BaseConnector._resolve_credential` after an allow decision,
  at the network boundary.
- `transport` is injectable: `StubTransport` (tests, records calls, returns
  canned provider-shaped responses), `SandboxTransport` (provider test mode
  where offered), `UrllibTransport` (real HTTPS; **never used in tests**).
- Every connector declares `api_surface()` (documented methods) and
  `requires_live()` (what unblocks live proof: pairing / account / credential).
- §36: no cross-user reads. Pairings, grants, conversations and vault blobs
  are keyed by `user_id` and every read re-checks it. Any violation raises
  `IsolationViolation` and is audit-logged.

**Outbound messaging rule (hard):** there is exactly ONE send path —
`send_gate.OutboundSendGate.send()`. It (1) validates opt-in + provider
window/template rules, (2) opens a Sentinel approval request (fingerprint =
hash of channel+recipient+template+template_params+body), (3) waits for
the user to settle it through the approval channel (chat text can never
settle it), (4) on approval checks the live grant, then BINDS the
approval to the conversation (channel + recipient + purpose must match
on the approval record and on the stashed propose() args — an approval
for send X can never execute send Y), resolves the credential, sends
once with an idempotency key, (5) records the conversation in
`followup.py` for reply tracking. A send attempted without an approval
raises `SendNotApproved` — no fallback path exists in the code.

**Follow-up tracking:** a delegated conversation is a record
(`pending → sent → awaiting_reply → replied → resolved | expired`).
Replies arrive via webhook ingestion (`ingest_inbound`), matched to the
conversation by provider thread id; the outcome (reply text, resolved/expired)
is reported back to the requesting turn/task. Expiry is a terminal state,
never a silent drop.

## 3. What is NOT built here (named gaps)

- **Live provider proof** for every connector: no real Home Assistant hub,
  no Meta app, no Spotify app, no WhatsApp Business number, no Slack app
  is connected to Selena. All live calls are proven against `StubTransport`
  only. Unblock per provider is recorded in `REPORT.md` + each module's
  `requires_live()`.
- **OAuth connect flow UI** (the PKCE redirect dance per service): the
  credential *storage* and *use* are built; the browser redirect that mints
  the token is a named gap (needs the provider app registration + redirect
  URI, an owner decision). Pairing accepts a pasted long-lived token as the
  interim path (Home Assistant supports this natively).
- **Live WhatsApp fast-chat is untouched**: the live user↔bot channel is
  out of scope; this group only adds bot→third-party sends from the user's
  own account.
- **G3a overlap:** G3a builds a connector framework in parallel. This
  group's `base.py` is self-contained on purpose. The independent review
  proved the overlap DIVERGENT, not mechanical: different constructors,
  incompatible transport signatures, different error models, no
  registry/`TOOL_DEFINITIONS` in G5b, and G3a's guard has no
  propose/park/execute/fingerprint/once-grant/follow-up equivalent.
  Re-basing is a real rewrite task, scoped as its own integration task
  sequenced after the G3a delta review passes — see REPORT.md
  (fix-round section) for the divergence decision + adaptation plan.
