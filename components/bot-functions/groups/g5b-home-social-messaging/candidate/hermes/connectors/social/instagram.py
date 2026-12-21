"""Instagram connector (Hermes side, candidate).

Provider API: Instagram Graph API v21.0 — ``graph.instagram.com``.
Instagram business/creator accounts are reached through the linked
Facebook Page: ``GET /{ig-user-id}/media``. Publishing is a two-step
container flow (create container, then publish); both steps are
represented here, and the publish step is gate-required (see
``tools/g5b_tools.py``).

Credential: per-user OAuth token, vault surrogate ``instagram``.
"""

from __future__ import annotations

from dataclasses import dataclass

from connectors.base import BaseConnector, Response

GRAPH = "https://graph.instagram.com/v21.0"


@dataclass
class InstagramConnector(BaseConnector):
    provider: str = "instagram"
    credential_name: str = "instagram"

    def get_profile(self, user_id: str) -> Response:
        self._check_user(user_id)
        return self._call(
            "GET", GRAPH + "/me?fields=id,username,account_type,media_count",
            headers=self._auth_headers())

    def list_media(self, user_id: str, ig_user_id: str, *, limit: int = 10) -> Response:
        self._check_user(user_id)
        return self._call(
            "GET", "%s/%s/media?fields=id,caption,media_type,timestamp,"
            "permalink&limit=%d" % (GRAPH, ig_user_id, limit),
            headers=self._auth_headers())

    def create_media_container(self, user_id: str, ig_user_id: str, *,
                               image_url: str, caption: str = "") -> Response:
        """Step 1 of publishing: create the media container. No publish
        happens here — the container id is returned for the gated step."""
        self._check_user(user_id)
        if not image_url.startswith("https://"):
            return Response(ok=False,
                            error="image_url must be a public https:// URL",
                            provenance="stub")
        return self._call("POST", "%s/%s/media" % (GRAPH, ig_user_id),
                          headers=self._auth_headers(),
                          body={"image_url": image_url, "caption": caption})

    def publish_media(self, user_id: str, ig_user_id: str,
                      creation_id: str) -> Response:
        """Step 2 of publishing: publish a created container.
        CALLER MUST HAVE a Sentinel allow decision."""
        self._check_user(user_id)
        return self._call("POST", "%s/%s/media_publish" % (GRAPH, ig_user_id),
                          headers=self._auth_headers(),
                          body={"creation_id": creation_id})

    def reply_to_comment(self, user_id: str, comment_id: str,
                         message: str) -> Response:
        self._check_user(user_id)
        if not message.strip():
            return Response(ok=False, error="message must not be empty",
                            provenance="stub")
        return self._call("POST", "%s/%s/replies" % (GRAPH, comment_id),
                          headers=self._auth_headers(),
                          body={"message": message})

    def api_surface(self) -> dict:
        return {
            "provider": "Instagram Graph API v21.0 (graph.instagram.com)",
            "methods": {
                "get_profile": "GET /me",
                "list_media": "GET /{ig-user-id}/media",
                "create_media_container": "POST /{ig-user-id}/media",
                "publish_media": "POST /{ig-user-id}/media_publish — "
                                 "PUBLISH, gate-required",
                "reply_to_comment": "POST /{comment-id}/replies",
            },
            "auth": "per-user OAuth token, vault surrogate 'instagram'",
            "sandbox": "Meta test users / test app mode",
        }

    def requires_live(self) -> dict:
        return {
            "status": "NAMED GAP — no live proof",
            "unblocks": [
                "account: an Instagram business/creator test account linked "
                "to a test Facebook Page (owner decision)",
                "credential: per-user OAuth (PKCE) connect flow — not built",
                "verification: get_profile + list_media in test mode, then "
                "a container publish to the test account with approval",
            ],
        }
