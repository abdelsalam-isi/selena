# Test results — student-data MCP server (sweep-1 idea #4)

**Environment:** host `selena.example.com`, Python 3.13.15.
Staged trees at build time (after the exam-mode fix round landed
~02:58 EET Nov 17): `fsrs-20261117/fsrs_scheduler.py`,
`exam-mode-20261117/exam_session.py` md5 `37ead5495c7eed50f2d00e8b5a85f1af`,
`exam_store.py` md5 `9f1f7e81ef613f02a41502c09a33662e`,
`weak_topics.py` md5 `5660fd864ef02a46984199e19e036844`.

**Workspace writes were blocked** (Disk quota exceeded / EDQUOT, probed
2026-11-17 ~04:52 EET), so the build lives on the host staging dir
`/srv/selena-data/tmp/student-mcp-20261117/`; the workspace copy is owed
when the fault clears.

## Unit tests — 20/20 PASS

`python3 -m unittest discover -s tests` (0.3 s, host):

| # | Test | What it pins |
|---|---|---|
| 1 | `test_retrievability_45_matches_scheduler_not_v4` | Local 4.5 formula == `Scheduler.retrievability()` to 1e-12; value 0.8250 at t=10d, S=5 (v4 would give 0.8182). |
| 2 | `test_list_due_cards_due_first_new_capped` | 4 due first, then 20 new (cap); front only, no `back`; no user-B card leaks. |
| 3 | `test_list_due_cards_deck_filter_and_limit` | Deck filter + limit; `total` stays un-capped. |
| 4 | `test_list_due_cards_user_id_mandatory` | None / "" / " " user_id → ValueError. |
| 5 | `test_get_weak_topics_ranking_hand_computed` | Hand-computed need 0.4386, again_rate 1/3, meanR 0.8122, exam 0.625; weakest first; today list starts with the weakest topic. |
| 6 | `test_get_weak_topics_agrees_with_staged_weak_topics` | Same ranking + needs as staged `weak_topics.build_report` (M-1 fixed); today ids match; today cards carry no `back`. |
| 7 | `test_get_weak_topics_isolation` | User B sees only their 1 card; no exam score leaks across users. |
| 8 | `test_get_exam_history_scoped` | A sees exam-a1 (20/24), B sees exam-b1; topic scores scoped. |
| 9 | `test_get_exam_history_empty_user` | Unknown user → count 0. |
| 10 | `test_exam_full_loop_save_then_history` | build_exam → answer → submit → `save_result` → history count 2, newest first. |
| 11 | `test_get_exam_countdown_lipid_default_and_mapping` | Lipid default 2026-11-30 23:59 → 13d 11h at fixed now; mapped deck 2026-12-15 → 28d 11h; nearest = Lipid. |
| 12 | `test_get_exam_countdown_unknown_deck` | Deck with no mapping → `status: unknown`, `exam_date: null`, `nearest: null`. |
| 13 | `test_get_daily_plan_from_real_data` | due 4 / new 20, study-first = weakest topic, nearest exam = Lipid, Arabic text, no "يا صديقي" / technical terms. |
| 14 | `test_record_rating_updates_card` | New card + Easy → review, reps 1, next due 2026-11-21 (inside the exam cap). |
| 15 | `test_record_rating_cross_user_fails_closed` | B rating A's card (and vice versa) raises; card untouched. |
| 16 | `test_record_rating_validation` | Ratings 0/5/-1/"x"/None, unknown card, empty user → ValueError. |
| 17 | `test_start_exam_session_bank_and_no_answers` | 8 MCQ + 2 essays, no `correct_index`, no rubric keywords, session registered under the caller. |
| 18 | `test_start_exam_session_default_duration_and_deck` | Default 60 min; Lipid deck by name and by "lipids". |
| 19 | `test_start_exam_session_unknown_deck_and_duration` | Unknown deck, durations 0/-5/500/"x", empty user → ValueError. |
| 20 | `test_full_session` (JSON-RPC over stdio) | Real server subprocess: initialize → notification (no reply) → tools/list (7 tools) → tools/call ×7 (all `isError: false`) → cross-user rating `isError: true` → missing user_id `isError: true` → ping → unknown method -32601 → unknown tool -32602 → malformed JSON -32700 → exit 0. |

Two failures were found and fixed during the run, both in test code /
loader, not in tool logic: (a) the `remaining` "30:00" assertion is
flaky by one monotonic-clock second (accepts 30:00/29:59 now); (b) the
first run failed 19/19 because `exam_store.py` (M-3 fix) now imports
from `exam_session`, so the loader order was changed to
exam_session-before-exam_store.

## Unit tests — 26/26 PASS (fix round, 2026-11-17 ~05:21 EET)

`python3 -m unittest discover -s tests` — host re-run after sheltering:
26/26 PASS in 0.289 s, Python 3.13.15 (local scratch re-run: 26/26 in
0.292 s, Python 3.12):

20 original tests (table above, all still passing) + 6 fix-round
regressions for review findings F1/F2/F5/F6, plus wire checks for
F3/F4 folded into `test_full_session`:

