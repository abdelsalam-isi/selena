"""Unit tests for the STT engine (hermes/stt/transcribe.py).

Everything here runs against StubProvider (no model, no network, no
key) plus stdlib-generated audio. The REAL local engine is proven
separately in test_local_whisper_live.py (opt-in, RUN_REAL_STT=1).
"""

import io
import json
import math
import struct
import urllib.error
import urllib.request
import wave

import pytest

from hermes.stt import transcribe
from hermes.stt.errors import (
    AudioTooLargeError,
    AudioTooLongError,
    EmptyAudioError,
    ProviderError,
    ProviderNotConfiguredError,
    UnsupportedAudioError,
)
from hermes.stt.transcribe import (
    GeminiTranscribeProvider,
    StubProvider,
    audio_duration_seconds,
    get_provider,
    normalize_language,
    sniff_mime_type,
    wav_duration_seconds,
)

FIXTURES = __file__.rsplit("/", 1)[0] + "/fixtures"
FEMALE_WAV = FIXTURES + "/librispeech-female-103-1240-0000.wav"


def _make_wav(seconds=1.0, freq=None, rate=16000):
    """Synthetic 16-bit mono WAV: silence when freq is None, else a tone."""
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


# --- language normalisation -------------------------------------------------

@pytest.mark.parametrize(
    "raw,expected",
    [
        (None, (None, None)),
        ("", (None, None)),
        ("auto", (None, None)),
        ("ar", ("ar", None)),
        ("ar-EG", ("ar", "ar-eg")),
        ("ar-SA", ("ar", "ar-sa")),
        ("en", ("en", None)),
        ("en-US", ("en", "en-us")),
        ("AR-eg", ("ar", "ar-eg")),
    ],
)
def test_normalize_language(raw, expected):
    assert normalize_language(raw) == expected


def test_normalize_language_rejects_garbage():
    with pytest.raises(ValueError):
        normalize_language("1234")


# --- sniffing / measurement ---------------------------------------------------

def test_sniff_mime_type():
    assert sniff_mime_type(b"RIFF\x00\x00\x00\x00WAVE") == "audio/wav"
    assert sniff_mime_type(b"fLaCxxxx") == "audio/flac"
    assert sniff_mime_type(b"OggSxxxx") == "audio/ogg"
    assert sniff_mime_type(b"ID3xxxx") == "audio/mp3"
    assert sniff_mime_type(b"\xff\xfb\x90\x00") == "audio/mp3"
    assert sniff_mime_type(b"\x00\x00\x00\x18ftypmp42") == "audio/mp4"
    assert sniff_mime_type(b"\x1a\x45\xdf\xa3xxxx") == "audio/webm"
    assert sniff_mime_type(b"\x00\x01\x02\x03") is None


def test_wav_duration_matches_fixture_header():
    with open(FEMALE_WAV, "rb") as f:
        audio = f.read()
    with wave.open(io.BytesIO(audio), "rb") as w:
        expected = w.getnframes() / float(w.getframerate())
    assert wav_duration_seconds(audio) == pytest.approx(expected, abs=0.001)
    assert wav_duration_seconds(b"not a wav") is None


# --- duration probing for non-WAV containers (D3 fix) -----------------------
# Synthetic containers built by hand: a real encoder is not available
# in the logic-test environment, and the probes read headers only.

def _make_mp3_xing(frames, stereo=True):
    """One MPEG1 Layer III frame (128 kbps / 44.1 kHz) with a Xing header."""
    header = bytes([0xFF, 0xFB, 0x90, 0x00 if stereo else 0xC0])
    side = b"\x00" * (32 if stereo else 17)
    xing = b"Xing" + struct.pack(">I", 0x1) + struct.pack(">I", frames)
    frame = header + side + xing
    return frame + b"\x00" * (417 - len(frame))  # 144*128000/44100 = 417


def _make_mp3_frames(n_frames):
    """n_frames of 128 kbps / 44.1 kHz MPEG1 Layer III, no Xing header."""
    frame = bytes([0xFF, 0xFB, 0x90, 0x00]) + b"\x00" * 413
    return frame * n_frames


