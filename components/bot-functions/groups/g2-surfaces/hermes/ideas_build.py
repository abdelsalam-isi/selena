# G2 — Ideas build endpoint (Function 10, completing the W39
# display-only candidate). Hermes side.
#
# W39 RESERVED `POST /v1/surfaces/ideas/{id}/build` as spec only and
# deliberately offered NO build button: the write had to wait for the
# §36 isolation gate + the Sentinel approval channel. This module
# builds the endpoint as a CANDIDATE, with both gates honoured in the
# design rather than assumed away:
#   - §36: the idea is looked up ONLY in the caller's own ideas.json;
#     any other id answers NotFound (never confirmed).
#   - Approval: a build is a WRITE that spends agent work, so it goes
#     through an approval hook — `approve(caller, idea)` — which
#     defaults to DENY (fail-closed) until the Sentinel approval
#     channel is wired in. The Selena client therefore only offers the
#     button with the understanding that Hermes may answer 403
#     `approval_required`; the candidate's DeterministicBuilder is the
#     stand-in execution path used for testing the state machine, not a
#     claim that live agent delegation exists.
#   - Execution: the BUILD itself is a port. `DeterministicBuilder`
#     (default, testable) writes a markdown plan artifact into the
#     caller's artifacts collection — a real artifact the W39 artifact
#     view can already render. `FrontAgentBuilder` is the interface the
#     Hermes track implements when live subagent hiring (function 5)
#     exists; it is NOT faked here.
#
# State machine (per idea, persisted in ideas.json):
#   proposed -> accepted -> building -> done
#   proposed/accepted -> declined
#   declined -> proposed (re-propose only, POST .../re-propose)
#   done is terminal; building/done are idempotent replays of POST
#   (returns the current state, never a second build or a second
#   artifact). A declined idea cannot be built until re-proposed.
#   Every status change goes through _transition(), which enforces
#   TRANSITIONS — the dict is the single source of truth, not a comment.
#
# Response (202 while building, 200 when already done):
#   {"ok": true, "status": "building"|"done", "artifact_id": str|null}
# Errors use the W39 §5 envelope; approval denial is 403
# {"code": "approval_required"}.
"""Ideas build endpoint — state machine + builder port (Hermes candidate)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from .store import (BadRequest, NotFound, load_collection, save_collection)

COLLECTION = "ideas"
FILENAME = "ideas.json"
ARTIFACTS = "artifacts"
ARTIFACTS_FILE = "artifacts.json"

TRANSITIONS = {
    "proposed": {"accepted", "declined", "building"},
    "accepted": {"building", "declined"},
    # "accepted" under building is the failed-build reset: an internal
    # recovery transition, not a user-facing one (see build_idea).
    "building": {"done", "declined", "accepted"},
    "done": set(),
    "declined": {"proposed"},  # re-propose only
}


def _transition(idea: dict, target: str) -> None:
    """Move one idea along TRANSITIONS; anything else is a 400.

    The single enforcement point for the state machine: every status
    change in this module — user transitions (accept/decline/
    re-propose/build) and the internal failed-build reset — goes
    through here. TRANSITIONS is therefore live code, not a comment.
    """
    allowed = TRANSITIONS.get(idea.get("status") or "", set())
    if target not in allowed:
        raise BadRequest(
            f"idea cannot move from {idea.get('status')} to {target}")
    idea["status"] = target


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class ApprovalDenied(Exception):
    """Sentinel approval channel refused (or is not wired in)."""


def approve_default(caller: str, idea: dict) -> None:
    """Default approval hook: DENY. Fail-closed until the Sentinel
    approval channel (W23) is wired in by the Hermes track. The
    endpoint is still fully testable by injecting an approver."""
    raise ApprovalDenied("idea builds need approval (Sentinel channel "
                         "not wired in this candidate)")


class DeterministicBuilder:
    """Stand-in builder: writes a markdown plan artifact from the idea.

    Deterministic and testable. It is NOT the live agent: it cannot
    run tools, search, or delegate. It exists so the state machine,
    idempotency, and artifact linkage can be proven end-to-end without
    claiming a live subagent spawn.
    """

    def build(self, caller: str, idea: dict) -> dict:
        now = _now_iso()
        art_id = f"art_{uuid.uuid4().hex[:12]}"
        body = (f"# {idea.get('title', '')}\n\n"
                f"{idea.get('rationale', '')}\n\n"
                f"## خطة التنفيذ\n\n"
                f"الجهد المقدر: {idea.get('effort') or 'غير محدد'}\n\n"
                f"هذه خطة أولية مبنية من الفكرة المقترحة. التنفيذ الكامل "
                f"يحتاج وكيلاً حياً (function 5).\n")
        artifacts = load_collection(caller, ARTIFACTS, ARTIFACTS_FILE)
        artifact = {"id": art_id, "title": idea.get("title", ""),
                    "kind": "markdown",
                    "summary": (idea.get("rationale", "") or "")[:200],
                    "mime": "text/markdown", "size_bytes": len(body.encode()),
                    "created_at": now, "updated_at": now,
                    "source_turn_id": None,
                    "content_text": body, "content_url": None,
                    "source_idea_id": idea.get("id")}
        artifacts.append(artifact)
        save_collection(caller, ARTIFACTS, ARTIFACTS_FILE, artifacts)
        return artifact


class FrontAgentBuilder:
    """Interface for the real builder (live subagent hiring, function 5).

    NOT implemented in this candidate: building an idea with a live
    agent needs §36 re-proof + Sentinel approval + the hiring seam.
    Raising here (instead of silently faking a build) is deliberate.
    """

    def build(self, caller: str, idea: dict) -> dict:
        raise NotImplementedError(
            "live agent build needs function 5 + §36 + Sentinel; "
            "not wired in this candidate")


def _load(caller: str):
    return load_collection(caller, COLLECTION, FILENAME)


def _save(caller: str, items):
    save_collection(caller, COLLECTION, FILENAME, items)


def create_idea(caller: str, body: dict) -> dict:
    """Ideas are normally proposed by the agent; the create path exists
    so the build endpoint is testable without the agent."""
    if not isinstance(body, dict):
        raise BadRequest("idea body must be an object")
    title = body.get("title")
    if not isinstance(title, str) or not 1 <= len(title.strip()) <= 200:
        raise BadRequest("idea needs a title")
    effort = body.get("effort")
    if effort is not None and effort not in ("small", "medium", "large"):
        raise BadRequest("bad effort")
    now = _now_iso()
    idea = {"id": f"idea_{uuid.uuid4().hex[:12]}",
            "title": title.strip(),
            "rationale": body.get("rationale") or "",
            "status": "proposed", "effort": effort,
            "created_at": now, "built_artifact_id": None}
    items = _load(caller)
    items.append(idea)
    _save(caller, items)
    return idea


def list_ideas(caller: str) -> list:
    items = _load(caller)
    items.sort(key=lambda i: i.get("created_at", ""), reverse=True)
    return items


def get_idea(caller: str, idea_id: str) -> dict:
    for i in _load(caller):
        if i.get("id") == idea_id:
            return i
    raise NotFound("idea not found")


def build_idea(caller: str, idea_id: str,
               approve=approve_default,
               builder=None) -> tuple:
    """POST /v1/surfaces/ideas/{id}/build.

    Returns (http_status, envelope). Idempotent: building/done replays
    the current state; done returns its artifact id.
    """
    builder = builder or DeterministicBuilder()
    items = _load(caller)
    idea = next((i for i in items if i.get("id") == idea_id), None)
    if idea is None:
        raise NotFound("idea not found")
    if idea.get("status") == "done":
        return 200, {"ok": True, "status": "done",
                     "artifact_id": idea.get("built_artifact_id")}
    if idea.get("status") == "building":
        return 202, {"ok": True, "status": "building",
                     "artifact_id": None}
    if idea.get("status") == "declined":
        raise BadRequest("declined ideas cannot be built; re-propose first")
    # Approval gate (fail-closed) before any work is spent.
    approve(caller, idea)
    _transition(idea, "building")
    _save(caller, items)
    try:
        artifact = builder.build(caller, idea)
    except Exception:
        # A failed build must not strand the idea in "building".
        items = _load(caller)
        for i in items:
            if i.get("id") == idea_id:
                _transition(i, "accepted")  # building -> accepted (reset)
        _save(caller, items)
        raise
    items = _load(caller)
    for i in items:
        if i.get("id") == idea_id:
            # N1: the success path goes through _transition like
            # every other status change — if the idea was declined
            # while the build ran, this raises 400 instead of
            # silently overwriting "declined" with "done".
            _transition(i, "done")
            i["built_artifact_id"] = artifact["id"]
    _save(caller, items)
    return 200, {"ok": True, "status": "done",
                 "artifact_id": artifact["id"]}


def accept_idea(caller: str, idea_id: str) -> dict:
    """POST /v1/surfaces/ideas/{id}/accept — proposed -> accepted.

    Accepting is the user saying "yes, build this": it makes the
    accept step of the promised machine callable instead of reachable
    only as a failed-build side effect. Any other state -> 400.
    """
    items = _load(caller)
    for i in items:
        if i.get("id") == idea_id:
            _transition(i, "accepted")
            _save(caller, items)
            return i
    raise NotFound("idea not found")


def decline_idea(caller: str, idea_id: str) -> dict:
    items = _load(caller)
    for i in items:
        if i.get("id") == idea_id:
            _transition(i, "declined")
            _save(caller, items)
            return i
    raise NotFound("idea not found")


def re_propose_idea(caller: str, idea_id: str) -> dict:
    """POST /v1/surfaces/ideas/{id}/re-propose — declined -> proposed.

    A declined idea is no longer terminal: re-proposing puts it back
    in the queue and it can be accepted/built again (a new build writes
    a new artifact and replaces built_artifact_id). Any other state
    -> 400.
    """
    items = _load(caller)
    for i in items:
        if i.get("id") == idea_id:
            _transition(i, "proposed")
            _save(caller, items)
            return i
    raise NotFound("idea not found")
