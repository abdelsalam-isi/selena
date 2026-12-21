"""Function 21 — per-user phone/watch pairing.

HealthKit (iOS) and Health Connect (Android) are read ON-DEVICE; there
is no server-side Apple Health API and no provider login. Pairing here
means: record which phone/platform the user pairs, which data types
they granted, and drive the on-device permission flow. The Selena app
(or, in the Muse-side reference deployment, the ``health-cli auth
connect`` flow) opens the system permission sheet on the phone; the
user grants per-type access there. Hermes only ever stores the
pairing record + the aggregates the phone later uploads.

Rules (from the connector docs + research):
- One active provider per user. A second pairing replaces the first
  (explicitly, never silently merging two providers' steps) — but the
  replacement is STAGED as pending and only takes over when the user
  confirms it on the new phone; the current active pairing keeps
  syncing until then.
- Partial grants are normal: a user may grant steps but deny heart
  rate. Missing permission => that metric is UNKNOWN, never zero.
- Revocation happens on the phone (iOS Health app / Android settings);
  Hermes marks the pairing revoked when told, and revoking does NOT
  delete already-synced records (delete is a separate, explicit,
  approval-gated operation: ``HealthService.delete_user_data`` with
  ``confirm=True``).
- Offline phone => no new sync is possible; say so, do not re-prompt.
- §36: a pairing record is only ever read/written for its own user.
"""
from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone

from .store import HealthStore, require_user

PROVIDERS = {"healthkit": "ios", "healthconnect": "android"}
# Data types the Selena health surface asks for (subset of what the
# platforms offer; requesting 40 types for 5 uses is an App Store
# rejection risk — ask only for what is used).
REQUESTED_CATEGORIES = [
    "steps", "heart_rate", "sleep", "workout", "active_energy",
    "resting_heart_rate", "weight", "blood_pressure",
]

# What the user must do on the phone, per provider (no URL is invented:
# the connect step is an on-device sheet, not a link — except the
# Muse-side reference CLI, which returns a connect_url; see providers.py).
PAIRING_INSTRUCTIONS = {
    "healthkit": (
        "On your iPhone, open the Selena app → Health → Connect Apple Health. "
        "iOS shows the Health permission sheet; turn on the data types you "
        "want to share (steps, heart rate, sleep, workouts). Apple Watch data "
        "arrives through Apple Health automatically — do not pair the watch "
        "separately. To revoke, use iPhone Settings → Health → Data Access."),
    "healthconnect": (
        "On your Android phone, open the Selena app → Health → Connect Health Connect. "
        "Android shows the Health Connect permission sheet (Android 14+ has it "
        "built in; older versions need the Health Connect app); turn on the "
        "data types you want to share. To revoke, use Android Settings → "
        "Health Connect permissions."),
}


@dataclass
class Pairing:
    user_id: str
    provider: str
    platform: str
    device_id: str | None = None
    status: str = "pending"  # pending | active | revoked | offline
    granted_categories: list = field(default_factory=list)
    created_at: str = ""
    confirmed_at: str | None = None
    last_sync_at: str | None = None
    revoked_at: str | None = None


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def start_pairing(store: HealthStore, user_id: str, provider: str,
                  device_id: str | None = None) -> dict:
    """Begin pairing. Returns the pairing record + phone instructions.

    Does NOT claim a connection exists: status stays 'pending' until
    confirm_pairing() is called with the granted categories the phone
    actually reported. If the user already has an ACTIVE pairing, that
    pairing is left untouched and the new one is staged as a pending
    replacement — it only takes over on confirmation, so sync keeps
    working on the old provider in the meantime.
    """
    require_user(user_id)
    if provider not in PROVIDERS:
        raise ValueError(f"unknown health provider: {provider!r} "
                         f"(expected one of {sorted(PROVIDERS)})")
    existing = store.get_pairing(user_id)
    replaces = bool(existing and existing["status"] == "active"
                    and existing["provider"] != provider)
    if existing and existing["status"] == "active":
        # Keep the active pairing live; stage the replacement separately.
        store.set_pending_pairing(user_id, provider, PROVIDERS[provider],
                                  device_id, _now())
        return {
            "user_id": user_id,
            "provider": provider,
            "platform": PROVIDERS[provider],
            "status": "pending",
            "device_id": device_id,
            "requested_categories": list(REQUESTED_CATEGORIES),
            "instructions": PAIRING_INSTRUCTIONS[provider],
            "replaces_active_provider": replaces,
            "note": ("Your current pairing stays active until you confirm "
                     "the new one — sync keeps working on it meanwhile."),
        }
    pairing = Pairing(user_id=user_id, provider=provider,
                      platform=PROVIDERS[provider], device_id=device_id,
                      status="pending", created_at=_now())
    store.upsert_pairing(user_id, provider, PROVIDERS[provider], device_id,
                         "pending", [], pairing.created_at)
    return {
        "user_id": user_id,
        "provider": provider,
        "platform": PROVIDERS[provider],
        "status": "pending",
        "device_id": device_id,
        "requested_categories": list(REQUESTED_CATEGORIES),
        "instructions": PAIRING_INSTRUCTIONS[provider],
        "replaces_active_provider": replaces,
    }


