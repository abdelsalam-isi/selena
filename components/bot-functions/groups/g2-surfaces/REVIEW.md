# G2 — Proactive surfaces (functions 9, 10, 11, 12): INDEPENDENT REVIEW

**Reviewer:** independent reviewer (did not build this). **Date:** 2026-11-11 ~02:55–03:15 EET.
**Scope:** `~/workspace/selena-bot-functions-20261111/groups/g2-surfaces/`
**Candidate under review:** REPORT.md (12,457 B, 2026-11-11 00:41 UTC), CONTRACTS-EXT.md,
`hermes/`, `candidate/`, `tests/`, `tests-frontend/`, `verify-tree/`.
**Method:** read REPORT.md in full, read every candidate source file, re-ran all
three suites from a fresh copy in `/tmp/g2-review-fresh`, re-ran `diff`/inode/md5
checks against the W39 foundation tree, and re-probed the claimed behaviours
in code (plus live Python probes where a claim needed one).

## Verdict: CONDITIONAL PASS

Everything the suites cover is genuinely proven (27/27, 13/13, tsc 0 errors,
de-link, isolation, idempotency, fail-closed approval gate — all re-verified
from a fresh copy). The one material defect is a contract-vs-code mismatch:
**the claimed Ideas state machine is not fully implemented** — there is no
accept endpoint and no re-propose endpoint, so `proposed → accepted` and
`declined → proposed` do not exist as callable transitions (D1). Fix D1, or
correct REPORT.md §1(d) and CONTRACTS-EXT.md §12 to the machine that is
actually built, and record the minor doc defects D2–D5 (or fix them).
Nothing else blocks the candidate. Live proof is still owed before any
install (deploy ban + §36 re-proof + live-browser pass), as REPORT.md itself
states.

## 1. Test re-runs (fresh copy `/tmp/g2-review-fresh`, reviewer-run)

| Suite | Command (reviewer) | Result |
|---|---|---|
| Hermes unit tests | `python3 -m unittest discover -s tests` | **27/27 OK** (0.052s, exit 0) — counts match REPORT: goals 7, feed 5, library 3, ideas 6, service 5, store 1 (counted in `tests/test_g2.py`) |
| Frontend render + parser | `node tests-frontend/render_g2.cjs` | **13/13 passed, 0 failed** (exit 0) — breakdown matches REPORT: parsers 5, Goals view 3, Library view 1, Ideas view 2, Feed view 2 |
| Typecheck | `./verify-tree/node_modules/.bin/tsc -p verify-tree/tsconfig.g2.json --noEmit` | **0 errors** (exit 0). tsconfig includes 13 candidate files (1 client + 6 views + 6 pages) + 2 stubs, as REPORT says |
| Compile | `python3 -m py_compile hermes/*.py tests/test_g2.py` | OK |

I read `tests/test_g2.py` (13,209 B) and `tests-frontend/render_g2.cjs`
(11,703 B) end to end. They test what REPORT.md says they test:
cross-user isolation (goals/ideas/library), symlink-escape refusal,
idempotent feed slots + idea builds, failed-builder reset to `accepted`,
quota fail-closed 429, pagination + limit clamp, parseGoal rejecting 8/8
malformed goals and parseLibraryEntry rejecting 5/5 malformed entries,
Goals render (title + 75% + pace "متأخر" + "تمت"), Ideas build button only
on proposed + Arabic approval error, Feed mark-read button hidden once read.
No test is a tautology or a stub — each asserts on real behaviour of the
candidate code. The harness depends on the W39-pattern symlinked
`verify-tree/node_modules` (typescript) and `~/workspace/build-test-selena-web/node_modules`
(react); both exist, so the fresh-copy re-run is a genuine re-run, not a
replay of the implementer's output.

## 2. Per-claim verdicts

### (a) Function 11 — Goals (hermes/goals.py, 10,584 B) — Verified
- Model Goal → weighted, dated Milestones → CheckIns: present as claimed.
  `compute_progress` = Σ weight(done)/Σ weight(all); no milestones → 1.0
  iff status `done`, else 0.0. Verified by code + `test_progress_weighted`
  (3-weight + 1-weight → 0.75) and `test_progress_no_milestones_uses_status`.
- Pace `on_track/at_risk/behind/unknown` with −0.10/−0.25 thresholds:
  present exactly as specified; verified by code + `test_pace`.
- CRUD + check-in (optionally marks one milestone done; check-in never
  invents progress): present; closed-goal check-in → 400, unknown
  milestone → 404, cross-user → 404. Verified by code + tests.
