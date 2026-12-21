"""Tests for the student-data MCP server (sweep-1 idea #4).

STAGING ONLY. Pure Python stdlib (unittest). Run on the host, where the
staged trees live:

    python3 -m unittest discover -s tests -v

Every tool has unit tests; §36 isolation is probed for every read and
write; a scripted JSON-RPC session over stdio (initialize -> tools/list
-> tools/call each tool -> ping -> error cases) runs the real server
as a subprocess against temp DBs. 26 tests (20 original + 6 fix-round
regressions for review findings F1/F2/F5/F6 + wire checks for F3/F4).

The staged trees are located via STUDENT_MCP_FSRS_DIR /
STUDENT_MCP_EXAM_DIR, defaulting to the host staging paths.
"""

from __future__ import annotations

import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from study_data import (  # noqa: E402
    StudyData, load_staged_modules, retrievability_45,
)

CAIRO = ZoneInfo("Africa/Cairo")
FIXED_NOW = datetime(2026, 11, 17, 12, 0, tzinfo=CAIRO)

FSRS_DIR = os.environ.get(
    "STUDENT_MCP_FSRS_DIR", "/srv/selena-data/tmp/fsrs-20261117")
EXAM_DIR = os.environ.get(
    "STUDENT_MCP_EXAM_DIR", "/srv/selena-data/tmp/exam-mode-20261117")

USER_A = "user-a"
USER_B = "user-b"
LIPID_DECK = "Biochemistry I \u2013 Lecture 1 \u2014 Lipid Chemistry: Simple Lipids"
OTHER_DECK = "Organic Chemistry"


def _add_card(store, Card, CardState, user_id, card_id, deck, topic,
              front, back, stability=None, difficulty=None, due=None,
              state="new", reps=0, lapses=0, last_review=None):
    card = Card(
        id=card_id, user_id=user_id, deck=deck, topic=topic,
        front=front, back=back,
        fsrs=CardState(stability=stability, difficulty=difficulty,
                       due=due, reps=reps, lapses=lapses, state=state,
                       step=0, last_review=last_review),
        created_at=FIXED_NOW - timedelta(days=30),
    )
    assert store.add_card(card), f"add_card failed for {card_id}"
    return card


class StudentMcpTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.mods = load_staged_modules(FSRS_DIR, EXAM_DIR)
        self.fsrs_db = str(Path(self.tmp.name) / "cards.db")
        self.exam_db = str(Path(self.tmp.name) / "exams.db")
        self.store = self.mods["card_store"].CardStore(self.fsrs_db)
        Card = self.mods["card_store"].Card
        CardState = self.mods["fsrs_scheduler"].CardState
        add = lambda *a, **k: _add_card(self.store, Card, CardState, *a, **k)

        # --- user A: multi-topic Lipid deck, past last_reviews -----------
        # Topic X "أكسدة الأحماض الدهنية": weak (lapses + hard + low R).
        add(USER_A, "a-x1", LIPID_DECK, "أكسدة الأحماض الدهنية",
            "ما هي بيتا-أكسدة؟", "تكسير الأحماض الدهنية إلى أسيتيل-CoA.",
            stability=2.0, difficulty=9.0,
            due=FIXED_NOW - timedelta(days=2), state="review",
            reps=2, lapses=2, last_review=FIXED_NOW - timedelta(days=10))
        add(USER_A, "a-x2", LIPID_DECK, "أكسدة الأحماض الدهنية",
            "ما دور الكارنيتين؟", "ينقل الأحماض الدهنية عبر غشاء الميتوكوندريا.",
            stability=10.0, difficulty=8.0,
            due=FIXED_NOW - timedelta(days=1), state="review",
            reps=4, lapses=0, last_review=FIXED_NOW - timedelta(days=5))
        # Topic Y "تصنيف الدهون": strong.
        add(USER_A, "a-y1", LIPID_DECK, "تصنيف الدهون",
            "ما الفرق بين الدهون المشبعة وغير المشبعة؟",
            "المشبعة بلا روابط مزدوجة وصلبة.",
            stability=20.0, difficulty=3.0,
            due=FIXED_NOW - timedelta(days=1), state="review",
            reps=5, lapses=0, last_review=FIXED_NOW - timedelta(days=1))
        # One future-due card (not due) + new cards (cap 20/day).
        add(USER_A, "a-future", LIPID_DECK, "تصنيف الدهون",
            "ما هو التصبن؟", "تحلل الدهون الثلاثية بالقاعدة.",
            stability=15.0, difficulty=2.0,
            due=FIXED_NOW + timedelta(days=5), state="review",
            reps=6, lapses=0, last_review=FIXED_NOW - timedelta(days=2))
        for i in range(25):
            add(USER_A, f"a-new-{i:02d}", LIPID_DECK, "تصنيف الدهون",
                f"سؤال جديد {i}؟", f"إجابة {i}.")
        # A card in a deck with no exam mapping and no "lipid" in the name.
        add(USER_A, "a-org-1", OTHER_DECK, "كيمياء عضوية",
            "ما هي المجموعة الوظيفية؟", "مجموعة ذرات تحدد خواص المركب.",
            stability=5.0, difficulty=4.0,
            due=FIXED_NOW - timedelta(days=1), state="review",
            reps=3, lapses=0, last_review=FIXED_NOW - timedelta(days=3))
        # --- user B: must stay invisible to A ----------------------------
        add(USER_B, "b-1", LIPID_DECK, "أكسدة الأحماض الدهنية",
            "سؤال مستخدم تاني؟", "إجابة سرية.",
            stability=1.0, difficulty=9.0,
            due=FIXED_NOW - timedelta(days=1), state="review",
            reps=1, lapses=1, last_review=FIXED_NOW - timedelta(days=9))
        self.store.close()

        # --- exam DB: one session for A, one for B ------------------------
        self.exam_conn = self.mods["exam_store"].connect(self.exam_db)
        self.exam_conn.execute(
            """INSERT INTO exam_sessions
               (user_id, exam_id, started_at, submitted_at,
                duration_minutes, timed_out, mcq_correct, mcq_total,
                earned_points, total_points)
               VALUES (?,?,?,?,?,?,?,?,?,?)""",
            (USER_A, "exam-a1", "2026-11-16T10:00:00+02:00",
             "2026-11-16T10:30:00+02:00", 30, 0, 6, 8, 20, 24))
        self.exam_conn.execute(
            """INSERT INTO exam_topic_scores
               (user_id, exam_id, topic, mcq_correct, mcq_total,
                essay_points, essay_total, score)
               VALUES (?,?,?,?,?,?,?,?)""",
            (USER_A, "exam-a1", "أكسدة الأحماض الدهنية", 1, 2, 5, 8, 0.625))
        self.exam_conn.execute(
            """INSERT INTO exam_sessions
               (user_id, exam_id, started_at, submitted_at,
                duration_minutes, timed_out, mcq_correct, mcq_total,
                earned_points, total_points)
               VALUES (?,?,?,?,?,?,?,?,?,?)""",
            (USER_B, "exam-b1", "2026-11-16T11:00:00+02:00",
             "2026-11-16T11:20:00+02:00", 30, 0, 8, 8, 24, 24))
        self.exam_conn.commit()
        self.exam_conn.close()

        self.data = StudyData(
            fsrs_dir=FSRS_DIR, exam_dir=EXAM_DIR,
            fsrs_db=self.fsrs_db, exam_db=self.exam_db,
            exam_dates={OTHER_DECK: "2026-12-15"},
            now_fn=lambda: FIXED_NOW)

    def tearDown(self):
        self.data.close()
        self.tmp.cleanup()

    # -- formula: FSRS-4.5, not v4 -----------------------------------------

    def test_retrievability_45_matches_scheduler_not_v4(self):
        scheduler = self.mods["fsrs_scheduler"].Scheduler()
        CardState = self.mods["fsrs_scheduler"].CardState
        card = CardState(stability=5.0,
                         last_review=FIXED_NOW - timedelta(days=10))
        mine = retrievability_45(5.0, FIXED_NOW - timedelta(days=10),
                                 FIXED_NOW)
        theirs = scheduler.retrievability(card, FIXED_NOW)
        self.assertAlmostEqual(mine, theirs, places=12)
        self.assertAlmostEqual(mine, 0.8250, places=4)
        v4 = (1.0 + 10.0 / (9.0 * 5.0)) ** -1  # 0.8182 — the M-1 curve
        self.assertNotAlmostEqual(mine, v4, places=3)
        self.assertIsNone(retrievability_45(None, None, FIXED_NOW))

    # -- list_due_cards ------------------------------------------------------

    def test_list_due_cards_due_first_new_capped(self):
        out = self.data.list_due_cards(USER_A)
        # Due: a-x1, a-x2, a-y1, a-org-1 = 4; new capped at 20.
        self.assertEqual(out["due_count"], 4)
        self.assertEqual(out["new_count"], 20)
        self.assertEqual(out["total"], 24)
        kinds = [c["kind"] for c in out["cards"]]
        self.assertEqual(kinds[:4], ["due"] * 4)
        self.assertEqual(kinds[4:], ["new"] * 20)
        first = out["cards"][0]
        self.assertIn("front", first)
        self.assertNotIn("back", first)  # answer never listed
        self.assertIn("due", first)
        self.assertIn("stability", first)
        # No other user's card leaks in.
        self.assertNotIn("b-1", [c["card_id"] for c in out["cards"]])
        self.assertNotIn("سؤال مستخدم تاني؟",
                         [c["front"] for c in out["cards"]])

    def test_list_due_cards_deck_filter_and_limit(self):
        out = self.data.list_due_cards(USER_A, deck=OTHER_DECK, limit=1)
        self.assertEqual(out["total"], 1)
        self.assertEqual(len(out["cards"]), 1)
        self.assertEqual(out["cards"][0]["deck"], OTHER_DECK)
        out2 = self.data.list_due_cards(USER_A, limit=2)
        self.assertEqual(len(out2["cards"]), 2)
        self.assertEqual(out2["total"], 24)  # total is un-capped

    def test_list_due_cards_user_id_mandatory(self):
        for bad in (None, "", "   "):
            with self.assertRaises(ValueError):
                self.data.list_due_cards(bad)

    # -- get_weak_topics -----------------------------------------------------

    def test_get_weak_topics_ranking_hand_computed(self):
        out = self.data.get_weak_topics(USER_A)
        topics = {t["topic"]: t for t in out["topics"]}
        # Topic X: again 2/6=0.3333, mean R=(0.6784+0.9461)/2=0.8122,
        # hard 2/2=1.0, exam 0.625 -> need =
        # (0.35*0.3333 + 0.25*0.1878 + 0.20*1.0 + 0.20*0.375)/1.0 = 0.4386
        x = topics["أكسدة الأحماض الدهنية"]
        self.assertAlmostEqual(x["need"], 0.4386, places=3)
        self.assertAlmostEqual(x["again_rate"], 1 / 3, places=4)
        self.assertAlmostEqual(x["mean_retrievability"], 0.8122, places=3)
        self.assertEqual(x["exam_score"], 0.625)
        self.assertEqual(x["exam_attempts"], 1)
        # Weakest first; strongest last.
        self.assertEqual(out["study_first"][0], "أكسدة الأحماض الدهنية")
        self.assertEqual(out["weakest"]["topic"], "أكسدة الأحماض الدهنية")
        # Today list: due cards, weakest topic first.
        self.assertEqual(out["today"]["due_total"], 4)
        self.assertEqual(out["today"]["cards"][0]["topic"],
                         "أكسدة الأحماض الدهنية")
        self.assertEqual(len(out["today"]["cards"]), 4)
        self.assertNotIn("b-1", [c["card_id"]
                                  for c in out["today"]["cards"]])
        self.assertNotIn("يا صديقي", out["text"])

    def test_get_weak_topics_agrees_with_staged_weak_topics(self):
        # No divergence from the staged aggregation: same ranking, same
        # needs (M-1 fixed in the staged tree, so both use FSRS-4.5).
        out = self.data.get_weak_topics(USER_A)
        report = self.mods["weak_topics"].build_report(
            self.data.store.conn, self.data.exam_conn, USER_A, FIXED_NOW)
        self.assertEqual(
            [t["topic"] for t in out["topics"]],
            [s.topic for s in report["topics"]])
        for mine, theirs in zip(out["topics"], report["topics"]):
            # Serialised need is rounded to 4 decimals; compare at that
            # precision (mean_R likewise).
            self.assertAlmostEqual(mine["need"], theirs.need, places=4)
            self.assertAlmostEqual(
                mine["mean_retrievability"] or 0,
                theirs.mean_retrievability or 0, places=4)
        today = self.mods["weak_topics"].today_list(
            self.data.store.conn, self.data.exam_conn, USER_A, now=FIXED_NOW)
        self.assertEqual(out["today"]["due_total"], today["due_total"])
        self.assertEqual([c["card_id"] for c in out["today"]["cards"]],
                         [c["id"] for c in today["cards"]])
        # ... and the today cards carry no answers (today_list has back).
        self.assertNotIn("back", json.dumps(out["today"]["cards"]))

    def test_get_weak_topics_isolation(self):
        out = self.data.get_weak_topics(USER_B)
        self.assertEqual(out["total_cards"], 1)
        self.assertEqual(len(out["topics"]), 1)
        self.assertEqual(out["topics"][0]["topic"], "أكسدة الأحماض الدهنية")
        # B has no exam rows of its own in topic_scores... B has a
        # session but no topic scores, so exam_score must be None.
        self.assertIsNone(out["topics"][0]["exam_score"])

    # -- get_exam_history ----------------------------------------------------

    def test_get_exam_history_scoped(self):
        out = self.data.get_exam_history(USER_A)
        self.assertEqual(out["count"], 1)
        self.assertEqual(out["sessions"][0]["exam_id"], "exam-a1")
        self.assertAlmostEqual(out["sessions"][0]["fraction"], 20 / 24,
                               places=4)
        self.assertEqual(len(out["topic_scores"]), 1)
        self.assertEqual(out["topic_scores"][0]["score"], 0.625)
        out_b = self.data.get_exam_history(USER_B)
        self.assertEqual(out_b["count"], 1)
        self.assertEqual(out_b["sessions"][0]["exam_id"], "exam-b1")
        self.assertEqual(out_b["topic_scores"], [])

    def test_get_exam_history_empty_user(self):
        out = self.data.get_exam_history("nobody")
        self.assertEqual(out["count"], 0)
        self.assertEqual(out["sessions"], [])

    def test_exam_full_loop_save_then_history(self):
        # build_exam -> answer -> submit -> save_result -> history sees it.
        mod = self.mods["exam_session"]
        from quiz_bank import LIPID_ESSAY_PROMPTS, LIPID_MCQ_BANK
        mcqs = [mod.MCQ(q["id"], q["topic"], q["question"],
                        tuple(q["options"]), q["correct_index"])
                for q in LIPID_MCQ_BANK]
        essays = [mod.EssayPrompt(
            e["id"], e["topic"], e["prompt"],
            tuple(mod.RubricCriterion(c["id"], c["description"],
                                      tuple(c["keywords"]), c["points"])
                  for c in e["rubric"])) for e in LIPID_ESSAY_PROMPTS]
        session = mod.build_exam(USER_A, "exam-a2", mcqs, essays,
                                 duration_minutes=30, seed=7)
        for q in session.mcqs:
            self.assertTrue(session.answer_mcq(q.id, q.correct_index))
        session.answer_essay("e1", "استحلاب بأملاح الصفراء ثم الليباز "
                                   "البنكرياسي في الأمعاء الدقيقة "
                                   "وتتكون الكيلوميكرونات والدم البابي "
                                   "للأحماض قصيرة السلسلة.")
        result = session.submit()
        conn = self.mods["exam_store"].connect(self.exam_db)
        self.mods["exam_store"].save_result(conn, result, session)
        conn.close()
        out = self.data.get_exam_history(USER_A)
        self.assertEqual(out["count"], 2)
        self.assertEqual(out["sessions"][0]["exam_id"], "exam-a2")

    # -- get_exam_countdown --------------------------------------------------

    def test_get_exam_countdown_lipid_default_and_mapping(self):
        out = self.data.get_exam_countdown(USER_A)
        by_deck = {e["deck"]: e for e in out["exams"]}
        lipid = by_deck[LIPID_DECK]
        self.assertEqual(lipid["exam_date"], "2026-11-30T23:59:00+02:00")
        # Nov 17 12:00 -> Nov 30 23:59 = 13 days 11h59m.
        self.assertEqual(lipid["days_remaining"], 13)
        self.assertEqual(lipid["hours_remaining"], 11)
        self.assertEqual(lipid["status"], "upcoming")
        other = by_deck[OTHER_DECK]
        self.assertEqual(other["exam_date"], "2026-12-15T23:59:00+02:00")
        self.assertEqual(other["days_remaining"], 28)
        self.assertEqual(other["hours_remaining"], 11)
        self.assertEqual(out["nearest"]["deck"], LIPID_DECK)
        self.assertNotIn("يا صديقي", out["text"])

    def test_get_exam_countdown_unknown_deck(self):
        data = StudyData(fsrs_dir=FSRS_DIR, exam_dir=EXAM_DIR,
                         fsrs_db=self.fsrs_db, exam_db=self.exam_db,
                         now_fn=lambda: FIXED_NOW)
        try:
            store = data.store
            Card = self.mods["card_store"].Card
            CardState = self.mods["fsrs_scheduler"].CardState
            _add_card(store, Card, CardState, "user-c", "c-1",
                      "Quantum Physics", "فيزياء", "س؟", "ج.",
                      stability=3.0, difficulty=4.0,
                      due=FIXED_NOW - timedelta(days=1), state="review",
                      reps=1, lapses=0,
                      last_review=FIXED_NOW - timedelta(days=2))
            out = data.get_exam_countdown("user-c")
            self.assertEqual(len(out["exams"]), 1)
            self.assertIsNone(out["exams"][0]["exam_date"])
            self.assertEqual(out["exams"][0]["status"], "unknown")
            self.assertIsNone(out["nearest"])
        finally:
            data.close()

    # -- get_daily_plan ------------------------------------------------------

    def test_get_daily_plan_from_real_data(self):
        out = self.data.get_daily_plan(USER_A)
        self.assertEqual(out["due_count"], 4)
        self.assertEqual(out["new_count"], 20)
        self.assertEqual(out["study_first"][0], "أكسدة الأحماض الدهنية")
        self.assertEqual(out["nearest_exam"]["deck"], LIPID_DECK)
        self.assertEqual(out["today_cards"][0]["topic"],
                         "أكسدة الأحماض الدهنية")
        self.assertIn("خطتك النهاردة", out["text"])
        self.assertNotIn("يا صديقي", out["text"])
        for banned in ("FSRS", "stability", "retrievability", "user_id",
                       "sqlite", "traceback"):
            self.assertNotIn(banned, out["text"])

    # -- record_rating -------------------------------------------------------

    def test_record_rating_updates_card(self):
        out = self.data.record_rating(USER_A, "a-new-00", 4)
        self.assertEqual(out["state"], "review")
        self.assertEqual(out["reps"], 1)
        self.assertEqual(out["rating_arabic"], "سهل")
        # Easy on a new card graduates at +4 days (Nov 21 < Nov 30 cap).
        self.assertEqual(out["next_due"], "2026-11-21T12:00:00+02:00")
        card = self.data.store.get_card(USER_A, "a-new-00")
        self.assertEqual(card.fsrs.state, "review")
        self.assertEqual(card.fsrs.reps, 1)
        self.assertIn("المراجعة الجاية", out["text"])

    def test_record_rating_cross_user_fails_closed(self):
        with self.assertRaises(ValueError):
            self.data.record_rating(USER_B, "a-x1", 3)
        with self.assertRaises(ValueError):
            self.data.record_rating(USER_A, "b-1", 3)
        # The card is untouched by the failed attempts.
        card = self.data.store.get_card(USER_A, "a-x1")
        self.assertEqual(card.fsrs.reps, 2)

    def test_record_rating_validation(self):
        for bad in (0, 5, -1, "x", None):
            with self.assertRaises(ValueError, msg=f"rating={bad!r}"):
                self.data.record_rating(USER_A, "a-x1", bad)
        with self.assertRaises(ValueError):
            self.data.record_rating(USER_A, "no-such-card", 3)
        with self.assertRaises(ValueError):
            self.data.record_rating("", "a-x1", 3)

    def test_strict_integer_validation(self):
        # F2 regression: no silent int() coercion. 3.9 is not Good,
        # true is not Again, "3" is not 3 — all must be rejected.
        for bad in (3.9, 3.0, True, "3"):
            with self.assertRaises(ValueError, msg=f"rating={bad!r}"):
                self.data.record_rating(USER_A, "a-x1", bad)
        for bad in (2.5, True, "2"):
            with self.assertRaises(ValueError, msg=f"limit={bad!r}"):
                self.data.list_due_cards(USER_A, limit=bad)
        for bad in (30.5, True, "30"):
            with self.assertRaises(ValueError, msg=f"duration={bad!r}"):
                self.data.start_exam_session(USER_A, duration_min=bad)
        # Real ints still work.
        self.assertEqual(len(self.data.list_due_cards(USER_A, limit=1)
                             ["cards"]), 1)

    def _add_high_stability_card(self, card_id, deck):
        Card = self.mods["card_store"].Card
        CardState = self.mods["fsrs_scheduler"].CardState
        _add_card(self.data.store, Card, CardState, USER_A, card_id,
                  deck, "موضوع", f"سؤال {card_id}؟", "جواب.",
                  stability=100.0, difficulty=2.0,
                  due=FIXED_NOW - timedelta(days=1), state="review",
                  reps=10, lapses=0,
                  last_review=FIXED_NOW - timedelta(days=30))

    def test_record_rating_unmapped_deck_no_lipid_cap(self):
        # F1 regression (reviewer's scenario): S=100 card in
        # "Quantum Physics" (no mapping, no "lipid") rated Easy must
        # get the uncapped date 2027-12-03 — NOT the Lipid cap
        # 2026-11-30.
        self._add_high_stability_card("a-qp-1", "Quantum Physics")
        self._add_high_stability_card("a-qp-2", "Quantum Physics")
        out = self.data.record_rating(USER_A, "a-qp-1", 4)
        self.assertEqual(out["next_due"], "2027-12-03T12:00:00+02:00")
        # ... and it equals what a cap-free Scheduler gives directly.
        uncapped = self.mods["fsrs_scheduler"].Scheduler(exam_date=None)
        ref = self.mods["review_queue"].record_rating(
            self.data.store, uncapped, USER_A, "a-qp-2", 4, FIXED_NOW)
        self.assertEqual(out["next_due"], ref.next_due.isoformat())

    def test_record_rating_unmapped_deck_advances_after_exam(self):
        # F1 regression, post-exam consequence: at a fixed now of
        # 2026-12-05 (after the Lipid exam) the same rating must set a
        # FUTURE next_due — never the past Lipid date, or the card is
        # immediately due again forever.
        self._add_high_stability_card("a-qp-1", "Quantum Physics")
        self._add_high_stability_card("a-qp-2", "Quantum Physics")
        late_now = datetime(2026, 12, 5, 12, 0, tzinfo=CAIRO)
        data = StudyData(fsrs_dir=FSRS_DIR, exam_dir=EXAM_DIR,
                         fsrs_db=self.fsrs_db, exam_db=self.exam_db,
                         exam_dates={OTHER_DECK: "2026-12-15"},
                         now_fn=lambda: late_now)
        try:
            out = data.record_rating(USER_A, "a-qp-1", 4)
            # Future, never the past Lipid date.
            self.assertGreater(out["next_due"],
                               "2026-12-05T12:00:00+02:00")
            self.assertNotIn("2026-11-30", out["next_due"])
            # ... and it equals what a cap-free Scheduler gives.
            uncapped = self.mods["fsrs_scheduler"].Scheduler(
                exam_date=None)
            ref = self.mods["review_queue"].record_rating(
                data.store, uncapped, USER_A, "a-qp-2", 4, late_now)
            self.assertEqual(out["next_due"], ref.next_due.isoformat())
        finally:
            data.close()

    def test_record_rating_mapped_deck_still_capped(self):
        # The F1 fix must NOT uncap decks that DO have a real exam
        # date: Organic is mapped to 2026-12-15, so an S=100 Easy
        # still caps there.
        self._add_high_stability_card("a-org-big", OTHER_DECK)
        out = self.data.record_rating(USER_A, "a-org-big", 4)
        self.assertEqual(out["next_due"], "2026-12-15T23:59:00+02:00")

    # -- start_exam_session --------------------------------------------------

    def test_start_exam_session_bank_and_no_answers(self):
        out = self.data.start_exam_session(USER_A, duration_min=30)
        self.assertEqual(out["mcq_total"], 8)
        self.assertEqual(out["essay_total"], 2)
        self.assertTrue(out["session_id"].startswith("exam-"))
        self.assertEqual(out["duration_minutes"], 30)
        # Monotonic timer: a few ms pass between build and read.
        self.assertIn(out["remaining"], ("30:00", "29:59"))
        for q in out["mcqs"]:
            self.assertNotIn("correct_index", q)
            self.assertNotIn("correct", q)
            self.assertEqual(len(q["options"]), 4)
        for e in out["essays"]:
            self.assertNotIn("keywords", e)
            self.assertNotIn("rubric", e)
            self.assertIn("total_points", e)
        # Session is registered, scoped to the caller.
        reg = self.data.sessions[out["session_id"]]
        self.assertEqual(reg["user_id"], USER_A)

    def test_start_exam_session_default_duration_and_deck(self):
        out = self.data.start_exam_session(USER_A, deck=LIPID_DECK)
        self.assertEqual(out["duration_minutes"], 60)
        out2 = self.data.start_exam_session(USER_A, deck="lipids")
        self.assertEqual(out2["mcq_total"], 8)

    def test_start_exam_session_shuffles_differently(self):
        # F5 regression: no explicit seed -> every session shuffles
        # differently (seed derived from the fresh session id). Four
        # fresh sessions must not all share one MCQ order.
        orders = [tuple(q["id"] for q in
                        self.data.start_exam_session(
                            USER_A, duration_min=30)["mcqs"])
                  for _ in range(4)]
        self.assertGreater(len(set(orders)), 1,
                           f"all 4 sessions shuffled identically: {orders[0]}")
        # An explicit seed still pins the order (in-process / tests).
        a = self.data.start_exam_session(USER_A, duration_min=30, seed=7)
        b = self.data.start_exam_session(USER_A, duration_min=30, seed=7)
        self.assertEqual([q["id"] for q in a["mcqs"]],
                         [q["id"] for q in b["mcqs"]])
        with self.assertRaises(ValueError):
            self.data.start_exam_session(USER_A, seed=1.5)

    def test_no_stale_v4_comment(self):
        # F6 regression: the retrievability_45 comment must not claim
        # weak_topics.py still uses the v4 curve (M-1 fixed that).
        src = (Path(__file__).resolve().parent.parent
               / "study_data.py").read_text(encoding="utf-8")
        self.assertNotIn("NOT the FSRS-v4 curve in weak_topics.py", src)

    def test_start_exam_session_unknown_deck_and_duration(self):
        with self.assertRaises(ValueError):
            self.data.start_exam_session(USER_A, deck="Quantum Physics")
        for bad in (0, -5, 500, "x"):
            with self.assertRaises(ValueError, msg=f"duration={bad!r}"):
                self.data.start_exam_session(USER_A, duration_min=bad)
        with self.assertRaises(ValueError):
            self.data.start_exam_session("", duration_min=30)


