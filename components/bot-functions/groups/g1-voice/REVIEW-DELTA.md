# G1 — Voice — DELTA REVIEW (fix round re-review)

**Reviewer:** independent delta reviewer (subagent, candidate-only; the single
permitted write is this file — nothing else in the group dir was modified).
**Verdict: CONDITIONAL PASS** — D1–D4 are all fixed in their core and the
suite reproduces exactly, but my own probes found three genuine small
residuals in the fix round's new code (R1–R3 below). None blocks the local /
default path; all three are bounded fixes plus a re-run for a full PASS.
**Date:** 2026-11-11 (~03:05–03:35 EET). **Group dir:**
`~/workspace/selena-bot-functions-20261111/groups/g1-voice/`
**First review:** `REVIEW.md` (CONDITIONAL PASS, D1–D4). **Fix record:**
`REPORT.md` §8.

## Method (fresh copy, own probes)

- Read in full: `REVIEW.md`, `REPORT.md` (§8 fix record, §6 GAP-1 as extended),
  the changed code (`candidate/hermes/stt/transcribe.py`,
  `file_transcribe.py`, `config.py`) and the changed tests.
- Copied the group dir to my own scratch `~/workspace/.tmp-g1-delta/` and ran
  everything there — never against the group dir. `/tmp` was 100% full
  (512M tmpfs, 4.5M free); `TMPDIR` was redirected to the scratch dir.
  No other agent's scratch dir was touched (not `.tmp-g1-review/`,
  not `.tmp-g1-fix/`).
- Wrote my own probe script (`probe_delta.py`, in my scratch only — NOT part
  of the candidate): an independent mock of the Gemini 3-call flow, my own
  hand-built synthetic containers for D3, 21 hostile user_ids + 5 hostile
  record ids + 6 plain ids for D4, and a §36/empty-guard regression probe.
  Probe result: **65 ok / 3 fail out of 68 checks**; the 3 fails are R1–R3
  below (two earlier probe failures were my own builder bugs — WebM
  duration units, and a 118 MB WAV fixture tripping the size cap first —
  both fixed in the probe and re-run green).
- Cross-checked D1 against Google's own docs fetched by me today
  (`aistudio.google.com/docs/transcribe`, `aistudio.google.com/docs/files`,
  both crawled 2026-11-11 01:03 UTC) and D2 against AssemblyAI's own docs
  (multilingual-transcription page, updated 2026-11-09T22:09:09Z).
- Built my own fresh venv from the group's `requirements.txt`
  (faster-whisper 1.2.1, av 12.3.0; pytest added by me) and re-ran the
  real-engine tests. Models were already in the shared cache
  (`~/.cache/huggingface`, tiny/small/medium present) — no download needed.

## Test results — my own fresh re-runs

| Suite | Result (mine, fresh copy) | Fixer's claim |
|---|---|---|
| Logic: `python3 -m pytest tests -q` (system Python 3.12.3, pytest 9.2.0) | **82 passed, 3 skipped in 0.24s** | 82 passed, 3 skipped — **reproduces exactly** |
| Per file | `test_transcribe.py` **47**, `test_file_transcribe.py` **29**, `test_voice_turn.py` **6** | 47/29/6 — **reproduces exactly** |
| Real-engine: `RUN_REAL_STT=1 <my venv>/bin/python -m pytest tests/test_local_whisper_live.py -s -q` | **3 passed in 9.59s** | 3 passed in 6.92s — **reproduces** (time differs by VM load) |
| My probe script (68 checks) | 65 ok / 3 fail (R1–R3) | — |

Real-engine transcripts reproduced **byte-identical** to the report:
female tiny *"Chapter 1, Mrs. Rachel Lind is surprised. … avonly … alters …
ladies' ear drops …"* (my run: 5.24s wall, RTF 0.37, vs fixer 4.90s /
0.35 — same order); male tiny identical; silence via the real model `""`.

Per-file count check: the original REPORT counts (31/8) were indeed wrong,
as the fixer says in §8 — my count: `test_transcribe.py` has 39 `def test`
functions collecting to 47 via parametrisation, `test_file_transcribe.py`
10 functions collecting to 29, `test_voice_turn.py` 6/6. The original total
of 45 (27+12+6, extensions counted singly) is consistent with §8's note.
**Record nit (N1):** `REPORT.md` §7 (file list) still shows the stale
`(31 tests)` / `(8 tests)` at lines 350/352 — §3 and §8 have the corrected
numbers; §7 was not updated.

