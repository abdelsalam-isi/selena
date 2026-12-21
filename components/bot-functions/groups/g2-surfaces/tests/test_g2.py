"""G2 surfaces — Hermes candidate tests (in-memory / tmp workspace only).

No live services, no network, no real user data. Run:
    python3 -m unittest discover -s tests -v
from ~/workspace/selena-bot-functions-20261111/groups/g2-surfaces/
"""
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hermes import store  # noqa: E402
from hermes import feed_writer, goals, ideas_build, library  # noqa: E402
from hermes.surfaces_service import dispatch  # noqa: E402


def _allow(caller, idea):
    return None


class G2TestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self._orig = store.WORKSPACE_ROOT
        store.WORKSPACE_ROOT = Path(self.tmp.name)
        self.alice = "alice"
        self.bob = "bob"

    def tearDown(self):
        store.WORKSPACE_ROOT = self._orig
        self.tmp.cleanup()


class TestGoals(G2TestCase):
    def test_progress_weighted(self):
        g = goals.create_goal(self.alice, {
            "title": "تعلم الكيمياء الحيوية", "category": "study",
            "milestones": [{"title": "الفصل 1", "weight": 3},
                           {"title": "الفصل 2", "weight": 1}]})
        self.assertEqual(g["progress"], 0.0)
        ms1 = g["milestones"][0]["id"]
        g2 = goals.check_in(self.alice, g["id"],
                            {"note": "أنهيت الفصل 1", "milestone_id": ms1})
        self.assertEqual(g2["progress"], 0.75)
        self.assertEqual(g2["milestones_done"], 1)

    def test_progress_no_milestones_uses_status(self):
        g = goals.create_goal(self.alice, {"title": "هدف بلا محطات"})
        self.assertEqual(g["progress"], 0.0)
        g2 = goals.update_goal(self.alice, g["id"], {"status": "done"})
        self.assertEqual(g2["progress"], 1.0)

    def test_progress_clamps_weights(self):
        # A hand-built goal dict is not creation-clamped: weight 50 must
        # still count as 10 in compute_progress (D4).
        g = {"status": "active",
             "milestones": [{"weight": 50, "done": True},
                            {"weight": 1, "done": False}]}
        self.assertAlmostEqual(goals.compute_progress(g), 10 / 11, places=4)
        g2 = {"status": "active",
              "milestones": [{"weight": 0, "done": True},
                             {"weight": 1, "done": False}]}
        self.assertAlmostEqual(goals.compute_progress(g2), 0.5, places=4)
        g3 = {"status": "active",
              "milestones": [{"weight": "x", "done": True},
                             {"weight": 1, "done": False}]}
        self.assertAlmostEqual(goals.compute_progress(g3), 0.5, places=4)

    def test_pace(self):
        now = datetime.now(timezone.utc)
        g = {"status": "active",
             "created_at": (now - timedelta(days=5)).isoformat().replace("+00:00", "Z"),
             "target_date": (now + timedelta(days=5)).isoformat().replace("+00:00", "Z"),
             "milestones": [{"weight": 1, "done": False}]}
        self.assertEqual(goals.compute_pace(g, now), "behind")  # 0% at 50% time
        g["milestones"][0]["done"] = True
        self.assertEqual(goals.compute_pace(g, now), "on_track")
        g2 = dict(g, target_date=None)
        self.assertEqual(goals.compute_pace(g2, now), "unknown")

    def test_isolation_cross_user(self):
        g = goals.create_goal(self.alice, {"title": "هدف أليس"})
        with self.assertRaises(store.NotFound):
            goals.get_goal(self.bob, g["id"])
        self.assertEqual(goals.list_goals(self.bob), [])

    def test_bad_input(self):
        with self.assertRaises(store.BadRequest):
            goals.create_goal(self.alice, {"title": ""})
        with self.assertRaises(store.BadRequest):
            goals.create_goal(self.alice, {"title": "x", "category": "nope"})
        with self.assertRaises(store.BadRequest):
            goals.create_goal(self.alice, {"title": "x",
                                           "milestones": [{"title": ""}]})

    def test_check_in_unknown_milestone_and_closed_goal(self):
        g = goals.create_goal(self.alice, {"title": "هدف"})
        with self.assertRaises(store.NotFound):
            goals.check_in(self.alice, g["id"],
                           {"note": "x", "milestone_id": "ms_nope"})
        goals.update_goal(self.alice, g["id"], {"status": "done"})
        with self.assertRaises(store.BadRequest):
            goals.check_in(self.alice, g["id"], {"note": "late"})

    def test_delete(self):
        g = goals.create_goal(self.alice, {"title": "للحذف"})
        goals.delete_goal(self.alice, g["id"])
        with self.assertRaises(store.NotFound):
            goals.get_goal(self.alice, g["id"])


