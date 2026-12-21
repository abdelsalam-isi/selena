"""Function 23 — home pairing, grants, control, cameras, §36."""

import pytest

from connectors.base import IsolationViolation, NotConnected, StubTransport
from connectors.home.home_control import HomeAssistantConnector
from connectors.home.pairing import PairingStore
from sentinel.vault import Vault
from conftest import canned_states

USER = "u_alice"
OTHER = "u_bob"
HUB = "https://home.example.com:8123"


def _paired(vault, stub, user=USER):
    store = PairingStore(vault=vault)
    store.pair(user, HUB, long_lived_token="ha-token-%s" % user)
    return store


def _connector(vault, stub, store, user=USER):
    return HomeAssistantConnector(
        user_id=user, vault=vault, transport=stub,
        credential_name="home_assistant", pairing_store=store)


def test_pair_stores_token_only_in_vault(vault):
    store = _paired(vault, StubTransport())
    pairing = store.get_pairing(USER)
    assert pairing.hub_url == HUB
    # The pairing record itself holds no token material.
    assert "ha-token" not in repr(pairing)
    assert vault.has(USER, "home_assistant")
    # Fix-round §C3: repr(store) no longer leaks the token — the vault
    # copy sets repr=False on _secrets and the store hides its vault
    # field from repr (recorded divergence — see REPORT.md).
    assert "ha-token-%s" % USER not in repr(store)


def test_pair_rejects_bad_url(vault):
    store = PairingStore(vault=vault)
    with pytest.raises(ValueError):
        store.pair(USER, "home.example.com", long_lived_token="x")


def test_unpair_deletes_grants_and_revokes(vault):
    stub = StubTransport()
    store = _paired(vault, stub)
    store.grant_device(USER, "light.living_room", "light",
                       allowed_actions=("turn_on", "turn_off"))
    conn = _connector(vault, stub, store)
    assert conn.is_connected() is True
    assert store.unpair(USER) is True
    assert store.get_pairing(USER) is None
    assert store.list_grants(USER) == []
    # Fix-round §m4: after unpair the credential is a "__REVOKED__"
    # marker (W23 vault has no delete) — is_connected() must answer
    # False for it, and resolving it must fail, not return the marker.
    assert conn.is_connected() is False
    from connectors.base import CredentialMissing
    with pytest.raises(CredentialMissing):
        conn._resolve_credential()
    resp = conn.list_devices(USER)
    assert resp.ok is False  # NotConnected -> refused, no network call


def test_camera_lock_grants_require_sensitive_flag(vault):
    store = _paired(vault, StubTransport())
    with pytest.raises(ValueError):
        store.grant_device(USER, "camera.front_door", "camera",
                           allowed_actions=("snapshot",))
    g = store.grant_device(USER, "camera.front_door", "camera",
                           allowed_actions=("snapshot",), sensitive=True)
    assert g.sensitive is True


def test_list_devices_annotates_grants(vault, stub):
    store = _paired(vault, stub)
    store.grant_device(USER, "light.living_room", "light",
                       friendly_name="Living Room",
                       allowed_actions=("turn_on", "turn_off"))
    stub.register("GET", HUB + "/api/states", 200, canned_states())
    conn = _connector(vault, stub, store)
    resp = conn.list_devices(USER)
    assert resp.ok and resp.provenance == "stub"
    by_id = {d["entity_id"]: d for d in resp.data["devices"]}
    assert by_id["light.living_room"]["granted"] is True
    assert by_id["light.living_room"]["allowed_actions"] == ["turn_on", "turn_off"]
    assert by_id["camera.front_door"]["granted"] is False
    assert by_id["lock.main"]["granted"] is False


def test_control_refused_without_grant(vault, stub):
    store = _paired(vault, stub)
    conn = _connector(vault, stub, store)
    resp = conn.control(USER, "light.living_room", "turn_on")
    assert resp.ok is False
    assert "not granted" in resp.error
    assert stub.calls == []  # refused BEFORE any network call


def test_control_refused_for_disallowed_service(vault, stub):
    store = _paired(vault, stub)
    store.grant_device(USER, "light.living_room", "light",
                       allowed_actions=("turn_on", "turn_off"))
    conn = _connector(vault, stub, store)
    resp = conn.control(USER, "light.living_room", "set_brightness")
    assert resp.ok is False
    assert stub.calls == []


def test_control_allowed_sends_bearer_and_body(vault, stub):
    store = _paired(vault, stub)
    store.grant_device(USER, "light.living_room", "light",
                       allowed_actions=("turn_on", "turn_off"))
    stub.register("POST", HUB + "/api/services/light/turn_on", 200,
                  [{"entity_id": "light.living_room", "state": "on"}])
    conn = _connector(vault, stub, store)
    resp = conn.control(USER, "light.living_room", "turn_on")
    assert resp.ok is True
    call = stub.calls[0]
    assert call["headers"]["Authorization"] == "Bearer ha-token-u_alice"
    assert call["body"]["entity_id"] == "light.living_room"