## D1 — Gemini rewrite — FIXED (core), residual R1 in the steps fallback

Verified against Google's own docs, fetched by me:

- Transcribe guide REST example: `POST
  https://generativelanguage.googleapis.com/v1beta/interactions`,
  `{"model": "models/gemini-3.5-transcribe", "input": [{"type": "file",
  "file_uri": "YOUR_FILE_URI"}]}`, no `Api-Revision` header, no
  `generateContent`, no base64. **The code matches this exactly.**
- Files guide REST example: resumable upload `POST /upload/v1beta/files`
  with `X-Goog-Upload-Protocol: resumable` / `X-Goog-Upload-Command: start`
  / `X-Goog-Upload-Header-Content-Length` / `-Content-Type`, session URL
  from the `x-goog-upload-url` response header, then raw bytes with
  `X-Goog-Upload-Offset: 0` / `X-Goog-Upload-Command: upload, finalize`,
  file URI from `{"file": {"uri": …}}`; interaction response read with
  `jq '.outputs[] | select(.type == "text") | .text'`. **The code matches
  this too**, including `outputs[]` as the primary extraction path.
- My own mock (independent of the test mock) captured the 3 calls in
  order and asserted: upload-start headers + metadata-only body
  (`{"file": {"display_name": "audio"}}`), finalize POSTs the raw audio
  bytes with `upload, finalize` + offset 0, interaction body exactly
  `{"model": "models/gemini-3.5-transcribe", "input": [{"type": "file",
  "file_uri": …}], "generation_config": {"transcription_config":
  {"language_codes": ["ar"]}}}`, and no `generateContent` / `inline_data` /
  `candidates` string anywhere in any request. All pass.
- Code grep over candidate + tests: `generateContent` appears only in
  comments/docstrings stating it is NOT used and in a test asserting its
  absence; `candidates[]` appears nowhere as a parsed shape. The old
  `GEMINI_API_URL_TEMPLATE` is gone from `config.py`; the new
  `GEMINI_FILES_UPLOAD_URL` / `GEMINI_INTERACTIONS_URL` /
  `GEMINI_API_REVISION` constants are present.
- The mocked tests assert the corrected shape (3-call sequence, headers,
  raw-bytes finalize, interaction body, `outputs[]` / `output_text` /
  `steps` variants, upload/interaction failure modes) — they no longer
  mirror the old wrong shape. The `test_gemini_parses_steps_shape_as_fallback`
  fixture uses steps without annotations, so it passes.
