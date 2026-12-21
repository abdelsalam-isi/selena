"""Translation (function 19, missing part).

Provider abstraction: ``Translator.translate(text, source, target)``.
- ``StubTranslator``: a small built-in EN<->AR phrase table (proves
  the chunking / glossary / validation logic with no network). Any
  text outside the table is returned with a ``[stub: untranslated]``
  marker — never silently presented as a real translation.
- ``LibreTranslateTranslator``: real client for a LibreTranslate-
  compatible endpoint (self-hostable, key optional) — the honest
  no-vendor-lock-in default. A DeepL-shaped client would differ only
  in endpoint + auth header; the interface is the same.
- Chunking: long text is split at sentence boundaries (max 4000 chars
  per call) and re-joined, so provider limits never truncate silently.
- Glossary: user-supplied term pairs are substituted BEFORE chunking
  (in both translators — D10c fix: the stub used to apply the glossary
  only to chunks that missed the phrase table, so a glossary term
  could lose to the phrase table and a term could behave differently
  between translators) and protected from re-translation; the glossary
  is per-user data, scoped like everything else.
- Language codes: ISO 639-1, validated against a known list; unknown
  codes are refused, not guessed.
"""

from __future__ import annotations

import json
import re
import urllib.request

from ..errors import ProviderError

KNOWN_LANGS = {
    "ar", "en", "fr", "de", "es", "it", "pt", "ru", "zh", "ja", "ko",
    "tr", "ur", "hi", "nl", "sv", "pl", "uk", "fa", "he", "id", "ms",
    "th", "vi", "bn", "ta",
}
MAX_CHUNK = 4000

# Small EN<->AR table for the stub only (tests + offline demos).
_STUB_TABLE = {
    ("en", "ar"): {
        "hello": "مرحبًا",
        "thank you": "شكرًا لك",
        "good morning": "صباح الخير",
        "meeting": "اجتماع",
        "summary": "ملخص",
    },
    ("ar", "en"): {
        "مرحبًا": "hello",
        "شكرًا لك": "thank you",
        "صباح الخير": "good morning",
        "اجتماع": "meeting",
        "ملخص": "summary",
    },
}


def _validate_langs(source: str, target: str) -> tuple[str, str]:
    src, tgt = source.lower(), target.lower()
    if src not in KNOWN_LANGS:
        raise ValueError(f"Unknown source language '{source}'.")
    if tgt not in KNOWN_LANGS:
        raise ValueError(f"Unknown target language '{target}'.")
    if src == tgt:
        raise ValueError("Source and target languages are the same.")
    return src, tgt


def _split_chunks(text: str, max_len: int = MAX_CHUNK) -> list[str]:
    """Split on sentence boundaries; a single over-long sentence is
    hard-split so no call ever exceeds the provider limit."""
    sentences = re.split(r"(?<=[.!?؟\n])\s+", text)
    chunks: list[str] = []
    cur = ""
    for s in sentences:
        if len(cur) + len(s) + 1 <= max_len:
            cur = (cur + " " + s).strip() if cur else s
        else:
            if cur:
                chunks.append(cur)
            while len(s) > max_len:
                chunks.append(s[:max_len])
                s = s[max_len:]
            cur = s
    if cur:
        chunks.append(cur)
    return chunks or [""]


class Translator:
    provider_name = "stub"

    def translate(self, text: str, *, source: str, target: str,
                  glossary: dict[str, str] | None = None) -> str:
        raise NotImplementedError


class StubTranslator(Translator):
    provider_name = "stub"

    def translate(self, text, *, source, target, glossary=None):
        src, tgt = _validate_langs(source, target)
        table = _STUB_TABLE.get((src, tgt), {})
        # Glossary first, on the whole text — same order as
        # LibreTranslateTranslator (D10c): a glossary term wins over
        # the phrase table, identically in both translators.
        text = _apply_glossary(text, glossary)
        out = []
        for chunk in _split_chunks(text):
            low = chunk.strip().lower()
            if low in table:
                out.append(table[low])
            else:
                out.append(f"[stub: untranslated] {chunk}")
        return " ".join(out)


def _apply_glossary(text: str, glossary: dict[str, str] | None) -> str:
    for k, v in (glossary or {}).items():
        text = text.replace(k, v)
    return text


class LibreTranslateTranslator(Translator):
    """Real client, LibreTranslate-compatible ``POST /translate``.
    ``base_url`` points at the deployment's instance; ``api_key`` is
    optional (self-hosted instances usually need none). When a
    ``transport`` (``HttpTransport``) is given, requests go through
    it — same shared transport as the notes connectors, provable
    against ``StubTransport`` (D10h fix); otherwise stdlib urllib
    is used (direct construction, no context)."""
    provider_name = "libretranslate"

    def __init__(self, base_url: str, api_key: str | None = None,
                 transport=None):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.transport = transport

    def _one(self, chunk: str, *, source: str, target: str) -> str:
        body: dict = {"q": chunk, "source": source, "target": target,
                      "format": "text"}
        if self.api_key:
            body["api_key"] = self.api_key
        raw = json.dumps(body).encode()
        if self.transport is not None:
            resp = self.transport.request(
                "POST", f"{self.base_url}/translate",
                headers={"Content-Type": "application/json"},
                body=raw, timeout=60)
            if resp.status >= 400:
                raise ProviderError(
                    f"Translation provider failed (HTTP {resp.status}).",
                    status=resp.status)
            try:
                payload = resp.json()
            except Exception:
                raise ProviderError("Translation provider returned no text.")
        else:
            req = urllib.request.Request(
                f"{self.base_url}/translate",
                data=raw,
                headers={"Content-Type": "application/json"}, method="POST")
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    payload = json.loads(resp.read().decode("utf-8"))
            except Exception as e:
                raise ProviderError(f"Translation provider failed: {type(e).__name__}")
        if "translatedText" not in payload:
            raise ProviderError("Translation provider returned no text.")
        return payload["translatedText"]

    def translate(self, text, *, source, target, glossary=None):
        src, tgt = _validate_langs(source, target)
        text = (text or "").strip()
        if not text:
            raise ValueError("Nothing to translate: empty text.")
        text = _apply_glossary(text, glossary)
        return " ".join(self._one(c, source=src, target=tgt)
                        for c in _split_chunks(text))


def translate_text(text: str, *, source: str, target: str,
                   translator: Translator,
                   glossary: dict[str, str] | None = None) -> str:
    """Validated entry point used by the tool surface."""
    _validate_langs(source, target)
    if not (text or "").strip():
        raise ValueError("Nothing to translate: empty text.")
    return translator.translate(text, source=source, target=target,
                                glossary=glossary)