| # | Test | What it pins |
|---|---|---|
| 21 | `test_strict_integer_validation` (F2) | Rating 3.9 / 3.0 / `true` / `"3"`, limit 2.5 / `true` / `"2"`, duration 30.5 / `true` / `"30"` → all ValueError; real ints still work. |
| 22 | `test_record_rating_unmapped_deck_no_lipid_cap` (F1) | S=100 "Quantum Physics" card rated Easy → next due 2027-12-03 (uncapped), equal to a cap-free `Scheduler`'s result. |
| 23 | `test_record_rating_unmapped_deck_advances_after_exam` (F1) | Same rating at fixed now 2026-12-05 → next due in the future (2028-05-29), never the past Lipid date. |
| 24 | `test_record_rating_mapped_deck_still_capped` (F1) | Organic (mapped 2026-12-15) S=100 Easy still caps at 2026-12-15 23:59. |
| 25 | `test_start_exam_session_shuffles_differently` (F5) | 4 fresh sessions never all share one MCQ order; explicit `seed=7` still pins the order; non-int seed rejected. |
| 26 | `test_no_stale_v4_comment` (F6) | The stale "NOT the FSRS-v4 curve in weak_topics.py" string is gone from `study_data.py`. |
| — | `test_full_session` additions (F2/F3/F4/F5) | Wire: float/bool ratings → `isError`; extra arg → `isError` naming the field ("مش معروف"); missing field → `isError` ("ناقص"); `structuredContent` + text carry no `stability`/`retrievability`/`user_id`/`difficulty`/`lapses`; two wire exam sessions shuffle differently; `record_rating` wire result carries `next_due` but no `state`/`user_id`/`stability`. |

## Fix-round verification probes — 89/89 PASS

`python3 fix_probes.py` — the independent reviewer's `review_probes.py`
(80 checks) with expectations updated to the fixed behaviour (same
R1–R14 structure, same hand-computed numbers). Host re-run after
sheltering: **89/89 PASS, 0 FAIL, 0 OBS, exit 0** (local scratch
re-run: same 89/89).

## Original reviewer probes re-run (before/after control) — 79/80

The UNCHANGED reviewer script (`review/review_probes.py`, paths
re-pointed at the fixed tree) scores 79/80 against the fixed build,
on the host and locally. The single FAIL is R10b — the check that
pinned the old F1 bug (it asserted the Lipid cap for an unmapped
deck; the fixed build returns 2027-12-03). All six observations now
show fixed behaviour: two sessions shuffle differently
(`same=False`), the Organic card is capped at its own 2026-12-15
(`cap=False` for the Lipid date), the wire list carries only
`card_id/deck/due/front/kind/topic`, and the extra-arg / float / bool
rating calls all return `isError=true`.

## Proof run — PASS

`python3 proof/run_proof.py` — exit 0, all assertions pass; full output
in `proof/PROOF-OUTPUT.md`. Fixed proof time 2026-11-17 12:00 Cairo.

- **A. Copy of the real `proof_cards.db`** (md5 verified
  `07d860e4632005bfdb139c38397f7d03`, matches the staged manifest):
  20 cards, 1 topic (`Lipid Chemistry: Simple Lipids`), 0 due, 0 new,
  need 0.0750 (hard_share term only), meanR 1.0, countdown 13d 11h to
  2026-11-30 23:59, daily plan 0 cards due.
- **B. Exam-mode fixture pair** (copies; fixture cards copy migrated —
  see below): ranking أكسدة الأحماض الدهنية > هضم وامتصاص الدهون >
  تصنيف الدهون > الكوليسترول; 15 due; weakest topic exam score 0.625;
  exam history 1 session, 20/24 (83٪); daily plan 15 due; exam session
  8 MCQ + 2 essays with no answers leaked; timer ~30:00.
- **C. `record_rating` on a writable copy of the real DB:** one Good
  rating, reps 4 → 5, next due 2026-11-22 (inside the exam cap);
  cross-user rating raises; original `proof_cards.db` md5 unchanged
  afterwards.
- **D. Scripted JSON-RPC session over stdio** against the fixture DBs:
  initialize → tools/list (7) → tools/call ×7 → ping → unknown method
  -32601 → exit 0. (Live-now leg: due 15, new 1, total 16.)

**Fixture-schema gap found by the proof:** the exam-mode fixture DB
has no `created_at` column, so staged `CardStore._row_to_card` raises
`IndexError` on it. The proof copy was migrated (column added, neutral
value); both original fixture files verified md5-unchanged after the
run (cards `39c6af329d2dedae42ba4646ad46861d`, exams
`f2809f8723ded4e939f7be1f1ff7ba38`).

## Not proven / out of scope for this build

- Live-browser proof (not applicable — stdio MCP server, no UI).
- Answer/submit flow over MCP (no such tools in this build — see
  DESIGN.md "remains").
- Alerts 24h/1h (explicit non-goal; notification-channel concern).
- Multi-topic ranking against real (non-fixture) FSRS data — the real
  DB has 1 topic (M-4 in the exam-mode review, still open).
