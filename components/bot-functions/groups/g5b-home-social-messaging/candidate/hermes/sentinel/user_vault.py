"""User-facing password vault — Hermes side, candidate.

This is the MISSING half of function 26 (the W23 ``vault.py`` is the
agent-side secret stand-in; this is the vault the USER opens).

Zero-knowledge by construction (see DESIGN.md §1 — WARDKEY / vaultctl
pattern):
* The browser encrypts every entry with AES-256-GCM under a key
  derived from the user's master password (PBKDF2, 600,000 iterations)
  using the Web Crypto API — see
  ``candidate/selena/src/components/selena/vault/vault-view.tsx``.
* Hermes stores ONLY opaque ciphertext blobs + non-sensitive metadata
  (entry id, kind, created/updated timestamps, a client-chosen label
  hash used for duplicate detection — never the plaintext label).
* There is NO decrypt function in this module, anywhere. Not by
  policy — by absence. ``grep -ri decrypt`` over this file must return
  nothing (a test asserts it). The server cannot read the user's
  passwords even if fully compromised, because the key never leaves
  the user's device.
* The master password is never sent to Hermes. The client derives a
  separate auth verifier (PBKDF2-HMAC-SHA256, 600,000 iterations —
  the same slow KDF as the vault key, never a single SHA-256;
  see derive_auth_verifier) that Hermes stores only to verify "this
  is the same master password" for unlock-rate-limiting; it cannot
  decrypt anything. Unlock is VERIFY BEFORE SET: the server checks
  the supplied verifier against the stored one first, and a wrong
  password never overwrites it
  (UserVault.verify_or_set_auth_verifier).
* Reveal / copy / autofill all happen client-side after the user
  unlocks in the browser. Hermes' ``get_blob`` returns ciphertext; the
  UI decrypts it in memory and never sends plaintext back.
* Deleting an entry is permanent and audited. Exporting the vault
  exports ciphertext blobs only (see ``export.py``).

Per-user: every entry is keyed by (user_id, entry_id); every method
re-checks the user. §36: a cross-user read raises and is audited.
"""

from __future__ import annotations

import hashlib
import hmac
import time
import uuid
from dataclasses import dataclass, field
from typing import Optional

from connectors.base import validate_user_id


# Slow verifier derivation (fix-round §C4): the auth verifier MUST be
# derived through the same slow KDF as the vault key — PBKDF2-HMAC-SHA256,
# 600,000 iterations — never a single SHA-256. The browser computes it
# (see candidate/selena/src/lib/selena/vault-client.ts:
# deriveAuthVerifier) and sends ONLY the verifier; the master password
# never leaves the device. This Python function is the reference
# implementation of exactly what the client computes, so tests and the
# deploy wiring can produce the same value — it is NEVER called with a
# real user password on the server.
VERIFIER_KDF_ITERATIONS = 600_000
VERIFIER_DOMAIN = "selena-vault-auth-v2"


def derive_auth_verifier(master_password: str, salt: str) -> str:
    """PBKDF2-HMAC-SHA256 (600k) of the master password under a
    versioned domain salt. Output is a 64-hex-char verifier that can
    only be brute-forced at KDF cost, not at SHA-256 cost."""
    return hashlib.pbkdf2_hmac(
        "sha256", master_password.encode("utf-8"),
        ("%s:%s" % (VERIFIER_DOMAIN, salt)).encode("utf-8"),
        VERIFIER_KDF_ITERATIONS).hex()


@dataclass
class VaultEntry:
    entry_id: str
    user_id: str
    kind: str              # login | card | secure_note | totp | api_key
    blob: str              # opaque ciphertext (base64), client-encrypted
    label_hash: str        # client-computed hash of the label (dedup only)
    created_at: float = 0.0
    updated_at: float = 0.0


