"""Google Drive connector (function 18) — adapted to G3a INTERFACE.md v1 (D1).

Auth: per-user OAuth refresh-token grant on the canonical G3a flow
(``g3a_compat.GoogleApiConnector``): the vault holds the dotted
``google.refresh_token`` for the user; the Selena app's OAuth client
id/secret are vault entries owned by ``selena-app``
(``google.client_id`` / ``google.client_secret``) — never per-user
entries, never literals. A fresh access token is minted at the network
boundary via a form-encoded POST (Google rejects JSON bodies) and
cached in ``ctx.token_cache`` only, shared by every Google connector
in the context (one refresh + one retry on 401, 60 s skew).

API surface (Drive v3):
- search(query): files.list with name/fullText contains (query
  single-quotes escaped — an apostrophe no longer breaks the query)
- list(parent_id): files in a folder (or root)
- get(id): metadata; get_text(id): export Google Docs as text, or
  download media files the provider marks text/* (otherwise NotFound
  shape with a clear message — binary content is not inlined)
- create(title, text, parent_id): a new Google Doc in Drive; when
  ``text`` is given it is WRITTEN via the Docs batchUpdate insertText
  (D4 fix — the old code stored it as ``extra["pending_text"]`` and
  never wrote it)
- upload_bytes(name, bytes, mime): raw file upload (multipart)
- delete(id): files.delete (moves to trash via Drive semantics)

Writes (create / upload_bytes / delete) go through the guard first
(``_require_write_allowed``; no guard configured ⇒ denied).
"""

from __future__ import annotations

import json as _json
import time
import urllib.parse

from ..errors import ConnectorError, NotFound, ProviderError
from .base import ConnectorItem, GoogleApiConnector
from .registry import register

DRIVE_API = "https://www.googleapis.com/drive/v3"
DOCS_API = "https://docs.googleapis.com/v1/documents"
FIELDS = "id,name,mimeType,modifiedTime,webViewLink,parents"


