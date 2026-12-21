# G1 — Voice — DELTA-2 REVIEW (fix-round-2 re-check)

**Reviewer:** independent narrow delta re-checker (subagent, candidate-only;
the single permitted write is this file — nothing else in the group dir
was modified).
**Verdict: CLEAN PASS** — all four residuals from REVIEW-DELTA.md (R1–R3 +
N1) are truly fixed, verified with my own probes from a fresh copy, and
the full suite reproduces the fixer's claim exactly with no regression.
**Date:** 2026-11-11 (~03:07–03:35 EET). **Group dir:**
`~/workspace/selena-bot-functions-20261111/groups/g1-voice/`
**Prior reviews:** `REVIEW.md` (CONDITIONAL PASS, D1–D4),
`REVIEW-DELTA.md` (CONDITIONAL PASS, R1–R3 + N1). **Fix record:**
`REPORT.md` §9.

## Method (fresh copy, own probes)

- Read in full: `REVIEW-DELTA.md` and `REPORT.md` §9 (fix-round-2
  record), then the changed code (`candidate/hermes/stt/transcribe.py`
  `_extract_text` / `_walk`, `candidate/hermes/stt/file_transcribe.py`
  `_SAFE_PATH_COMPONENT` / `handle_transcribe_upload`) and the
  changed/strengthened tests.
- Copied the group dir to my own scratch `~/workspace/.tmp-g1-delta2/`
  and ran everything there — never against the group dir. `/tmp` was
  100% full (512M tmpfs, 2.5M free at copy time); `TMPDIR` was
  redirected to my scratch dir. No other agent's scratch dir was
  touched (not `.tmp-g1-review/`, `.tmp-g1-fix/`, `.tmp-g1-delta/`,
  `.tmp-g1-fix2/`).
- Wrote my own probe script (`probe_delta2.py`, in my scratch only —
  NOT part of the candidate): my own hand-built annotated-steps JSON
  (not copied from the new test), direct calls to
  `GeminiTranscribeProvider._extract_text`, `transcript_path_for`,
  and `handle_transcribe_upload` with a `StubProvider`, using the
  group's own LibriSpeech fixture as audible audio bytes.
  Probe result: **14 ok / 0 fail out of 14 checks**.
- Built my own fresh venv from the group's `requirements.txt`
  (faster-whisper 1.2.1, av 12.3.0; pytest added by me) and re-ran the
  real-engine tests. Models were already in the shared cache
  (`~/.cache/huggingface`, tiny/small/medium present, 2.0 GiB) — no
  download needed.

## Test results — my own fresh re-runs

| Suite | Result (mine, fresh copy) | Fixer's claim (§9) |
|---|---|---|
| Logic: `python3 -m pytest tests -q` (system Python 3.12.3, pytest 9.2.0) | **84 passed, 3 skipped in 0.33s** | 84 passed, 3 skipped — **reproduces exactly** |
| Per file | `test_transcribe.py` **48**, `test_file_transcribe.py` **30**, `test_voice_turn.py` **6** | 48/30/6 — **reproduces exactly** |
| New/strengthened tests run alone | `test_gemini_steps_fallback_ignores_word_info_annotations` PASSED; `test_upload_with_hostile_user_id_is_rejected` PASSED | both pass — **reproduces** |
| Real-engine: `RUN_REAL_STT=1 <my venv>/bin/python -m pytest tests/test_local_whisper_live.py -s -q` | **3 passed in 8.76s** | 3 passed in 7.18s — **reproduces** (time differs by VM load) |
| My probe script (14 checks) | 14 ok / 0 fail | — |

