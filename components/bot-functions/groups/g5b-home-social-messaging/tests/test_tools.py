"""Tool wrappers — §36 checks, risk table, vault/export wiring."""

import io
import json
import time
import zipfile

import pytest

from connectors.base import StubTransport
from connectors.home.home_control import HomeAssistantConnector
from connectors.home.pairing import PairingStore
from connectors.messaging.followup import FollowUpTracker
from connectors.messaging.send_gate import OutboundSendGate
from connectors.messaging.whatsapp import WhatsAppConnector, GRAPH
from sentinel.export import ExportBuilder
from sentinel.user_vault import UserVault
from sentinel.vault import Vault
from tools import g5b_tools as T

USER = "u_alice"
HUB = "https://home.example.com:8123"
NOW = time.time()


def _home(vault, stub):
    store = PairingStore(vault=vault)
    store.pair(USER, HUB, long_lived_token="ha-token")
    store.grant_device(USER, "light.living_room", "light",
                       allowed_actions=("turn_on", "turn_off"))
    conn = HomeAssistantConnector(user_id=USER, vault=vault, transport=stub,
                                  credential_name="home_assistant",
                                  pairing_store=store)
    return store, conn


def test_tool_risk_table_covers_every_wrapper():
    fns = [n for n in dir(T) if not n.startswith("_")
           and callable(getattr(T, n))
           and getattr(getattr(T, n), "__module__", None) == T.__name__]
    # Every public wrapper must declare a risk; nothing unclassified.
    assert fns, "no wrappers found — module filter is wrong"
    for name in fns:
        assert name in T.TOOL_RISK, "no risk declared for %s" % name
    assert T.TOOL_RISK["message_send"] == "always_ask"
    assert T.TOOL_RISK["home_camera_snapshot"] == "always_ask"
    assert T.TOOL_RISK["social_post"] == "always_ask"


def test_home_wrappers(vault, stub):
    store, conn = _home(vault, stub)
    stub.register("GET", HUB + "/api/states", 200,
                  [{"entity_id": "light.living_room", "state": "on",
                    "attributes": {"friendly_name": "Living"}}])
    stub.register("POST", HUB + "/api/services/light/turn_off", 200, [])
    listed = T.home_list_devices(USER, conn)
    assert listed["ok"] is True
    assert listed["data"]["devices"][0]["granted"] is True
    assert T.home_control_device(USER, conn, "light.living_room",
                                 "turn_off")["ok"] is True
    # Cross-user call refused at the wrapper, before the connector.
    from connectors.base import IsolationViolation
    with pytest.raises(IsolationViolation):
        T.home_list_devices("u_bob", conn)


def test_pair_unpair_wrappers_hide_token(vault, stub):
    """Pairing is deliberately NOT an agent tool any more (fix-round
    §m7): the raw long-lived token must never be an agent-visible tool
    argument. It enters only via the UI connect flow, which calls the
    private wiring helper below. The helper hides the token from its
    response, and it is absent from TOOL_RISK (not agent-callable)."""
    store = PairingStore(vault=vault)
    assert "home_pair_hub" not in T.TOOL_RISK
    assert not hasattr(T, "home_pair_hub")
    out = T._pair_hub_for_ui_wiring(USER, store, hub_url=HUB,
                                    long_lived_token="REDACTED_EXAMPLE")
    assert out["ok"] is True
    assert "super-secret-token" not in json.dumps(out)
    assert T.home_unpair_hub(USER, store) == {"ok": True}


def test_message_wrappers_park_then_execute(vault, stub):
    vault.store(USER, "whatsapp_business", "wa-token")
    wa = WhatsAppConnector(user_id=USER, vault=vault, transport=stub,
                           credential_name="whatsapp_business",
                           approved_templates=("hello_world",),
                           phone_number_id="pn_1")
    wa.opt_ins.record_opt_in(USER, "+201000000001", source="test")
    wa.opt_ins.record_inbound(USER, "+201000000001", now=NOW)
    stub.register("POST", GRAPH + "/pn_1/messages", 200,
                  {"messages": [{"id": "wamid.z"}]})
    gate = OutboundSendGate(connectors={"whatsapp": wa})
    proposed = T.message_send(USER, gate, channel="whatsapp",
                              recipient="+201000000001",
                              body="hello", purpose="test ping",
                              turn_id="t", session_id="s", task_id="k")
    assert "approval_id" in proposed and "conversation_id" in proposed
    gate.approvals.respond(USER, proposed["approval_id"], approve=True)
    done = T.message_send_execute(USER, gate,
                                  approval_id=proposed["approval_id"],
                                  conversation_id=proposed["conversation_id"])
    assert done["ok"] is True
    status = T.message_followup(
        USER, gate.tracker, conversation_id=proposed["conversation_id"])
    assert status["conversation"]["state"] == "awaiting_reply"
    # Record a reply with no matching thread: it is kept as unmatched,
    # never dropped, and the conversation stays awaiting_reply.
    tracker = gate.tracker
    tracker.ingest_inbound(USER, "whatsapp", thread_id=None,
                           sender="+201000000001", text="ok", now=NOW + 30)
    listed = T.message_followup(USER, tracker)
    assert listed["conversations"][0]["state"] == "awaiting_reply"
    assert listed["conversations"][0]["replies"] == 0
    assert len(tracker.unmatched_for_user(USER)) == 1


