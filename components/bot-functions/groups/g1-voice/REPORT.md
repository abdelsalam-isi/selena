# G1 — Voice completion (function 8: end-to-end speech-to-text) — REPORT

**Status: CANDIDATE ONLY. Not deployed, not live-proven on the Selena
host, not reviewed. Nothing in this directory was written to any live
tree; no service was restarted, no live file was modified.**
**Date:** 2026-11-11. **Fix round:** 2026-11-11 (~03:30–04:00 EET) —
reviewer conditions C1–C4 (defects D1–D4, see REPORT §8 / REVIEW.md)
addressed in the candidate; re-review owed. **Scope:** MAPPING.md function 8 row — voice is
LIVE via Gemini Live (Live Mode), but end-to-end speech-to-text was
ENTIRELY MISSING (Phase 8.4 design-only, explicitly not in W23).

## 1. What was built

Group dir: `~/workspace/selena-bot-functions-20261111/groups/g1-voice/`

### (a) STT engine — `candidate/hermes/stt/transcribe.py` (new)

`transcribe(audio_bytes, language) -> {text, segments, language}`,
plus metadata keys (`provider`, `model`, `audio_seconds`,
`processing_seconds`, `model_load_seconds`, `dialect_hint`).

- **Provider interface** (`SttProvider` protocol) + registry
  (`get_provider`): name, injected instance, or default from
  `SELENA_STT_PROVIDER`. Swapping backends is a one-class change.
