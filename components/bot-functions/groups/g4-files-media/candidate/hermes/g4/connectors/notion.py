"""Notion connector (function 18) — adapted to G3a INTERFACE.md v1 (D1).

Auth: per-user static token — a Notion personal access token (PAT) or
an OAuth access token, held in the vault as ``notion.token`` (dotted
name, following the canonical G3a naming convention — the old
undotted ``notion_token`` is gone) and sent as a Bearer header at the
boundary only. (Notion docs: PATs act as the user who created them;
OAuth integrations use the OAuth 2.0 flow. Either way the agent sees
only the surrogate.)

API surface (Notion API, version 2022-06-28):
- search(query): /v1/search (pages + databases)
- list(parent_id): children blocks of a page (/v1/blocks/{id}/children)
- get(id): /v1/pages/{id}
- get_text(id): walk children blocks, plain_text of rich_text
- create(title, parent_id): /v1/pages with a parent page + title +
  optional body paragraphs. The title property uses the documented
  shape ``{"title": {"title": [{"text": {"content": ...}}]}}``
  (D5 fix — the old flat ``{"title": [{...}]}`` shape is wrong for
  the live API)
- update(id, text): append paragraph blocks to the page

Writes (create / update) go through the guard first
(``_require_write_allowed``; no guard configured ⇒ denied).
"""

from __future__ import annotations

from ..errors import ConnectorError, NotFound
from .base import BaseConnector, ConnectorItem
from .registry import register

NOTION_API = "https://api.notion.com/v1"
NOTION_VERSION = "2022-06-28"


@register
class NotionConnector(BaseConnector):
    provider = "notion"
    display_name = "Notion"
    service = "notion"
    required_vault_names = ("notion.token",)
    capabilities = ("search", "list", "get", "get_text", "create", "update")

    def _auth_headers(self) -> dict:
        # Boundary-only: the real token is resolved here, never logged.
        surrogate = self.ctx.vault.surrogate_for(self.user_id, "notion.token")
        token = self.ctx.vault.resolve(self.user_id, surrogate) if surrogate else None
        if not token:
            raise ConnectorError("not_connected", "Notion account is not connected for this user.")
        return {"Authorization": f"Bearer {token}"}

    def _call(self, method: str, url: str, **kw):
        headers = {"Notion-Version": NOTION_VERSION}
        headers.update(kw.pop("headers", {}) or {})
        return self._check(self._request(method, url, headers=headers, **kw))

    @staticmethod
    def _title_of(obj: dict) -> str:
        props = obj.get("properties") or {}
        for prop in props.values():
            if prop.get("type") == "title":
                return "".join(t.get("plain_text", "")
                               for t in prop.get("title") or [])
        return obj.get("id", "")

    @staticmethod
    def _block_text(block: dict) -> str:
        btype = block.get("type")
        data = block.get(btype) or {} if btype else {}
        rich = data.get("rich_text") or []
        return "".join(t.get("plain_text", "") for t in rich)

    @staticmethod
    def _para(text: str) -> dict:
        return {"object": "block", "type": "paragraph",
                "paragraph": {"rich_text": [{"type": "text",
                                             "text": {"content": text}}]}}

    def search(self, query: str, *, limit: int = 20) -> list[ConnectorItem]:
        payload = self._call("POST", f"{NOTION_API}/search",
                             json_body={"query": query,
                                        "page_size": max(1, min(limit, 100))})
        out = []
        for obj in payload.get("results", []):
            out.append(ConnectorItem(
                provider_id=obj.get("id", ""),
                kind="page" if obj.get("object") == "page" else "database",
                title=self._title_of(obj),
                web_url=obj.get("url", ""), owner_user_id=self.user_id))
        return out

    def list(self, *, parent_id: str = "", limit: int = 20) -> list[ConnectorItem]:
        if not parent_id:
            raise NotFound("Notion list needs a parent page id.")
        payload = self._call("GET", f"{NOTION_API}/blocks/{parent_id}/children"
                             f"?page_size={max(1, min(limit, 100))}")
        return [ConnectorItem(provider_id=b.get("id", ""), kind="block",
                              title=self._block_text(b)[:120],
                              owner_user_id=self.user_id)
                for b in payload.get("results", [])]

    def get(self, provider_id: str) -> ConnectorItem:
        payload = self._call("GET", f"{NOTION_API}/pages/{provider_id}")
        if not payload.get("id"):
            raise NotFound(f"Notion page not found: '{provider_id}'")
        return ConnectorItem(provider_id=payload["id"], kind="page",
                             title=self._title_of(payload),
                             web_url=payload.get("url", ""),
                             owner_user_id=self.user_id)

    def get_text(self, provider_id: str) -> str:
        payload = self._call("GET", f"{NOTION_API}/blocks/{provider_id}/children"
                             "?page_size=100")
        lines = [self._block_text(b) for b in payload.get("results", [])]
        return "\n".join(l for l in lines if l.strip())

    def create(self, *, title: str, text: str = "", parent_id: str = "",
               kind: str = "document") -> ConnectorItem:
        if not parent_id:
            raise NotFound("Notion create needs a parent page id.")
        self._require_write_allowed("notion.create", parent_id,
                                    purpose=f"Create Notion page '{title[:80]}'")
        children = [self._para(text)] if text else []
        payload = self._call("POST", f"{NOTION_API}/pages",
                             json_body={"parent": {"page_id": parent_id},
                                        "properties": {
                                            # Documented shape: the title
                                            # property value is an object
                                            # with a "title" key holding
                                            # the rich-text array (D5).
                                            "title": {"title": [{"text": {"content": title}}]}},
                                        "children": children})
        if not payload.get("id"):
            raise ConnectorError("provider_error", "Notion page create failed.")
        return ConnectorItem(provider_id=payload["id"], kind="page",
                             title=title, owner_user_id=self.user_id)

    def update(self, provider_id: str, *, text: str) -> ConnectorItem:
        self._require_write_allowed("notion.update", provider_id,
                                    purpose=f"Append text to Notion page '{provider_id}'")
        self._call("PATCH", f"{NOTION_API}/blocks/{provider_id}/children",
                   json_body={"children": [self._para(text)]})
        return self.get(provider_id)
