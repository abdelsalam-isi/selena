"""Tests for the batch assistant bot (stdlib unittest, no dependencies).

Covers the required cases:
1. correct answer for a known FAQ (quiz link, verified KB fact)
2. escalation on an unknown question
3. escalation (never fabrication) on a placeholder topic
4. never-impersonates-owner check (every reply, plus guard unit test)
5. per-user isolation check (§36)
6. low-confidence escalation + live-transport refusal + KB promotion guard
"""
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from bot import channels, escalation, identity, intents  # noqa: E402
from bot.flow_engine import FlowEngine  # noqa: E402
from bot.knowledge_base import KB_PATH, KnowledgeBase  # noqa: E402

QUIZ_URL = "https://selena.example.com/downloads/quiz-ans-cvs/"


class BotTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.queue = Path(self.tmp.name) / "queue.jsonl"
        self.engine = FlowEngine(queue_path=self.queue)

    def tearDown(self):
        self.tmp.cleanup()

    def test_known_faq_quiz_link_answered(self):
        r = self.engine.handle_message(
            "whatsapp", "u1", "فين لينك الكويز بتاع ANS و CVS؟")
        self.assertEqual(r["action"], "answer")
        self.assertEqual(r["intent"], "quiz")
        self.assertGreaterEqual(r["confidence"], intents.CONFIDENCE_THRESHOLD)
        self.assertIn(QUIZ_URL, r["reply"])
        self.assertIn("مساعد الدفعة", r["reply"])
        self.assertEqual(escalation.read_all(self.queue), [])

    def test_bare_quiz_word_answered(self):
        r = self.engine.handle_message("selena_chat", "u1", "الكويز")
        self.assertEqual(r["action"], "answer")
        self.assertIn(QUIZ_URL, r["reply"])

    def test_unknown_question_escalates(self):
        r = self.engine.handle_message(
            "whatsapp", "u2", "ممكن تغير لي جدول المحاضرات؟")
        self.assertEqual(r["action"], "escalate")
        self.assertIn("escalation_id", r)
        self.assertIn("ليدر", r["reply"])
        self.assertNotIn(QUIZ_URL, r["reply"])
        items = escalation.read_all(self.queue)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["question"], "ممكن تغير لي جدول المحاضرات؟")
        self.assertEqual(items[0]["user_id"], "u2")
        self.assertEqual(items[0]["status"], "pending")
        self.assertIn(items[0]["reason"], ("unknown", "low_confidence"))

    def test_low_confidence_single_word_escalates(self):
        # One weak keyword only ("امتحان" alone, no schedule words) must
        # not produce a fabricated date.
        r = self.engine.handle_message("whatsapp", "u3", "امتحان")
        self.assertEqual(r["action"], "escalate")
        self.assertNotIn("2026", r["reply"])

    def test_placeholder_topic_never_fabricates(self):
        r = self.engine.handle_message(
            "whatsapp", "u4", "امتحان البايو امتى؟ جدول الامتحان ايه؟")
        self.assertEqual(r["action"], "escalate")
        self.assertIn("مفيش معلومة مؤكدة", r["reply"])
        self.assertNotIn("2026", r["reply"])
        items = escalation.read_all(self.queue)
        self.assertEqual(items[0]["reason"], "placeholder_topic")

    def test_lecture_materials_placeholder_escalates(self):
        r = self.engine.handle_message(
            "whatsapp", "u5", "عايز ملخص محاضرة الفسيولوجي")
        self.assertEqual(r["action"], "escalate")
        self.assertEqual(escalation.read_all(self.queue)[0]["reason"],
                         "placeholder_topic")

    def test_never_impersonates_owner(self):
        banned = ["عبدالسلام", "انا الليدر", "أنا الليدر", "انا صاحب"]
        texts = ["فين لينك الكويز؟", "امتحان البايو امتى؟",
                 "ممكن تغير لي جدول المحاضرات؟", "السلام عليكم", "شكرا",
                 "عايز ملخص محاضرة"]
        for t in texts:
            r = self.engine.handle_message("whatsapp", "uX", t)
            for b in banned:
                self.assertNotIn(b, r["reply"], f"reply to {t!r} leaked {b!r}")
            self.assertTrue(r["reply"].startswith("مساعد الدفعة:"))
        with self.assertRaises(ValueError):
            identity.check_reply("أنا عبدالسلام، هرد عليك بنفسي")

    def test_per_user_isolation(self):
        self.engine.handle_message("whatsapp", "alice", "فين لينك الكويز؟")
        self.engine.handle_message("whatsapp", "bob", "ممكن تغير لي جدول المحاضرات؟")
        # Alice's history holds only her turns; Bob's only his.
        alice = self.engine.history_for("whatsapp", "alice")
        bob = self.engine.history_for("whatsapp", "bob")
        self.assertEqual(len(alice), 1)
        self.assertEqual(len(bob), 1)
        self.assertNotIn("تغير", alice[0]["text"])
        self.assertNotIn("الكويز", bob[0]["text"])
        # Bob's escalation carries only Bob's id.
        items = escalation.read_all(self.queue)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["user_id"], "bob")
        # Same user id on a different channel is a different session.
        self.assertEqual(self.engine.history_for("selena_chat", "alice"), [])

    def test_live_transport_refuses(self):
        with self.assertRaises(RuntimeError):
            channels.LiveTransport().send("whatsapp", "u1", "hi")

    def test_staging_transport_sends_nothing_real(self):
        t = channels.StagingTransport()
        adapter = channels.ChannelAdapter(engine=self.engine, transport=t)
        adapter.receive("whatsapp", "u9", "فين لينك الكويز؟")
        self.assertEqual(len(t.outbox), 1)
        self.assertFalse(t.outbox[0]["sent"])
        self.assertEqual(t.outbox[0]["transport"], "staging")

    def test_kb_promotion_requires_source(self):
        # Promotion now persists to disk (H1 fix), so this test runs
        # on a throwaway copy of the KB — never on the shipped file.
        kb_path = Path(self.tmp.name) / "kb.json"
        shutil.copy(KB_PATH, kb_path)
        kb = KnowledgeBase(kb_path)
        self.assertEqual(kb.verified_count(), 1)
        self.assertEqual(kb.placeholder_count(), 4)
        with self.assertRaises(ValueError):
            kb.promote("exam-schedule", "الامتحان يوم كذا", "")
        kb.promote("exam-schedule", "الامتحان يوم كذا", "إعلان الدفعة 2026-11-17")
        self.assertEqual(kb.verified_for_intent("exam_schedule")["status"],
                         "verified")

    def test_owner_digest_lists_pending(self):
        self.engine.handle_message("whatsapp", "u2", "سؤال غريب تماما بلا معنى")
        digest = escalation.digest_pending(self.queue)
        self.assertIn("أسئلة معلّقة (1)", digest)
        self.assertIn("u2", digest)

    def test_greeting_and_thanks_answered(self):
        self.assertEqual(
            self.engine.handle_message("whatsapp", "u1", "السلام عليكم")["action"],
            "answer")
        self.assertEqual(
            self.engine.handle_message("whatsapp", "u1", "شكرا")["action"],
            "answer")
        self.assertEqual(escalation.read_all(self.queue), [])


