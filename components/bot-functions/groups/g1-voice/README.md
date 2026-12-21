# G1 — Voice completion (function 8's missing part: end-to-end STT)

Candidate-only build. **No live code was touched, nothing was deployed,
no service was restarted.** See `REPORT.md` for evidence, the provider
rationale, test results and named gaps.

## What was built

| Piece | Path |
|---|---|
| STT engine: `transcribe(audio_bytes, language) -> {text, segments, language}` | `candidate/hermes/stt/transcribe.py` |
| Voice-turn wiring (transcript -> chat turn) | `candidate/hermes/stt/voice_turn.py` |
| File-transcription surface (upload -> transcript record) | `candidate/hermes/stt/file_transcribe.py` |
| Config + errors | `candidate/hermes/stt/config.py`, `errors.py` |
| Selena frontend contract (spec only — no web-tree code) | `candidate/selena/VOICE-INPUT-CONTRACT.md` |
| Tests (45 stub/logic + 3 real-engine, opt-in) | `tests/` |
| LibriSpeech fixtures (public-domain read speech) | `tests/fixtures/` |

Default provider: **local faster-whisper** (no new credential, no
per-minute cost, audio never leaves the server). A Gemini 3.5
Transcribe backend is built in as the cloud option; it needs a Gemini
API key (named gap GAP-1).

## Run the tests

```bash
# Logic tests — stdlib only, no model, no network, no key:
python3 -m pytest tests -q            # 45 passed, 3 skipped

# Real-engine tests — needs the local engine installed:
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
RUN_REAL_STT=1 .venv/bin/python -m pytest tests/test_local_whisper_live.py -s -q
```

Note: `faster-whisper==1.2.1` must pair with `av==12.3.0` (see
`requirements.txt` — newer PyAV breaks it). First real-engine run
downloads the tiny model (~75 MB) from Hugging Face.
