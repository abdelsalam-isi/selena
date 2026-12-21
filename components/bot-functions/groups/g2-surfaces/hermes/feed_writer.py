# G2 — Feed writer (Function 9, completing the W39 display-only
# candidate). Hermes side.
#
# W39 built the Feed DISPLAY (list view + GET contract) only; the
# writer side (scheduled generation + Hermes endpoints) was SPEC ONLY.
# This module builds it.
#
# Design (researched by meaning first, 2026-11-11): the personal-agent
# systems that actually ship do it in two deliberately separate parts
# — (1) a DETERMINISTIC digest that reads the user's own board/state
# and writes a dated report, which NEVER mutates anything and therefore
# always works even if the LLM layer is off or fails; (2) an OPT-IN
# LLM curation pass over the same items, bounded by a port. Sources:
# Personal Task Assistant's daily ritual (deterministic digest first,
# opt-in worker second, human review is final acceptance), the GitHub
# Digest system (scrape -> LLM curate -> deliver, per-source rate
# limits, cheap fast model for curation), and the Daily Digest Agent
# (scheduled cron, agent plans its own searches, self-improves via a
# skill log). The same shape is adopted here: deterministic first,
# curation as a replaceable port, delivery = the feed.json collection
# the W39 client already reads.
#
# Schedule (feed_schedule, §2): daily digest 06:00, daily summary
# 18:00, weekly momentum Monday 06:00 — all per-user, all idempotent
# (slot key = kind + date; a second run for the same slot returns the
# existing item instead of duplicating). The scheduler itself (cron /
# task store) is NOT rebuilt here: function 6's task store / scheduler
# exists as a candidate and the writer is invoked through it — this
# module exposes `run_slot(caller, slot, now)` for the scheduler to
# call, plus the cron lines to install. No polling, no new daemon.
#
# Signals (all from the caller's OWN workspace only): goals due soon /
# overdue, milestones due, new artifacts, proposed ideas, unchecked
# feed. No external fetch in the deterministic pass; the curation port
# receives only the already-built items, never raw files.
#
# Feed item shape is EXACTLY W39 CONTRACTS.md §2.3 (id, title, summary,
# kind digest|alert|summary, source_name, source_url|null,
# published_at, read). The writer adds nothing to the wire shape.
"""Scheduled Feed generation — deterministic digest + opt-in curation."""

from __future__ import annotations

import hashlib
import uuid
from datetime import datetime, timezone

from .store import load_collection, save_collection

COLLECTION = "feed"
FILENAME = "feed.json"
MAX_ITEMS = 200

# Slots: (slot name, kind, cron) — the cron lines are for the scheduler
# (function 6 candidate); this module only implements the run.
SLOTS = {
    "morning": ("digest", "0 6 * * *"),
    "evening": ("summary", "0 18 * * *"),
    "weekly": ("digest", "0 6 * * 1"),
}
SOURCE_NAME = "سيلينا"


def strip_bookkeeping(item: dict) -> dict:
    """Wire shape is exactly W39 §2.3: writer bookkeeping
    (slot_key/slot/signal_count) never leaves Hermes. Used by
    list_feed, mark_read, and the run-slot dispatch response."""
    return {k: v for k, v in item.items()
            if k not in ("slot_key", "slot", "signal_count")}


def _now_iso(now: datetime | None = None) -> str:
    dt = now or datetime.now(timezone.utc)
    return dt.isoformat().replace("+00:00", "Z")


def _slot_key(slot: str, day: str) -> str:
    return hashlib.sha256(f"{slot}:{day}".encode("utf-8")).hexdigest()[:16]


