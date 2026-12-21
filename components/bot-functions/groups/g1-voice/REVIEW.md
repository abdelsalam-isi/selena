# G1 — Voice (function 8: end-to-end STT) — INDEPENDENT REVIEW

**Reviewer:** independent reviewer (subagent, read-only; nothing in the group dir was modified).
**Verdict: CONDITIONAL PASS** — the shipped path (local engine + voice-turn wiring + file surface) is
proven end-to-end on real audio; the optional Gemini backend has a materially wrong request/response
shape for the model it names and must be fixed (C1), plus two small fixes (C2, C3) and one record
correction (C4). None of the conditions blocks the local engine; all of them block any claim about
the Gemini backend or the 1-hour cap as a general guarantee.
**Date:** 2026-11-11 (~03:05–03:20 EET). **Group dir:**
`~/workspace/selena-bot-functions-20261111/groups/g1-voice/`

## What I did (method)

- Read in full: `REPORT.md`, `README.md`, `requirements.txt`, all candidate files
  (`candidate/hermes/stt/transcribe.py`, `voice_turn.py`, `file_transcribe.py`, `config.py`,
  `errors.py`, `__init__.py`, `candidate/hermes/__init__.py`,
  `candidate/selena/VOICE-INPUT-CONTRACT.md`) and all four test files + `conftest.py`.
- Copied candidate + tests to a fresh scratch dir (`~/workspace/.tmp-g1-review/fresh`) and ran
  everything there — never against the group dir itself.
- `/tmp` was 100% full (512M tmpfs, 4.6M free) at review time, as warned. I did NOT touch `/tmp`
  or any other agent's files; `TMPDIR` was redirected to the workspace scratch dir.
- Ran my own independent probes (P1–P7 below) in the fresh copy, separately from the suite.
- Re-ran the real-engine tests in a fresh venv built from the group's own `requirements.txt`
  (`faster-whisper==1.2.1`, `av==12.3.0`; install + import verified), including a cached-`tiny`
  re-run and a `small` run.
- Spot-checked the provider-rationale claims against live web sources (see §7).

## Test results — my own fresh re-runs

| Suite | Result (mine, fresh copy) | Implementer's claim |
|---|---|---|
| Logic: `python3 -m pytest tests -q` (system Python 3.12.3, pytest 9.2.0) | **45 passed, 3 skipped in 0.22s** | 45 passed, 3 skipped — **reproduces exactly** |
| Real-engine: `RUN_REAL_STT=1 <venv>/bin/python -m pytest tests/test_local_whisper_live.py -s -q` | **3 passed in 40.14s** | 3 passed — **reproduces** |
| Cached-`tiny` re-run (my probe, female fixture) | wall 5.96s, RTF 0.42, transcript identical to claim | 4.58s, RTF ≈ 0.33 — same order; mine slower on a loaded VM (see note) |
| `small` run (my probe, female fixture, cached model) | wall 12.99s, RTF 0.92, transcript identical to claim | 13.24s, RTF ≈ 0.94 — **reproduces** |

Real-engine transcripts reproduced **word-for-word**, including the tiny-model errors and the
small-model corrections:

- tiny female: *"Chapter 1, Mrs. Rachel Lind is surprised. Mrs. Rachel Lind lived just where the
  avonly main road dipped down into a little hollow, fringed with alters and ladies' ear drops and
  traversed by a brook."* (identical to REPORT §3, `avonly`/`alters` included).
