"""Hermes tool wrappers for G5b (candidate).

These are the functions the front agent calls. Each wrapper:
* takes ``user_id`` first and fails closed on a missing/mismatched user;
* states its Sentinel risk in ``TOOL_RISK`` so the gate can classify
  it (safe / ask / always-ask). Publish/control/send actions are
  ALWAYS_ASK — the agent proposes, Sentinel decides, the user settles.
* returns the connector's ``Response.to_dict()`` — the agent sees
  ``provenance`` on every result, so a stub result can never be
  mistaken for a live one.

Nothing here touches the network directly; connectors do. Nothing here
stores credentials.
"""

from __future__ import annotations

from typing import Optional

from connectors.base import Response, validate_user_id
from connectors.home.home_control import HomeAssistantConnector
from connectors.home.pairing import PairingStore
from connectors.messaging.followup import FollowUpTracker, ConvState
from connectors.messaging.send_gate import OutboundSendGate, SendProposal
from connectors.social.facebook import FacebookConnector
from connectors.social.instagram import InstagramConnector
from connectors.social.spotify import SpotifyConnector
from sentinel.export import ExportBuilder, handle_export
from sentinel.user_vault import UserVault

TOOL_RISK = {
    # home
    "home_list_devices": "safe",
    "home_get_state": "safe",
    "home_control_device": "ask",          # acts on the user's home
    "home_camera_snapshot": "always_ask",  # camera: sensitive
    # NOTE (m7): there is deliberately NO home_pair_hub tool. The raw
    # long-lived token must never be an agent-visible argument; pairing
    # enters only via the UI connect flow, which calls the private
    # _pair_hub_for_ui_wiring helper below.
    "home_unpair_hub": "ask",
    # social
    "social_profile": "safe",
    "social_list_posts": "safe",
    "social_search_music": "safe",
    "social_list_playlists": "safe",
    "social_post": "always_ask",           # publish
    "social_publish_media": "always_ask",  # publish
    "spotify_play": "ask",                 # audible side effect
    "spotify_pause": "ask",
    # messaging
    "message_send": "always_ask",          # outbound to a third party
    "message_send_execute": "always_ask",  # the actual send, post-approval
    "message_followup": "safe",
    # vault / export
    "vault_list": "safe",
    "vault_get_blob": "safe",              # ciphertext only
    "vault_create_entry": "safe",
    "vault_delete_entry": "ask",
    "user_export": "ask",                  # user-initiated, audited
}


def _require(user_id: str) -> None:
    validate_user_id(user_id)


def _pair_hub_for_ui_wiring(user_id: str, store: PairingStore, *,
                            hub_url: str, hub_name: str = "Home Assistant",
                            long_lived_token: str) -> dict:
    """Pair a hub — DEPLOY WIRING ONLY, NOT an agent tool (m7).

    The raw long-lived token must never be an agent-visible tool
    argument: it would land in turn transcripts/logs. Pairing enters
    only through the UI connect flow (POST /api/v1/home, which calls
    this same code path server-side with the token from the request
    body, never from the agent). This helper is deliberately private
    (underscore-prefixed, absent from TOOL_RISK) so the front agent
    cannot call it; it exists so the deploy wiring and tests share the
    one pairing implementation. The response carries no credential
    material."""
    _require(user_id)
    pairing = store.pair(user_id, hub_url, hub_name=hub_name,
                         long_lived_token=long_lived_token)
    return {"ok": True, "hub_url": pairing.hub_url,
            "hub_name": pairing.hub_name, "paired_at": pairing.paired_at}


# ---------------------------------------------------------------- home
def home_list_devices(user_id: str, connector: HomeAssistantConnector) -> dict:
    _require(user_id)
    return connector.list_devices(user_id).to_dict()


def home_get_state(user_id: str, connector: HomeAssistantConnector,
                   entity_id: str) -> dict:
    _require(user_id)
    return connector.get_state(user_id, entity_id).to_dict()


def home_control_device(user_id: str, connector: HomeAssistantConnector,
                        entity_id: str, service: str, *,
                        service_data: Optional[dict] = None) -> dict:
    """Gate-required (ask). The caller must hold an allow decision for
    this exact device + action before calling."""
    _require(user_id)
    return connector.control(user_id, entity_id, service,
                             service_data=service_data).to_dict()


def home_camera_snapshot(user_id: str, connector: HomeAssistantConnector,
                         entity_id: str) -> dict:
    """Gate-required (always ask). Returns a proxy URL, never image bytes."""
    _require(user_id)
    return connector.camera_snapshot(user_id, entity_id).to_dict()


def home_unpair_hub(user_id: str, store: PairingStore) -> dict:
    _require(user_id)
    return {"ok": store.unpair(user_id)}


# ---------------------------------------------------------------- social
def social_profile(user_id: str, connector) -> dict:
    _require(user_id)
    return connector.get_profile(user_id).to_dict()


def social_search_music(user_id: str, connector: SpotifyConnector,
                        query: str) -> dict:
    _require(user_id)
    return connector.search(user_id, query).to_dict()


def spotify_play(user_id: str, connector: SpotifyConnector, *,
                 context_uri: Optional[str] = None,
                 uris: Optional[list] = None) -> dict:
    """Gate-required (ask): audible side effect on the user's device."""
    _require(user_id)
    return connector.play(user_id, context_uri=context_uri,
                          uris=uris).to_dict()


