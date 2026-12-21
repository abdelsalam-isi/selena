# Student-data MCP server — "بياناتي الدراسية" (sweep-1 idea #4)

**STAGING ONLY** — nothing live touched, no live file edited, no service
restarted, no deploy. The publish wave owns deploys; a separate owner
deploy order is required.

**Idea:** IDEAS.md §4 (kaorii-ako/Shiori-v1, MIT) — a student-built MCP
server that builds the day plan from the student's REAL data (exam dates,
assignments, grades, calendar). Mechanism borrowed ONLY: a
"بياناتي الدراسية" MCP server (exams, assignments, grades, calendar) +
exam countdown + daily plan from the data + alerts before deadlines.
No Shiori code imported, no new dependencies, no network, no credentials.
Stdlib only.

**Gap it closes:** 323 MCP servers exist, 59 live, but NONE connects
Selena to the student's study data.

## Files

| File | What it does |
|---|---|
| `student_mcp_server.py` | JSON-RPC 2.0 over stdio (NDJSON): `initialize`, `tools/list`, `tools/call`, `ping`; errors -32700/-32600/-32601/-32602/-32603. Tool failures return `isError: true` + Arabic message, never a traceback. Logs to stderr only (stdout is the protocol channel). |
| `study_data.py` | The seven tools over the staged stores. Loads staged modules by file path (configurable `--fsrs-dir` / `--exam-dir`, env fallback). |
| `quiz_bank.py` | The Lipid quiz bank (8 MCQ + 2 essay prompts) — data transcribed from the exam-mode staging fixture (`exam-mode-20261117/proof/run_proof.py`). The ONLY quiz bank in the staged trees. |
| `tests/test_student_mcp.py` | 26 unit tests + scripted JSON-RPC session over stdio (20 original + 6 fix-round regressions, see below). |
| `proof/run_proof.py` | Proof run against copies of the real DBs (see below). Writes `proof/PROOF-OUTPUT.md`. |
| `fix_probes.py` | Fix-round verification probes: the reviewer's 80-probe script with expectations updated to the fixed behaviour (89 checks). Run on the host: `python3 fix_probes.py`. |

## The seven tools

| Tool | Reads / writes | Staged code it builds on |
|---|---|---|
| `list_due_cards(user_id, deck?, limit?)` | read | `review_queue.build_queue` (due first, new capped 20/day). Front only — the back (answer) is never listed. Returns front + due + stability + retrievability. |
| `get_weak_topics(user_id)` | read | `weak_topics.build_report` + `today_list` (weakest first, "study what first", today list). Today cards are re-serialised WITHOUT the back (`today_list` carries it). |
| `get_exam_history(user_id)` | read | `exam_store.get_exam_history` + `get_topic_scores`. |
| `get_exam_countdown(user_id)` | read | Decks from the user's own cards + deck→exam-date mapping (see below). |
| `get_daily_plan(user_id)` | read | Composes the three reads above: due cards + weakest topic first + nearest exam. |
| `record_rating(user_id, card_id, rating 1–4)` | write | `review_queue.record_rating` (the same write path the FSRS wiring uses) with a per-deck `Scheduler`. Raises unless the card belongs to the caller. |
| `start_exam_session(user_id, deck?, duration_min? default 60)` | write (memory only) | `exam_session.build_exam` over the quiz bank. Returns session id + MCQs (options only, NO `correct_index`) + essay prompts (prompt + total points only, NO rubric keywords). Sessions live in server memory, scoped to the caller. |

## Design decisions

- **Build on, don't duplicate.** Every tool delegates to the staged
  FSRS / exam-mode modules, loaded by file path with `importlib` and
  registered in `sys.modules` under their plain names so the staged
  modules' own imports resolve. No staged file is copied into this tree.
- **M-1 — fixed mid-build, so weak_topics IS imported.** At the start
  of this build, `weak_topics.py` still used the FSRS-v4 curve
  (M-1 in the exam-mode review). The fix round landed ~02:58 EET Nov 17
  while this server was being written (weak_topics.py md5 `5660fd86…`,
  exam_store.py `9f1f7e81…`, exam_session.py `37ead549…`): the formula
  is now FSRS-4.5 `(1 + 19/81·t/S)^-0.5`, the docstring corrected, and
  M-2 (DELETE-before-reinsert in `save_result`) and M-3 (`rubric_json`
  persisted + `regrade_stored_essay` with a version guard) closed too.
  The first version of this server re-implemented the aggregation with
  a local 4.5 formula; it was refactored to import `weak_topics`
  instead, and a test pins zero divergence between the two (same
  ranking, needs equal at 4-decimal serialisation). The local
  `retrievability_45` stays only for the per-card R in
  `list_due_cards`, cross-checked against `Scheduler.retrievability()`.