class TestFeedWriter(G2TestCase):
    def test_run_slot_idempotent(self):
        r1 = feed_writer.run_slot(self.alice, "morning")
        r2 = feed_writer.run_slot(self.alice, "morning")
        self.assertTrue(r1["created"])
        self.assertFalse(r2["created"])
        self.assertEqual(r1["item"]["id"], r2["item"]["id"])
        self.assertEqual(len(feed_writer.list_feed(self.alice)), 1)

    def test_empty_day_digest(self):
        r = feed_writer.run_slot(self.alice, "evening")
        self.assertEqual(r["item"]["title"], "ملخص المساء")
        self.assertEqual(r["item"]["kind"], "summary")

    def test_overdue_goal_signal(self):
        past = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat().replace("+00:00", "Z")
        goals.create_goal(self.alice, {"title": "مراجعة", "target_date": past})
        r = feed_writer.run_slot(self.alice, "morning")
        self.assertIn("متأخر", r["item"]["summary"])
        self.assertGreaterEqual(r["item"]["signal_count"], 1)

    def test_list_strips_writer_bookkeeping(self):
        feed_writer.run_slot(self.alice, "morning")
        item = feed_writer.list_feed(self.alice)[0]
        self.assertNotIn("slot_key", item)
        self.assertIn("read", item)

    def test_run_slot_response_strips_writer_bookkeeping(self):
        # D2: the run-slot *response* must be stripped like the list
        # output (slot_key/slot/signal_count are writer bookkeeping).
        st, env = dispatch(self.alice, "/v1/surfaces/feed/run-slot",
                           "POST", body={"slot": "morning"})
        self.assertEqual(st, 200)
        self.assertNotIn("slot_key", env["item"])
        self.assertNotIn("slot", env["item"])
        self.assertNotIn("signal_count", env["item"])
        self.assertIn("read", env["item"])
        self.assertTrue(env["created"])
        # Idempotent replay is stripped too.
        st, env = dispatch(self.alice, "/v1/surfaces/feed/run-slot",
                           "POST", body={"slot": "morning"})
        self.assertEqual(st, 200)
        self.assertFalse(env["created"])
        self.assertNotIn("slot_key", env["item"])

    def test_mark_read_and_unknown_slot(self):
        r = feed_writer.run_slot(self.alice, "morning")
        out = feed_writer.mark_read(self.alice, r["item"]["id"], True)
        self.assertTrue(out["read"])
        with self.assertRaises(store.NotFound):
            feed_writer.mark_read(self.alice, "feed_nope")
        with self.assertRaises(ValueError):
            feed_writer.run_slot(self.alice, "nope")


class TestLibrary(G2TestCase):
    def _seed(self):
        root = store.caller_root(self.alice)
        (root / "uploads").mkdir(parents=True)
        (root / "uploads" / "lecture-notes.pdf").write_bytes(b"PDF" * 10)
        (root / "media").mkdir(parents=True)
        (root / "media" / "photo.jpg").write_bytes(b"\xff\xd8" * 10)

    def test_indexes_own_files_only(self):
        self._seed()
        entries = library.list_library(self.alice)
        titles = [e["title"] for e in entries]
        self.assertIn("lecture-notes.pdf", titles)
        self.assertIn("photo.jpg", titles)
        kinds = {e["title"]: e["kind"] for e in entries}
        self.assertEqual(kinds["lecture-notes.pdf"], "document")
        self.assertEqual(kinds["photo.jpg"], "image")
        # Bob's workspace is empty: he never sees Alice's files.
        self.assertEqual(library.list_library(self.bob), [])

    def test_search_and_kind_filter(self):
        self._seed()
        self.assertEqual(len(library.list_library(self.alice, query="lecture")), 1)
        self.assertEqual(len(library.list_library(self.alice, kind="image")), 1)
        self.assertEqual(len(library.list_library(self.alice, query="zzz")), 0)

    def test_symlink_escape_refused(self):
        self._seed()
        root = store.caller_root(self.alice)
        (root / "uploads" / "escape").symlink_to("/etc", target_is_directory=True)
        entries = library.list_library(self.alice)
        titles = [e["title"] for e in entries]
        self.assertNotIn("passwd", titles)
        self.assertNotIn("hostname", titles)