- **`LocalWhisperProvider`** (default): faster-whisper (CTranslate2
  Whisper weights), lazy import + lazy model load, `vad_filter` with
  500 ms min-silence (kills Whisper's known silence hallucinations),
  audio via `BytesIO` (PyAV decode, no system ffmpeg).
- **`GeminiTranscribeProvider`**: Gemini 3.5 Transcribe
  (`gemini-3.5-transcribe`) via stdlib `urllib` REST — Files API
  resumable upload (`POST /upload/v1beta/files`, session URL from
  the `x-goog-upload-url` header, raw bytes with
  `X-Goog-Upload-Command: upload, finalize`) then
  `POST /v1beta/interactions` with
  `{"model": "models/gemini-3.5-transcribe", "input": [{"type":
  "file", "file_uri": <uploaded URI>}]}` and an optional
  `transcription_config.language_codes` hint; transcript read from
  the Interaction response (`outputs[]` text, `output_text`, or
  the `steps` tree as fallback). No new dependency. An earlier
  version of this provider used `generateContent` with inline
  base64 audio — that shape is WRONG for this model and was
  rewritten in the fix round (D1, §8). Still NOT live-proven: no
  key, no real call (GAP-1).
- **`StubProvider`**: deterministic test stand-in (records calls,
  returns canned text). Test-only; never selectable outside tests.
- **Guards in `transcribe()` before any provider is called:**
  empty input → `EmptyAudioError`; > 25 MiB → `AudioTooLargeError`;
  measurable duration > cap (default 1 h) → `AudioTooLongError`
  for WAV, FLAC, Ogg/Opus/Vorbis, MP3, MP4/M4A and WebM via
  `audio_duration_seconds()` (stdlib header parsing; MP3 without a
  Xing header uses a conservative lowest-sampled-bitrate estimate —
  see §8 D3); silence (16-bit PCM WAV at/below RMS 50, ≈ −56 dBFS) short-circuits
  to an empty transcript with `silence: True` and **zero** provider
  calls. A container whose duration cannot be measured at all
  (unrecognised/truncated) falls back to the size cap only — an
  explicit, documented limitation, not a silent bypass.
- **Language handling:** `None`/`"auto"` → auto-detect; `"ar-EG"` →
  base `"ar"` + `dialect_hint "ar-eg"` (Whisper only knows base
  languages); unknown-but-plausible ISO codes pass through.
- **MIME sniffing** from magic bytes (WAV/FLAC/Ogg-Opus/MP3/MP4/
  WebM) + duration probing via stdlib header parsing
  (`audio_duration_seconds()` — WAV via `wave`, FLAC STREAMINFO,
  Ogg granule, MP3 Xing/bitrate, MP4 mvhd, WebM EBML) — needed by
  the Gemini backend and the duration caps.
- `candidate/hermes/stt/config.py` (defaults + env overrides),
  `errors.py` (typed errors), `__init__.py` (public surface).

### (b) Voice-turn wiring — `candidate/hermes/stt/voice_turn.py` (new)

- `handle_voice_turn(user_id, audio_bytes, *, language, turn_runner,
  provider, ...)` → `{status, transcript, turn_payload, turn, user_message}`.
  Transcribes, then feeds the text into the turn pipeline through an
  **injected `turn_runner` callable** — the gateway owns the live
  runner (admission/quota/streaming) and the deploy ban forbids
  editing it, so the seam is the callable contract
  `turn_runner(user_id=..., text=..., source="voice", metadata=...)`.
- `build_text_turn_payload()` builds the payload the gateway hands
  to its existing turn-admission path: a typed text turn plus voice
  provenance (`source="voice"`, transcript metadata). Quota debits on
  the text turn through the existing quota path — nothing here
  invents billing.
- **Empty transcript → the runner is NEVER called** (`status="empty"`,
  Arabic user message `لم أسمع شيئًا، جرّب التحدث مجددًا.`). No empty
  turn is burned, no quota debited for silence.
- `user_id` passes through untouched (§36: a voice turn from user A
  is never admitted as user B). No filesystem, network or live
  gateway access from this module.

### (c) File-transcription surface — `candidate/hermes/stt/file_transcribe.py` (new)

- `handle_transcribe_upload(user_id, filename, audio_bytes, ...)` →
  transcript record `{id, user_id, filename, title, text, segments,
  language, audio_seconds, provider, model, transcript_path,
  created_at, stored}`. Extension allowlist (`wav mp3 m4a ogg opus
  webm flac`), engine size/duration caps enforced before any
  provider call. Default file model `medium` (better Arabic than the
  voice default `small`).
- `transcript_path` follows the per-user layout
  `/srv/selena-users/su_<id>/transcripts/<id>.txt` (same convention
  as the Sentinel workspace candidate). **This module writes no
  file** — persistence is via the injected `store` callable, so the
  candidate never touches a live filesystem. Both path components
  are allowlist-validated (`[A-Za-z0-9][A-Za-z0-9_-]{0,127}`) before
  interpolation, so a hostile `user_id` (e.g. containing `../`)
  raises `ValueError` instead of escaping the per-user directory
  (D4 fix, §8). Long files (> ~5 min)
  SHOULD run as a background task via the task store (function 6) —
  stated in the module + frontend contract, not faked here.
- This is function 19's transcription piece, on the same engine.
  G4 must not build a second engine.

### (d) Selena contract — `candidate/selena/VOICE-INPUT-CONTRACT.md` (spec only)

Minimal Selena-side change: mic button in the compose box, transcript
chip **inside** the compose box (owner rule 2026-11-01) editable before
send, never auto-send; `POST /v1/stt/voice-turn` and
`POST /v1/stt/transcribe-file` endpoint shapes for the gateway route;
empty/silence and error display rules; no provider/model/timing
details on any user-facing surface. **No web-tree code was written**
— Selena is frontend-only; this is a spec for the frontend build.

### Deliberately NOT built / NOT touched

- Live Mode / Gemini Live (live — untouched, not rebuilt).
- Task store / continue-after-close (function 6 — exists as a
  candidate, not mine; referenced only as the async runner for long
  files). Video generation / video-forge (live — untouched).
- No gateway route, no turn-runner edit, no foundation-tree edit.
  No `cp -r` de-link was needed: nothing here extends an existing
  candidate tree — the engine is a new `hermes/stt/` package.

## 2. Provider choice — researched BY MEANING

Conceptual need, not keywords: transcribe short Egyptian-Arabic /
English-code-switched voice notes into chat text, plus longer
uploaded recordings (lectures), under Selena's constraints — privacy
(§36, audio is sensitive), no new vendor unless justified, Arabic
dialect accuracy, cost, and a CPU-only host with no proven GPU.

| Candidate | Verdict | Why (meaning-match) |
|---|---|---|
| **faster-whisper, local (CHOSEN, default)** | ✅ | Whisper = best-known multilingual open ASR; local = audio never leaves the server, no per-minute fee, no new credential. 4× faster than reference Whisper, int8 CPU path. Voice turns are short — `small` suffices; files get `medium`. |
| **Gemini 3.5 Transcribe (BUILT as 2nd backend)** | ✅ cloud option | Same vendor + credential family as live Gemini Live. 85+ languages, auto-detect, mid-sentence code-switching, speaker diarization + word timestamps for files. Best code-switching fit. Needs Gemini key (GAP-1). Implemented on the documented Files API → Interactions API flow (D1 fix, §8); the earlier `generateContent` shape was wrong for this model. |
| Deepgram Nova-3 | ⏸ recorded fallback | The ONLY candidate with explicit Egyptian-dialect models (`ar-EG` + 16 other Arabic variants) and sub-300 ms streaming. Rejected for v1: new vendor + new key + cloud-only, and the local engine already covers the need. If Egyptian-dialect accuracy proves insufficient live, swap it in via the provider interface. |
| OpenAI Whisper API | ❌ dominated | Same Whisper weights as local, but new vendor + new key + audio leaves the server + $0.006/min + 25 MB cap + file-only (no streaming). Strictly worse than local for Selena. |
| AssemblyAI | ❌ by meaning (CORRECTED 2026-11-11, D2) | Streaming DOES cover Arabic now — Universal-3.6 Pro Realtime, 32 languages incl. Arabic with native mid-sentence code-switching (AssemblyAI docs, updated 2026-11-09). The old "streaming is English-only (mid-2026)" reason is stale and no longer the basis. Rejection stands on vendor/cost/cloud grounds: new vendor + new key + cloud-only, and the local engine already covers the need. If Egyptian-dialect accuracy proves insufficient live, Deepgram Nova-3 (`ar-EG`) remains the first fallback; AssemblyAI is now the second. |
| Rooya / DeepSeek | ❌ by meaning | Text-only LLMs — no audio input exists at all. |
| Web Speech API | ❌ by meaning | Browser-only, Chrome-dependent, no server-side file transcription. Not a Hermes engine. |

Key external facts (secondary sources, Partially Verified — see §5):
Whisper large-v3 Arabic MSA WER < 15%, dialects 25–40% (cloud.net.sa
guide); faster-whisper ~4× faster, int8 CPU, large-v3 RTF ~2.5 on a
desktop i9 (runaihome.com); Whisper API $0.006/min, 25 MB cap
(OpenAI pricing via brasstranscripts.com); Deepgram Nova-3 Arabic
17 variants incl. ar-EG (munsit.com comparison); Gemini 3.5
Transcribe 2.6% WER non-streaming, 4.0% streaming per Artificial
Analysis, 85+ languages, 1 h/request (Google AI Studio docs,
izood.net). All vendor WER/latency numbers are vendor- or
third-party-published, not measured by us.

## 3. Tests run + results

Test command (logic): `python3 -m pytest tests -q`
Test command (real engine): `RUN_REAL_STT=1 .venv/bin/python -m pytest tests/test_local_whisper_live.py -s -q`

| Suite | Result |
|---|---|
| `tests/test_transcribe.py` (language normalisation, MIME sniff, WAV + non-WAV duration probes, stub contract shape, base-language + dialect hint, auto-detect, empty/oversize/too-long incl. MP3/FLAC/Ogg/WebM, silence short-circuit, audible-tone negative, provider resolution, Gemini no-key + mocked Files→Interactions flow + response-shape variants + upload/interaction failures, steps fallback ignores `word_info` annotations — fix round 2, §9) | **48 passed** |
| `tests/test_voice_turn.py` (transcript feeds runner with exact text + untouched user_id; silence → runner never called + Arabic message; whitespace-only → empty; no runner → `transcribed` + payload; empty audio propagates; payload shape) | **6 passed** |
| `tests/test_file_transcribe.py` (full record shape + per-user path; unique ids; store callable; non-audio extensions + missing filename rejected; empty audio; all 7 extensions accepted; hostile user_id / record_id rejected, plain ids accepted; hostile `user_id` with trailing newline rejected; hostile upload makes zero provider calls — fix round 2, §9) | **30 passed** |
| **Logic total (fix round 2 re-run, 2026-11-11, system Python 3.12.3 / pytest 9.2.0 — from the group dir AND from a fresh copy in scratch; see §9)** | **84 passed, 3 skipped in 0.27 s** |
| `tests/test_local_whisper_live.py` (real faster-whisper, opt-in; fresh venv from `requirements.txt`, models already cached — no download needed) | **3 passed, 0 failed in 6.92 s** |

Logic counts moved 45 → 82 (+37 new tests: 20 in `test_transcribe.py`
— 13 duration-probe / cap tests + 7 Gemini-flow tests — and 17 in
`test_file_transcribe.py`, all D4). Note: the original REPORT's
per-file counts (31 / 8) were wrong; the original total of 45 was
right (27 + 12 + 6, the 7-extension parametrize counted singly in
the report). The 3 skipped are the real-engine tests when
`RUN_REAL_STT` is unset. Fix round 2 (delta residuals R1–R3 + N1,
§9): 82 → 84 (+1 in `test_transcribe.py`, +1 collected in
`test_file_transcribe.py` via the new hostile-id parametrize case);
per-file counts are now 48 / 30 / 6.

### Real-engine evidence (Verified — run in this environment)

Engine: faster-whisper 1.2.1 + av 12.3.0, Python 3.12, sandbox VM
(4 vCPU, 8 GiB RAM, 1.5 shared CPUs — NOT the Selena host).
Fixtures: real LibriSpeech 16 kHz mono WAVs, public-domain read
speech (female `103-1240-0000`, 14.09 s; male `1034-121119-0000`,
7.88 s), downloaded from homepages.inf.ed.ac.uk.

- **Female, `tiny`:** 14.09 s audio → *"Chapter 1, Mrs. Rachel Lind
  is surprised. Mrs. Rachel Lind lived just where the avonly main
  road dipped down into a little hollow, fringed with alters and
  ladies' ear drops and traversed by a brook."* — 4.58 s wall,
  RTF ≈ 0.33 (includes model load). Coherent English; tiny-model
  errors visible (`avonly` for Avonlea, `alters` for alders).
- **Male, `tiny`:** 7.88 s → *"Chapter 99, the Law. We have seen how
  quietly..."* (utterance genuinely ends mid-sentence) — 5.74 s
  wall, RTF ≈ 0.73 (includes model load). Language detected `en`,
  probability 1.0, 2 segments.
- **Silence, `tiny`, via the provider directly** (bypassing the
  `transcribe()` guard, so the model itself is tested): 1 s digital
  silence → `""`. No hallucination.
- **`small` (the actual voice-turn default), cached model:** 14.09 s
  → *"CHAPTER I. Mrs. Rachel Lind is surprised. Mrs. Rachel Lind
  lived just where the Avonlea main road dipped down into a little
  hollow, fringed with alders and ladies' eardrops and traversed by
  a brook."* — 13.24 s engine time, RTF ≈ 0.94. Near-perfect
  (one word: `Lind` vs the book's `Lynde`).
- First `small` run took 208.7 s wall — that was the ~466 MB model
  download from Hugging Face, not transcription (the code measured
  load+download inside `processing_seconds`; fixed afterwards so
  `processing_seconds` now excludes one-time model load, reported
  separately as `model_load_seconds`).

**Fix-round re-run (2026-11-11 ~03:57 EET):** real-engine tests
re-run fresh from this tree in a new venv built from
`requirements.txt` (faster-whisper 1.2.1 + av 12.3.0; `tiny`/`small`/
`medium` already in `~/.cache/huggingface`, so no model download was
needed): **3 passed in 6.92 s**. Female `tiny` transcript
byte-identical to the claim above; wall 4.90 s, RTF 0.35 (vs 0.33
claimed, 0.42 reviewer's — same order, VM load). Male and silence
identical as well.

### Bugs found and fixed during the build (evidence the tests work)

1. **faster-whisper 1.2.1 + PyAV 19 = broken.** pip floats `av` to
   19.0.2; `model.transcribe()` then fails with
   `open() got an unexpected keyword argument 'metadata_errors'`
   (faster-whisper passes a kwarg PyAV 13+ removed). First real run
   failed 2/3 on this. Fixed by pinning `av==12.3.0` in
   `requirements.txt` with a comment recording the cause.
   Re-ran: 3/3 pass.
2. My own coherence assertion was over-strict (`isalpha` on every
   token rejected `Chapter 1,` / `Mrs.`). Relaxed to ≥ 80% alpha
   tokens — the transcript was correct, the test was wrong.
3. The silence real-engine test originally went through
   `transcribe()`, which short-circuits silence before the provider
   — it proved the guard, not the model. Changed to call the
   provider directly so the model + VAD are genuinely tested.

## 4. Environment notes (for the reviewer)

- System Python 3.12.3, pytest 9.2.0. `faster-whisper` / `google-genai`
  / `PyAV` were NOT installed; a candidate-local venv (`.venv`) was
  used for the real-engine runs only, with `TMPDIR` pointed at the
  group dir because `/tmp` is a 512 MB tmpfs at 93% full (first pip
  install died with `No space left on device` there).
- The venv, pip tmp and the Hugging Face model cache (`.hf-cache`,
  tiny + small ≈ 540 MB) were REMOVED after testing to keep the
  candidate lean. Reinstall: `python3 -m venv .venv &&
  .venv/bin/pip install -r requirements.txt` (~2 min), then the
  real-engine tests re-download the models.
- RTF numbers above are sandbox-VM numbers. The Selena host's CPU,
  RAM and load are different — host RTF is **Unknown** until measured
  there. `small` needs ~1 GB RAM (int8); `medium` ~5 GiB; `large-v3`
  ~8–10 GiB and is NOT a default. If the host cannot hold `small` +
  the gateway comfortably, the voice default should drop to `tiny`
  (75 MB weights, RTF ~0.33 here) — a one-line config change.

## 5. Claim classification

| Claim | Class | Basis |
|---|---|---|
| Engine + wiring + file surface built as specified, in the paths listed in §1 | Verified | Files exist in the group dir; 84 passed, 3 skipped in the logic suite |
| Local engine transcribes real English speech end-to-end with coherent output | Verified | 3/3 real-engine tests on LibriSpeech fixtures (§3) |
| `small` is near-perfect on clean read English; RTF ≈ 0.94 on this VM | Verified | Measured run (§3) |
| Silence yields empty transcript, no hallucination, no wasted call | Verified | Guard test + real-model silence test |
| Voice turn feeds the exact transcript text to the turn runner; empty never calls it | Verified | `test_voice_turn.py`, 6/6 |
| Gemini backend request shape is correct | Partially Verified | Shape now matches Google's published REST examples (Files API resumable upload → `POST /v1beta/interactions`, transcript from `outputs[]`/`output_text`/`steps`) and is verified against a mocked 3-call HTTP layer (§8 D1); NO key, NO live call yet, and two details in Google's own snippets disagree (see GAP-1) |
| 1 h duration cap enforced for all measurable containers | Verified | `audio_duration_seconds()` probes WAV/FLAC/Ogg/MP3/MP4/WebM; too-long rejection proven with 0 provider calls for MP3 (Xing), FLAC, Ogg, WebM (§8 D3). MP3-without-Xing is a conservative estimate, not exact; unmeasurable containers fall back to the size cap (documented) |
| Transcript path cannot escape the per-user directory | Verified | `transcript_path_for` allowlist-validates both components; 16 hostile-id cases raise `ValueError` (§8 D4, +1 in fix round 2) |
| Whisper Arabic accuracy (MSA < 15% WER, dialects 25–40%) | Partially Verified | Published third-party evaluations (§2); NOT measured by us |
| Arabic / Egyptian-dialect accuracy of THIS engine | Unknown | No Arabic speech fixture in this environment; must be re-proven with a real Arabic voice note (GAP-2) |
| Host RTF / RAM fit for `small`/`medium` on the Selena host | Unknown | Sandbox VM ≠ Selena host (GAP-4) |
| No live code touched, nothing deployed | Verified | All writes under the group dir; no live paths written |

## 6. Named gaps (what unblocks live proof)

- **GAP-1 — Gemini backend live proof needs a Gemini API key.**
  The backend is code-complete but has never made a real call: no
  `GEMINI_API_KEY` is available in this environment. The key that
  serves Live Mode presumably exists in Selena settings; the deploy
  owner must confirm the same key is reachable from Hermes and run
  one real `gemini-3.5-transcribe` call. Until then the Gemini
  backend is Partially Verified at best. Nothing was faked: without
  a key it raises `ProviderNotConfiguredError` naming the missing
  credential.
  - **D1 addition (fix round):** the first version of this backend
    implemented the WRONG endpoint (`generateContent` with inline
    base64 audio) for `gemini-3.5-transcribe`; it was rewritten to
    the documented Files API → Interactions API flow, but that
    rewrite is itself still only mock-verified. The first real call
    must settle three things the published docs leave ambiguous:
    (a) whether the Interactions request needs the
    `Api-Revision: 2026-05-20` header (transcribe guide omits it,
    Files/get-started REST examples send it — the provider sends
    it, configurable via `SELENA_STT_GEMINI_API_REVISION`);
    (b) the input item shape — `{"type": "file", "file_uri"}` per
    the transcribe guide vs `{"type": "audio", "uri", "mime_type"}`
    per the Files guide (the provider sends the transcribe guide's
    shape); (c) the exact Interaction response JSON — the provider
    reads `outputs[]` text first, then `output_text`, then the
    `steps` tree. If the real call returns `in_progress` for long
    files, async polling is not implemented and must be added then.
- **GAP-2 — Arabic accuracy is unproven.** No Arabic speech fixture
  exists in this environment, and the owner/user speaks Egyptian
  Arabic with English code-switching. Before any live claim about
  Arabic: record 2–3 real voice notes (short MSA sentence, Egyptian
  dialect sentence, mixed Arabic+English sentence) and transcribe
  with `small` and `medium`; if dialect WER is poor, evaluate
  Deepgram Nova-3 (`ar-EG`) as the swap-in (interface already
  supports it). The `tiny` model's dialect errors in English
  (`avonly`/`alters`) are a warning, not a verdict — `small` fixed
  both on the same audio.
- **GAP-3 — Owner decision owed: does file transcription debit the
  token quota?** Current candidate: no debit for transcription
  itself; the follow-up chat turn debits normally. Audio-minutes are
  recorded (`audio_seconds`) so a future per-minute price has the
  number. Needs an owner decision before the route goes live.
- **GAP-4 — Host fit unknown.** Measure `small` (voice) and `medium`
  (file) RTF + peak RSS on the Selena host before deploy; if the host
  is tight, voice default drops to `tiny` (config-only change).
- **GAP-5 — Gateway route + frontend build are not in this candidate.**
  The Hermes route (`POST /v1/stt/voice-turn`,
  `POST /v1/stt/transcribe-file`) is a thin adapter over
  `handle_voice_turn` / `handle_transcribe_upload` (spec in
  `candidate/selena/VOICE-INPUT-CONTRACT.md`), and the Selena mic
  button + transcript chip are a frontend build. Both are owed by
  the deploy/integration owner, not by G1. Live-browser proof (real
  mic → transcript chip → turn) is still entirely owed.

## 7. Files (complete list)

```
groups/g1-voice/
  README.md
  REPORT.md                          (this file)
  requirements.txt                   (faster-whisper==1.2.1, av==12.3.0)
  candidate/
    hermes/__init__.py               (empty)
    hermes/stt/__init__.py           (public surface)
    hermes/stt/transcribe.py         (engine, providers, guards)
    hermes/stt/voice_turn.py         (voice-turn wiring)
    hermes/stt/file_transcribe.py    (file-transcription surface)
    hermes/stt/config.py             (defaults + env overrides)
    hermes/stt/errors.py             (typed errors)
    selena/VOICE-INPUT-CONTRACT.md   (frontend spec, no web-tree code)
  tests/
    conftest.py
    test_transcribe.py               (48 tests)
    test_voice_turn.py               (6 tests)
    test_file_transcribe.py          (30 tests)
    test_local_whisper_live.py       (3 real-engine tests, RUN_REAL_STT=1)
    fixtures/
      librispeech-female-103-1240-0000.wav   (14.09 s, 440 KiB)
      librispeech-male-1034-121119-0000.wav  (7.88 s, 246 KiB)
```

No live writes, no deploys, no restarts were performed. The deploy ban
stands. Reviewer: I do not claim PASS — the evidence above is for
independent verification.

## 8. Fix round — reviewer conditions C1–C4 addressed (2026-11-11)

Independent review (REVIEW.md, verdict CONDITIONAL PASS) found one
material defect (D1) and three minor ones (D2–D4). All four were
fixed in the candidate only; nothing live was touched. No other
group's code was touched; no G4 files were touched.

### D1 (MATERIAL, C1) — Gemini backend rewrote to the correct API

- **Files:** `candidate/hermes/stt/transcribe.py`
  (`GeminiTranscribeProvider` rewritten), `candidate/hermes/stt/config.py`
  (new `GEMINI_FILES_UPLOAD_URL`, `GEMINI_INTERACTIONS_URL`,
  `GEMINI_API_REVISION`; the old `GEMINI_API_URL_TEMPLATE`
  `generateContent` URL is gone), `tests/test_transcribe.py` (Gemini
  section rewritten: 4 tests → 11).
- **What changed:** the provider no longer POSTs `generateContent`
  with inline base64 audio or parses `candidates[].content.parts[].text`
  — that shape belongs to general multimodal Gemini models, not to
  `gemini-3.5-transcribe`. It now does the documented flow, verified
  against Google's own pages fetched 2026-11-11
  (aistudio.google.com/docs/transcribe and /docs/files, plus the
  Interactions API reference): (1) Files API resumable upload —
  `POST /upload/v1beta/files` with `X-Goog-Upload-Protocol:
  resumable` / `X-Goog-Upload-Command: start`, session URL from the
  `x-goog-upload-url` response header, raw bytes PUT with
  `X-Goog-Upload-Command: upload, finalize`, file URI from
  `{"file": {"uri": ...}}`; (2) `POST /v1beta/interactions` with
  `{"model": "models/gemini-3.5-transcribe", "input": [{"type":
  "file", "file_uri": <uri>}]}` plus `generation_config →
  transcription_config → language_codes` (the caller's base language
  as a hint; omitted for auto-detect); (3) transcript from the
  Interaction response — `outputs[]` entries of `type "text"` first,
  then a top-level `output_text`, then the `steps` tree as a
  fallback. A `failed` status raises `ProviderError`; an
  `in_progress` status raises `ProviderError` (async polling is not
  implemented — see GAP-1). The mock tests assert the full 3-call
  sequence, the upload headers, the raw-bytes finalize body, the
  interaction body (model, file URI, language hint), and that no
  `generateContent` URL or `inline_data` appears anywhere in the
  flow. Choice made and documented: Files API + Interactions API
  (the documented route for this model), not a retarget to a general
  audio model.
- **Still owed:** a real call with a key (GAP-1, extended above) —
  no `GEMINI_API_KEY` exists in this environment, so no real call was
  made and none is claimed. Residual doc ambiguities are named in
  GAP-1, not papered over.

### D2 (minor, C4) — AssemblyAI rationale corrected

- **Files:** `REPORT.md §2` (table row) and
  `candidate/hermes/stt/transcribe.py` (module docstring).
- **What changed:** "Streaming is English-only (mid-2026)" replaced
  with the current fact, verified against AssemblyAI's own docs on
  2026-11-11 (assemblyai.com/docs/streaming/multilingual-transcription,
  updated 2026-11-09T22:09:09Z; Universal-3.6 Pro Realtime, 32
  languages incl. Arabic, native mid-sentence code-switching,
  $0.45/hr): streaming DOES cover Arabic now. The rejection stands,
  but on vendor/cost/cloud grounds (new vendor + new key +
  cloud-only), not language coverage. AssemblyAI is now recorded as
  the second fallback after Deepgram Nova-3 (`ar-EG`).

### D3 (minor, C2) — duration cap enforced for non-WAV audio

- **Files:** `candidate/hermes/stt/transcribe.py`
  (`audio_duration_seconds()` + per-container probes, exported in
  `__all__` and in `candidate/hermes/stt/__init__.py`),
  `tests/test_transcribe.py` (13 new duration/cap tests).
- **What changed:** `transcribe()` now enforces the cap from
  `audio_duration_seconds()` instead of the WAV-only
  `wav_duration_seconds()`. Probes are stdlib-only (no PyAV import —
  the entry point must stay importable without the heavy local
  backend) and never raise: FLAC (STREAMINFO total samples),
  Ogg/Opus (last-page granule / 48 kHz) and Ogg/Vorbis (granule /
  declared rate), MP3 (Xing/Info frame count = exact; otherwise a
  conservative estimate from sampled frame bitrates, taking the
  LOWEST sampled bitrate so the estimate errs towards too-strict),
  MP4/M4A (mvhd timescale + duration), WebM (EBML Segment Info
  Duration × TimestampScale). All probes are proven by tests on
  hand-built synthetic containers, including too-long rejection with
  0 provider calls for MP3 (Xing), FLAC, Ogg and WebM. Honest
  limitation, documented in code and in §1: a container whose
  duration cannot be measured at all (unrecognised/truncated)
  still falls back to the 25 MiB size cap only — proven by a test
  (`test_transcribe_unmeasurable_container_uses_size_cap_only`).

### D4 (minor, C3) — `transcript_path_for` sanitizes `user_id`

- **Files:** `candidate/hermes/stt/file_transcribe.py`
  (`_safe_component` allowlist), `tests/test_file_transcribe.py`
  (17 new tests).
- **What changed:** both path components are validated against
  `^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$` before interpolation; anything
  else raises `ValueError` fail-closed (no silent stripping, so a
  future id format must widen the pattern deliberately).
  15 hostile cases proven rejected (`../etc`, `..`, `a/b`, `a\b`,
  `u_x/../../etc/passwd`, `/abs`, empty, spaces, `!`, `.`, `;`, and
  hostile record ids), plain ids (`u_abc123`, `u_1`, uuid hex)
  still accepted, and an upload with a hostile `user_id` raises
  before any path is produced.

### Fix-round test evidence

- Logic: `python3 -m pytest tests -q` (system Python 3.12.3,
  pytest 9.2.0) → **82 passed, 3 skipped in 0.23 s** (was 45
  passed, 3 skipped; +37 tests). Per file: `test_transcribe.py`
  47, `test_file_transcribe.py` 29, `test_voice_turn.py` 6.
- Real engine: `RUN_REAL_STT=1 <venv>/bin/python -m pytest
  tests/test_local_whisper_live.py -s -q` in a fresh venv built
  from the group's own `requirements.txt` (faster-whisper 1.2.1 +
  av 12.3.0; `TMPDIR` pointed at `~/workspace/.tmp-g1-fix/` because
  `/tmp` is 100% full; models already cached, no download) →
  **3 passed in 6.92 s** (7.93 s wall). Female `tiny` transcript
  byte-identical to §3; RTF 0.35.
- No hardlinks in the group tree (all files link-count 1, verified
  before editing); all work stayed inside the group dir except the
  scratch venv under `~/workspace/.tmp-g1-fix/` (the reviewer's
  scratch `~/workspace/.tmp-g1-review/` was not touched, and no
  other group's code was touched). No live writes, no deploys, no
  restarts.

### Remaining gaps (unchanged, plus the D1 additions)

GAP-1 now includes the D1 follow-ups (real call still owed; three
doc ambiguities to settle). GAP-2 (Arabic/Egyptian accuracy
Unknown — no Arabic fixture), GAP-3 (owner decision: quota debit
for file transcription), GAP-4 (host RTF/RAM fit Unknown), GAP-5
(gateway routes + frontend build + live-browser proof) are
unchanged by this round.

## 9. Fix round 2 — delta-review residuals R1–R3 + N1 (2026-11-11)

Delta review (REVIEW-DELTA.md, verdict CONDITIONAL PASS) re-verified
D1–D4 and found three small residuals in the fix round's own new
code (R1–R3) plus one record nit (N1). All four are fixed in the
candidate only; nothing live was touched. No other group's code was
touched; no G4 files were touched; no real Gemini call was made and
none is claimed.

Baseline before this round (delta reviewer's fresh re-run, reproduced
here before editing): **82 passed, 3 skipped in 0.22 s** (per file
47 / 29 / 6).

### R1 (minor) — steps fallback double-counted annotated text

- **File:** `candidate/hermes/stt/transcribe.py`
  (`GeminiTranscribeProvider._extract_text`, the `_walk` helper).
- **Change:** `_walk` no longer recurses into `annotations` — the
  dict branch now iterates `node.items()` and skips the
  `"annotations"` key. A content item's `word_info` annotations
  repeat the same words as text, so walking them appended each
  word a second time. Only content-level `text` is collected now.
- **Test added:** `tests/test_transcribe.py ::
  test_gemini_steps_fallback_ignores_word_info_annotations` — feeds
  the mocked Gemini flow Google's own REST parse-output example
  shape (`steps[].content[].text == "Hello world"` with two
  `word_info` annotations `"Hello"` / `"world"`) and asserts the
  exact output `"Hello world"`.
- **Sensitivity proven:** the new test run against the pre-fix walk
  (in scratch only, candidate untouched) fails with exactly
  `assert 'Hello worldHelloworld' == 'Hello world'` — the string the
  delta reviewer reported.

### R2 (trivial) — `$` anchor accepted a trailing newline

- **File:** `candidate/hermes/stt/file_transcribe.py`
  (`_SAFE_PATH_COMPONENT`).
- **Change:** `^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$` →
  `^[A-Za-z0-9][A-Za-z0-9_-]{0,127}\Z` (Python `$` matches before a
  trailing `\n`; `\Z` matches only at the true end of string).
- **Test added:** `"u_abc\n"` added to the hostile-id parametrisation
  of `tests/test_file_transcribe.py ::
  test_transcript_path_rejects_hostile_user_id` (now 12 cases).
  Before the fix `transcript_path_for("u_abc\n", "abc123")` returned
  a path containing the newline; it now raises `ValueError`.
  (As the delta reviewer noted, this was never a traversal — a
  newline cannot escape the directory — only a weird directory name.)

### R3 (minor) — upload transcribed before validating `user_id`

- **File:** `candidate/hermes/stt/file_transcribe.py`
  (`handle_transcribe_upload`).
- **Change:** `_safe_component(user_id, "user_id")` is now the first
  statement of the handler, before the extension check and before
  `transcribe()` is called. `transcript_path_for()` still
  re-validates at record-build time as defence in depth.
- **Test strengthened:** `tests/test_file_transcribe.py ::
  test_upload_with_hostile_user_id_is_rejected` now holds a
  `StubProvider`, passes it in, and asserts `stub.calls == []` —
  zero provider calls — alongside the `ValueError`. Before the fix
  the same test (stub counted in scratch) showed `stub.calls == 1`:
  the transcription ran first and the error surfaced only after.

### N1 (record nit) — stale per-file counts in §7

- **File:** `REPORT.md` §7 file list.
- **Change:** `test_transcribe.py (31 tests)` → `(48 tests)`,
  `test_file_transcribe.py (8 tests)` → `(30 tests)`. §3's table and
  logic-total row were updated to the same current counts
  (48 / 30 / 6; 84 passed, 3 skipped) so the record does not go
  stale again in the same place. §8's fix-round-1 evidence
  (82 passed) is left as the historical record of that round.

### Fix-round-2 test evidence

- Logic, from the group dir: `python3 -m pytest tests -q`
  (system Python 3.12.3, pytest 9.2.0, `TMPDIR` pointed at
  `~/workspace/.tmp-g1-fix2/` because `/tmp` is 100% full) →
  **84 passed, 3 skipped in 0.37 s** (pytest time; 0.96 s wall
  incl. interpreter start). Per file: `test_transcribe.py` **48**,
  `test_file_transcribe.py` **30**, `test_voice_turn.py` **6**.
- Logic, from a fresh copy in scratch
  (`~/workspace/.tmp-g1-fix2/fresh-copy`, copied from the group dir
  after the fixes): same command → **84 passed, 3 skipped in
  0.27 s** (0.68 s wall); per-file collect 48 / 30 / 6. All 37
  files in the fresh copy have link-count 1.
- De-link (group dir, before editing): all files link-count 1 —
  no hardlinks to any other tree, so no fresh-tree copy was needed.
- Sensitivity: the 3 new/strengthened tests run against a
  scratch-only pre-fix revert (`~/workspace/.tmp-g1-fix2/oldwalk`)
  fail 3/3 (R1 with `'Hello worldHelloworld'`, R2 with the newline
  id accepted, R3 with the provider called once); they pass 3/3 on
  the fixed candidate.
- Real engine (untouched by this round, re-proven):
  `RUN_REAL_STT=1 <scratch venv>/bin/python -m pytest
  tests/test_local_whisper_live.py -s -q` in a fresh venv built from
  the group's own `requirements.txt` (faster-whisper 1.2.1 +
  av 12.3.0; pytest added by me — it is not in requirements.txt;
  `TMPDIR` pointed at `~/workspace/.tmp-g1-fix2/`) →
  **3 passed in 7.18 s** (8.19 s wall). Models already in
  `~/.cache/huggingface` (tiny/small/medium, 2.0 GiB) — no model
  download was needed. Female `tiny` transcript byte-identical to
  §3 (3.95 s wall, RTF 0.28); male identical; silence via the real
  model `""`.
- No live writes, no deploys, no restarts, no service stops. All
  work stayed inside the group dir except scratch under
  `~/workspace/.tmp-g1-fix2/` (fresh copy, pre-fix revert, venv).
  Other agents' scratch dirs were not touched, and `/tmp` was not
  used.

### Remaining gaps (unchanged)

GAP-1 (Gemini real call still owed; three doc ambiguities), GAP-2
(Arabic accuracy Unknown), GAP-3 (quota-debit decision), GAP-4
(host fit Unknown), GAP-5 (gateway routes + frontend + live-browser
proof) are unchanged by this round. The `§36` passthrough and the
empty-transcript guard were not touched; the delta reviewer
re-proved them in the same window (REVIEW-DELTA.md).
