# G2 — Fix-round-2 DELTA RE-REVIEW (proactive surfaces, functions 9–12)

**Reviewer:** independent delta re-reviewer (did not build this, did not
run fix round 1 or fix round 2). **Date:** 2026-11-11 ~04:50 EET
(02:50 UTC).
**Scope:** `~/workspace/selena-bot-functions-20261111/groups/g2-surfaces/`
**Candidate under review:** REPORT.md (22,644 B, with appended §6 and
§7 fix-round sections), CONTRACTS-EXT.md, `hermes/`, `candidate/`,
`tests/`, `tests-frontend/`, `verify-tree/`.
**Method:** read REVIEW-DELTA.md (first delta review — authority on what
was Verified vs left open: ND1 + N1), REPORT.md in full (incl. §6 and
§7), and REVIEW.md for context; read `hermes/store.py`,
`hermes/ideas_build.py`, and `tests/test_g2.py` end to end; re-ran all
suites from a FRESH COPY in `~/workspace/.tmp-g2-delta2` (never against
the group dir — `/tmp` was 99% full, 7.3 MB free, so the workspace
scratch dir was used instead, per the task instruction; the scratch
copy was removed after the runs); re-ran the first delta reviewer's
exact probe patterns myself plus extra duplicate patterns, legacy /
malformed cursor cases, and a concurrent-decline probe; re-ran the
inode / `diff -rq` / md5 de-link checks against the W39 foundation
tree `muse-replication-program-20261110/parallel/surfaces/candidate`;
verified D1–D4 had not regressed and that no candidate file outside
the four named in this round had changed. Nothing in the group dir
was modified except this file.

## Verdict: PASS (clean)

Both remaining items from the first delta review are genuinely fixed
and verified from a fresh copy:

- **ND1 — FIXED, Verified.** `paginate`'s cursor is now truly
  positional (`off:<index>` via `_encode_cursor` / `_decode_cursor`);
  the next cursor is always `start + len(page)`, the start index only
  ever increases, and no duplicate-id pattern can loop back. The
  first delta reviewer's exact probe patterns terminate with the
  exact expected pages and `next_cursor None` (re-run by me, §5).
  The §7 claim is now true in general, not just for the tested
  fixture.
- **N1 — FIXED, Verified.** `build_idea`'s success path now calls
  `_transition(i, "done")`; the "every status change goes through
  it" wording is now literally true within the module (the only
  direct `["status"] =` assignment left in `ideas_build.py` is
  inside `_transition` itself). A concurrent decline mid-build
  raises `BadRequest` (→ 400) and the idea stays `declined`
  (re-proven by me, §5).

D1–D4 are untouched and unregressed (§2). The suite claims reproduce
exactly from my fresh re-run: **40/40 Hermes, 14/14 frontend, tsc 0
errors, py_compile OK** (§1). No new defect found that blocks the
candidate; two trivial observations (O1, O2, §5) are recorded as
optional hardening, not conditions. Deploy condition 3 (§36 re-proof,
benchmark-attempt-4 deploy gate, live-browser pass on :3100,
`next build`) was correctly NOT attempted and is recorded as owed in
REPORT §7 — a deploy-time condition, unchanged, not required for this
candidate verdict. Per the task brief, this makes G2 the second group
to reach clean PASS.

## 1. Test re-runs (fresh copy `~/workspace/.tmp-g2-delta2`, reviewer-run)

| Suite | Command (reviewer) | Result |
|---|---|---|
| Hermes unit tests | `python3 -m unittest discover -s tests` | **40/40 OK** (0.13–0.19s, exit 0) — counted in `tests/test_g2.py`: goals 8, feed 6, library 3, ideas 14, service 5, store 4. Was 37/37; +3 exactly as claimed (store 2, ideas 1) |
| Frontend render + parser | `node tests-frontend/render_g2.cjs` | **14/14 passed, 0 failed** (exit 0) — unchanged, as claimed (no frontend change) |
| Typecheck | `./verify-tree/node_modules/.bin/tsc -p verify-tree/tsconfig.g2.json --noEmit` | **0 errors** (exit 0) |
| Compile | `python3 -m py_compile hermes/*.py tests/test_g2.py` | OK |