- **Load order matters.** `exam_store.py` now does
  `from exam_session import grade_essay, prompt_from_rubric_json,
  rubric_to_json` (M-3 fix), so `exam_session` must load BEFORE
  `exam_store`. (The first test run failed on exactly this — 19
  errors — before the order was fixed.)
- **No default DB paths.** `--fsrs-db` / `--exam-db` (or env vars) are
  required. A default must never point at the proof DBs, because
  `record_rating` WRITES to the FSRS DB.
- **Deck→exam-date mapping.** Exact match from `--exam-dates` JSON
  (or `STUDENT_MCP_EXAM_DATES` env) first; any deck whose name mentions
  "Lipid" defaults to the staged scheduler's `DEFAULT_EXAM_DATE`
  (Lipid cap 2026-11-30 23:59 Cairo); other decks report
  `status: "unknown"` with an honest Arabic message. **F1 fix
  (2026-11-17):** a deck with no known exam date now gets
  `Scheduler(exam_date=None)` — NO cap. The old fallback applied the
  Lipid cap to every unmapped deck, and after Nov 30 it set `next_due`
  in the past, so those decks' reviews never advanced again. Mapped
  decks keep their real cap (verified: Organic → 2026-12-15).
  There is no calendar/assignment feed yet — the "calendar" half of
  the Shiori mechanism has no staged source to read from; see "remains".
- **Quiz bank: one deck only, no invented questions.** The only bank in
  the staged trees is the Lipid bank (8 MCQ + 2 essays). Any other deck
  gets a plain Arabic "no bank yet" error. Questions are never
  generated or guessed.
- **Answers are never returned before the student answers.** Queue and
  today lists show the front only; `start_exam_session` strips
  `correct_index` and rubric keywords. This matches the wiring's
  answer-hiding invariant.
- **Arabic-first, no "يا صديقي".** Tool descriptions and all rendered
  text are Egyptian Arabic. Users are addressed by name only when the
  caller supplies a name — the stores hold no display names, so the
  tools never invent one and never fall back to "يا صديقي". No
  technical terms (FSRS / stability / retrievability / user_id / sqlite)
  on user-facing surfaces — **and since the F4 fix, that covers the
  wire payload too**: `structuredContent` and the JSON text are the
  sanitised view (no `stability` / `retrievability` / `state` / `reps`
  / `lapses` / `difficulty` / `need` / `again_rate` / `hard_share` keys,
  no `user_id` echo). The internal `StudyData` dicts still carry the
  full numbers — tests and debugging use them; the chat never sees them.
- **Alerts (24h / 1h before deadlines) are an explicit NON-GOAL of
  this build.** They are a notification-channel concern (what channel
  delivers them, who is subscribed, quiet hours) for deploy time, not
  part of an MCP server. The countdown tool exposes the data an
  alerting layer needs (`days_remaining` / `hours_remaining` per deck).
- **Exam sessions are in-memory only.** A server restart drops them.
  There are deliberately NO answer/submit tools in this build — the
  spec lists seven tools; answering + grading + saving is the natural
  next step (the staged `exam_session` / `exam_store.save_result`
  already support it), not a silent scope expansion.

## §36 isolation

- `user_id` is mandatory on EVERY tool call (missing/blank → error,
  fail closed, no data).
- Every read goes through the staged stores' `user_id`-scoped queries
  (`CardStore`, `exam_store`, `weak_topics` — all filter by `user_id`).
- `record_rating` fetches the card with `(user_id, card_id)` first and
  raises "الكارت ده مش موجود عندك" unless it belongs to the caller;
  the staged `update_fsrs` is itself scoped by `(user_id, id)`.
- Exam sessions are registered under the caller's `user_id`.
- Probed in tests for every read and write, including over the wire
  (JSON-RPC): cross-user reads return empty, cross-user rating fails
  closed and leaves the card untouched.

## Findings about the staged trees (for the reviewer / parent)

1. **Fixture-schema gap (found by the proof run).** The exam-mode
   fixture DB `proof_cards_fixture.db` has NO `created_at` column, so
   the staged `CardStore._row_to_card` (`row["created_at"]`) raises
   `IndexError` on it. Real FSRS DBs always have the column (CardStore
   creates it), so this is fixture-only — but the "schema-identical"
   claim in the exam-mode README is inaccurate on this point. The proof
   migrates its COPY (adds the column, neutral value); the original
   file is untouched (md5 verified before/after).
