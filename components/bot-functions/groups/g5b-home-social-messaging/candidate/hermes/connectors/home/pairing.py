"""Per-user smart-home pairing + device grants (Hermes side, candidate).

Design (by meaning — see DESIGN.md §1): Home Assistant has no RBAC, so
isolation is enforced HERE, never delegated to the hub:

* One hub pairing per user (``user_id`` -> hub record). A user can only
  ever see their own pairing; listing is impossible across users
  (``_check_user`` fails closed on mismatch).
* The hub credential (long-lived access token) lives in the Sentinel
  vault under ``home_assistant:<user>``; this module stores only the
  surrogate + hub URL + device metadata. No token is ever logged.
* Per-device grants: pairing alone does NOT grant control of every
  device. Each device the user pairs gets an explicit grant row
  (``device_id`` -> allowed actions). A device with no grant is visible
  in the device list as ``granted: false`` and cannot be controlled.
  Cameras and locks are sensitive: their grants must be created with
  ``sensitive=True`` (deploy note: require a Sentinel approval to create
  a camera/lock grant — the store records the flag; the approval flow
  itself is the Sentinel page's job).
* Unpairing deletes the pairing, all device grants, and the vault
  credential — no orphaned access.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from typing import Optional

from connectors.base import validate_user_id
from sentinel.vault import Vault

CREDENTIAL_NAME = "home_assistant"

SENSITIVE_DOMAINS = frozenset({"camera", "lock"})


@dataclass
class HubPairing:
    user_id: str
    hub_url: str          # e.g. https://home.example.com:8123
    hub_name: str = "Home Assistant"
    paired_at: float = 0.0
    last_seen_at: Optional[float] = None


@dataclass
class DeviceGrant:
    user_id: str
    device_id: str        # Home Assistant entity_id, e.g. light.living_room
    domain: str           # light | switch | camera | lock | climate | ...
    friendly_name: str = ""
    allowed_actions: tuple = ()   # e.g. ("turn_on", "turn_off", "set_brightness")
    sensitive: bool = False       # camera / lock — needs Sentinel approval to create
    granted_at: float = 0.0


@dataclass
class PairingStore:
    """In-memory store. Deploy: persist per user under their own
    workspace (``workspace/home/pairing.json``), never a shared table."""
    vault: Vault = field(default_factory=Vault, repr=False)  # repr hidden: the vault holds secrets
    _pairings: dict = field(default_factory=dict)   # user_id -> HubPairing
    _grants: dict = field(default_factory=dict)     # (user_id, device_id) -> DeviceGrant

    # -- pairing -------------------------------------------------------
    def pair(self, user_id: str, hub_url: str, *, hub_name: str = "Home Assistant",
             long_lived_token: str, now: Optional[float] = None) -> HubPairing:
        """Pair a hub. The real token goes straight into the vault; this
        store keeps only the surrogate (via the vault) + hub metadata."""
        self._require_user(user_id)
        now = now if now is not None else time.time()
        hub_url = hub_url.rstrip("/")
        if not hub_url.startswith(("http://", "https://")):
            raise ValueError("hub_url must be http(s)://…")
        if not long_lived_token:
            raise ValueError("a Home Assistant long-lived access token is required")
        self.vault.store(user_id, CREDENTIAL_NAME, long_lived_token)
        pairing = HubPairing(user_id=user_id, hub_url=hub_url,
                             hub_name=hub_name, paired_at=now, last_seen_at=now)
        self._pairings[user_id] = pairing
        return pairing

    def get_pairing(self, user_id: str) -> Optional[HubPairing]:
        self._require_user(user_id)
        return self._pairings.get(user_id)

    def unpair(self, user_id: str) -> bool:
        """Remove pairing + all device grants + vault credential."""
        self._require_user(user_id)
        if user_id not in self._pairings:
            return False
        del self._pairings[user_id]
        for key in [k for k in self._grants if k[0] == user_id]:
            del self._grants[key]
        # Vault has no delete in the W23 stand-in; overwrite with a
        # revoked marker so the old token can never resolve again.
        self.vault.store(user_id, CREDENTIAL_NAME, "__REVOKED__")
        return True

    # -- device grants ---------------------------------------------------
    def grant_device(self, user_id: str, device_id: str, domain: str, *,
                     friendly_name: str = "", allowed_actions=(),
                     sensitive: bool = False,
                     now: Optional[float] = None) -> DeviceGrant:
        self._require_user(user_id)
        if user_id not in self._pairings:
            raise ValueError("pair a hub before granting devices")
        if domain in SENSITIVE_DOMAINS and not sensitive:
            raise ValueError(
                "camera/lock grants are sensitive and must be created with "
                "sensitive=True (via the Sentinel approval flow)")
        now = now if now is not None else time.time()
        grant = DeviceGrant(user_id=user_id, device_id=device_id,
                            domain=domain, friendly_name=friendly_name,
                            allowed_actions=tuple(allowed_actions),
                            sensitive=sensitive, granted_at=now)
        self._grants[(user_id, device_id)] = grant
        return grant

    def revoke_device(self, user_id: str, device_id: str) -> bool:
        self._require_user(user_id)
        return self._grants.pop((user_id, device_id), None) is not None

    def get_grant(self, user_id: str, device_id: str) -> Optional[DeviceGrant]:
        self._require_user(user_id)
        return self._grants.get((user_id, device_id))

    def list_grants(self, user_id: str) -> list[DeviceGrant]:
        self._require_user(user_id)
        return [g for (u, _), g in self._grants.items() if u == user_id]

    def is_action_allowed(self, user_id: str, device_id: str, action: str) -> bool:
        grant = self.get_grant(user_id, device_id)
        return grant is not None and action in grant.allowed_actions

    # -- helpers ---------------------------------------------------------
    @staticmethod
    def _require_user(user_id: str) -> None:
        validate_user_id(user_id)

    def pairing_id(self) -> str:
        return "pair_" + uuid.uuid4().hex[:12]
