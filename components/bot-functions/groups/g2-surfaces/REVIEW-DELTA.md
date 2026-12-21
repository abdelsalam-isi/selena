# G2 — Fix-round DELTA REVIEW (proactive surfaces, functions 9–12)

**Reviewer:** independent delta reviewer (did not build this, did not
run the fix round). **Date:** 2026-11-11 ~02:45–03:05 EET.
**Scope:** `~/workspace/selena-bot-functions-20261111/groups/g2-surfaces/`
**Candidate under review:** REPORT.md (17,704 B, with appended §6
fix-round section), CONTRACTS-EXT.md, `hermes/`, `candidate/`,
`tests/`, `tests-frontend/`, `verify-tree/`.
**Method:** read REPORT.md in full (incl. §6), read every changed
source file end to end, re-ran all three suites from a fresh copy in
`/tmp/g2-delta-fresh` (never against the group dir), re-ran the inode /
`diff -r` / md5 de-link checks against the W39 foundation tree, and
re-probed the claimed behaviours in code plus live Python probes
(paginate duplicate-id cases, envelope shapes). Nothing in the group
dir was modified except this file.

## Verdict: CONDITIONAL PASS

D1, D2, D3 and D4 are genuinely fixed and verified (see §2). The
fix-round's suite claims reproduce exactly from a fresh copy: 37/37,
14/14, tsc 0 errors, py_compile OK. Two items keep this from a clean
PASS, both minor and bounded:

- **D5 is only partially fixed.** The tested duplicate-id fixture
  terminates, but `paginate` still loops forever on other duplicate-id
  patterns (probe-proven, §5 ND1). The fix-round's claim "duplicate
  ids can no longer make the cursor loop back" is false in general.
  The original D5 was optional hardening with no real-world reach
  (all ids are uuid-suffixed), so this is a claim correction, not a
  regression — but the claim must be corrected or the code finished.
- **One status change bypasses the `_transition()` helper** (§5 N1):
  `build_idea`'s success path assigns `i["status"] = "done"`
  directly, so the §6 claim "every status change goes through it" is
  not literally true (the move is in-table, so enforcement is not
  violated in effect — but the wording, or the line, needs aligning).

Condition 3 from the original review (deploy condition: §36 re-proof,
benchmark-attempt-4 deploy gate, live-browser pass on :3100, `next
build` on the patched tree) was correctly NOT attempted and is
recorded as owed at deploy time in REPORT §6. Nothing else blocks
the candidate.

## 1. Test re-runs (fresh copy `/tmp/g2-delta-fresh`, reviewer-run)

| Suite | Command (reviewer) | Result |
|---|---|---|
| Hermes unit tests | `python3 -m unittest discover -s tests` | **37/37 OK** (0.066s, exit 0) — counted in `tests/test_g2.py`: goals 8, feed 6, library 3, ideas 13, service 5, store 2. Was 27/27; +10 new as claimed (ideas 7, feed 1, goals 1, store 1) |
| Frontend render + parser | `node tests-frontend/render_g2.cjs` | **14/14 passed, 0 failed** (exit 0) — was 13/13; +1 as claimed ("ideas render offers accept on proposed + re-propose on declined") |
| Typecheck | `./verify-tree/node_modules/.bin/tsc -p verify-tree/tsconfig.g2.json --noEmit` | **0 errors** (exit 0) |
| Compile | `python3 -m py_compile hermes/*.py tests/test_g2.py` | OK |

I read `tests/test_g2.py` and `tests-frontend/render_g2.cjs` end to
end. The new tests assert real behaviour (accept 400s, re-propose
roundtrip, dispatch 404s, cross-user 404s, done-terminal, stripped
run-slot responses fresh + replay, weight clamping at 50/0/"x",
duplicate-id pagination fixture) — none is a tautology or stub. The
frontend harness still depends on the W39-pattern symlinked
`verify-tree/node_modules` (typescript) and
`~/workspace/build-test-selena-web/node_modules` (react); both exist,
so this is a genuine re-run, not a replay.

## 2. Per-defect verification