def _parse_iso(s):
    if not isinstance(s, str):
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def collect_signals(caller: str, now: datetime | None = None) -> list:
    """Deterministic signal collection from the caller's own workspace.

    Returns a list of plain signal dicts {title, summary, kind,
    source_name, source_url}. Pure read — never mutates anything.
    """
    now = now or datetime.now(timezone.utc)
    signals = []
    goals = load_collection(caller, "goals", "goals.json")
    for g in goals:
        if g.get("status") != "active":
            continue
        target = _parse_iso(g.get("target_date"))
        if target is None:
            continue
        days = (target - now).days
        if days < 0:
            signals.append({"title": f"هدف متأخر: {g.get('title', '')}",
                            "summary": f"كان موعد هدف «{g.get('title', '')}» "
                                       f"قبل {-days} يوم ولم يكتمل بعد.",
                            "kind": "alert", "source_name": SOURCE_NAME,
                            "source_url": None})
        elif days <= 3:
            signals.append({"title": f"هدف يقترب موعده: {g.get('title', '')}",
                            "summary": f"موعد هدف «{g.get('title', '')}» بعد "
                                       f"{days} يوم.",
                            "kind": "digest", "source_name": SOURCE_NAME,
                            "source_url": None})
        for m in g.get("milestones") or []:
            due = _parse_iso(m.get("due"))
            if due and not m.get("done") and (due - now).days <= 2:
                signals.append({"title": f"محطة مستحقة: {m.get('title', '')}",
                                "summary": f"محطة «{m.get('title', '')}» من هدف "
                                           f"«{g.get('title', '')}» مستحقة خلال "
                                           f"يومين.",
                                "kind": "alert", "source_name": SOURCE_NAME,
                                "source_url": None})
    artifacts = load_collection(caller, "artifacts", "artifacts.json")
    for a in artifacts[-3:]:
        signals.append({"title": f"جديد: {a.get('title', '')}",
                        "summary": a.get("summary", "") or "",
                        "kind": "summary", "source_name": SOURCE_NAME,
                        "source_url": None})
    ideas = load_collection(caller, "ideas", "ideas.json")
    for i in ideas:
        if i.get("status") == "proposed":
            signals.append({"title": f"فكرة مقترحة: {i.get('title', '')}",
                            "summary": i.get("rationale", "") or "",
                            "kind": "digest", "source_name": SOURCE_NAME,
                            "source_url": None})
    return signals


def curate_identity(signals: list) -> list:
    """Default curation port: identity. The deterministic digest ships
    as-is; an LLM curation adapter (same signature: signals -> signals)
    can be plugged in by the Hermes track later. It must never invent
    items, only rank/trim/summarise the signals it is given."""
    return list(signals)


def run_slot(caller: str, slot: str, now: datetime | None = None,
             curate=curate_identity) -> dict:
    """Generate one feed item for a slot. Idempotent: the same
    (slot, UTC date) returns the existing item, never a duplicate.

    Returns {"ok": True, "item": ..., "created": bool}.
    """
    if slot not in SLOTS:
        raise ValueError(f"unknown slot: {slot!r}")
    now = now or datetime.now(timezone.utc)
    day = now.strftime("%Y-%m-%d")
    key = _slot_key(slot, day)
    kind, _cron = SLOTS[slot]
    items = load_collection(caller, COLLECTION, FILENAME)
    for it in items:
        if it.get("slot_key") == key:
            return {"ok": True, "item": it, "created": False}
    signals = curate(collect_signals(caller, now))
    title = ("ملخص الصباح" if slot == "morning" else
             "ملخص المساء" if slot == "evening" else
             "ملخص الأسبوع")
    if not signals:
        summary = ("لا توجد أهداف مستحقة ولا مصنوعات جديدة ولا أفكار "
                   "مقترحة اليوم.")
    else:
        lines = [f"• {s['title']}" for s in signals[:8]]
        summary = "\n".join(lines)
    item = {"id": f"feed_{uuid.uuid4().hex[:12]}",
            "title": title, "summary": summary, "kind": kind,
            "source_name": SOURCE_NAME, "source_url": None,
            "published_at": _now_iso(now), "read": False,
            "slot_key": key, "slot": slot,
            "signal_count": len(signals)}
    items.append(item)
    items.sort(key=lambda i: i.get("published_at", ""), reverse=True)
    save_collection(caller, COLLECTION, FILENAME, items[:MAX_ITEMS])
    return {"ok": True, "item": item, "created": True}


def list_feed(caller: str) -> list:
    items = load_collection(caller, COLLECTION, FILENAME)
    items.sort(key=lambda i: i.get("published_at", ""), reverse=True)
    # slot_key/slot/signal_count are writer bookkeeping, not wire fields.
    return [strip_bookkeeping(it) for it in items]


def mark_read(caller: str, item_id: str, read: bool = True) -> dict:
    items = load_collection(caller, COLLECTION, FILENAME)
    for it in items:
        if it.get("id") == item_id:
            it["read"] = bool(read)
            save_collection(caller, COLLECTION, FILENAME, items)
            return strip_bookkeeping(it)
    from .store import NotFound
    raise NotFound("feed item not found")


CRON_LINES = [
    "# G2 feed writer — install in the function-6 scheduler, not a new daemon.",
    "# morning digest 06:00, evening summary 18:00, weekly Monday 06:00 (UTC).",
    "0 6 * * * hermes-feed-run morning",
    "0 18 * * * hermes-feed-run evening",
    "0 6 * * 1 hermes-feed-run weekly",
]
