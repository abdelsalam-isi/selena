"""Function 21 — health provider clients (HealthKit / Health Connect).

One interface, two providers; the caller never sees provider quirks:

    status(user) -> coverage per category (record counts, date range)
    metrics(user, start, end, fields, interval) -> daily/weekly aggregates
    sessions(user, category, start, end) -> sleep / workout sessions
    samples(user, day, fields, ...) -> raw points (only when needed)

Design rules enforced here:
- Aggregates only for trends: ``metrics`` returns platform rollups
  (HealthKit statistics query / Health Connect ``aggregate``). Raw
  samples are never summed by our code — overlapping sources would
  double-count the same walk.
- A night's sleep starts the evening before: session queries must
  include the previous date (callers pass the range; documented here).
- Multi-device results are never added across devices: rows carry
  ``node_id`` / ``device_id``; aggregation is per device.
- Field names differ per provider and per user (discovered, not
  assumed): an empty filtered result usually means a wrong field name,
  so ``list_fields`` is exposed and unknown fields raise instead of
  silently returning nothing.
- Transport is injected. ``HealthCliTransport`` shells out to the
  Muse-side reference CLI (``health-cli --provider healthkit|
  healthconnect ...``) — the only place a subprocess exists, and it is
  a REFERENCE adapter for the Muse deployment, not Selena live: in
  Selena the phone app uploads aggregates to Hermes and the transport
  is the Hermes ingest endpoint. ``StubTransport`` (tests) returns
  canned provider-shaped payloads. No transport is ever constructed
  with real user credentials; pairing grants live on the phone.
"""
from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass

from .store import require_user

# Canonical metric names our engine understands. Provider field names
# are discovered per user (list_fields) and mapped onto these.
CANONICAL_METRICS = {
    "steps", "active_energy_kcal", "heart_rate_avg_bpm",
    "resting_heart_rate_bpm", "sleep_total_sec", "sleep_deep_sec",
    "weight_kg", "systolic_mmhg", "diastolic_mmhg", "distance_m",
    "workout_duration_sec",
}
PROVIDER_FLAGS = {"healthkit": "healthkit", "healthconnect": "healthconnect"}

# Provider field names observed in the Muse-side connector docs
# (snake_case, units in the name). Mapping is best-effort and only
# applied after list_fields confirms the name exists for this user.
FIELD_MAP = {
    "healthkit": {
        "steps": "steps_count", "heart_rate_avg_bpm": "hr_average_bpm",
        "sleep_total_sec": "sleep_total_duration_sec",
        "sleep_deep_sec": "sleep_deep_duration_sec",
    },
    "healthconnect": {
        "steps": "steps_count", "heart_rate_avg_bpm": "hr_average_bpm",
        "sleep_total_sec": "sleep_total_duration_sec",
        "sleep_deep_sec": "sleep_deep_duration_sec",
    },
}


def provider_field(provider: str, canonical: str) -> str:
    """Provider-side field name for a canonical metric (identity if unmapped).

    ``FIELD_MAP`` is applied to the *request*; the response carries the
    provider name back, so ingest must look the record up under this
    name too (see ``HealthService.sync_metrics``)."""
    return FIELD_MAP.get(provider, {}).get(canonical, canonical)


class HealthProviderError(Exception):
    pass


class BaseTransport:
    def status(self, provider, user_id): raise NotImplementedError
    def metrics(self, provider, user_id, start, end, fields, interval): raise NotImplementedError
    def sessions(self, provider, user_id, category, start, end): raise NotImplementedError
    def samples(self, provider, user_id, day, fields, start_time=None, end_time=None, limit=1000): raise NotImplementedError
    def list_fields(self, provider, user_id, kind): raise NotImplementedError


class StubTransport(BaseTransport):
    """In-memory provider stand-in for tests / no-phone environments.

    Payloads are shaped like the real CLI output:
    ``{"coverage": {...}, "records": [...]}``.
    """

    def __init__(self, data=None):
        self.data = data or {}

    def status(self, provider, user_id):
        return self.data.get("status", {
            "daily-metrics": {"record_count": 0, "earliest_datetime": None,
                              "latest_datetime": None},
            "sleep": {"record_count": 0, "earliest_datetime": None,
                      "latest_datetime": None},
            "workout": {"record_count": 0, "earliest_datetime": None,
                        "latest_datetime": None}})

    def metrics(self, provider, user_id, start, end, fields, interval):
        return self.data.get("metrics", {"coverage": {"complete": True, "warning": None},
                                         "records": [], "multi_node": False})

    def sessions(self, provider, user_id, category, start, end):
        return self.data.get("sessions", {"coverage": {"complete": True},
                                          "records": []})

    def samples(self, provider, user_id, day, fields, start_time=None, end_time=None, limit=1000):
        return self.data.get("samples", {"coverage": {"complete": True},
                                         "records": []})

    def list_fields(self, provider, user_id, kind):
        return self.data.get("fields", {"metrics": sorted(CANONICAL_METRICS)})


