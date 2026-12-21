"""Facebook connector (Hermes side, candidate).

Provider API: Meta Graph API v21.0 — ``graph.facebook.com``.
User access token (per-user OAuth, PKCE) stored as vault credential
``facebook``; page tokens are derived per page and never stored
alongside the user token.

Methods are read-first; ``post_to_page`` is a publish action — it must
go through the Sentinel gate (tool wrapper in ``tools/g5b_tools.py``
marks it ALWAYS_ASK) and never runs from agent code directly.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from connectors.base import BaseConnector, Response

GRAPH = "https://graph.facebook.com/v21.0"


@dataclass
class FacebookConnector(BaseConnector):
    provider: str = "facebook"
    credential_name: str = "facebook"

    def get_profile(self, user_id: str) -> Response:
        self._check_user(user_id)
        return self._call("GET", GRAPH + "/me?fields=id,name,email,picture",
                          headers=self._auth_headers())

    def list_pages(self, user_id: str) -> Response:
        self._check_user(user_id)
        return self._call("GET", GRAPH + "/me/accounts?fields=id,name,access_token",
                          headers=self._auth_headers())

    def list_posts(self, user_id: str, page_id: str, *, limit: int = 10) -> Response:
        self._check_user(user_id)
        return self._call(
            "GET", "%s/%s/posts?fields=id,message,created_time&limit=%d"
            % (GRAPH, page_id, limit),
            headers=self._auth_headers())

    def post_to_page(self, user_id: str, page_id: str, message: str, *,
                     page_access_token: Optional[str] = None) -> Response:
        """Publish to a Page. CALLER MUST HAVE a Sentinel allow decision
        (see tools/g5b_tools.py). The page token, when supplied, is a
        vault surrogate — it is resolved here, at the boundary, and never
        logged. When omitted, the user token is used (works only for
        pages the token can publish to)."""
        self._check_user(user_id)
        if not message or not message.strip():
            return Response(ok=False, error="message must not be empty",
                            provenance="stub")
        headers = self._auth_headers()
        if page_access_token:
            real = self.vault.resolve(user_id, page_access_token)
            if real is None:
                return Response(ok=False,
                                error="unresolvable page token surrogate",
                                provenance="stub")
            headers = {"Authorization": "Bearer " + real}
        return self._call("POST", "%s/%s/feed" % (GRAPH, page_id),
                          headers=headers, body={"message": message})

    def api_surface(self) -> dict:
        return {
            "provider": "Meta Graph API v21.0 (graph.facebook.com)",
            "methods": {
                "get_profile": "GET /me",
                "list_pages": "GET /me/accounts",
                "list_posts": "GET /{page-id}/posts",
                "post_to_page": "POST /{page-id}/feed — PUBLISH, gate-required",
            },
            "auth": "per-user OAuth access token, vault surrogate "
                    "'facebook', Bearer header",
            "sandbox": "Meta test users / test app mode — no production "
                       "publish without an approved app",
        }

    def requires_live(self) -> dict:
        return {
            "status": "NAMED GAP — no live proof",
            "unblocks": [
                "account: a Meta developer app + test user (owner decision: "
                "which Facebook app / page Selena publishes as)",
                "credential: per-user OAuth (PKCE) connect flow — the "
                "redirect dance is NOT built (see DESIGN.md §3)",
                "verification: get_profile + list_pages in test-user mode, "
                "then a publish to a test page with owner approval",
            ],
        }