def test_new_wrappers_cover_tool_risk_entries(vault, stub):
    """Fix-round §m1: the five TOOL_RISK entries that had no wrapper
    now have one each — Instagram publish, Spotify pause, vault delete,
    post list, playlist list — and the risk table still covers every
    public wrapper exactly."""
    from connectors.social.facebook import FacebookConnector
    from connectors.social.instagram import InstagramConnector
    from connectors.social.spotify import SpotifyConnector
    vault.store(USER, "facebook", "tok-facebook")
    vault.store(USER, "instagram", "tok-instagram")
    vault.store(USER, "spotify", "tok-spotify")
    fb = FacebookConnector(user_id=USER, vault=vault, transport=stub,
                           credential_name="facebook")
    ig = InstagramConnector(user_id=USER, vault=vault, transport=stub,
                            credential_name="instagram")
    sp = SpotifyConnector(user_id=USER, vault=vault, transport=stub,
                          credential_name="spotify")
    stub.register("GET", "https://graph.facebook.com/v21.0/p1/posts",
                  200, {"data": [{"id": "post_1"}]})
    stub.register("POST",
                  "https://graph.instagram.com/v21.0/ig1/media_publish",
                  200, {"id": "media_9"})
    stub.register("GET", "https://api.spotify.com/v1/me/playlists",
                  200, {"items": [{"name": "Focus"}]})
    stub.register("PUT", "https://api.spotify.com/v1/me/player/pause",
                  204, {})
    assert T.social_list_posts(USER, fb, page_id="p1")["ok"] is True
    assert T.social_list_playlists(USER, sp)["data"]["items"][0]["name"] \
        == "Focus"
    assert T.social_publish_media(USER, ig, ig_user_id="ig1",
                                  creation_id="c9")["ok"] is True
    assert T.spotify_pause(USER, sp)["ok"] is True
    uv = UserVault()
    created = T.vault_create_entry(USER, uv, kind="login",
                                   blob="opaque-blob", label_hash="h")
    assert T.vault_delete_entry(USER, uv, created["entry_id"]) == \
        {"ok": True}
    assert T.vault_list(USER, uv)["entries"] == []
    # Risk table and wrappers match 1:1, no orphan entries either way.
    fns = {n for n in dir(T) if not n.startswith("_")
           and callable(getattr(T, n))
           and getattr(getattr(T, n), "__module__", None) == T.__name__}
    assert set(T.TOOL_RISK) == fns
    assert T.TOOL_RISK["social_publish_media"] == "always_ask"
    assert T.TOOL_RISK["vault_delete_entry"] == "ask"


def test_vault_and_export_wrappers(vault):
    uv = UserVault()
    created = T.vault_create_entry(USER, uv, kind="login",
                                   blob="opaque-blob", label_hash="h")
    assert created["ok"] is True
    listed = T.vault_list(USER, uv)
    assert len(listed["entries"]) == 1 and "blob" not in listed["entries"][0]
    blob = T.vault_get_blob(USER, uv, created["entry_id"])
    assert blob["blob"] == "opaque-blob"

    builder = ExportBuilder(vault=vault)
    builder.register("vault", lambda u: {"entries": uv.export_blobs(u)})
    exported = T.user_export(USER, builder)
    assert exported["ok"] is True
    assert exported["content_type"] == "application/zip"
    zf = zipfile.ZipFile(io.BytesIO(exported["_body_bytes"]))
    assert json.loads(zf.read("vault.json"))["entries"][0]["blob"] \
        == "opaque-blob"
