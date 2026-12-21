"""Transports for connectors: real (stdlib urllib) + stub (tests).

This module IS the G3a ``http.py`` contract for G4: ``request(method,
url, *, headers, body, timeout) -> HttpResponse`` — the transport
returns the raw response (429/5xx included) and raises
``ConnectorError`` only on transport-level failure (DNS, connect,
timeout). The implementation lives in ``g3a_compat.py`` (the local
implementation of the canonical G3a v1 interface); this module
re-exports it so G4 code imports the transport from the transport
module, as before. At integration, change the re-export source to
``hermes.tools.connectors.http`` (see ``g3a_compat.py``).

Rules (G3a, unchanged):
- The transport never logs headers or bodies. ``StubTransport``
  records every request with the ``Authorization`` header redacted
  (D6 fix — the old G4 stub stored it in clear).
- Timeouts are mandatory (default 15 s).
- ``StubTransport`` routes match on first registered URL prefix:
  register specific routes BEFORE general ones.
"""

from __future__ import annotations

from .g3a_compat import (  # noqa: F401  (re-exported canonical surface)
    DEFAULT_TIMEOUT_SECONDS,
    REDACTED_HEADER,
    HttpResponse,
    HttpTransport,
    RecordedRequest,
    StubTransport,
    UrllibTransport,
    redact_headers,
)

__all__ = [
    "DEFAULT_TIMEOUT_SECONDS",
    "REDACTED_HEADER",
    "HttpResponse",
    "HttpTransport",
    "RecordedRequest",
    "StubTransport",
    "UrllibTransport",
    "redact_headers",
]
