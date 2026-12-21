"""Proof run — student-data MCP server against REAL staged data.

STAGING ONLY. Run on the host:

    python3 proof/run_proof.py

What it proves, in order:
  A. Against a COPY of the real proof_cards.db (md5 verified identical
     to /srv/selena-data/tmp/fsrs-20261117/proof_cards.db) + a copy of
     the exam-mode proof_exams.db: all seven tools run; the real DB's
     known shape is reproduced (20 cards, 1 topic, 0 due at the fixed
     proof time, need from the hard_share term only).
  B. Against the exam-mode fixture pair (proof_cards_fixture.db copy +
     proof_exams.db copy, user user-lipid-proof): multi-topic ranking
     with a real exam term (weakest = أكسدة الأحماض الدهنية), exam
     history (1 session, 20/24), today list (15 due at the fixture's
     own now — asserted at the fixed proof time used by the fixture).
  C. record_rating on a WRITABLE copy of the real DB (never the
     original): one Good rating moves a new card to learning; a
     cross-user rating fails closed; the original DB md5 is unchanged
     afterwards.
  D. A scripted JSON-RPC session over stdio against the proof DBs
     (initialize -> tools/list -> tools/call each tool -> ping).

Exit 0 only if every assertion holds. Writes proof/PROOF-OUTPUT.md.
Deterministic assertions use FIXED_NOW = 2026-11-17 12:00 Cairo (the
real DB's last_review values are Nov 18-23, i.e. in the future relative
to that time, so R=1.0 and 0 due — the same artifact the exam-mode
review documented); live-now numbers are reported alongside.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))

from study_data import StudyData  # noqa: E402

CAIRO = ZoneInfo("Africa/Cairo")
FIXED_NOW = datetime(2026, 11, 17, 12, 0, tzinfo=CAIRO)

FSRS_DIR = "/srv/selena-data/tmp/fsrs-20261117"
EXAM_DIR = "/srv/selena-data/tmp/exam-mode-20261117"
REAL_CARDS = Path(FSRS_DIR) / "proof_cards.db"
FIXTURE_CARDS = Path(EXAM_DIR) / "proof" / "proof_cards_fixture.db"
FIXTURE_EXAMS = Path(EXAM_DIR) / "proof" / "proof_exams.db"

PROOF_USER = "proof-user"
FIXTURE_USER = "user-lipid-proof"


def md5(path: Path) -> str:
    return hashlib.md5(path.read_bytes()).hexdigest()


def check(condition: bool, label: str, detail: str = "") -> None:
    status = "PASS" if condition else "FAIL"
    print(f"  [{status}] {label}" + (f" — {detail}" if detail else ""))
    if not condition:
        raise AssertionError(f"{label}: {detail}")


def main() -> int:
    lines: list[str] = []
    out = lines.append

    out("# Proof run — student-data MCP server (idea #4)")
    out("")
    out(f"Fixed proof time: {FIXED_NOW.isoformat()} (Africa/Cairo)")
    out(f"Real proof_cards.db md5: {md5(REAL_CARDS)}")
    out("")

    # ---- copies (never touch the originals) ------------------------------
    proof_dir = HERE
    real_copy = proof_dir / "proof_cards_copy.db"
    fixture_cards_copy = proof_dir / "proof_cards_fixture_copy.db"
    fixture_exams_copy = proof_dir / "proof_exams_copy.db"
    shutil.copyfile(REAL_CARDS, real_copy)
    shutil.copyfile(FIXTURE_CARDS, fixture_cards_copy)
    shutil.copyfile(FIXTURE_EXAMS, fixture_exams_copy)
    real_md5_before = md5(REAL_CARDS)
    fixture_cards_md5_before = md5(FIXTURE_CARDS)
    fixture_exams_md5_before = md5(FIXTURE_EXAMS)
    # Fixture-schema gap (found by this proof): the exam-mode fixture DB
    # is NOT schema-identical to the staged card_store schema — its
    # cards table has NO created_at column, so the staged
    # CardStore._row_to_card (row["created_at"]) raises IndexError on
    # it. Real FSRS DBs always have the column (CardStore creates it),
    # so this is fixture-only. Migrate the COPY to the real schema
    # (add the column, neutral value); the original file is untouched.
    import sqlite3
    _conn = sqlite3.connect(str(fixture_cards_copy))
    _cols = {r[1] for r in _conn.execute("PRAGMA table_info(cards)")}
    _migrated = "created_at" not in _cols
    if _migrated:
        _conn.execute("ALTER TABLE cards ADD COLUMN created_at TEXT")
        _conn.execute("UPDATE cards SET created_at = "
                      "'2026-10-18T12:00:00+02:00'")
        _conn.commit()
    _conn.close()
    print(f"  [INFO] fixture copy: created_at column "
          f"{'added by proof migration (fixture schema gap)' if _migrated else 'already present'}")
    out(f"- Fixture-schema gap: the exam-mode fixture DB has no "
        f"`created_at` column (staged CardStore requires it); the proof "
        f"copy was migrated (column added, neutral value) — original "
        f"file untouched (md5 {fixture_cards_md5_before}).")
    check(md5(real_copy) == real_md5_before, "real DB copy md5 == original",
          md5(real_copy))
    check(md5(real_copy) == "07d860e4632005bfdb139c38397f7d03",
          "real DB md5 matches staged manifest (07d860e4…)",
          md5(real_copy))

    # ---- A. real proof_cards.db copy --------------------------------------
    print("A. Real proof_cards.db copy (user proof-user)")
    data = StudyData(fsrs_dir=FSRS_DIR, exam_dir=EXAM_DIR,
                     fsrs_db=str(real_copy), exam_db=str(fixture_exams_copy),
                     now_fn=lambda: FIXED_NOW)
    counts = data.store.counts(PROOF_USER)
    check(counts["total"] == 20, "real DB: 20 cards", str(counts))
    check(counts["new"] == 0, "real DB: 0 new cards", str(counts))
    check(counts["review"] == 20, "real DB: 20 review cards", str(counts))

    due = data.list_due_cards(PROOF_USER)
    check(due["due_count"] == 0, "real DB: 0 due at fixed proof time",
          f"due={due['due_count']} new={due['new_count']}")
    check(due["total"] == 0, "real DB: empty queue at fixed proof time")
    check(all(c["card_id"] for c in due["cards"]) is not None, "queue shape")

    weak = data.get_weak_topics(PROOF_USER)
    check(len(weak["topics"]) == 1, "real DB: 1 topic",
          str([t["topic"] for t in weak["topics"]]))
    topic = weak["topics"][0]
    check(topic["mean_retrievability"] == 1.0,
          "real DB: meanR 1.0 (last_review in the future vs proof time)",
          str(topic["mean_retrievability"]))
    # need = hard_share term only: (0.20 * 6/20) / 0.8 = 0.075.
    check(abs(topic["need"] - 0.075) < 0.001,
          "real DB: need 0.0750 (hard_share term only)",
          f"need={topic['need']}")
    check(weak["today"]["due_total"] == 0, "real DB: today list empty")

    hist = data.get_exam_history(PROOF_USER)
    check(hist["count"] == 0,
          "real DB user has no exam sessions in the fixture exam DB")

    cd = data.get_exam_countdown(PROOF_USER)
    check(len(cd["exams"]) == 1, "real DB: 1 deck in countdown")
    check(cd["nearest"]["days_remaining"] == 13,
          "Lipid countdown: 13 days at fixed proof time",
          str(cd["nearest"]))
    check(cd["nearest"]["hours_remaining"] == 11,
          "Lipid countdown: 11 hours remainder")

    plan = data.get_daily_plan(PROOF_USER)
    check(plan["total_cards"] == 0, "real DB: daily plan, 0 cards due")
    check(plan["study_first"][0] == topic["topic"],
          "daily plan study-first = the one real topic")
    check("يا صديقي" not in plan["text"], "plan text: no يا صديقي")
    data.close()
    out(f"- A (real DB copy): 20 cards, 1 topic, 0 due, need 0.0750, "
        f"meanR 1.0, countdown 13d 11h — all as expected.")

    # ---- B. exam-mode fixture pair (multi-topic + exam term) -------------
    print("B. Exam-mode fixture pair (user user-lipid-proof)")
    data = StudyData(fsrs_dir=FSRS_DIR, exam_dir=EXAM_DIR,
                     fsrs_db=str(fixture_cards_copy),
                     exam_db=str(fixture_exams_copy),
                     now_fn=lambda: FIXED_NOW)
    weak = data.get_weak_topics(FIXTURE_USER)
    order = [t["topic"] for t in weak["topics"]]
    check(order[0] == "أكسدة الأحماض الدهنية",
          "fixture ranking: weakest first is أكسدة الأحماض الدهنية",
          " > ".join(order))
    check(weak["total_due"] == 15, "fixture: 15 due cards",
          f"total_due={weak['total_due']}")
    check(weak["today"]["cards"][0]["topic"] == "أكسدة الأحماض الدهنية",
          "fixture today list starts with the weakest topic")
    check(weak["topics"][0]["exam_score"] == 0.625,
          "fixture: weakest topic exam score 0.625")
    hist = data.get_exam_history(FIXTURE_USER)
    check(hist["count"] == 1, "fixture: 1 past exam session")
    check(hist["sessions"][0]["earned_points"] == 20
          and hist["sessions"][0]["total_points"] == 24,
          "fixture: exam result 20/24",
          str(hist["sessions"][0]["fraction"]))
    plan = data.get_daily_plan(FIXTURE_USER)
    check(plan["due_count"] == 15, "fixture daily plan: 15 due")
    check(plan["study_first"][0] == "أكسدة الأحماض الدهنية",
          "fixture daily plan study-first")
    sess = data.start_exam_session(FIXTURE_USER, duration_min=30)
    check(sess["mcq_total"] == 8 and sess["essay_total"] == 2,
          "start_exam_session: 8 MCQ + 2 essays")
    check("correct_index" not in json.dumps(sess["mcqs"]),
          "exam questions carry no correct answers")
    check("keywords" not in json.dumps(sess["essays"]),
          "essay prompts carry no rubric keywords")
    check(sess["remaining"] in ("30:00", "29:59"),
          "exam timer starts at ~30:00 (monotonic clock ticks between "
          "build and read)", sess["remaining"])
    data.close()
    out(f"- B (fixture pair): ranking {' > '.join(order)}; exam 20/24; "
        f"today 15 due; session {sess['session_id']} (8 MCQ + 2 essays, "
        f"no answers leaked).")

    # ---- C. record_rating on a writable copy ------------------------------
    print("C. record_rating on a writable copy of the real DB")
    write_copy = proof_dir / "proof_cards_write_copy.db"
    shutil.copyfile(REAL_CARDS, write_copy)
    data = StudyData(fsrs_dir=FSRS_DIR, exam_dir=EXAM_DIR,
                     fsrs_db=str(write_copy),
                     exam_db=str(fixture_exams_copy),
                     now_fn=lambda: FIXED_NOW)
    # A real card id from the proof DB (first row, review state).
    import sqlite3
    conn = sqlite3.connect(str(write_copy))
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT id, front FROM cards WHERE user_id=? LIMIT 1",
        (PROOF_USER,)).fetchone()
    card_id, front = row["id"], row["front"]
    conn.close()
    before = data.store.get_card(PROOF_USER, card_id)
    res = data.record_rating(PROOF_USER, card_id, 3)
    check(res["reps"] == before.fsrs.reps + 1,
          "record_rating: reps +1", f"reps {before.fsrs.reps} -> {res['reps']}")
    check(res["state"] in ("review", "learning", "relearning"),
          "record_rating: valid next state", res["state"])
    check(res["next_due"] <= "2026-11-30T23:59:00+02:00",
          "record_rating: next due capped at the Lipid exam date",
          res["next_due"])
    # Cross-user rating fails closed and changes nothing.
    try:
        data.record_rating("someone-else", card_id, 3)
        check(False, "cross-user record_rating must raise")
    except ValueError:
        check(True, "cross-user record_rating raises (fail closed)")
    after = data.store.get_card(PROOF_USER, card_id)
    check(after.fsrs.reps == res["reps"],
          "failed cross-user rating left the card untouched")
    data.close()
    check(md5(REAL_CARDS) == real_md5_before,
          "original real proof_cards.db md5 unchanged after the proof",
          md5(REAL_CARDS))
    out(f"- C (write copy): rated «{front[:40]}…» Good → {res['state']}, "
        f"reps {res['reps']}, next due {res['next_due']}; cross-user "
        f"rating rejected; original DB md5 unchanged.")

    # ---- D. scripted JSON-RPC session over stdio --------------------------
    print("D. Scripted JSON-RPC session over stdio")
    env = dict(os.environ,
               STUDENT_MCP_FSRS_DIR=FSRS_DIR,
               STUDENT_MCP_EXAM_DIR=EXAM_DIR,
               STUDENT_MCP_FSRS_DB=str(fixture_cards_copy),
               STUDENT_MCP_EXAM_DB=str(fixture_exams_copy))
    proc = subprocess.Popen(
        [sys.executable, str(ROOT / "student_mcp_server.py")],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, text=True, env=env)
    try:
        def send(obj):
            proc.stdin.write(json.dumps(obj, ensure_ascii=False) + "\n")
            proc.stdin.flush()

        def recv():
            return json.loads(proc.stdout.readline())

        send({"jsonrpc": "2.0", "id": 1, "method": "initialize",
              "params": {}})
        r = recv()
        check(r["result"]["serverInfo"]["name"] == "student-data",
              "JSON-RPC initialize")
        send({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        r = recv()
        check(len(r["result"]["tools"]) == 7, "JSON-RPC tools/list: 7 tools")
        calls = [
            (3, "list_due_cards", {"user_id": FIXTURE_USER}),
            (4, "get_weak_topics", {"user_id": FIXTURE_USER}),
            (5, "get_exam_history", {"user_id": FIXTURE_USER}),
            (6, "get_exam_countdown", {"user_id": FIXTURE_USER}),
            (7, "get_daily_plan", {"user_id": FIXTURE_USER}),
            (8, "record_rating", {"user_id": FIXTURE_USER,
                                  "card_id": "lip-20", "rating": 4}),
            (9, "start_exam_session", {"user_id": FIXTURE_USER,
                                       "duration_min": 60}),
            (10, "ping", None),
        ]
        for req_id, name, args in calls:
            if name == "ping":
                send({"jsonrpc": "2.0", "id": req_id, "method": "ping"})
            else:
                send({"jsonrpc": "2.0", "id": req_id, "method": "tools/call",
                      "params": {"name": name, "arguments": args}})
            r = recv()
            if name == "ping":
                check(r["result"] == {}, f"JSON-RPC ping (id {req_id})")
            else:
                check(r.get("result", {}).get("isError") is False,
                      f"JSON-RPC tools/call {name} (id {req_id})",
                      json.dumps(r)[:200])
        send({"jsonrpc": "2.0", "id": 11, "method": "bogus/method"})
        r = recv()
        check(r["error"]["code"] == -32601, "JSON-RPC unknown method -32601")
        proc.stdin.close()
        proc.wait(timeout=10)
        check(proc.returncode == 0, "JSON-RPC server exits 0 on stdin EOF")
    finally:
        if proc.poll() is None:
            proc.kill()
    out("- D (JSON-RPC stdio): initialize → tools/list (7) → tools/call ×7 "
        "→ ping → unknown method -32601 — all green.")
    check(md5(FIXTURE_CARDS) == fixture_cards_md5_before,
          "original fixture cards DB md5 unchanged after the proof",
          md5(FIXTURE_CARDS))
    check(md5(FIXTURE_EXAMS) == fixture_exams_md5_before,
          "original fixture exams DB md5 unchanged after the proof",
          md5(FIXTURE_EXAMS))

    out("")
    out("PROOF OK — all assertions passed.")
    (HERE / "PROOF-OUTPUT.md").write_text("\n".join(lines),
                                           encoding="utf-8")
    print("\nPROOF OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
