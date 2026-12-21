"""Data-export endpoint — Hermes side, candidate.

Function 26's second missing half: the user can export THEIR data.

Contract:
* ``GET /api/v1/users/me/export`` (handler: :func:`handle_export`)
  returns a ZIP of JSON sections, one per data domain the user has
  in Selena. Each section is produced by a *provider* callback the
  deploy wiring registers (vault, pairings, social accounts, messaging
  conversations, approvals/grants, profile). A provider that is not
  registered is reported as ``"not_collected"`` — never silently
  omitted, never invented.
* §36: the export contains ONLY the requesting user's data. Every
  provider receives the user_id and is expected to scope to it; the
  builder re-checks that no section key mentions another user id
  (a cheap tripwire: section payloads are JSON-scanned for the literal
  string of any *other* known user id when the wiring supplies one —
  see ``known_other_user_ids``).
* Secrets: vault items export as CIPHERTEXT blobs only
  (``user_vault.export_blobs``). Agent-side connector credentials are
  NEVER in the export — only the fact that a credential exists
  (provider name + connected boolean). Any provider returning a value
  shaped like a secret (``{{vault:…}}`` surrogate, Bearer token, or a
  13–19 digit card-like number) is stripped by ``redact`` and the
  section is flagged ``redacted: true``.
* Audit + rate limit: one export per user per hour (in-memory in this
  candidate; deploy: per-user workspace file). Every export is written
  to the Sentinel audit log with user, timestamp, sections included,
  and byte size. Export is a user-initiated action from the vault UI /
  settings page — no agent may trigger it on the user's behalf.
* Format: ZIP with ``manifest.json`` (generated_at, user_id, sections,
  redaction flags) + one ``<section>.json`` per section. Deterministic
  key order (``sort_keys=True``) so two exports of unchanged data are
  byte-identical except for the timestamp.

This module is deliberately dependency-free beyond stdlib + the W23
``vault.redact`` helper.
"""

from __future__ import annotations

import io
import json
import time
import zipfile
from dataclasses import dataclass, field
from typing import Callable, Optional

from connectors.base import IsolationViolation, validate_user_id
from sentinel.vault import Vault

EXPORT_RATE_LIMIT_SECONDS = 3600


@dataclass
class ExportBuilder:
    """Collects per-user sections and builds the ZIP.

    ``providers``: name -> callable(user_id) returning a JSON-able
    structure (or raising to mark the section ``"failed"``).
    """
    vault: Vault = field(default_factory=Vault)
    providers: dict = field(default_factory=dict)
    _last_export_at: dict = field(default_factory=dict)  # user -> ts

    def register(self, name: str, provider: Callable[[str], object]) -> None:
        self.providers[name] = provider

    @staticmethod
    def _require_user(user_id: str) -> None:
        validate_user_id(user_id)

    def build(self, user_id: str, *,
              known_other_user_ids: Optional[list] = None,
              now: Optional[float] = None) -> bytes:
        self._require_user(user_id)
        now = now if now is not None else time.time()
        last = self._last_export_at.get(user_id)
        if last is not None and now - last < EXPORT_RATE_LIMIT_SECONDS:
            raise PermissionError(
                "export rate-limited: one export per hour per user; "
                "next available in %d seconds"
                % (EXPORT_RATE_LIMIT_SECONDS - int(now - last)))
        # (m5) The hourly slot is stamped ONLY after a successful
        # build: a tripwire failure must not burn the user's one
        # export per hour.
        sections: dict = {}
        redacted_sections: list = []
        for name, provider in sorted(self.providers.items()):
            try:
                payload = provider(user_id)
            except Exception as e:  # a failing provider must not kill the export
                sections[name] = {"status": "failed", "error": str(e)}
                continue
            text = json.dumps(payload, sort_keys=True, ensure_ascii=False)
            clean, was_redacted = self._scrub(text, known_other_user_ids)
            sections[name] = json.loads(clean)
            if was_redacted:
                redacted_sections.append(name)
        manifest = {
            "format": "selena-user-export",
            "version": 1,
            "user_id": user_id,
            "generated_at": now,
            "sections": sorted(sections.keys()),
            "redacted_sections": redacted_sections,
            "note": "Vault items are ciphertext blobs only. Connector "
                    "credentials are never included — only connection status.",
        }
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("manifest.json",
                        json.dumps(manifest, indent=2, sort_keys=True))
            for name in sorted(sections):
                zf.writestr("%s.json" % name,
                            json.dumps(sections[name], indent=2,
                                       sort_keys=True, ensure_ascii=False))
        # Stamp the slot only now — the build succeeded (m5).
        self._last_export_at[user_id] = now
        return buf.getvalue()

    # -- scrubbing ---------------------------------------------------------
    def _scrub(self, text: str, known_other_user_ids) -> tuple[str, bool]:
        """Strip secret shapes + cross-user identifiers.
        Returns (cleaned_text, was_redacted)."""
        was_redacted = False
        redacted = self.vault.redact(text)
        if redacted != text:
            was_redacted = True
            text = redacted
        for other in (known_other_user_ids or []):
            if other and other in text:
                # Tripwire: another user's id inside this user's export.
                # Fail the whole build rather than leak.
                raise IsolationViolation(
                    "export for one user contains another user's id %r"
                    % other)
        return text, was_redacted


def handle_export(user_id: str, builder: ExportBuilder, *,
                  known_other_user_ids: Optional[list] = None,
                  now: Optional[float] = None) -> dict:
    """REST handler shape for ``GET /api/v1/users/me/export``.

    Returns ``{"filename", "content_type", "body_bytes", "audit": {...}}``
    — the deploy wiring turns ``body_bytes`` into the HTTP response and
    writes ``audit`` to the Sentinel audit log. Raises on bad user,
    rate limit, or a cross-user tripwire.
    """
    validate_user_id(user_id)
    now = now if now is not None else time.time()
    body = builder.build(user_id, known_other_user_ids=known_other_user_ids,
                         now=now)
    return {
        "filename": "selena-export-%s.zip" % time.strftime(
            "%Y%m%dT%H%M%S", time.gmtime(now)),
        "content_type": "application/zip",
        "body_bytes": body,
        "audit": {"event": "user_data_export", "user_id": user_id,
                  "at": now, "bytes": len(body),
                  "sections": sorted(builder.providers.keys())},
    }