Real-engine transcripts reproduced as before: male tiny
*"Chapter 99, the Law. We have seen how quietly..."*, silence via
the real model `""` (both visible in my run's output); the suite's
own assertions on the female transcript also pass (3/3 green).

## R1 — steps fallback skips `annotations` — FIXED, verified

- Code: `_walk` in `GeminiTranscribeProvider._extract_text` now
  skips the `"annotations"` key (`if key == "annotations": continue`
  before recursing), so only content-level `text` is collected.
- My probe (own JSON, not the test's fixture): Google-style
  `steps[].content[].text = "Hello world"` with two `word_info`
  annotations `"Hello"` / `"world"` returns exactly
  `"Hello world"` — **not** `"Hello worldHelloworld"`. A second
  variant (two content items, annotations on each) returns exactly
  `"One two"`. The `outputs[]`-priority path is intact (a body with
  both `outputs[]` and `steps` returns the `outputs[]` text).
- The new test
  (`test_gemini_steps_fallback_ignores_word_info_annotations`)
  passes standalone in my fresh copy.

## R2 — `_SAFE_PATH_COMPONENT` anchored with `\Z` — FIXED, verified

- Code: the pattern is now
  `^[A-Za-z0-9][A-Za-z0-9_-]{0,127}\Z` (was `$`).
- My probe: `transcript_path_for("u_abc\n", "abc123")` raises
  `ValueError` (previously returned a path containing the newline).
  Also rejected in my probe: `"u_abc\r\n"`, `"u_abc\n\n"`,
  `"u_abc "` (trailing space), `"u_abc\t"`. Plain `"u_abc"` still
  accepted with the exact expected path
  `/srv/selena-users/su_u_abc/transcripts/abc123.txt`.
- The `"u_abc\n"` case is present in the hostile-id parametrisation
  of `test_transcript_path_rejects_hostile_user_id` and the suite
  is green.

## R3 — upload validates `user_id` BEFORE `transcribe()` — FIXED, verified

- Code: `_safe_component(user_id, "user_id")` is the first statement
  of `handle_transcribe_upload`, before the extension check and
  before `transcribe()`; `transcript_path_for()` still re-validates
  at record-build time as defence in depth.
- My probe (hostile `user_id "../etc"`, real fixture audio bytes,
  `StubProvider`): raises `ValueError` and **`stub.calls == []`** —
  zero provider calls. Same for the newline id `"u_abc\n"`.
  Sanity check: a sane upload (`u_abc123`) still succeeds with
  exactly 1 provider call and the correct `user_id` in the record.
- The strengthened test
  (`test_upload_with_hostile_user_id_is_rejected`, now asserting
  `stub.calls == []`) passes standalone in my fresh copy.

## N1 — REPORT §7 file list corrected — FIXED, verified

- §7 now shows `test_transcribe.py (48 tests)` and
  `test_file_transcribe.py (30 tests)` (lines 353/355), matching
  §3's table (48 / 30 / 6) and the logic-total row (84 passed,
  3 skipped) — all consistent with my fresh re-run counts.

## §5 staleness — CONFIRMED real (not fixed by me, per task)

- §5, line 267 still says **"45/45 logic tests pass"** in the claim
  table (first row, "Engine + wiring + file surface built as
  specified"). The suite is now 84 passed, 3 skipped, so this is
  genuinely stale since fix round 1, exactly as the fixer
  observed. Left untouched for the coordinator's close-out
  touch-up, as instructed.
- Minor extra stale count in §5 for the same touch-up (not in my
  task scope, flagging only): line 274 still says "15 hostile-id
  cases raise `ValueError`" — the hostile-id parametrisation has
  since grown (12 user-id cases in the R2 test alone, plus record
  ids). §8's "15 hostile cases" (line 460) is the historical
  fix-round-1 record and is fine as history.

## Scope / hygiene spot-checks — all PASS

- **Only fix-round-2 files changed:** by mtime in the group dir,
  the latest cluster (2026-11-11 01:05:37–01:05:40 UTC) is exactly
  `candidate/hermes/stt/transcribe.py`,
  `candidate/hermes/stt/file_transcribe.py`,
  `tests/test_transcribe.py`, `tests/test_file_transcribe.py`, and
  `REPORT.md`. `voice_turn.py`, `errors.py`, `config.py`,
  `__init__.py`, `conftest.py`, `test_voice_turn.py`, and
  `test_local_whisper_live.py` are untouched since fix round 1.
  The local engine (`LocalWhisperProvider`) and the Gemini provider
  are untouched except the R1 `_walk` fix: `generateContent`
  appears only in comments/docstrings stating it is NOT used and
  in a test asserting its absence; no `candidates[]` parse path
  exists anywhere in candidate or tests (the grep hits for
  "candidates" were only the binary `.pyc` files, i.e. compiled
  copies of the same sources); `"annotations"` handling in the
  candidate is confined to the R1 skip in `_walk`.
- **De-link:** 0 files in the fresh copy and 0 files in the group
  dir have link-count ≠ 1.
- **No live writes / no deploys / no restarts** by this review; all
  my work (scratch copy, venv, probes) lives under
  `~/workspace/.tmp-g1-delta2/`. No key material anywhere in the
  group (only the test literal `"fake-key-for-test"`).

## Claim classification (delta-2 reviewer)

| Claim | Class | Basis |
|---|---|---|
| R1: annotated steps return exactly "Hello world" | **Verified** | My own probe JSON + new test passing standalone |
| R2: "u_abc\n" rejected via `\Z` anchor | **Verified** | My probe (5 hostile trailing-char ids rejected, plain id accepted) + suite |
| R3: hostile upload makes zero provider calls | **Verified** | My probe (`stub.calls == []` for two hostile ids; sane upload still 1 call) + strengthened test |
| N1: §7 shows 48 / 30, §3 consistent | **Verified** | §7 lines 353/355 read + §3 table + my 48/30/6 re-run |
| Logic suite 84 passed, 3 skipped | **Verified** | My fresh re-run, exact |
| Real-engine 3/3 | **Verified** | My own venv, transcripts as before |
| Scope limited to fix-round-2 files; local engine + Gemini provider otherwise untouched | **Verified** | mtime cluster + grep spot-checks above |
| De-link / no live writes | **Verified** | Link counts, scratch-only work |
| §5 "45/45 logic tests pass" stale | **Verified** | Line 267 read; left for coordinator touch-up |

## Residuals

**None.** R1–R3 and N1 are all fixed and re-proven by my own
probes. The only remaining record item is the pre-existing §5
staleness ("45/45", plus the "15 hostile-id cases" count on line
274), which is explicitly out of the fixer's scope and is the
coordinator's close-out touch-up — it does not affect the code or
any test, so it does not block a CLEAN PASS.

## Verdict rationale

Every residual the delta review named is now genuinely fixed, not
just claimed: my own independent probes reproduce the exact
pass conditions (exact `"Hello world"` string, `ValueError` on
`"u_abc\n"`, `stub.calls == []` on hostile upload), the corrected
§7 counts match §3 and my re-run, the full logic suite reproduces
the fixer's 84 passed / 3 skipped exactly with per-file 48/30/6,
the real-engine tests re-run 3/3 in my own venv, and the change
scope is confined to the five fix-round-2 files with the local
engine and Gemini provider otherwise untouched. CLEAN PASS.