def test_camera_snapshot_returns_proxy_url_not_hub_url(vault, stub):
    """Fix-round §C5 (review D4): the UI's <img> must point at the
    Selena-side authenticated proxy, never at the raw hub URL — an
    <img> cannot send the hub's Bearer token, so the raw URL 401s."""
    store = _paired(vault, stub)
    store.grant_device(USER, "camera.front_door", "camera",
                       allowed_actions=("snapshot",), sensitive=True)
    conn = _connector(vault, stub, store)
    resp = conn.camera_snapshot(USER, "camera.front_door")
    assert resp.ok is True
    assert resp.data["snapshot_url"] == \
        "/api/v1/home/devices/camera.front_door/snapshot-image"
    assert not resp.data["snapshot_url"].startswith("http")
    assert HUB not in resp.data["snapshot_url"]
    assert "raw" not in resp.data and "image" not in resp.data
    assert stub.calls == []  # no fetch of image bytes happens here


def test_camera_proxy_fetches_bytes_with_token(vault, stub):
    """Fix-round §C5: the proxy handler fetches the bytes from the hub
    with the vault token and returns them for the wiring to serve —
    bytes never pass through the agent."""
    from connectors.home.camera_proxy import proxy_camera_image
    store = _paired(vault, stub)
    store.grant_device(USER, "camera.front_door", "camera",
                       allowed_actions=("snapshot",), sensitive=True)
    conn = _connector(vault, stub, store)
    stub.register("GET", HUB + "/api/camera_proxy/camera.front_door",
                  200, b"\xff\xd8\xff\xe0fake-jpeg-bytes")
    img = proxy_camera_image(USER, conn, "camera.front_door")
    assert img.ok is True
    assert img.status == 200
    assert img.body == b"\xff\xd8\xff\xe0fake-jpeg-bytes"
    assert img.content_type == "image/jpeg"
    assert len(stub.calls) == 1
    assert stub.calls[0]["headers"]["Authorization"] == \
        "Bearer ha-token-%s" % USER


def test_camera_proxy_refused_without_grant_or_pairing(vault, stub):
    """Fix-round §C5: the proxy refuses before any network call when
    there is no sensitive camera grant, and when the hub is unpaired."""
    from connectors.home.camera_proxy import proxy_camera_image
    store = _paired(vault, stub)
    conn = _connector(vault, stub, store)
    img = proxy_camera_image(USER, conn, "camera.front_door")
    assert img.ok is False
    assert img.status == 403
    assert stub.calls == []  # refused BEFORE any network call
    store2 = _paired(vault, stub)
    store2.grant_device(USER, "camera.front_door", "camera",
                        allowed_actions=("snapshot",), sensitive=True)
    conn2 = _connector(vault, stub, store2)
    assert store2.unpair(USER) is True
    img = proxy_camera_image(USER, conn2, "camera.front_door")
    assert img.ok is False
    assert stub.calls == []


def test_camera_proxy_401_is_expired_credential(vault, stub):
    from connectors.home.camera_proxy import proxy_camera_image
    store = _paired(vault, stub)
    store.grant_device(USER, "camera.front_door", "camera",
                       allowed_actions=("snapshot",), sensitive=True)
    conn = _connector(vault, stub, store)
    stub.register("GET", HUB + "/api/camera_proxy/camera.front_door",
                  401, {"error": "unauthorized"})
    img = proxy_camera_image(USER, conn, "camera.front_door")
    assert img.ok is False
    assert img.status == 401
    assert "re-pair" in img.error


def test_camera_snapshot_refused_without_sensitive_grant(vault, stub):
    store = _paired(vault, stub)
    # No grant at all for the camera.
    conn = _connector(vault, stub, store)
    resp = conn.camera_snapshot(USER, "camera.front_door")
    assert resp.ok is False
    assert "sensitive" in resp.error


def test_cross_user_isolation(vault, stub):
    store = _paired(vault, stub, USER)
    conn = _connector(vault, stub, store, USER)
    with pytest.raises(IsolationViolation):
        conn.list_devices(OTHER)
    with pytest.raises(IsolationViolation):
        conn.control(OTHER, "light.living_room", "turn_on")
    # Bob has no pairing of his own — he sees nothing of Alice's.
    assert store.get_pairing(OTHER) is None
    with pytest.raises(IsolationViolation):
        HomeAssistantConnector(user_id="", vault=vault, transport=stub,
                               credential_name="home_assistant")


def test_requires_live_names_the_gap(vault, stub):
    store = _paired(vault, stub)
    conn = _connector(vault, stub, store)
    gap = conn.requires_live()
    assert gap["status"].startswith("NAMED GAP")
    assert any("hub" in u for u in gap["unblocks"])