def _make_flac(seconds, sample_rate=16000):
    samples = int(seconds * sample_rate)
    packed = (sample_rate << 44) | ((16 - 1) << 36) | samples
    streaminfo = b"\x00" * 10 + packed.to_bytes(8, "big") + b"\x00" * 16
    return b"fLaC" + bytes([0x80, 0x00, 0x00, 0x22]) + streaminfo


def _make_ogg_page(granule, payload):
    page = b"OggS" + bytes([0, 0])
    page += struct.pack("<q", granule)
    page += struct.pack("<I", 12345) + struct.pack("<I", 0) + struct.pack("<I", 0)
    page += bytes([1, len(payload)]) + payload
    return page


def _make_ogg_opus(seconds):
    return _make_ogg_page(int(seconds * 48000), b"OpusHead" + b"\x00" * 11)


def _make_ogg_vorbis(seconds, rate=22050):
    packet = (
        b"\x01vorbis" + struct.pack("<I", 0) + bytes([2]) + struct.pack("<I", rate)
    )
    return _make_ogg_page(int(seconds * rate), packet)


def _make_mp4(seconds, timescale=1000):
    mvhd_body = bytes([0, 0, 0, 0])
    mvhd_body += struct.pack(">I", 0) + struct.pack(">I", 0)
    mvhd_body += struct.pack(">I", timescale) + struct.pack(">I", int(seconds * timescale))
    mvhd_body += b"\x00" * (100 - len(mvhd_body))
    mvhd = struct.pack(">I", 8 + len(mvhd_body)) + b"mvhd" + mvhd_body
    ftyp = struct.pack(">I", 24) + b"ftypisom" + struct.pack(">I", 0) + b"isomiso2"
    moov = struct.pack(">I", 8 + len(mvhd)) + b"moov" + mvhd
    return ftyp + moov


def _make_webm(seconds, timescale=1_000_000):
    # Duration is stored in TimestampScale units (default 1 ms), so
    # the value is seconds * 1e9 / timescale, not seconds.
    ts = bytes([0x2A, 0xD7, 0xB1, 0x83]) + timescale.to_bytes(3, "big")
    dur = bytes([0x44, 0x89, 0x88]) + struct.pack(
        ">d", float(seconds) * 1_000_000_000 / timescale
    )
    info_payload = ts + dur
    info = bytes([0x15, 0x49, 0xA9, 0x66, 0x80 | len(info_payload)]) + info_payload
    segment = bytes([0x18, 0x53, 0x80, 0x67, 0x80 | len(info)]) + info
    return bytes([0x1A, 0x45, 0xDF, 0xA3, 0x80]) + segment


def test_audio_duration_mp3_xing_is_exact():
    assert audio_duration_seconds(_make_mp3_xing(3000)) == pytest.approx(
        3000 * 1152 / 44100, abs=0.01
    )
    assert audio_duration_seconds(_make_mp3_xing(10)) == pytest.approx(
        10 * 1152 / 44100, abs=0.01
    )


def test_audio_duration_mp3_without_xing_is_bitrate_estimate():
    # 200 frames * 417 bytes at 128 kbps -> 83400*8/128000 = 5.21 s.
    assert audio_duration_seconds(_make_mp3_frames(200)) == pytest.approx(
        5.21, abs=0.3
    )


def test_audio_duration_flac_from_streaminfo():
    assert audio_duration_seconds(_make_flac(7200)) == pytest.approx(7200.0, abs=0.01)
    assert audio_duration_seconds(_make_flac(10)) == pytest.approx(10.0, abs=0.01)


def test_audio_duration_ogg_opus_from_granule():
    assert audio_duration_seconds(_make_ogg_opus(7200)) == pytest.approx(7200.0, abs=0.01)


def test_audio_duration_ogg_vorbis_from_granule():
    assert audio_duration_seconds(_make_ogg_vorbis(1800)) == pytest.approx(1800.0, abs=0.01)


