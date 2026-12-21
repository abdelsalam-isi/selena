# G2 — Proactive surfaces completion (functions 9, 10, 11, 12): REPORT

**Group:** G2, Selena bot functions program. **Date:** 2026-11-11 ~02:38–03:00 EET.
**Status: CANDIDATE ONLY — built, tested, NOT deployed, NOT live.**
No live writes, no deploys, no restarts, no service stops were made.
The deploy ban stands (no intelligence deploy before benchmark
attempt 4). This report presents evidence for the independent reviewer;
it does **not** claim PASS.

**Owner order 2026-11-11 ~02:36 EET** ("implement the full Muse
functions list") ANSWERS the earlier "owner build-or-not decision per
surface still owed" (W39 CONTRACTS.md, MAPPING.md rows 9–10): build
it. That decision is recorded in the code headers and in
CONTRACTS-EXT.md §1. The §36 isolation gate and the deploy ban still
hold for any live install.

## 0. Base handling (Verified)

- W39 candidate copied with plain `cp -r` into
  `groups/g2-surfaces/candidate/` (9 files). Hardlink scan: **0 shared
  inodes** with the foundation tree; `diff -r` confirmed the copy was
  byte-identical before extension.
- Foundation untouched: 0 files under
  `parallel/surfaces/candidate/` are newer than MAPPING.md.
- Of the 9 original files, 3 are byte-identical still
  (`artifacts/page.tsx`, `artifacts/[id]/page.tsx`,
  `artifacts-view.tsx`, `surface-shell.tsx` — 4 files); `feed/page.tsx`,
  `feed-view.tsx`, `ideas/page.tsx`, `ideas-view.tsx`,
  `surfaces-client.ts` were EXTENDED only (header note + new
  functionality); 4 files are NEW (goals/library pages + views).
- The task store / scheduler (function 6) was NOT rebuilt: the feed
  writer exposes `run_slot()` + cron lines for the existing scheduler
  to call.

## 1. What was built

Group dir: `~/workspace/selena-bot-functions-20261111/groups/g2-surfaces/`

### (a) Function 11 — Goals, built from scratch (MISSING → candidate)

Selena's OWN model — the Muse-app `user_goal.*` tools are this
deployment's, not Selena's, and were NOT copied (Verified: no Muse-app
code referenced anywhere in the group dir).

- `hermes/goals.py` (10,584 B) — data model + progress engine:
  Goal → Milestones (weighted, dated) → CheckIns. Progress =
  Σ weight(done)/Σ weight(all); no milestones → status-derived.
  Pace vs `target_date` (on_track / at_risk / behind / unknown, with
  the −0.10 / −0.25 thresholds). CRUD + check-in (optionally marks one
  milestone done; a check-in never invents progress). Validation:
  titles ≤ 200 chars, notes ≤ 1000, weights clamped 1–10.
- Selena surface: `candidate/src/components/selena/surfaces/goals-view.tsx`
  (progress bar + Arabic pace label + milestone "تمت" buttons +
  check-in form) and `candidate/src/app/selena/goals/page.tsx`
  (list + create form + check-in wiring).
- Research by meaning (AGENTS.md habit): goal trackers that survive
  split goals into high-frequency check-ins vs low-frequency strategic
  goals and break every goal into dated milestones — a bare percentage
  tells the user nothing about pace. Sources: 2026 goal-tracker design
  (habits vs strategic goals), Stackby Goals Tracker + Milestones
  tables, ByDesign AI-built plans (goal page, tasks, deadlines).
  No vendor has a standard goals wire format; the model is Selena's own.
  (Partially Verified — web sources, not a standard.)

### (b) Function 12 — Library, built from scratch (MISSING → candidate)

- `hermes/library.py` (6,149 B) — per-user collection INDEX (not a file
  store): scans the caller's own `artifacts/`, `uploads/`, `media/`
  dirs + goals/ideas collections (as `kind: "note"` entries). Files are
  never moved/copied; `content_url` stays null until the serving layer
  fills it. Substring search over title/tags + kind filter; 500-entry
  cap; symlink escape refused (proven by test).
- Selena surface: `candidate/src/components/selena/surfaces/library-view.tsx`
  (search box + kind filter chips) and
  `candidate/src/app/selena/library/page.tsx` (debounced search).

### (c) Function 9 — Feed writer (W39 display-only → completed)

- `hermes/feed_writer.py` (9,307 B) — scheduled generation:
  deterministic digest FIRST (signals only from the caller's own
  workspace: goals due/overdue, milestones due ≤ 2 days, newest
  artifacts, proposed ideas), LLM curation as a replaceable port
  defaulting to identity (may only rank/trim, never invent items).
  Slots: `morning` digest 06:00, `evening` summary 18:00, `weekly`
  digest Monday 06:00 UTC; idempotent per (slot, UTC date) — a second
  run returns the existing item, never a duplicate. Exposes `run_slot()`
  + cron lines for the function-6 scheduler; no new daemon, no polling.
  Plus `POST /v1/surfaces/feed/{id}/read` (mark-read) and
  `POST /v1/surfaces/feed/run-slot` (scheduler entry).
- Selena: `feed-view.tsx` gained a "تمت قراءته" button on unread items;
  `feed/page.tsx` wires it (in-place update, silent on failure).
- Research by meaning: shippable personal agents do it in two separate
  parts — a deterministic digest that never mutates anything (always
  works even if the LLM is off) + an opt-in LLM worker. Sources:
  Personal Task Assistant daily ritual, GitHub Digest system
  (scrape → LLM curate → deliver), Daily Digest Agent (cron + agent).
  (Partially Verified — web sources.)

### (d) Function 10 — Ideas build endpoint (W39 reserved spec → built)

- `hermes/ideas_build.py` (8,755 B) — `POST /v1/surfaces/ideas/{id}/build`:
  state machine proposed → accepted → building → done;
  proposed/accepted → declined; declined → proposed (re-propose only);
  done terminal. Re-POST on building/done replays current state
  (idempotent — never a second build/artifact). Failed build resets to
  `accepted` (never stranded in `building`). `DeterministicBuilder`
  (default, testable) writes a markdown plan artifact into the caller's
  artifacts collection, linked via `built_artifact_id` (renderable by
  the existing W39 artifact view). `FrontAgentBuilder` raises
  `NotImplementedError` rather than faking a live spawn.
- **Approval gate, fail-closed:** the default approval hook DENIES
  (`403 approval_required`) until the Sentinel approval channel (W23)
  is wired in. The client offers the button; Hermes decides. Proven by
  test: denied build spends no work and changes no state.
- Selena: `ideas-view.tsx` gained an "ابنِ هذه الفكرة" button on
  proposed/accepted ideas (building state + Arabic approval error);
  `ideas/page.tsx` wires it and reloads so the artifact link appears.

### Shared Hermes layer

- `hermes/store.py` (5,776 B) — per-user JSON collections under
  `/srv/selena-users/su_<caller>/workspace/{goals,feed,ideas,artifacts}/`,
  atomic tmp+rename writes, realpath jail, cross-user/out-of-root →
  `404 not_found` (never confirmed), limit clamp 1–100, cursor paging.
- `hermes/surfaces_service.py` (6,682 B) — `platform.call`
  dispatcher for `service: "surfaces"`: W39 read endpoints implemented
  against the same collections + all G2 writes. Quota gate hook:
  `QuotaDenied` → 429, fail-closed.
- `CONTRACTS-EXT.md` (7,102 B) — v1.1 additions (§9 Goals, §10 Library,
  §11 Feed writer, §12 Ideas build, §13 versioning). No W39 field
  changed shape; a W39-only client keeps working.

### Selena client

- `candidate/src/lib/selena/surfaces-client.ts` — added Goal/Library
  types + strict parsers (a malformed milestone/check-in rejects the
  whole goal — fixed after a test caught silent dropping), and
  `buildIdea`, `declineIdea`, `markFeedRead`, `listGoals`,
  `createGoal`, `updateGoal`, `checkInGoal`, `deleteGoal`,
  `listLibrary`. All writes go through the existing `platform.call`
  channel; no new route handler, no DB, no backend logic in the web
  tree (Selena frontend-only; Hermes backend).

## 2. Tests run + results (evidence, not a PASS claim)

| Suite | Command | Result |
|---|---|---|
| Hermes unit tests | `python3 -m unittest discover -s tests` | **27/27 OK** (goals 7, feed 5, library 3, ideas 6, service 5, store 1) — incl. cross-user isolation (goals/ideas/library), symlink-escape refusal, idempotent feed slots + idea builds, failed-builder state reset, quota fail-closed 429, pagination + limit clamp |
| Frontend render + parser tests | `node tests-frontend/render_g2.cjs` | **13/13 passed** — parseGoal/parseLibraryEntry accept + reject (8/8 and 5/5 malformed), Goals/Library/Ideas/Feed views render with the new buttons/states, approval error in Arabic |
| Typecheck | `tsc -p verify-tree/tsconfig.g2.json --noEmit` | **0 errors** over all 13 candidate files + 2 stubs (W39's verify-tree pattern reused: symlinked `src` + `node_modules`, own stubs + tsconfig) |
| Compile | `python3 -m py_compile hermes/*.py tests/test_g2.py` | OK |

Two real bugs were caught and fixed during testing (evidence the
suites bite): (1) empty-day feed overwrote the slot title — now the
slot title stays and the summary carries "no news"; (2) client
`parseGoal` silently dropped malformed milestones — now strict.

**Not tested (named gaps, see §3):** no live-browser proof (no live
browser available to this subagent; nothing installed on :3100);
`next build` on a patched full tree was NOT run (W39 hit the same
EPERM wall; scoped `tsc --noEmit` is the strongest check done here);
no end-to-end test against a real Hermes instance (none exists for
these endpoints yet).

## 3. Named gaps / follow-ups for the parent

1. **Sentinel approval channel not wired:** idea builds deny by default
   (`403 approval_required`) until W23's channel is connected. The UI
   handles it in Arabic, but no idea can actually build live until then.
   The `DeterministicBuilder` is a plan artifact, not a live agent build.
2. **Live agent build not implemented:** `FrontAgentBuilder` raises
   `NotImplementedError` deliberately — needs function 5 (live subagent
   hiring) + §36 re-proof + Sentinel. Do not present the build button
   as "the agent builds it" until that lands.
3. **Feed scheduler wiring owed:** `run_slot()` + cron lines exist, but
   no scheduler job was created (function 6 candidate owns scheduling;
   installing a cron would be a live-adjacent change — not done here).
4. **No live proof:** everything above is candidate-only. Live install
   needs the §36 re-proof + benchmark-attempt-4 deploy gate + a live
   browser verifier pass on :3100 (Goals/Library pages, Ideas build
   button, Feed mark-read).
5. **Goals have no AI plan generation:** ByDesign-style "AI builds the
   plan from a goal" is not built — milestones are user/agent-supplied.
   A plan-generation step would be a new Hermes capability, not a
   surface change.
6. **Library `content_url` is null by design** until the Hermes serving
   layer fills it for already-served paths; the Library page therefore
   lists but does not yet download files. Download wiring is a Hermes
   follow-up, not a new Selena route.
7. **Light-theme support unproven** (inherited from W39 shell — same
   dark-first tokens; W39 §2.7 note still applies).

## 4. Claim classification

- **Verified:** W39 copy de-linked (0 shared inodes) + foundation
  untouched; Hermes 27/27; frontend 13/13; `tsc` 0 errors; Ideas build
  idempotency + approval denial + state reset; feed idempotency;
  cross-user 404s; symlink refusal; quota 429.
- **Partially Verified:** research findings (web sources, no standard
  for goals/feed wire formats); the claim that the W39 client shapes
  are preserved (verified by code + tests against the contract, not by
  a live Hermes).
- **Inferred:** that the function-6 scheduler can call `run_slot()` as
  specified (interface defined here; the scheduler candidate was not
  re-read in this task beyond MAPPING.md).
- **Unknown:** live behaviour on :3100 (no live install, no live
  browser proof); `next build` outcome on the patched tree.

## 5. Files (group dir)

- `hermes/{store,goals,library,feed_writer,ideas_build,surfaces_service}.py`, `hermes/__init__.py`
- `candidate/src/lib/selena/surfaces-client.ts` (extended)
- `candidate/src/components/selena/surfaces/{goals-view,library-view}.tsx` (new), `{feed-view,ideas-view}.tsx` (extended)
- `candidate/src/app/selena/{goals,library}/page.tsx` (new), `{feed,ideas}/page.tsx` (extended)
## 6. Fix round — reviewer CONDITIONAL PASS conditions (2026-11-11 ~02:44 EET)

Appended, not rewritten: §1–§5 above are the original report, unchanged.
The independent reviewer (REVIEW.md) gave CONDITIONAL PASS with one
material defect (D1) + minor defects (D2–D5). All five were fixed in
the group dir only; no live writes, no deploys, no restarts, no service
stops. This section is evidence for the delta reviewer; it does **not**
claim PASS — that is the delta reviewer's call.

### D1 — Ideas state machine completed (material) — FIXED by implementing
- `hermes/ideas_build.py`: `TRANSITIONS` is now enforced, not dead code.
  New single enforcement point `_transition(idea, target)` (raises 400
  for any move outside `TRANSITIONS`); every status change goes through
  it — accept, decline, re-propose, build, and the internal failed-build
  reset. `building → accepted` was added to the table for that reset
  (documented as internal recovery, not a user transition).
- New endpoints, wired in `hermes/surfaces_service.py` (same
  `platform.call` dispatch, same error envelope):
  `POST /v1/surfaces/ideas/{id}/accept` (proposed → accepted) and
  `POST /v1/surfaces/ideas/{id}/re-propose` (declined → proposed).
  Unknown/cross-user id → 404, never confirmed (§36). Invalid move →
  400. `done` is terminal (decline/accept/re-propose all 400).
- Selena side: `acceptIdea` + `reProposeIdea` in `surfaces-client.ts`
  (11 write functions now); `ideas-view.tsx` offers "اقبل الفكرة" on
  proposed ideas and "أعد اقتراحها" on declined ones; `ideas/page.tsx`
  wires both (reload on success, plain Arabic error on failure).
- `CONTRACTS-EXT.md` §12 table now lists both endpoints + the
  enforcement rule; §1(d) of this report — which already stated the
  full machine — is now true rather than over-claiming.
- Tests added (Hermes): accept happy path + double-accept 400,
  accept-from-declined 400, re-propose roundtrip (decline →
  re-propose → build → done), re-propose from proposed/accepted 400,
  both routes via dispatch incl. 404 on unknown id, cross-user
  accept/re-propose 404, done-is-terminal. Frontend: accept +
  re-propose buttons render on the right states; both functions
  exported.

### D2 — run-slot response leaked writer bookkeeping — FIXED
- `feed_writer.strip_bookkeeping()` added and used by `list_feed`,
  `mark_read`, and the dispatch run-slot response (the scheduler's
  internal `run_slot()` return still keeps `slot_key`/`slot`/
  `signal_count`; only the wire response is stripped — same shape as
  the list output, exactly W39 §2.3). `CONTRACTS-EXT.md` §11 amended
  to say so. Test: dispatch run-slot, fresh + idempotent replay,
  both stripped.

### D3 — three stale header comments — FIXED
- (a) `surfaces-client.ts` line 1: "(DISPLAY ONLY, candidate)" →
  "(G2 completed, candidate — reads + writes)".
- (b) `library.py` header: "goals/feed/ideas collections" →
  "goals/ideas collections" (code loads only goals + ideas); the
  `origin:` comment line also lost the stray `feed`.
- (c) `goals.py` header: "Past target + incomplete -> behind" →
  the real rule (behind only when progress is > 0.25 below expected;
  expected is 1.0 once the target has passed, so 80% done past target
  → `at_risk`, matching CONTRACTS-EXT §9.1 and the code).

### D4 — `compute_progress` weight clamp — FIXED
- New `_clamped_weight()` (1–10, same as creation) used by
  `compute_progress`; unparseable weights count as 1 instead of
  raising. Test with hand-built dicts (weight 50 → 10/11, weight 0 →
  0.5, weight "x" → 0.5).

### D5 — `paginate` robustness — FIXED (was optional, done)
- Rewritten index-based: the next cursor is computed from the page's
  POSITION, not by re-looking up its id, so duplicate ids can no
  longer make the cursor loop back (verified: old code returned "i1"
  again on the duplicate-id fixture; new code returns None and
  terminates). Docstring now states the contract: pages in the order
  given (callers pre-sort created_at desc), a duplicate id as cursor
  resolves to its first occurrence, unknown cursor → empty page.

### Re-runs (fresh copy `/tmp/g2-fix-fresh`, fix-round implementer)
| Suite | Command | Result |
|---|---|---|
| Hermes unit tests | `python3 -m unittest discover -s tests` | **37/37 OK** (was 27/27; +10 new: ideas 7, feed 1, goals 1, store 1) |
| Frontend render + parser | `node tests-frontend/render_g2.cjs` | **14/14 passed** (was 13/13; +1: accept/re-propose buttons) |
| Typecheck | `tsc -p verify-tree/tsconfig.g2.json --noEmit` | **0 errors** (exit 0) |
| Compile | `python3 -m py_compile hermes/*.py tests/test_g2.py` | OK |
| De-link | inode scan, all 9 foundation files vs candidate | **0 shared inodes**; foundation untouched (no file newer than the program MAPPING.md) |

### Deploy condition — NOT done here (recorded as owed, per task)
- The reviewer's third condition (§36 re-proof, benchmark-attempt-4
  deploy gate, live-browser verifier pass on :3100, `next build` on
  the patched tree) is a DEPLOY condition, not a build condition.
  This program is BUILD ONLY and the deploy ban stands: none of it
  was attempted. Owed at deploy time, unchanged from REPORT §3 gap 4.
- The fix round also did not change the named gaps except by
  resolution: D1 is no longer a gap (accept/re-propose are built);
  the other 7 gaps in §3 still stand as written.

## 7. Fix round 2 — delta-review remaining items ND1 + N1 (2026-11-11 ~02:48 EET)

Appended, not rewritten: §1–§6 above are the original report and the
fix-round-1 section, unchanged except the §6 heading timestamp
(corrected ~03:20 → ~02:44 EET, matching the fix-round-1 file mtimes
00:43:53–00:44:33 UTC; the delta reviewer flagged the ~35 min label
slip as cosmetic). The independent delta reviewer (REVIEW-DELTA.md)
gave CONDITIONAL PASS: D1–D4 Verified fixed, D5 partially fixed
(ND1), one status change bypassing `_transition` (N1). Both were
fixed in the group dir only; no live writes, no deploys, no restarts,
no service stops. This section is evidence for the delta re-reviewer;
it does **not** claim PASS — that is the re-reviewer's call.

### ND1 — `paginate` cursor is now truly positional (D5 finished)
- The fix-round-1 cursor was still an id, resolved to its first
  occurrence: the delta reviewer's probe proved `[i1,i1,i1]` limit 1
  and `[i0,i1,i1,i2]` limit 1 loop forever. §6's D5 wording
  ("duplicate ids can no longer make the cursor loop back") and the
  `store.py` docstring therefore stood as a general claim they did
  not support. §6 is left as written (append-only); this section
  supersedes that wording.
- `hermes/store.py`: the cursor is now an opaque OFFSET token
  (`off:<index>` — the index of the next page's first item), not an
  id. New `_encode_cursor` / `_decode_cursor`; the next cursor is
  always `start + len(page)`, so the start index only ever
  increases and no duplicate-id pattern can loop back — the claim
  is now true in general, not just for the tested fixture. A cursor
  this function did not issue (a bare id from the pre-fix encoding,
  a malformed token, a negative or out-of-range offset) is treated
  as unknown and yields an empty page, exactly as an unknown id did
  before. The cursor is opaque to the client (surfaces-client.ts
  only passes it through), so no client, contract, or dispatch
  change was needed: `surfaces_service.py` passes the token through
  unchanged.
- Tests added (Hermes, `tests/test_g2.py`, TestStore):
  `test_paginate_delta_probe_patterns` walks both of the delta
  reviewer's exact probe patterns (`[i1,i1,i1]` limit 1 →
  `[[i1],[i1],[i1]]`; `[i0,i1,i1,i2]` limit 1 →
  `[[i0],[i1],[i1],[i2]]`) with a 10-step guard and asserts
  termination + `next_cursor is None`; `test_paginate_legacy_id_cursor_is_unknown`
  (bare-id cursor → empty page; malformed/negative/`off:99` →
  empty page). Existing tests updated to the new encoding
  (`test_paginate`: `nxt == "off:2"`; `test_paginate_duplicate_ids`:
  `off:2` round-trip, same fixture pages).

### N1 — `building → done` now goes through `_transition`
- `hermes/ideas_build.py` `build_idea` success path: the direct
  `i["status"] = "done"` assignment (line 224) is replaced by
  `_transition(i, "done")`. The §6 claim "every status change goes
  through it" and the module docstring are now literally true.
  Under a concurrent decline between the save-as-`building` and
  the reload, the success path now raises `BadRequest` (→ 400)
  instead of silently overwriting `declined` with `done`.
- Test added (TestIdeasBuild): `test_concurrent_decline_blocks_done`
  — a builder that declines the idea mid-build; `build_idea`
  raises `BadRequest` and the idea's status stays `declined`.

### Re-runs (fresh copy `/tmp/g2-fix2-fresh`, fix-round-2 implementer)
| Suite | Command | Result |
|---|---|---|
| Hermes unit tests | `python3 -m unittest discover -s tests` | **40/40 OK** (was 37/37; +3 new: store 2, ideas 1) |
| Frontend render + parser | `node tests-frontend/render_g2.cjs` | **14/14 passed** (unchanged — no frontend change) |
| Typecheck | `tsc -p verify-tree/tsconfig.g2.json --noEmit` | **0 errors** (exit 0) |
| Compile | `python3 -m py_compile hermes/*.py tests/test_g2.py` | OK |
| De-link | inode scan, all 9 foundation files vs candidate | **0 shared inodes**; foundation untouched |
| Probe | delta reviewer's `[i1,i1,i1]` / `[i0,i1,i1,i2]` limit-1 walks in a standalone script | both terminate with the correct pages, `next_cursor None` |

### Deploy condition — NOT done here (recorded as owed, per task)
- The delta reviewer's condition 3 (§36 re-proof,
  benchmark-attempt-4 deploy gate, live-browser verifier pass on
  :3100, `next build` on the patched tree) is a DEPLOY condition,
  not a build condition. This program is BUILD ONLY and the deploy
  ban stands: none of it was attempted. Owed at deploy time,
  unchanged from REPORT §3 gap 4 and §6.
- Not touched, per task: D1–D4 (Verified fixed by the delta
  reviewer); N2 (contract summary omitting the `proposed →
  building` shortcut) and N3 (frontend accept/re-propose check is
  presence-only) — optional observations, left for the parent;
  the `/srv/selena-users` synthetic feed item (original reviewer's
  own probe, predating fix round 1) — left alone.
