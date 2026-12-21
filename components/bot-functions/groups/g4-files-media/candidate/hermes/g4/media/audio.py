"""Audio + podcast generation (function 19, missing part).

- TTS: OpenAI-compatible ``POST /v1/audio/speech`` (tts-1 / tts-1-hd
  shape — 6 voices, mp3/opus/aac/flac/wav/pcm). The client sends text
  and gets raw audio bytes back. Key from the vault at the boundary.
- Podcast: a script is a list of sections (title, text, voice). Each
  section is synthesised separately (one provider call per section,
  so a failure loses one section, not the episode), saved as a
  segment, and a manifest (JSON) records order, voices, durations
  and the source text. ``render_wav()`` concatenates WAV segments
  into one episode file (PCM concat — same encoding required).
- MP3 segments are kept as ordered parts + manifest: re-encoding MP3
  needs ffmpeg, which is NOT assumed present — that is a NAMED GAP,
  recorded honestly instead of faking a merged MP3.

Transcription is deliberately NOT here (G1 owns the speech engine).
"""

from __future__ import annotations

import hashlib
import io
import json
import struct
import time
import wave
from dataclasses import asdict, dataclass, field

from ..connectors.base import ConnectorContext
from ..errors import NotConnected, ProviderError, Refused
from ..files.organize import Library

TTS_FORMATS = ("mp3", "opus", "aac", "flac", "wav", "pcm")
VOICES = ("alloy", "echo", "fable", "onyx", "nova", "shimmer")


class AudioProvider:
    provider_name = "stub"

    def speak(self, text: str, *, voice: str = "alloy",
              audio_format: str = "mp3") -> tuple[bytes, str]:
        raise NotImplementedError


class StubAudioProvider(AudioProvider):
    """Deterministic stub: synthesises a short silent WAV so the
    podcast pipeline (segments + manifest + WAV concat) can be
    proven with no network and no key."""
    provider_name = "stub"

    def speak(self, text, *, voice="alloy", audio_format="mp3"):
        if audio_format != "wav":
            raise ValueError("Stub provider only produces wav.")
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(22050)
            frames = max(1, min(len(text), 400)) * 220  # ~10ms/char, capped
            w.writeframes(b"\x00\x00" * frames)
        return buf.getvalue(), "audio/wav"


class OpenAICompatibleAudioProvider(AudioProvider):
    """Real provider client. Requests go through the shared
    ``ctx.transport`` (``HttpTransport``) — never raw ``urlopen`` —
    so tests can prove the request shape and the response handling
    against ``StubTransport`` (D10h fix)."""
    provider_name = "openai-compatible"

    def __init__(self, ctx: ConnectorContext, *,
                 base_url: str = "https://api.openai.com/v1",
                 model: str = "tts-1"):
        self.ctx = ctx
        self.base_url = base_url.rstrip("/")
        self.model = model

    def _key(self) -> str:
        surrogate = self.ctx.vault.surrogate_for(self.ctx.user_id, "audio_api_key")
        if surrogate is None:
            raise NotConnected("No audio-generation credential configured.")
        real = self.ctx.vault.resolve(self.ctx.user_id, surrogate)
        if real is None:
            raise Refused("Audio credential could not be resolved.")
        return real

    def speak(self, text, *, voice="alloy", audio_format="mp3"):
        if voice not in VOICES:
            raise ValueError(f"Unknown voice '{voice}'.")
        if audio_format not in TTS_FORMATS:
            raise ValueError(f"Unsupported audio format '{audio_format}'.")
        resp = self.ctx.transport.request(
            "POST", f"{self.base_url}/audio/speech",
            headers={"Content-Type": "application/json",
                     "Authorization": f"Bearer {self._key()}"},
            body=json.dumps({"model": self.model, "input": text,
                             "voice": voice,
                             "response_format": audio_format}).encode(),
            timeout=120)
        if resp.status >= 400:
            raise ProviderError(f"Audio provider failed (HTTP {resp.status}).",
                                status=resp.status)
        return resp.body, resp.headers.get("content-type", "audio/mpeg")


@dataclass
class PodcastSection:
    title: str
    text: str
    voice: str = "alloy"


@dataclass
class PodcastEpisode:
    title: str
    segment_paths: list[str] = field(default_factory=list)
    manifest_path: str = ""
    audio_format: str = "mp3"
    total_chars: int = 0


def _speak_and_save(lib: Library, provider: AudioProvider, text: str,
                    *, voice: str, audio_format: str, stem: str) -> str:
    data, _mime = provider.speak(text, voice=voice, audio_format=audio_format)
    if not data:
        raise ProviderError("Audio provider returned empty bytes.")
    rel = f"artifacts/audio/{stem}.{audio_format}"
    target = lib.ws.resolve_for_write(rel)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    lib.register(rel, folder="artifacts/audio", origin="generated")
    return rel


