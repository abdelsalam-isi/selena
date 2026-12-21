# G2 — Goals (Function 11, MISSING, built from scratch). Hermes side.
#
# Design (researched by meaning first, 2026-11-11): the goal trackers
# that survive split a goal into two frequencies — high-frequency
# check-ins (daily/weekly habits) and low-frequency strategic goals
# (monthly/yearly, direction + adjustment) — and break every goal into
# milestones with dates, because a bare percentage tells the user
# nothing about pace. Sources: the 2026 goal-tracker design (habits vs
# strategic goals, grid/matrix check-ins), Stackby's Goals Tracker +
# Milestones tables, ByDesign's AI-built plan (goal page with tasks,
# subtasks, deadlines, progress). No vendor has a standard taxonomy or
# wire format for this; the model below is Selena's own — the Muse-app
# `user_goal.*` tools are THIS deployment's, not Selena's, and were
# NOT copied.
#
# Model:
#   Goal      {id, title, category, status, target_date|null,
#              created_at, updated_at, milestones[], check_ins[]}
#   Milestone {id, title, due|null, weight (default 1), done: bool,
#              done_at|null}
#   CheckIn   {id, at, note, milestone_id|null}
#
# Progress engine (deterministic, no LLM):
#   progress = sum(weight of done milestones) / sum(all weights),
#   or, with no milestones, 0 unless status == "done" (then 1).
#   pace (vs target_date): expected = elapsed/total time since
#   created_at; on_track if progress >= expected - 0.10,
#   at_risk if progress >= expected - 0.25, else behind.
#   No target_date -> pace "unknown". Past target + incomplete ->
#   behind only when progress is more than 0.25 below expected
#   (expected is 1.0 once the target has passed, so e.g. 80% done
#   with a past target -> at_risk, not behind).
#   A check-in optionally marks a milestone done (milestone_id) and
#   always records the note + timestamp so progress updates are
#   explainable, never a bare number.
#
# Statuses: active | paused | done | abandoned. Only the owner of the
# workspace can read/write; ids are looked up in the caller's own
# goals.json only (cross-user id -> NotFound, §36).
"""Goals data model + plans/progress engine (Hermes candidate)."""

from __future__ import annotations

import itertools
import re
import uuid
from datetime import datetime, timezone

from .store import (BadRequest, NotFound, load_collection, save_collection)

COLLECTION = "goals"
FILENAME = "goals.json"

STATUSES = {"active", "paused", "done", "abandoned"}
CATEGORIES = {"health", "study", "career", "finance", "personal",
              "family", "other"}
PACE_VALUES = {"on_track", "at_risk", "behind", "unknown"}

_utcnow = lambda: datetime.now(timezone.utc)  # noqa: E731
_id = itertools.count(1)


def _now_iso() -> str:
    return _utcnow().isoformat().replace("+00:00", "Z")


def _new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


def _parse_iso(s):
    if not isinstance(s, str):
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def _valid_title(title) -> bool:
    return (isinstance(title, str) and 1 <= len(title.strip()) <= 200
            and "\n" not in title.strip())


# ─── Progress engine (pure functions — unit-tested directly) ─────────

def _clamped_weight(m: dict) -> int:
    """Milestone weight, clamped to 1–10 exactly like creation clamps
    it (_validate_milestone). compute_progress must not trust a
    hand-built goal dict: an unclamped weight 50 would skew progress.
    Unparseable weights count as the default 1."""
    try:
        return max(1, min(10, int(m.get("weight", 1) or 1)))
    except (TypeError, ValueError):
        return 1


def compute_progress(goal: dict) -> float:
    """Milestone-weighted progress in [0, 1]."""
    milestones = goal.get("milestones") or []
    if not milestones:
        return 1.0 if goal.get("status") == "done" else 0.0
    total = sum(_clamped_weight(m) for m in milestones)
    done = sum(_clamped_weight(m) for m in milestones if m.get("done"))
    return round(done / total, 4) if total else 0.0


def compute_pace(goal: dict, now: datetime | None = None) -> str:
    """Pace vs the target date. Deterministic; no LLM involved."""
    now = now or _utcnow()
    if goal.get("status") in ("done", "abandoned"):
        return "unknown"
    target = _parse_iso(goal.get("target_date"))
    created = _parse_iso(goal.get("created_at"))
    if not target or not created:
        return "unknown"
    if target <= created:
        return "behind" if compute_progress(goal) < 1.0 else "unknown"
    total = (target - created).total_seconds()
    elapsed = (now - created).total_seconds()
    expected = max(0.0, min(1.0, elapsed / total)) if total > 0 else 1.0
    progress = compute_progress(goal)
    if progress >= expected - 0.10:
        return "on_track"
    if progress >= expected - 0.25:
        return "at_risk"
    return "behind"


def with_derived(goal: dict) -> dict:
    """Return a copy with computed progress/pace attached for the client."""
    out = dict(goal)
    out["progress"] = compute_progress(goal)
    out["pace"] = compute_pace(goal)
    out["milestones_done"] = sum(1 for m in goal.get("milestones") or []
                                 if m.get("done"))
    out["milestones_total"] = len(goal.get("milestones") or [])
    return out


