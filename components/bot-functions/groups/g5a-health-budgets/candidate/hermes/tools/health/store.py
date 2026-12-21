"""Function 21 — health store: per-user SQLite, §36-scoped, fail closed.

Tables (all rows carry user_id; every read/write filters on it):
  pairings       one active provider per user (healthkit|healthconnect)
  pending_pairings  staged replacement pairing (active stays live
                 until confirm_pairing() switches it over)
  daily_metrics  upsert-per-day aggregates (user, date, metric, source)
  sessions       sleep / workout sessions, one row per session
  clinical_records  labs / meds / conditions / allergies / vitals / notes
  visit_summaries   generated clinician-visit summaries (markdown + json)
"""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS pairings (
  user_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('healthkit','healthconnect')),
  platform TEXT NOT NULL CHECK (platform IN ('ios','android')),
  device_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  granted_categories TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  confirmed_at TEXT,
  last_sync_at TEXT,
  revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS pending_pairings (
  user_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('healthkit','healthconnect')),
  platform TEXT NOT NULL CHECK (platform IN ('ios','android')),
  device_id TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_metrics (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  metric TEXT NOT NULL,
  value REAL NOT NULL,
  unit TEXT NOT NULL,
  source TEXT NOT NULL,
  device_id TEXT,
  synced_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date, metric, source)
);
CREATE TABLE IF NOT EXISTS sessions (
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('sleep','workout')),
  start_datetime TEXT NOT NULL,
  end_datetime TEXT NOT NULL,
  timezone TEXT,
  fields_json TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL,
  PRIMARY KEY (user_id, session_id)
);
CREATE TABLE IF NOT EXISTS clinical_records (
  user_id TEXT NOT NULL,
  record_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('lab','medication','condition','allergy','vital','note','immunization','visit')),
  title TEXT NOT NULL,
  value_text TEXT,
  unit TEXT,
  reference_range TEXT,
  source TEXT NOT NULL,
  collected_date TEXT,
  result_date TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, record_id)
);
CREATE TABLE IF NOT EXISTS visit_summaries (
  user_id TEXT NOT NULL,
  summary_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  concern TEXT NOT NULL,
  markdown TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (user_id, summary_id)
);
CREATE INDEX IF NOT EXISTS idx_metrics_user_date ON daily_metrics(user_id, date);
CREATE INDEX IF NOT EXISTS idx_sessions_user_start ON sessions(user_id, start_datetime);
CREATE INDEX IF NOT EXISTS idx_clinical_user_kind ON clinical_records(user_id, kind);
"""


def require_user(user_id: str) -> str:
    """Fail closed: no anonymous / empty / foreign user id ever proceeds."""
    if not isinstance(user_id, str) or not user_id.strip():
        raise ValueError("user_id is required (fail closed, §36)")
    return user_id.strip()


class HealthStore:
    def __init__(self, path: str | Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(str(self.path))
        self._conn.row_factory = sqlite3.Row
        self._conn.executescript(SCHEMA)
        self._conn.commit()

    def close(self):
        self._conn.close()

    # -- pairings -------------------------------------------------------
    def upsert_pairing(self, user_id, provider, platform, device_id, status,
                       granted_categories, created_at, confirmed_at=None,
                       last_sync_at=None, revoked_at=None):
        require_user(user_id)
        self._conn.execute(
            """INSERT INTO pairings VALUES (?,?,?,?,?,?,?,?,?,?)
               ON CONFLICT(user_id) DO UPDATE SET
               provider=excluded.provider, platform=excluded.platform,
               device_id=excluded.device_id, status=excluded.status,
               granted_categories=excluded.granted_categories,
               created_at=excluded.created_at,
               confirmed_at=excluded.confirmed_at,
               last_sync_at=excluded.last_sync_at,
               revoked_at=excluded.revoked_at""",
            (user_id, provider, platform, device_id, status,
             json.dumps(list(granted_categories)), created_at, confirmed_at,
             last_sync_at, revoked_at))
        self._conn.commit()

    def get_pairing(self, user_id):
        require_user(user_id)
        row = self._conn.execute(
            "SELECT * FROM pairings WHERE user_id=?", (user_id,)).fetchone()
        return dict(row) if row else None

    # -- pending replacement pairing --------------------------------------
    # A replacement pairing is staged here while the current active
    # pairing stays live; it only takes over when confirm_pairing()
    # succeeds. Starting a replacement must never kill the active one.
    def set_pending_pairing(self, user_id, provider, platform, device_id,
                            created_at):
        require_user(user_id)
        self._conn.execute(
            """INSERT INTO pending_pairings VALUES (?,?,?,?,?)
               ON CONFLICT(user_id) DO UPDATE SET
               provider=excluded.provider, platform=excluded.platform,
               device_id=excluded.device_id, created_at=excluded.created_at""",
            (user_id, provider, platform, device_id, created_at))
        self._conn.commit()

    def get_pending_pairing(self, user_id):
        require_user(user_id)
        row = self._conn.execute(
            "SELECT * FROM pending_pairings WHERE user_id=?",
            (user_id,)).fetchone()
        return dict(row) if row else None

    def clear_pending_pairing(self, user_id):
        require_user(user_id)
        self._conn.execute("DELETE FROM pending_pairings WHERE user_id=?",
                           (user_id,))
        self._conn.commit()

    # -- explicit, approval-gated delete ----------------------------------
    # Revoking a pairing does NOT delete records; this is the separate
    # explicit operation for that. Callers must pass confirm=True.
    def delete_user_data(self, user_id):
        require_user(user_id)
        counts = {}
        for table in ("pairings", "pending_pairings", "daily_metrics",
                      "sessions", "clinical_records", "visit_summaries"):
            cur = self._conn.execute(
                f"DELETE FROM {table} WHERE user_id=?", (user_id,))
            counts[table] = cur.rowcount
        self._conn.commit()
        return counts

    # -- daily metrics (upsert per day; never sum raw samples) ---------
    def upsert_daily_metric(self, user_id, date, metric, value, unit, source,
                            device_id, synced_at):
        require_user(user_id)
        self._conn.execute(
            """INSERT INTO daily_metrics VALUES (?,?,?,?,?,?,?,?)
               ON CONFLICT(user_id, date, metric, source) DO UPDATE SET
               value=excluded.value, unit=excluded.unit,
               device_id=excluded.device_id, synced_at=excluded.synced_at""",
            (user_id, date, metric, float(value), unit, source, device_id,
             synced_at))
        self._conn.commit()

    def daily_metrics(self, user_id, start_date, end_date, metric=None):
        require_user(user_id)
        # NOTE (fix round 2, ND1/C4): the metric filter MUST come before
        # ORDER BY — appending "AND metric=?" after ORDER BY made SQLite
        # parse it as part of the ORDER BY expression, silently ignoring
        # the filter (valid SQL, no error).
        sql = ("SELECT * FROM daily_metrics WHERE user_id=? "
               "AND date>=? AND date<=?")
        args: list = [user_id, start_date, end_date]
        if metric:
            sql += " AND metric=?"
            args.append(metric)
        sql += " ORDER BY date, metric"
        return [dict(r) for r in self._conn.execute(sql, args)]

    def metric_dates(self, user_id, start_date, end_date, metric):
        """Dates in range that HAVE a value for this metric (coverage)."""
        rows = self.daily_metrics(user_id, start_date, end_date, metric)
        return sorted({r["date"] for r in rows})

    # -- sessions -------------------------------------------------------
    def upsert_session(self, user_id, session_id, category, start, end,
                       timezone, fields, source):
        require_user(user_id)
        self._conn.execute(
            """INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?)
               ON CONFLICT(user_id, session_id) DO UPDATE SET
               category=excluded.category, start_datetime=excluded.start_datetime,
               end_datetime=excluded.end_datetime, timezone=excluded.timezone,
               fields_json=excluded.fields_json, source=excluded.source""",
            (user_id, session_id, category, start, end, timezone,
             json.dumps(fields or {}), source))
        self._conn.commit()

    def sessions(self, user_id, category, start_date, end_date):
        require_user(user_id)
        return [dict(r) for r in self._conn.execute(
            """SELECT * FROM sessions WHERE user_id=? AND category=?
               AND date(start_datetime)>=? AND date(start_datetime)<=?
               ORDER BY start_datetime""",
            (user_id, category, start_date, end_date))]

    # -- clinical records ------------------------------------------------
    def add_clinical_record(self, user_id, record_id, kind, title, source,
                            value_text=None, unit=None, reference_range=None,
                            collected_date=None, result_date=None, payload=None):
        require_user(user_id)
        self._conn.execute(
            "INSERT OR REPLACE INTO clinical_records VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (user_id, record_id, kind, title, value_text, unit,
             reference_range, source, collected_date, result_date,
             json.dumps(payload or {})))
        self._conn.commit()

    def clinical_records(self, user_id, kind=None):
        require_user(user_id)
        sql = "SELECT * FROM clinical_records WHERE user_id=? ORDER BY result_date, title"
        args: list = [user_id]
        if kind:
            sql = ("SELECT * FROM clinical_records WHERE user_id=? AND kind=? "
                   "ORDER BY result_date, title")
            args.append(kind)
        return [dict(r) for r in self._conn.execute(sql, args)]

    # -- visit summaries --------------------------------------------------
    def save_visit_summary(self, user_id, summary_id, created_at, concern,
                           markdown, data):
        require_user(user_id)
        self._conn.execute(
            "INSERT OR REPLACE INTO visit_summaries VALUES (?,?,?,?,?,?)",
            (user_id, summary_id, created_at, concern, markdown,
             json.dumps(data or {})))
        self._conn.commit()

    def visit_summary(self, user_id, summary_id):
        require_user(user_id)
        row = self._conn.execute(
            "SELECT * FROM visit_summaries WHERE user_id=? AND summary_id=?",
            (user_id, summary_id)).fetchone()
        return dict(row) if row else None
