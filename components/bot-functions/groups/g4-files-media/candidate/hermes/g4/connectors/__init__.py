"""Connector package: re-export the interface + all providers so that
``import g4.connectors`` registers every provider client."""
from .base import (  # noqa: F401
    BaseConnector, Connector, ConnectorContext, ConnectorError,
    ConnectorItem, GoogleApiConnector, HttpResponse, HttpTransport)
from .g3a_compat import (  # noqa: F401  (canonical guard surface)
    DefaultGuard, GrantStore)
from .registry import (  # noqa: F401
    TOOL_DEFINITIONS, available_providers, dispatch, get_connector,
    register)
from .transports import StubTransport, UrllibTransport  # noqa: F401
from . import google_drive, google_docs, notion  # noqa: F401  (registers providers)
