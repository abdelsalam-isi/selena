"""Hermes speech-to-text (STT) engine — candidate-only (G1 voice completion).

Public entry point (the contract the task specifies)::

    transcribe(audio_bytes, language) -> {
        "text": str,                     # full transcript, "" when no speech
        "segments": [{"start": float, "end": float, "text": str}, ...],
        "language": str | None,          # detected / resolved base language
    }

Extra keys are always present too: ``provider``, ``model``,
``audio_seconds`` (when measurable), ``processing_seconds`` and
``dialect_hint``. Extra keys are metadata, never part of the contract.

Provider choice (researched by meaning, 2026-11-11 — full rationale in
REPORT.md §2; summary here):

* DEFAULT ``local`` — faster-whisper (Whisper weights, CTranslate2).
  No new credential, no per-minute cost, audio never leaves the
  server. This is the engine Selena ships with.
* ``gemini`` — Gemini 3.5 Transcribe (``gemini-3.5-transcribe``), the
  same vendor + credential family as the live Gemini Live mode.
  Best code-switching (Arabic <-> English mid-sentence) and speaker
  diarization for file jobs. Needs a Gemini API key — NOT available
  in this environment, so this backend is code-complete but NOT
  live-proven (named gap GAP-1 in REPORT.md). Implemented against
  Google's published REST flow (Files API upload -> POST
  ``/v1beta/interactions``, read the transcript from the
  Interaction response); verified only against a mocked HTTP layer.
* Rejected by meaning: Rooya / DeepSeek (text-only LLMs, no audio
  input at all); AssemblyAI (streaming DOES cover Arabic now —
  Universal-3.6 Pro Realtime, 32 languages incl. Arabic with native
  mid-sentence code-switching, as of late 2026 — so the rejection
  rests on vendor/cost/cloud grounds, NOT on language coverage);
  Web Speech API (browser-only, no server-side file transcription);
  OpenAI Whisper API (viable but strictly dominated for Selena: new
  vendor + new key + audio leaves the server + $0.006/min, for the
  same Whisper weights the local engine already runs). Deepgram
  Nova-3 is the recorded fallback if Egyptian-dialect accuracy
  proves insufficient — it is the only candidate with explicit
  ``ar-EG`` dialect models; the provider interface below makes
  swapping it in a one-class change.

Design rules:

* No provider import happens at module import time. The local engine
  imports ``faster_whisper`` lazily (it is a heavy optional dep);
  the Gemini backend uses only the standard library (``urllib``).
* Audio is bytes in / dict out. Nothing here touches the filesystem,
  the network (except the Gemini backend, by definition), or any
  live gateway. The voice-turn and file-upload wiring live in
  :mod:`voice_turn` and :mod:`file_transcribe`.
* Tests use :class:`StubProvider` to prove OUR logic; the real local
  engine is proven separately by ``tests/test_local_whisper_live.py``
  against real LibriSpeech fixtures (opt-in, ``RUN_REAL_STT=1``).
"""

from __future__ import annotations

import io
import json
import os
import struct
import time
import urllib.error
import urllib.request
import wave
from typing import Any, Callable, Optional, Protocol

from . import config
from .errors import (
    AudioTooLargeError,
    AudioTooLongError,
    EmptyAudioError,
    ProviderError,
    ProviderNotConfiguredError,
    UnsupportedAudioError,
)

__all__ = [
    "transcribe",
    "get_provider",
    "normalize_language",
    "sniff_mime_type",
    "wav_duration_seconds",
    "audio_duration_seconds",
    "StubProvider",
    "LocalWhisperProvider",
    "GeminiTranscribeProvider",
]

# ---------------------------------------------------------------------------
# Language handling
# ---------------------------------------------------------------------------

#: Whisper-family base languages we explicitly recognise. Anything else
#: that looks like a bare ISO-639-1 code is passed through untouched —
#: Whisper supports 99 languages and we do not want to be the bottleneck.
_KNOWN_BASE_LANGUAGES = frozenset({"ar", "en"})


