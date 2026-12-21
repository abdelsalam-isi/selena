"""Connector tool registry (Hermes side, candidate, G3a).

The front agent's view of function 13. Tool names are namespaced
``<service>.<action>`` so other groups add theirs without collision
(``booking.search`` etc. register here the same way — see INTERFACE.md).

Two surfaces:
- ``TOOL_DEFINITIONS`` — the model-facing schemas, in the same shape as
  the existing ``delegate_tool`` definitions (name / description /
  JSON-schema parameters). The agent only ever sees these names and
  schemas plus redacted results; it never sees credentials.
- ``dispatch(ctx, tool, args)`` — routes one call to the right connector
  bound to ``ctx.user_id`` and returns a JSON string:
  ``{"ok": true, "tool": ..., "result": {...}}`` on success, or the
  ``tool_error`` shape ``{"ok": false, "error": {"code", "message", ...}}``
  on failure. It never raises and never includes a secret in the output.

Deployment note: this registry is Hermes-side by design. The gateway
wires ``dispatch`` behind the Sentinel gate (``gate.py``) so every call
is a proposal the gate decides; the guard inside each connector is the
second, local enforcement point.
"""

from __future__ import annotations

import json

from .base import ConnectorContext
from .calendar import CalendarConnector
from .errors import ConnectorError
from .github import GitHubConnector
from .gmail import GmailConnector
from .oauth import ConnectFlow


def tool_error(message: str, code: str = "provider_error") -> str:
    """Same shape as the existing ``tools.registry.tool_error`` — a JSON
    string the agent loop treats as a failed tool result."""
    return json.dumps({"ok": False, "error": {"code": code, "message": message}},
                      ensure_ascii=False)


def _ok(tool: str, result: dict) -> str:
    return json.dumps({"ok": True, "tool": tool, "result": result}, ensure_ascii=False)


TOOL_DEFINITIONS = [
    {"name": "gmail.search",
     "description": "Search the user's Gmail (their own inbox only) with Gmail search syntax, e.g. 'from:user@example.com is:unread'. Returns message ids.",
     "parameters": {"type": "object",
                    "properties": {"query": {"type": "string"},
                                   "max_results": {"type": "integer", "default": 10},
                                   "page_token": {"type": "string"}},
                    "required": []}},
    {"name": "gmail.read",
     "description": "Read one Gmail message by id: headers, snippet, plain-text body, attachment metadata.",
     "parameters": {"type": "object",
                    "properties": {"message_id": {"type": "string"}},
                    "required": ["message_id"]}},
    {"name": "gmail.send",
     "description": "Send an email from the user's Gmail. SENSITIVE: needs the user's approval (grant or approval card) before it runs.",
     "parameters": {"type": "object",
                    "properties": {"to": {"type": "string"},
                                   "subject": {"type": "string"},
                                   "body": {"type": "string"},
                                   "cc": {"type": "string"}},
                    "required": ["to", "subject", "body"]}},
    {"name": "gmail.list_labels",
     "description": "List the user's Gmail labels (id, name, type).",
     "parameters": {"type": "object", "properties": {}, "required": []}},
    {"name": "calendar.list_events",
     "description": "List events on the user's own calendar in a time window (RFC 3339).",
     "parameters": {"type": "object",
                    "properties": {"calendar_id": {"type": "string", "default": "primary"},
                                   "time_min": {"type": "string"},
                                   "time_max": {"type": "string"},
                                   "max_results": {"type": "integer", "default": 10}},
                    "required": []}},
    {"name": "calendar.freebusy",
     "description": "Check when the user is busy, without reading event contents. Returns busy start/end pairs only.",
     "parameters": {"type": "object",
                    "properties": {"calendar_ids": {"type": "array", "items": {"type": "string"}},
                                   "time_min": {"type": "string"},
                                   "time_max": {"type": "string"}},
                    "required": ["time_min", "time_max"]}},
    {"name": "calendar.create_event",
     "description": "Create a calendar event on the user's own calendar. SENSITIVE: needs approval. No invites are emailed until send_updates is set (default none).",
     "parameters": {"type": "object",
                    "properties": {"summary": {"type": "string"},
                                   "start": {"type": "string"},
                                   "end": {"type": "string"},
                                   "calendar_id": {"type": "string", "default": "primary"},
                                   "description": {"type": "string"},
                                   "location": {"type": "string"},
                                   "attendees": {"type": "array", "items": {"type": "string"}},
                                   "event_id": {"type": "string"},
                                   "send_updates": {"type": "string", "default": "none"}},
                    "required": ["summary", "start", "end"]}},
    {"name": "calendar.delete_event",
     "description": "Delete a calendar event on the user's own calendar. SENSITIVE: needs approval.",
     "parameters": {"type": "object",
                    "properties": {"event_id": {"type": "string"},
                                   "calendar_id": {"type": "string", "default": "primary"}},
                    "required": ["event_id"]}},
    {"name": "github.list_repos",
     "description": "List the user's GitHub repositories.",
     "parameters": {"type": "object",
                    "properties": {"max_results": {"type": "integer", "default": 10}},
                    "required": []}},
    {"name": "github.get_repo",
     "description": "Get one GitHub repository's metadata (full name, visibility, description, updated time).",
     "parameters": {"type": "object",
                    "properties": {"owner": {"type": "string"},
                                   "repo": {"type": "string"}},
                    "required": ["owner", "repo"]}},
    {"name": "github.list_issues",
     "description": "List issues in a GitHub repository the user's token can access.",
     "parameters": {"type": "object",
                    "properties": {"owner": {"type": "string"},
                                   "repo": {"type": "string"},
                                   "state": {"type": "string", "default": "open"},
                                   "max_results": {"type": "integer", "default": 10}},
                    "required": ["owner", "repo"]}},
    {"name": "github.create_issue",
     "description": "Create a GitHub issue. SENSITIVE: needs approval.",
     "parameters": {"type": "object",
                    "properties": {"owner": {"type": "string"},
                                   "repo": {"type": "string"},
                                   "title": {"type": "string"},
                                   "body": {"type": "string"},
                                   "labels": {"type": "array", "items": {"type": "string"}}},
                    "required": ["owner", "repo", "title"]}},
    {"name": "github.get_file",
     "description": "Read a file (capped at 256 KB) or list a directory in a GitHub repository.",
     "parameters": {"type": "object",
                    "properties": {"owner": {"type": "string"},
                                   "repo": {"type": "string"},
                                   "path": {"type": "string"},
                                   "ref": {"type": "string"}},
                    "required": ["owner", "repo", "path"]}},
    {"name": "connectors.list",
     "description": "List the user's connected services (service, scopes, status). Never returns credentials.",
     "parameters": {"type": "object", "properties": {}, "required": []}},
]