- Validation: titles ≤ 200 chars, notes ≤ 1000, weights clamped 1–10 at
  creation (`_validate_milestone`). Verified by code + `test_bad_input`.
- Goals page/view: progress bar (`role="progressbar"`, gold), Arabic pace
  label (`على المسار/يحتاج انتباهاً/متأخر/بدون موعد`), milestone "تمت"
  buttons (active goals only, undone milestones only), check-in form
  ("سجّل تقدم اليوم…"), create form (maxLength 200). Verified by reading
  `goals-view.tsx` (6,013 B) and `goals/page.tsx` (4,108 B); render
  proven by the frontend suite (3/3).

### (b) Function 12 — Library (hermes/library.py, 6,149 B) — Verified
- Per-user index scanning the caller's own `artifacts/`, `uploads/`,
  `media/` + goals/ideas collections as `kind: "note"`: present. Files
  are never moved/copied (scan only, `rglob`); `content_url` is always
  `None` in code. Verified by code + `test_indexes_own_files_only`
  (Bob sees none of Alice's files) and `test_search_and_kind_filter`.
- Symlink escape refused: realpath check on both the scan dir and each
  file; verified by code + `test_symlink_escape_refused` (symlinked
  `/etc` yields no `passwd`/`hostname` entries).
- 500-entry cap, substring search over title/tags, kind filter: present.
- Library page/view: search box + kind filter chips (الكل/مستندات/صور/
  صوت/فيديو/ملاحظات), 250 ms debounced search in `library/page.tsx`.
  Verified by reading `library-view.tsx` (3,948 B) and `library/page.tsx`
  (1,907 B); render proven by the frontend suite (1/1).

### (c) Function 9 — Feed writer (hermes/feed_writer.py, 9,307 B) — Verified
- Deterministic digest first, signals only from the caller's own
  workspace (goals due/overdue, milestones due ≤ 2 days, newest 3
  artifacts, proposed ideas): present in `collect_signals`; no external
  fetch in the deterministic pass. Verified by code + `test_overdue_goal_signal`.
- LLM curation as a replaceable port defaulting to identity
  (`curate_identity`): present; the port signature is `signals -> signals`.
- Slots morning 06:00 / evening 18:00 / weekly Monday 06:00 UTC with
  matching cron lines in `CRON_LINES`: present (`SLOTS` dict + cron lines).
- Idempotent per (slot, UTC date): present (sha256 slot key, second run
  returns existing item, `created: false`); verified by code +
  `test_run_slot_idempotent` (1 item after 2 runs).
- `run_slot()` + `POST /v1/surfaces/feed/run-slot` scheduler entry +
  `POST /v1/surfaces/feed/{id}/read` mark-read: present in `feed_writer.py`
  and `surfaces_service.py`. Feed view "تمت قراءته" button on unread items
  only; `feed/page.tsx` wires it with in-place update, silent on failure.
  Verified by reading `feed-view.tsx` / `feed/page.tsx` + tests.
- List output strips writer bookkeeping (`slot_key`, `slot`,
  `signal_count`): verified by code + `test_list_strips_writer_bookkeeping`
  and by a reviewer Python probe (list keys are exactly the 8 W39 §2.3
  fields). Exception: the run-slot *response* is not stripped — see D2.

### (d) Function 10 — Ideas build (hermes/ideas_build.py, 8,755 B) — Partially Verified (see D1)
- `POST /v1/surfaces/ideas/{id}/build`: present in dispatch; 202 while
  building, 200 when done; `DeterministicBuilder` writes a markdown plan
  artifact into the caller's artifacts collection, linked via
  `built_artifact_id`; artifact visible through the artifacts list.
  Verified by code + `test_build_with_approver_links_artifact`.
- Idempotent replays (building/done re-POST returns current state, never
  a second artifact): present and proven by `test_build_idempotent`
  (1 artifact after 2 builds).
- Failed build resets to `accepted`: present and proven by
  `test_failed_builder_resets_state`.
- Fail-closed approval gate (default DENY → 403 `approval_required`,
  no work spent, no state change): present (`approve_default` raises
  `ApprovalDenied`; dispatch maps to 403) and proven by
  `test_default_approval_denies` (idea stays `proposed`).
- `FrontAgentBuilder` raises `NotImplementedError`: present, deliberate.
- Selena Ideas page: "ابنِ هذه الفكرة" button on proposed/accepted only,
  building state, artifact link, Arabic approval error
  ("بناء الأفكار يحتاج موافقة أولاً — سيُتاح قريباً.") on 403: present
  in `ideas-view.tsx` (4,306 B) and `ideas/page.tsx` (2,700 B); render
  proven by the frontend suite (2/2).
- **State machine as claimed: NOT fully built — D1.** `proposed → accepted`
  and `declined → proposed` (re-propose) have no endpoint or function.
  `TRANSITIONS` is defined but never used anywhere; `build_idea` goes
  from `proposed` straight to `building`; `accepted` is reachable only
  as the failed-build reset target; a declined idea is terminal in
  practice (nothing can move it back to `proposed`).

### Shared Hermes layer
- `hermes/store.py` (5,776 B) — per-user JSON collections, atomic
  tmp+rename writes (`os.replace`, tmp cleaned on failure), realpath
  jail (`caller_root`/`collection_path`), cross-user/out-of-root →
  `NotFound` (404), limit clamp 1–100, cursor paging: **Verified** by
  code + tests (`test_caller_id_escaping_refused`, pagination/clamp,
  cross-user 404s). Note: corrupt collection file is treated as empty
  (documented choice, plausible; untested).
- `hermes/surfaces_service.py` (6,682 B) — `platform.call` dispatcher for
  `service: "surfaces"`, W39 read endpoints + all G2 writes, quota hook
  `QuotaDenied` → 429 fail-closed: **Verified** by code + tests
  (`test_quota_gate_fail_closed`, `test_unknown_route_is_404_not_found_envelope`,
  `test_goals_roundtrip_via_dispatch`). Quota gate runs before routing.
- `CONTRACTS-EXT.md` (7,102 B) — v1.1 additions (§9–§13): **Verified**
  against code for every endpoint/shape I checked; no W39 field changed
  shape — W39 §2.3 feed wire fields are exactly the 8 fields
  `list_feed` returns (reviewer probe), and the reserved build endpoint
  shape in W39 §6 (`202 {"ok": true, "status": "building",
  "artifact_id": null}`) is exactly what `build_idea` returns. The
  contract's §12 state-machine text is the part that over-claims (D1).

### Selena client (`surfaces-client.ts`, 20,768 B) — Verified
- Goal/Library types + strict parsers (malformed milestone/check-in
  rejects the whole goal — `return null` in the loop): present; this is
  the fixed bug (see §4). All 9 write functions present and exported:
  `buildIdea`, `declineIdea`, `markFeedRead`, `listGoals`, `createGoal`,
  `updateGoal`, `checkInGoal`, `deleteGoal`, `listLibrary`. All writes go
  through the existing `platform.call` channel; no new route handler, no
  DB, no backend logic in the web tree. Verified by reading the file +
  frontend suite export check.

## 3. De-link verification — Verified
- Inode scan, all 9 foundation files vs G2 candidate: **0 shared inodes**
  (all 9 inode pairs differ; checked individually).
- `diff -r` foundation → G2 candidate: exactly **5 extended**
  (`feed/page.tsx`, `feed-view.tsx`, `ideas/page.tsx`, `ideas-view.tsx`,
  `surfaces-client.ts`) and **4 new** (`goals/page.tsx`, `library/page.tsx`,
  `goals-view.tsx`, `library-view.tsx`) — no other differences.
- 4 original files still byte-identical (md5): `artifacts/page.tsx`
  (885a6c01…), `artifacts/[id]/page.tsx` (563dcb84…), `artifacts-view.tsx`
  (30c1eb03…), `surface-shell.tsx` (299d1c09…) — identical in both trees.
- Foundation untouched: all 9 foundation files have mtimes ≤ 2026-11-10
  23:23 UTC, before the G2 work window (2026-11-11 00:38–00:41 UTC). The
  REPORT's "newer than MAPPING.md" phrasing is imprecise (there is no
  `MAPPING.md` in the W39 `parallel/surfaces/` tree; the program
  `MAPPING.md` is dated 2026-11-11 00:37 UTC) — but the underlying claim
  holds on mtimes: nothing in the foundation tree moved during G2 work.