@register
class GoogleDriveConnector(GoogleApiConnector):
    provider = "google_drive"
    display_name = "Google Drive"
    service = "google_drive"
    required_vault_names = ("google.refresh_token",)
    capabilities = ("search", "list", "get", "get_text", "create",
                    "upload_bytes", "delete")

    def _call(self, method: str, url: str, **kw):
        return self._check(self._request(method, url, **kw))

    def _raw_request(self, method: str, url: str, *, headers: dict | None = None,
                     body: bytes | None = None, timeout: float = 15.0):
        """Transport-level call for the multipart upload (``_request``
        has no raw-body path in G3a v1 — see ``g3a_compat`` deviation
        #2). Same rules as ``_request``: connected check, merged auth
        headers, one refresh + one retry on 401."""
        self.require_connected()
        merged = dict(headers or {})
        merged.update(self._auth_headers())
        resp = self.ctx.transport.request(method, url, headers=merged, body=body, timeout=timeout)
        if resp.status == 401:
            self.refresh_auth()
            merged.update(self._auth_headers())
            resp = self.ctx.transport.request(method, url, headers=merged, body=body, timeout=timeout)
            if resp.status == 401:
                raise ConnectorError("auth_expired",
                                     "Google credential was rejected; reconnect the account.",
                                     status=401)
        return resp

    # -- helpers ----------------------------------------------------------
    @staticmethod
    def _item(d: dict, user_id: str) -> ConnectorItem:
        return ConnectorItem(
            provider_id=d.get("id", ""), kind="file",
            title=d.get("name", ""), mime_type=d.get("mimeType", ""),
            modified_time=d.get("modifiedTime", ""),
            web_url=d.get("webViewLink", ""),
            parent_id=(d.get("parents") or [""])[0], owner_user_id=user_id)

    @staticmethod
    def _escape_query(query: str) -> str:
        """Escape a Drive query-string literal: backslashes first, then
        single quotes (Drive syntax escapes a quote as ``\\'``). An
        unescaped apostrophe used to terminate the ``'...'`` literal
        and break (or reshape) the query (D10f)."""
        return query.replace("\\", "\\\\").replace("'", "\\'")

    def _q(self, extra: str) -> str:
        return urllib.parse.quote(f"trashed = false and {extra}", safe="")

    def _insert_text(self, doc_id: str, text: str) -> None:
        """Write text into a (fresh, empty) Google Doc via the Docs
        API batchUpdate insertText at index 1. Called by ``create``
        as an internal step of the guarded ``google_drive.create``
        action — one user action, one guard decision."""
        self._call("POST", f"{DOCS_API}/{doc_id}:batchUpdate",
                   json_body={"requests": [
                       {"insertText": {"location": {"index": 1},
                                       "text": text}}]})

    # -- operations -------------------------------------------------------
    def search(self, query: str, *, limit: int = 20) -> list[ConnectorItem]:
        q = self._escape_query(query)
        query_param = self._q(f"(name contains '{q}' or fullText contains '{q}')")
        payload = self._call("GET", f"{DRIVE_API}/files?q={query_param}"
                             f"&fields=files({FIELDS})&pageSize={max(1, min(limit, 100))}")
        return [self._item(d, self.user_id) for d in payload.get("files", [])]

    def list(self, *, parent_id: str = "", limit: int = 20) -> list[ConnectorItem]:
        parent = parent_id or "root"
        q = self._q(f"'{parent}' in parents")
        payload = self._call("GET", f"{DRIVE_API}/files?q={q}"
                             f"&fields=files({FIELDS})&pageSize={max(1, min(limit, 100))}")
        return [self._item(d, self.user_id) for d in payload.get("files", [])]

    def get(self, provider_id: str) -> ConnectorItem:
        payload = self._call("GET", f"{DRIVE_API}/files/{provider_id}?fields={FIELDS}")
        if not payload.get("id"):
            raise NotFound(f"File not found: '{provider_id}'")
        return self._item(payload, self.user_id)

    def get_text(self, provider_id: str) -> str:
        meta = self.get(provider_id)
        if meta.mime_type == "application/vnd.google-apps.document":
            url = f"{DRIVE_API}/files/{provider_id}/export?mimeType=text/plain"
        elif meta.mime_type.startswith("text/"):
            url = f"{DRIVE_API}/files/{provider_id}?alt=media"
        else:
            raise NotFound(f"File not found: '{provider_id}' (not a text document)")
        resp = self._request("GET", url)
        if resp.status == 404:
            raise NotFound(f"File not found: '{provider_id}'")
        if resp.status >= 400:
            raise ProviderError(f"Google Drive download failed (HTTP {resp.status}).",
                                status=resp.status)
        return resp.text()

    def create(self, *, title: str, text: str = "", parent_id: str = "",
               kind: str = "document") -> ConnectorItem:
        self._require_write_allowed("google_drive.create", parent_id or "root",
                                    purpose=f"Create Google Doc '{title[:80]}'")
        body: dict = {"name": title,
                      "mimeType": "application/vnd.google-apps.document"}
        if parent_id:
            body["parents"] = [parent_id]
        payload = self._call("POST", f"{DRIVE_API}/files?fields={FIELDS}",
                             json_body=body)
        item = self._item(payload, self.user_id)
        if text:
            # Fresh docs are empty; fill them via Docs batchUpdate so
            # the create actually contains the text (D4 — previously
            # stored only as extra["pending_text"], never written).
            self._insert_text(item.provider_id, text)
        return item

    def upload_bytes(self, *, name: str, data: bytes, mime_type: str,
                     parent_id: str = "") -> ConnectorItem:
        self._require_write_allowed("google_drive.upload_bytes", parent_id or "root",
                                    purpose=f"Upload file '{name[:80]}'")
        meta: dict = {"name": name, "mimeType": mime_type}
        if parent_id:
            meta["parents"] = [parent_id]
        boundary = "selena-g4-multipart"
        body = (
            f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
            f"{_json.dumps(meta)}\r\n"
            f"--{boundary}\r\nContent-Type: {mime_type}\r\n\r\n"
        ).encode("utf-8") + data + f"\r\n--{boundary}--\r\n".encode("utf-8")
        resp = self._raw_request(
            "POST", f"{DRIVE_API}/files?uploadType=multipart&fields={FIELDS}",
            headers={"Content-Type": f"multipart/related; boundary={boundary}"},
            body=body)
        if resp.status == 404:
            raise NotFound("Google Drive upload target not found.")
        if resp.status >= 400:
            raise ProviderError(f"Google Drive upload failed (HTTP {resp.status}).",
                                status=resp.status)
        payload = resp.json()
        if not isinstance(payload, dict) or not payload.get("id"):
            raise ProviderError("Google Drive upload failed (no file id returned).")
        return self._item(payload, self.user_id)

    def delete(self, provider_id: str) -> None:
        self._require_write_allowed("google_drive.delete", provider_id,
                                    purpose=f"Delete Drive file '{provider_id}'")
        self._check(self._request("DELETE", f"{DRIVE_API}/files/{provider_id}"),
                    ok_statuses=(200, 201, 204))
