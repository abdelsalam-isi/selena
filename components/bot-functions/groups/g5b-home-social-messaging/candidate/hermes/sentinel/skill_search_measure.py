"""Skill-search source measurement (Hermes side, candidate).

Owner decision 2026-11-11 ~00:15 EET (MASTER PLAN §3.4/§7.1):
(a) the 6-8 skill quota STAYS a quota — v11's R4 change to a ceiling
is REJECTED, do not implement it; (b) skill search is LOCAL first,
fallback 'first lab' (the owner's term for the second source — most
likely the registry/skills.sh, Unknown until clarified); MEASURE which
source is actually faster, do not assume.

This module is the measurement harness, not a policy change:
- ``measure_sources()`` times the same query set against two search
  functions (local catalog matcher, then the second source) and reports
  latency + hit quality per source. The winner is an OUTPUT, never
  hard-coded.
- ``HEAVY_SKILL_QUOTA_MIN / MAX`` (6/8) are kept as a QUOTA here: the
  heavy-turn selector must fill 6-8 skills (padding is NOT allowed to
  be noise — if fewer than 6 genuinely match, the turn records a
  quota-miss in the ledger instead of padding; the quota is the owner's
  rule, the ledger entry is the honest record of missing it).
- 'first lab' is passed in as a named source; the harness does not
  guess what it is. If the deploy wiring cannot resolve the name to a
  real source, the harness reports the second source as UNKNOWN
  (unmeasured), not as skills.sh.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

# Owner order 00:15 EET: 6-8 stays a QUOTA (v11 R4 ceiling rejected).
HEAVY_SKILL_QUOTA_MIN = 6
HEAVY_SKILL_QUOTA_MAX = 8

# Second source name as the owner said it. Identity: Unknown until he
# clarifies ('first lab' — most likely the registry/skills.sh).
SECOND_SOURCE_OWNER_TERM = "first lab"
SECOND_SOURCE_LIKELY = "registry/skills.sh (UNCONFIRMED — owner clarification owed)"


@dataclass
class SourceMeasurement:
    source: str
    queries: int = 0
    total_seconds: float = 0.0
    hits: int = 0

    @property
    def mean_ms(self) -> float:
        return (self.total_seconds / self.queries * 1000) if self.queries else 0.0

    @property
    def hit_rate(self) -> float:
        return (self.hits / self.queries) if self.queries else 0.0


@dataclass
class MeasurementReport:
    local: SourceMeasurement
    second: SourceMeasurement
    winner: str  # "local" | "first lab" | "tie" | "unmeasured"
    notes: list = field(default_factory=list)

    def summary(self) -> str:
        return (
            f"local: {self.local.mean_ms:.1f} ms/query, hit-rate "
            f"{self.local.hit_rate:.2f}; second source "
            f"({self.second.source}): {self.second.mean_ms:.1f} ms/query, "
            f"hit-rate {self.second.hit_rate:.2f}; faster: {self.winner}.")


def measure_sources(queries, local_search, second_search=None,
                    second_source_name: str = SECOND_SOURCE_OWNER_TERM) -> MeasurementReport:
    """Time both sources on the same queries. Each search function takes
    a query string and returns a list of matched skill names (possibly
    empty). No assumption about which is faster is made anywhere here."""
    local_m = SourceMeasurement(source="local catalog")
    for query in queries:
        start = time.perf_counter()
        try:
            hits = local_search(query) or []
        except Exception:  # noqa: BLE001 — a failing source scores 0 hits
            hits = []
        local_m.total_seconds += time.perf_counter() - start
        local_m.queries += 1
        local_m.hits += 1 if hits else 0
    if second_search is None:
        second_m = SourceMeasurement(source=second_source_name)
        return MeasurementReport(local=local_m, second=second_m,
                                 winner="unmeasured",
                                 notes=["Second source not wired: identity of "
                                        "'first lab' is Unknown; not measured."])
    second_m = SourceMeasurement(source=second_source_name)
    for query in queries:
        start = time.perf_counter()
        try:
            hits = second_search(query) or []
        except Exception:  # noqa: BLE001
            hits = []
        second_m.total_seconds += time.perf_counter() - start
        second_m.queries += 1
        second_m.hits += 1 if hits else 0
    if local_m.mean_ms < second_m.mean_ms:
        winner = "local"
    elif second_m.mean_ms < local_m.mean_ms:
        winner = "first lab"
    else:
        winner = "tie"
    return MeasurementReport(local=local_m, second=second_m, winner=winner)


def check_heavy_quota(selected_count: int) -> dict:
    """Heavy-turn skill quota check. Returns the verdict + what the
    ledger must record. Padding with noise to reach 6 is forbidden by
    the selector contract; a shortfall is recorded, not hidden."""
    if selected_count < HEAVY_SKILL_QUOTA_MIN:
        return {"verdict": "quota_miss",
                "ledger_note": f"heavy turn selected {selected_count} skills, "
                               f"below quota {HEAVY_SKILL_QUOTA_MIN}-"
                               f"{HEAVY_SKILL_QUOTA_MAX} — record, do not pad"}
    if selected_count > HEAVY_SKILL_QUOTA_MAX:
        return {"verdict": "over_quota",
                "ledger_note": f"heavy turn selected {selected_count} skills, "
                               f"above quota max {HEAVY_SKILL_QUOTA_MAX} — trim"}
    return {"verdict": "ok", "ledger_note": ""}