class PromotionPersistenceTestCase(unittest.TestCase):
    # H1: promote() persists, validates, and guards verified entries.

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.kb_path = Path(self.tmp.name) / "kb.json"
        shutil.copy(KB_PATH, self.kb_path)
        self.kb = KnowledgeBase(self.kb_path)

    def tearDown(self):
        self.tmp.cleanup()

    def _entry_on_disk(self, entry_id):
        data = json.loads(self.kb_path.read_text(encoding="utf-8"))
        for e in data["entries"]:
            if e["id"] == entry_id:
                return e
        raise AssertionError(entry_id)

    def test_promote_persists_across_reload(self):
        self.kb.promote("exam-schedule", "الامتحان يوم الأحد 9 صباحا",
                        "إعلان الدفعة 2026-11-17")
        reloaded = KnowledgeBase(self.kb_path)
        entry = reloaded.verified_for_intent("exam_schedule")
        self.assertIsNotNone(entry)
        self.assertEqual(entry["status"], "verified")
        self.assertEqual(entry["answer_ar"], "الامتحان يوم الأحد 9 صباحا")
        self.assertEqual(self._entry_on_disk("exam-schedule")["status"],
                         "verified")
        # The shipped KB is untouched: still exactly 1 verified + 4 placeholders.
        shipped = KnowledgeBase()
        self.assertEqual(shipped.verified_count(), 1)
        self.assertEqual(shipped.placeholder_count(), 4)

    def test_promote_keeps_backup_of_previous_version(self):
        self.kb.promote("exam-schedule", "الامتحان يوم كذا",
                        "إعلان الدفعة 2026-11-17")
        bak = Path(str(self.kb_path) + ".bak")
        self.assertTrue(bak.exists())
        bak_data = json.loads(bak.read_text(encoding="utf-8"))
        bak_entry = [e for e in bak_data["entries"]
                     if e["id"] == "exam-schedule"][0]
        self.assertEqual(bak_entry["status"], "placeholder")

    def test_promote_refuses_empty_answer(self):
        for bad in ("", "   "):
            with self.assertRaises(ValueError):
                self.kb.promote("exam-schedule", bad,
                                "إعلان الدفعة 2026-11-17")
        self.assertEqual(self._entry_on_disk("exam-schedule")["status"],
                         "placeholder")

    def test_promote_refuses_junk_source(self):
        for bad in ("", "x", "إعلان الدفعة", "2026-11-17",
                    "مصدر غير معروف"):
            with self.assertRaises(ValueError):
                self.kb.promote("exam-schedule", "الامتحان يوم كذا", bad)
        self.assertEqual(self._entry_on_disk("exam-schedule")["status"],
                         "placeholder")

    def test_promote_refuses_answer_containing_owner_name(self):
        # N1: an answer containing the owner's name must be refused
        # at promotion time - plain name and a shadda variant - and
        # the KB file on disk must be byte-identical afterwards, with
        # no .bak created (nothing was written at all).
        import hashlib
        before = hashlib.md5(self.kb_path.read_bytes()).hexdigest()
        for bad_answer in (
            "عبد السلام قال الامتحان يوم الأحد",
            "عبدالسّلام قال الامتحان يوم الأحد",
        ):
            with self.assertRaises(ValueError, msg=bad_answer):
                self.kb.promote("exam-schedule", bad_answer,
                                "إعلان الدفعة 2026-11-17")
        after = hashlib.md5(self.kb_path.read_bytes()).hexdigest()
        self.assertEqual(after, before)
        self.assertEqual(self._entry_on_disk("exam-schedule")["status"],
                         "placeholder")
        self.assertIsNone(self.kb.verified_for_intent("exam_schedule"))
        self.assertFalse(Path(str(self.kb_path) + ".bak").exists())

    def test_promote_accepts_url_and_dated_announcement(self):
        self.kb.promote("exam-schedule", "الامتحان يوم كذا",
                        "https://selena.example.com/downloads/quiz-ans-cvs/")
        self.assertEqual(
            self.kb.verified_for_intent("exam_schedule")["status"], "verified")
        self.kb.promote("assignments", "الواجب يوم الخميس",
                        "إعلان الواتساب بتاريخ 17/11/2026")
        self.assertEqual(
            self.kb.verified_for_intent("assignments")["status"], "verified")

    def test_promote_refuses_overwriting_verified_without_force(self):
        original = self.kb.verified_for_intent("quiz")["answer_ar"]
        with self.assertRaises(ValueError):
            self.kb.promote("quiz-ans-cvs", "رابط مزيف",
                            "إعلان الدفعة 2026-11-17")
        self.assertEqual(self.kb.verified_for_intent("quiz")["answer_ar"],
                         original)
        self.assertEqual(self._entry_on_disk("quiz-ans-cvs")["answer_ar"],
                         original)

    def test_promote_overwrites_verified_only_with_force_and_logs(self):
        with self.assertLogs("bot.knowledge_base",
                             level="WARNING") as logs:
            self.kb.promote("quiz-ans-cvs", "إجابة جديدة مؤكدة",
                            "إعلان الدفعة 2026-11-17", force=True)
        self.assertTrue(any("force=True" in m for m in logs.output))
        reloaded = KnowledgeBase(self.kb_path)
        self.assertEqual(reloaded.verified_for_intent("quiz")["answer_ar"],
                         "إجابة جديدة مؤكدة")

    def test_promote_unknown_entry_still_key_error(self):
        with self.assertRaises(KeyError):
            self.kb.promote("no-such-entry", "إجابة",
                            "إعلان الدفعة 2026-11-17")


