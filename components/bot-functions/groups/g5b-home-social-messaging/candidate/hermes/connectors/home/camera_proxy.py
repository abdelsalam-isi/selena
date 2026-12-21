"""Selena-side authenticated camera proxy (Hermes handler, candidate).

Fix-round §C5 (review D4): the camera "authenticated proxy" did not
exist. The connector returned the raw hub URL
(``https://hub:8123/api/camera_proxy/<entity>``) and the UI put it in an
``<img src>`` — but a real Home Assistant hub requires a Bearer token,
which an ``<img>`` cannot send, so the image would 401. There was no
Selena-side route to carry the token.

This module is the proxy. Deploy wiring maps the Selena route
``GET /api/v1/home/devices/{entity_id}/snapshot-image`` onto
:func:`proxy_camera_image` (the HTTP route itself is still deploy
wiring — gap #3; the handler, the grant check and the fetching are
built and tested here). The flow:

1. The user's sensitive camera grant is re-checked BEFORE any network
   call (same rule as ``camera_snapshot``).
2. The hub URL comes from the user's own pairing; the HA token is
   resolved from the vault at the boundary, exactly like every other
   connector call.
3. The image is fetched from the hub with the Bearer token through the
   connector's transport (``UrllibTransport`` live, ``StubTransport``
   in tests) and returned as ``(status, content_type, bytes)`` for the
   wiring to serve to the user's own browser.
4. Image bytes pass through Hermes to the browser — never through the
   agent, never into chat text, never into a log.

The UI never sees the raw hub URL any more:
``HomeAssistantConnector.camera_snapshot`` returns the Selena proxy
route as ``snapshot_url``.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from connectors.base import ConnectorError, NotConnected
from connectors.home.home_control import HomeAssistantConnector

# The Selena-side route the browser's <img> points at. Deploy wiring
# serves proxy_camera_image() under this path.
PROXY_PATH_TEMPLATE = "/api/v1/home/devices/%s/snapshot-image"


def proxy_snapshot_url(entity_id: str) -> str:
    """The Selena-side URL a browser <img> uses for a camera — never
    the raw hub URL (an <img> cannot send the hub's Bearer token)."""
    return PROXY_PATH_TEMPLATE % entity_id


@dataclass
class CameraImage:
    """What the proxy returns: raw bytes for the deploy wiring to serve
    as an HTTP response, or a fail-closed error with no bytes."""
    ok: bool
    status: int
    content_type: str = "image/jpeg"
    body: bytes = b""
    error: Optional[str] = None


def proxy_camera_image(user_id: str, connector: HomeAssistantConnector,
                       entity_id: str) -> CameraImage:
    """Fetch one camera snapshot through the authenticated proxy.

    Grant-checked before any network call; refused (no fetch) without a
    sensitive camera grant or without a pairing. A 401 from the hub
    surfaces as an expired/revoked credential, not a generic error.
    """
    connector._check_user(user_id)
    if connector.pairing_store is not None:
        grant = connector.pairing_store.get_grant(user_id, entity_id)
        if grant is None or not grant.sensitive:
            return CameraImage(
                ok=False, status=403,
                error="camera %r requires a sensitive camera grant"
                      % entity_id)
    try:
        hub = connector._hub_url()
    except NotConnected as e:
        return CameraImage(ok=False, status=403, error=str(e))
    url = "%s/api/camera_proxy/%s" % (hub, entity_id)
    try:
        status, payload = connector.transport.request(
            "GET", url, headers=connector._auth_headers())
    except ConnectorError as e:
        return CameraImage(ok=False, status=502, error=str(e))
    if status == 401:
        return CameraImage(
            ok=False, status=401,
            error="hub returned 401: Home Assistant credential expired or "
                  "revoked — re-pair the hub")
    if not 200 <= status < 300:
        return CameraImage(ok=False, status=status,
                           error="hub returned HTTP %s for camera %s"
                                 % (status, entity_id))
    if isinstance(payload, bytes):
        return CameraImage(ok=True, status=status, body=payload)
    if isinstance(payload, dict) and isinstance(payload.get("raw"), str):
        # UrllibTransport returns non-JSON bodies as {"raw": ...}.
        return CameraImage(ok=True, status=status,
                           body=payload["raw"].encode())
    return CameraImage(
        ok=False, status=502,
        error="hub returned an unexpected snapshot payload for camera %s"
              % entity_id)