The 3 new tests are real behaviour tests, not tautologies (read end
to end): `test_paginate_delta_probe_patterns` walks both delta
probe patterns with a 10-step guard and asserts termination +
`next_cursor is None`; `test_paginate_legacy_id_cursor_is_unknown`
asserts bare-id, `off:`, `off:x`, `off:-1`, `off:1.5`, and `off:99`
all yield an empty page; `test_concurrent_decline_blocks_done` uses
a builder that declines mid-build and asserts `BadRequest` + status
stays `declined`. The two updated tests assert the new encoding
(`test_paginate`: `nxt == "off:2"`; `test_paginate_duplicate_ids`:
`off:2` round-trip, same fixture pages, `None` at the end). The
frontend harness still depends on the symlinked
`verify-tree/node_modules` (typescript) and
`~/workspace/build-test-selena-web/node_modules` (react); both exist,
so this is a genuine re-run. Note: the fresh copy was made in the
workspace, not `/tmp`, because `/tmp` was 99% full (512 M tmpfs,
7.3 MB free at re-run time) — I deleted no other agent's `/tmp` dir.

## 2. Per-item verification

### ND1 — `paginate` cursor truly positional — FIXED, Verified
- `hermes/store.py`: new `_encode_cursor(start)` → `f"off:{start}"`
  and `_decode_cursor(cursor)` → `int` offset or `None` for anything
  not of that shape (non-string, wrong prefix, unparseable int,
  negative). `paginate` slices `items[start:start+limit]` and sets
  the next cursor to `start + len(page)` iff a further page exists,
  else `None`. Unknown cursor → `start = len(items)` → empty page,
  exactly as an unknown id did before. The module docstring now
  states the offset contract correctly ("duplicate ids can never
  make the cursor loop back — an offset cannot regress to an
  earlier occurrence of the same id, whatever the duplicate
  pattern").
- The general claim now holds by construction, not by fixture: the
  next cursor is arithmetic on the start index, never a lookup by
  id, so there is no id-dependent path that can regress. My probes
  (§5) confirm it on the reviewer's patterns and on extra patterns
  (all-same ×5 at limits 2 and 3, triple duplicate at limit 2,
  single item, empty list), with strictly increasing offsets.
- Unknown cursors: bare ids (`"i1"`, `"i0"`), malformed tokens
  (`"off:"`, `"off:x"`, `"off:1.5"`, `"OFF:1"`, non-string `123`),
  negative (`"off:-1"`), out-of-range (`"off:99"`, `"off:3"` on a
  3-item list) all yield `([], None)` in my probe — matching the
  §7 claim and the new test. One leniency, recorded as observation
  O1 (§5): `"off: 1"` and `"off:+1"` decode successfully (Python
  `int()` tolerates whitespace/sign) and resume paging rather than
  yielding an empty page.
- Client / contract / dispatch: no change needed, confirmed.
  `surfaces_service.py` `_page()` passes the raw `cursor` query
  param straight into `paginate` and returns `next_cursor` straight
  out (no parsing, no `off:` handling anywhere in the service).
  `candidate/src/lib/selena/surfaces-client.ts` treats the cursor
  as opaque: `next_cursor: string | null`, `asStringOrNull(raw.next_cursor)`,
  `if (opts.cursor) params.set("cursor", opts.cursor)` — pass-through
  only; grep for `off:` in the client returns 0 hits. No candidate
  file outside the round-2 set was touched for this (§4).
- §6's D5 wording ("duplicate ids can no longer make the cursor
  loop back") was left as written, as §7 says — verified present in
  §6 (lines ~281–286), including its now-superseded clause "a
  duplicate id as cursor resolves to its first occurrence". §7
  explicitly supersedes that wording and records the code fix, so
  the stale §6 clause is a known superseded line under append-only,
  not a defect. The `store.py` docstring itself was updated to the
  correct contract.

### N1 — `building → done` through `_transition` — FIXED, Verified
- `hermes/ideas_build.py`: the success path in `build_idea` now
  reads `_transition(i, "done")` (line 228) where the old line 224
  was `i["status"] = "done"`. Grep over the module: the only direct
  `["status"] =` assignment remaining is inside `_transition`
  itself (line 77). Every other status change already went through
  it (`→ building` line 209, failed-build reset `→ accepted` line
  218, accept 245, decline 255, re-propose 272). The module
  docstring and `_transition` docstring claim "every status change
  goes through `_transition()`" — now literally true for this
  module. (The `g["status"] = body["status"]` assignment in
  `goals.py:217` is a *goal* status write, outside the ideas module
  and outside the scope of the N1 wording; not a bypass.)
- Concurrent-decline behaviour re-proven by me (§5): a builder that
  declines mid-build → `build_idea` raises `BadRequest` ("idea
  cannot move from declined to done") and the idea stays
  `declined`. The dispatch layer maps `BadRequest` → 400 (verified
  by the existing dispatch tests, e.g. re-propose from accepted →
  400; the builder port is not injectable through dispatch, so the
  direct path is the only probe route for this race — the test does
  the same). Observation O2 (§5): the raise happens after the
  builder already ran, so a builder that persists an artifact
  before returning could leave an unlinked orphan artifact; the
  race is theoretical in-process (single-threaded builds; a decline
  needs a second writer between save-as-`building` and reload) and
  the test's builder writes nothing, so no orphan is observable.

### D1–D4 — untouched, unregressed — Verified
- D1: `accept_idea` / `re_propose_idea` still present and routed
  (`surfaces_service.py:123–125`, accept + re-propose POST routes);
  all 13 pre-round-2 ideas tests pass in the fresh re-run, plus the
  new concurrent-decline test (14 total). No D1 file changed in
  this round (see §4).
- D2: `feed_writer.strip_bookkeeping()` still defined and used by
  `list_feed`, `mark_read`, and the dispatch run-slot response
  (`surfaces_service.py:152`); `test_run_slot_response_strips_writer_bookkeeping`
  passes.
- D3: all three header corrections intact — `surfaces-client.ts`
  line 1 "(G2 completed, candidate — reads + writes)";
  `library.py` header "goals/ideas collections", `origin:` line
  `artifacts | uploads | media | goals | ideas` (no stray `feed`);
  `goals.py` header states the real pace rule (behind only when
  progress is > 0.25 below expected; 80% done past target →
  `at_risk`).
- D4: `_clamped_weight()` (1–10, unparseable → 1) still used by
  `compute_progress` (`goals.py:103–104`);
  `test_progress_clamps_weights` passes.

## 3. REPORT.md append-only — Verified
- REPORT.md is now 22,644 B (was 17,704 B at the first delta review;
  +4,940 B, consistent with one appended §7). Headings §0–§5 intact
  and in place (lines 17, 35, 144, 165, 193, 209); §6 intact with
  the one explicit cosmetic edit — heading now reads
  "~02:44 EET" (line 215) where the first delta review recorded
  "~03:20 EET" — matching the fix-round-1 file mtimes
  (00:43:53–00:44:33 UTC = 02:43–02:44 EET). §6's body is otherwise
  as the first delta review quoted it (D5 wording, re-run table at
  37/37, deploy condition at lines 296–301). §7 is appended after §6
  (line 306), headed "~02:48 EET", and records: the ND1 positional
  cursor fix with the supersession note for §6, the N1
  `_transition` fix, the 40/40 re-run table, the untouched items
  (D1–D4, N2, N3, the `/srv/selena-users` synthetic item), and the
  deploy condition as owed (§7 lines 373–378).
- §0–§5 content spot-checked against the first delta review's
  quotations (§1(d) machine text line 102; §3 gap 4 line 179) —
  unchanged.

## 4. Scope / hygiene — Verified
- **Only 4 source/report files changed in this round.** Files newer
  than REVIEW-DELTA.md (00:46:05 UTC), excluding `__pycache__`
  bytecode regenerated by test runs: `hermes/store.py`,
  `hermes/ideas_build.py`, `tests/test_g2.py` (all 00:46:50–00:46:53
  UTC), `REPORT.md` (00:47:00 UTC). No other candidate file moved:
  every other file in the group dir has mtime ≤ 00:44:33 UTC
  (fix round 1) or earlier — including `surfaces_service.py`,
  `feed_writer.py`, `goals.py`, `library.py`, all of `candidate/`,
  `CONTRACTS-EXT.md`, `tests-frontend/`, `verify-tree/`.
  (Note: the fix-round-2 report's de-link line is ambiguously
  worded — "no candidate file modified in this round (newest
  00:44:04 UTC, fix round 1)" sits next to a list of files changed
  in this round. Read correctly it means: no *candidate/* file was
  modified in this round — the newest candidate file is 00:44:04
  UTC, i.e. fix round 1. That reading is verified true here: the
  newest file under `candidate/` is `ideas/page.tsx` at 00:44:04
  UTC.)
- **De-link intact:** all 9 foundation files vs G2 candidate have
  different inodes (checked individually — e.g. surfaces-client.ts
  5231654 vs 5423109); `diff -rq` foundation → candidate shows
  exactly the same 5 extended (`feed/page.tsx`, `feed-view.tsx`,
  `ideas/page.tsx`, `ideas-view.tsx`, `surfaces-client.ts`) and 4
  new (`goals/page.tsx`, `library/page.tsx`, `goals-view.tsx`,
  `library-view.tsx`) as the original review; foundation tree has
  no file newer than 2026-11-10 23:23 UTC.
- **No live writes by fix round 2:** `/opt/selena-web` and
  `/opt/hermes` do not exist on this VM. The one file under
  `/srv/selena-users` (`su_alice/workspace/feed/feed.json`, 00:42
  UTC) predates both fix rounds and matches the original reviewer's
  own documented probe; `find /srv/selena-users -newer REVIEW.md`
  returns nothing. My own re-runs ran only against the workspace
  scratch copy with a tmp `WORKSPACE_ROOT`.
- **No plaintext credentials:** grep for password/api-key/secret/
  bearer over `hermes/`, `candidate/`, `tests/`,
  `tests-frontend/` → 0 hits.
- **No claim depends on a failed command:** no failed command is
  recorded in §7 or anywhere in the group dir for fix round 2;
  every fix-round-2 claim was re-verified here from the final
  on-disk files (re-runs §1, code reads §2, probes §5).
- **No files outside the group dir** were touched by fix round 2
  (foundation mtimes §4, live paths absent, `/srv/selena-users`
  untouched since 00:42 UTC). The reviewer's own scratch dir
  (`~/workspace/.tmp-g2-delta2`) was removed after the runs.

## 5. Independent probes (reviewer-run, fresh copy)

**ND1 — delta reviewer's exact patterns (limit 1, step guard 50):**

```
[i1,i1,i1]        limit 1 -> [[i1],[i1],[i1]]           TERMINATED, 3 steps, next_cursor None
[i0,i1,i1,i2]     limit 1 -> [[i0],[i1],[i1],[i2]]     TERMINATED, 4 steps, next_cursor None
```

Extra patterns (same probe, all terminated with `next_cursor None`):
`[x]×5` limit 2 → `[[x,x],[x,x],[x]]`; `[x]×5` limit 3 →
`[[x,x,x],[x,x]]`; `[a,b,b,b,c]` limit 2 → `[[a,b],[b,b],[c]]`;
single item → 1 page; empty list → `([], None)`. Offsets across a
walk are strictly increasing (`[1, 2, 3]` on `[i1]×4`, limit 1) —
no regression is possible by construction.

**Unknown cursors** (3-item list, limit 2 — all `([], None)`):
bare ids `"i1"`, `"i0"`; malformed `"off:"`, `"off:x"`, `"off:1.5"`,
`"OFF:1"`; non-string `123`; negative `"off:-1"`; out-of-range
`"off:99"`, `"off:3"` (exactly at end). `None`/`""` correctly start
at 0 (`off:2`).

**N1 — concurrent decline (direct probe):** builder declines the
idea mid-build → `BadRequest: idea cannot move from declined to
done`; status after = `declined`; no artifact persisted by the
test builder. Dispatch unknown-id build still 404 with the Arabic
not-found envelope.

**O1 — MINOR observation (not a condition):** `_decode_cursor`
accepts `"off: 1"` and `"off:+1"` (Python `int()` tolerates
whitespace and a leading `+`) — cursors the function never issued
that still resume paging instead of yielding an empty page. No
loop, no leak, no cross-user effect (the offset is positional
within the caller's own list, and the resumed offset is the one
the token names). The §7 "any cursor not issued → empty page"
statement is therefore not literally exhaustive for these two
spellings. Optional hardening: strict `^off:\d+$` match in
`_decode_cursor`. The existing test's malformed list does not
cover these spellings.

**O2 — MINOR observation (not a condition):** on the concurrent-
decline path the `BadRequest` is raised *after* the builder has
already run, so a builder that persists an artifact before
returning (as `DeterministicBuilder` does) would leave an
unlinked orphan artifact in the caller's artifacts collection
when the decline wins. In-process builds are single-threaded, so
the race needs a second writer between the save-as-`building`
and the reload to be real; the test's builder writes nothing, so
no orphan is observable. Optional: delete or link the artifact
on this path. Not required for PASS — the N1 requirement (raise
400, keep `declined`) is met.

## 6. Breaking-change judgement — ACCEPTABLE, not a condition
The cursor encoding change is a breaking change for any client
holding a pre-fix cursor: a bare id now yields an empty page
instead of resuming. I agree with the implementer that this is
acceptable, for three reasons: (1) the candidate was never live —
no deployed client can hold a pre-fix cursor, since the old
encoding only ever existed in this group dir; (2) the cursor is
documented as opaque to the client (CONTRACTS-EXT / client type
`string | null`, pass-through only), so no client contract is
violated; (3) the failure mode for a hypothetical holder is
benign — an empty first page, after which a fresh list restarts
from the beginning; no data is lost, exposed, or corrupted. Worth
one line of confirmation at deploy time (that no pre-fix cursor
can exist in any live store), recorded here as a deploy-time note,
not a condition on this candidate.

## 7. Deploy condition 3 — correctly NOT attempted, recorded as owed
REPORT §7 (lines 373–378) records the delta reviewer's condition 3
(§36 re-proof, benchmark-attempt-4 deploy gate, live-browser
verifier pass on :3100, `next build` on the patched tree) as a
DEPLOY condition, not attempted, owed at deploy time, unchanged
from REPORT §3 gap 4 and §6. Verified by reading §7. Nothing in
this round attempted a live install, restart, or browser pass.

## 8. Claim classification (delta re-reviewer)
- **Verified:** ND1 (positional `off:<index>` cursor, `_encode_cursor` /
  `_decode_cursor`, next cursor always `start + len(page)`, exact
  probe patterns terminate with `next_cursor None`, unknown-cursor
  → empty page for bare id / malformed / negative / out-of-range,
  client/dispatch/contract unchanged — pass-through confirmed);
  N1 (`_transition(i, "done")` on the success path, "every status
  change goes through it" literally true in the module,
  concurrent-decline → `BadRequest` + stays `declined`); the 3 new
  tests + 2 updated tests (real behaviour, all pass); Hermes 40/40;
  frontend 14/14; tsc 0 errors; `py_compile` OK; D1–D4 unregressed;
  scope (only `hermes/store.py`, `hermes/ideas_build.py`,
  `tests/test_g2.py`, `REPORT.md` changed in this round);
  REPORT.md append-only (§7 appended, §6 heading cosmetic edit
  ~03:20 → ~02:44 EET as claimed); de-link (0 shared inodes,
  foundation untouched, 5 extended + 4 new); deploy condition 3
  recorded as owed, not attempted; no live writes, no files outside
  the group dir, no plaintext credentials; no claim depends on a
  failed command.
- **Partially Verified:** none. (Both fix-round-2 claims are fully
  verified; O1/O2 are observations about edge spellings and a
  theoretical race, not partial verifications of the claims.)
- **Inferred:** that the fix-round-2 file mtimes (all after
  REVIEW-DELTA.md's 00:46:05 UTC, in the 00:46:50–00:47:00 UTC
  window) establish the fix round genuinely followed the delta
  review; that §0–§5 are byte-unchanged (no prior REPORT.md copy
  survives to diff against — headings, quoted passages, and sizes
  are consistent with an append, and §6 matches the first delta
  review's quotations).
- **Unknown:** live behaviour on :3100 (no live install, no
  live-browser proof — unchanged, owed at deploy); `next build`
  outcome on the patched tree (unchanged, owed at deploy).

## 9. Remaining conditions for PASS
None. The two conditions from the first delta review (ND1, N1) are
closed. Optional, not conditions: O1 (strict `^off:\d+$` cursor
match), O2 (orphan-artifact cleanup on the concurrent-decline
path), N2 (one sentence in CONTRACTS-EXT §12 naming the
`proposed → building` shortcut) and N3 (strengthen the frontend
accept/re-propose check with absence assertions) — both carried
over unchanged from the first delta review.
Unchanged deploy-time condition (not required for this verdict):
§36 re-proof, benchmark-attempt-4 deploy gate, live-browser verifier
pass on :3100, `next build` on the patched tree — recorded as owed
in REPORT §7.
