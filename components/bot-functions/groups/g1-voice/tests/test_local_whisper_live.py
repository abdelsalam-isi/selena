"""REAL-ENGINE tests for the local Whisper backend (opt-in).

Run with:  RUN_REAL_STT=1 <venv>/bin/python -m pytest tests/test_local_whisper_live.py -s

These tests load the real faster-whisper ``tiny`` model and transcribe
real LibriSpeech fixtures (public-domain audiobook speech, 16 kHz
mono WAV). They are skipped by default because they download ~75 MB
of model weights from Hugging Face on first run and need several
seconds of CPU.

What they prove (and do not prove):

* PROVES: the LocalWhisperProvider wiring works end to end with the
  real library — model loads, BytesIO audio decodes via PyAV,
  segments come back with start < end, text is coherent English,
  silence yields an empty transcript (no hallucination), and the
  real-time factor on this CPU is measured, not guessed.
* DOES NOT PROVE: Arabic / Egyptian-dialect accuracy. No Arabic
  speech fixture is available in this environment, and the LibriSpeech
  fixtures are English read speech. Arabic accuracy rests on the
  published Whisper evaluations cited in REPORT.md §2 (Partially
  Verified) and must be re-proven with a real Arabic voice note
  before any live claim about Arabic. See GAP-2.
"""

import os
import time

import pytest

from hermes.stt.transcribe import LocalWhisperProvider, transcribe

RUN_REAL = os.environ.get("RUN_REAL_STT") == "1"

pytestmark = pytest.mark.skipif(
    not RUN_REAL, reason="real-engine test; set RUN_REAL_STT=1 to run"
)

FIXTURES = os.path.join(os.path.dirname(__file__), "fixtures")
FEMALE = os.path.join(FIXTURES, "librispeech-female-103-1240-0000.wav")
MALE = os.path.join(FIXTURES, "librispeech-male-1034-121119-0000.wav")


def _load(path):
    with open(path, "rb") as f:
        return f.read()


def test_real_engine_transcribes_english_female_fixture():
    audio = _load(FEMALE)
    provider = LocalWhisperProvider(model_size="tiny")
    started = time.monotonic()
    out = transcribe(audio, "en", provider=provider)
    elapsed = time.monotonic() - started
    print(
        "\n[real-stt] female: %.1fs audio -> %r (%.2fs wall, RTF %.2f)"
        % (
            out["audio_seconds"],
            out["text"],
            elapsed,
            elapsed / (out["audio_seconds"] or 1.0),
        )
    )
    assert out["provider"] == "local"
    assert out["model"] == "tiny"
    assert isinstance(out["text"], str) and len(out["text"]) > 5
    # Coherent English words, not garbage: at least 80% of tokens are
    # plain words (allows "Chapter 1," / "Mrs." style tokens).
    tokens = out["text"].replace("'", "").replace("-", " ").split()
    assert len(tokens) >= 3
    alpha = sum(
        1 for t in tokens if t.strip(".,!?;:").replace(".", "").isalpha()
    )
    assert alpha / len(tokens) >= 0.8
    assert out["segments"], "expected at least one segment"
    for seg in out["segments"]:
        assert seg["start"] < seg["end"]
        assert seg["text"]
    assert out["language"] == "en"


def test_real_engine_transcribes_english_male_fixture():
    audio = _load(MALE)
    out = transcribe(audio, "en", provider=LocalWhisperProvider(model_size="tiny"))
    print("\n[real-stt] male: %.1fs audio -> %r" % (out["audio_seconds"], out["text"]))
    assert len(out["text"]) > 5
    assert out["segments"]


def test_real_engine_returns_empty_for_silence():
    # Call the provider DIRECTLY (not transcribe()): transcribe() has
    # its own silence short-circuit, so going through it would prove
    # the guard, not the model + VAD. Here the real model must itself
    # return nothing for 1s of digital silence.
    import io
    import wave

    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(b"\x00\x00" * 16000)
    provider = LocalWhisperProvider(model_size="tiny")
    out = provider.transcribe(buf.getvalue(), "en", audio_seconds=1.0)
    print("\n[real-stt] silence via real model -> %r" % (out["text"],))
    assert out["text"] == ""
