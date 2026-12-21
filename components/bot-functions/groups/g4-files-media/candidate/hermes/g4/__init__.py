"""G4 — Files, media, knowledge completion (candidate only, NOT live).

Hermes-side backend for Selena bot functions:
  17 (missing part)  file organization + share-via-links
  18                  notes connectors (Docs / Drive / Notion)
  19 (missing parts) image generation, audio/podcast generation, translation
                     (transcription is G1's; video generation is live via video-forge)
  20                  meeting summaries (decisions + owned tasks + summary)

Selena is frontend/interface ONLY; everything here is Hermes backend.
Per-user isolation is NOT rebuilt here: it reuses the Sentinel candidate
``sentinel/workspace.py`` (``/srv/selena-users/su_*/workspace/``) and
``sentinel/vault.py`` (``{{vault:NAME:xxxx}}`` surrogates), copied
de-linked into ``candidate/hermes/sentinel/``. Those two modules are
themselves candidate-only; per-user isolation stays candidate-only
until the §36 fix + deploy conditions are met.

Rules enforced across this package:
- Every call is scoped to the requesting user (``user_id``); no
  cross-user reads; unscoped or unresolvable identity -> deny-all
  (fail closed). The refusal set matches G3a's ``validate_user_id``
  ("", unknown, local, anonymous, null, none, non-string, >128 chars).
- Agent code sees only vault surrogates; real secrets are resolved
  only at the network boundary, after an allow decision, by the
  transport layer. Nothing here logs a secret or a surrogate's target
  name in clear (use ``vault.redact``).
- Providers are reached through a transport interface. Tests prove OUR
  logic against a stub transport; live-provider proof is a NAMED GAP
  (see REPORT.md) — never faked, never claimed.
"""

from .errors import (  # noqa: F401
    ConnectorError, G4Error, NotConnected, Refused, NotFound, ProviderError)

__all__ = ["ConnectorError", "G4Error", "NotConnected", "Refused",
           "NotFound", "ProviderError"]