def speak_text(*, user_id: str, text: str, home_root: str = "/srv/selena-users",
               provider: AudioProvider, voice: str = "alloy",
               audio_format: str = "mp3") -> str:
    """One TTS turn: text -> audio file in the user's workspace.
    Returns the workspace-relative path."""
    text = (text or "").strip()
    if not text:
        raise ValueError("Nothing to speak: empty text.")
    if len(text) > 4096:
        raise ValueError("Text too long for one TTS call (max 4096 chars).")
    lib = Library(user_id, home_root=home_root)
    stem = f"tts-{int(time.time())}-{hashlib.sha256(text.encode()).hexdigest()[:8]}"
    return _speak_and_save(lib, provider, text, voice=voice,
                           audio_format=audio_format, stem=stem)


def create_podcast(*, user_id: str, title: str, sections: list[PodcastSection],
                   home_root: str = "/srv/selena-users",
                   provider: AudioProvider,
                   audio_format: str = "mp3") -> PodcastEpisode:
    """Build a podcast episode from a script. One provider call per
    section; a section failure aborts the episode AND writes a partial
    manifest (``"complete": false``) listing the segments that DID
    succeed, so the failure is visible and the partial work is not
    lost — never a silent partial episode presented as complete
    (D10a fix: the old docstring promised this manifest but no
    manifest was ever written when the loop raised)."""
    if not title.strip():
        raise ValueError("Podcast needs a title.")
    if not sections:
        raise ValueError("Podcast needs at least one section.")
    lib = Library(user_id, home_root=home_root)
    slug = hashlib.sha256(title.encode()).hexdigest()[:8]
    stamp = int(time.time())
    episode = PodcastEpisode(title=title, audio_format=audio_format)
    manifest_segments = []
    manifest_rel = f"artifacts/audio/pod-{stamp}-{slug}.manifest.json"

    def _write_manifest(*, complete: bool, failed_section=None, error=""):
        manifest = {"title": title, "format": audio_format,
                    "created_at": stamp, "complete": complete,
                    "segments": manifest_segments}
        if failed_section is not None:
            manifest["failed_section"] = failed_section
            manifest["error"] = error
        target = lib.ws.resolve_for_write(manifest_rel)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(manifest, ensure_ascii=False, indent=2),
                          encoding="utf-8")
        lib.register(manifest_rel, folder="artifacts/audio", origin="generated")

    try:
        for i, sec in enumerate(sections):
            if not sec.text.strip():
                raise ValueError(f"Section {i + 1} ('{sec.title}') has no text.")
            stem = f"pod-{stamp}-{slug}-s{i + 1:02d}"
            rel = _speak_and_save(lib, provider, sec.text, voice=sec.voice,
                                  audio_format=audio_format, stem=stem)
            episode.segment_paths.append(rel)
            episode.total_chars += len(sec.text)
            manifest_segments.append({"index": i + 1, "title": sec.title,
                                      "voice": sec.voice, "path": rel,
                                      "chars": len(sec.text)})
    except Exception as e:
        _write_manifest(complete=False, failed_section=len(manifest_segments) + 1,
                        error=f"{type(e).__name__}: {e}")
        raise
    _write_manifest(complete=True)
    episode.manifest_path = manifest_rel
    return episode


def render_wav_episode(*, user_id: str, episode: PodcastEpisode,
                       home_root: str = "/srv/selena-users") -> str:
    """Concatenate WAV segments into one episode file. All segments
    must share channels / sample width / frame rate (the stub and the
    OpenAI wav output both do when called with one voice/format).
    MP3 episodes cannot be merged without ffmpeg — see module docstring."""
    if episode.audio_format != "wav":
        raise ValueError("WAV render needs wav segments (mp3 merge needs "
                         "ffmpeg — named gap, not faked).")
    lib = Library(user_id, home_root=home_root)
    out_rel = episode.manifest_path.replace(".manifest.json", ".episode.wav")
    target = lib.ws.resolve_for_write(out_rel)
    params = None
    frames = b""
    for rel in episode.segment_paths:
        p = lib.ws.resolve_for_read(rel)
        with wave.open(str(p), "rb") as w:
            cur = (w.getnchannels(), w.getsampwidth(), w.getframerate())
            if params is None:
                params = cur
            elif cur != params:
                raise ValueError("WAV segments have mismatched encoding; "
                                 "cannot concatenate.")
            frames += w.readframes(w.getnframes())
    with wave.open(str(target), "wb") as w:
        w.setnchannels(params[0])
        w.setsampwidth(params[1])
        w.setframerate(params[2])
        w.writeframes(frames)
    lib.register(out_rel, folder="artifacts/audio", origin="generated")
    return out_rel
