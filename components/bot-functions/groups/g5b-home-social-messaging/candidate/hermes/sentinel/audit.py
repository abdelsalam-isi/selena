"""Append-only Sentinel audit log (Hermes side, candidate).

Every gate decision, taint event, refusal and grant is logged with a
stable audit id. The log is per-user: the deploy wiring writes each
user's records under their own ``workspace/audit/sentinel.jsonl`` —
never into a shared file another user can read. An audit-write failure
is swallowed (stderr fallback) and NEVER turns a refusal into an allow.

In this candidate the sink is an in-memory list (tests assert on it)
plus stderr; ``set_sink()`` lets the deploy wiring attach the real
per-user file sink.
"""

from __future__ import annotations

import json
import sys
import time

_RECORDS = []
_SINK = None


def set_sink(sink) -> None:
    """``sink`` is a callable taking one dict record."""
    global _SINK
    _SINK = sink


def log(event: str, fields: dict) -> None:
    record = {"ts": time.time(), "event": event, **fields}
    _RECORDS.append(record)
    try:
        if _SINK is not None:
            _SINK(record)
    except Exception:  # noqa: BLE001 — audit failure never opens the gate
        try:
            print("sentinel-audit-fallback: " + json.dumps(record, ensure_ascii=False),
                  file=sys.stderr)
        except Exception:
            pass


def records() -> list:
    return list(_RECORDS)


def clear() -> None:
    _RECORDS.clear()