# ─── Validation ─────────────────────────────────────────────────────

def _validate_milestone(raw: dict, i: int) -> dict:
    if not isinstance(raw, dict):
        raise BadRequest(f"milestone {i} is not an object")
    if not _valid_title(raw.get("title")):
        raise BadRequest(f"milestone {i} needs a title")
    due = raw.get("due")
    if due is not None and _parse_iso(due) is None:
        raise BadRequest(f"milestone {i} has a bad due date")
    try:
        weight = int(raw.get("weight", 1))
    except (TypeError, ValueError):
        raise BadRequest(f"milestone {i} has a bad weight")
    return {"id": _new_id("ms"), "title": raw["title"].strip(),
            "due": due, "weight": max(1, min(10, weight)),
            "done": False, "done_at": None}


# ─── CRUD + check-ins (caller-scoped) ───────────────────────────────

def list_goals(caller: str) -> list:
    goals = load_collection(caller, COLLECTION, FILENAME)
    goals.sort(key=lambda g: g.get("created_at", ""), reverse=True)
    return [with_derived(g) for g in goals]


def get_goal(caller: str, goal_id: str) -> dict:
    for g in load_collection(caller, COLLECTION, FILENAME):
        if g.get("id") == goal_id:
            return with_derived(g)
    raise NotFound("goal not found")


def create_goal(caller: str, body: dict) -> dict:
    if not isinstance(body, dict):
        raise BadRequest("goal body must be an object")
    if not _valid_title(body.get("title")):
        raise BadRequest("goal needs a title")
    category = body.get("category") or "other"
    if category not in CATEGORIES:
        raise BadRequest("unknown category")
    target = body.get("target_date")
    if target is not None and _parse_iso(target) is None:
        raise BadRequest("bad target_date")
    milestones = [_validate_milestone(m, i)
                  for i, m in enumerate(body.get("milestones") or [])]
    now = _now_iso()
    goal = {"id": _new_id("goal"), "title": body["title"].strip(),
            "category": category, "status": "active",
            "target_date": target, "created_at": now, "updated_at": now,
            "milestones": milestones, "check_ins": []}
    goals = load_collection(caller, COLLECTION, FILENAME)
    goals.append(goal)
    save_collection(caller, COLLECTION, FILENAME, goals)
    return with_derived(goal)


def update_goal(caller: str, goal_id: str, body: dict) -> dict:
    if not isinstance(body, dict):
        raise BadRequest("goal body must be an object")
    goals = load_collection(caller, COLLECTION, FILENAME)
    for g in goals:
        if g.get("id") != goal_id:
            continue
        if "title" in body:
            if not _valid_title(body["title"]):
                raise BadRequest("bad title")
            g["title"] = body["title"].strip()
        if "category" in body:
            if body["category"] not in CATEGORIES:
                raise BadRequest("unknown category")
            g["category"] = body["category"]
        if "status" in body:
            if body["status"] not in STATUSES:
                raise BadRequest("unknown status")
            g["status"] = body["status"]
            if body["status"] == "done" and not g.get("milestones"):
                pass  # progress derives from status when no milestones
        if "target_date" in body:
            if (body["target_date"] is not None
                    and _parse_iso(body["target_date"]) is None):
                raise BadRequest("bad target_date")
            g["target_date"] = body["target_date"]
        g["updated_at"] = _now_iso()
        save_collection(caller, COLLECTION, FILENAME, goals)
        return with_derived(g)
    raise NotFound("goal not found")


def check_in(caller: str, goal_id: str, body: dict) -> dict:
    """Record a check-in; optionally mark one milestone done.

    A check-in is the progress update itself: note + timestamp, and an
    optional milestone completion. It never invents progress — the
    derived progress only moves when a milestone is marked done (or the
    goal itself is marked done).
    """
    if not isinstance(body, dict):
        raise BadRequest("check-in body must be an object")
    note = body.get("note") or ""
    if not isinstance(note, str) or len(note) > 1000:
        raise BadRequest("bad note")
    milestone_id = body.get("milestone_id")
    goals = load_collection(caller, COLLECTION, FILENAME)
    for g in goals:
        if g.get("id") != goal_id:
            continue
        if g.get("status") in ("done", "abandoned"):
            raise BadRequest("goal is closed")
        if milestone_id is not None:
            ms = next((m for m in g.get("milestones") or []
                       if m.get("id") == milestone_id), None)
            if ms is None:
                raise NotFound("milestone not found")
            if not ms.get("done"):
                ms["done"] = True
                ms["done_at"] = _now_iso()
        entry = {"id": _new_id("ci"), "at": _now_iso(),
                 "note": note.strip(), "milestone_id": milestone_id}
        g.setdefault("check_ins", []).append(entry)
        g["updated_at"] = _now_iso()
        save_collection(caller, COLLECTION, FILENAME, goals)
        return with_derived(g)
    raise NotFound("goal not found")


def delete_goal(caller: str, goal_id: str) -> None:
    goals = load_collection(caller, COLLECTION, FILENAME)
    kept = [g for g in goals if g.get("id") != goal_id]
    if len(kept) == len(goals):
        raise NotFound("goal not found")
    save_collection(caller, COLLECTION, FILENAME, kept)
