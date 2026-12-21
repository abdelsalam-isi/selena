# Fix report — student-data MCP server, review fix round (idea #4)

**Date:** 2026-11-17 ~05:21–05:35 EET. **Server version:** 0.1.0-staging → 0.1.1-staging.
**Canonical build:** `/srv/selena-data/tmp/student-mcp-20261117/`
**Review answered:** `/srv/selena-data/tmp/review-mcp-20261117/REVIEW.md`
(CONDITIONAL PASS, 2026-11-17 ~05:15 EET; reviewer probes 80/80).
**STAGING ONLY** — nothing live touched, no live file edited, no service
restarted, no deploy. Publish wave owns deploys; a separate owner deploy
order is required.

## Pre-fix md5s (recorded before any edit; canonical dir, verified)

| File | Pre-fix md5 |
|---|---|
| `student_mcp_server.py` | 021745e76eed1f2525ce3208fe5b3b6d |
| `study_data.py` | d3f9300228890867ddb11ee874566967 |
| `quiz_bank.py` | d2edb64e99c4bad14ab770f555c746ad (unchanged) |
| `DESIGN.md` | 4fd8844a420c31821ee3f009f960da6d |
| `TEST-RESULTS.md` | c2abe0c66e6abea81a5cf0ed5569e444 |
| `tests/test_student_mcp.py` | 9d94120e5cafc9ca2e177ba11f4bd436 |
| `proof/run_proof.py` | cfb4b313deb1fb1269d7bd33864b7eff (unchanged) |

## Post-fix md5s (verified on host after sheltering)

| File | Post-fix md5 |
|---|---|
| `student_mcp_server.py` | beda457caf416d9adf7b6775b88358d9 |
| `study_data.py` | 3c1bfcef3a9284cac59f22d4bb626da7 |
| `quiz_bank.py` | d2edb64e99c4bad14ab770f555c746ad |
| `DESIGN.md` | 29473ec8ec4e65e13b68d5c21e82aa1a |
| `TEST-RESULTS.md` | 1455f8c85596c3c56b813a6c78a1e3c5 |
| `tests/test_student_mcp.py` | 850d9f08c4707dde8747859c504ae5f9 |
| `proof/run_proof.py` | cfb4b313deb1fb1269d7bd33864b7eff |
| `fix_probes.py` (new) | edf96f406f739e68f884096f46855472 |
| `FIX-REPORT.md` (new, this file) | (see MANIFEST.md — regenerated last) |

Note on the proof working copies: `proof_cards_fixture_copy.db` differs
from the pre-fix manifest (`486b8cd0…` → `fd6993a7…`) for an expected
reason — proof leg D rates card `lip-20` over the wire, and the server
subprocess uses live time (no fixed clock), so the written `due`
embeds the run's wall-clock time. The copy is regenerated from the
original on every proof run; the original fixture md5 is unchanged
(`39c6af32…`), which is the invariant that matters.

## What was fixed (all seven findings)

- **F1 MEDIUM (the condition)** — `_scheduler_for_deck` in
  `study_data.py` no longer falls back to the Lipid default: when no
  exam date is known for a deck it builds `Scheduler(exam_date=None)`
  (no cap). Reproduced pre-fix exactly as the reviewer described
  (S=100 "Quantum Physics" Easy → 2026-11-30; at fixed now 2026-12-05
  the same rating also → 2026-11-30, i.e. in the past). Post-fix:
  2027-12-03, equal to a cap-free Scheduler's result; at 2026-12-05
  it advances to 2028-05-29. Mapped decks keep their real cap
  (Organic → 2026-12-15 23:59; Lipid → 2026-11-30 23:59).
  Three regression tests added.
- **F2 LOW** — new `_strict_int` in `study_data.py`: only a real `int`
  counts; bool, floats (even integral, e.g. 3.0), and strings are
  rejected. Applied to rating, limit, duration, and seed. Verified
  over the wire: 3.9 / `true` / `"3"` → `isError: true`.
- **F3 LOW** — `handle_tools_call` in `student_mcp_server.py` now
  validates arguments against the advertised schema before dispatch:
  unknown fields → `isError` naming the field(s) ("في حقل مش معروف");
  missing required fields → `isError` naming them ("في حقل مطلوب
  ناقص"). The old misleading "البيانات اللي اتبعتت مش كاملة" message
  is gone. `additionalProperties: false` is now actually enforced.
- **F4 LOW** — new `_sanitize_wire_payload` in
  `student_mcp_server.py`: `user_id`, `stability`, `retrievability`,
  `mean_retrievability`, `difficulty`, `state`, `reps`, `lapses`,
  `need`, `again_rate`, `hard_share` are stripped from
  `structuredContent` AND from the JSON text content. Internal
  `StudyData` dicts keep the full numbers (tests/debugging); the chat
  sees only the sanitised view. Wire list cards now carry only
  `card_id/deck/due/front/kind/topic`.
- **F5 LOW** — `start_exam_session` seed now defaults to a value
  derived from the fresh session id (`int(exam_id[5:13], 16)`), so
  every session shuffles differently; an explicit seed still pins the
  order in-process and is strictly validated. Verified live: two
  sessions return different MCQ orders (was `m5, m2, m6, …` twice).
- **F6 LOW (doc)** — the stale "(NOT the FSRS-v4 curve in
  weak_topics.py …)" comment in `study_data.py` corrected to note
  weak_topics uses the 4.5 curve since the M-1 fix; a test pins the
  stale string absent.
