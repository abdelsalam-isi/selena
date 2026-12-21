"""Tests: media generation + translation (function 19 missing parts)."""
import base64
import json
import wave

import pytest

from hermes.g4.connectors import (
    ConnectorContext, HttpResponse, StubTransport)
from hermes.g4.errors import ProviderError
from hermes.g4.media.audio import (
    OpenAICompatibleAudioProvider, PodcastSection, StubAudioProvider,
    create_podcast, render_wav_episode, speak_text)
from hermes.g4.media.images import (
    OpenAICompatibleImageProvider, StubImageProvider, generate_image)
from hermes.g4.media.translate import (
    LibreTranslateTranslator, StubTranslator, translate_text)
from hermes.sentinel.vault import Vault


def _media_ctx(vault=None, transport=None):
    v = vault or Vault()
    return ConnectorContext(user_id="alice", vault=v,
                            transport=transport or StubTransport())


@pytest.fixture()
def home(tmp_path):
    return str(tmp_path)


def test_stub_image_is_valid_png_and_filed(home):
    img = generate_image(user_id="alice", prompt="a golden robot",
                         home_root=home, provider=StubImageProvider())
    assert img.image_bytes[:8] == b"\x89PNG\r\n\x1a\n"
    assert img.entry_id
    from hermes.g4.files.organize import Library
    lib = Library("alice", home_root=home)
    entry = lib.get(img.entry_id)
    assert entry.origin == "generated" and entry.kind == "image"


def test_image_empty_prompt_refused(home):
    with pytest.raises(ValueError):
        generate_image(user_id="alice", prompt="   ", home_root=home,
                       provider=StubImageProvider())


def test_image_bad_size_refused(home):
    with pytest.raises(ValueError):
        generate_image(user_id="alice", prompt="x", home_root=home,
                       provider=StubImageProvider(), size="9x9")


def test_stub_tts_produces_wav(home):
    rel = speak_text(user_id="alice", text="hello world", home_root=home,
                     provider=StubAudioProvider(), audio_format="wav")
    assert rel.endswith(".wav")
    from hermes.g4.files.organize import Library
    lib = Library("alice", home_root=home)
    p = lib.ws.resolve_for_read(rel)
    with wave.open(str(p), "rb") as w:
        assert w.getnframes() > 0


def test_tts_empty_and_too_long_refused(home):
    with pytest.raises(ValueError):
        speak_text(user_id="alice", text=" ", home_root=home,
                   provider=StubAudioProvider())
    with pytest.raises(ValueError):
        speak_text(user_id="alice", text="x" * 4097, home_root=home,
                   provider=StubAudioProvider())


def test_podcast_segments_manifest_and_wav_render(home):
    ep = create_podcast(
        user_id="alice", title="Biochem recap",
        sections=[PodcastSection(title="Intro", text="welcome"),
                  PodcastSection(title="Krebs", text="the cycle",
                                 voice="nova")],
        home_root=home, provider=StubAudioProvider(), audio_format="wav")
    assert len(ep.segment_paths) == 2
    assert ep.manifest_path.endswith(".manifest.json")
    out = render_wav_episode(user_id="alice", episode=ep, home_root=home)
    assert out.endswith(".episode.wav")
    from hermes.g4.files.organize import Library
    lib = Library("alice", home_root=home)
    with wave.open(str(lib.ws.resolve_for_read(out)), "rb") as w:
        assert w.getnframes() > 0


def test_podcast_empty_section_refused(home):
    with pytest.raises(ValueError):
        create_podcast(user_id="alice", title="T",
                       sections=[PodcastSection(title="S", text="  ")],
                       home_root=home, provider=StubAudioProvider())


def test_mp3_render_refused_honestly(home):
    # An mp3 episode cannot be rendered without ffmpeg — the render
    # path must refuse, not fake it.
    from hermes.g4.media.audio import PodcastEpisode
    fake = PodcastEpisode(title="T", segment_paths=[],
                          manifest_path="x.manifest.json",
                          audio_format="mp3")
    with pytest.raises(ValueError):
        render_wav_episode(user_id="alice", episode=fake, home_root=home)


def test_translate_stub_en_ar():
    tr = StubTranslator()
    assert translate_text("hello", source="en", target="ar",
                          translator=tr) == "مرحبًا"
    assert translate_text("اجتماع", source="ar", target="en",
                          translator=tr) == "meeting"


def test_translate_unknown_language_refused():
    with pytest.raises(ValueError):
        translate_text("hi", source="en", target="xx",
                       translator=StubTranslator())


def test_translate_same_language_refused():
    with pytest.raises(ValueError):
        translate_text("hi", source="en", target="en",
                       translator=StubTranslator())


def test_translate_long_text_chunked_not_truncated():
    tr = StubTranslator()
    text = ("hello. " * 1500).strip()  # ~10k chars, several chunks
    out = translate_text(text, source="en", target="ar", translator=tr)
    # Nothing is dropped by chunking; the stub honestly marks the
    # untranslatable bulk instead of pretending it translated it.
    assert out.count("hello") == 1500
    assert len(out) >= len(text)


def test_translate_glossary_applied():
    tr = StubTranslator()
    out = translate_text("Krebs cycle", source="en", target="ar",
                         translator=tr,
                         glossary={"Krebs cycle": "دورة كريبس"})
    assert "دورة كريبس" in out