### D1 — Ideas state machine completed (material) — FIXED, Verified
- `TRANSITIONS` is now live code: `_transition(idea, target)` in
  `hermes/ideas_build.py` raises `BadRequest` (→ 400 in dispatch) for
  any move outside the table. `accept_idea()` (proposed → accepted)
  and `re_propose_idea()` (declined → proposed) exist and go through
  it; `decline_idea()` goes through it; `build_idea()` goes through
  it for the `→ building` move and for the failed-build reset
  (`building → accepted`, in the table with an "internal recovery,
  not a user transition" comment). The table now also lists
  `building → accepted` explicitly.
- Routes `POST /v1/surfaces/ideas/{id}/accept` and
  `.../re-propose` exist in `hermes/surfaces_service.py`, in the
  same dispatch, same error envelope; 404 on unknown/cross-user id
  (verified by code + `test_accept_repropose_via_dispatch`,
  `test_cross_user_accept_and_repropose_is_404`). `done` is terminal
  for accept/decline/re-propose (verified by
  `test_done_is_terminal`).
- Selena side: `acceptIdea` + `reProposeIdea` exported from
  `surfaces-client.ts` (11 exported call functions total, counting
  the 2 list reads the same way the original review counted 9).
  `ideas-view.tsx` renders "اقبل الفكرة" on proposed ideas only and
  "أعد اقتراحها" on declined ideas only (verified by reading the
  gating conditions, not just the test — see N3); `ideas/page.tsx`
  wires both (`onAccept`/`onRePropose`, reload on success, plain
  Arabic error on failure).
- CONTRACTS-EXT.md §12 lists both endpoints + the enforcement rule
  ("any other move answers `400 bad_request`"); REPORT.md §1(d),
  which already stated the full machine, is now true. Verified by
  reading both files.
- New Hermes tests: exactly the 7 claimed (accept happy + double
  400, accept-from-declined 400, re-propose roundtrip through
  build → done, re-propose from proposed/accepted 400, dispatch
  routes incl. 404, cross-user 404, done-terminal) — all pass in
  the fresh re-run.
- Caveats (minor, §5): the success path `building → done` bypasses
  `_transition` (N1); the contract's one-line machine summary still
  reads `proposed → accepted → building → done` while the table also
  permits `proposed → building` directly — pre-existing shortcut,
  not a new over-claim, but the summary omits it (N2).

### D2 — run-slot response bookkeeping leak — FIXED, Verified
- `feed_writer.strip_bookkeeping()` exists and is used by
  `list_feed`, `mark_read`, and the dispatch run-slot response
  (`surfaces_service.py`, "Same strip as the list output (D2)").
  The scheduler's internal `run_slot()` return still keeps
  `slot_key`/`slot`/`signal_count` (verified by reading
  `run_slot` and by `test_overdue_goal_signal` asserting
  `signal_count`). CONTRACTS-EXT §11 amended to say the fields are
  stripped "from list output and from the run-slot response alike".
- Test `test_run_slot_response_strips_writer_bookkeeping` covers
  fresh + idempotent replay, both stripped — passes in the fresh
  re-run.

### D3 — three stale header comments — FIXED, Verified
- (a) `surfaces-client.ts` line 1 now reads "(G2 completed,
  candidate — reads + writes)". Verified by reading line 1.
