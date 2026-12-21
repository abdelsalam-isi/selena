"""Share-via-links (function 17, missing part).

Design (researched by meaning, 2026-11-11 — capability-URL pattern):
- A share link is a bearer capability URL: whoever holds it can use
  it. The token is therefore long and random (``secrets.token_urlsafe``
  32 bytes) — never a sequential id, never guessable by neighbours.
- A link grants exactly ONE file, download-only, served from our own
  domain (``/s/<token>``). The link itself is not the download: the
  server checks the share record on EVERY hit and hands out a fresh
  short-lived (5 min) HMAC-signed download grant. Revoking takes
  effect on the next click; a leaked download grant dies on its own.
- The HMAC key is PERSISTED, not random per process (D3 fix): one
  32-byte key per owner, stored hex-encoded at
  ``library/.shares-hmac-key`` (0600) inside the owner's own workspace,
  created once (O_EXCL) and reused by every later ``ShareStore``
  instance — so a grant minted by one process verifies in another.
  Precedence: explicit ``hmac_key`` argument > ``SELENA_SHARE_HMAC_KEY``
  env (hex or base64) > the key file. Deploy note: the key file lives
  inside the workspace, so it persists with it; a deploy that wipes
  workspaces must back it up, or set the env var instead.
- Expiry default does the governing: default 7 days (most users never
  change the default), configurable up to 90 days, single-use
  optional. Download count is recorded (audit).
- Share records live in the owner's workspace
  (``library/shares.json``) — never in a shared table — and a resolve
  never discloses whether a missing/expired token ever existed
  (uniform "not found" shape).
- Index/shares writes are serialised by the library lock (see
  ``organize.library_lock``) so concurrent writers on the same host
  cannot lose each other's records; multi-host writers are out of
  scope (named gap 11).
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import os
import secrets
import time
from contextlib import contextmanager
from dataclasses import asdict, dataclass

from ..errors import NotFound
from ..files.organize import Library, library_lock

SHARES_REL = "library/shares.json"
HMAC_KEY_REL = "library/.shares-hmac-key"
HMAC_KEY_ENV = "SELENA_SHARE_HMAC_KEY"
DEFAULT_EXPIRY_DAYS = 7
MAX_EXPIRY_DAYS = 90
DOWNLOAD_GRANT_SECONDS = 300  # 5-minute signed download grant


def _decode_key(raw: str) -> bytes:
    """Decode an injected HMAC key: 64 hex chars, or base64."""
    raw = (raw or "").strip()
    try:
        key = bytes.fromhex(raw)
        if len(key) == 32:
            return key
    except ValueError:
        pass
    try:
        key = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError):
        raise ValueError("Share HMAC key must be 32 bytes as hex or base64.")
    if len(key) != 32:
        raise ValueError("Share HMAC key must be 32 bytes as hex or base64.")
    return key


def load_or_create_hmac_key(ws_root) -> bytes:
    """The persisted per-owner HMAC key (D3). Reads
    ``library/.shares-hmac-key`` (hex, 0600) if it exists; otherwise
    generates 32 random bytes and creates the file with O_EXCL (a
    concurrent creator wins; we re-read its file). An unreadable or
    malformed key file is a deploy fault — fail loudly, never fall
    back to a fresh random key, or every grant minted before the
    fault would silently stop verifying."""
    from pathlib import Path
    path = Path(ws_root) / HMAC_KEY_REL
    try:
        return _decode_key(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        pass
    except (ValueError, OSError) as e:
        raise RuntimeError(f"Share HMAC key file '{path}' is unreadable: {e}")
    key = secrets.token_bytes(32)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = None
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.write(fd, key.hex().encode("ascii"))
    except FileExistsError:
        return _decode_key(path.read_text(encoding="utf-8"))
    finally:
        if fd is not None:
            os.close(fd)
    return key


@dataclass
class Share:
    token: str           # the capability token (never logged in full)
    entry_id: str        # library entry it grants
    owner: str
    created_at: float
    expires_at: float
    revoked_at: float | None = None
    max_downloads: int | None = None
    download_count: int = 0

    @property
    def active(self) -> bool:
        if self.revoked_at is not None:
            return False
        if time.time() >= self.expires_at:
            return False
        if self.max_downloads is not None and \
                self.download_count >= self.max_downloads:
            return False
        return True


class ShareStore:
    """Per-user share records, stored in the owner's workspace.

    Key precedence (D3): explicit ``hmac_key`` argument > ``$SELENA_SHARE_HMAC_KEY``
    (hex or base64, deploy injection) > the persisted per-owner key file
    (``library/.shares-hmac-key``, created once, 0600). The old default
    — a fresh random key per instance — is gone: it made every grant
    unverifiable by any other instance/process.
    """

    def __init__(self, library: Library, *, hmac_key: bytes | None = None):
        self.library = library
        self.user_id = library.user_id
        if hmac_key is not None:
            if len(hmac_key) != 32:
                raise ValueError("Share HMAC key must be 32 bytes.")
            self._hmac_key = hmac_key
        elif os.environ.get(HMAC_KEY_ENV):
            self._hmac_key = _decode_key(os.environ[HMAC_KEY_ENV])
        else:
            self._hmac_key = load_or_create_hmac_key(library.ws.root)
        self._shares: dict[str, Share] | None = None

    @property
    def hmac_key_path(self):
        return self.library.ws.root / HMAC_KEY_REL

    @contextmanager
    def _locked(self):
        """Hold the library lock AND drop the shares cache, so a
        mutating operation re-reads shares.json fresh inside the lock
        (same pattern as ``Library._locked``)."""
        with library_lock(self.library.ws.root):
            self._shares = None
            yield

    @property
    def _path(self):
        return self.library.ws.root / SHARES_REL

    def _load(self) -> dict[str, Share]:
        if self._shares is not None:
            return self._shares
        self._shares = {}
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError):
            return self._shares
        for row in raw.get("shares", []):
            try:
                s = Share(**row)
                self._shares[s.token] = s
            except TypeError:
                continue
        return self._shares

    def _save(self) -> None:
        # Caller must hold _locked(): the write is atomic (temp file +
        # os.replace) and serialised by the library lock.
        path = self._path
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(
            {"version": 1, "owner": self.user_id,
             "shares": [asdict(s) for s in self._load().values()]},
            ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)

    # -- mint / revoke / list --------------------------------------------------
    def create(self, entry_id: str, *, expires_days: float = DEFAULT_EXPIRY_DAYS,
               max_downloads: int | None = None) -> Share:
        self.library.get(entry_id)  # NotFound if not this user's file
        days = min(max(float(expires_days), 1 / 86400), MAX_EXPIRY_DAYS)
        share = Share(token=secrets.token_urlsafe(32), entry_id=entry_id,
                      owner=self.user_id, created_at=time.time(),
                      expires_at=time.time() + days * 86400,
                      max_downloads=max_downloads)
        with self._locked():
            self._load()[share.token] = share
            self._save()
        return share

    def revoke(self, token: str) -> None:
        with self._locked():
            share = self._load().get(token)
            if share is None:
                raise NotFound("Share link not found.")
            share.revoked_at = time.time()
            self._save()

    def list(self) -> list[Share]:
        return sorted(self._load().values(), key=lambda s: s.created_at,
                      reverse=True)

    # -- resolve: the /s/<token> hit -------------------------------------------
    def resolve(self, token: str) -> Share:
        """Return the ACTIVE share for a token, or a uniform NotFound.
        Never reveals whether the token existed, expired, or was revoked."""
        share = self._load().get(token)
        if share is None or not share.active:
            raise NotFound("Share link not found.")
        return share

    def record_download(self, token: str) -> Share:
        with self._locked():
            share = self.resolve(token)
            share.download_count += 1
            self._save()
        return share

    # -- short-lived download grant -------------------------------------------
    def mint_download_grant(self, token: str) -> str:
        """HMAC-signed, 5-minute, single-share download grant.
        Format: ``<token>.<expiry>.<hmac>`` — verified without any DB hit."""
        share = self.resolve(token)
        expiry = int(time.time()) + DOWNLOAD_GRANT_SECONDS
        msg = f"{share.token}.{expiry}".encode()
        sig = hmac.new(self._hmac_key, msg, hashlib.sha256).hexdigest()[:32]
        return f"{share.token}.{expiry}.{sig}"

    def verify_download_grant(self, grant: str) -> Share:
        try:
            token, expiry, sig = grant.split(".")
            if int(expiry) < time.time():
                raise NotFound("Share link not found.")
            expect = hmac.new(self._hmac_key, f"{token}.{expiry}".encode(),
                              hashlib.sha256).hexdigest()[:32]
            if not hmac.compare_digest(expect, sig):
                raise NotFound("Share link not found.")
        except (ValueError, TypeError):
            raise NotFound("Share link not found.")
        return self.resolve(token)
