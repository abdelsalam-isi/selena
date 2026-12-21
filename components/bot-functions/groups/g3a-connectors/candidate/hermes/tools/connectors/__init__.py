"""Hermes connector tools (candidate, G3a — function 13).

Selena-side connected services: Gmail, Google Calendar, GitHub, built on
the shared connector interface in ``connectors/base.py``. Per-user OAuth
connect flow in ``connectors/oauth.py``; credentials live only in the
Sentinel vault as ``{{vault:NAME:xxxx}}`` surrogates.

Importing this package is side-effect free (same rule as the existing
``tools/__init__.py``): import concrete submodules directly.
"""

from .base import ConnectorContext  # noqa: F401
from .registry import TOOL_DEFINITIONS, dispatch  # noqa: F401

__all__ = ["ConnectorContext", "TOOL_DEFINITIONS", "dispatch"]