def dispatch(ctx: ConnectorContext, tool: str, args: dict | None,
             connect_flow: ConnectFlow | None = None) -> str:
    """Route one connector tool call. Never raises; failures are JSON."""
    args = dict(args or {})
    try:
        if tool == "connectors.list":
            if connect_flow is None:
                return tool_error("Connect flow is not configured.", code="provider_error")
            return _ok(tool, {"connections": connect_flow.list_connections(ctx.user_id)})
        if tool.startswith("gmail."):
            conn = GmailConnector(ctx)
            if tool == "gmail.search":
                return _ok(tool, conn.search_messages(args.get("query", ""), args.get("max_results", 10),
                                                      args.get("page_token")))
            if tool == "gmail.read":
                return _ok(tool, conn.get_message(args.get("message_id", "")))
            if tool == "gmail.send":
                return _ok(tool, conn.send_message(args.get("to", ""), args.get("subject", ""),
                                                   args.get("body", ""), cc=args.get("cc")))
            if tool == "gmail.list_labels":
                return _ok(tool, conn.list_labels())
        elif tool.startswith("calendar."):
            conn = CalendarConnector(ctx)
            if tool == "calendar.list_events":
                return _ok(tool, conn.list_events(args.get("calendar_id", "primary"),
                                                  args.get("time_min"), args.get("time_max"),
                                                  args.get("max_results", 10)))
            if tool == "calendar.freebusy":
                return _ok(tool, conn.free_busy(args.get("calendar_ids"),
                                                args.get("time_min"), args.get("time_max")))
            if tool == "calendar.create_event":
                return _ok(tool, conn.create_event(
                    args.get("summary", ""), args.get("start", ""), args.get("end", ""),
                    calendar_id=args.get("calendar_id", "primary"),
                    description=args.get("description"), location=args.get("location"),
                    attendees=args.get("attendees"), event_id=args.get("event_id"),
                    send_updates=args.get("send_updates", "none")))
            if tool == "calendar.delete_event":
                return _ok(tool, conn.delete_event(args.get("event_id", ""),
                                                   args.get("calendar_id", "primary")))
        elif tool.startswith("github."):
            conn = GitHubConnector(ctx)
            if tool == "github.list_repos":
                return _ok(tool, conn.list_repos(args.get("max_results", 10)))
            if tool == "github.get_repo":
                return _ok(tool, conn.get_repo(args.get("owner", ""), args.get("repo", "")))
            if tool == "github.list_issues":
                return _ok(tool, conn.list_issues(args.get("owner", ""), args.get("repo", ""),
                                                  args.get("state", "open"),
                                                  args.get("max_results", 10)))
            if tool == "github.create_issue":
                return _ok(tool, conn.create_issue(args.get("owner", ""), args.get("repo", ""),
                                                   args.get("title", ""),
                                                   body=args.get("body"),
                                                   labels=args.get("labels")))
            if tool == "github.get_file":
                return _ok(tool, conn.get_file(args.get("owner", ""), args.get("repo", ""),
                                               args.get("path", ""), ref=args.get("ref")))
        return tool_error(f"Unknown connector tool '{tool}'.", code="invalid_args")
    except ConnectorError as exc:
        return json.dumps({"ok": False, "error": exc.as_dict()}, ensure_ascii=False)
    except Exception as exc:  # fail-closed: unexpected errors deny, never leak
        return tool_error(f"Connector failed: {type(exc).__name__}.", code="provider_error")
