# G2 — Surfaces service router (Hermes side, CANDIDATE ONLY).
#
# Dispatches `service: "surfaces"` platform.call requests to the W39
# read endpoints (artifacts/feed/ideas lists — already specced, now
# implemented against the same JSON collections) plus the G2 additions:
# goals CRUD + check-ins, library index, feed writer (run_slot entry
# for the scheduler; the list endpoint serves what it wrote), feed
# mark-read, and ideas build/accept/decline/re-propose.
#
# The browser contract is unchanged from W39: the Selena client sends
# selenaApi.rpc("platform.call", {service: "surfaces", path, method}).
# This router is the Hermes-side handler for that service; the Selena
# tree gains NO route handler, NO database access, NO backend logic.
#
# Auth/identity: `caller` is the authenticated platform.call session
# identity, passed in by the Hermes dispatcher — never taken from the
# request body, query, or path. Quota: an optional `quota_gate`
# callable; if it raises QuotaDenied the request is answered 429 and
# nothing is served (fail-closed).
"""Surfaces service router — read + write dispatch (Hermes candidate)."""

from __future__ import annotations

import re
from urllib.parse import parse_qs, urlparse

from . import feed_writer, goals, ideas_build, library
from .store import (BadRequest, NotFound, QuotaDenied, clamp_limit,
                    error_envelope, load_collection, ok_item, ok_list,
                    paginate)

# W39 §2 shapes are preserved verbatim for artifacts/feed/ideas lists.


def _page(items, params):
    return paginate(items, clamp_limit(params.get("limit", [None])[0]),
                    params.get("cursor", [None])[0])


def _artifacts_list(caller, params, **kw):
    items = load_collection(caller, "artifacts", "artifacts.json")
    items.sort(key=lambda i: i.get("created_at", ""), reverse=True)
    page, nxt = _page(items, params)
    return 200, ok_list([{k: v for k, v in a.items()
                          if k not in ("content_text", "content_url",
                                       "source_idea_id")} for a in page], nxt)


def _artifact_get(caller, params, id, **kw):
    for a in load_collection(caller, "artifacts", "artifacts.json"):
        if a.get("id") == id:
            return 200, ok_item(a)
    raise NotFound("artifact not found")


def _feed_list(caller, params, **kw):
    page, nxt = _page(feed_writer.list_feed(caller), params)
    return 200, ok_list(page, nxt)


def _ideas_list(caller, params, **kw):
    page, nxt = _page(ideas_build.list_ideas(caller), params)
    return 200, ok_list(page, nxt)


def _goals_list(caller, params, **kw):
    page, nxt = _page(goals.list_goals(caller), params)
    return 200, ok_list(page, nxt)


def _library_list(caller, params, **kw):
    items = library.list_library(caller,
                                 query=params.get("q", [None])[0],
                                 kind=params.get("kind", [None])[0])
    page, nxt = _page(items, params)
    return 200, ok_list(page, nxt)


_READ_ROUTES = [
    ("GET", re.compile(r"^/v1/surfaces/artifacts$"), _artifacts_list),
    ("GET", re.compile(r"^/v1/surfaces/artifacts/(?P<id>[^/]+)$"),
     _artifact_get),
    ("GET", re.compile(r"^/v1/surfaces/feed$"), _feed_list),
    ("GET", re.compile(r"^/v1/surfaces/ideas$"), _ideas_list),
    ("GET", re.compile(r"^/v1/surfaces/goals$"), _goals_list),
    ("GET", re.compile(r"^/v1/surfaces/library$"), _library_list),
]


def dispatch(caller: str, path: str, method: str = "GET", body=None,
             quota_gate=None) -> tuple:
    """Route one surfaces request. Returns (http_status, envelope dict).

    `caller` is the authenticated session identity. `body` is the
    already-parsed JSON body (or None). Unknown paths and cross-user
    ids are answered exactly like a missing item (404 not_found).
    """
    try:
        if quota_gate is not None:
            quota_gate(caller)  # raises QuotaDenied -> 429, fail-closed
        parsed = urlparse(path)
        params = parse_qs(parsed.query)
        clean = parsed.path.rstrip("/") or "/"
        m = method.upper()

        for rm, rx, fn in _READ_ROUTES:
            if m != rm:
                continue
            match = rx.match(clean)
            if match:
                return fn(caller, params, **match.groupdict())

        b = body if isinstance(body, dict) else {}
        id_m = lambda pat: re.match(pat, clean)  # noqa: E731

        if m == "POST" and (mm := id_m(r"^/v1/surfaces/ideas/([^/]+)/build$")):
            try:
                return ideas_build.build_idea(caller, mm.group(1))
            except ideas_build.ApprovalDenied as e:
                return 403, error_envelope("approval_required", str(e))
        if m == "POST" and (mm := id_m(r"^/v1/surfaces/ideas/([^/]+)/decline$")):
            return 200, ok_item(ideas_build.decline_idea(caller, mm.group(1)))
        if m == "POST" and (mm := id_m(r"^/v1/surfaces/ideas/([^/]+)/accept$")):
            return 200, ok_item(ideas_build.accept_idea(caller, mm.group(1)))
        if m == "POST" and (mm := id_m(r"^/v1/surfaces/ideas/([^/]+)/re-propose$")):
            return 200, ok_item(ideas_build.re_propose_idea(caller, mm.group(1)))
        if m == "POST" and clean == "/v1/surfaces/ideas":
            return 201, ok_item(ideas_build.create_idea(caller, b))
        if m == "POST" and clean == "/v1/surfaces/goals":
            return 201, ok_item(goals.create_goal(caller, b))
        if m == "PATCH" and (mm := id_m(r"^/v1/surfaces/goals/([^/]+)$")):
            return 200, ok_item(goals.update_goal(caller, mm.group(1), b))
        if m == "DELETE" and (mm := id_m(r"^/v1/surfaces/goals/([^/]+)$")):
            goals.delete_goal(caller, mm.group(1))
            return 200, {"ok": True}
        if m == "POST" and (mm := id_m(
                r"^/v1/surfaces/goals/([^/]+)/check-in$")):
            return 200, ok_item(goals.check_in(caller, mm.group(1), b))
        if m == "POST" and (mm := id_m(r"^/v1/surfaces/feed/([^/]+)/read$")):
            return 200, ok_item(feed_writer.mark_read(
                caller, mm.group(1), bool(b.get("read", True))))
        if m == "POST" and clean == "/v1/surfaces/feed/run-slot":
            # Scheduler entry: {slot: morning|evening|weekly}. The
            # scheduler (function 6 candidate) calls this; not exposed
            # as a user button.
            if b.get("slot") not in feed_writer.SLOTS:
                raise BadRequest("unknown slot")
            result = feed_writer.run_slot(caller, b["slot"])
            # Same strip as the list output (D2): writer bookkeeping
            # (slot_key/slot/signal_count) never leaves Hermes.
            return 200, {"ok": True,
                         "item": feed_writer.strip_bookkeeping(result["item"]),
                         "created": result["created"]}

        raise NotFound("unknown surfaces route")
    except NotFound:
        return 404, error_envelope("not_found", "هذا العنصر غير موجود.")
    except BadRequest as e:
        return 400, error_envelope("bad_request", str(e))
    except QuotaDenied:
        return 429, error_envelope("quota_exceeded", "انتهت الحصة اليومية.")
    except Exception:
        return 500, error_envelope("internal", "حدث خطأ — حاول مرة أخرى.")