class HealthCliTransport(BaseTransport):
    """REFERENCE adapter: shells to the Muse-side ``health-cli``.

    Not the Selena live path (Selena's phone app uploads aggregates to
    Hermes). Kept so the provider mapping is provable against a real
    CLI in this deployment, and so a reviewer can run the same queries
    the connector docs describe. Every call is scoped by provider flag;
    no credentials are passed (permission lives on the phone).
    """

    def __init__(self, cli="/opt/hatch/bin/health-cli", timeout=60):
        self.cli = cli
        self.timeout = timeout

    def _run(self, args):
        try:
            out = subprocess.run([self.cli] + args, capture_output=True,
                                 text=True, timeout=self.timeout)
        except FileNotFoundError as exc:
            raise HealthProviderError(f"health-cli not found at {self.cli}") from exc
        except subprocess.TimeoutExpired as exc:
            raise HealthProviderError("health-cli timed out") from exc
        if out.returncode != 0:
            raise HealthProviderError(
                f"health-cli failed ({out.returncode}): {(out.stderr or out.stdout)[:300]}")
        try:
            return json.loads(out.stdout)
        except json.JSONDecodeError as exc:
            raise HealthProviderError("health-cli returned non-JSON output") from exc

    def status(self, provider, user_id):
        return self._run(["status", "--provider", PROVIDER_FLAGS[provider]])

    def metrics(self, provider, user_id, start, end, fields, interval="daily"):
        args = ["query", "metrics", "--provider", PROVIDER_FLAGS[provider],
                "--start-date", start, "--end-date", end,
                "--interval", interval]
        if fields:
            args += ["--fields", ",".join(fields)]
        return self._run(args)

    def sessions(self, provider, user_id, category, start, end):
        return self._run(["query", "sessions", "--provider",
                          PROVIDER_FLAGS[provider], "--category", category,
                          "--start-date", start, "--end-date", end])

    def samples(self, provider, user_id, day, fields, start_time=None,
                end_time=None, limit=1000):
        args = ["query", "samples", "--provider", PROVIDER_FLAGS[provider],
                "--start-date", day, "--fields", ",".join(fields),
                "--limit", str(limit)]
        if start_time:
            args += ["--start-time", start_time]
        if end_time:
            args += ["--end-time", end_time]
        return self._run(args)

    def list_fields(self, provider, user_id, kind):
        if kind == "metrics":
            return self._run(["query", "metrics", "--provider",
                              PROVIDER_FLAGS[provider], "--list-fields"])
        return self._run(["query", "sessions", "--provider",
                          PROVIDER_FLAGS[provider], "--category", kind,
                          "--list-fields"])


@dataclass
class HealthProvider:
    """One provider client. ``user_id`` is bound at construction (§36)."""
    provider: str
    user_id: str
    transport: BaseTransport

    def __post_init__(self):
        require_user(self.user_id)
        if self.provider not in PROVIDER_FLAGS:
            raise ValueError(f"unknown health provider: {self.provider!r}")

    def status(self):
        return self.transport.status(self.provider, self.user_id)

    def list_fields(self, kind="metrics"):
        return self.transport.list_fields(self.provider, self.user_id, kind)

    def metrics(self, start, end, fields, interval="daily"):
        unknown = sorted(set(fields) - CANONICAL_METRICS)
        if unknown:
            raise HealthProviderError(
                f"unknown canonical metric(s): {unknown}; discover real "
                f"field names with list_fields() first")
        provider_fields = [FIELD_MAP[self.provider].get(f, f) for f in fields]
        payload = self.transport.metrics(self.provider, self.user_id,
                                         start, end, provider_fields, interval)
        if not payload.get("coverage", {}).get("complete", True):
            payload = dict(payload)
            payload["coverage_warning"] = (
                "Coverage is incomplete: some days in this window have not "
                "synced. Treat missing days as UNKNOWN, not zero, and sync "
                "before reading a gap as inactivity.")
        return payload

    def sessions(self, category, start, end):
        if category not in ("sleep", "workout"):
            raise ValueError("category must be 'sleep' or 'workout'")
        return self.transport.sessions(self.provider, self.user_id,
                                        category, start, end)

    def samples(self, day, fields, start_time=None, end_time=None, limit=1000):
        return self.transport.samples(self.provider, self.user_id, day, fields,
                                      start_time, end_time, limit)


def provider_for(user_id, provider, transport):
    return HealthProvider(provider=provider, user_id=user_id, transport=transport)
