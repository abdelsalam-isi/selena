"""Connector registry: name -> provider client class + canonical dispatch.

Two surfaces (G3a INTERFACE.md v1 §3.6):
- ``TOOL_DEFINITIONS`` — the model-facing schemas (``<service>.<action>``,
  description, JSON-schema parameters). The agent only ever sees these
  names and schemas plus redacted results; it never sees credentials.
- ``dispatch(ctx, tool, args)`` — the CANONICAL agent-facing surface.
  Routes one call to the right connector bound to ``ctx.user_id`` and
  returns a JSON string: ``{"ok": true, "tool": ..., "result": {...}}``
  on success, or ``{"ok": false, "error": {"code", "message", ...}}``
  on failure. It NEVER raises and never includes a secret in the output.

``get_connector`` is kept as a G4-local constructor helper (raising,
fail-closed: unknown provider → ``denied``, unconnected user →
``not_connected``) for the Hermes tool surface in ``g4/tools.py``,
which needs the client object, not a JSON string. It is NOT the agent
surface — ``dispatch`` is. ``available_providers`` lists the three.
"""

from __future__ import annotations

import json
from dataclasses import asdict

from ..errors import ConnectorError, NotConnected, Refused
from .base import BaseConnector, ConnectorContext
from .g3a_compat import StubTransport  # noqa: F401  (re-exported for callers)

_REGISTRY: dict[str, type[BaseConnector]] = {}


def register(cls: type[BaseConnector]) -> type[BaseConnector]:
    _REGISTRY[cls.provider] = cls
    return cls


def available_providers() -> list[str]:
    return sorted(_REGISTRY)


def get_connector(provider: str, ctx: ConnectorContext) -> BaseConnector:
    """Build the provider client for this user. Raises ``Refused``
    for an unknown provider and ``NotConnected`` when the user has
    not connected it. (G4-local helper — the agent surface is
    ``dispatch`` below, which never raises.)"""
    cls = _REGISTRY.get(provider)
    if cls is None:
        raise Refused(f"Unknown connector provider '{provider}'.")
    conn = cls(ctx)
    if not conn.is_connected():
        raise NotConnected(
            f"User has not connected provider '{provider}'.")
    return conn


def tool_error(message: str, code: str = "provider_error") -> str:
    """Same shape as the existing ``tools.registry.tool_error`` — a JSON
    string the agent loop treats as a failed tool result."""
    return json.dumps({"ok": False, "error": {"code": code, "message": message}},
                      ensure_ascii=False)


def _ok(tool: str, result: dict) -> str:
    return json.dumps({"ok": True, "tool": tool, "result": result}, ensure_ascii=False)


def _item_result(item) -> dict:
    return asdict(item)


def _items_result(items) -> dict:
    return {"items": [asdict(i) for i in items]}


def _require(args: dict, name: str) -> str:
    value = args.get(name)
    if not value or not isinstance(value, str):
        raise ConnectorError("invalid_args", f"'{name}' is required.")
    return value


# Upload (multipart bytes) is not JSON-arg shaped, so
# ``google_drive.upload_bytes`` has no dispatch entry — it is called
# from code, not from the agent. Everything else is registered here.
TOOL_DEFINITIONS = [
    {"name": "google_drive.search",
     "description": "Search the user's Google Drive by file name / full text.",
     "parameters": {"type": "object",
                    "properties": {"query": {"type": "string"},
                                   "max_results": {"type": "integer", "default": 10}},
                    "required": ["query"]}},
    {"name": "google_drive.list",
     "description": "List files in a Google Drive folder (default: root).",
     "parameters": {"type": "object",
                    "properties": {"parent_id": {"type": "string"},
                                   "max_results": {"type": "integer", "default": 10}},
                    "required": []}},
    {"name": "google_drive.get",
     "description": "Get one Google Drive file's metadata.",
     "parameters": {"type": "object",
                    "properties": {"provider_id": {"type": "string"}},
                    "required": ["provider_id"]}},
    {"name": "google_drive.get_text",
     "description": "Read a Google Drive file as plain text (Google Docs export, or text/* download).",
     "parameters": {"type": "object",
                    "properties": {"provider_id": {"type": "string"}},
                    "required": ["provider_id"]}},
    {"name": "google_drive.create",
     "description": "Create a Google Doc in Drive, optionally with text. SENSITIVE: needs approval (guard grant).",
     "parameters": {"type": "object",
                    "properties": {"title": {"type": "string"},
                                   "text": {"type": "string"},
                                   "parent_id": {"type": "string"}},
                    "required": ["title"]}},
    {"name": "google_drive.delete",
     "description": "Delete a Google Drive file (moves to trash). SENSITIVE: needs approval (guard grant).",
     "parameters": {"type": "object",
                    "properties": {"provider_id": {"type": "string"}},
                    "required": ["provider_id"]}},
    {"name": "google_docs.search",
     "description": "Search the user's Google Docs by name / text.",
     "parameters": {"type": "object",
                    "properties": {"query": {"type": "string"},
                                   "max_results": {"type": "integer", "default": 10}},
                    "required": ["query"]}},
    {"name": "google_docs.get",
     "description": "Get one Google Doc's metadata.",
     "parameters": {"type": "object",
                    "properties": {"provider_id": {"type": "string"}},
                    "required": ["provider_id"]}},
    {"name": "google_docs.get_text",
     "description": "Read a Google Doc as plain text.",
     "parameters": {"type": "object",
                    "properties": {"provider_id": {"type": "string"}},
                    "required": ["provider_id"]}},
    {"name": "google_docs.create",
     "description": "Create a Google Doc, optionally with text. SENSITIVE: needs approval (guard grant).",
     "parameters": {"type": "object",
                    "properties": {"title": {"type": "string"},
                                   "text": {"type": "string"},
                                   "parent_id": {"type": "string"}},
                    "required": ["title"]}},
    {"name": "google_docs.update",
     "description": "Append text to a Google Doc. SENSITIVE: needs approval (guard grant).",
     "parameters": {"type": "object",
                    "properties": {"provider_id": {"type": "string"},
                                   "text": {"type": "string"}},
                    "required": ["provider_id", "text"]}},
    {"name": "notion.search",
     "description": "Search the user's Notion pages/databases.",
     "parameters": {"type": "object",
                    "properties": {"query": {"type": "string"},
                                   "max_results": {"type": "integer", "default": 10}},
                    "required": ["query"]}},
    {"name": "notion.list",
     "description": "List the children blocks of a Notion page.",
     "parameters": {"type": "object",
                    "properties": {"parent_id": {"type": "string"},
                                   "max_results": {"type": "integer", "default": 10}},
                    "required": ["parent_id"]}},
    {"name": "notion.get",
     "description": "Get one Notion page's metadata.",
     "parameters": {"type": "object",
                    "properties": {"provider_id": {"type": "string"}},
                    "required": ["provider_id"]}},
    {"name": "notion.get_text",
     "description": "Read a Notion page as plain text (children blocks).",
     "parameters": {"type": "object",
                    "properties": {"provider_id": {"type": "string"}},
                    "required": ["provider_id"]}},
    {"name": "notion.create",
     "description": "Create a Notion page under a parent page, optionally with a first paragraph. SENSITIVE: needs approval (guard grant).",
     "parameters": {"type": "object",
                    "properties": {"title": {"type": "string"},
                                   "text": {"type": "string"},
                                   "parent_id": {"type": "string"}},
                    "required": ["title", "parent_id"]}},
    {"name": "notion.update",
     "description": "Append a paragraph to a Notion page. SENSITIVE: needs approval (guard grant).",
     "parameters": {"type": "object",
                    "properties": {"provider_id": {"type": "string"},
                                   "text": {"type": "string"}},
                    "required": ["provider_id", "text"]}},
]


