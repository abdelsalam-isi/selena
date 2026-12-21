"""Vault adapter for G3b commerce (Hermes side, candidate).

Shared-interface rule: agent code NEVER sees a real credential. It sees
only ``{{vault:NAME:xxxx}}`` surrogates; the real secret is swapped in at
the network boundary after a Sentinel allow decision.

CORRECTED (fix round 2026-11-11, D10): this candidate does NOT re-use
the Sentinel vault. No code in this package imports, reads or calls
``sentinel.vault`` — the earlier ``SENTINEL_VAULT_AVAILABLE`` probe
flag was dead (read nowhere) and has been removed. What this module
actually ships is a same-shape LOCAL stand-in only:

* ``is_surrogate`` / ``redact`` — surrogate detection + redaction of
  surrogates, card-like numbers, Bearer tokens and keys in log text.
* The fail-closed rule itself: provider clients refuse an unresolved
  ``{{vault:…}}`` at construction, and the payment path refuses an
  unresolved surrogate payment-method id instead of dropping it.

Surrogate RESOLUTION is owned by the real Sentinel's allow path
(``SentinelGateAdapter`` surfaces Sentinel's resolved args); the
standalone ``DenyByDefaultGate`` returns the caller's args verbatim
and resolves nothing. Wiring real vault resolution into this
candidate is a named gap (G-PROV-11), not a claim.

* A provider client receives its API key ONLY as a constructor argument
  supplied by the gate layer AFTER allow (``gate_adapter``), never from
  the agent's proposal args.
* No secret, surrogate, card number or bearer token is ever written to
  a log line by this package: ``redact`` is applied in ``store`` and in
  every provider client's error path.
"""

from __future__ import annotations

import re

SURROGATE_RE = re.compile(r"\{\{vault:[A-Za-z0-9_.-]+:[0-9a-f]{4}\}\}")

_CARD_RE = re.compile(r"\b(?:\d[ -]?){13,19}\b")
_BEARER_RE = re.compile(r"Bearer\s+[A-Za-z0-9\-._~+/=]{10,}", re.IGNORECASE)
_KEY_RE = re.compile(
    r"(api[_-]?key|password|passwd|secret|token|sk_(test|live)_[A-Za-z0-9]+)"
    r"\s*[:=]\s*\S+", re.IGNORECASE)


def is_surrogate(text: str) -> bool:
    return bool(text and SURROGATE_RE.fullmatch(text.strip()))


def redact(text: str) -> str:
    """Strip surrogates + secret shapes. Safe to call on any log/result text."""
    if not isinstance(text, str):
        return text
    out = SURROGATE_RE.sub("[redacted: credential reference]", text)
    out = _BEARER_RE.sub("Bearer [redacted]", out)
    out = _CARD_RE.sub("[redacted: card-like number]", out)
    out = _KEY_RE.sub(r"\1: [redacted]", out)
    return out


def mask_card(brand: str, last4: str) -> str:
    """The ONLY card representation the agent / UI / logs may ever see."""
    if not re.fullmatch(r"\d{4}", last4 or ""):
        raise ValueError("last4 must be exactly 4 digits")
    return f"{brand} ....{last4}"