class EscalationQueueTestCase(unittest.TestCase):
    # H2: corrupt lines tolerated, fsync/locking, mark_answered.

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.queue = Path(self.tmp.name) / "queue.jsonl"

    def tearDown(self):
        self.tmp.cleanup()

    def _enqueue(self, user_id, question):
        return escalation.enqueue(
            self.queue, channel="whatsapp", user_id=user_id,
            question=question, intent="unknown", confidence=0.0,
            reason="unknown")

    def test_corrupt_line_does_not_wedge_queue(self):
        good1 = self._enqueue("u1", "سؤال أول")
        with open(self.queue, "a", encoding="utf-8") as f:
            f.write('{"id": "truncated...\n')  # simulated mid-write death
            f.write("not json at all\n")
            f.write("42\n")
            f.write('{"id": "x"}\n')  # valid JSON, missing required fields
        good2 = self._enqueue("u2", "سؤال ثان")
        with self.assertLogs("bot.escalation", level="WARNING"):
            items = escalation.read_all(self.queue)
        self.assertEqual([e["id"] for e in items],
                         [good1["id"], good2["id"]])
        digest = escalation.digest_pending(self.queue)
        self.assertIn("سؤال أول", digest)
        self.assertIn("سؤال ثان", digest)
        self.assertIn("أسئلة معلّقة (2)", digest)

    def test_mark_answered_removes_from_digest(self):
        e1 = self._enqueue("u1", "سؤال أول")
        e2 = self._enqueue("u2", "سؤال ثان")
        done = escalation.mark_answered(self.queue, e1["id"])
        self.assertEqual(done["status"], "answered")
        self.assertIn("answered_at", done)
        self.assertEqual([e["id"] for e in escalation.pending(self.queue)],
                         [e2["id"]])
        self.assertNotIn("سؤال أول", escalation.digest_pending(self.queue))
        self.assertIn("سؤال ثان", escalation.digest_pending(self.queue))
        with self.assertRaises(KeyError):
            escalation.mark_answered(self.queue, "no-such-id")

    def test_concurrent_appends_do_not_interleave(self):
        import threading
        errors = []

        def worker(n):
            try:
                for i in range(10):
                    self._enqueue(f"u{n}", f"سؤال {n}-{i}")
            except Exception as exc:  # collected, asserted below
                errors.append(exc)

        threads = [threading.Thread(target=worker, args=(n,))
                   for n in range(10)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(errors, [])
        self.assertEqual(len(escalation.read_all(self.queue)), 100)


class MixedIntentTestCase(unittest.TestCase):
    # M1: thanks/greeting must not swallow a substantive question.

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.queue = Path(self.tmp.name) / "queue.jsonl"
        self.engine = FlowEngine(queue_path=self.queue)

    def tearDown(self):
        self.tmp.cleanup()

    def test_thanks_then_exam_question(self):
        r = self.engine.handle_message(
            "whatsapp", "u1", "شكرا، امتحان البايو امتى؟")
        self.assertEqual(r["action"], "escalate")
        self.assertEqual(r["intent"], "exam_schedule")
        self.assertEqual(r.get("static_intent"), "thanks")
        self.assertIn("العفو", r["reply"])
        self.assertIn("ليدر", r["reply"])
        items = escalation.read_all(self.queue)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["question"], "شكرا، امتحان البايو امتى؟")
        self.assertEqual(items[0]["intent"], "exam_schedule")

    def test_exam_question_then_thanks(self):
        r = self.engine.handle_message(
            "whatsapp", "u1", "امتحان البايو امتى؟ شكرا")
        self.assertEqual(r["action"], "escalate")
        self.assertEqual(r["intent"], "exam_schedule")
        self.assertIn("العفو", r["reply"])
        items = escalation.read_all(self.queue)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["intent"], "exam_schedule")

    def test_greeting_then_quiz_question_answered(self):
        r = self.engine.handle_message(
            "whatsapp", "u1", "السلام عليكم، فين لينك الكويز؟")
        self.assertEqual(r["action"], "answer")
        self.assertEqual(r["intent"], "quiz")
        self.assertEqual(r.get("static_intent"), "greeting")
        self.assertIn(QUIZ_URL, r["reply"])
        self.assertIn("أهلاً بيك", r["reply"])
        self.assertEqual(escalation.read_all(self.queue), [])