- No real Gemini call is claimed and none was made by me: no
  `GEMINI_API_KEY` value exists anywhere in the group (only the test
  literal `"fake-key-for-test"`), no key in my environment, and the
  no-key path raises `ProviderNotConfiguredError` naming `GEMINI_API_KEY`
  (my probe). GAP-1 (§6) records the still-owed real call and all three
  doc ambiguities honestly: (a) `Api-Revision: 2026-05-20` — transcribe
  guide omits it, Files/get-started REST examples send it (the provider
  sends it, configurable via `SELENA_STT_GEMINI_API_REVISION`); (b) input
  item shape — `{"type": "file", "file_uri"}` (transcribe guide) vs
  `{"type": "audio", "uri", "mime_type"}` (Files guide; the provider sends
  the transcribe guide's shape); (c) exact Interaction response JSON —
  provider reads `outputs[]` first, then `output_text`, then `steps`. All
  three are genuine disagreements I confirmed in the fetched pages.
  `in_progress` → `ProviderError` (no async polling) is also named.

### R1 (new, minor) — `_extract_text` steps fallback duplicates text when word_info annotations are present

Feeding `_extract_text` Google's own REST parse-output example JSON
(transcribe guide, `steps[].content[].text = "Hello world"` with two
`word_info` annotations `"Hello"` / `"world"`) returns
`"Hello worldHelloworld"` — the walk appends the content-level text and
then recurses into `annotations` and appends each word text as well.
My probe asserts `== "Hello world"` and fails with exactly that string.
Impact is bounded: the fallback is only reached when `outputs[]` AND
`output_text` are both absent, and the provider never requests word
timestamps/diarization (the features that produce annotations), so the
default path is unaffected — but the fallback the report claims ("steps
tree as fallback") is wrong for precisely the response shape Google
documents in its parse-output example. Fix: in `_walk`, do not recurse
into `annotations` (or collect only content-level `text`).

### Observations on D1 (not conditions)

- O-D1a: the language hint sends the base code (`["ar"]` for `ar-EG`
  input) because `transcribe()` normalises to base + dialect hint before
  the provider sees it. Google's `language_codes` are BCP-47 codes and
  its supported list names `ar-EG` specifically; bare `ar` is a valid
  BCP-47 tag and plausibly accepted, but which the server prefers is
  unproven — fold into GAP-1's real-call checklist, not a separate item.
- O-D1b: the finalize POST sets no `Content-Type` (urllib defaults to
  `application/x-www-form-urlencoded`); Google's curl finalize likewise
  sets none. Mock-verified only; unproven live, same GAP-1 bucket.

## D2 — AssemblyAI row — FIXED — Verified

AssemblyAI's own docs (fetched today) confirm the corrected row:
Universal-3.6 Pro Realtime, **32 languages including Arabic** with native
mid-sentence code-switching, **$0.45/hr**, page updated
2026-11-09T22:09:09Z. The `transcribe.py` module docstring and REPORT §2
row both now state streaming covers Arabic and the rejection rests on
vendor/cost/cloud grounds (new vendor + new key + cloud-only), with
AssemblyAI recorded as second fallback after Deepgram Nova-3 (`ar-EG`).
No stale "English-only streaming" wording remains in either place.

## D3 — Duration cap for non-WAV — FIXED — Verified

My own synthetic containers (builders written independently, not copied
from the tests) all measure correctly via `audio_duration_seconds()`:
FLAC 7200s (STREAMINFO), Ogg/Opus 7200s (granule / 48 kHz), MP3 Xing
3000 frames = 78.37s exact, MP3 without Xing 200 frames ≈ 5.21s
(bitrate estimate), MP4/mvhd 7200s for both version 0 and version 1,
WebM/EBML 7200s. `transcribe()` rejects too-long FLAC / Ogg / MP3-Xing /
WebM / MP4 at a 3600s cap with **0 provider calls** (stub `calls == []`),
and the WAV cap still fires (regression check). The MP3 no-Xing estimate
uses total-bytes / lowest-sampled-bitrate, so it errs towards too-strict
— the safe direction for a guard (my 64 kbps probe: estimate 1042.5s vs
the 522s of audio in my oversized-frame fixture, i.e. it over-estimates,
as designed). The honest residual is documented in code, in REPORT §1
and §5, and proven by a test: a container whose duration cannot be
measured at all (unrecognised/truncated) falls back to the 25 MiB size
cap only — my probe confirms the provider is still called once in that
case. That is the stated limitation, not a silent bypass.

## D4 — `transcript_path_for` sanitisation — FIXED (core), residuals R2–R3

- Path validation: both components must match
  `^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$` before interpolation, else
  `ValueError` fail-closed. My probe: **21 hostile user_ids rejected**
  (`../etc`, `..`, `.`, `a/b`, `a\b`, `u_x/../../etc/passwd`, `/abs`,
  empty, spaces, `!`, `;`, non-ASCII, 129-char, `USER/../../`,
  leading `-`/`_`, `u..x`) and **5 hostile record ids rejected**;
  **6 plain ids accepted** with the exact expected path
  (`/srv/selena-users/su_<id>/transcripts/<id>.txt`).
- No traversal is possible through this function as probed.

### R2 (new, trivial) — the regex `$` accepts one trailing newline

`transcript_path_for("u_abc\n", "abc123")` returns
`"/srv/selena-users/su_u_abc\n/transcripts/abc123.txt"` — Python `$`
matches before a trailing `\n`, so a single trailing newline slips the
allowlist (I confirmed `"u_abc\r\n"` is correctly rejected). This is NOT
a traversal — a newline cannot escape the directory — it only admits a
weird directory name. Fix: anchor with `\Z` (or `\A…\Z`).

### R3 (new, minor) — upload validates `user_id` only AFTER transcribing

`handle_transcribe_upload("../etc", "note.wav", …, provider=stub)` raises
`ValueError` as required, but the stub provider was already called once
(`stub.calls == 1` when the error surfaces) — transcription runs first
and `transcript_path_for` is only reached when building the record. The
fixer's §8 wording ("raises before any path is produced") is literally
true, but the fail-fast property does not hold: a hostile id burns a
(real, billable in production) transcription call before being rejected.
The fixer's own test (`test_upload_with_hostile_user_id_is_rejected`)
asserts only that it raises, not the call count. Fix: validate `user_id`
at the top of `handle_transcribe_upload` before `transcribe()`.

## Regression / hygiene spot-checks — all PASS

- **Full logic suite:** 82 passed, 3 skipped (see table above) — no regression.
- **Real-engine:** 3/3 in my own venv (see above).
- **§36 passthrough + empty guard:** my probe ran two silence turns
  (`u_ALICE_1`, `u_BOB_2`) — runner never called, both `status "empty"`,
  `user_message` exactly `لم أسمع شيئًا، جرّب التحدث مجددًا.` (voice-turn
  tests 6/6 also pass).
- **De-link:** 0 files in the group tree have link-count ≠ 1.
- **Contract still spec-only:** 0 `.tsx`/`.ts`/`.js`/`.jsx` files in the
  candidate; Selena side remains the single `.md` spec.
- **No live writes / no deploys / no restarts** by this review; all my
  work (scratch copy, venv, probes) lives under
  `~/workspace/.tmp-g1-delta/`. No key material anywhere in the group.
- **No `candidates[]` parse path** remains anywhere in candidate or tests.

## Claim classification (delta reviewer's)

| Claim | Class | Basis |
|---|---|---|
| D1 core: Gemini rewritten to Files API → Interactions API, no generateContent/inline_data/candidates path | **Verified** | Code read + Google docs fetched by me + my own 3-call mock + grep |
| Gemini mocked tests assert the corrected shape | **Verified** | Test read + full suite green; my independent mock agrees |
| Gemini backend as a whole (live) | **Partially Verified** | No key, no real call; GAP-1 + its three ambiguities honestly recorded; R1 in the steps fallback |
| D2 AssemblyAI correction | **Verified** | AssemblyAI's own docs fetched today; docstring + REPORT row both corrected |
| D3 duration cap for all measurable containers | **Verified** | My own fixtures for FLAC/Ogg/MP3/MP4/WebM + 0-call rejections; WAV intact |
| D3 residual (unmeasurable → size cap only) honestly documented | **Verified** | Code + REPORT + test + my probe |
| D4 hostile ids cannot escape the per-user directory | **Verified** | 21 hostile user_ids + 5 hostile record ids rejected, plain ids accepted |
| D4 validation fully fail-fast / fully strict | **Partially Verified** | R2 (trailing `\n` slips) and R3 (upload transcribes before validating) |
| Per-file counts 47/29/6 (vs original wrong 31/8) | **Verified** | My fresh re-runs collect exactly 47/29/6 |
| Logic suite 82 passed, 3 skipped | **Verified** | My fresh re-run, exact |
| Real-engine 3/3 | **Verified** | My own venv, transcripts byte-identical |
| §36 passthrough + empty-transcript guard intact | **Verified** | My probe + voice-turn tests |
| De-link / spec-only contract / no live writes | **Verified** | Link counts, file-type scan, scratch-only work |

## Conditions for full PASS (R1–R3 + N1)

- **R1:** fix `_extract_text`'s steps walk so annotation texts are not
  double-counted (do not recurse into `annotations`); add a test using
  Google's own annotated-steps example JSON; re-run the suite.
- **R2:** anchor `_SAFE_PATH_COMPONENT` with `\Z` (not `$`); add
  `"u_abc\n"` to the hostile-id parametrisation.
- **R3:** validate `user_id` (via `transcript_path_for` or
  `_safe_component`) at the top of `handle_transcribe_upload`, before
  `transcribe()` is called; assert in the hostile-upload test that the
  provider was never called.
- **N1 (record):** update REPORT §7 file list to 47 / 29 / 6.
- Re-run the full logic suite after the fixes; no re-review of the
  local engine is needed (untouched, re-proven here).

## Verdict rationale

All four defects from the first review are fixed where it matters: the
Gemini backend now implements the documented Files → Interactions flow
(verified against Google's own pages, not the fixer's word), the
AssemblyAI rationale is current, the duration cap covers every measurable
container with 0-call rejections, and hostile user ids cannot escape the
per-user directory. The three residuals I found are all small, all in
the fix round's own new code, and none affects the default local path,
the suite (82/82 logic, 3/3 real-engine, all reproduced by me), or the
security property D4 was about. CONDITIONAL PASS with R1–R3 (+ N1) named
above; CLEAN PASS once those four small items are done and the suite
re-runs green.
