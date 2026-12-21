"""Home Assistant connector (Hermes side, candidate).

Provider API: Home Assistant REST API
(``GET /api/states``, ``POST /api/services/<domain>/<service>``,
``GET /api/camera_proxy/<entity_id>``). Long-lived access token in the
``Authorization: Bearer`` header.

Isolation: the connector is bound to one user + the pairing the user
created (see ``pairing.py``). Every control call re-checks the device
grant for that user; an ungranted device or action is refused BEFORE
any network call — the hub never sees it. Cameras return a Selena-side
proxy URL + metadata only; image bytes are fetched by the browser
through the authenticated proxy (``connectors/home/camera_proxy.py``),
never embedded in agent text.

Live gap (see ``requires_live``): no real hub is paired in Selena.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from connectors.base import (BaseConnector, ConnectorError, Response,
                             NotConnected)
from connectors.home.pairing import PairingStore, CREDENTIAL_NAME

# Actions the agent may request, by domain. Anything else is refused.
ALLOWED_SERVICES = {
    "light": {"turn_on", "turn_off", "toggle"},
    "switch": {"turn_on", "turn_off", "toggle"},
    "climate": {"set_temperature", "set_hvac_mode", "turn_on", "turn_off"},
    "lock": {"lock", "unlock"},          # sensitive: grant + approval required
    "camera": {"snapshot"},              # sensitive: metadata only, no bytes
    "cover": {"open_cover", "close_cover", "stop_cover"},
    "fan": {"turn_on", "turn_off", "toggle", "set_percentage"},
}


@dataclass
class HomeAssistantConnector(BaseConnector):
    pairing_store: Optional[PairingStore] = None
    provider: str = "home_assistant"
    credential_name: str = CREDENTIAL_NAME

    def _hub_url(self) -> str:
        pairing = self.pairing_store.get_pairing(self.user_id) \
            if self.pairing_store else None
        if pairing is None:
            raise NotConnected(
                "user %r has no paired Home Assistant hub" % self.user_id)
        return pairing.hub_url

    # -- read -----------------------------------------------------------
    def list_devices(self, user_id: str) -> Response:
        """All entities on the hub, each annotated with whether THIS user
        has a grant for it. States are hub data; grants are ours."""
        self._check_user(user_id)
        try:
            hub = self._hub_url()
        except NotConnected as e:
            return Response(ok=False, error=str(e), provenance="stub")
        resp = self._call("GET", hub + "/api/states",
                          headers=self._auth_headers())
        if not resp.ok:
            return resp
        devices = []
        for entity in (resp.data if isinstance(resp.data, list) else []):
            entity_id = entity.get("entity_id", "")
            grant = self.pairing_store.get_grant(user_id, entity_id) \
                if self.pairing_store else None
            devices.append({
                "entity_id": entity_id,
                "domain": entity_id.split(".", 1)[0] if "." in entity_id else "",
                "state": entity.get("state"),
                "friendly_name": (entity.get("attributes") or {}).get(
                    "friendly_name", ""),
                "granted": grant is not None,
                "allowed_actions": list(grant.allowed_actions) if grant else [],
                "sensitive": bool(grant.sensitive) if grant else False,
            })
        return Response(ok=True, data={"devices": devices},
                        provenance=resp.provenance)

    def get_state(self, user_id: str, entity_id: str) -> Response:
        self._check_user(user_id)
        if self.pairing_store is not None and \
                self.pairing_store.get_grant(user_id, entity_id) is None:
            return Response(ok=False, error=(
                "device %r is not granted to this user" % entity_id),
                provenance="stub")
        try:
            hub = self._hub_url()
        except NotConnected as e:
            return Response(ok=False, error=str(e), provenance="stub")
        return self._call("GET", hub + "/api/states/" + entity_id,
                          headers=self._auth_headers())

    # -- control ----------------------------------------------------------
    def control(self, user_id: str, entity_id: str, service: str, *,
                service_data: Optional[dict] = None) -> Response:
        """Call a Home Assistant service on a granted device.

        Refused before any network call when: no pairing, no grant for
        the device, service not in ALLOWED_SERVICES for the domain, or
        the action is not in the grant's allowed_actions.
        """
        self._check_user(user_id)
        domain = entity_id.split(".", 1)[0] if "." in entity_id else ""
        allowed = ALLOWED_SERVICES.get(domain, set())
        if service not in allowed:
            return Response(ok=False, error=(
                "service %r is not allowed for domain %r (allowed: %s)"
                % (service, domain, sorted(allowed))), provenance="stub")
        if self.pairing_store is not None and not \
                self.pairing_store.is_action_allowed(user_id, entity_id, service):
            return Response(ok=False, error=(
                "action %r on %r is not granted to this user"
                % (service, entity_id)), provenance="stub")
        try:
            hub = self._hub_url()
        except NotConnected as e:
            return Response(ok=False, error=str(e), provenance="stub")
        body = {"entity_id": entity_id}
        if service_data:
            body.update(service_data)
        return self._call("POST",
                          "%s/api/services/%s/%s" % (hub, domain, service),
                          headers=self._auth_headers(), body=body)

    def camera_snapshot(self, user_id: str, entity_id: str) -> Response:
        """Snapshot metadata for a camera. Returns the Selena-side
        proxy URL the client's <img> fetches — NEVER the raw hub URL:
        a real hub requires a Bearer token, which an <img> cannot
        send, so the raw URL would 401 (fix-round §C5). The proxy
        handler is connectors/home/camera_proxy.py; the HTTP route
        (GET /api/v1/home/devices/{entity_id}/snapshot-image) is deploy
        wiring (gap #3). Image bytes never pass through the agent.
        Refused without a sensitive camera grant."""
        self._check_user(user_id)
        if self.pairing_store is not None:
            grant = self.pairing_store.get_grant(user_id, entity_id)
            if grant is None or not grant.sensitive:
                return Response(ok=False, error=(
                    "camera %r requires a sensitive camera grant" % entity_id),
                    provenance="stub")
        try:
            self._hub_url()
        except NotConnected as e:
            return Response(ok=False, error=str(e), provenance="stub")
        from connectors.home.camera_proxy import proxy_snapshot_url
        return Response(ok=True, data={
            "entity_id": entity_id,
            "snapshot_url": proxy_snapshot_url(entity_id),
            "note": "fetch via the Selena-side authenticated camera "
                    "proxy (GET /api/v1/home/devices/{entity_id}/"
                    "snapshot-image); the hub URL is never exposed to "
                    "the browser — image bytes are served by Hermes "
                    "with the vault token, never returned to the agent."},
            provenance="stub")

    # -- introspection ------------------------------------------------------
    def api_surface(self) -> dict:
        return {
            "provider": "Home Assistant REST API",
            "methods": {
                "list_devices": "GET /api/states — entities + per-user grant flags",
                "get_state": "GET /api/states/{entity_id}",
                "control": "POST /api/services/{domain}/{service} — grant-checked",
                "camera_snapshot": "proxy URL + metadata only (no image bytes)",
            },
            "auth": "long-lived access token, vault surrogate "
                    "home_assistant, Bearer header",
            "sandbox": "none — Home Assistant offers no hosted sandbox; "
                       "use a local hub or StubTransport",
        }

    def requires_live(self) -> dict:
        return {
            "status": "NAMED GAP — no live proof",
            "unblocks": [
                "pairing: a real Home Assistant hub URL + long-lived token "
                "for a test user (owner decision: whose hub, which instance)",
                "credential: token stored via the vault connect flow",
                "verification: list_devices + control against the real hub, "
                "then a second user proving cross-user refusal",
            ],
        }