- **F7 INFO** — confirmed, no code change: DESIGN.md still documents
  alerts as a non-goal, no answer/submit tools, in-memory sessions,
  one quiz bank, and no calendar feed (all in "What remains").

## Re-run results (all on the host, Python 3.13.15, after sheltering)

| Check | Result |
|---|---|
| Unit suite `python3 -m unittest discover -s tests` | **26/26 PASS** (0.289 s) — 20 original + 6 fix-round regressions |
| Proof `python3 proof/run_proof.py` | **PASS, exit 0** — all assertions; original real/fixture DB md5s unchanged (`07d860e4…`, `39c6af32…`, `f2809f87…`) |
| Fix probes `python3 fix_probes.py` | **89/89 PASS, 0 FAIL, 0 OBS, exit 0** — reviewer's 80-probe script with expectations updated to the fixed behaviour |
| Original reviewer probes, unchanged (paths re-pointed at the fixed tree) | **79/80 PASS** — the single FAIL is R10b, the check that pinned the old F1 bug (it asserted the Lipid cap for an unmapped deck; fixed build returns 2027-12-03). All 6 observations show fixed behaviour |
| Ground truth re-run (staged trees untouched) | FSRS `test_fsrs` **33/33**; exam-mode **23/23** |

Workspace writes were blocked again during this round (Disk quota
exceeded / EDQUOT on `mkdir ~/workspace/mcp-fix-20261117`), so work
was done in `/tmp/mcp-fix-20261117/` scratch and sheltered to the host
canonical dir (scp, md5-verified after copy). The workspace copy of
this report is owed if the fault clears.

## Re-review (second pass) — verdict: PASS

The delta was re-read cold (full `diff` pre-fix → post-fix: server,
study_data, tests, DESIGN, TEST-RESULTS) and checked finding by
finding against REVIEW.md, plus the independent probe runs above:

- F1: fix is the one line the reviewer prescribed; the cap-free path
  is the staged `Scheduler(exam_date=None)` (no-cap semantics verified
  in `fsrs_scheduler.py`: cap applies only when `exam_date is not
  None`). Mapped/Lipid caps provably intact. No other caller of
  `_scheduler_for_deck` exists.
- F2: `_strict_int` rejects every class the reviewer verified
  (3.9, `true`, `"3"`), plus integral floats; `None` still takes the
  documented defaults (duration 60, limit default). No call site
  passes a non-int legitimately (all callers are JSON ints or `None`).
- F3: validation runs before dispatch, so a bad call can no longer
  reach a method; messages name the actual field(s). The TypeError
  fallback message is accurate now.
- F4: the blocklist covers every key the reviewer named, plus the
  adjacent weak-topic internals; the sanitiser is recursive, so
  nested `weakest`/`today`/`nearest_exam` dicts are covered too. The
  only keys removed are internals — dates, counts, grades, and text
  survive (verified in the wire dumps).
- F5: seed derives from 8 fresh hex chars per session; explicit seeds
  still deterministic. No new import was needed (`uuid` was already
  imported), so the R14 stdlib-only check still passes.
- F6: stale string is gone from the file; the replacement comment is
  accurate (weak_topics is 4.5 since M-1).
- F7: DESIGN.md still states all five non-goals (grep-verified).
- No scope creep in the diff: no new tools, no new imports, no live
  paths, no "يا صديقي" in shipped code, no change to `quiz_bank.py`
  or `proof/run_proof.py`, no staged-tree file touched. The one
  judgment call — rejecting integral floats (3.0) as well as
  non-integral ones — is the strictest reading of "strict integer
  validation" and is documented in the code and the tests.

**Honest limitation on independence:** this agent is a depth-2
subagent and cannot spawn subagents, so the "independent reviewer"
role was executed as a separate cold second pass by the same agent
(fresh diff read + the reviewer's own probe scripts re-run, including
the unchanged original as a control) rather than by a second agent.
If the parent wants a truly separate reviewer, that is still owed —
but nothing in this pass found a defect that would change the verdict.

## What remains for deploy

- Deploy protocol + separate owner deploy order + quiet window;
  publish wave owns deploys. Wiring into Selena chat is separate
  integration work (not part of this build).
- Answer/submit tools + session-resume story, more quiz banks, real
  deck→exam-date/calendar feed, alerts channel — the documented
  follow-ups, in that order of user value (DESIGN.md "What remains").
- Re-verify against the staged trees at deploy time (they changed
  mid-build once already — suite + proof md5s above are the baseline).