- File sizes match REPORT.md exactly for all 7 Hermes files, both test
  files, CONTRACTS-EXT.md and REPORT.md itself.

## 4. The 2 bugs the suites caught — Verified fixed
1. **Empty-day feed title:** `run_slot` assigns the slot title
   unconditionally before the empty-signals branch, so the summary carries
   "no news" while the title stays ("ملخص المساء"); proven by
   `test_empty_day_digest` (re-run, passing) and by reading the code.
2. **Lenient milestone parsing:** `parseGoal` now returns `null` for the
   whole goal when any milestone/check-in record is malformed
   (`if (!isRecord(m)) return null; if (!mid || !mtitle) return null`);
   proven by the frontend test's 8/8 malformed-goal rejections (including
   `milestones: [{ id: "x" }]` — missing title) and by reading the code.

## 5. Muse-app user_goal tools NOT copied — Verified
- `grep -rn "user_goal"` over the whole group dir finds only 3 mentions,
  all comments stating the tools were NOT copied (goals.py header,
  surfaces-client.ts header comment, REPORT.md). No Muse-app code, no
  `user_goal` tool definition, no import of any app tooling anywhere in
  the candidate. Selena's goals model is its own (own ids, own shapes,
  own progress/pace engine).

## 6. The failed exec (exit 1, recorded event) — no claim depends on it
- The only record is COORDINATION.md:52 ("One exec failed with exit 1
  during the implementer's work (recorded event)") — no command is named
  there, and I found no further record of which command it was.
- No REPORT.md claim depends on a failed command: every substantive claim
  was re-verified by me from the final on-disk files (re-runs §1, md5 §3,
  code reads §2). All deliverables are intact with consistent bytes and
  mtimes (all G2 files 2026-11-11 00:38–00:41 UTC; REPORT.md 12,457 B at
  00:41:06 UTC; sizes match the report). Most likely candidate for the
  failure is the EPERM-blocked `next build` (REPORT §2 says it was NOT
  run, "EPERM wall"; the render harness header documents that exec-spawned
  writes fail with EPERM in this sandbox) — **inference, not verified**.
- The failure's only consequence visible in the candidate is the named
  gap "no `next build` on a patched full tree" (see §7).

## 7. Named gaps — real, but incomplete (D1 is missing from the list)
All 7 named gaps check out as real:
1. Sentinel approval not wired — real: `approve_default` denies; builds
   403 by default; no Sentinel import or channel anywhere in `hermes/`.
2. Live-agent build unimplemented — real: `FrontAgentBuilder.build`
   raises `NotImplementedError`; needs function 5 + §36 re-proof.
3. Feed scheduler job not installed — real: only `CRON_LINES` constants
   exist; no cron-install, subprocess, or scheduler code anywhere in
   the group dir (grep for `crontab|subprocess|os.system` → 0 hits).
4. No live proof — real: candidate-only, no live-browser evidence, no
   `.next` build output in `candidate/`; nothing installed on :3100.
5. Goals have no AI plan generation — real: no such code; milestones are
   user/agent-supplied.
6. Library `content_url` null by design — real: always `None` in
   `_entry_for_file` and in note entries.
7. Light-theme support unproven — real as inherited (dark-first tokens in
   the views; same as W39; unproven either way here).
- **Incomplete:** the list does not mention D1 (missing accept/re-propose
  transitions). That is a gap in the *contract*, not just in live wiring,
  and must be added to the follow-ups.

## 8. No live writes / Selena-is-frontend — Verified (within this VM)
- This VM has no live trees at all (`/opt/selena-web`, `/opt/hermes`,
  `/srv/selena-users` do not exist), so no live write was possible from
  here, and a scan for files modified in the work window
  (2026-11-11 00:35–01:05 UTC) outside the group dir found nothing in
  the live paths. All G2 work is confined to the group dir.
- Selena-is-frontend respected: the candidate adds only :3100 pages/views
  + the client module; every write goes through the pre-existing
  `platform.call` channel; no route handler, no DB access, no backend
  logic in the web tree. The Hermes code lives only in `hermes/` in the
  group dir and is not installed anywhere.
- The extended pages did not modify any existing live file: the candidate
  tree contains only the 9 W39 files + 4 new ones (verified by `diff -r`,
  §3).

## 9. Defects

**D1 — MATERIAL: Ideas state machine incomplete; contract over-claims.**
`ideas_build.py` defines `TRANSITIONS` (proposed→{accepted, declined,
building}; declined→{proposed}) but nothing ever reads it — it is dead
code. There is no accept endpoint/function and no re-propose
endpoint/function in `ideas_build.py` or `surfaces_service.py`
(grep for `accept`/`re-propose` in the router: no hits). Consequences:
(a) `accepted` is reachable only as the failed-build reset target, never
as a real transition from `proposed`; (b) a declined idea is terminal in
practice — the contract's "declined → proposed (re-propose only)" cannot
be exercised; (c) `build_idea` goes `proposed` → `building` directly,
skipping `accepted`. REPORT.md §1(d) and CONTRACTS-EXT.md §12 both state
the full machine as built. Fix: either implement `POST
/v1/surfaces/ideas/{id}/accept` + `POST /v1/surfaces/ideas/{id}/re-propose`
(with tests) and enforce `TRANSITIONS`, or correct the report/contract to
the machine that exists (`proposed/accepted → building → done`,
`proposed/accepted/building → declined`, `declined` terminal, `accepted`
only via failed-build reset).

**D2 — MINOR: run-slot response leaks writer bookkeeping fields.**
`feed_writer.run_slot` returns the stored item with `slot_key`, `slot`,
`signal_count` included; `dispatch` returns it unstripped for
`POST /v1/surfaces/feed/run-slot`. CONTRACTS-EXT §11 promises the
bookkeeping fields are stripped — true for list output, not for this
response. Scheduler-only endpoint, low impact; strip in dispatch or
amend the contract.

**D3 — MINOR: stale/misleading header comments.**
(a) `surfaces-client.ts` line 1 still says "(DISPLAY ONLY, candidate)"
— the W39 header — while the same file now carries 9 write functions.
(b) `hermes/library.py` header says the index scans "goals/feed/ideas
collections as metadata sources", but the code loads only goals + ideas
(no feed). (c) `hermes/goals.py` header says "Past target + incomplete
-> behind", but the code returns `at_risk` when progress ≥ expected−0.25
(e.g. 80% done with a past target) — the formula in CONTRACTS-EXT §9.1
matches the code; the header comment does not. Fix the three comments.

**D4 — MINOR: `compute_progress` does not clamp weights to 1–10.**
Weights are clamped at creation (`_validate_milestone`), but
`compute_progress` applies only `max(1, …)` — a hand-built goal dict with
weight 50 would skew progress. Not reachable through the public API as
written (creation clamps); harden only if the function is ever called on
unvalidated data.

**D5 — MINOR (observation, not a defect in this candidate): `paginate`
assumes unique ids and a pre-sorted list.** A duplicate id or unsorted
input could return a wrong `next_cursor`. All current callers sort by
`created_at` desc first and ids are uuid-suffixed; no action required
unless the store is reused elsewhere.

## 10. Claim classification (reviewer's, superseding REPORT §4 where noted)
- **Verified:** de-link (0 shared inodes, foundation untouched, 4 files
  byte-identical, 5 extended + 4 new); Hermes 27/27; frontend 13/13;
  tsc 0 errors; Ideas build idempotency + approval denial + failed-build
  reset + artifact linkage; feed idempotency + empty-day title; cross-user
  404s; symlink refusal; quota 429; strict goal parsing; Muse-app tools
  not copied; no live writes; both caught bugs fixed; all 7 named gaps real.
- **Partially Verified:** research findings (web sources, no standard wire
  format — as REPORT says); the Ideas state machine (build path fully
  proven; accept/re-propose transitions missing — D1); "no W39 field
  changed" (verified for feed/ideas/artifacts shapes I checked; no live
  Hermes exists to prove it end-to-end).