class IdentityGuardTestCase(unittest.TestCase):
    # M2: guard normalises before checking — spelling variants caught.

    def test_spelling_variants_blocked(self):
        variants = [
            "أنا عبدالسلام، هرد عليك بنفسي",
            "أنا عبد السلام، هرد عليك بنفسي",
            "أنا عبدالسّلام الليدر",
            "أنا ليدر الدفعة",
            "عبد السلام محمد قال كذا",
            "أنا عبدالسـلام",
            "أنا اللّيدر",
        ]
        for v in variants:
            with self.assertRaises(ValueError, msg=v):
                identity.check_reply(v)

    def test_normalize_strips_shadda_and_tatweel(self):
        self.assertEqual(intents.normalize("عبدالسّلام"), "عبدالسلام")
        self.assertEqual(intents.normalize("عبدالسـلام"), "عبدالسلام")
        self.assertEqual(intents.normalize("أنا   عبد السلام"), "انا عبد السلام")

    def test_legit_replies_pass(self):
        self.assertTrue(
            identity.holding_reply().startswith("مساعد الدفعة:"))
        self.assertTrue(
            identity.no_confirmed_info_reply().startswith("مساعد الدفعة:"))
        self.assertIn(
            "مساعد الدفعة",
            identity.wrap_answer("اختبار الـ ANS & CVS جاهز"))