def test_translate_glossary_wins_over_phrase_table():
    """D10c: the glossary is applied BEFORE chunking/lookup in both
    translators, so a glossary term wins over the stub phrase table
    (the old stub applied it only to chunks missing from the table)."""
    tr = StubTranslator()
    out = translate_text("hello", source="en", target="ar",
                         translator=tr, glossary={"hello": "أهلاً"})
    assert "أهلاً" in out
    assert "مرحبًا" not in out


def test_real_image_client_b64_via_stub_transport():
    """D10h: the real image client speaks through the shared
    HttpTransport — request shape + b64_json handling are provable
    offline against StubTransport (the old raw-urllib client was
    untestable)."""
    png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=")
    t = StubTransport()
    t.add_json("POST", "https://img.example.com/v1/images/generations", 200,
               {"data": [{"b64_json": base64.b64encode(png).decode()}]})
    vault = Vault()
    vault.store("alice", "image_api_key", "img-key-123")
    provider = OpenAICompatibleImageProvider(
        _media_ctx(vault, t), base_url="https://img.example.com/v1",
        model="gpt-image-1")
    data, mime = provider.generate("a cat", size="1024x1024")
    assert data == png and mime == "image/png"
    body = json.loads(t.last().body.decode("utf-8"))
    assert body == {"model": "gpt-image-1", "prompt": "a cat",
                    "size": "1024x1024", "quality": "standard",
                    "response_format": "b64_json", "n": 1}
    assert t.last().headers["Authorization"] == "[redacted]"


def test_real_image_client_url_fallback_and_error():
    t = StubTransport()
    t.add_json("POST", "https://img.example.com/v1/images/generations", 200,
               {"data": [{"url": "https://cdn.example.com/pic.png"}]})
    t.add("GET", "https://cdn.example.com/pic.png",
          HttpResponse(status=200, headers={"content-type": "image/png"},
                       body=b"PNG-BYTES"))
    vault = Vault()
    vault.store("alice", "image_api_key", "img-key-123")
    provider = OpenAICompatibleImageProvider(_media_ctx(vault, t),
                                             base_url="https://img.example.com/v1")
    data, mime = provider.generate("a cat")
    assert data == b"PNG-BYTES" and mime == "image/png"
    # Provider error status surfaces as ProviderError, not a crash.
    t2 = StubTransport()
    t2.add_json("POST", "https://img.example.com/v1/images/generations", 500, {"error": "boom"})
    provider2 = OpenAICompatibleImageProvider(_media_ctx(vault, t2),
                                              base_url="https://img.example.com/v1")
    with pytest.raises(ProviderError):
        provider2.generate("a cat")


def test_real_audio_client_via_stub_transport():
    """D10h: same shared-transport proof for the real TTS client."""
    t = StubTransport()
    t.add("POST", "https://aud.example.com/v1/audio/speech", HttpResponse(
        status=200, headers={"content-type": "audio/mpeg"},
        body=b"MP3-BYTES"))
    vault = Vault()
    vault.store("alice", "audio_api_key", "aud-key-123")
    provider = OpenAICompatibleAudioProvider(_media_ctx(vault, t),
                                             base_url="https://aud.example.com/v1")
    data, mime = provider.speak("hello", voice="nova", audio_format="mp3")
    assert data == b"MP3-BYTES" and mime == "audio/mpeg"
    body = json.loads(t.last().body.decode("utf-8"))
    assert body == {"model": "tts-1", "input": "hello", "voice": "nova",
                    "response_format": "mp3"}
    t2 = StubTransport()
    t2.add_json("POST", "https://aud.example.com/v1/audio/speech", 401, {"error": "bad key"})
    provider2 = OpenAICompatibleAudioProvider(_media_ctx(vault, t2),
                                              base_url="https://aud.example.com/v1")
    with pytest.raises(ProviderError):
        provider2.speak("hello")


def test_libretranslate_via_stub_transport():
    """D10h (translation): the LibreTranslate client also speaks
    through the shared transport when one is given."""
    t = StubTransport()
    t.add_json("POST", "https://lt.example.com/translate", 200, {"translatedText": "مرحبًا"})
    tr = LibreTranslateTranslator("https://lt.example.com", transport=t)
    assert tr.translate("hello", source="en", target="ar") == "مرحبًا"
    body = json.loads(t.last().body.decode("utf-8"))
    assert body["q"] == "hello" and body["source"] == "en"
    assert body["target"] == "ar"


def test_podcast_failure_writes_partial_manifest(home):
    """D10a: a section failure writes a partial manifest
    (complete:false) listing the segments that succeeded — the old
    code promised this manifest but never wrote one."""
    from hermes.g4.media.audio import AudioProvider

    class FailingProvider(AudioProvider):
        def speak(self, text, *, voice="alloy", audio_format="mp3"):
            if "boom" in text:
                raise ProviderError("synth failed")
            return StubAudioProvider().speak(text, voice=voice,
                                             audio_format="wav")

    with pytest.raises(ProviderError):
        create_podcast(
            user_id="alice", title="Recap",
            sections=[PodcastSection(title="Intro", text="welcome"),
                      PodcastSection(title="Bad", text="boom section")],
            home_root=home, provider=FailingProvider(), audio_format="wav")
    from hermes.g4.files.organize import Library
    lib = Library("alice", home_root=home)
    manifests = [e for e in lib.list()
                 if e.rel_path.endswith(".manifest.json")]
    assert len(manifests) == 1
    manifest = json.loads(
        lib.ws.resolve_for_read(manifests[0].rel_path).read_text())
    assert manifest["complete"] is False
    assert len(manifest["segments"]) == 1
    assert manifest["failed_section"] == 2
    assert "boom" not in json.dumps(manifest["segments"])