def social_list_posts(user_id: str, connector: FacebookConnector, *,
                      page_id: str, limit: int = 10) -> dict:
    """List a Page's posts. Read-only."""
    _require(user_id)
    return connector.list_posts(user_id, page_id, limit=limit).to_dict()


def social_list_playlists(user_id: str, connector: SpotifyConnector, *,
                          limit: int = 20) -> dict:
    """List the user's Spotify playlists. Read-only."""
    _require(user_id)
    return connector.list_playlists(user_id, limit=limit).to_dict()


def social_publish_media(user_id: str, connector: InstagramConnector, *,
                         ig_user_id: str, creation_id: str) -> dict:
    """Gate-required (always ask): publish a created Instagram media
    container. The caller must hold an allow decision for this exact
    container."""
    _require(user_id)
    return connector.publish_media(user_id, ig_user_id,
                                   creation_id).to_dict()


def spotify_pause(user_id: str, connector: SpotifyConnector, *,
                  device_id: Optional[str] = None) -> dict:
    """Gate-required (ask): pause playback on the user's device."""
    _require(user_id)
    return connector.pause(user_id, device_id=device_id).to_dict()


def social_post(user_id: str, connector: FacebookConnector, *,
                page_id: str, message: str) -> dict:
    """Gate-required (always ask): publishing. The caller must hold an
    allow decision for this exact page + message."""
    _require(user_id)
    return connector.post_to_page(user_id, page_id, message,
                                  page_access_token=None).to_dict()


# ---------------------------------------------------------------- messaging
def message_send(user_id: str, gate: OutboundSendGate, *,
                 channel: str, recipient: str, body: str, purpose: str,
                 template: Optional[str] = None,
                 template_params: Optional[list] = None,
                 message_tag: Optional[str] = None,
                 turn_id: str = "", session_id: str = "",
                 task_id: str = "") -> dict:
    """Propose an outbound send. Returns the approval id + conversation
    id; the turn parks until the user settles the approval. This does
    NOT send — sending happens in ``message_send_execute`` after approval.
    """
    _require(user_id)
    return gate.propose(SendProposal(
        user_id=user_id, channel=channel, recipient=recipient, body=body,
        purpose=purpose, template=template, template_params=template_params,
        message_tag=message_tag,
        turn_id=turn_id, session_id=session_id, task_id=task_id))


def message_send_execute(user_id: str, gate: OutboundSendGate, *,
                         approval_id: str, conversation_id: str) -> dict:
    """Send after the user approved. Raises SendNotApproved otherwise."""
    _require(user_id)
    return gate.execute(user_id, approval_id, conversation_id)


def message_followup(user_id: str, tracker: FollowUpTracker, *,
                     conversation_id: Optional[str] = None,
                     state: Optional[str] = None) -> dict:
    """Follow-up status: one conversation, or the user's open list."""
    _require(user_id)
    if conversation_id:
        conv = tracker.get(user_id, conversation_id)
        return {"ok": True, "conversation": {
            "conversation_id": conv.conversation_id, "channel": conv.channel,
            "recipient": conv.recipient, "purpose": conv.purpose,
            "state": conv.state.value, "replies": conv.replies,
            "outcome": conv.outcome}}
    wanted = ConvState(state) if state else None
    convs = tracker.list_for_user(user_id, state=wanted)
    return {"ok": True, "conversations": [
        {"conversation_id": c.conversation_id, "channel": c.channel,
         "recipient": c.recipient, "state": c.state.value,
         "replies": len(c.replies), "outcome": c.outcome} for c in convs]}


# ---------------------------------------------------------------- vault / export
def vault_list(user_id: str, vault: UserVault) -> dict:
    """Metadata only — no blobs, no plaintext."""
    _require(user_id)
    return {"ok": True, "entries": vault.list_entries(user_id)}


def vault_get_blob(user_id: str, vault: UserVault, entry_id: str) -> dict:
    """Ciphertext blob only — the browser decrypts it after unlock."""
    _require(user_id)
    return {"ok": True, "entry_id": entry_id,
            "blob": vault.get_blob(user_id, entry_id)}


def vault_create_entry(user_id: str, vault: UserVault, *, kind: str,
                       blob: str, label_hash: str) -> dict:
    _require(user_id)
    entry = vault.create_entry(user_id, kind, blob, label_hash)
    return {"ok": True, "entry_id": entry.entry_id, "kind": entry.kind}


def vault_delete_entry(user_id: str, vault: UserVault, entry_id: str) -> dict:
    """Delete a vault entry. Gate: ask. Permanent; the entry's
    ciphertext blob is dropped."""
    _require(user_id)
    return {"ok": vault.delete_entry(user_id, entry_id)}


def user_export(user_id: str, builder: ExportBuilder, *,
                known_other_user_ids: Optional[list] = None) -> dict:
    """User-initiated export (gate: ask; audited; rate-limited).
    Returns a download descriptor — the deploy wiring serves the bytes."""
    _require(user_id)
    result = handle_export(user_id, builder,
                           known_other_user_ids=known_other_user_ids)
    return {"ok": True, "filename": result["filename"],
            "content_type": result["content_type"],
            "bytes": len(result["body_bytes"]),
            "audit": result["audit"],
            "_body_bytes": result["body_bytes"]}  # wiring strips this key