class KnowledgeBaseLoadTestCase(unittest.TestCase):
    # M3: KB load failure fails closed with a clear ValueError.

    def _write_kb(self, content):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "kb.json"
        path.write_text(content, encoding="utf-8")
        return path

    def test_missing_file(self):
        with self.assertRaises(ValueError) as cm:
            KnowledgeBase(Path("/nonexistent/kb.json"))
        self.assertIs(type(cm.exception), ValueError)
        self.assertIn("not found", str(cm.exception))

    def test_malformed_json(self):
        path = self._write_kb("{not json")
        with self.assertRaises(ValueError) as cm:
            KnowledgeBase(path)
        self.assertIs(type(cm.exception), ValueError)
        self.assertIn("not valid JSON", str(cm.exception))

    def test_missing_entries_key(self):
        path = self._write_kb('{"version": 1}')
        with self.assertRaises(ValueError) as cm:
            KnowledgeBase(path)
        self.assertIn("entries", str(cm.exception))

    def test_entry_missing_status(self):
        path = self._write_kb(json.dumps(
            {"entries": [{"id": "x", "intent": "quiz"}]}))
        with self.assertRaises(ValueError) as cm:
            KnowledgeBase(path)
        self.assertIn("status", str(cm.exception))

    def test_bad_status_value(self):
        path = self._write_kb(json.dumps(
            {"entries": [{"id": "x", "intent": "quiz", "status": "draft",
                          "answer_ar": "شيء"}]}))
        with self.assertRaises(ValueError) as cm:
            KnowledgeBase(path)
        self.assertIn("invalid status", str(cm.exception))

    def test_verified_entry_without_answer(self):
        path = self._write_kb(json.dumps(
            {"entries": [{"id": "x", "intent": "quiz", "status": "verified",
                          "answer_ar": None}]}))
        with self.assertRaises(ValueError) as cm:
            KnowledgeBase(path)
        self.assertIn("no answer_ar", str(cm.exception))

    def test_duplicate_ids(self):
        path = self._write_kb(json.dumps(
            {"entries": [
                {"id": "x", "intent": "quiz", "status": "placeholder",
                 "answer_ar": None},
                {"id": "x", "intent": "quiz", "status": "placeholder",
                 "answer_ar": None},
            ]}))
        with self.assertRaises(ValueError) as cm:
            KnowledgeBase(path)
        self.assertIn("duplicate", str(cm.exception))


class ScoringDedupTestCase(unittest.TestCase):
    # M4: normalised-equivalent variants count once; 0.55 is a real boundary.

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.queue = Path(self.tmp.name) / "queue.jsonl"
        self.engine = FlowEngine(queue_path=self.queue)

    def tearDown(self):
        self.tmp.cleanup()

    def test_equivalent_variants_count_once(self):
        # 3 words, so no short-query boost: "شكرا" + "شكراً" = 2 pts = 0.50,
        # not the old double-counted 4 pts = 1.0.
        self.assertEqual(intents.route("شكرا شكراً جزيلاً"), ("thanks", 0.5))
        self.assertEqual(intents.route("اهلا أهلا بيك"), ("greeting", 0.5))

    def test_route_all_lists_every_hit(self):
        scored = dict(intents.route_all("شكرا، امتحان البايو امتى؟"))
        self.assertEqual(scored.get("thanks"), 0.5)
        self.assertEqual(scored.get("exam_schedule"), 0.25)

    def test_two_points_escalates_three_points_served(self):
        # 2 points, >2 words so no short-query boost: below threshold.
        self.assertEqual(
            intents.route("ممكن تغير لي جدول المحاضرات؟"),
            ("exam_schedule", 0.5))
        # 3 points: above threshold.
        self.assertEqual(
            intents.route("امتحان ميدتيرم امتى"), ("exam_schedule", 0.75))
        r = self.engine.handle_message(
            "whatsapp", "u1", "ممكن تغير لي جدول المحاضرات؟")
        self.assertEqual(r["action"], "escalate")
        self.assertEqual(
            escalation.read_all(self.queue)[0]["reason"], "low_confidence")
        r2 = self.engine.handle_message(
            "whatsapp", "u1", "امتحان ميدتيرم امتى")
        self.assertEqual(r2["action"], "escalate")
        self.assertEqual(
            escalation.read_all(self.queue)[1]["reason"], "placeholder_topic")


if __name__ == "__main__":
    unittest.main(verbosity=2)