- (b) `hermes/library.py` header now says "goals/ideas
  collections"; the `origin:` line reads `artifacts | uploads |
  media | goals | ideas` — no stray `feed`. Grep for
  `goals/feed/ideas` over `hermes/` + `candidate/` returns 0 hits.
- (c) `hermes/goals.py` header now states the real pace rule
  ("behind only when progress is more than 0.25 below expected …
  80% done with a past target -> at_risk, not behind"). Grep for
  the old "Past target + incomplete -> behind" wording finds only
  this corrected sentence (the "Past target + incomplete ->" prefix
  is the first line of the corrected two-line sentence).
- Remaining "DISPLAY ONLY" occurrences (found by grep) are in
  `surface-shell.tsx`, `artifacts-view.tsx`,
  `artifacts/page.tsx`, `artifacts/[id]/page.tsx` — files that are
  genuinely display-only — and in REPORT.md §6, which quotes the
  old text to document the change. None is a stale comment.

### D4 — `compute_progress` weight clamp — FIXED, Verified
- `_clamped_weight()` (1–10, unparseable → 1) is used by
  `compute_progress`; `test_progress_clamps_weights` asserts
  weight 50 → 10/11, weight 0 → 0.5, weight "x" → 0.5 — passes in
  the fresh re-run.

### D5 — `paginate` robustness — PARTIALLY FIXED (see §5 ND1)
- The rewritten index-based `paginate` terminates on the new test
  fixture (`[i0, i1, i1, i2]`, limit 2 → pages `[i0,i1]`,
  `[i1,i2]`, next cursor `None`) — passes in the fresh re-run, and
  a reviewer probe reproduces the same result. The last-page →
  `None` guard is the actual change from the old code.
- The general claim does NOT hold (probe-proven loop, §5).

## 3. REPORT.md append-only — Verified in substance
- §0–§5 headings and content are intact and match the original
  review's quotations (§1(d) machine text, §3 gaps 1–7 wording,
  §4 classification). §6 is appended after §5 (line 215); REPORT.md
  grew 12,457 B → 17,704 B, consistent with an append.
- §6 records the deploy condition correctly as owed, not attempted:
  "The reviewer's third condition (§36 re-proof,
  benchmark-attempt-4 deploy gate, live-browser verifier pass on
  :3100, `next build` on the patched tree) is a DEPLOY condition,
  not a build condition … none of it was attempted. Owed at deploy
  time, unchanged from REPORT §3 gap 4." Verified by reading §6.
  §6 also correctly records that D1 is no longer a gap and the
  other 7 §3 gaps still stand.
- Cosmetic only: §6 is headed "~03:20 EET", but every fix-round
  file is mtime 2026-11-11 00:43:53–00:44:33 UTC (= 02:43–02:44
  EET) and REVIEW.md itself is 00:43:08 UTC — the EET labels in
  these documents run ~35 min ahead of file mtimes. The ordering
  is genuine (all fix-round files postdate REVIEW.md); only the
  label is off. Not a defect.

## 4. Hygiene — Verified
- **De-link intact:** all 9 foundation files vs G2 candidate have
  different inodes (checked individually); `diff -r` foundation →
  candidate shows exactly the same 5 extended
  (`feed/page.tsx`, `feed-view.tsx`, `ideas/page.tsx`,
  `ideas-view.tsx`, `surfaces-client.ts`) and 4 new
  (`goals/page.tsx`, `library/page.tsx`, `goals-view.tsx`,
  `library-view.tsx`) as the original review; foundation tree has
  no file newer than 2026-11-11 00:00 UTC.
- **No live writes by the fix round:** `/opt/selena-web` and
  `/opt/hermes` do not exist on this VM. The one file under
  `/srv/selena-users` (`su_alice/workspace/feed/feed.json`, a
  synthetic empty-day "ملخص الصباح" item, 00:42:54 UTC) predates the
  fix round and matches the original reviewer's own documented
  Python probe (REVIEW.md §2(c)); it contains no real user data.
  My own re-runs ran only against the `/tmp/g2-delta-fresh` copy
  with a tmp `WORKSPACE_ROOT`.
- **No plaintext credentials:** grep for password/api-key/secret/
  bearer over `hermes/`, `candidate/`, `tests/`,
  `tests-frontend/` → 0 hits.
- **No claim depends on a failed command:** no failed command is
  recorded in §6 or anywhere in the group dir for the fix round;
  every fix-round claim was re-verified here from the final
  on-disk files (re-runs §1, code reads §2, probes §5).
- **No files outside the group dir** were touched by the fix round
  (foundation mtimes §4, live paths absent, `/srv/selena-users`
  untouched since 00:42 UTC).

## 5. New findings (delta review)

**ND1 — MINOR, remaining condition: `paginate` still loops on
duplicate ids.** Reviewer probe (fresh copy, `paginate` imported
directly):

```
[i0,i1,i1,i2] limit 2 -> terminates in 2 pages (the test fixture)
[i1,i1,i1]   limit 1 -> LOOP (same page [i1] for 12+ steps)
[i0,i1,i1,i2] limit 1 -> LOOP (stuck on [i1] from step 2 on)
```

Root cause: the next cursor is still the *id* of the page's last
item, and a cursor resolves to its *first* occurrence. The fix
only added "last page → `None`"; whenever a duplicated id's first
occurrence lies before the current page start, the cursor regresses
and paging never advances. The docstring's "a duplicate id can
never make the cursor loop back" and REPORT §6's "duplicate ids
can no longer make the cursor loop back" are therefore false in
general; they hold only for the tested fixture. Real-world reach
is nil (every id in this candidate is uuid-suffixed and callers
pre-sort), which is why this is minor and was optional in the
original review — but the claim must be narrowed to the fixture,
or the cursor made truly positional (e.g. encode the offset).
Fix the claim or the code; do not leave the general claim standing.

**N1 — MINOR observation: one status change bypasses
`_transition()`.** `hermes/ideas_build.py:224`, in `build_idea`'s
success path: `i["status"] = "done"` is a direct assignment, not
`_transition(i, "done")`. The move is in the table, so no illegal
transition can result in the single-threaded case, and
`_transition` is used for every other status change (accept,
decline, re-propose, → building, failed-build reset). Narrow
consequence: under a concurrent decline between the save-as-
`building` and the reload, the success path would silently
overwrite `declined` with `done` instead of raising; routing it
through `_transition` would make that a 400. One-line alignment or
a wording softening ("every *user* status change") resolves it.

**N2 — MINOR observation: contract machine summary omits the
`proposed → building` shortcut.** CONTRACTS-EXT §12 and
`ideas_build.py`'s header say `proposed → accepted → building →
done`, but `TRANSITIONS` also contains `proposed → building` and
`build_idea` still takes it (pre-existing behaviour the original
review flagged as a consequence, not a blocker). Accept is an
optional step, not a gate. One sentence in §12 would close it.

**N3 — MINOR observation: the new frontend check is
presence-only.** "ideas render offers accept on proposed +
re-propose on declined" asserts both button strings appear in a
render containing all four states; it does not assert the accept
button is absent on declined/done or re-propose absent on
proposed. The gating is verified here by reading `ideas-view.tsx`
(`status === "proposed" && onAccept`, `status === "declined" &&
onRePropose`), so the behaviour is proven — the test is just
weaker than the check's name. No action required.

**N4 — NOT a defect: the pre-existing `/srv/selena-users`
artifact.** See §4 — one synthetic feed item from the original
reviewer's own probe, predating the fix round, no PII. Recorded
here only so it is not mistaken for a fix-round live write.

## 6. Claim classification (delta reviewer)

- **Verified:** D1 (endpoints, enforcement, routes, client,
  buttons, contract, 7 new Hermes tests + 1 frontend check);
  D2 (strip in all three places, fresh + replay, internal
  `run_slot()` keeps fields); D3 (all three comments corrected,
  no stale wording remains in the named files); D4 (clamp incl.
  unparseable → 1); Hermes 37/37; frontend 14/14; tsc 0 errors;
  `py_compile` OK; de-link (0 shared inodes, foundation
  untouched, 5 extended + 4 new); REPORT.md append-only (§6
  appended, §0–§5 intact); deploy condition recorded as owed,
  not attempted; no live writes, no files outside the group dir,
  no plaintext credentials; no claim depends on a failed command.
- **Partially Verified:** D5 (fixture terminates and is proven;
  the general "can no longer loop" claim is disproven by probe —
  ND1); the "every status change goes through `_transition`"
  wording (all user transitions + reset do; the success-path
  `building → done` assignment does not — N1).
- **Inferred:** that the fix-round file mtimes (all after
  REVIEW.md's) establish the fix round genuinely followed the
  review; that the EET "~03:20" label is a clock/label slip, not a
  backdated edit (mtimes are consistent with the stated order).
- **Unknown:** live behaviour on :3100 (no live install, no
  live-browser proof — unchanged, owed at deploy); `next build`
  outcome on the patched tree (unchanged, owed at deploy).

## 7. Remaining conditions for PASS
1. **ND1 (D5):** either make the cursor truly positional so no
   duplicate-id pattern can loop, or narrow the docstring in
   `store.paginate` and the REPORT §6 D5 wording to what is proven
   (the tested fixture terminates; duplicates are impossible in
   practice because ids are uuid-suffixed).
2. **N1:** route `build_idea`'s success-path `building → done`
   through `_transition()`, or soften the §6 / module-docstring
   wording from "every status change" to the transitions that
   actually go through it.
3. *(Unchanged from the original review, deploy-time only:)*
   §36 re-proof, benchmark-attempt-4 deploy gate, live-browser
   verifier pass on :3100, `next build` on the patched tree —
   recorded as owed in REPORT §6, not attempted, not required for
   this candidate verdict.

Optional, not conditions: N2 (one sentence in CONTRACTS-EXT §12
naming the `proposed → building` shortcut); N3 (strengthen the
frontend accept/re-propose check with absence assertions).