class TestIdeasBuild(G2TestCase):
    def _idea(self):
        return ideas_build.create_idea(self.alice, {
            "title": "خطة مراجعة أسبوعية",
            "rationale": "تقسيم المراجعة على خمسة أيام.",
            "effort": "small"})

    def test_default_approval_denies(self):
        idea = self._idea()
        status, env = dispatch(self.alice,
                               f"/v1/surfaces/ideas/{idea['id']}/build",
                               "POST")
        self.assertEqual(status, 403)
        self.assertEqual(env["error"]["code"], "approval_required")
        self.assertEqual(ideas_build.get_idea(self.alice, idea["id"])["status"],
                         "proposed")  # no work spent, no state change

    def test_build_with_approver_links_artifact(self):
        idea = self._idea()
        status, env = ideas_build.build_idea(self.alice, idea["id"],
                                             approve=_allow)
        self.assertEqual(status, 200)
        self.assertEqual(env["status"], "done")
        self.assertIsNotNone(env["artifact_id"])
        done = ideas_build.get_idea(self.alice, idea["id"])
        self.assertEqual(done["status"], "done")
        self.assertEqual(done["built_artifact_id"], env["artifact_id"])
        # Artifact is visible through the artifacts list.
        st, env2 = dispatch(self.alice, "/v1/surfaces/artifacts", "GET")
        self.assertEqual(st, 200)
        self.assertIn(env["artifact_id"], [a["id"] for a in env2["items"]])

    def test_build_idempotent(self):
        idea = self._idea()
        _, env1 = ideas_build.build_idea(self.alice, idea["id"], approve=_allow)
        status, env2 = ideas_build.build_idea(self.alice, idea["id"],
                                              approve=_allow)
        self.assertEqual(status, 200)
        self.assertEqual(env1["artifact_id"], env2["artifact_id"])
        st, env3 = dispatch(self.alice, "/v1/surfaces/artifacts", "GET")
        self.assertEqual(len(env3["items"]), 1)  # no second artifact

    def test_accept_transition(self):
        # D1: proposed -> accepted is now a callable transition.
        idea = self._idea()
        out = ideas_build.accept_idea(self.alice, idea["id"])
        self.assertEqual(out["status"], "accepted")
        # accepted -> accepted is not a transition.
        with self.assertRaises(store.BadRequest):
            ideas_build.accept_idea(self.alice, idea["id"])

    def test_accept_from_declined_is_400(self):
        idea = self._idea()
        ideas_build.decline_idea(self.alice, idea["id"])
        with self.assertRaises(store.BadRequest):
            ideas_build.accept_idea(self.alice, idea["id"])

    def test_re_propose_roundtrip(self):
        # D1: declined -> proposed, and the re-proposed idea builds.
        idea = self._idea()
        ideas_build.decline_idea(self.alice, idea["id"])
        out = ideas_build.re_propose_idea(self.alice, idea["id"])
        self.assertEqual(out["status"], "proposed")
        status, env = ideas_build.build_idea(self.alice, idea["id"],
                                             approve=_allow)
        self.assertEqual(status, 200)
        self.assertEqual(env["status"], "done")

    def test_re_propose_invalid_states(self):
        idea = self._idea()
        with self.assertRaises(store.BadRequest):
            ideas_build.re_propose_idea(self.alice, idea["id"])  # proposed
        ideas_build.accept_idea(self.alice, idea["id"])
        with self.assertRaises(store.BadRequest):
            ideas_build.re_propose_idea(self.alice, idea["id"])  # accepted

    def test_accept_repropose_via_dispatch(self):
        idea = self._idea()
        st, env = dispatch(self.alice,
                           f"/v1/surfaces/ideas/{idea['id']}/accept",
                           "POST")
        self.assertEqual(st, 200)
        self.assertEqual(env["item"]["status"], "accepted")
        # accepted -> proposed is not a transition.
        st, env = dispatch(self.alice,
                           f"/v1/surfaces/ideas/{idea['id']}/re-propose",
                           "POST")
        self.assertEqual(st, 400)
        ideas_build.decline_idea(self.alice, idea["id"])
        st, env = dispatch(self.alice,
                           f"/v1/surfaces/ideas/{idea['id']}/re-propose",
                           "POST")
        self.assertEqual(st, 200)
        self.assertEqual(env["item"]["status"], "proposed")
        # Unknown id answers 404 (never confirmed).
        st, env = dispatch(self.alice, "/v1/surfaces/ideas/idea_nope/accept",
                           "POST")
        self.assertEqual(st, 404)

    def test_cross_user_accept_and_repropose_is_404(self):
        idea = self._idea()
        with self.assertRaises(store.NotFound):
            ideas_build.accept_idea(self.bob, idea["id"])
        with self.assertRaises(store.NotFound):
            ideas_build.re_propose_idea(self.bob, idea["id"])

    def test_done_is_terminal(self):
        idea = self._idea()
        ideas_build.build_idea(self.alice, idea["id"], approve=_allow)
        with self.assertRaises(store.BadRequest):
            ideas_build.decline_idea(self.alice, idea["id"])
        with self.assertRaises(store.BadRequest):
            ideas_build.accept_idea(self.alice, idea["id"])
        with self.assertRaises(store.BadRequest):
            ideas_build.re_propose_idea(self.alice, idea["id"])

    def test_declined_cannot_build(self):
        idea = self._idea()
        ideas_build.decline_idea(self.alice, idea["id"])
        with self.assertRaises(store.BadRequest):
            ideas_build.build_idea(self.alice, idea["id"], approve=_allow)

    def test_failed_builder_resets_state(self):
        class Boom:
            def build(self, caller, idea):
                raise RuntimeError("boom")

        idea = self._idea()
        with self.assertRaises(RuntimeError):
            ideas_build.build_idea(self.alice, idea["id"], approve=_allow,
                                   builder=Boom())
        self.assertEqual(ideas_build.get_idea(self.alice, idea["id"])["status"],
                         "accepted")  # not stranded in "building"

    def test_concurrent_decline_blocks_done(self):
        # N1: if the idea is declined while the build runs, the
        # success path must raise 400 instead of silently
        # overwriting "declined" with "done".
        class DecliningBuilder:
            def build(self, caller, idea):
                ideas_build.decline_idea(caller, idea["id"])
                return {"id": "art_declined"}

        idea = self._idea()
        with self.assertRaises(store.BadRequest):
            ideas_build.build_idea(self.alice, idea["id"], approve=_allow,
                                   builder=DecliningBuilder())
        self.assertEqual(
            ideas_build.get_idea(self.alice, idea["id"])["status"],
            "declined")  # the decline stands; no silent overwrite

    def test_cross_user_build_is_404(self):
        idea = self._idea()
        with self.assertRaises(store.NotFound):
            ideas_build.build_idea(self.bob, idea["id"], approve=_allow)


