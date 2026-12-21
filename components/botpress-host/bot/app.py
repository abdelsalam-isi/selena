"""Demo CLI — staging simulation, no live messaging.

Usage:
    python3 -m bot.app                # scripted demo conversation
    python3 -m bot.app whatsapp u_001 "فين لينك الكويز؟"
"""
from __future__ import annotations

import sys

from .channels import ChannelAdapter
from .escalation import QUEUE_PATH, digest_pending

DEMO_TURNS = [
    ("whatsapp", "batchmate_001", "السلام عليكم"),
    ("whatsapp", "batchmate_001", "فين لينك الكويز بتاع ANS و CVS؟"),
    ("whatsapp", "batchmate_002", "امتحان البايو امتى؟"),
    ("whatsapp", "batchmate_002", "عايز ملخص محاضرة الفسيولوجي"),
    ("selena_chat", "batchmate_003", "ممكن تغير لي جدول المحاضرات؟"),
    ("whatsapp", "batchmate_001", "شكرا"),
]


def main(argv: list[str]) -> int:
    try:
        adapter = ChannelAdapter()
    except ValueError as e:
        # KB load failure: fail closed with a readable diagnostic, not a
        # raw traceback (fix round 2026-11-17, M3).
        print(f"ERROR: cannot start — {e}", file=sys.stderr)
        return 1
    turns = DEMO_TURNS
    if len(argv) >= 4:
        turns = [(argv[1], argv[2], " ".join(argv[3:]))]
    for channel, user_id, text in turns:
        result = adapter.receive(channel, user_id, text)
        print(f"[{channel}/{user_id}] {text}")
        print(f"  -> intent={result['intent']} conf={result['confidence']} "
              f"action={result['action']}")
        print(f"  -> {result['reply']}")
    print("\n--- owner digest (pending escalations) ---")
    print(digest_pending(QUEUE_PATH))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