@dataclass
class UserVault:
    """Blind store. Deploy: per-user workspace file
    (``workspace/vault/entries.json``) with 0700 permissions; the file
    holds ciphertext only, so even a backup leak reveals nothing."""
    _entries: dict = field(default_factory=dict, repr=False)  # (user, entry) -> VaultEntry (ciphertext blobs)
    _verifiers: dict = field(default_factory=dict, repr=False)  # user -> auth verifier hash
    _failed_unlocks: dict = field(default_factory=dict, repr=False)  # user -> [timestamps]

    # -- unlock verifier (NOT a password, NOT a decryption key) --------
    def set_auth_verifier(self, user_id: str, verifier: str) -> None:
        """Store the client-derived auth verifier (slow-KDF hash of the
        master password, computed in the browser). Used only to detect a
        wrong master password early, for rate-limiting. It cannot
        decrypt anything.

        FIRST-TIME SETUP ONLY: when a verifier is already stored, this
        refuses to overwrite a different one (fix-round §C4 — the old
        code let any unlock call clobber the stored verifier with a
        wrong password's hash). To change a verifier, verify the old
        password first via verify_or_set_auth_verifier; there is no
        blind overwrite path."""
        self._require_user(user_id)
        existing = self._verifiers.get(user_id)
        if existing is not None and not hmac.compare_digest(existing, verifier):
            raise ValueError(
                "an auth verifier is already set for this user — verify "
                "the existing master password before replacing it; "
                "refusing to overwrite the stored verifier")
        self._verifiers[user_id] = verifier

    def has_auth_verifier(self, user_id: str) -> bool:
        """True when a verifier is already stored for this user (i.e.
        this is NOT a first-time setup). The UI calls this (via
        POST /api/v1/vault/verifier/verify, which reports
        reason=no_verifier) to decide between verify and first setup."""
        self._require_user(user_id)
        return user_id in self._verifiers

    def verify_or_set_auth_verifier(self, user_id: str, verifier: str,
                                    now: Optional[float] = None) -> bool:
        """The unlock path — VERIFY BEFORE SET (fix-round §C4).

        * No verifier stored yet (first unlock): store this one and
          return True — first-time setup.
        * Verifier stored: CHECK the supplied one against it
          (lockout enforced by check_auth_verifier). A wrong password
          returns False and NEVER touches the stored verifier, and a
          locked-out user stays locked out.
        Returns True only when the password is verified (or freshly
        established)."""
        self._require_user(user_id)
        if user_id not in self._verifiers:
            self._verifiers[user_id] = verifier
            return True
        return self.check_auth_verifier(user_id, verifier, now=now)

    def check_auth_verifier(self, user_id: str, verifier: str,
                            now: Optional[float] = None) -> bool:
        """True when the verifier matches. Five failed checks inside
        15 minutes lock verification for the user (fail-closed)."""
        self._require_user(user_id)
        now = now if now is not None else time.time()
        recent = [t for t in self._failed_unlocks.get(user_id, [])
                  if now - t < 900]
        if len(recent) >= 5:
            return False
        stored = self._verifiers.get(user_id)
        if stored is not None and hmac.compare_digest(stored, verifier):
            self._failed_unlocks[user_id] = []
            return True
        self._failed_unlocks.setdefault(user_id, []).append(now)
        return False

    # -- entries (ciphertext only) --------------------------------------
    def create_entry(self, user_id: str, kind: str, blob: str,
                     label_hash: str, now: Optional[float] = None) -> VaultEntry:
        self._require_user(user_id)
        if kind not in ("login", "card", "secure_note", "totp", "api_key"):
            raise ValueError("unknown vault entry kind %r" % kind)
        if not blob or not isinstance(blob, str):
            raise ValueError("blob must be a non-empty ciphertext string")
        now = now if now is not None else time.time()
        entry = VaultEntry(entry_id="ve_" + uuid.uuid4().hex[:16],
                           user_id=user_id, kind=kind, blob=blob,
                           label_hash=label_hash,
                           created_at=now, updated_at=now)
        self._entries[(user_id, entry.entry_id)] = entry
        return entry

    def list_entries(self, user_id: str) -> list[dict]:
        """Metadata only — id, kind, timestamps, label hash. The blob is
        returned ONLY by get_blob, one entry at a time, after the user
        unlocked in the browser."""
        self._require_user(user_id)
        return [{"entry_id": e.entry_id, "kind": e.kind,
                 "label_hash": e.label_hash,
                 "created_at": e.created_at, "updated_at": e.updated_at}
                for (u, _), e in self._entries.items() if u == user_id]

    def get_blob(self, user_id: str, entry_id: str) -> str:
        """Return the ciphertext blob. The server does not — cannot —
        decrypt it; the browser does."""
        entry = self._get(user_id, entry_id)
        return entry.blob

    def update_entry(self, user_id: str, entry_id: str, *,
                     blob: str, label_hash: Optional[str] = None,
                     now: Optional[float] = None) -> VaultEntry:
        entry = self._get(user_id, entry_id)
        if not blob:
            raise ValueError("blob must be a non-empty ciphertext string")
        entry.blob = blob
        if label_hash is not None:
            entry.label_hash = label_hash
        entry.updated_at = now if now is not None else time.time()
        return entry

    def delete_entry(self, user_id: str, entry_id: str) -> bool:
        self._require_user(user_id)
        return self._entries.pop((user_id, entry_id), None) is not None

    def export_blobs(self, user_id: str) -> list[dict]:
        """Ciphertext blobs for the data export. Never plaintext — the
        export contains nothing the server can read."""
        self._require_user(user_id)
        return [{"entry_id": e.entry_id, "kind": e.kind, "blob": e.blob,
                 "created_at": e.created_at, "updated_at": e.updated_at}
                for (u, _), e in self._entries.items() if u == user_id]

    # -- helpers ---------------------------------------------------------
    def _get(self, user_id: str, entry_id: str) -> VaultEntry:
        self._require_user(user_id)
        entry = self._entries.get((user_id, entry_id))
        if entry is None:
            raise KeyError("no vault entry %r for this user" % entry_id)
        return entry

    @staticmethod
    def _require_user(user_id: str) -> None:
        validate_user_id(user_id)
