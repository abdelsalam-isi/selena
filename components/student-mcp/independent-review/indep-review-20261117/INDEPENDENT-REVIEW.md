# Independent re-review — student-data MCP server fix round (sweep-1 idea #4)

**Reviewer:** independent subagent (depth-2, cold pass — did not write or re-run
the fix round's own scripts as evidence; wrote fresh probes).
**Date:** 2026-11-17 ~05:40–05:55 EET.
**Verdict: PASS** (with one LOW observation, O1, and two INFO notes, O2–O3).
**Server version reviewed:** 0.1.1-staging.

## What was reviewed (and the path caveat)

The canonical path `/srv/selena-data/tmp/student-mcp-20261117/` does **not exist
in this review cell**. The review ran against `/tmp/mcp-fix-20261117/build/`,
after verifying content identity by md5 against every md5 the task brief and
FIX-REPORT claim:

| File | Claimed post-fix md5 | Measured md5 | Match |
|---|---|---|---|
| student_mcp_server.py | beda457c… | beda457caf416d9adf7b6775b88358d9 | ✅ |
| study_data.py | 3c1bfcef… | 3c1bfcef3a9284cac59f22d4bb626da7 | ✅ |
| DESIGN.md | 29473ec8… | 29473ec8ec4e65e13b68d5c21e82aa1a | ✅ |
| TEST-RESULTS.md | 1455f8c8… | 1455f8c85596c3c56b813a6c78a1e3c5 | ✅ |
| tests/test_student_mcp.py | 850d9f08… | 850d9f08c4707dde8747859c504ae5f9 | ✅ |
| fix_probes.py (new) | edf96f40… | edf96f406f739e68f884096f46855472 | ✅ |
| FIX-REPORT.md (new) | 13554454… | 135544543d561bb9e9ac15da113b3dae | ✅ |
| quiz_bank.py (unchanged) | d2edb64e… | d2edb64e99c4bad14ab770f555c746ad | ✅ |
| proof/run_proof.py (unchanged) | cfb4b313… | cfb4b313deb1fb1269d7bd33864b7eff | ✅ |

The pre-fix tree at `/tmp/mcp-fix-20261117/review/` likewise matches the
pre-fix md5s in MANIFEST.md (021745e7…, d3f93002…, 4fd8844a…, c2abe0c6…,
9d94120e…). To run the suite/proof with their hardcoded host paths, I created
local-only symlinks under `/srv/selena-data/tmp/` (this cell's `/srv` was
empty) pointing at the `/tmp` trees — scaffolding in this cell only, no host
or live path touched. All runs used temp DBs; nothing live was read or written.

## My own numbers (not the fix round's)

| Check | Result |
|---|---|
| Unit suite `python3 -m unittest discover -s tests` | **26/26 PASS**, 1.369 s, exit 0 |
| Fix probes `python3 fix_probes.py` | **89/89 PASS, 0 FAIL, 0 OBS**, exit 0 |
| My independent probes (`probes.py`, fresh, 56 checks incl. wire-level JSON-RPC subprocess) | **56/56 PASS**, exit 0 |
| Proof `python3 proof/run_proof.py` | **PASS, exit 0, "PROOF OK — all assertions passed"** |
| Original DB md5s before vs after proof | **unchanged**: real `07d860e4…`, fixture cards `39c6af32…`, fixture exams `f2809f87…` |
| Ground truth re-run (staged trees untouched) | exam-mode **23/23 PASS**; FSRS **30/33** in this cell — see O2 |

## Fix-by-fix verification (all by my own probes, not by trusting the reports)

- **F1 — VERIFIED.** `_scheduler_for_deck("Quantum Physics")` returns a
  Scheduler with `exam_date=None`, identical to a cap-free Scheduler.
  Organic → cap 2026-12-15 23:59, Lipid → cap 2026-11-30 23:59 (both
  confirmed via the scheduler attribute). Behavioural: S=100 unknown-deck
  card rated Easy at fixed now 2026-11-17 → next_due NOT 2026-11-30, and
  exactly equal to the cap-free scheduler's due for the same card.
- **F2 — VERIFIED (in-process + wire).** `_strict_int` rejects bool, floats
  (incl. 3.0), strings ("3"), None for rating/limit/duration/seed; valid ints
  pass. Over the wire: rating 3.9 / `true` / `"3"` and limit 2.5 → `isError`.
- **F3 — VERIFIED (wire).** Unknown fields → `isError` naming them
  («bogus_field», «zzz»); missing required → `isError` naming the field
  («rating», «user_id»); `additionalProperties: false` enforced in code
  (all 7 tool schemas declare it, and the dispatcher checks before dispatch).
  The old misleading "البيانات اللي اتبعتت مش كاملة" string is gone from the
  server source.
- **F4 — VERIFIED (unit + wire).** `_WIRE_BLOCKED_KEYS` is exactly the 11
  claimed keys; the sanitizer drops them recursively (nested dict/list test).
  Wire `list_due_cards` / `get_weak_topics`: no blocked key anywhere in
  `structuredContent` or the JSON text; wire cards carry only
  `card_id/deck/due/front/kind/topic`. Internal `StudyData` dicts still carry
  the full numbers (by design, documented; the chat never sees them).
- **F5 — VERIFIED (in-process + wire, with O1).** Three fresh sessions →
  three different MCQ orders; explicit seed 42 twice → identical order
  (in-process). Over the wire, two fresh sessions also differ. See O1 for the
  seed-over-wire interaction.
- **F6 — VERIFIED.** Stale "(NOT the FSRS-v4 curve …)" string absent from
  `study_data.py`; the comment now says weak_topics uses the 4.5 curve since
  the M-1 fix, and FSRS-4.5 is referenced.
- **F7 — VERIFIED.** DESIGN.md documents alerts as non-goal, no answer/submit
  tools, in-memory sessions, one quiz bank (Lipid only), no calendar feed
  (all in "What remains" + the fix-round section).

## §36 isolation — VERIFIED (wire)

Bob's `list_due_cards` returns only his own card (total 1, his card id);
Bob rating Alice's card → `isError`; no `back` (answer) leaks on wire list.
Cross-user rating also fails closed in the proof (leg C).

## Scope creep — NONE FOUND

- Diff review-tree → build-tree is minimal and targeted: `study_data.py`
  (+`_strict_int`, F1 fallback removal, F6 comment, F5 seed), `student_mcp_server.py`
  (version bump, `_WIRE_BLOCKED_KEYS` + sanitizer, F3 validation, F4 payload,
  TypeError message fix), DESIGN.md + TEST-RESULTS.md + tests, new
  `fix_probes.py` + `FIX-REPORT.md`. `quiz_bank.py` and `proof/run_proof.py`
  byte-identical to pre-fix.
- Exactly 7 tools over the wire, same names/order as before; no new tools.
- Imports (AST-parsed): stdlib only + `study_data` + `quiz_bank` (same-tree
  sibling, pre-existing). No subprocess/os.system/popen, no credentials /
  tokens / passwords, no Shiori import (the word "Shiori" occurs only in
  header comments saying "no Shiori code").
- «يا صديقي» occurs in shipped code only in the "never …" comment in
  `study_data.py`; no user-facing text contains it (also asserted by tests).
- No live paths in code (only `/srv/selena-data/tmp/` staging defaults).
- No server processes left running after my runs; my runs wrote only to
  temp dirs, `/tmp/indep-review-20261117/`, and the staging proof working
  copies (regenerated by the proof itself, as designed).

## Ranked findings

### O1 — LOW (observation, not a defect): F3 × F5 — explicit seed is unreachable over the wire
`seed` is **not** in the advertised `start_exam_session` input schema, so the
F3 validator rejects it: `{"user_id": "alice", "seed": 7}` → isError
"في حقل مش معروف في الطلب: «seed»". Explicit-seed pinning therefore works
in-process only — which FIX-REPORT discloses ("in-process use / tests"), so
nothing was hidden. Effect: no MCP client can reproduce a session order.
That is arguably desirable (students shouldn't pin exam order), but it means
the brief's "explicit seed pins order" is only verifiable in-process. **For
deploy:** decide once — either keep seed in-process-only (no change), or add
`seed` to the advertised schema. No code change required for PASS.

### O2 — INFO: FSRS ground-truth 33/33 not re-provable in this cell
`test_fsrs` here: 30/33 pass; the 3 errors are all `FileNotFoundError` on the
host fixture `/srv/selena-data/tmp/knowunity-build-20261116/runs-study/turn-317ae582e1ae/summary.md`,
which does not exist in this cell (bundle-import tests only). Environmental,
unrelated to this fix round; the fix round's host 33/33 claim is neither
confirmed nor contradicted here. Exam-mode ground truth re-verified: 23/23.

### O3 — INFO: review location
Canonical `/srv/...` path absent in this cell; identity established by md5
(table above), not by path. If the parent re-shelters, re-check md5s at the
canonical path before deploy.

## What remains for deploy

1. **Owner deploy order** — this is staging only; FIX-REPORT states a separate
   owner deploy order is required and the publish wave owns deploys. Nothing
   in this review authorizes deploy.
2. **Decide O1** (seed in schema vs in-process-only) — one-line decision, no
   code needed if kept as-is.
3. **Re-check md5s at the canonical host path** before deploy (O3), since this
   cell reviewed a content-identical copy, not the canonical dir itself.
4. **Out of scope, unchanged:** live-browser proof of the MCP server inside
   Selena chat; DESIGN.md "What remains" items (alerts, answer/submit tools,
   more quiz banks, calendar feed) are documented non-goals for this build.
5. **Shelter note:** `~/workspace` writes fail in this cell with Disk quota
   exceeded (EDQUOT, confirmed by probe). This review's evidence lives at
   `/tmp/indep-review-20261117/` (`probes.py`, `probes_stderr.txt`,
   `db-md5-before.txt`, `proof_stderr.txt`, this file) — it must be sheltered
   to the host by the parent; `/tmp` is wiped without warning.

## Evidence files (this cell)
- `/tmp/indep-review-20261117/probes.py` — 56 fresh independent checks, exit 0
- `/tmp/indep-review-20261117/INDEPENDENT-REVIEW.md` — this file
- `/tmp/indep-review-20261117/db-md5-before.txt`, `proof_stderr.txt`, `probes_stderr.txt`