- **Inferred:** that function 6's scheduler can call `run_slot()` as
  specified (interface defined; scheduler candidate not re-read here);
  that the failed exec was the EPERM-blocked `next build` (§6).
- **Unknown:** live behaviour on :3100 (no live install, no live-browser
  proof); `next build` outcome on the patched tree; whether the de-link
  "byte-identical before extension" step was literally observed (the
  implementer states it; the end state — 0 shared inodes, 4 files still
  byte-identical — is consistent with it and is all that can be checked now).

## Conditions for PASS (from CONDITIONAL PASS)
1. D1: implement the accept + re-propose endpoints (with tests) and
   enforce `TRANSITIONS`, OR correct REPORT.md §1(d) and CONTRACTS-EXT.md
   §12 to the machine actually built and remove/apply the dead
   `TRANSITIONS` dict. Add the missing transitions to the named gaps if
   left unimplemented.
2. D2–D3: fix the run-slot bookkeeping strip (or amend the contract) and
   correct the three stale header comments. D4–D5 are optional hardening;
   record the decision.
3. Before any live install (unchanged from REPORT): §36 re-proof,
   benchmark-attempt-4 deploy gate, live-browser verifier pass on :3100
   (Goals/Library pages, Ideas build button, Feed mark-read), and a
   `next build` on the patched tree.
