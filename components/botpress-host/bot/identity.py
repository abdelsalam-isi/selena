"""Identity guard — the bot is the batch assistant, never the owner.

Hard rule: replies are templated through here. Any reply containing an
owner-impersonation phrase raises instead of being sent.

The guard normalises before checking (fix round 2026-11-17, M2): the
same `intents.normalize` the router uses — tatweel/diacritics (incl.
shadda) stripped, whitespace collapsed, alef forms unified, teh marbuta
folded — so spelling variants ("أنا عبد السلام", "عبدالسّلام",
"أنا ليدر الدفعة") are caught exactly like the plain forms. The
blocklist below is stored already-normalised for that reason.
"""
from __future__ import annotations

from . import intents

BOT_NAME = "مساعد الدفعة"

# Phrases that would mean the bot is speaking AS the owner. The owner's
# name must never appear in a bot reply at all (first-person or signature).
# Stored NORMALISED (see intents.normalize): "الدفعة" -> "الدفعه".
IMPERSONATION_BLOCKLIST = (
    "عبدالسلام",
    "عبد السلام",
    "انا عبد السلام",
    "انا الليدر",
    "انا ليدر الدفعه",
    "ليدر الدفعه",
    "انا صاحب",
)

HOLDING_REPLY = (
    "تمام، سجّلت سؤالك وحوّلته لليدر، وهيرد عليك أول ما يكون متاح."
)

NO_CONFIRMED_INFO_REPLY = (
    "لسه مفيش معلومة مؤكدة عندي عن الموضوع ده، فحوّلت سؤالك لليدر "
    "وهيرد عليك أول ما يكون متاح."
)


def check_reply(reply: str) -> str:
    """Assert a reply never impersonates the owner. Raises on violation."""
    normalised = intents.normalize(reply)
    for banned in IMPERSONATION_BLOCKLIST:
        if banned in normalised:
            raise ValueError(f"identity violation: reply contains {banned!r}")
    return reply


def wrap_answer(answer: str) -> str:
    """Prefix a KB answer with the bot identity and run the guard."""
    return check_reply(f"{BOT_NAME}: {answer}")


def holding_reply() -> str:
    return check_reply(f"{BOT_NAME}: {HOLDING_REPLY}")


def no_confirmed_info_reply() -> str:
    return check_reply(f"{BOT_NAME}: {NO_CONFIRMED_INFO_REPLY}")
