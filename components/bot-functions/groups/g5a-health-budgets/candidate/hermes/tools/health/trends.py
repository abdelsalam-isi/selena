"""Function 21 — trend analysis over stored aggregates.

Rules (fitness-tracking skill):
- Default window: last 7 days when the user gives no dates.
- Missing days are UNKNOWN, not zero. Every summary reports coverage:
  ``days_with_data / days_in_window`` per metric.
- Active / total / workout calories are different measures — never added.
- Sleep: time in bed != time asleep; overnight sessions are dated by
  the night they start (callers include the previous date).
- When several devices record the same workout, match records before
  combining; prefer one consistent source, compare only when the
  disagreement could change the answer.
- A sustained trend beats one score; device estimates explain training
  and recovery — they do NOT diagnose anything.
- Implausible/concerning readings (very high BP, irregular-rhythm
  alert, sudden resting-HR jump): first rule out a sync/wear error,
  then report what the reading shows and that it is worth raising with
  a clinician. Chest pain / fainting => urgent care, not a trend review.
"""
from __future__ import annotations

from datetime import date, timedelta

from .store import require_user

# Thresholds are *flags for a human/clinician conversation*, not diagnoses.
FLAG_RULES = [
    ("systolic_mmhg", lambda v: v is not None and v >= 180,
     "Systolic blood pressure >= 180 — re-check the reading (cuff/wear/sync "
     "error first), then raise with a clinician promptly."),
    ("resting_heart_rate_bpm", lambda v: v is not None and v >= 100,
     "Resting heart rate >= 100 — check wear/sync, then raise with a clinician."),
]


def daterange(start: str, end: str) -> list[str]:
    s = date.fromisoformat(start)
    e = date.fromisoformat(end)
    out, d = [], s
    while d <= e:
        out.append(d.isoformat())
        d += timedelta(days=1)
    return out


def last_n_days(n=7, end=None) -> tuple[str, str]:
    e = end or date.today()
    if isinstance(e, str):
        e = date.fromisoformat(e)
    return (e - timedelta(days=n - 1)).isoformat(), e.isoformat()


def summarize_metric(rows, start, end, metric):
    """rows: daily_metrics rows for one metric. Returns coverage + trend.

    ``rows`` must already be aggregates (one value per day per source).
    If several sources report the same day, the first source wins
    deterministically (prefer one consistent source); the disagreement
    is reported, not silently summed.
    """
    days = daterange(start, end)
    by_day: dict[str, list] = {}
    for r in rows:
        if r["metric"] == metric:
            by_day.setdefault(r["date"], []).append(r)
    values, missing, multi_source_days = [], [], []
    for d in days:
        lst = by_day.get(d)
        if not lst:
            missing.append(d)
        else:
            if len({x["source"] for x in lst}) > 1:
                multi_source_days.append(d)
            values.append(lst[0]["value"])  # one consistent source
    n = len(values)
    summary = {
        "metric": metric,
        "window": {"start": start, "end": end},
        "days_in_window": len(days),
        "days_with_data": n,
        "missing_days": missing,  # UNKNOWN, not zero
        "coverage": f"{n}/{len(days)}",
        "multi_source_days": multi_source_days,
        "average": (sum(values) / n) if n else None,
        "minimum": min(values) if n else None,
        "maximum": max(values) if n else None,
        "latest": values[-1] if n else None,
        "latest_date": None,
    }
    if n:
        dated = sorted(by_day.items())
        summary["latest_date"] = dated[-1][0]
    # Baseline comparison: first half vs second half (sustained trend).
    if n >= 4:
        half = n // 2
        first = sum(values[:half]) / half
        second = sum(values[half:]) / (n - half)
        summary["baseline_first_half_avg"] = first
        summary["recent_half_avg"] = second
        summary["change_pct"] = ((second - first) / first * 100) if first else None
    else:
        summary["change_pct"] = None
        summary["trend_note"] = ("Too few days with data to call a trend — "
                                 "one score is not a pattern.")
    flags = []
    for name, rule, text in FLAG_RULES:
        if name == metric and any(rule(v) for v in values):
            flags.append(text)
    summary["flags"] = flags
    return summary


def weekly_summary(store, user_id, start=None, end=None, metrics=("steps",)):
    """7-day summary across metrics. Defaults to the last 7 days."""
    require_user(user_id)
    if start is None or end is None:
        start, end = last_n_days(7, end)
    out = {"user_id": user_id, "window": {"start": start, "end": end},
           "metrics": {}, "coverage_note": (
               "Missing days are unknown, not zero. Device estimates help "
               "explain training and recovery; they do not diagnose anything.")}
    for metric in metrics:
        rows = store.daily_metrics(user_id, start, end, metric)
        out["metrics"][metric] = summarize_metric(rows, start, end, metric)
    return out
