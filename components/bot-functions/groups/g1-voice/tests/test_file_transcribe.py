"""Unit tests for the file-transcription surface (hermes/stt/file_transcribe.py)."""

import io
import math
import struct
import wave

import pytest

from hermes.stt.errors import EmptyAudioError, UnsupportedAudioError
from hermes.stt.file_transcribe import handle_transcribe_upload, transcript_path_for
from hermes.stt.transcribe import StubProvider


def _make_wav(seconds=0.5, freq=440, rate=16000):
    n = int(seconds * rate)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        frames = b"".join(
            struct.pack(
                "<h", int(12000 * math.sin(2 * math.pi * freq * i / rate))
            )
            for i in range(n)
        )
        w.writeframes(frames)
    return buf.getvalue()


AUDIO = _make_wav()


def test_upload_returns_full_record():
    record = handle_transcribe_upload(
        "u_abc123",
        "lecture-3.mp3",
        AUDIO,
        language="ar",
        provider=StubProvider(text="transcript text", language="ar"),
    )
    assert record["user_id"] == "u_abc123"
    assert record["filename"] == "lecture-3.mp3"
    assert record["title"] == "lecture-3"
    assert record["text"] == "transcript text"
    assert record["language"] == "ar"
    assert record["provider"] == "stub"
    assert record["transcript_path"] == transcript_path_for("u_abc123", record["id"])
    assert record["transcript_path"].startswith(
        "/srv/selena-users/su_u_abc123/transcripts/"
    )
    assert record["created_at"]
    assert record["stored"] is None  # no store injected


def test_upload_record_ids_are_unique():
    a = handle_transcribe_upload("u_1", "a.wav", AUDIO, provider=StubProvider())
    b = handle_transcribe_upload("u_1", "a.wav", AUDIO, provider=StubProvider())
    assert a["id"] != b["id"]


def test_upload_store_callable_is_called_and_reported():
    seen = []

    def store(record):
        seen.append(record)
        return True

    record = handle_transcribe_upload(
        "u_abc123", "note.wav", AUDIO, provider=StubProvider(), store=store
    )
    assert record["stored"] is True
    assert len(seen) == 1
    assert seen[0]["id"] == record["id"]


def test_upload_rejects_non_audio_extension():
    with pytest.raises(UnsupportedAudioError):
        handle_transcribe_upload("u_1", "notes.txt", AUDIO, provider=StubProvider())
    with pytest.raises(UnsupportedAudioError):
        handle_transcribe_upload("u_1", "setup.exe", AUDIO, provider=StubProvider())
    with pytest.raises(UnsupportedAudioError):
        handle_transcribe_upload("u_1", "", AUDIO, provider=StubProvider())


def test_upload_rejects_empty_audio():
    with pytest.raises(EmptyAudioError):
        handle_transcribe_upload("u_1", "empty.wav", b"", provider=StubProvider())


@pytest.mark.parametrize("ext", ["wav", "mp3", "m4a", "ogg", "opus", "webm", "flac"])
def test_upload_accepts_all_listed_extensions(ext):
    record = handle_transcribe_upload(
        "u_1", "f." + ext, AUDIO, provider=StubProvider(text="t")
    )
    assert record["text"] == "t"


# --- D4 fix: user_id is allowlist-validated before it reaches a path -------

@pytest.mark.parametrize(
    "hostile",
    [
        "../etc",
        "..",
        "a/b",
        "a\\b",
        "u_x/../../etc/passwd",
        "/abs",
        "",
        "u id",
        "u!x",
        "u.x",
        "a;b",
        "u_abc\n",  # FIX-ROUND-2 R2: "$" accepted a trailing newline
    ],
)
def test_transcript_path_rejects_hostile_user_id(hostile):
    with pytest.raises(ValueError):
        transcript_path_for(hostile, "abcdef0123456789")


@pytest.mark.parametrize("hostile_record", ["../x", "a/b", "", "id with space"])
def test_transcript_path_rejects_hostile_record_id(hostile_record):
    with pytest.raises(ValueError):
        transcript_path_for("u_1", hostile_record)


def test_transcript_path_accepts_plain_ids():
    path = transcript_path_for("u_abc123", "0123456789abcdef0123456789abcdef")
    assert path == "/srv/selena-users/su_u_abc123/transcripts/0123456789abcdef0123456789abcdef.txt"
    # The path never escapes the per-user directory, even for edge ids.
    assert path.startswith("/srv/selena-users/su_u_abc123/transcripts/")
    assert ".." not in path.split("/")


def test_upload_with_hostile_user_id_is_rejected():
    # FIX-ROUND-2 R3: the hostile id must fail BEFORE any provider
    # call — before the fix the stub was called once (stub.calls == 1)
    # and only then did the ValueError surface.
    stub = StubProvider(text="t")
    with pytest.raises(ValueError):
        handle_transcribe_upload(
            "../../etc", "note.wav", AUDIO, provider=stub
        )
    assert stub.calls == []