# ---------------------------------------------------------------------------
# Scripted JSON-RPC session over stdio (real server subprocess)
# ---------------------------------------------------------------------------

class JsonRpcSessionTestCase(unittest.TestCase):
    def test_full_session(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        mods = load_staged_modules(FSRS_DIR, EXAM_DIR)
        fsrs_db = str(Path(tmp.name) / "cards.db")
        exam_db = str(Path(tmp.name) / "exams.db")
        store = mods["card_store"].CardStore(fsrs_db)
        Card = mods["card_store"].Card
        CardState = mods["fsrs_scheduler"].CardState
        _add_card(store, Card, CardState, USER_A, "rpc-new-1", LIPID_DECK,
                  "تصنيف الدهون", "ما هو التصبن؟",
                  "تحلل الدهون الثلاثية بالقاعدة.")
        _add_card(store, Card, CardState, USER_A, "rpc-due-1", LIPID_DECK,
                  "أكسدة الأحماض الدهنية", "ما هي بيتا-أكسدة؟",
                  "تكسير الأحماض الدهنية إلى أسيتيل-CoA.",
                  stability=2.0, difficulty=9.0,
                  due=datetime.now(CAIRO) - timedelta(days=1),
                  state="review", reps=2, lapses=1,
                  last_review=datetime.now(CAIRO) - timedelta(days=10))
        store.close()
        mods["exam_store"].connect(exam_db).close()

        server_path = Path(__file__).resolve().parent.parent \
            / "student_mcp_server.py"
        env = dict(os.environ,
                   STUDENT_MCP_FSRS_DIR=FSRS_DIR,
                   STUDENT_MCP_EXAM_DIR=EXAM_DIR,
                   STUDENT_MCP_FSRS_DB=fsrs_db,
                   STUDENT_MCP_EXAM_DB=exam_db)
        proc = subprocess.Popen(
            [sys.executable, str(server_path)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, text=True, env=env)
        self.addCleanup(proc.kill)

        def send(obj_or_raw):
            line = (obj_or_raw if isinstance(obj_or_raw, str)
                    else json.dumps(obj_or_raw, ensure_ascii=False))
            proc.stdin.write(line + "\n")
            proc.stdin.flush()

        def recv():
            line = proc.stdout.readline()
            self.assertTrue(line, "server closed stdout unexpectedly")
            return json.loads(line)

        send({"jsonrpc": "2.0", "id": 1, "method": "initialize",
              "params": {"protocolVersion": "2024-11-05",
                         "capabilities": {}, "clientInfo": {"name": "test"}}})
        r = recv()
        self.assertEqual(r["id"], 1)
        self.assertEqual(r["result"]["serverInfo"]["name"], "student-data")
        self.assertIn("tools", r["result"]["capabilities"])

        send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        # No reply to a notification: next reply must be for id 2.
        send({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        r = recv()
        self.assertEqual(r["id"], 2)
        names = [t["name"] for t in r["result"]["tools"]]
        self.assertEqual(names, ["list_due_cards", "get_weak_topics",
                                 "get_exam_history", "get_exam_countdown",
                                 "get_daily_plan", "record_rating",
                                 "start_exam_session"])

        def call(req_id, name, args):
            send({"jsonrpc": "2.0", "id": req_id, "method": "tools/call",
                  "params": {"name": name, "arguments": args}})
            resp = recv()
            self.assertEqual(resp["id"], req_id)
            self.assertNotIn("error", resp)
            return resp["result"]

        res = call(3, "list_due_cards", {"user_id": USER_A})
        self.assertFalse(res["isError"])
        body = res["structuredContent"]
        self.assertEqual(body["due_count"], 1)
        self.assertEqual(body["new_count"], 1)
        # F4 (wire): no FSRS internals and no user_id echo anywhere in
        # the payload the chat sees — structuredContent or text.
        wire = json.dumps(res, ensure_ascii=False)
        for banned in ("stability", "retrievability", "user_id",
                       "difficulty", "lapses"):
            self.assertNotIn(f'"{banned}"', wire)
        self.assertNotIn("back", wire)

        res = call(4, "get_weak_topics", {"user_id": USER_A})
        self.assertFalse(res["isError"])
        self.assertEqual(res["structuredContent"]["study_first"][0],
                         "أكسدة الأحماض الدهنية")

        res = call(5, "get_exam_history", {"user_id": USER_A})
        self.assertFalse(res["isError"])
        self.assertEqual(res["structuredContent"]["count"], 0)

        res = call(6, "get_exam_countdown", {"user_id": USER_A})
        self.assertFalse(res["isError"])
        self.assertEqual(
            res["structuredContent"]["nearest"]["exam_date"],
            "2026-11-30T23:59:00+02:00")

        res = call(7, "get_daily_plan", {"user_id": USER_A})
        self.assertFalse(res["isError"])
        self.assertIn("خطتك النهاردة",
                      res["structuredContent"]["text"])

        res = call(8, "record_rating",
                   {"user_id": USER_A, "card_id": "rpc-new-1",
                    "rating": 4})
        self.assertFalse(res["isError"])
        # F4 (wire): record_rating's structuredContent carries no
        # FSRS state/reps/difficulty and no user_id echo — the next
        # due date is what the student reads.
        self.assertNotIn("state", res["structuredContent"])
        self.assertNotIn("user_id", res["structuredContent"])
        self.assertNotIn("stability", res["structuredContent"])
        self.assertIn("next_due", res["structuredContent"])

        # §36 over the wire: B rating A's card -> isError, no data.
        res = call(9, "record_rating",
                   {"user_id": USER_B, "card_id": "rpc-new-1",
                    "rating": 3})
        self.assertTrue(res["isError"])

        # Missing user_id -> isError (fail closed, no data).
        res = call(10, "list_due_cards", {})
        self.assertTrue(res["isError"])

        res = call(11, "start_exam_session",
                   {"user_id": USER_A, "duration_min": 45})
        self.assertFalse(res["isError"])
        body = res["structuredContent"]
        self.assertEqual(body["mcq_total"], 8)
        self.assertEqual(body["essay_total"], 2)
        self.assertNotIn("correct_index",
                         json.dumps(body["mcqs"], ensure_ascii=False))
        self.assertNotIn("keywords",
                         json.dumps(body["essays"], ensure_ascii=False))

        # F5 (wire): a second exam session shuffles differently —
        # the seed is no longer a fixed 0 over the wire.
        order1 = [q["id"] for q in body["mcqs"]]
        res = call(12, "start_exam_session",
                   {"user_id": USER_A, "duration_min": 45})
        self.assertFalse(res["isError"])
        order2 = [q["id"] for q in
                  res["structuredContent"]["mcqs"]]
        self.assertNotEqual(order1, order2,
                            "two wire exam sessions shuffled identically")

        # F2 (wire): float / bool ratings are rejected, not coerced.
        res = call(13, "record_rating",
                   {"user_id": USER_A, "card_id": "rpc-new-1",
                    "rating": 3.9})
        self.assertTrue(res["isError"])
        res = call(14, "record_rating",
                   {"user_id": USER_A, "card_id": "rpc-new-1",
                    "rating": True})
        self.assertTrue(res["isError"])

        # F3 (wire): an unexpected field is rejected with an accurate
        # message naming it — not "data incomplete".
        res = call(15, "list_due_cards",
                   {"user_id": USER_A, "bogus_field": 1})
        self.assertTrue(res["isError"])
        self.assertIn("مش معروف", res["content"][0]["text"])
        self.assertIn("bogus_field", res["content"][0]["text"])
        # ... and a missing required field says so, accurately.
        res = call(16, "list_due_cards", {"deck": "x"})
        self.assertTrue(res["isError"])
        self.assertIn("ناقص", res["content"][0]["text"])

        send({"jsonrpc": "2.0", "id": 17, "method": "ping"})
        r = recv()
        self.assertEqual(r["id"], 17)
        self.assertEqual(r["result"], {})

        send({"jsonrpc": "2.0", "id": 18, "method": "no/such-method"})
        r = recv()
        self.assertEqual(r["error"]["code"], -32601)

        send({"jsonrpc": "2.0", "id": 19, "method": "tools/call",
              "params": {"name": "no_such_tool", "arguments": {}}})
        r = recv()
        self.assertEqual(r["error"]["code"], -32602)

        send("{not json")
        r = recv()
        self.assertEqual(r["error"]["code"], -32700)

        proc.stdin.close()
        proc.wait(timeout=10)
        self.assertEqual(proc.returncode, 0)
        err = proc.stderr.read()
        self.assertIn("started", err)


if __name__ == "__main__":
    unittest.main()
