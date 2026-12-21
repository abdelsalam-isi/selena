"""Google Docs connector (function 18) — adapted to G3a INTERFACE.md v1 (D1).

Reads/writes Docs through the Docs API (v1). A document is created in
Drive (same Google identity, same ``ctx.token_cache`` — one refresh
for the whole context) and then edited here. Text extraction walks
``body.content`` paragraphs. Auth is the canonical G3a Google flow
(``g3a_compat.GoogleApiConnector``; dotted ``google.refresh_token``,
selena-app client id/secret).

Writes (create / update) go through the guard first
(``_require_write_allowed``; no guard configured ⇒ denied).
``create`` guards once as ``google_docs.create``; the Drive file
creation inside it is an internal step of that same guarded action
(it does NOT call the guarded ``GoogleDriveConnector.create`` — one
user action, one guard decision — and it does NOT re-create a Drive
connector per call (D10g): the single ``self._drive`` from ``__init__``
is reused everywhere).
"""

from __future__ import annotations

from ..errors import NotFound, ProviderError
from .base import ConnectorItem, GoogleApiConnector
from .google_drive import DRIVE_API, GoogleDriveConnector
from .registry import register

DOCS_API = "https://docs.googleapis.com/v1/documents"


@register
class GoogleDocsConnector(GoogleApiConnector):
    provider = "google_docs"
    display_name = "Google Docs"
    service = "google_docs"
    required_vault_names = ("google.refresh_token",)
    capabilities = ("search", "get", "get_text", "create", "update")

    def __init__(self, ctx):
        super().__init__(ctx)
        # One Drive client for the life of this connector (same identity,
        # same ctx.token_cache). Never re-created per call (D10g).
        self._drive = GoogleDriveConnector(ctx)

    def _call(self, method: str, url: str, **kw):
        return self._check(self._request(method, url, **kw))

    @staticmethod
    def _extract_text(doc: dict) -> str:
        parts: list[str] = []
        for el in (doc.get("body", {}).get("content") or []):
            para = el.get("paragraph") or {}
            for pe in para.get("elements") or []:
                tr = pe.get("textRun") or {}
                if tr.get("content"):
                    parts.append(tr["content"])
        return "".join(parts)

    def _create_empty_doc(self, *, title: str, parent_id: str = "") -> ConnectorItem:
        """Drive files.create for a fresh empty Google Doc — internal
        step of the guarded ``google_docs.create`` action (see module
        docstring). Reuses ``self._drive``'s item shaping, not its
        guarded ``create``."""
        body: dict = {"name": title,
                      "mimeType": "application/vnd.google-apps.document"}
        if parent_id:
            body["parents"] = [parent_id]
        payload = self._call("POST", f"{DRIVE_API}/files?fields=id,name,mimeType,"
                             f"modifiedTime,webViewLink,parents",
                             json_body=body)
        return self._drive._item(payload, self.user_id)

    def search(self, query: str, *, limit: int = 20) -> list[ConnectorItem]:
        return [i for i in self._drive.search(query, limit=limit)
                if i.mime_type == "application/vnd.google-apps.document"]

    def get(self, provider_id: str) -> ConnectorItem:
        doc = self._call("GET", f"{DOCS_API}/{provider_id}")
        if not doc.get("documentId"):
            raise NotFound(f"Document not found: '{provider_id}'")
        return ConnectorItem(provider_id=doc["documentId"], kind="document",
                             title=doc.get("title", ""),
                             owner_user_id=self.user_id)

    def get_text(self, provider_id: str) -> str:
        doc = self._call("GET", f"{DOCS_API}/{provider_id}")
        if not doc.get("documentId"):
            raise NotFound(f"Document not found: '{provider_id}'")
        return self._extract_text(doc)

    def create(self, *, title: str, text: str = "", parent_id: str = "",
               kind: str = "document") -> ConnectorItem:
        self._require_write_allowed("google_docs.create", parent_id or "root",
                                    purpose=f"Create Google Doc '{title[:80]}'")
        item = self._create_empty_doc(title=title, parent_id=parent_id)
        if text:
            self._append_text(item.provider_id, text)
        return ConnectorItem(provider_id=item.provider_id, kind="document",
                             title=title, owner_user_id=self.user_id)

    def _append_text(self, provider_id: str, text: str) -> None:
        """Append text via Docs batchUpdate insertText — internal step
        shared by ``create`` (guarded as google_docs.create) and
        ``update`` (guarded as google_docs.update). One user action,
        one guard decision; this helper itself never guards."""
        doc = self._call("GET", f"{DOCS_API}/{provider_id}")
        if not doc.get("documentId"):
            raise NotFound(f"Document not found: '{provider_id}'")
        end_index = 1
        for el in (doc.get("body", {}).get("content") or []):
            end = el.get("endIndex") or 1
            end_index = max(end_index, end)
        insert_at = max(1, end_index - 1)  # before the trailing newline
        self._call("POST", f"{DOCS_API}/{provider_id}:batchUpdate",
                   json_body={"requests": [
                       {"insertText": {"location": {"index": insert_at},
                                       "text": text}}]})

    def update(self, provider_id: str, *, text: str) -> ConnectorItem:
        self._require_write_allowed("google_docs.update", provider_id,
                                    purpose=f"Append text to Google Doc '{provider_id}'")
        self._append_text(provider_id, text)
        return self.get(provider_id)
