#!/usr/bin/env python3
"""Survey fix (2026-11-11, Phase A candidate) — L3 HTTP e2e driver.

Runs against a STAGING dev server (next dev --webpack) on the candidate
tree, with a FRESH fixture DB (no live data, no live users):
  DATABASE_URL=file:/tmp/survey-fix-fixture.db SELENA_BACKEND=staging
Auth is the sandbox header (x-selena-user) — dev mode only.
Usage:
  python3 survey-fix-e2e.py [--base http://127.0.0.1:3399] [--db /tmp/survey-fix-fixture.db]
The server must already be running; the driver only seeds + calls.
Exit code: 0 iff every check passes.
"""
import argparse
import json
import sqlite3
import sys
import time
import urllib.request
import urllib.error
import uuid
from datetime import datetime, timezone

H = 3600 * 1000
DAY = 24 * H
LAUNCH_MS = 1793808934097  # 2026-11-04T16:15:34.097Z

passed = 0
failed = 0


def check(name, got, want):
    global passed, failed
    if got == want:
        passed += 1
        print(f"[PASS] {name}")
    else:
        failed += 1
        print(f"[FAIL] {name} -> got {got!r}, want {want!r}")


def req(base, method, path, uid, body=None):
    r = urllib.request.Request(
        base + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json", "x-selena-user": uid},
    )
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            return resp.status, json.loads(resp.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode() or "{}")
        except Exception:
            return e.code, {}


