"""Function 21 — service: the tool surface the front agent calls.

Every method takes ``user_id`` first and enforces §36 scoping; the
store enforces it again. No method ever reads another user's rows.
Sync ingests provider aggregates (upsert per day) — it never sums raw
samples, and it refuses to run for an un-paired or revoked user.
"""
from __future__ import annotations

from . import pairing as pairing_mod
from .providers import HealthProvider, provider_field, provider_for
from .store import HealthStore, require_user
from .trends import weekly_summary
from .visit_review import build_visit_summary


class HealthService:
    def __init__(self, store: HealthStore, transport=None):
        self.store = store
        self.transport = transport

    # pairing ------------------------------------------------------------
    def start_pairing(self, user_id, provider, device_id=None):
        return pairing_mod.start_pairing(self.store, user_id, provider, device_id)

    def confirm_pairing(self, user_id, granted_categories, device_id=None):
        return pairing_mod.confirm_pairing(self.store, user_id, granted_categories, device_id)

    def revoke_pairing(self, user_id):
        return pairing_mod.revoke_pairing(self.store, user_id)

    def pairing_status(self, user_id):
        return pairing_mod.pairing_status(self.store, user_id)

    def delete_user_data(self, user_id, confirm=False):
        """Explicit, approval-gated delete of ALL of the user's health
        data (pairing, pending replacement, metrics, sessions, clinical
        records, visit summaries). Revoking a pairing never deletes
        anything; this is the separate operation for that. ``confirm``
        must be True, otherwise it fails closed and deletes nothing."""
        require_user(user_id)
        if confirm is not True:
            raise ValueError("delete_user_data requires confirm=True: "
                             "deleting all health data is explicit only")
        return {"user_id": user_id,
                "deleted": self.store.delete_user_data(user_id)}

    # sync + trends --------------------------------------------------------
    def _provider(self, user_id) -> HealthProvider:
        require_user(user_id)
        if self.transport is None:
            raise ValueError("no health transport configured (named gap: "
                             "phone pairing / ingest transport)")
        row = self.store.get_pairing(user_id)
        if row is None or row["status"] != "active":
            raise ValueError("no active health pairing for this user — "
                             "pair the phone first")
        return provider_for(user_id, row["provider"], self.transport)

    def sync_metrics(self, user_id, start, end, fields, interval="daily"):
        """Pull aggregates from the provider and upsert them per day."""
        provider = self._provider(user_id)
        payload = provider.metrics(start, end, fields, interval)
        from datetime import datetime, timezone
        synced_at = datetime.now(timezone.utc).isoformat()
        stored = 0
        for rec in payload.get("records", []):
            # Provider rollup rows: date + field values + source/device.
            day = rec.get("date") or rec.get("week_start")
            if not day:
                continue
            for metric in fields:
                # The response carries PROVIDER field names (e.g.
                # ``steps_count``), not canonical names (``steps``):
                # accept the canonical name first, then the mapped
                # provider name. A record under either name is stored
                # under the canonical metric.
                value = rec.get(metric)
                if value is None:
                    value = rec.get(provider_field(provider.provider, metric))
                if value is None:
                    continue
                self.store.upsert_daily_metric(
                    user_id, day, metric, value,
                    rec.get("unit", ""), rec.get("source", provider.provider),
                    rec.get("device_id") or rec.get("node_id"), synced_at)
                stored += 1
        return {"user_id": user_id, "stored": stored,
                "coverage": payload.get("coverage", {}),
                "coverage_warning": payload.get("coverage_warning"),
                "multi_node": payload.get("multi_node", False)}

    def sync_sessions(self, user_id, category, start, end):
        provider = self._provider(user_id)
        payload = provider.sessions(category, start, end)
        stored = 0
        for rec in payload.get("records", []):
            sid = rec.get("id")
            if not sid:
                continue
            fields = {k: v for k, v in rec.items()
                      if k not in ("id", "start_datetime", "end_datetime", "timezone")}
            self.store.upsert_session(
                user_id, sid, category, rec.get("start_datetime", ""),
                rec.get("end_datetime", ""), rec.get("timezone"),
                fields, provider.provider)
            stored += 1
        return {"user_id": user_id, "category": category, "stored": stored,
                "coverage": payload.get("coverage", {})}

    def weekly_summary(self, user_id, start=None, end=None, metrics=("steps",)):
        return weekly_summary(self.store, user_id, start, end, metrics)

    # clinical records + visit review -------------------------------------
    def add_record(self, user_id, record_id, kind, title, source, **kw):
        self.store.add_clinical_record(user_id, record_id, kind, title, source, **kw)
        return {"user_id": user_id, "record_id": record_id, "kind": kind}

    def visit_summary(self, user_id, concern, **kw):
        return build_visit_summary(self.store, user_id, concern, **kw)
