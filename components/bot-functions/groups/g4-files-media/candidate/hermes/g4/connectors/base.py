"""Shared Connector Interface — G4's view of the canonical G3a v1 interface.

ADAPTATION NOTE (D1 fix, 2026-11-11): G3a's ``INTERFACE.md`` v1 is the
designated shared interface. This module no longer DEFINES an interface
of its own — it re-exports the canonical names from
``g3a_compat.py`` (the local implementation of G3a v1; at integration
the imports swap to ``hermes.tools.connectors.*`` and ``g3a_compat.py``
is deleted — see that module). The old G4 interface (``Connector`` ABC
with a separate ``transport`` constructor argument, tuple-returning
transport, 4 exception classes, dotted-vs-undotted vault names,
no write guard) is GONE; the per-dimension mapping is in
``docs/CONNECTOR-CONTRACT.md``.

What G4 keeps, deliberately and recorded:
- ``ConnectorItem`` — G4's normalised provider-object shape. G3a
  returns plain dicts; G4 returns this dataclass, which serialises to
  a plain JSON-safe dict via ``dataclasses.asdict`` (``dispatch``
  does exactly that). Field-for-field it carries the same public
  fields and no credential, so the integration cost is one ``asdict``
  call, not a redesign. ``Connector`` remains as an alias of the
  canonical ``BaseConnector`` for import compatibility.
- The notes op vocabulary (``search`` / ``list`` / ``get`` /
  ``get_text`` / ``create`` / ``update`` / ``delete``) — these are
  the service-specific methods G3a's pattern calls for (each connector
  defines its own methods); they are NOT a second generic-ops
  framework. G3a's Gmail/Calendar/GitHub do the same with
  ``search_messages`` / ``list_events`` / ``create_issue``.
- The dead ``sandbox`` flag is REMOVED (D9): G3a has no sandbox flag
  on the context, and no G4 provider read it.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .g3a_compat import (  # noqa: F401  (canonical re-exports)
    GOOGLE_TOKEN_URL,
    BaseConnector,
    ConnectorContext,
    ConnectorError,
    GoogleApiConnector,
    HttpResponse,
    HttpTransport,
    validate_user_id,
)

# ``Connector`` is the old G4 ABC name; it is now the canonical
# ``BaseConnector``. New code should name ``BaseConnector`` directly.
Connector = BaseConnector


@dataclass
class ConnectorItem:
    """One provider object, normalised. ``provider_id`` is the
    provider's own id; ``owner_user_id`` is the Selena user it was
    fetched for (provenance, never trusted from the provider).
    Serialises to a plain JSON-safe dict with ``dataclasses.asdict``;
    carries no credential field (see ``dispatch`` in ``registry.py``)."""
    provider_id: str
    kind: str  # e.g. "document" | "page" | "file" | "database"
    title: str
    mime_type: str = ""
    modified_time: str = ""
    web_url: str = ""
    parent_id: str = ""
    owner_user_id: str = ""
    extra: dict = field(default_factory=dict)


__all__ = [
    "BaseConnector",
    "Connector",
    "ConnectorContext",
    "ConnectorError",
    "ConnectorItem",
    "GoogleApiConnector",
    "HttpResponse",
    "HttpTransport",
    "validate_user_id",
]