class TestService(G2TestCase):
    def test_unknown_route_is_404_not_found_envelope(self):
        st, env = dispatch(self.alice, "/v1/surfaces/nope", "GET")
        self.assertEqual(st, 404)
        self.assertEqual(env["error"]["code"], "not_found")

    def test_quota_gate_fail_closed(self):
        def deny(caller):
            raise store.QuotaDenied()

        st, env = dispatch(self.alice, "/v1/surfaces/feed", "GET",
                           quota_gate=deny)
        self.assertEqual(st, 429)
        self.assertEqual(env["error"]["code"], "quota_exceeded")

    def test_pagination_and_limit_clamp(self):
        for i in range(5):
            ideas_build.create_idea(self.alice, {"title": f"فكرة {i}"})
        st, env = dispatch(self.alice, "/v1/surfaces/ideas?limit=2", "GET")
        self.assertEqual(st, 200)
        self.assertEqual(len(env["items"]), 2)
        self.assertIsNotNone(env["next_cursor"])
        st2, env2 = dispatch(self.alice,
                             f"/v1/surfaces/ideas?limit=2&cursor={env['next_cursor']}",
                             "GET")
        self.assertEqual(len(env2["items"]), 2)
        st3, _ = dispatch(self.alice, "/v1/surfaces/ideas?limit=9999", "GET")
        self.assertEqual(st3, 200)  # clamped, never an error

    def test_goals_roundtrip_via_dispatch(self):
        st, env = dispatch(self.alice, "/v1/surfaces/goals", "POST",
                           body={"title": "هدف عبر الخدمة",
                                 "milestones": [{"title": "م1"}]})
        self.assertEqual(st, 201)
        gid = env["item"]["id"]
        ms = env["item"]["milestones"][0]["id"]
        st, env = dispatch(self.alice, f"/v1/surfaces/goals/{gid}/check-in",
                           "POST", body={"note": "تم", "milestone_id": ms})
        self.assertEqual(st, 200)
        self.assertEqual(env["item"]["progress"], 1.0)
        st, env = dispatch(self.alice, "/v1/surfaces/library", "GET")
        self.assertEqual(st, 200)
        self.assertEqual(len(env["items"]), 1)  # goal appears as a note
        self.assertEqual(env["items"][0]["kind"], "note")

    def test_caller_id_escaping_refused(self):
        with self.assertRaises(store.NotFound):
            store.caller_root("../etc")
        with self.assertRaises(store.NotFound):
            store.caller_root("a/b")