- tiny male: *"Chapter 99, the Law. We have seen how quietly..."* (identical).
- silence via the real model (provider called directly): `""` (identical, no hallucination).
- small female: *"CHAPTER I. Mrs. Rachel Lind is surprised. … Avonlea … alders … ladies' eardrops …"*
  (identical, including `Lind` vs the book's `Lynde`).

Notes on the numbers: my first real-engine run's female wall was 36.90s (RTF 2.62) because it
included the first-time `tiny` download (~75 MB from Hugging Face) — the same download-dominates-
first-run effect the implementer describes for `small`. After caching, the re-run is 5.96s. The
0.33-vs-0.42 RTF difference is VM load at run time (1.5 shared CPUs; 6.8/7.7 GiB RAM in use by
other agents when I ran it), not a code difference — the transcript is byte-identical, which is
the substantive claim. The `small` numbers reproduce within 2%.

## Per-area verification

### 1. STT engine (`transcribe.py`) — PASS (with D3 caveat on the duration cap)

- Contract shape `transcribe(audio_bytes, language) -> {text, segments, language}` + metadata
  (`provider`, `model`, `audio_seconds`, `processing_seconds`, `model_load_seconds`,
  `dialect_hint`) confirmed by code read and by the passing suite.
- Provider interface (`SttProvider` protocol) + registry (`get_provider`: name / instance /
  `SELENA_STT_PROVIDER` default) confirmed. Lazy import/load confirmed: `faster_whisper` is
  imported only inside `_load_model()`; constructing the provider loads nothing.
- **`small` is really the voice default:** confirmed in code — `config.DEFAULT_VOICE_MODEL =
  "small"` (env-overridable `SELENA_STT_VOICE_MODEL`), used by `get_provider("local")` and as
  `LocalWhisperProvider`'s default arg. File default is `medium` (`DEFAULT_FILE_MODEL`), as claimed.
- **Caps before any model call:** verified by code read AND by my probes P3 — oversize raises
  `AudioTooLargeError` and too-long raises `AudioTooLongError` with **0 provider calls recorded**
  (stub `calls == []`). Empty input raises before provider resolution. 25 MiB (`MAX_AUDIO_BYTES`
  = 26,214,400) and 1 h (`MAX_AUDIO_SECONDS` = 3600) defaults confirmed in `config.py`.
  Caveat: the duration cap only fires when a WAV duration is measurable — see D3.
- **Silence short-circuit:** verified by test + my probe P2/P3-equivalent — 16-bit PCM WAV at/below
  RMS 50 returns `text ""`, `segments []`, `silence: True`, `processing_seconds 0.0`, zero provider
  calls. The real-model silence test (provider called directly, bypassing the guard) also returns
  `""` — reproduced. VAD (`vad_filter`, `min_silence_duration_ms: 500`) is passed to the model.
  Limitation (disclosed honestly in the report): the guard is 16-bit-PCM-WAV-only; MP3/WebM
  silence goes to the model. Not a defect — recorded as observation O1.
- **`ar-EG` → base `ar` + dialect hint:** verified by test + my probe P5 — stub received language
  `"ar"`, result carried `dialect_hint "ar-eg"`. `None`/`""`/`"auto"` → auto-detect confirmed.
- **MIME sniffing + WAV duration via stdlib:** confirmed (magic-byte table for WAV/FLAC/Ogg/MP3/
  MP4/WebM; `wave` module for duration). Fixture durations I measured independently: female
  14.09s, male 7.88s — match the report.
- **Metrics exclude model load:** verified — `LocalWhisperProvider.transcribe()` records
  `load_seconds`, then resets `started` before transcribing; `processing_seconds` excludes load.
  My runs: tiny `model_load_seconds` 3.448 / `processing_seconds` 2.456; small 5.276 / 7.660.
  The implementer's "13.24s engine time" is wall (load + processing); mine is 12.99s wall. Consistent.
- **av pin / import:** `requirements.txt` pins `faster-whisper==1.2.1` and `av==12.3.0` with the
  `metadata_errors` cause recorded in a comment. My fresh venv installed exactly those versions
  and `import faster_whisper, av` succeeded (av 12.3.0). The PyAV-19 breakage was not re-triggered
  (no reason to install the broken combination), but the pin + the working import are verified.

### 2. Voice-turn wiring (`voice_turn.py`) — PASS

- `handle_voice_turn()` feeds the transcript into the turn pipeline via an injected `turn_runner`
  callable; no live gateway import, no filesystem/network access in the module. Confirmed by read.
- **§36 passthrough verified by probe, not by reading (P1):** I ran two turns with distinct user
  ids (`u_ALICE_1`, `u_BOB_2`) through a recording runner; the runner received each id untouched,
  with exact transcript text and `source="voice"`. No rewriting, no defaulting.
- **Empty transcript → runner NEVER called (P2):** silence input returned `status "empty"`,
  `turn None`, runner calls `[]`, and `user_message` exactly
  `لم أسمع شيئًا، جرّب التحدث مجددًا.` Whitespace-only stub text also yields `"empty"`. Confirmed.
- Payload shape (`build_text_turn_payload`: `user_id`, `text`, `source "voice"`, `channel
  "selena-chat"`, transcript provenance) confirmed. No-runner case returns `status "transcribed"`
  + payload, as specified. Empty audio propagates the error without calling the runner.
- Voice-turn duration default is 10 min (`MAX_VOICE_SECONDS` = 600), distinct from the engine's
  1 h file cap — matches the report's design.

### 3. File-transcription surface (`file_transcribe.py`) — PASS (with D4 caveat)

- Upload → transcript record shape confirmed (id, user_id, filename, title, text, segments,
  language, audio_seconds, provider, model, transcript_path, created_at, stored).
- **Same engine, no second engine:** confirmed — `handle_transcribe_upload` calls the same
  `transcribe()` from `transcribe.py` (with `model or DEFAULT_FILE_MODEL`, i.e. `medium`).
- **No file written by the candidate:** verified two ways — (a) code grep over the whole candidate
  tree finds no write-mode `open()`, `makedirs`, `shutil`, or write calls; (b) my probe P4 ran an
  upload with `store=None` and confirmed the working directory was unchanged and the record's
  `/srv/selena-users/su_u_X/transcripts/<id>.txt` path does not exist on disk. Persistence is
  only via the injected `store` callable; `stored` is `None` without a store, `True` when a store
  returns truthy.
- Extension allowlist (`wav mp3 m4a ogg opus webm flac`) confirmed — non-audio extensions and
  missing filename raise `UnsupportedAudioError` before any provider call; all 7 listed extensions
  accepted. Per-user path layout confirmed (`/srv/selena-users/su_<id>/transcripts/<id>.txt`).
- **G4 overlap:** none. I grepped `groups/g4-files-media/` — it explicitly states "Transcription
  is deliberately NOT here (G1 owns the speech engine)" (`candidate/hermes/g4/media/audio.py`)
  and its "transcript" is text-in/text-out meeting summarisation, not STT. The implementer's
  "G4 must not build a second one" instruction is already honoured by G4. No duplication exists.
- Caveat: `transcript_path_for` interpolates the raw `user_id` into the path — see D4.

### 4. Selena contract (`candidate/selena/VOICE-INPUT-CONTRACT.md`) — PASS

- Spec only: mic button in the compose box, transcript chip **inside** the compose box (owner
  rule 2026-11-01 honoured), editable before send, never auto-send, endpoint shapes for
  `POST /v1/stt/voice-turn` and `POST /v1/stt/transcribe-file`, empty/silence and error display
  rules, no provider/model/timing details on user-facing surfaces. Confirmed by reading.
- **No web-tree code was written:** confirmed — the candidate tree contains no `.tsx`/`.ts`/`.js`/
  `.jsx` file at all (`find` returned nothing); the Selena side is a single `.md` spec. The
  "Selena is frontend-only" boundary is respected.

### 5. Provider choice (researched by meaning) — MOSTLY SOUND, two rationale defects (D1, D2)

- Local faster-whisper as default: sound. No new credential, no per-minute cost, audio never
  leaves the server; the real-engine runs prove it works on this VM.
- DeepSeek/Rooya text-only rejection: **confirmed** — multiple sources agree DeepSeek's API
  accepts text only, no native audio input; voice needs an external STT layer.
- OpenAI Whisper API rejection: numbers **confirmed** — $0.006/min, 25 MB cap (multiple sources,
  incl. OpenAI's own pricing via secondary reports). The "same weights as local, strictly worse
  for Selena" reasoning holds. Observation O2: `whisper-1` was deprecated 2026-08-26 and leaves
  the API 2027-02-26 (successor `gpt-transcribe`, $0.0045/min) — the report's figures are still
  correct, but the deprecation is worth one line in the record; it does not change the decision.
- Deepgram Nova-3 as recorded fallback: **confirmed** — Deepgram's own docs list Nova-3 Arabic
  with 17 variants including `ar-EG` (Egyptian Arabic). The "only candidate with explicit `ar-EG`
  dialect models" claim is correct.
- Gemini 3.5 Transcribe as second backend: model id and 1 h/request ceiling **confirmed** real
  (Google's own transcription guide; multiple secondary sources), and the same-vendor/credential-
  family reasoning is sound — but the implemented request shape is wrong. See D1.
- AssemblyAI rejection: the stated reason is stale. See D2.
- No provider/model choice in the candidate depends on a vendor WER number; the vendor WERs in
  REPORT §2 are labelled Partially Verified, which is honest.

### 6. Bugs found & fixed during the build — VERIFIED where checkable

1. faster-whisper 1.2.1 + PyAV 19 (`metadata_errors` kwarg removed): pin `av==12.3.0` present in
   `requirements.txt` with the cause in a comment; fresh install + import works; real-engine
   tests pass. Verified.
2. Over-strict coherence assertion relaxed to ≥ 80% alpha tokens: present in the test file;
   the transcript it guards is real and coherent. Verified by inspection + passing run.
3. Silence real-engine test changed to call the provider directly (so it tests the model + VAD,
   not the guard): present in the test file and reproduced (`""`). Verified.
4. Model-load excluded from `processing_seconds`: verified in code and in my measured splits (§1).

## Defects

### D1 — MATERIAL: Gemini backend implements the wrong API for `gemini-3.5-transcribe`

`GeminiTranscribeProvider` POSTs to
`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-transcribe:generateContent`
with `contents[].parts[].inline_data` (base64 audio) + a text prompt, and parses
`candidates[].content.parts[].text`. That is the `generateContent` shape for general multimodal
Gemini models. The dedicated `gemini-3.5-transcribe` model does **not** use `generateContent`:
Google's own audio-transcription guide (aistudio.google.com/docs/transcribe) and three agreeing
secondary sources (dev.to/googleai guide, dev.to GDE field report, blog.laozhang.ai) all show the
same flow — upload the file via the Files API, then `client.interactions.create(
model="gemini-3.5-transcribe", input=[audio_file])`, i.e. REST
`POST https://generativelanguage.googleapis.com/v1beta/interactions`, reading `output_text`;
one source states explicitly "gemini-3.5-transcribe doesn't use generateContent; it uses the
Interactions API" and "The official documentation doesn't provide a base64 embedding example."
The mocked tests (`test_gemini_parses_transcript_from_mocked_response`, HTTP-error test) mock
`urllib.request.urlopen` and return a `candidates`-shaped body, so they prove only internal
consistency with the author's own wrong shape — they cannot catch this. The report's
"Gemini backend request shape is correct / Partially Verified" classification is therefore
**wrong as written**; the backend is code-complete against the wrong endpoint and would fail a
real call. Fix (C1): rewrite to Files API + Interactions API (note: this needs a two-step upload;
`urllib` multipart or the `google-genai` SDK), or retarget `generateContent` at a general Gemini
audio model and rename the provider/model accordingly. Either way, one real call with a key
(GAP-1) is still required before any live claim. This defect is confined to the optional cloud
backend — the default local path is unaffected, which is why this is CONDITIONAL PASS, not FAIL.

### D2 — MINOR: AssemblyAI rationale is stale (REPORT §2 / `transcribe.py` docstring)

"Streaming is English-only (mid-2026)" was true of the default `universal-streaming-english`
model in mid-2026, but AssemblyAI's current docs (updated 2026-11-09/10) show
Universal-3.6 Pro Realtime supporting **32 languages including Arabic with native mid-sentence
code-switching**, and Universal-Streaming Multilingual covering 6 European languages. The
rejection conclusion is still defensible (new vendor + cloud + cost), but the stated reason no
longer holds as written. Correct the row (C4): reject on vendor/cost/cloud grounds and note the
Pro-tier Arabic streaming exists; do not present "English-only streaming" as current fact.

### D3 — MINOR: the 1-hour duration cap is WAV-only, not general

`transcribe()` enforces `max_seconds` only when `wav_duration_seconds()` returns a value, i.e.
only for WAV input. For MP3/WebM/Opus/M4A the duration is `None` and no duration check runs —
only the 25 MiB size cap applies. A 25 MiB low-bitrate Opus file can hold well over an hour of
audio (e.g. ~3.5 h at 16 kbps) and would be accepted and transcribed. My probe P6 confirmed the
bypass with MP3-magic bytes (provider called, no duration error). Fix (C2): probe duration for
non-WAV containers (e.g. via PyAV, already a dependency of the local backend) or explicitly
document the cap as WAV-only and accept the size cap as the only bound for other containers.

### D4 — MINOR: `transcript_path_for` interpolates the raw `user_id` into a filesystem path

`"/srv/selena-users/su_%s/transcripts/%s.txt" % (user_id, record_id)` — the record id is a safe
`uuid4().hex`, but `user_id` is inserted verbatim. The candidate writes no file, so this is not
exploitable inside G1; but the gateway `store` implementation that trusts this path would inherit
any `/` or `..` in a user id. Fix (C3): validate/sanitize `user_id` in `transcript_path_for`
(or assert the ticket-derived id format at the gateway) before the route goes live.

### Observations (not defects)

- **O1** — Silence short-circuit is 16-bit-PCM-WAV-only (non-WAV silence reaches the model; VAD
  mitigates). Already disclosed honestly in REPORT §1. No action needed beyond keeping the
  wording when the contract is quoted.
- **O2** — OpenAI `whisper-1` deprecated 2026-08-26, removed 2027-02-26; successor `gpt-transcribe`
  ($0.0045/min). Report's $0.006/min + 25 MB figures remain correct; the rejection stands.
- **O3** — `normalize_language` passes through any plausible 2–3-letter code (e.g. `"xx"`) to
  Whisper, which may then error. Documented design choice; acceptable.
- **O4** — The Gemini provider ignores the `language` argument except to echo it back (the
  Interactions API auto-detects). Moot until D1 is fixed; keep language handling explicit in the
  rewrite.

## Gaps GAP-1…GAP-5 — assessment

The list is **complete and honest, with one omission**: it does not mention D1 (wrong Gemini
endpoint) — GAP-1 covers "no real call" but not "wrong endpoint". Add D1 as a named follow-up
to GAP-1.

- **GAP-1 (Gemini never made a real call; raises `ProviderNotConfiguredError` naming the key):**
  confirmed — code raises naming `GEMINI_API_KEY`; no key exists in this environment and none is
  embedded anywhere in the group (only `"fake-key-for-test"` literals in tests). Honest.
  **Extended by D1:** a real call would currently also fail on the endpoint, not just the key.
- **GAP-2 (Arabic/Egyptian-dialect accuracy Unknown; no Arabic fixture):** correctly classified
  as a gap, **not** a passing claim — and this is the right call. In a bot whose owner speaks
  Egyptian Arabic with English code-switching, Arabic accuracy is the single most important
  unproven property; the report states it plainly, the live test file states it in its own
  docstring, and no Arabic claim is made anywhere. The `tiny`-on-English errors (`avonly`/
  `alters`, fixed by `small` on the same audio) are correctly presented as a warning, not a
  verdict. Re-proof with 2–3 real Arabic voice notes (MSA, Egyptian dialect, mixed) before any
  live Arabic claim, as the report says.
- **GAP-3 (owner decision owed: does file transcription debit the token quota?):** correctly
  recorded as a decision, not smuggled in as a default — candidate debits nothing for
  transcription itself, records `audio_seconds` for a future price, and the follow-up chat turn
  debits normally. Honest.
- **GAP-4 (host RTF/RAM fit Unknown):** correctly Unknown. My `small` run succeeded on this sandbox
  VM (7.7 GiB RAM, 1.5 shared CPUs) with only ~970 MiB available at the time, which mildly
  supports host fit but proves nothing about the Selena host. Stays Unknown until measured there.
- **GAP-5 (gateway routes + Selena mic-button build + live-browser proof owed by the deploy/
  integration owner):** correct scoping — none of that is in this candidate, and none is claimed.

## De-link, hygiene, environment

- **De-link:** everything is new. All files in the group have link-count 1 (0 hardlinked files);
  no file was copied from a foundation/program tree — no cross-group file matches, no other group
  imports `hermes.stt` / `LocalWhisperProvider` (grep over all groups returns only G1 itself), and
  the only externally-sourced files are the two public-domain LibriSpeech fixtures. No de-linking
  was needed, and the implementer's statement to that effect is accurate.
- **No live writes / no deploys / no restarts:** confirmed — every file the implementer wrote sits
  under the group dir (candidate, tests, REPORT/README/requirements, plus `__pycache__` /
  `.pytest_cache` run artifacts). The candidate itself writes no files anywhere (grep + probe P4).
- **No plaintext credentials:** confirmed — grep for key patterns finds only the test literals
  `"fake-key-for-test"`. No `GEMINI_API_KEY` value is present anywhere in the group.
- **Permissions / SIGTERM:** the record shows one approved permission request
  (allow_once, approval `26de06e5-9a9f-428e-8540-52c91fef4fab`, requested 2026-11-11 00:44:16 UTC,
  decided 00:49:08 UTC) but the original command is **not retained** in the record, so its
  purpose cannot be verified from the record — it is consistent with the pip/model-download
  window but that is inference, not proof. No candidate claim depends on it: my fresh re-runs
  reproduced all logic and real-engine results with no permission granted. The reported SIGTERM
  process kill is not visible in any record I can read and likewise nothing depends on it; it is
  consistent with a probe server killed during testing. Neither item affects the verdict.
- **Model cache:** the downloaded weights are NOT part of the candidate (no `.venv` / `.hf-cache`
  in the group dir — the implementer's removal claim is true). The cache lives in the standard
  shared location `~/.cache/huggingface` (1.9 GiB before my run; `small` + `medium` were already
  present, `tiny` was not — my run downloaded `tiny`, ~75 MB, and it now sits there too). The
  real-engine tests therefore depend on that out-of-group cache **and** on network access on
  first run; the 45 logic tests depend on neither. This dependency is disclosed honestly in
  REPORT §4. Recorded here so the deploy owner knows the host will need the same download (or a
  pre-seeded cache) before first use.
- **No claim depends on a failed command:** the one first-run artefact I could check — the
  "first `small` run's 208s wall was the model download" — I did not directly re-run a `small`
  download (the model was already cached), so I classify it **Partially Verified**: plausible
  (466 MB model, unauthenticated HF download) and supported by my own observation that the
  first `tiny` run's 36.90s wall was dominated by its ~75 MB download, with the cached re-run
  at 5.96s. The fix it motivated (metrics excluding model load) is verified independently (§1).

## Claim classification (reviewer's, replacing §5 where noted)

| Claim | Class | Basis |
|---|---|---|
| Engine + wiring + file surface built as specified, in the listed paths | **Verified** | Files exist; 45/45 logic pass fresh; my probes P1–P5 |
| Local engine transcribes real English speech end-to-end, coherent output | **Verified** | 3/3 real-engine pass fresh; transcripts identical to claim |
| `small` near-perfect on clean read English; RTF ≈ 0.94 on this VM | **Verified** | My run: RTF 0.92, identical transcript |
| Silence → empty transcript, no hallucination, no wasted call | **Verified** | Guard test + real-model silence test, both reproduced |
| Voice turn feeds exact transcript to runner; empty never calls it | **Verified** | `test_voice_turn.py` 6/6 + my probes P1/P2 |
| §36: user id passes through untouched | **Verified** | My probe P1 with two distinct user ids |
| `small` is the actual voice default | **Verified** | `config.DEFAULT_VOICE_MODEL = "small"`; `get_provider` + provider default |
| Caps enforced before any model call | **Partially Verified** | Size + WAV-duration caps verified with 0 provider calls; duration cap is WAV-only (D3) |
| File surface writes no file; persistence via injected `store` | **Verified** | Code grep + probe P4 (cwd unchanged, path not created) |
| No G4 duplication; one shared engine | **Verified** | G4 explicitly defers transcription to G1 (grep) |
| Selena contract is spec-only; no web-tree code | **Verified** | Single `.md`; no `.tsx/.ts/.js/.jsx` in candidate |
| av pin fixes the PyAV-19 breakage; import works | **Verified** | Fresh venv install of pinned versions; import OK; 3/3 pass |
| Metrics exclude model load | **Verified** | Code (`started` reset after load) + measured splits |
| First `small` 208s wall was the model download | **Partially Verified** | Not directly re-run (model pre-cached); supported by my `tiny` download observation |
| Gemini backend request shape is correct | **NOT VERIFIED — incorrect as written** (D1) | Wrong endpoint for `gemini-3.5-transcribe` per Google's own docs + 3 agreeing sources; mocked tests mirror the wrong shape |
| Whisper Arabic accuracy (MSA < 15% WER, dialects 25–40%) | **Partially Verified** (as claimed) | Published third-party evaluations, not measured here; I did not independently re-verify the WER numbers |
| Arabic / Egyptian-dialect accuracy of THIS engine | **Unknown** (correctly classified) | No Arabic fixture; must be re-proven with real Arabic voice notes (GAP-2) |
| Host RTF / RAM fit for `small`/`medium` | **Unknown** (correctly classified) | Sandbox VM ≠ Selena host (GAP-4) |
| No live code touched, nothing deployed | **Verified** | All writes under the group dir; candidate writes no files |

## Conditions for full PASS

- **C1 (material, blocks any Gemini claim):** rewrite `GeminiTranscribeProvider` to the
  documented `gemini-3.5-transcribe` API (Files API upload → `POST /v1beta/interactions`,
  parse `output_text`) or retarget `generateContent` at a general Gemini audio model and rename
  accordingly; re-run its mocked tests against the corrected shape; then one real call with a key
  (GAP-1). Until then the Gemini backend must be described as "request shape unverified /
  incorrect as written", not "Partially Verified".
- **C2 (minor, blocks the 1 h cap as a general guarantee):** enforce the duration cap for
  non-WAV audio or document it as WAV-only.
- **C3 (minor, before the route goes live):** sanitize/validate `user_id` in
  `transcript_path_for` (or at the gateway) so a crafted id cannot escape the per-user directory.
- **C4 (record fix):** correct the AssemblyAI row in REPORT §2 and the `transcribe.py` docstring
  (streaming is no longer English-only as of Nov 2026); record D1 as an addition to GAP-1.

## Verdict rationale

The core of function 8 — a local STT engine that transcribes real speech, a voice turn that
feeds the exact transcript into the pipeline with §36 identity intact and never burns a turn on
silence, and a file-transcription surface on the same engine that writes nothing itself — is
real, complete, and independently reproduced, including the real-model transcripts word-for-word.
That earns more than a FAIL. The material defect (D1) sits entirely in the optional second
backend, which cannot run in any case without a key that does not exist here, and its fix is a
bounded rewrite against published docs — not a redesign. CONDITIONAL PASS with C1–C4 named above.
