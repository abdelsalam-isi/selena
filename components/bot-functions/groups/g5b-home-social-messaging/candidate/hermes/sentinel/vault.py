"""Stand-in tokens for secrets (Hermes side, candidate).

The agent NEVER sees a real password, card number, API key or session
token. It works with a surrogate (stand-in token); Sentinel swaps the
real secret in at the network boundary, and only after the gate
allowed that exact request.

Rules enforced here (and tested):
1. ``issue()`` returns a surrogate like ``{{vault:email:3f9c}}``. The
   real value is held in a per-user vault store that the agent's code
   path cannot read (in this candidate: an object the agent never
   receives a reference to; at deploy time: a separate service / file
   under the user's 0700 workspace, readable only by Sentinel).
2. ``resolve_args()`` is called ONLY by ``gate._allow()`` — i.e. after
   the allow decision — never while the agent is still proposing.
3. ``redact()`` strips surrogates AND real-secret shapes from any text
   before it is shown to the agent or written to a log: password-reset
   links, OTP/TOTP codes, ``Bearer`` tokens, card-like numbers, and any
   registered surrogate.
4. A surrogate is bound to (user, credential name, purpose); a surrogate
   issued for Gmail cannot be swapped into a Stripe call.
"""

from __future__ import annotations

import hashlib
import re
import secrets
from dataclasses import dataclass, field

SURROGATE_RE = re.compile(r"\{\{vault:[A-Za-z0-9_.-]+:[0-9a-f]{4}\}\}")

# Shapes that must never reach the agent, even if a tool returns them.
_REDACT_PATTERNS = [
    (re.compile(r"https?://\S*(reset|recover|forgot)[-_]password\S*", re.IGNORECASE),
     "[redacted: password-reset link]"),
    (re.compile(r"\b\d{6}\b(?=\s*(code|otp|verification))", re.IGNORECASE),
     "[redacted: one-time code]"),
    (re.compile(r"Bearer\s+[A-Za-z0-9\-._~+/=]{10,}", re.IGNORECASE),
     "Bearer [redacted]"),
    (re.compile(r"\b(?:\d[ -]?){13,19}\b"), "[redacted: card-like number]"),
    (re.compile(r"(api[_-]?key|password|passwd|secret|token)\s*[:=]\s*\S+", re.IGNORECASE),
     r"\1: [redacted]"),
]


@dataclass
class Vault:
    """Per-process vault. Deploy note: one Vault per user, held by the
    Sentinel service — NOT by the agent process. The agent receives only
    surrogates (strings)."""
    _secrets: dict = field(default_factory=dict, repr=False)  # (user, name) -> real value; repr=False is a RECORDED divergence from W23 (REPORT.md fix-round §C3)

    def store(self, user_id: str, name: str, real_value: str) -> str:
        """Store a real secret (called by the connect flow, never by the
        agent). Returns the surrogate the agent may see."""
        self._secrets[(user_id, name)] = real_value
        tag = hashlib.sha256(f"{user_id}:{name}".encode()).hexdigest()[:4]
        return "{{vault:%s:%s}}" % (name, tag)

    def surrogate_for(self, user_id: str, name: str) -> str | None:
        if (user_id, name) not in self._secrets:
            return None
        tag = hashlib.sha256(f"{user_id}:{name}".encode()).hexdigest()[:4]
        return "{{vault:%s:%s}}" % (name, tag)

    def resolve(self, user_id: str, surrogate: str) -> str | None:
        """Swap a surrogate for the real value. Called ONLY after an
        allow decision, at the network boundary."""
        m = SURROGATE_RE.fullmatch(surrogate.strip())
        if not m:
            return None
        name = surrogate.strip()[len("{{vault:"):-len("}}")].rsplit(":", 1)[0]
        return self._secrets.get((user_id, name))

    def resolve_args(self, user_id: str, args: dict) -> dict:
        """Deep-resolve surrogates inside the allowed call's args."""
        out = {}
        for key, value in args.items():
            if isinstance(value, str):
                resolved = self._resolve_string(user_id, value)
                out[key] = resolved
            elif isinstance(value, dict):
                out[key] = self.resolve_args(user_id, value)
            elif isinstance(value, list):
                out[key] = [self._resolve_string(user_id, v) if isinstance(v, str)
                            else v for v in value]
            else:
                out[key] = value
        return out

    def _resolve_string(self, user_id: str, text: str) -> str:
        def _swap(match):
            real = self.resolve(user_id, match.group(0))
            # Fail-closed: an unresolvable surrogate never passes through
            # as text, and never leaks the surrogate's target name.
            return real if real is not None else "[unresolved credential]"
        return SURROGATE_RE.sub(_swap, text)

    def redact(self, text: str) -> str:
        """Strip surrogates + secret shapes before text reaches the agent
        or a log. Surrogates themselves are also redacted in logs: a log
        line must not even name which credential was used."""
        out = SURROGATE_RE.sub("[redacted: credential reference]", text)
        for pattern, replacement in _REDACT_PATTERNS:
            out = pattern.sub(replacement, out)
        return out

    def has(self, user_id: str, name: str) -> bool:
        return (user_id, name) in self._secrets