def dispatch(ctx: ConnectorContext, tool: str, args: dict | None) -> str:
    """Route one connector tool call. Never raises; failures are JSON."""
    args = dict(args or {})
    try:
        if tool.startswith("google_drive."):
            conn = get_connector("google_drive", ctx)
            if tool == "google_drive.search":
                return _ok(tool, _items_result(conn.search(
                    _require(args, "query"), limit=args.get("max_results", 10))))
            if tool == "google_drive.list":
                return _ok(tool, _items_result(conn.list(
                    parent_id=args.get("parent_id", ""), limit=args.get("max_results", 10))))
            if tool == "google_drive.get":
                return _ok(tool, _item_result(conn.get(_require(args, "provider_id"))))
            if tool == "google_drive.get_text":
                return _ok(tool, {"text": conn.get_text(_require(args, "provider_id"))})
            if tool == "google_drive.create":
                return _ok(tool, _item_result(conn.create(
                    title=_require(args, "title"), text=args.get("text", ""),
                    parent_id=args.get("parent_id", ""))))
            if tool == "google_drive.delete":
                provider_id = _require(args, "provider_id")
                conn.delete(provider_id)
                return _ok(tool, {"deleted": provider_id})
        elif tool.startswith("google_docs."):
            conn = get_connector("google_docs", ctx)
            if tool == "google_docs.search":
                return _ok(tool, _items_result(conn.search(
                    _require(args, "query"), limit=args.get("max_results", 10))))
            if tool == "google_docs.get":
                return _ok(tool, _item_result(conn.get(_require(args, "provider_id"))))
            if tool == "google_docs.get_text":
                return _ok(tool, {"text": conn.get_text(_require(args, "provider_id"))})
            if tool == "google_docs.create":
                return _ok(tool, _item_result(conn.create(
                    title=_require(args, "title"), text=args.get("text", ""),
                    parent_id=args.get("parent_id", ""))))
            if tool == "google_docs.update":
                return _ok(tool, _item_result(conn.update(
                    _require(args, "provider_id"), text=_require(args, "text"))))
        elif tool.startswith("notion."):
            conn = get_connector("notion", ctx)
            if tool == "notion.search":
                return _ok(tool, _items_result(conn.search(
                    _require(args, "query"), limit=args.get("max_results", 10))))
            if tool == "notion.list":
                return _ok(tool, _items_result(conn.list(
                    parent_id=_require(args, "parent_id"), limit=args.get("max_results", 10))))
            if tool == "notion.get":
                return _ok(tool, _item_result(conn.get(_require(args, "provider_id"))))
            if tool == "notion.get_text":
                return _ok(tool, {"text": conn.get_text(_require(args, "provider_id"))})
            if tool == "notion.create":
                return _ok(tool, _item_result(conn.create(
                    title=_require(args, "title"), text=args.get("text", ""),
                    parent_id=_require(args, "parent_id"))))
            if tool == "notion.update":
                return _ok(tool, _item_result(conn.update(
                    _require(args, "provider_id"), text=_require(args, "text"))))
        return tool_error(f"Unknown connector tool '{tool}'.", code="invalid_args")
    except ConnectorError as exc:
        return json.dumps({"ok": False, "error": exc.as_dict()}, ensure_ascii=False)
    except Exception:  # fail-closed: unexpected errors deny, never leak
        return tool_error("Connector failed.", code="provider_error")
