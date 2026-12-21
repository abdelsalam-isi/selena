"""Function 24 — Facebook / Instagram / Spotify connectors (stub-proven)."""

import pytest

from connectors.base import IsolationViolation, StubTransport
from connectors.social.facebook import FacebookConnector, GRAPH as FB_GRAPH
from connectors.social.instagram import InstagramConnector, GRAPH as IG_GRAPH
from connectors.social.spotify import SpotifyConnector, API as SP_API
from sentinel.vault import Vault

USER = "u_alice"


def _mk(cls, vault, stub, name):
    vault.store(USER, name, "tok-%s" % name)
    return cls(user_id=USER, vault=vault, transport=stub,
               credential_name=name)


def test_facebook_profile_and_pages(vault, stub):
    fb = _mk(FacebookConnector, vault, stub, "facebook")
    stub.register("GET", FB_GRAPH + "/me", 200,
                  {"id": "123", "name": "Alice"})
    stub.register("GET", FB_GRAPH + "/me/accounts", 200,
                  {"data": [{"id": "p1", "name": "Alice Page"}]})
    assert fb.get_profile(USER).data["name"] == "Alice"
    assert fb.list_pages(USER).data["data"][0]["id"] == "p1"
    assert stub.calls[0]["headers"]["Authorization"] == "Bearer tok-facebook"


def test_facebook_post_requires_no_empty_message(vault, stub):
    fb = _mk(FacebookConnector, vault, stub, "facebook")
    resp = fb.post_to_page(USER, "p1", "   ")
    assert resp.ok is False
    assert stub.calls == []


def test_facebook_post_uses_page_token_surrogate(vault, stub):
    fb = _mk(FacebookConnector, vault, stub, "facebook")
    stub.register("POST", FB_GRAPH + "/p1/feed", 200, {"id": "post_1"})
    page_surrogate = vault.store(USER, "fb_page_p1", "page-secret-token")
    resp = fb.post_to_page(USER, "p1", "hello", page_access_token=page_surrogate)
    assert resp.ok is True
    assert stub.calls[0]["headers"]["Authorization"] == "Bearer page-secret-token"


def test_facebook_post_unresolvable_page_token_refused(vault, stub):
    fb = _mk(FacebookConnector, vault, stub, "facebook")
    resp = fb.post_to_page(USER, "p1", "hello",
                           page_access_token="REDACTED_EXAMPLE")
    assert resp.ok is False
    assert stub.calls == []


def test_instagram_container_flow(vault, stub):
    ig = _mk(InstagramConnector, vault, stub, "instagram")
    stub.register("GET", IG_GRAPH + "/me", 200,
                  {"id": "ig1", "username": "alice"})
    stub.register("POST", IG_GRAPH + "/ig1/media", 200, {"id": "container_9"})
    stub.register("POST", IG_GRAPH + "/ig1/media_publish", 200,
                  {"id": "media_9"})
    assert ig.get_profile(USER).data["username"] == "alice"
    bad = ig.create_media_container(USER, "ig1", image_url="http://x/y.jpg")
    assert bad.ok is False  # must be https
    ok = ig.create_media_container(
        USER, "ig1", image_url="https://cdn.example.com/a.jpg",
        caption="hi")
    assert ok.data["id"] == "container_9"
    pub = ig.publish_media(USER, "ig1", "container_9")
    assert pub.data["id"] == "media_9"
    assert all(c["headers"]["Authorization"] == "Bearer tok-instagram"
               for c in stub.calls)


def test_spotify_search_play_pause(vault, stub):
    sp = _mk(SpotifyConnector, vault, stub, "spotify")
    stub.register("GET", SP_API + "/search", 200,
                  {"tracks": {"items": [{"name": "Song A"}]}})
    stub.register("GET", SP_API + "/me/playlists", 200,
                  {"items": [{"name": "Focus"}]})
    stub.register("PUT", SP_API + "/me/player/play", 204, {})
    stub.register("PUT", SP_API + "/me/player/pause", 204, {})
    assert sp.search(USER, "song").data["tracks"]["items"][0]["name"] == "Song A"
    assert sp.search(USER, "  ").ok is False
    assert sp.list_playlists(USER).data["items"][0]["name"] == "Focus"
    assert sp.play(USER, context_uri="spotify:album:abc").ok is True
    assert sp.pause(USER).ok is True
    # Playback went to the right endpoint with the user's token.
    play = [c for c in stub.calls if c["url"].endswith("/me/player/play")][0]
    assert play["body"]["context_uri"] == "spotify:album:abc"
    assert play["headers"]["Authorization"] == "Bearer tok-spotify"


def test_social_cross_user_refused(vault, stub):
    fb = _mk(FacebookConnector, vault, stub, "facebook")
    with pytest.raises(IsolationViolation):
        fb.get_profile("u_bob")


def test_social_missing_credential(vault, stub):
    from connectors.base import CredentialMissing
    fb = FacebookConnector(user_id=USER, vault=vault, transport=stub,
                           credential_name="facebook")
    with pytest.raises(CredentialMissing):
        fb.get_profile(USER)


def test_all_require_live_are_named_gaps(vault, stub):
    for cls, name in ((FacebookConnector, "facebook"),
                      (InstagramConnector, "instagram"),
                      (SpotifyConnector, "spotify")):
        c = _mk(cls, vault, stub, name)
        gap = c.requires_live()
        assert gap["status"].startswith("NAMED GAP")
        assert gap["unblocks"]