class TestStore(G2TestCase):
    def test_paginate(self):
        items = [{"id": f"i{n}"} for n in range(5)]
        page, nxt = store.paginate(items, 2, None)
        self.assertEqual([p["id"] for p in page], ["i0", "i1"])
        self.assertEqual(nxt, "off:2")  # positional cursor, not an id
        page, nxt = store.paginate(items, 2, "off:2")
        self.assertEqual([p["id"] for p in page], ["i2", "i3"])
        page, nxt = store.paginate(items, 2, "off:4")
        self.assertEqual([p["id"] for p in page], ["i4"])
        self.assertIsNone(nxt)

    def test_paginate_duplicate_ids(self):
        # D5/ND1: a duplicate id can never make the cursor loop back —
        # the cursor is a position, not an id, so resolving it never
        # regresses to an earlier occurrence of the same id.
        items = [{"id": "i0"}, {"id": "i1"}, {"id": "i1"}, {"id": "i2"}]
        page, nxt = store.paginate(items, 2, None)
        self.assertEqual([p["id"] for p in page], ["i0", "i1"])
        self.assertEqual(nxt, "off:2")
        page, nxt = store.paginate(items, 2, "off:2")
        self.assertEqual([p["id"] for p in page], ["i1", "i2"])
        self.assertIsNone(nxt)  # old code returned "i1" again -> loop
        page, nxt = store.paginate(items, 2, "missing")
        self.assertEqual(page, [])
        self.assertIsNone(nxt)

    def test_paginate_delta_probe_patterns(self):
        # ND1: the delta reviewer's exact probe patterns — both looped
        # forever under the fix-round-1 id cursor. Walk the whole
        # pagination with a generous step guard; it must terminate on
        # its own and visit every item in order.
        for items, expected in (
            ([{"id": "i1"}] * 3, [["i1"], ["i1"], ["i1"]]),
            ([{"id": "i0"}, {"id": "i1"}, {"id": "i1"}, {"id": "i2"}],
             [["i0"], ["i1"], ["i1"], ["i2"]]),
        ):
            pages, cursor = [], None
            for _ in range(10):  # termination must be self-inflicted
                page, cursor = store.paginate(items, 1, cursor)
                self.assertTrue(page)  # a live cursor must yield a page
                pages.append([p["id"] for p in page])
                if cursor is None:
                    break
            self.assertEqual(pages, expected)
            self.assertIsNone(cursor)

    def test_paginate_legacy_id_cursor_is_unknown(self):
        # The cursor encoding changed from a bare id to an offset
        # token; a stale id cursor is unknown (empty page), never a
        # loop — a cursor is opaque to the client.
        items = [{"id": f"i{n}"} for n in range(3)]
        page, nxt = store.paginate(items, 2, "i1")
        self.assertEqual(page, [])
        self.assertIsNone(nxt)
        # Malformed / negative offsets are unknown too.
        for bad in ("off:", "off:x", "off:-1", "off:1.5"):
            page, nxt = store.paginate(items, 2, bad)
            self.assertEqual(page, [])
            self.assertIsNone(nxt)
        # An offset past the end is a clean empty page, not an error.
        page, nxt = store.paginate(items, 2, "off:99")
        self.assertEqual(page, [])
        self.assertIsNone(nxt)


if __name__ == "__main__":
    unittest.main()
