"""Intent router: Arabic-normalised keyword scoring with a threshold.

Botpress semantics: intents are recognised by weighted keyword/phrase
matches, a confidence score, and a threshold below which the flow falls
through to human handoff (escalation) instead of guessing.

Scoring (fix round 2026-11-17, M4): keywords are deduplicated AFTER
normalisation — variants that normalise to the same form (e.g. "شكرا" /
"شكراً", "محاضرة" / "محاضره", "اهلا" / "أهلا") count ONCE, keeping the
highest weight. With denominator 4, reachable scores are 0.25 / 0.50 /
0.70 (short-query boost) / 0.75 / 1.0, so the 0.55 content threshold is a
real boundary: 2 points (0.50) escalates, 3 points (0.75) is served.
"""
from __future__ import annotations

import re
import unicodedata

CONFIDENCE_THRESHOLD = 0.55
# Static intents (greeting/thanks) are conversational, not factual: one
# strong keyword (2 points = 0.50) is enough to answer them. Content
# intents need CONFIDENCE_THRESHOLD (3 points = 0.75).
STATIC_THRESHOLD = 0.50
_SCORE_DENOMINATOR = 4.0

# (keyword, weight) — strong=2, normal=1. Phrases count as a single hit.
INTENTS: dict[str, list[tuple[str, int]]] = {
    "quiz": [
        ("كويز", 2), ("الكويز", 2), ("quiz", 2),
        ("ans", 1), ("cvs", 1), ("لينك", 1), ("رابط", 1),
        ("100 سؤال", 2), ("اسئله", 1), ("أسئلة", 1), ("اختبار تفاعلي", 2),
        ("mcq", 1),
    ],
    "exam_schedule": [
        ("جدول", 2), ("جدول الامتحان", 2), ("جدول الامتحانات", 2),
        ("ميدتيرم", 2), ("امتحان", 1), ("الامتحان", 1),
        ("امتى الامتحان", 2), ("موعد الامتحان", 2), ("تاريخ الامتحان", 2),
        ("اللجنه", 1), ("اللجنة", 1), ("قاعه", 1), ("قاعة", 1),
    ],
    "lecture_materials": [
        ("محاضره", 2), ("محاضرة", 2), ("محاضرات", 2),
        ("سلايد", 2), ("سلايدات", 2), ("ملخص", 2), ("ملخصات", 2),
        ("شرح", 1), ("ريكورد", 2), ("تسجيل", 1), ("pdf", 1),
        ("المحاضره", 2),
    ],
    "assignments": [
        ("واجب", 2), ("اسايمنت", 2), ("تكليف", 2),
        ("تسليم", 2), ("تسليم الواجب", 2), ("ديدلاين", 2),
    ],
    "announcements": [
        ("اعلان", 2), ("اعلانات", 2), ("إعلان", 2),
        ("اخبار", 1), ("قرار", 1), ("جديد", 1),
    ],
    "greeting": [
        ("سلام", 2), ("اهلا", 2), ("أهلا", 2), ("مرحبا", 2),
        ("صباح الخير", 2), ("مساء الخير", 2), ("هاي", 1), ("ازيك", 2),
    ],
    "thanks": [
        ("شكرا", 2), ("شكراً", 2), ("تسلم", 2), ("متشكر", 2),
    ],
}

_GREETING_REPLY = "أهلاً بيك! أنا مساعد الدفعة — اسألني عن الكويز أو أي حاجة تخص الدفعة، ولو مش عارف هحوّل سؤالك لليدر."
_THANKS_REPLY = "العفو! بالتوفيق في الميدتيرم."


def normalize(text: str) -> str:
    """Arabic-tolerant normalisation: alef variants, teh marbuta, diacritics."""
    text = unicodedata.normalize("NFKD", text)
    text = "".join(c for c in text if not unicodedata.combining(c))
    text = text.replace("ـ", "")  # tatweel (U+0640) — strip it
    text = text.lower()
    text = re.sub(r"[أإآٱ]", "ا", text)
    text = text.replace("ة", "ه")
    text = text.replace("ى", "ي")
    text = re.sub(r"\s+", " ", text).strip()
    return text


def _deduped_keywords(intent: str) -> list[tuple[str, int]]:
    """Keywords for an intent, deduplicated after normalisation.

    Variants that normalise to the same form keep only the highest
    weight, so "شكرا" + "شكراً" score 2 points, not 4.
    """
    seen: dict[str, int] = {}
    for keyword, weight in INTENTS[intent]:
        norm = normalize(keyword)
        if norm not in seen or weight > seen[norm]:
            seen[norm] = weight
    return list(seen.items())


def _score(norm: str, points: int) -> float:
    score = min(1.0, points / _SCORE_DENOMINATOR)
    # Short unambiguous query (<=2 words, >=1 strong keyword): boost.
    if len(norm.split()) <= 2 and points >= 2:
        score = max(score, 0.70)
    return round(score, 2)


def route_all(text: str) -> list[tuple[str, float]]:
    """Score every intent: [(intent, confidence)] best first, hits only.

    Order is by points descending; ties keep INTENTS definition order
    (stable sort), matching the old single-best behaviour.
    """
    norm = normalize(text)
    scored: list[tuple[str, float, int]] = []
    for intent in INTENTS:
        points = 0
        for keyword, weight in _deduped_keywords(intent):
            if keyword in norm:
                points += weight
        if points > 0:
            scored.append((intent, _score(norm, points), points))
    scored.sort(key=lambda item: -item[2])
    return [(intent, confidence) for intent, confidence, _ in scored]


def route(text: str) -> tuple[str, float]:
    """Return (intent, confidence). ``unknown`` with 0.0 when nothing hits."""
    scored = route_all(text)
    if not scored:
        return "unknown", 0.0
    return scored[0]


def static_reply(intent: str) -> str | None:
    """Direct replies for intents that need no KB fact."""
    if intent == "greeting":
        return _GREETING_REPLY
    if intent == "thanks":
        return _THANKS_REPLY
    return None