def confirm_pairing(store: HealthStore, user_id: str,
                    granted_categories: list[str],
                    device_id: str | None = None) -> dict:
    """Confirm after the phone reports the grant. Partial grants kept as-is.

    If a replacement was staged by start_pairing(), confirming it is
    the moment it takes over: the old active provider is replaced only
    now, never when the replacement was merely started.
    """
    require_user(user_id)
    pending = store.get_pending_pairing(user_id)
    granted = [c for c in granted_categories if c in REQUESTED_CATEGORIES]
    unknown = [c for c in granted_categories if c not in REQUESTED_CATEGORIES]
    if pending is not None:
        store.upsert_pairing(
            user_id, pending["provider"], pending["platform"],
            device_id or pending["device_id"], "active", granted,
            pending["created_at"], confirmed_at=_now())
        store.clear_pending_pairing(user_id)
        return {
            "user_id": user_id, "provider": pending["provider"],
            "status": "active",
            "granted_categories": granted,
            "denied_or_unknown_categories": sorted(
                set(REQUESTED_CATEGORIES) - set(granted)) + unknown,
            "note": ("Denied types are UNKNOWN, not zero. Re-prompt only the "
                     "types the user declined, with a per-type reason."),
        }
    row = store.get_pairing(user_id)
    if row is None or row["status"] not in ("pending", "active", "offline"):
        raise ValueError("no pending pairing to confirm for this user")
    store.upsert_pairing(
        user_id, row["provider"], row["platform"],
        device_id or row["device_id"], "active", granted,
        row["created_at"], confirmed_at=_now(),
        last_sync_at=row["last_sync_at"])
    return {
        "user_id": user_id, "provider": row["provider"], "status": "active",
        "granted_categories": granted,
        "denied_or_unknown_categories": sorted(
            set(REQUESTED_CATEGORIES) - set(granted)) + unknown,
        "note": ("Denied types are UNKNOWN, not zero. Re-prompt only the "
                 "types the user declined, with a per-type reason."),
    }


def mark_offline(store: HealthStore, user_id: str) -> None:
    require_user(user_id)
    row = store.get_pairing(user_id)
    if row:
        store.upsert_pairing(user_id, row["provider"], row["platform"],
                             row["device_id"], "offline",
                             json.loads(row["granted_categories"]),
                             row["created_at"], row["confirmed_at"],
                             row["last_sync_at"], row["revoked_at"])


def revoke_pairing(store: HealthStore, user_id: str) -> dict:
    """Mark revoked (done on the phone). Synced records are NOT deleted."""
    require_user(user_id)
    row = store.get_pairing(user_id)
    if row is None:
        raise ValueError("no pairing to revoke for this user")
    store.clear_pending_pairing(user_id)
    store.upsert_pairing(user_id, row["provider"], row["platform"],
                         row["device_id"], "revoked",
                         json.loads(row["granted_categories"]),
                         row["created_at"], row["confirmed_at"],
                         row["last_sync_at"], revoked_at=_now())
    return {"user_id": user_id, "provider": row["provider"],
            "status": "revoked",
            "note": ("Revoking stops future syncs. Already-synced records "
                     "remain until an explicit delete is approved.")}


def pairing_status(store: HealthStore, user_id: str) -> dict:
    require_user(user_id)
    row = store.get_pairing(user_id)
    pending = store.get_pending_pairing(user_id)
    pending_info = None
    if pending is not None:
        pending_info = {"provider": pending["provider"],
                        "platform": pending["platform"],
                        "device_id": pending["device_id"],
                        "created_at": pending["created_at"]}
    if row is None:
        return {"user_id": user_id, "paired": False, "provider": None,
                "status": None, "granted_categories": [],
                "pending_replacement": pending_info,
                "missing_categories_are": "unknown, not zero"}
    return {"user_id": user_id, "paired": row["status"] == "active",
            "provider": row["provider"], "platform": row["platform"],
            "status": row["status"],
            "granted_categories": json.loads(row["granted_categories"]),
            "device_id": row["device_id"],
            "last_sync_at": row["last_sync_at"],
            "pending_replacement": pending_info,
            "missing_categories_are": "unknown, not zero"}
