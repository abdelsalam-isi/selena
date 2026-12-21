"""Unit tests for the voice-turn wiring (hermes/stt/voice_turn.py)."""

import io
import math
import struct
import wave

import pytest

from hermes.stt.transcribe import StubProvider
from hermes.stt.voice_turn import (
    EMPTY_VOICE_MESSAGE_AR,
    build_text_turn_payload,
    handle_voice_turn,
)


def _make_wav(seconds=0.5, freq=440, rate=16000):
    n = int(seconds * rate)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        if freq is None:
            frames = b"\x00\x00" * n
        else:
            frames = b"".join(
                struct.pack(
                    "<h",
                    int(12000 * math.sin(2 * math.pi * freq * i / rate)),
                )
                for i in range(n)
            )
        w.writeframes(frames)
    return buf.getvalue()


class FakeTurnRunner:
    def __init__(self):
        self.calls = []

    def __call__(self, *, user_id, text, source, metadata):
        self.calls.append(
            {"user_id": user_id, "text": text, "source": source, "metadata": metadata}
        )
        return {"turn_id": "t-1", "reply": "reply to: " + text}


def test_voice_turn_feeds_transcript_into_runner():
    runner = FakeTurnRunner()
    out = handle_voice_turn(
        "u_abc123",
        _make_wav(),
        language="ar-EG",
        turn_runner=runner,
        provider=StubProvider(text="hello from voice", language="ar"),
    )
    assert out["status"] == "ok"
    assert out["transcript"]["text"] == "hello from voice"
    assert len(runner.calls) == 1
    call = runner.calls[0]
    assert call["user_id"] == "u_abc123"  # identity passes through untouched
    assert call["text"] == "hello from voice"
    assert call["source"] == "voice"
    assert out["turn"] == {"turn_id": "t-1", "reply": "reply to: hello from voice"}
    assert out["turn_payload"]["source"] == "voice"
    assert out["turn_payload"]["text"] == "hello from voice"


def test_voice_turn_empty_transcript_never_calls_runner():
    runner = FakeTurnRunner()
    out = handle_voice_turn(
        "u_abc123",
        _make_wav(freq=None),  # silence
        turn_runner=runner,
        provider=StubProvider(text="should never be used", language="en"),
    )
    assert out["status"] == "empty"
    assert runner.calls == []
    assert out["turn"] is None
    assert out["user_message"] == EMPTY_VOICE_MESSAGE_AR


def test_voice_turn_empty_stub_text_never_calls_runner():
    runner = FakeTurnRunner()
    out = handle_voice_turn(
        "u_abc123",
        _make_wav(),
        turn_runner=runner,
        provider=StubProvider(text="   ", language="en"),
    )
    assert out["status"] == "empty"
    assert runner.calls == []


def test_voice_turn_without_runner_returns_transcribed_payload():
    out = handle_voice_turn(
        "u_abc123",
        _make_wav(),
        provider=StubProvider(text="deferred turn", language="en"),
    )
    assert out["status"] == "transcribed"
    assert out["turn"] is None
    assert out["turn_payload"]["text"] == "deferred turn"
    assert out["turn_payload"]["user_id"] == "u_abc123"


def test_voice_turn_empty_audio_propagates_error():
    runner = FakeTurnRunner()
    with pytest.raises(Exception):
        handle_voice_turn("u_abc123", b"", turn_runner=runner)
    assert runner.calls == []


def test_build_text_turn_payload_shape():
    payload = build_text_turn_payload(
        "u_abc123",
        "hello",
        language="ar",
        transcript={
            "provider": "local",
            "model": "small",
            "language": "ar",
            "audio_seconds": 3.5,
            "segments": [{"start": 0.0, "end": 1.0, "text": "hello"}],
        },
    )
    assert payload["user_id"] == "u_abc123"
    assert payload["text"] == "hello"
    assert payload["source"] == "voice"
    assert payload["channel"] == "selena-chat"
    assert payload["transcript"]["provider"] == "local"
    assert payload["transcript"]["audio_seconds"] == 3.5