def test_audio_duration_mp4_from_mvhd():
    assert audio_duration_seconds(_make_mp4(7200)) == pytest.approx(7200.0, abs=0.01)
    assert audio_duration_seconds(_make_mp4(5)) == pytest.approx(5.0, abs=0.01)


def test_audio_duration_webm_from_segment_info():
    assert audio_duration_seconds(_make_webm(7200)) == pytest.approx(7200.0, abs=0.01)
    assert audio_duration_seconds(_make_webm(30)) == pytest.approx(30.0, abs=0.01)


def test_audio_duration_unknown_or_truncated_is_none():
    assert audio_duration_seconds(b"\x00\x01\x02\x03") is None
    assert audio_duration_seconds(b"fLaC") is None
    assert audio_duration_seconds(b"\x1a\x45\xdf\xa3") is None
    assert audio_duration_seconds(b"RIFF\x00\x00\x00\x00WAVE") is None  # truncated WAV


def test_transcribe_too_long_mp3_rejected_before_provider():
    stub = StubProvider()
    with pytest.raises(AudioTooLongError):
        transcribe(_make_mp3_xing(3000), "en", provider=stub, max_seconds=60)
    assert stub.calls == []


def test_transcribe_too_long_flac_rejected_before_provider():
    stub = StubProvider()
    with pytest.raises(AudioTooLongError):
        transcribe(_make_flac(7200), "en", provider=stub, max_seconds=3600)
    assert stub.calls == []


def test_transcribe_too_long_webm_rejected_before_provider():
    stub = StubProvider()
    with pytest.raises(AudioTooLongError):
        transcribe(_make_webm(7200), "en", provider=stub, max_seconds=3600)
    assert stub.calls == []


def test_transcribe_too_long_ogg_rejected_before_provider():
    stub = StubProvider()
    with pytest.raises(AudioTooLongError):
        transcribe(_make_ogg_opus(7200), "en", provider=stub, max_seconds=3600)
    assert stub.calls == []


def test_transcribe_unmeasurable_container_uses_size_cap_only():
    # Unknown container: duration None, so only the size cap applies
    # (documented limitation) — the provider is still called.
    stub = StubProvider(text="ok", language="en")
    out = transcribe(b"\x00\x01\x02\x03\x04\x05", "en", provider=stub)
    assert out["text"] == "ok"
    assert out["audio_seconds"] is None
    assert len(stub.calls) == 1


# --- transcribe() with the stub provider --------------------------------------

def test_transcribe_stub_returns_contract_shape():
    with open(FEMALE_WAV, "rb") as f:
        audio = f.read()
    stub = StubProvider(text="hello world", language="en")
    out = transcribe(audio, "en", provider=stub)
    assert set(["text", "segments", "language"]) <= set(out)
    assert out["text"] == "hello world"
    assert out["segments"][0]["text"] == "hello world"
    assert out["language"] == "en"
    assert out["provider"] == "stub"
    assert out["audio_seconds"] == pytest.approx(14.08, abs=0.05)
    assert out["processing_seconds"] >= 0.0
    # the stub saw the call exactly once
    assert len(stub.calls) == 1


def test_transcribe_passes_base_language_and_keeps_dialect_hint():
    stub = StubProvider(text="salam", language="ar")
    out = transcribe(_make_wav(0.5, freq=440), "ar-EG", provider=stub)
    assert stub.calls[0]["language"] == "ar"
    assert out["dialect_hint"] == "ar-eg"
    assert out["language"] == "ar"


def test_transcribe_auto_detect_passes_none():
    stub = StubProvider(text="x", language="en")
    transcribe(_make_wav(0.5, freq=440), None, provider=stub)
    assert stub.calls[0]["language"] is None
    transcribe(_make_wav(0.5, freq=440), "auto", provider=stub)
    assert stub.calls[1]["language"] is None


def test_transcribe_empty_audio_rejected():
    with pytest.raises(EmptyAudioError):
        transcribe(b"", "en", provider=StubProvider())
    with pytest.raises(TypeError):
        transcribe("not bytes", "en", provider=StubProvider())


