"""Per-user OAuth / credential connect flow (Hermes side, candidate, G3a).

How a user connects an account, end to end (Selena-side contract in
``candidate/selena/CONTRACT.md``):

1. Selena UI -> Hermes ``POST /v1/connectors/{service}/start`` ->
   ``start_connect()`` returns an ``auth_url`` + ``state``. The user is
   sent to the provider's consent screen (Google / GitHub). The provider
   shows the least-privilege scopes (base.py) — the user sees exactly
   what Selena will be able to do.
2. Provider redirects to Selena's callback with ``?code=...&state=...``
   -> ``finish_connect()`` validates the state (bound to this user +
   service, 10-minute expiry, single-use), exchanges the code at the
   provider token endpoint, and stores the resulting credential in the
   Sentinel vault under the user's own key — NEVER in the connection
   record, NEVER in a log, NEVER returned to the agent.
3. ``list_connections()`` shows the user their connected accounts
   (service, scopes, connected_at, status) — no secrets, ever.
4. ``revoke()`` marks the record revoked and overwrites the vault
   entries with an empty string (the W23 Vault has no delete API, so
   overwrite-to-empty is the invalidation; deploy-time vault must
   support real deletion — see REPORT.md gap G-6). Connectors treat an
   empty resolved credential as disconnected (``is_connected`` resolves
   and checks for a non-empty value), so a revoked account can no
   longer be used even though the vault key still exists.

PKCE (RFC 7636, S256) is used for Google; GitHub uses plain ``state``
(their web-application flow does not support PKCE). Secrets used here:
the app's own Google client id/secret live in the vault under the
``selena-app`` owner — operator-provisioned, resolved only at the token
endpoint call. Token exchange uses ``transport`` so tests prove the flow
against StubTransport. The code exchange POSTs to Google's token
endpoint as ``application/x-www-form-urlencoded`` (Google rejects JSON
bodies — see fix round, D1/C1); GitHub's endpoint takes JSON with
``Accept: application/json``.

The fresh access token from a connect is kept in memory only and is
handed to the gateway through ``ConnectFlow.take_access_token(user_id)``
(a per-user, consume-once accessor — the gateway seeds
``ctx.token_cache`` from it). It is never written to the vault, the
connection record, or disk.

Connection records live in ``ConnectionStore``: in-memory plus an
optional JSON file under a caller-supplied base dir, one file per user
(``<base>/<safe-user>/connections.json``). Records contain NO secrets.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import time
import urllib.parse
from dataclasses import asdict, dataclass

from .base import (CALENDAR_SCOPES, GITHUB_AUTH_URL, GITHUB_SCOPES,
                   GITHUB_TOKEN_URL, GMAIL_SCOPES, GOOGLE_AUTH_URL,
                   GOOGLE_TOKEN_URL, SURROGATE_RE, validate_user_id)
from .errors import ConnectorError
from .http import DEFAULT_TIMEOUT_SECONDS, HttpTransport

STATE_TTL_SECONDS = 600.0

SERVICES = ("gmail", "calendar", "github")

# Which vault names hold this service's long-lived credential.
SERVICE_CREDENTIALS = {
    "gmail": ("google.refresh_token",),
    "calendar": ("google.refresh_token",),
    "github": ("github.token",),
}

SERVICE_SCOPES = {
    "gmail": GMAIL_SCOPES,
    "calendar": CALENDAR_SCOPES,
    "github": GITHUB_SCOPES,
}


def _safe_dirname(user: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "-", str(user or "user")).strip(".-")
    return (cleaned or "user")[:48]


@dataclass
class Connection:
    user_id: str
    service: str
    scopes: list
    status: str = "connected"  # connected | revoked
    connected_at: float = 0.0
    account: str | None = None  # provider account label, set lazily by probe (never a secret)

    def public(self) -> dict:
        return {"user_id": self.user_id, "service": self.service,
                "scopes": list(self.scopes), "status": self.status,
                "connected_at": self.connected_at, "account": self.account}


class ConnectionStore:
    """Connection records (no secrets). In-memory always; JSON file
    persistence when ``base_dir`` is given (candidate-local data dir in
    tests; deploy: the user's workspace dir). Writes are atomic
    (tmp file + rename)."""

    def __init__(self, base_dir: str | None = None):
        self.base_dir = base_dir
        self._records: dict[tuple[str, str], Connection] = {}

    def _path(self, user_id: str) -> str | None:
        if not self.base_dir:
            return None
        return os.path.join(self.base_dir, _safe_dirname(user_id), "connections.json")

    def _load_file(self, user_id: str) -> None:
        path = self._path(user_id)
        if not path or not os.path.exists(path):
            return
        try:
            with open(path, encoding="utf-8") as fh:
                for item in json.load(fh):
                    conn = Connection(**item)
                    self._records[(conn.user_id, conn.service)] = conn
        except (ValueError, OSError, TypeError):
            return  # corrupt file: fail to empty, never crash the flow

    def _save_file(self, user_id: str) -> None:
        path = self._path(user_id)
        if not path:
            return
        # m6: restrictive modes — the directory is 0700 and the file
        # 0600 (records hold no secrets by design, but the deploy note
        # promises 0700 workspace files; makedirs mode is masked by
        # umask, so chmod explicitly after creation).
        os.makedirs(os.path.dirname(path), exist_ok=True)
        os.chmod(os.path.dirname(path), 0o700)
        rows = [c.__dict__ for c in self._records.values() if c.user_id == user_id]
        tmp = path + ".tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(rows, fh, indent=2)
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
        os.chmod(path, 0o600)

    def put(self, conn: Connection) -> None:
        self._records[(conn.user_id, conn.service)] = conn
        self._load_file(conn.user_id)  # merge anything on disk first (see note below)
        self._records[(conn.user_id, conn.service)] = conn
        self._save_file(conn.user_id)

    def get(self, user_id: str, service: str) -> Connection | None:
        if (user_id, service) not in self._records:
            self._load_file(user_id)
        return self._records.get((user_id, service))

    def list(self, user_id: str) -> list[Connection]:
        self._load_file(user_id)
        return [c for (u, _), c in self._records.items() if u == user_id]

    def remove(self, user_id: str, service: str) -> None:
        self._records.pop((user_id, service), None)
        self._save_file(user_id)


@dataclass
class _PendingState:
    user_id: str
    service: str
    verifier: str | None
    expires_at: float


class ConnectFlow:
    """OAuth start/finish + revoke. One instance per process; pending
    states are in-memory (a restart invalidates in-flight connects —
    fail-closed, the user just starts again)."""

    def __init__(self, vault: object, store: ConnectionStore | None = None):
        self.vault = vault
        self.store = store or ConnectionStore()
        self._pending: dict[str, _PendingState] = {}
        # m5: fresh access tokens from finish_connect, keyed per user
        # (token, expires_at); consumed once via take_access_token().
        self._access_tokens: dict[str, tuple[str, float]] = {}

    def take_access_token(self, user_id: str) -> tuple[str, float] | None:
        """Consume-once accessor for the access token parked by the last
        ``finish_connect`` for this user (m5). The gateway seeds
        ``ctx.token_cache[(user_id, "google")]`` from this; returns None
        if no fresh token is waiting. The token is never persisted."""
        return self._access_tokens.pop(user_id, None)

    # -- step 1: authorisation URL ----------------------------------------
    def start_connect(self, user_id: str, service: str, redirect_uri: str,
                      client_id: str) -> dict:
        user_id = validate_user_id(user_id)
        if service not in SERVICES:
            raise ConnectorError("invalid_args", f"Unknown service '{service}'.")
        if not redirect_uri.startswith("https://"):
            raise ConnectorError("invalid_args", "redirect_uri must be an https URL.")
        state = secrets.token_urlsafe(24)
        verifier = None
        if service in ("gmail", "calendar"):
            verifier = secrets.token_urlsafe(48)
            challenge = base64.urlsafe_b64encode(
                hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
            params = {"client_id": client_id, "redirect_uri": redirect_uri,
                      "response_type": "code", "scope": " ".join(SERVICE_SCOPES[service]),
                      "access_type": "offline", "prompt": "consent",
                      "state": state, "code_challenge": challenge,
                      "code_challenge_method": "S256"}
            auth_url = GOOGLE_AUTH_URL + "?" + urllib.parse.urlencode(params)
        else:
            params = {"client_id": client_id, "redirect_uri": redirect_uri,
                      "scope": " ".join(SERVICE_SCOPES[service]), "state": state}
            auth_url = GITHUB_AUTH_URL + "?" + urllib.parse.urlencode(params)
        self._pending[state] = _PendingState(user_id=user_id, service=service,
                                             verifier=verifier,
                                             expires_at=time.time() + STATE_TTL_SECONDS)
        return {"auth_url": auth_url, "state": state, "service": service,
                "scopes": list(SERVICE_SCOPES[service])}

    # -- step 2: code exchange ---------------------------------------------
    def finish_connect(self, user_id: str, service: str, code: str, state: str,
                       redirect_uri: str, transport: HttpTransport,
                       client_id: str, client_secret: str | None = None) -> Connection:
        user_id = validate_user_id(user_id)
        if service not in SERVICES:
            raise ConnectorError("invalid_args", f"Unknown service '{service}'.")
        pending = self._pending.pop(state, None)
        if pending is None or pending.user_id != user_id or pending.service != service:
            raise ConnectorError("denied", "Invalid or expired connect session; start again.")
        if pending.expires_at < time.time():
            raise ConnectorError("denied", "Connect session expired; start again.")
        if service in ("gmail", "calendar"):
            payload = {"code": code, "client_id": client_id,
                       "client_secret": client_secret or "",
                       "redirect_uri": redirect_uri, "grant_type": "authorization_code"}
            if pending.verifier:
                payload["code_verifier"] = pending.verifier
            # C1/D1: Google's token endpoint requires
            # application/x-www-form-urlencoded — JSON is rejected.
            resp = transport.request("POST", GOOGLE_TOKEN_URL,
                                     headers={"Content-Type": "application/x-www-form-urlencoded"},
                                     body=urllib.parse.urlencode(payload).encode(),
                                     timeout=DEFAULT_TIMEOUT_SECONDS)
            if resp.status != 200:
                raise ConnectorError("provider_error",
                                     "Google refused the authorisation code; start again.",
                                     status=resp.status)
            data = resp.json()
            refresh = data.get("refresh_token")
            if refresh:
                self.vault.store(user_id, "google.refresh_token", refresh)
            else:
                # C6/d1: key-existence alone is NOT enough — revoke()
                # leaves the key present with an empty value, so resolve
                # the stored token and require it non-empty.
                surrogate = self.vault.surrogate_for(user_id, "google.refresh_token")
                existing = self.vault.resolve(user_id, surrogate) if surrogate else None
                if not existing:
                    raise ConnectorError("provider_error",
                                         "Google returned no refresh token; reconnect and grant offline access.")
            # Access token is short-lived: keep it in memory only, never
            # in the vault and never in the connection record. Parked
            # per user for the gateway to seed ctx.token_cache via
            # take_access_token() (m5).
            if data.get("access_token"):
                expires_at = time.time() + int(data.get("expires_in", 3600)) - 60
                self._access_tokens[user_id] = (data["access_token"], expires_at)
        else:
            payload = {"code": code, "client_id": client_id,
                       "client_secret": client_secret or "",
                       "redirect_uri": redirect_uri}
            resp = transport.request("POST", GITHUB_TOKEN_URL,
                                     headers={"Content-Type": "application/json",
                                              "Accept": "application/json"},
                                     body=json.dumps(payload).encode(),
                                     timeout=DEFAULT_TIMEOUT_SECONDS)
            if resp.status != 200:
                raise ConnectorError("provider_error",
                                     "GitHub refused the authorisation code; start again.",
                                     status=resp.status)
            data = resp.json()
            token = data.get("access_token")
            if not token:
                raise ConnectorError("provider_error", "GitHub returned no access token.")
            self.vault.store(user_id, "github.token", token)
        conn = Connection(user_id=user_id, service=service,
                          scopes=list(SERVICE_SCOPES[service]),
                          status="connected", connected_at=time.time())
        self.store.put(conn)
        return conn

    # -- list / revoke ------------------------------------------------------
    def list_connections(self, user_id: str) -> list[dict]:
        user_id = validate_user_id(user_id)
        # Only this user's records are ever returned (§36); the store is
        # keyed by (user, service) so a wrong-user lookup finds nothing.
        return [c.public() for c in self.store.list(user_id) if c.status == "connected"]

    def revoke(self, user_id: str, service: str) -> bool:
        user_id = validate_user_id(user_id)
        conn = self.store.get(user_id, service)
        if conn is None:
            return False
        # Invalidate the vault credential by overwriting it (W23 Vault has
        # no delete API — see module docstring). Then mark revoked.
        for name in SERVICE_CREDENTIALS.get(service, ()):
            try:
                self.vault.store(user_id, name, "")
            except Exception:
                pass
        conn.status = "revoked"
        self.store.put(conn)
        return True