def normalize_language(language: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    """Split a caller language tag into (base, dialect_hint).

    ``None`` / ``""`` / ``"auto"`` -> ``(None, None)`` (auto-detect).
    ``"ar-EG"`` -> ``("ar", "ar-EG")``; ``"en-US"`` -> ``("en", "en-US")``.
    ``"ar"`` -> ``("ar", None)``. Case-insensitive on input.
    """
    if language is None:
        return None, None
    tag = language.strip().lower()
    if tag in ("", "auto", "und"):
        return None, None
    base = tag.split("-")[0].split("_")[0]
    if not base.isalpha() or len(base) not in (2, 3):
        raise ValueError("unrecognised language tag: %r" % (language,))
    hint = tag if tag != base else None
    return base, hint


# ---------------------------------------------------------------------------
# Audio sniffing / measurement (stdlib only)
# ---------------------------------------------------------------------------

def sniff_mime_type(audio_bytes: bytes) -> Optional[str]:
    """Best-effort MIME type from magic bytes; None when unrecognised."""
    if len(audio_bytes) >= 12 and audio_bytes[:4] == b"RIFF" \
            and audio_bytes[8:12] == b"WAVE":
        return "audio/wav"
    if audio_bytes[:4] == b"fLaC":
        return "audio/flac"
    if audio_bytes[:4] == b"OggS":
        # Opus-in-Ogg (WhatsApp voice notes, MediaRecorder) and Vorbis
        # share the OggS header; Opus is the one Selena will see.
        return "audio/ogg"
    if audio_bytes[:3] == b"ID3" or (
        len(audio_bytes) >= 2 and audio_bytes[0] == 0xFF
        and (audio_bytes[1] & 0xE0) == 0xE0
    ):
        return "audio/mp3"
    if len(audio_bytes) >= 8 and audio_bytes[4:8] == b"ftyp":
        return "audio/mp4"  # .m4a
    if audio_bytes[:4] == b"\x1a\x45\xdf\xa3":
        return "audio/webm"
    return None


def wav_duration_seconds(audio_bytes: bytes) -> Optional[float]:
    """Duration of a PCM WAV from its header; None for anything else."""
    try:
        with wave.open(io.BytesIO(audio_bytes), "rb") as w:
            frames = w.getnframes()
            rate = w.getframerate()
            if rate <= 0:
                return None
            return frames / float(rate)
    except (wave.Error, EOFError, ValueError):
        return None


# ---------------------------------------------------------------------------
# Duration probing for non-WAV containers (D3 fix)
#
# The 1 h cap used to be WAV-only: for MP3/WebM/Opus/M4A the duration
# was None and only the 25 MiB size cap applied, so a 25 MiB
# low-bitrate Opus file (~3.5 h at 16 kbps) would have been accepted.
# These probes are stdlib-only (no PyAV import — the engine entry
# point must stay importable without the heavy local backend) and
# NEVER raise: any truncated / malformed container returns None and
# the caller falls back to the size cap (documented in transcribe()).
# The MP3 bitrate estimate is exactly that — an estimate — and is
# applied conservatively (see _mp3_duration_seconds).
# ---------------------------------------------------------------------------

def _flac_duration_seconds(audio_bytes: bytes) -> Optional[float]:
    """FLAC duration from the STREAMINFO total-samples field."""
    if len(audio_bytes) < 42 or audio_bytes[:4] != b"fLaC":
        return None
    pos = 4
    while pos + 4 <= len(audio_bytes):
        last = bool(audio_bytes[pos] & 0x80)
        block_type = audio_bytes[pos] & 0x7F
        length = int.from_bytes(audio_bytes[pos + 1:pos + 4], "big")
        body = pos + 4
        if body + length > len(audio_bytes):
            return None
        if block_type == 0:  # STREAMINFO
            if length < 18:
                return None
            packed = int.from_bytes(audio_bytes[body + 10:body + 18], "big")
            sample_rate = (packed >> 44) & 0xFFFFF
            total_samples = packed & 0xFFFFFFFFF  # low 36 bits
            if sample_rate <= 0 or total_samples == 0:
                return None  # 0 total samples = unknown (streaming FLAC)
            return total_samples / float(sample_rate)
        if last:
            return None
        pos = body + length
    return None


def _ogg_duration_seconds(audio_bytes: bytes) -> Optional[float]:
    """Ogg duration from the last page's granule position.

    Opus runs at a fixed 48 kHz and its granule is a sample count;
    Vorbis reads its sample rate from the identification header.
    """
    if len(audio_bytes) < 27 or audio_bytes[:4] != b"OggS":
        return None
    # Sample rate: Opus is always 48 kHz; Vorbis declares it in the
    # identification header, the first packet of the first page.
    if b"OpusHead" in audio_bytes[:256]:
        rate = 48000
    else:
        n_segments = audio_bytes[26]
        id_start = 27 + n_segments
        if audio_bytes[id_start:id_start + 7] == b"\x01vorbis":
            if len(audio_bytes) < id_start + 16:
                return None
            rate = int.from_bytes(
                audio_bytes[id_start + 12:id_start + 16], "little"
            )
        else:
            return None
    if rate <= 0:
        return None
    # Last page: scan backwards for the final "OggS" capture pattern.
    last = audio_bytes.rfind(b"OggS")
    if last < 0 or last + 14 > len(audio_bytes):
        return None
    granule = int.from_bytes(audio_bytes[last + 6:last + 14], "little", signed=True)
    if granule <= 0:
        return None
    return granule / float(rate)


# MPEG audio bitrate table (kbps) indexed by [version][layer][index].
# Version rows: 0 = MPEG 2.5, 1 = reserved, 2 = MPEG 2, 3 = MPEG 1.
# Layer rows: 0 = reserved, 1 = III, 2 = II, 3 = I.
_MP3_BITRATES = (
    (  # MPEG 2.5
        (0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
        (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0),
        (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0),
        (0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0),
    ),
    (  # reserved
        (0,) * 16, (0,) * 16, (0,) * 16, (0,) * 16,
    ),
    (  # MPEG 2
        (0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
        (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0),
        (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0),
        (0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0),
    ),
    (  # MPEG 1
        (0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
        (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0),
        (0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0),
        (0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0),
    ),
)
_MP3_SAMPLE_RATES = (
    (11025, 12000, 8000, 0),   # MPEG 2.5
    (0, 0, 0, 0),              # reserved
    (22050, 24000, 16000, 0),  # MPEG 2
    (44100, 48000, 32000, 0),  # MPEG 1
)
# Samples per frame indexed by [version][layer]: L1 = 384, L2/L3 differ.
_MP3_SAMPLES_PER_FRAME = (
    (0, 1152, 1152, 384),  # MPEG 2.5
    (0, 0, 0, 0),
    (0, 576, 1152, 384),   # MPEG 2
    (0, 1152, 1152, 384),  # MPEG 1
)


def _mp3_frame_info(data: bytes, offset: int) -> Optional[tuple[int, int, int, int]]:
    """Parse one MPEG audio frame header at ``offset``.

    Returns ``(bitrate_bps, sample_rate, frame_bytes, samples)`` or
    None when the bytes are not a valid frame header.
    """
    if offset + 4 > len(data):
        return None
    b0, b1, b2, b3 = data[offset:offset + 4]
    # 11-bit frame sync + MPEG version + layer, none of them reserved.
    if b0 != 0xFF or (b1 & 0xE0) != 0xE0:
        return None
    version = (b1 >> 3) & 0x03
    layer = (b1 >> 1) & 0x03
    if version == 1 or layer == 0:
        return None
    bitrate_index = (b2 >> 4) & 0x0F
    rate_index = (b2 >> 2) & 0x03
    padding = (b2 >> 1) & 0x01
    if bitrate_index in (0, 15) or rate_index == 3:
        return None  # free format / bad index — not measurable
    bitrate_kbps = _MP3_BITRATES[version][layer][bitrate_index]
    sample_rate = _MP3_SAMPLE_RATES[version][rate_index]
    if bitrate_kbps <= 0 or sample_rate <= 0:
        return None
    samples = _MP3_SAMPLES_PER_FRAME[version][layer]
    if layer == 3:  # Layer I
        frame_bytes = (12 * bitrate_kbps * 1000 // sample_rate + padding) * 4
    elif layer == 1 and version != 3:  # Layer III, MPEG 2/2.5
        frame_bytes = 72 * bitrate_kbps * 1000 // sample_rate + padding
    else:
        frame_bytes = 144 * bitrate_kbps * 1000 // sample_rate + padding
    if frame_bytes <= 0:
        return None
    return bitrate_kbps * 1000, sample_rate, frame_bytes, samples


def _mp3_duration_seconds(audio_bytes: bytes) -> Optional[float]:
    """MP3 duration: exact when a Xing/Info header is present, else a
    conservative estimate from sampled frame bitrates.

    The estimate uses the LOWEST sampled bitrate (VBR files vary), so
    it over-estimates duration rather than under-estimating it — a
    slightly-too-strict cap is the safe direction for a guard.
    """
    # Skip an ID3v2 tag if present (sync-safe size in its header).
    pos = 0
    if audio_bytes[:3] == b"ID3" and len(audio_bytes) >= 10:
        size = 0
        for byte in audio_bytes[6:10]:
            size = (size << 7) | (byte & 0x7F)
        pos = 10 + size
    info = _mp3_frame_info(audio_bytes, pos)
    if info is None:
        # Scan the first 4 KiB for the first valid frame header.
        for offset in range(pos, min(pos + 4096, len(audio_bytes) - 4)):
            info = _mp3_frame_info(audio_bytes, offset)
            if info is not None:
                pos = offset
                break
    if info is None:
        return None
    bitrate_bps, sample_rate, frame_bytes, samples = info
    # Xing/Info header: right after the frame header + side info.
    # Side-info length (MPEG 1): 32 bytes stereo / 17 mono; MPEG 2/2.5: 17/9.
    version = (audio_bytes[pos + 1] >> 3) & 0x03
    channels = (audio_bytes[pos + 3] >> 6) & 0x03
    mono = channels == 3
    if version == 3:  # MPEG 1
        side_info = 17 if mono else 32
    else:  # MPEG 2 / 2.5
        side_info = 9 if mono else 17
    xing_at = pos + 4 + side_info
    if audio_bytes[xing_at:xing_at + 4] in (b"Xing", b"Info"):
        flags = int.from_bytes(audio_bytes[xing_at + 4:xing_at + 8], "big")
        if flags & 0x01:  # frames field present
            frames = int.from_bytes(audio_bytes[xing_at + 8:xing_at + 12], "big")
            if frames > 0:
                return frames * samples / float(sample_rate)
    # No Xing: sample up to 32 frame headers spread over the file and
    # take the LOWEST bitrate (conservative = longest duration).
    bitrates: list[int] = [bitrate_bps]
    offset = pos + frame_bytes
    step = max(frame_bytes, (len(audio_bytes) - pos) // 32 or frame_bytes)
    probes = 0
    while offset + 4 <= len(audio_bytes) and probes < 32:
        nxt = _mp3_frame_info(audio_bytes, offset)
        if nxt is not None:
            bitrates.append(nxt[0])
            offset += nxt[2]
        else:
            offset += step
        probes += 1
    lowest = min(bitrates)
    if lowest <= 0:
        return None
    return len(audio_bytes) * 8 / float(lowest)


def _mp4_duration_seconds(audio_bytes: bytes) -> Optional[float]:
    """MP4/M4A duration from the mvhd timescale + duration fields."""
    if len(audio_bytes) < 8 or audio_bytes[4:8] != b"ftyp":
        return None

    def _walk(start: int, end: int, depth: int = 0) -> Optional[float]:
        pos = start
        while pos + 8 <= end and depth < 4:
            size = int.from_bytes(audio_bytes[pos:pos + 4], "big")
            box_type = audio_bytes[pos + 4:pos + 8]
            header = 8
            if size == 1:  # 64-bit largesize
                if pos + 16 > end:
                    return None
                size = int.from_bytes(audio_bytes[pos + 8:pos + 16], "big")
                header = 16
            elif size == 0:
                size = end - pos
            if size < header or pos + size > end:
                return None
            if box_type == b"mvhd":
                body = pos + header
                if body + 4 > end:
                    return None
                version = audio_bytes[body]
                if version == 1:
                    if body + 28 > end:
                        return None
                    timescale = int.from_bytes(
                        audio_bytes[body + 20:body + 24], "big"
                    )
                    duration = int.from_bytes(
                        audio_bytes[body + 24:body + 32], "big"
                    )
                else:
                    if body + 20 > end:
                        return None
                    timescale = int.from_bytes(
                        audio_bytes[body + 12:body + 16], "big"
                    )
                    duration = int.from_bytes(
                        audio_bytes[body + 16:body + 20], "big"
                    )
                if timescale <= 0:
                    return None
                return duration / float(timescale)
            if box_type in (b"moov", b"trak", b"mdia"):
                found = _walk(pos + header, pos + size, depth + 1)
                if found is not None:
                    return found
            pos += size
        return None

    return _walk(0, len(audio_bytes))


def _webm_duration_seconds(audio_bytes: bytes) -> Optional[float]:
    """WebM/Matroska duration from the Segment Info Duration element.

    EBML: element IDs and sizes are variable-length integers; the
    Duration value is a float (seconds * timescale) and TimestampScale
    defaults to 1_000_000 ns. Only the first 64 KiB are scanned — the
    Segment Info sits at the head of any sane WebM file.
    """
    if audio_bytes[:4] != b"\x1a\x45\xdf\xa3":
        return None

    def _read_varint(data: bytes, pos: int, for_id: bool = False):
        """Return (value, length) of an EBML varint at pos, or None."""
        if pos >= len(data):
            return None
        first = data[pos]
        if first == 0:
            return None
        length = 1
        mask = 0x80
        while length <= 8 and not (first & mask):
            mask >>= 1
            length += 1
        if length > 8 or pos + length > len(data):
            return None
        value = first & (mask - 1)
        for byte in data[pos + 1:pos + length]:
            value = (value << 8) | byte
        if for_id:
            # IDs keep the marker bit: rebuild the raw value.
            value = int.from_bytes(data[pos:pos + length], "big")
        return value, length

    def _scan(start: int, end: int, depth: int = 0):
        """Yield (element_id, payload_start, payload_end) in [start, end)."""
        pos = start
        while pos < end and depth < 4:
            parsed = _read_varint(audio_bytes, pos, for_id=True)
            if parsed is None:
                return
            element_id, id_len = parsed
            size_parsed = _read_varint(audio_bytes, pos + id_len)
            if size_parsed is None:
                return
            size, size_len = size_parsed
            body = pos + id_len + size_len
            # All-ones size = unknown length: treat as rest of range.
            if size == (1 << (7 * size_len)) - 1:
                payload_end = end
            else:
                payload_end = body + size
            if payload_end > end:
                return
            yield element_id, body, payload_end
            pos = payload_end

    timescale = 1_000_000
    # Top-level scan from 0: the EBML header element comes first and
    # is simply skipped (only Segment is descended into).
    for _eid, seg_start, seg_end in _scan(0, min(len(audio_bytes), 65536)):
        if _eid != 0x18538067:  # Segment
            continue
        for _eid2, info_start, info_end in _scan(seg_start, seg_end):
            if _eid2 != 0x1549A966:  # Info
                continue
            duration_ms = None
            for _eid3, val_start, val_end in _scan(info_start, info_end):
                if _eid3 == 0x2AD7B1:  # TimestampScale (uint)
                    raw = audio_bytes[val_start:val_end]
                    if raw:
                        timescale = int.from_bytes(raw, "big")
                elif _eid3 == 0x4489:  # Duration (float)
                    raw = audio_bytes[val_start:val_end]
                    try:
                        if len(raw) == 8:
                            duration_ms = struct.unpack(">d", raw)[0]
                        elif len(raw) == 4:
                            duration_ms = struct.unpack(">f", raw)[0]
                    except struct.error:
                        return None
            if duration_ms is not None and duration_ms > 0:
                if timescale <= 0:
                    return None
                # Duration is in TimestampScale units (default ns).
                return duration_ms * timescale / 1_000_000_000.0
            return None  # Info present but no Duration element
    return None


def audio_duration_seconds(audio_bytes: bytes) -> Optional[float]:
    """Duration in seconds for any container we can measure, else None.

    WAV (stdlib ``wave``), FLAC (STREAMINFO), Ogg/Opus/Vorbis (last
    page granule), MP3 (Xing header, else conservative bitrate
    estimate), MP4/M4A (mvhd), WebM (EBML Segment Info Duration).
    Returns None for unrecognised or truncated containers — the
    caller then enforces only the size cap, which is documented
    at the call site rather than silently assumed.
    """
    if len(audio_bytes) < 4:
        return None
    if audio_bytes[:4] == b"RIFF" and len(audio_bytes) >= 12 \
            and audio_bytes[8:12] == b"WAVE":
        return wav_duration_seconds(audio_bytes)
    mime = sniff_mime_type(audio_bytes)
    try:
        if mime == "audio/flac":
            return _flac_duration_seconds(audio_bytes)
        if mime == "audio/ogg":
            return _ogg_duration_seconds(audio_bytes)
        if mime == "audio/mp3":
            return _mp3_duration_seconds(audio_bytes)
        if mime == "audio/mp4":
            return _mp4_duration_seconds(audio_bytes)
        if mime == "audio/webm":
            return _webm_duration_seconds(audio_bytes)
    except (IndexError, ValueError, struct.error):
        return None
    return None


def _wav_pcm_rms(audio_bytes: bytes) -> Optional[float]:
    """RMS level of a 16-bit PCM WAV; None when not measurable."""
    try:
        with wave.open(io.BytesIO(audio_bytes), "rb") as w:
            if w.getsampwidth() != 2:
                return None
            raw = w.readframes(w.getnframes())
    except (wave.Error, EOFError, ValueError):
        return None
    if not raw:
        return None
    count = len(raw) // 2
    samples = struct.unpack("<%dh" % count, raw[: count * 2])
    if not samples:
        return None
    mean_square = sum(float(s) * float(s) for s in samples) / len(samples)
    return mean_square ** 0.5


# ---------------------------------------------------------------------------
# Provider interface
# ---------------------------------------------------------------------------

class SttProvider(Protocol):
    """One speech-to-text backend. ``transcribe`` returns the result dict."""

    name: str

    def transcribe(
        self,
        audio_bytes: bytes,
        language: Optional[str],
        *,
        mime_type: Optional[str] = None,
        audio_seconds: Optional[float] = None,
    ) -> dict[str, Any]: ...


class StubProvider:
    """Deterministic stand-in used by the unit tests.

    Never touches audio: it returns the fixed result it was built with
    and records every call, so tests can prove OUR logic (validation,
    wiring, guards) without a model, a network, or a key. It is NOT a
    real engine and must never be selected outside tests.
    """

    name = "stub"

    def __init__(
        self,
        text: str = "hello world",
        segments: Optional[list[dict[str, Any]]] = None,
        language: Optional[str] = "en",
    ) -> None:
        self._text = text
        self._segments = segments if segments is not None else [
            {"start": 0.0, "end": 1.0, "text": text}
        ]
        self._language = language
        self.calls: list[dict[str, Any]] = []

    def transcribe(
        self,
        audio_bytes: bytes,
        language: Optional[str],
        *,
        mime_type: Optional[str] = None,
        audio_seconds: Optional[float] = None,
    ) -> dict[str, Any]:
        self.calls.append(
            {
                "n_bytes": len(audio_bytes),
                "language": language,
                "mime_type": mime_type,
                "audio_seconds": audio_seconds,
            }
        )
        return {
            "text": self._text,
            "segments": [dict(s) for s in self._segments],
            "language": self._language,
            "provider": self.name,
            "model": "stub",
            "audio_seconds": audio_seconds,
            "processing_seconds": 0.0,
        }


class LocalWhisperProvider:
    """Self-hosted Whisper via faster-whisper (CTranslate2).

    Model weights are downloaded from Hugging Face on first use into
    the standard cache (``~/.cache/huggingface``) unless
    ``model_path`` points at local weights. The model object is loaded
    lazily on the first transcribe call so importing this module is
    cheap and a missing ``faster_whisper`` install only fails when
    this backend is actually selected.
    """

    name = "local"

    def __init__(
        self,
        model_size: str = config.DEFAULT_VOICE_MODEL,
        device: str = config.LOCAL_DEVICE,
        compute_type: str = config.LOCAL_COMPUTE_TYPE,
        model_path: Optional[str] = None,
    ) -> None:
        self.model_size = model_size
        self.device = device
        self.compute_type = compute_type
        self.model_path = model_path
        self._model: Any = None

    def _load_model(self) -> Any:
        if self._model is not None:
            return self._model
        try:
            from faster_whisper import WhisperModel
        except ImportError as exc:  # pragma: no cover - env-dependent
            raise ProviderNotConfiguredError(
                "local", "faster-whisper package (pip install faster-whisper)"
            ) from exc
        try:
            self._model = WhisperModel(
                self.model_path or self.model_size,
                device=self.device,
                compute_type=self.compute_type,
            )
        except Exception as exc:
            raise ProviderError("local", "model load failed: %s" % (exc,)) from exc
        return self._model

    def transcribe(
        self,
        audio_bytes: bytes,
        language: Optional[str],
        *,
        mime_type: Optional[str] = None,
        audio_seconds: Optional[float] = None,
    ) -> dict[str, Any]:
        started = time.monotonic()
        model = self._load_model()
        load_seconds = round(time.monotonic() - started, 3)
        started = time.monotonic()  # processing excludes one-time model load
        try:
            # faster-whisper decodes via PyAV (no system ffmpeg needed)
            # and accepts a binary stream. VAD drops silent stretches so
            # long pauses do not become hallucinated words.
            segments_iter, info = model.transcribe(
                io.BytesIO(audio_bytes),
                language=language,
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 500},
                word_timestamps=False,
            )
            segments = [
                {
                    "start": round(float(s.start), 2),
                    "end": round(float(s.end), 2),
                    "text": s.text.strip(),
                }
                for s in segments_iter
            ]
        except Exception as exc:
            raise ProviderError("local", "transcription failed: %s" % (exc,)) from exc
        text = " ".join(s["text"] for s in segments).strip()
        return {
            "text": text,
            "segments": segments,
            "language": getattr(info, "language", None) or language,
            "language_probability": round(
                float(getattr(info, "language_probability", 0.0) or 0.0), 3
            ),
            "provider": self.name,
            "model": self.model_size,
            "audio_seconds": audio_seconds,
            "model_load_seconds": load_seconds,
            "processing_seconds": round(time.monotonic() - started, 3),
        }


class GeminiTranscribeProvider:
    """Gemini 3.5 Transcribe (cloud) via Files API + Interactions API.

    Same vendor + credential family as Selena's live Gemini Live mode.
    Deliberately implemented on ``urllib`` (stdlib only) so this
    backend adds no dependency. NOT live-proven: no Gemini API key is
    available in this environment (named gap GAP-1); the request
    shape follows Google's own published REST examples and is
    verified here only against a mocked HTTP layer (see tests).

    Flow (Google AI Studio docs, aistudio.google.com/docs/transcribe
    + /docs/files, fetched 2026-11-11):

    1. Upload the audio via the Files API (resumable upload):
       ``POST /upload/v1beta/files`` with
       ``X-Goog-Upload-Protocol: resumable`` /
       ``X-Goog-Upload-Command: start``; the response header
       ``x-goog-upload-url`` is the session URL to which the raw
       bytes are PUT with ``X-Goog-Upload-Command: upload, finalize``.
       The response JSON is ``{"file": {"uri": ..., "name": ...}}``.
    2. ``POST /v1beta/interactions`` with
       ``{"model": "models/gemini-3.5-transcribe", "input":
       [{"type": "file", "file_uri": <uri>}], "generation_config":
       {"transcription_config": {"language_codes": [...]}}}``.
       ``language_codes`` is [] (auto-detect) when no language is
       known, else the caller's base language code as a hint.
    3. Read the transcript from the Interaction response — primarily
       the ``outputs`` array (``{"type": "text", "text": ...}``), with
       ``output_text`` and the ``steps`` tree as fallbacks.

    The dedicated transcribe model does NOT use ``generateContent``
    (an earlier version of this provider did — that shape is wrong
    for this model; see FIX-REPORT/REPORT §8). Two residual
    uncertainties remain for the real call (GAP-1): Google's own
    REST snippets disagree on whether the Interactions request needs
    an ``Api-Revision: 2026-05-20`` header (the transcribe guide
    omits it; the Files/get-started REST examples include it — we
    send it, it is a config constant) and on the input item shape
    (``{"type": "file", "file_uri"}`` in the transcribe guide vs
    ``{"type": "audio", "uri", "mime_type"}`` in the Files guide —
    we send the transcribe guide's shape).
    """

    name = "gemini"

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: str = config.GEMINI_TRANSCRIBE_MODEL,
        timeout_seconds: int = config.GEMINI_TIMEOUT_SECONDS,
    ) -> None:
        self.api_key = api_key or os.environ.get("GEMINI_API_KEY") or os.environ.get(
            "GOOGLE_API_KEY"
        )
        self.model = model
        self.timeout_seconds = timeout_seconds

    # -- HTTP plumbing (stdlib urllib, one helper for all three calls) --

    def _post(self, url: str, data: bytes, headers: dict[str, str]) -> tuple[dict[str, Any], Any]:
        """POST ``data`` to ``url``; returns (parsed JSON, response headers).

        HTTP errors and transport failures are mapped to
        :class:`ProviderError` here, so the callers only deal with
        parsed bodies. An empty body parses as ``{}``.
        """
        request = urllib.request.Request(
            url, data=data, headers=headers, method="POST"
        )
        try:
            with urllib.request.urlopen(
                request, timeout=self.timeout_seconds
            ) as resp:
                raw = resp.read()
                headers_out = resp.headers
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:500]
            raise ProviderError(
                "gemini", "HTTP %s: %s" % (exc.code, detail)
            ) from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ProviderError("gemini", "request failed: %s" % (exc,)) from exc
        if not raw:
            return {}, headers_out
        try:
            return json.loads(raw.decode("utf-8")), headers_out
        except (ValueError, UnicodeDecodeError) as exc:
            raise ProviderError(
                "gemini", "unparsable response from %s: %s" % (url, exc)
            ) from exc

    def _upload_file(self, audio_bytes: bytes, mime: str) -> str:
        """Upload audio via the Files API (resumable); returns the file URI."""
        start_headers = {
            "x-goog-api-key": self.api_key,
            "X-Goog-Upload-Protocol": "resumable",
            "X-Goog-Upload-Command": "start",
            "X-Goog-Upload-Header-Content-Length": str(len(audio_bytes)),
            "X-Goog-Upload-Header-Content-Type": mime,
            "Content-Type": "application/json",
        }
        _body, resp_headers = self._post(
            config.GEMINI_FILES_UPLOAD_URL,
            json.dumps({"file": {"display_name": "audio"}}).encode("utf-8"),
            start_headers,
        )
        upload_url = None
        if resp_headers is not None:
            get = getattr(resp_headers, "get", None)
            if callable(get):
                upload_url = get("x-goog-upload-url")
        if not upload_url:
            raise ProviderError(
                "gemini",
                "Files API upload start returned no x-goog-upload-url",
            )
        finalize_headers = {
            "Content-Length": str(len(audio_bytes)),
            "X-Goog-Upload-Offset": "0",
            "X-Goog-Upload-Command": "upload, finalize",
        }
        body, _headers = self._post(upload_url, audio_bytes, finalize_headers)
        file_info = body.get("file") or {}
        uri = file_info.get("uri")
        if not uri:
            raise ProviderError(
                "gemini", "Files API upload returned no file URI: %s" % (body,)
            )
        return uri

    def _create_interaction(
        self, file_uri: str, language: Optional[str]
    ) -> dict[str, Any]:
        """Create the transcription interaction; returns the parsed body."""
        payload: dict[str, Any] = {
            "model": "models/" + self.model,
            "input": [{"type": "file", "file_uri": file_uri}],
        }
        if language:
            payload["generation_config"] = {
                "transcription_config": {"language_codes": [language]}
            }
        headers = {
            "x-goog-api-key": self.api_key,
            "Content-Type": "application/json",
        }
        if config.GEMINI_API_REVISION:
            headers["Api-Revision"] = config.GEMINI_API_REVISION
        body, _headers = self._post(
            config.GEMINI_INTERACTIONS_URL,
            json.dumps(payload).encode("utf-8"),
            headers,
        )
        return body

    def transcribe(
        self,
        audio_bytes: bytes,
        language: Optional[str],
        *,
        mime_type: Optional[str] = None,
        audio_seconds: Optional[float] = None,
    ) -> dict[str, Any]:
        if not self.api_key:
            raise ProviderNotConfiguredError(
                "gemini", "a Gemini API key (GEMINI_API_KEY)"
            )
        mime = mime_type or sniff_mime_type(audio_bytes)
        if mime is None:
            raise UnsupportedAudioError(
                "cannot identify the audio container; pass mime_type explicitly"
            )
        started = time.monotonic()
        file_uri = self._upload_file(audio_bytes, mime)
        body = self._create_interaction(file_uri, language)
        text = self._extract_text(body)
        segments: list[dict[str, Any]] = []
        if text and audio_seconds is not None:
            segments = [
                {"start": 0.0, "end": round(audio_seconds, 2), "text": text}
            ]
        return {
            "text": text,
            "segments": segments,
            "language": language,  # Gemini auto-detects; it does not echo a code
            "provider": self.name,
            "model": self.model,
            "audio_seconds": audio_seconds,
            "processing_seconds": round(time.monotonic() - started, 3),
        }

    @staticmethod
    def _extract_text(body: dict[str, Any]) -> str:
        """Pull the transcript out of an Interaction response body.

        Primary shape (Google's Files-API REST example reads it with
        ``jq '.outputs[] | select(.type == "text") | .text'``):
        ``{"outputs": [{"type": "text", "text": ...}]}``. Then a
        top-level ``output_text`` string (the SDK convenience
        property, if the server ever returns it). Then, as a last
        resort, any ``"text"`` strings nested under ``steps`` (the
        structured path the transcribe guide documents for
        diarization/timestamps). A non-completed interaction is an
        error, not an empty transcript.
        """
        status = body.get("status")
        if status == "failed":
            raise ProviderError(
                "gemini", "interaction failed: %s" % (body.get("error") or body,)
            )
        if status == "in_progress":
            raise ProviderError(
                "gemini",
                "interaction returned in_progress; async polling is not "
                "implemented (long-file handling is unproven — see GAP-1)",
            )
        parts: list[str] = []
        for output in body.get("outputs", []) or []:
            if isinstance(output, dict) and output.get("type") == "text":
                text = output.get("text")
                if isinstance(text, str) and text:
                    parts.append(text)
        if parts:
            return "".join(parts).strip()
        output_text = body.get("output_text")
        if isinstance(output_text, str) and output_text:
            return output_text.strip()
        # Last resort: walk the steps tree for text strings, in
        # document order (a stack would reverse them).
        # FIX-ROUND-2 R1: do NOT recurse into "annotations" — a
        # content item's word_info annotations repeat the same words
        # as text (Google's own parse-output example: steps[].content[]
        # .text == "Hello world" with word_info annotations "Hello" /
        # "world"), so walking them double-counts ("Hello world" +
        # "Hello" + "world"). Only content-level text is collected.
        def _walk(node: Any) -> None:
            if isinstance(node, dict):
                text = node.get("text")
                if isinstance(text, str) and text:
                    parts.append(text)
                for key, value in node.items():
                    if key == "annotations":
                        continue
                    _walk(value)
            elif isinstance(node, list):
                for item in node:
                    _walk(item)

        _walk(body.get("steps", []) or [])
        return "".join(parts).strip()


# ---------------------------------------------------------------------------
# Provider resolution
# ---------------------------------------------------------------------------

_PROVIDER_CLASSES: dict[str, Callable[..., Any]] = {
    "local": LocalWhisperProvider,
    "gemini": GeminiTranscribeProvider,
    "stub": StubProvider,
}


def get_provider(
    provider: Any = None, *, model: Optional[str] = None
) -> Any:
    """Resolve a provider spec to an instance.

    ``None`` -> the configured default (``SELENA_STT_PROVIDER``,
    default ``"local"``). A string names a registered backend;
    ``"stub"`` is only meaningful in tests. An object with a
    ``transcribe`` method is returned as-is (dependency injection).
    """
    if provider is None:
        provider = config.DEFAULT_PROVIDER
    if isinstance(provider, str):
        cls = _PROVIDER_CLASSES.get(provider)
        if cls is None:
            raise ValueError("unknown STT provider: %r" % (provider,))
        if provider == "local":
            return cls(model_size=model or config.DEFAULT_VOICE_MODEL)
        if provider == "gemini":
            return cls(model=model or config.GEMINI_TRANSCRIBE_MODEL)
        return cls()
    if callable(getattr(provider, "transcribe", None)):
        return provider
    raise ValueError("provider must be a name or an object with transcribe()")


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def transcribe(
    audio_bytes: bytes,
    language: Optional[str] = None,
    *,
    provider: Any = None,
    model: Optional[str] = None,
    max_bytes: int = config.MAX_AUDIO_BYTES,
    max_seconds: float = config.MAX_AUDIO_SECONDS,
    mime_type: Optional[str] = None,
) -> dict[str, Any]:
    """Transcribe audio bytes to ``{"text", "segments", "language", ...}``.

    ``language`` is a BCP-47-ish tag (``"ar"``, ``"ar-EG"``, ``"en"``) or
    ``None``/``"auto"`` for auto-detection. Raises :class:`EmptyAudioError`,
    :class:`AudioTooLargeError`, :class:`AudioTooLongError`,
    :class:`UnsupportedAudioError`, or a provider error. Silence (a
    16-bit PCM WAV at/below the RMS floor) short-circuits to an empty
    transcript without calling any provider.
    """
    if not isinstance(audio_bytes, (bytes, bytearray)):
        raise TypeError("audio_bytes must be bytes")
    audio_bytes = bytes(audio_bytes)
    if len(audio_bytes) == 0:
        raise EmptyAudioError("no audio bytes supplied")
    if len(audio_bytes) > max_bytes:
        raise AudioTooLargeError(len(audio_bytes), max_bytes)

    base_language, dialect_hint = normalize_language(language)
    # Duration cap, enforced for every container we can measure
    # (WAV/FLAC/Ogg/MP3/MP4/WebM — see audio_duration_seconds).
    # When the duration is NOT measurable (unrecognised or truncated
    # container), only the size cap above bounds the input; that is
    # an explicit, documented limitation, not a silent bypass.
    duration = audio_duration_seconds(audio_bytes)
    if duration is not None and duration > max_seconds:
        raise AudioTooLongError(duration, max_seconds)

    resolved = get_provider(provider, model=model)

    # Silence guard: never spend a model call (or hallucinate words)
    # on a WAV that contains no speech energy at all.
    rms = _wav_pcm_rms(audio_bytes)
    if rms is not None and rms <= config.SILENCE_RMS_THRESHOLD:
        return {
            "text": "",
            "segments": [],
            "language": base_language,
            "dialect_hint": dialect_hint,
            "provider": getattr(resolved, "name", str(resolved)),
            "model": getattr(resolved, "model_size", None)
            or getattr(resolved, "model", None),
            "audio_seconds": duration,
            "processing_seconds": 0.0,
            "silence": True,
        }

    mime = mime_type or sniff_mime_type(audio_bytes)
    result = resolved.transcribe(
        audio_bytes,
        base_language,
        mime_type=mime,
        audio_seconds=duration,
    )
    result.setdefault("dialect_hint", dialect_hint)
    if duration is not None:
        result.setdefault("audio_seconds", duration)
    return result