def test_transcribe_oversize_rejected_before_provider():
    stub = StubProvider()
    with pytest.raises(AudioTooLargeError):
        transcribe(b"x" * 101, "en", provider=stub, max_bytes=100)
    assert stub.calls == []


def test_transcribe_too_long_rejected():
    stub = StubProvider()
    with pytest.raises(AudioTooLongError):
        transcribe(_make_wav(2.0, freq=440), "en", provider=stub, max_seconds=1.0)
    assert stub.calls == []


def test_silence_short_circuits_without_calling_provider():
    stub = StubProvider(text="hallucinated words", language="en")
    out = transcribe(_make_wav(1.0, freq=None), "en", provider=stub)
    assert out["text"] == ""
    assert out["segments"] == []
    assert out["silence"] is True
    assert stub.calls == []  # no model call was spent on silence


def test_audible_tone_is_not_silence():
    stub = StubProvider(text="tone heard", language="en")
    out = transcribe(_make_wav(0.5, freq=440), "en", provider=stub)
    assert out["text"] == "tone heard"
    assert len(stub.calls) == 1


# --- provider resolution ------------------------------------------------------

def test_get_provider_defaults_to_local_name():
    provider = get_provider(None)
    assert provider.name == "local"


def test_get_provider_passthrough_of_instance():
    stub = StubProvider()
    assert get_provider(stub) is stub


def test_get_provider_rejects_unknown_name():
    with pytest.raises(ValueError):
        get_provider("no-such-provider")


# --- Gemini backend (mocked HTTP; no key, no network) -------------------------
#
# The mock dispatches on URL across the THREE real calls of the
# documented flow: Files API upload start (returns the session URL
# in a response header), upload finalize (returns the file URI),
# then POST /v1beta/interactions (returns the Interaction body).
# This proves OUR request shape matches Google's published REST
# examples; it cannot prove the live server accepts it (GAP-1).

from hermes.stt import config as _stt_config  # noqa: E402  (test-only import)


class _FakeHeaders:
    def __init__(self, mapping=None):
        self._map = {k.lower(): v for k, v in (mapping or {}).items()}

    def get(self, name, default=None):
        return self._map.get(name.lower(), default)


class _FakeResponse:
    def __init__(self, payload=None, headers=None):
        self._payload = json.dumps(
            payload if payload is not None else {}
        ).encode("utf-8")
        self.headers = _FakeHeaders(headers)

    def read(self):
        return self._payload

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


_SESSION_URL = "https://upload.example/session/abc"
_FILE_URI = "https://generativelanguage.googleapis.com/v1beta/files/abc123"


def _gemini_mock(interaction_body, requests):
    """urlopen fake: upload start -> finalize -> interactions."""
    def _urlopen(req, timeout=None):
        requests.append(req)
        url = req.full_url
        if url == _stt_config.GEMINI_FILES_UPLOAD_URL:
            return _FakeResponse({}, headers={"x-goog-upload-url": _SESSION_URL})
        if url == _SESSION_URL:
            return _FakeResponse(
                {
                    "file": {
                        "name": "files/abc123",
                        "uri": _FILE_URI,
                        "mimeType": "audio/wav",
                    }
                }
            )
        if url == _stt_config.GEMINI_INTERACTIONS_URL:
            return _FakeResponse(interaction_body)
        raise AssertionError("unexpected urlopen URL: %s" % url)

    return _urlopen


def _interaction_request_body(requests):
    req = [r for r in requests if r.full_url == _stt_config.GEMINI_INTERACTIONS_URL]
    assert len(req) == 1, "expected exactly one interactions call"
    return json.loads(req[0].data.decode("utf-8"))