2. **Real-DB artifact (already documented by the exam-mode review).**
   In the real `proof_cards.db` all `last_review` values are Nov 18–23,
   i.e. in the future relative to the Nov 17 proof time, so elapsed
   days clamp to 0, meanR = 1.0 for every card, and need = 0.0750 comes
   from the hard_share term only. Multi-topic ranking evidence is
   fixture-only (M-4 in the exam-mode review) — this proof re-uses the
   same fixture for that leg and says so.
3. **The exam-mode fix round landed mid-build** (see M-1 above). This
   server was verified against the FIXED tree (md5s in TEST-RESULTS.md);
   if the tree changes again, re-run the suite before deploy.

## Fix round — independent review CONDITIONAL PASS (2026-11-17 ~05:15 EET)

Review: `/srv/selena-data/tmp/review-mcp-20261117/REVIEW.md` (80 probes,
80/80). All seven findings fixed in this tree (server
`0.1.0-staging` → `0.1.1-staging`); re-verified by the 26-test suite,
the proof re-run, and `fix_probes.py` (89 checks, all PASS — the
reviewer's script with expectations updated to the fixed behaviour;
the ORIGINAL reviewer script re-run against the fixed build scores
79/80, its single FAIL being R10b, the check that pinned the old F1
bug and now asserts the fixed date).

| # | Finding | Fix |
|---|---|---|
| F1 MEDIUM | Unmapped decks inherited the Lipid exam cap (`_scheduler_for_deck` fell back to 2026-11-30); after Nov 30 `next_due` landed in the past and reviews never advanced. | `_scheduler_for_deck` now passes `exam_date=None` (no cap) when no exam date is known. Mapped decks keep their real cap. Regression tests: uncapped Easy S=100 → 2027-12-03; same rating at 2026-12-05 advances to the future; Organic still caps at 2026-12-15. |
| F2 LOW | Silent `int()` coercion: rating 3.9 → 3, `true` → 1, `"3"` → 3. | Strict integer validation (`_strict_int`): only a real `int` counts — bool, floats (even integral), strings rejected. Applies to rating, limit, duration, and seed. |
| F3 LOW | Extra tool arguments slipped through to the method and came back as misleading "data incomplete"; `additionalProperties: false` never enforced. | `tools/call` now validates against the advertised schema first: unknown fields → `isError` naming the field(s) ("حقل مش معروف"); missing required fields → `isError` naming them ("حقل مطلوب ناقص"). |
| F4 LOW | `structuredContent` shipped `stability` / `retrievability` / `state` / `reps` / `lapses` + a `user_id` echo, against the "no technical terms" claim (text was clean). | The server sanitises the wire payload (`_sanitize_wire_payload`): blocked keys are stripped from `structuredContent` AND from the JSON text. Internal `StudyData` dicts keep the full numbers. |
| F5 LOW | Every exam session shuffled identically (`seed=0`, never exposed). | The seed now derives from the fresh session id (8 hex chars → 32-bit int), so every session shuffles differently; an explicit seed still pins the order in-process. |
| F6 LOW (doc) | Stale comment claiming `weak_topics` uses the v4 curve (outdated since the M-1 fix). | Comment corrected; a test pins the stale string absent. |
| F7 INFO | Alerts non-goal, no answer/submit tools, in-memory sessions, one quiz bank, no calendar feed — all documented as remains. | Confirmed: DESIGN.md still says so (see "What remains" below). No code change. |

## What remains for deploy

- Re-review verdict on this fix round (implementer + independent
  re-reviewer — see `FIX-REPORT.md`), deploy protocol + separate owner
  deploy order + quiet window; publish wave owns deploys. Wiring into
  Selena chat is separate integration work.
- Answer/submit tools for exam sessions (`answer_mcq` / `answer_essay`
  / `submit` + `save_result`), so a started session can be completed
  and graded through MCP — plus a session-resume story (in-memory
  sessions don't survive a restart).
- More quiz banks (one per deck) — the Lipid bank is the only one
  staged; other decks currently get "no bank yet".
- A real deck→exam-date source (per-user exam dates from the student's
  data, not CLI/env config + Lipid default) and the calendar /
  assignment feed half of the Shiori mechanism (no staged source
  exists yet).
- The alerts channel (24h / 1h) as a deploy-time notification concern,
  built on `get_exam_countdown`.
- Re-verify against the staged trees at deploy time (they changed
  mid-build once already).
