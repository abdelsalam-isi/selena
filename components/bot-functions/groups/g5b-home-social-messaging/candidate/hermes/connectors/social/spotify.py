"""Spotify connector (Hermes side, candidate).

Provider API: Spotify Web API — ``api.spotify.com/v1``.
Per-user OAuth token, vault surrogate ``spotify``. Playback control
(``play``/``pause``) acts on the user's own devices and is therefore a
moderate-risk action: it goes through the gate as ASK the first time
per session and once-granted per session (see ``tools/g5b_tools.py``).

Spotify offers no sandbox/test mode — partial live proof needs a real
user account + a premium account for playback control. Read-only calls
(search, profile, playlists) work on a free account.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from connectors.base import BaseConnector, Response

API = "https://api.spotify.com/v1"


@dataclass
class SpotifyConnector(BaseConnector):
    provider: str = "spotify"
    credential_name: str = "spotify"

    def get_profile(self, user_id: str) -> Response:
        self._check_user(user_id)
        return self._call("GET", API + "/me", headers=self._auth_headers())

    def search(self, user_id: str, query: str, *, types: str = "track",
               limit: int = 5) -> Response:
        self._check_user(user_id)
        if not query.strip():
            return Response(ok=False, error="query must not be empty",
                            provenance="stub")
        from urllib.parse import quote
        return self._call(
            "GET", "%s/search?q=%s&type=%s&limit=%d"
            % (API, quote(query), types, limit),
            headers=self._auth_headers())

    def list_playlists(self, user_id: str, *, limit: int = 20) -> Response:
        self._check_user(user_id)
        return self._call("GET", "%s/me/playlists?limit=%d" % (API, limit),
                          headers=self._auth_headers())

    def current_playback(self, user_id: str) -> Response:
        self._check_user(user_id)
        return self._call("GET", API + "/me/player",
                          headers=self._auth_headers())

    def play(self, user_id: str, *, context_uri: Optional[str] = None,
             uris: Optional[list] = None,
             device_id: Optional[str] = None) -> Response:
        """Start/resume playback on the user's device. Gate-required
        (moderate risk: audible side effect on the user's own device)."""
        self._check_user(user_id)
        body: dict = {}
        if context_uri:
            body["context_uri"] = context_uri
        if uris:
            body["uris"] = uris
        if device_id:
            body["device_id"] = device_id
        url = API + "/me/player/play"
        if device_id:
            url += "?device_id=" + device_id
        return self._call("PUT", url, headers=self._auth_headers(), body=body)

    def pause(self, user_id: str, *, device_id: Optional[str] = None) -> Response:
        self._check_user(user_id)
        url = API + "/me/player/pause"
        if device_id:
            url += "?device_id=" + device_id
        return self._call("PUT", url, headers=self._auth_headers(), body={})

    def api_surface(self) -> dict:
        return {
            "provider": "Spotify Web API (api.spotify.com/v1)",
            "methods": {
                "get_profile": "GET /me",
                "search": "GET /search",
                "list_playlists": "GET /me/playlists",
                "current_playback": "GET /me/player",
                "play": "PUT /me/player/play — gate-required",
                "pause": "PUT /me/player/pause — gate-required",
            },
            "auth": "per-user OAuth token, vault surrogate 'spotify'",
            "sandbox": "NONE — Spotify offers no sandbox; read calls work "
                       "on a free account, playback needs Premium",
        }

    def requires_live(self) -> dict:
        return {
            "status": "NAMED GAP — no live proof",
            "unblocks": [
                "account: a Spotify developer app + a test user account "
                "(owner decision: whose account; Premium needed for "
                "playback proof)",
                "credential: per-user OAuth (PKCE) connect flow — not built",
                "verification: search + playlists on a free account first; "
                "play/pause only on Premium with approval",
            ],
        }