def test_gemini_without_key_is_a_named_gap_not_a_crash(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GOOGLE_API_KEY", raising=False)
    with pytest.raises(ProviderNotConfiguredError) as excinfo:
        GeminiTranscribeProvider().transcribe(b"RIFFxxxxWAVE", "ar")
    assert "GEMINI_API_KEY" in str(excinfo.value)


def test_gemini_uploads_file_then_creates_interaction(monkeypatch):
    requests = []
    monkeypatch.setattr(
        urllib.request,
        "urlopen",
        _gemini_mock(
            {"status": "completed", "outputs": [{"type": "text", "text": "مرحبا بالعالم"}]},
            requests,
        ),
    )
    audio = b"RIFF\x00\x00\x00\x00WAVE" + b"\x00" * 100
    provider = GeminiTranscribeProvider(api_key="fake-key-for-test")
    out = provider.transcribe(audio, "ar", audio_seconds=5.0)
    assert out["text"] == "مرحبا بالعالم"
    assert out["provider"] == "gemini"
    assert out["segments"] == [{"start": 0.0, "end": 5.0, "text": "مرحبا بالعالم"}]
    # Three HTTP calls, in order: upload start, upload finalize, interaction.
    assert [r.full_url for r in requests] == [
        _stt_config.GEMINI_FILES_UPLOAD_URL,
        _SESSION_URL,
        _stt_config.GEMINI_INTERACTIONS_URL,
    ]
    # Upload start is a resumable session start, not the audio bytes.
    start = requests[0]
    assert start.get_header("X-goog-upload-protocol") == "resumable"
    assert start.get_header("X-goog-upload-command") == "start"
    assert start.get_header("X-goog-upload-header-content-type") == "audio/wav"
    # Finalize carries the raw audio bytes.
    assert requests[1].data == audio
    assert requests[1].get_header("X-goog-upload-command") == "upload, finalize"
    # Interaction references the uploaded file URI + the model, and
    # passes the language as a transcription hint — no generateContent
    # URL, no inline base64 anywhere in the flow.
    body = _interaction_request_body(requests)
    assert body["model"] == "models/gemini-3.5-transcribe"
    assert body["input"] == [{"type": "file", "file_uri": _FILE_URI}]
    assert body["generation_config"]["transcription_config"]["language_codes"] == ["ar"]
    assert "generateContent" not in json.dumps(requests[2].full_url)
    assert "inline_data" not in json.dumps(body)


def test_gemini_auto_detect_omits_language_codes(monkeypatch):
    requests = []
    monkeypatch.setattr(
        urllib.request,
        "urlopen",
        _gemini_mock({"status": "completed", "output_text": "hello"}, requests),
    )
    out = GeminiTranscribeProvider(api_key="fake-key-for-test").transcribe(
        b"RIFF\x00\x00\x00\x00WAVE" + b"\x00" * 100, None
    )
    assert out["text"] == "hello"
    assert "generation_config" not in _interaction_request_body(requests)


def test_gemini_parses_output_text_shape(monkeypatch):
    monkeypatch.setattr(
        urllib.request,
        "urlopen",
        _gemini_mock({"status": "completed", "output_text": "plain text"}, []),
    )
    out = GeminiTranscribeProvider(api_key="fake-key-for-test").transcribe(
        b"RIFF\x00\x00\x00\x00WAVE" + b"\x00" * 100, "en"
    )
    assert out["text"] == "plain text"


def test_gemini_parses_steps_shape_as_fallback(monkeypatch):
    monkeypatch.setattr(
        urllib.request,
        "urlopen",
        _gemini_mock(
            {
                "status": "completed",
                "steps": [
                    {"content": [{"text": "step "}, {"text": "one"}]},
                    {"content": [{"text": "step two"}]},
                ],
            },
            [],
        ),
    )
    out = GeminiTranscribeProvider(api_key="fake-key-for-test").transcribe(
        b"RIFF\x00\x00\x00\x00WAVE" + b"\x00" * 100, "en"
    )
    assert out["text"] == "step onestep two"


def test_gemini_steps_fallback_ignores_word_info_annotations(monkeypatch):
    # FIX-ROUND-2 R1: Google's own REST parse-output example
    # (transcribe guide): steps[].content[].text == "Hello world"
    # with two word_info annotations ("Hello" / "world"). The steps
    # walk must return exactly "Hello world" — before the fix it
    # returned "Hello worldHelloworld" (content text + each
    # annotation word appended again).
    monkeypatch.setattr(
        urllib.request,
        "urlopen",
        _gemini_mock(
            {
                "status": "completed",
                "steps": [
                    {
                        "content": [
                            {
                                "text": "Hello world",
                                "annotations": [
                                    {"type": "word_info", "text": "Hello"},
                                    {"type": "word_info", "text": "world"},
                                ],
                            }
                        ]
                    },
                ],
            },
            [],
        ),
    )
    out = GeminiTranscribeProvider(api_key="fake-key-for-test").transcribe(
        b"RIFF\x00\x00\x00\x00WAVE" + b"\x00" * 100, "en"
    )
    assert out["text"] == "Hello world"


def test_gemini_upload_start_without_session_url_is_provider_error(monkeypatch):
    def _urlopen(req, timeout=None):
        if req.full_url == _stt_config.GEMINI_FILES_UPLOAD_URL:
            return _FakeResponse({})  # no x-goog-upload-url header
        raise AssertionError("unexpected URL: %s" % req.full_url)

    monkeypatch.setattr(urllib.request, "urlopen", _urlopen)
    with pytest.raises(ProviderError):
        GeminiTranscribeProvider(api_key="fake-key-for-test").transcribe(
            b"RIFF\x00\x00\x00\x00WAVE" + b"\x00" * 100, "ar"
        )


def test_gemini_upload_finalize_without_file_uri_is_provider_error(monkeypatch):
    def _urlopen(req, timeout=None):
        if req.full_url == _stt_config.GEMINI_FILES_UPLOAD_URL:
            return _FakeResponse({}, headers={"x-goog-upload-url": _SESSION_URL})
        if req.full_url == _SESSION_URL:
            return _FakeResponse({"file": {}})  # no uri
        raise AssertionError("unexpected URL: %s" % req.full_url)

    monkeypatch.setattr(urllib.request, "urlopen", _urlopen)
    with pytest.raises(ProviderError):
        GeminiTranscribeProvider(api_key="fake-key-for-test").transcribe(
            b"RIFF\x00\x00\x00\x00WAVE" + b"\x00" * 100, "ar"
        )


def test_gemini_http_error_becomes_provider_error(monkeypatch):
    def _boom(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 400, "bad", {}, None)

    monkeypatch.setattr(urllib.request, "urlopen", _boom)
    with pytest.raises(ProviderError) as excinfo:
        GeminiTranscribeProvider(api_key="fake-key-for-test").transcribe(
            b"RIFF\x00\x00\x00\x00WAVE" + b"\x00" * 100, "ar"
        )
    assert "400" in str(excinfo.value)


def test_gemini_failed_interaction_is_provider_error(monkeypatch):
    monkeypatch.setattr(
        urllib.request,
        "urlopen",
        _gemini_mock({"status": "failed", "error": "model blew up"}, []),
    )
    with pytest.raises(ProviderError):
        GeminiTranscribeProvider(api_key="fake-key-for-test").transcribe(
            b"RIFF\x00\x00\x00\x00WAVE" + b"\x00" * 100, "ar"
        )


def test_gemini_in_progress_interaction_is_provider_error(monkeypatch):
    monkeypatch.setattr(
        urllib.request,
        "urlopen",
        _gemini_mock({"status": "in_progress", "outputs": []}, []),
    )
    with pytest.raises(ProviderError) as excinfo:
        GeminiTranscribeProvider(api_key="fake-key-for-test").transcribe(
            b"RIFF\x00\x00\x00\x00WAVE" + b"\x00" * 100, "ar"
        )
    assert "in_progress" in str(excinfo.value)


def test_gemini_unidentifiable_audio_rejected(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with pytest.raises(UnsupportedAudioError):
        GeminiTranscribeProvider(api_key="k").transcribe(b"\x00\x01\x02\x03", "en")