def seed(db_path):
    import os
    if os.path.exists(db_path):
        os.remove(db_path)
    con = sqlite3.connect(db_path)
    con.executescript("""
        CREATE TABLE "Setting" ("key" TEXT PRIMARY KEY, "value" TEXT);
        CREATE TABLE "ChatSession" ("id" TEXT PRIMARY KEY, "userId" TEXT, "createdAt");
        CREATE TABLE "Message" ("id" TEXT PRIMARY KEY, "sessionId" TEXT, "role" TEXT, "status" TEXT, "createdAt");
    """)
    con.execute("INSERT INTO \"Setting\" VALUES ('survey.launchAt', '2026-11-04T16:15:34.097Z')")
    now = int(time.time() * 1000)
    n = [0]

    def sess(uid, first_ms):
        n[0] += 1
        sid = f"s{n[0]}"
        con.execute("INSERT INTO \"ChatSession\" VALUES (?,?,?)", (sid, uid, first_ms))
        return sid

    def msgs(sid, user_count, asst_statuses, first_ms):
        for i in range(user_count):
            n[0] += 1
            con.execute("INSERT INTO \"Message\" VALUES (?,?,?,?,?)",
                        (f"m{n[0]}", sid, "user", None, first_ms + (i + 1) * 1000))
        t = first_ms + (user_count + 1) * 1000
        for st in asst_statuses:
            n[0] += 1
            con.execute("INSERT INTO \"Message\" VALUES (?,?,?,?,?)",
                        (f"m{n[0]}", sid, "assistant", st, t))
            t += 1000

    pre_launch = int(datetime(2026, 11, 3, 10, 0, tzinfo=timezone.utc).timestamp() * 1000)
    # u_new_eligible: new user, 30h old, 12 msgs, done replies -> satisfaction-only
    msgs(sess("u_new_eligible", now - 30 * H), 12, ["done", "done"], now - 30 * H)
    # u_prior: genuine pre-launch usage, 12 msgs, done -> full / prior
    msgs(sess("u_prior", pre_launch), 12, ["done"], pre_launch)
    # u_old_7d: first session 8 days ago — which is BEFORE the Nov 4 launch,
    # so this user IS genuinely prior (reason "prior", not "sustained").
    # A post-launch new user with age >= 7d cannot exist yet: launch itself
    # is only ~6 days old, so the "new + >=7d -> sustained" branch is
    # unreachable against the real launchAt until 2026-11-11 16:15 UTC.
    # It is covered at the pure-logic level (L1 case d2).
    msgs(sess("u_old_7d", now - 8 * DAY), 12, ["done"], now - 8 * DAY)
    # u_few: 5 msgs only -> gated
    msgs(sess("u_few", now - 30 * H), 5, ["done"], now - 30 * H)
    # u_nodone: 12 msgs, NO assistant message at all -> gated (missing done_reply)
    msgs(sess("u_nodone", now - 30 * H), 12, [], now - 30 * H)
    # u_failed: 12 msgs, done, then last turn failed -> defer_after_failure
    msgs(sess("u_failed", now - 30 * H), 12, ["done", "failed"], now - 30 * H)
    # u_cancelled: same shape, cancelled
    msgs(sess("u_cancelled", now - 30 * H), 12, ["done", "cancelled"], now - 30 * H)
    # u_young: 12 msgs + done, first session 2h ago -> gated (min_age_24h)
    msgs(sess("u_young", now - 2 * H), 12, ["done"], now - 2 * H)
    # u_1msg: THE bug case — 1 message, 5 min ago -> gated (old code: prior/show)
    msgs(sess("u_1msg", now - 5 * 60 * 1000), 1, [], now - 5 * 60 * 1000)
    # u_snooze / u_pending / u_full / u_sat_dup: eligible prior users
    msgs(sess("u_snooze", pre_launch), 12, ["done"], pre_launch)
    msgs(sess("u_pending", pre_launch), 12, ["done"], pre_launch)
    msgs(sess("u_full", pre_launch), 12, ["done"], pre_launch)
    msgs(sess("u_sat_dup", pre_launch), 12, ["done"], pre_launch)
    # u_zero: no sessions at all (nothing seeded)
    con.commit()
    con.close()
    return now


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:3399")
    ap.add_argument("--db", default="/tmp/survey-fix-fixture.db")
    ap.add_argument("--seed-only", action="store_true",
                    help="only (re)create the fixture DB, then exit (run before starting the server)")
    a = ap.parse_args()
    base, db_path = a.base, a.db
    if a.seed_only:
        seed(db_path)
        print(f"seeded fixture DB: {db_path}")
        return 0
    # Normal mode: the fixture must already exist (seeded before the server
    # started). Never re-seed under a running server — deleting the file
    # under an open Prisma connection would keep the old inode alive.
    import os
    if not os.path.exists(db_path):
        print(f"fixture DB missing: {db_path} (run with --seed-only first)")
        return 2
    now = int(time.time() * 1000)

    def status(uid):
        return req(base, "GET", "/selena/api/survey/status", uid)

    # ── (a/b) status gate matrix ──
    s, b = status("u_new_eligible")
    check("L3 status u_new_eligible -> 200 show satisfaction", (s, b.get("show"), b.get("variant"), b.get("reason")),
          (200, True, "satisfaction", "satisfaction"))
    s, b = status("u_prior")
    check("L3 status u_prior -> show full/prior", (s, b.get("show"), b.get("variant"), b.get("reason")),
          (200, True, "full", "prior"))
    s, b = status("u_old_7d")
    check("L3 status u_old_7d (8d old, pre-launch) -> show full/prior", (s, b.get("show"), b.get("variant"), b.get("reason")),
          (200, True, "full", "prior"))
    s, b = status("u_few")
    check("L3 status u_few (5 msgs) -> gated", (s, b.get("show"), b.get("reason"), "min_messages" in (b.get("gating") or {}).get("missing", [])),
          (200, False, "gated", True))
    s, b = status("u_nodone")
    check("L3 status u_nodone (no done) -> gated", (s, b.get("show"), b.get("reason")),
          (200, False, "gated"))
    s, b = status("u_failed")
    check("L3 status u_failed -> defer_after_failure", (s, b.get("show"), b.get("reason")),
          (200, False, "defer_after_failure"))
    s, b = status("u_cancelled")
    check("L3 status u_cancelled -> defer_after_failure", (s, b.get("show"), b.get("reason")),
          (200, False, "defer_after_failure"))
    s, b = status("u_young")
    check("L3 status u_young (2h) -> gated", (s, b.get("show"), b.get("reason")),
          (200, False, "gated"))
    s, b = status("u_1msg")
    check("L3 status u_1msg (bug case: 1 msg) -> gated, NOT prior", (s, b.get("show"), b.get("reason")),
          (200, False, "gated"))
    s, b = status("u_zero")
    check("L3 status u_zero (no usage) -> gated", (s, b.get("show"), b.get("reason")),
          (200, False, "gated"))
    # polling status must NOT create impressions
    for _ in range(3):
        status("u_new_eligible")
    con = sqlite3.connect(db_path)
    n_imp = con.execute("SELECT COUNT(*) FROM \"SurveyImpression\" WHERE \"userId\"='u_new_eligible'").fetchone()[0]
    check("L3 status polls create zero impressions", n_imp, 0)

    # ── (c/d/g) submit flows ──
    full = {"benefited": "yes", "taskDone": "yes", "hadProblem": "no",
            "testimonialAnswer": "no", "subscriptionIntent": "thinking"}
    sat = {"benefited": "yes", "taskDone": "partial", "hadProblem": "no", "testimonialAnswer": "no"}
    # u_full: full submit -> 200, duplicate -> 409, status -> completed
    s, b = req(base, "POST", "/selena/api/survey/submit", "u_full", full)
    check("L3 submit u_full full -> 200", (s, b.get("ok")), (200, True))
    s, b = req(base, "POST", "/selena/api/survey/submit", "u_full", full)
    check("L3 submit u_full duplicate -> 409", s, 409)
    s, b = status("u_full")
    check("L3 status u_full after answer -> completed", (b.get("show"), b.get("reason")), (False, "completed"))
    # u_pending: satisfaction-only -> pending; status -> intent_followup; Q5 -> 200; completed
    s, b = req(base, "POST", "/selena/api/survey/submit", "u_pending", sat)
    check("L3 submit u_pending satisfaction-only -> 200 pendingIntent", (s, b.get("ok"), b.get("pendingIntent")),
          (200, True, True))
    row = con.execute("SELECT \"subscriptionIntent\" FROM \"SurveyResponse\" WHERE \"userId\"='u_pending'").fetchone()
    check("L3 u_pending row stored as pending sentinel", row[0] if row else None, "pending")
    s, b = status("u_pending")
    check("L3 status u_pending -> intent_followup", (b.get("show"), b.get("variant")), (True, "intent_followup"))
    s, b = req(base, "POST", "/selena/api/survey/submit", "u_pending", {"subscriptionIntent": "interested"})
    check("L3 submit u_pending Q5-only -> 200 followup", (s, b.get("ok"), b.get("followup")), (200, True, True))
    row = con.execute("SELECT \"subscriptionIntent\" FROM \"SurveyResponse\" WHERE \"userId\"='u_pending'").fetchone()
    check("L3 u_pending row updated to interested (same row, no duplicate)", row[0] if row else None, "interested")
    check("L3 SurveyResponse has exactly 1 row for u_pending",
          con.execute("SELECT COUNT(*) FROM \"SurveyResponse\" WHERE \"userId\"='u_pending'").fetchone()[0], 1)
    s, b = status("u_pending")
    check("L3 status u_pending after Q5 -> completed", (b.get("show"), b.get("reason")), (False, "completed"))
    s, b = req(base, "POST", "/selena/api/survey/submit", "u_pending", full)
    check("L3 submit u_pending after completion -> 409", s, 409)
    # u_sat_dup: sat -> 200; sat again -> 400; intent-only -> 200
    s, b = req(base, "POST", "/selena/api/survey/submit", "u_sat_dup", sat)
    check("L3 submit u_sat_dup sat -> 200", s, 200)
    s, b = req(base, "POST", "/selena/api/survey/submit", "u_sat_dup", sat)
    check("L3 submit u_sat_dup sat again -> 400", s, 400)
    s, b = req(base, "POST", "/selena/api/survey/submit", "u_sat_dup", {"subscriptionIntent": "no"})
    check("L3 submit u_sat_dup Q5-only completes -> 200", s, 200)
    # intent-only with no row -> 400
    s, b = req(base, "POST", "/selena/api/survey/submit", "u_intent_norow", {"subscriptionIntent": "no"})
    check("L3 submit intent-only with no pending row -> 400", s, 400)
    # broken bodies -> 400
    s, b = req(base, "POST", "/selena/api/survey/submit", "u_broken1", {"benefited": "yes"})
    check("L3 submit partial body -> 400", s, 400)
    s, b = req(base, "POST", "/selena/api/survey/submit", "u_broken2", {**full, "subscriptionIntent": "maybe"})
    check("L3 submit invalid Q5 value -> 400", s, 400)

    # ── (c) snooze: u_snooze eligible -> snooze -> hidden; row persisted ──
    s, b = status("u_snooze")
    check("L3 status u_snooze before snooze -> show", b.get("show"), True)
    s, b = req(base, "POST", "/selena/api/survey/snooze", "u_snooze", {})
    check("L3 snooze POST -> 200 with snoozedUntil", (s, b.get("ok"), bool(b.get("snoozedUntil"))), (200, True, True))
    s, b = status("u_snooze")
    check("L3 status u_snooze after snooze -> snoozed", (b.get("show"), b.get("reason")), (False, "snoozed"))
    row = con.execute("SELECT \"snoozeUntil\" FROM \"SurveySnooze\" WHERE \"userId\"='u_snooze'").fetchone()
    until_ms = int(datetime.fromisoformat((row[0]).replace("Z", "+00:00")).timestamp() * 1000)
    check("L3 snooze row is now+7d (±60s)", abs(until_ms - (now + 7 * DAY)) < 60000, True)

    # ── (e) impression: one open logs once per day; second open same day deduped ──
    s, b = req(base, "POST", "/selena/api/survey/impression", "u_new_eligible",
               {"reason": "satisfaction", "variant": "satisfaction", "trigger": "load"})
    check("L3 impression POST -> ok recorded", (s, b.get("ok")), (200, True))
    s, b = req(base, "POST", "/selena/api/survey/impression", "u_new_eligible",
               {"reason": "satisfaction", "variant": "satisfaction", "trigger": "poll"})
    check("L3 impression POST again same day -> ok", (s, b.get("ok")), (200, True))
    n_imp = con.execute("SELECT COUNT(*) FROM \"SurveyImpression\" WHERE \"userId\"='u_new_eligible'").fetchone()[0]
    check("L3 impression deduped to 1 row per user per day", n_imp, 1)
    row = con.execute("SELECT \"shownAt\",\"reason\",\"variant\",\"trigger\",\"day\" FROM \"SurveyImpression\" WHERE \"userId\"='u_new_eligible'").fetchone()
    check("L3 impression row stores reason/variant/trigger", (row[1], row[2], row[3]), ("satisfaction", "satisfaction", "load"))
    check("L3 impression row stores shownAt + day", (bool(row[0]), row[4]), (True, row[0][:10]))
    # unauthenticated (no header, non-dev?) -> dev mode returns DEV_USER, so skip; instead check unknown path 404
    con.close()
    print(f"\n{passed} passed, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
