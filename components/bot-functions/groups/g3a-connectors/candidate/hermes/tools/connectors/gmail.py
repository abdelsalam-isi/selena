"""Gmail connector (Hermes side, candidate, G3a).

Provider surface (Gmail API v1, REST):
- ``users.messages.list`` — search with Gmail's native ``q`` syntax
  (``from:``, ``subject:``, ``is:unread``, ...), paginated.
- ``users.messages.get`` — full message: headers + plain-text body.
  Attachments are reported as metadata only (filename/mime/size);
  downloading attachment bytes is NOT implemented (named gap G-4).
- ``users.messages.send`` — WRITE, guard-gated (``gmail.send`` grant or
  user approval). The message is built as RFC 2822 via stdlib
  ``email`` and base64url-encoded into the ``raw`` field — the Gmail API
  takes no JSON email object.

Scopes (least privilege): ``gmail.readonly`` for read/search,
``gmail.send`` (Sensitive, not Restricted) for send. Drafts
(``gmail.compose``, Restricted) are deliberately NOT requested.

What the agent sees: id, threadId, from/to/subject/date, snippet,
plain-text body, labels. Raw MIME, full headers, and credentials never
leave this module.
"""

from __future__ import annotations

import base64
import json
import urllib.parse
from email.message import EmailMessage

from .base import GoogleApiConnector
from .errors import ConnectorError

BASE = "https://gmail.googleapis.com/gmail/v1"


def _parse_headers(payload: dict) -> dict:
    out = {}
    for header in payload.get("headers", []):
        name = header.get("name", "").lower()
        if name in ("from", "to", "cc", "subject", "date"):
            out[name] = header.get("value", "")
    return out


def _walk_parts(part: dict, texts: list, attachments: list) -> None:
    mime = part.get("mimeType", "")
    filename = part.get("filename", "")
    body = part.get("body", {}) or {}
    if filename:
        attachments.append({"filename": filename, "mimeType": mime,
                            "size": body.get("size", 0)})
        return
    if mime == "text/plain" and body.get("data"):
        try:
            texts.append(GoogleApiConnector._b64url_decode(body["data"]).decode("utf-8", errors="replace"))
        except Exception:
            pass
    for sub in part.get("parts", []) or []:
        _walk_parts(sub, texts, attachments)


class GmailConnector(GoogleApiConnector):
    service = "gmail"

    # -- read -------------------------------------------------------------
    def search_messages(self, query: str = "", max_results: int = 10,
                        page_token: str | None = None) -> dict:
        if not isinstance(query, str) or len(query) > 500:
            raise ConnectorError("invalid_args", "Search query must be a string of at most 500 chars.")
        params = {"maxResults": self._clamp_limit(max_results)}
        if query:
            params["q"] = query
        if page_token:
            params["pageToken"] = page_token
        url = f"{BASE}/users/me/messages?{urllib.parse.urlencode(params)}"
        data = self._check(self._request("GET", url))
        return {"messages": [{"id": m.get("id"), "threadId": m.get("threadId")}
                             for m in data.get("messages", [])],
                "nextPageToken": data.get("nextPageToken"),
                "resultSizeEstimate": data.get("resultSizeEstimate")}

    def get_message(self, message_id: str) -> dict:
        if not message_id or not isinstance(message_id, str) or "/" in message_id:
            raise ConnectorError("invalid_args", "message_id is required.")
        url = f"{BASE}/users/me/messages/{urllib.parse.quote(message_id, safe='')}?format=full"
        data = self._check(self._request("GET", url))
        payload = data.get("payload", {}) or {}
        texts, attachments = [], []
        _walk_parts(payload, texts, attachments)
        # Single-part messages carry the body at the top level.
        if not texts and payload.get("body", {}).get("data"):
            try:
                texts.append(self._b64url_decode(payload["body"]["data"]).decode("utf-8", errors="replace"))
            except Exception:
                pass
        return {"id": data.get("id"), "threadId": data.get("threadId"),
                "labels": data.get("labelIds", []),
                "headers": _parse_headers(payload),
                "snippet": data.get("snippet", ""),
                "body": "\n".join(texts),
                "attachments": attachments}

    def list_labels(self) -> dict:
        data = self._check(self._request("GET", f"{BASE}/users/me/labels"))
        return {"labels": [{"id": lb.get("id"), "name": lb.get("name"), "type": lb.get("type")}
                          for lb in data.get("labels", [])]}

    # -- write (guard-gated) ----------------------------------------------
    def send_message(self, to: str, subject: str, body: str, *,
                     cc: str | None = None, thread_id: str | None = None) -> dict:
        for name, value in (("to", to), ("subject", subject), ("body", body)):
            if not value or not isinstance(value, str):
                raise ConnectorError("invalid_args", f"'{name}' is required.")
        if len(body) > 1_000_000:
            raise ConnectorError("invalid_args", "Body exceeds the 1 MB send limit.")
        recipients = [a.strip() for a in to.split(",") if a.strip()]
        if not recipients or any("@" not in a for a in recipients):
            raise ConnectorError("invalid_args", "'to' must be one or more email addresses.")
        self._require_write_allowed("gmail.send", ",".join(recipients),
                                    purpose=f"Send email '{subject[:80]}'")
        msg = EmailMessage()
        msg["To"] = ", ".join(recipients)
        if cc:
            msg["Cc"] = cc
        msg["Subject"] = subject
        msg.set_content(body)
        if thread_id:
            msg["X-Selena-Thread"] = thread_id  # informational only
        raw = base64.urlsafe_b64encode(msg.as_bytes()).decode().rstrip("=")
        payload: dict = {"raw": raw}
        if thread_id:
            payload["threadId"] = thread_id
        data = self._check(self._request("POST", f"{BASE}/users/me/messages/send",
                                         json_body=payload), ok_statuses=(200,))
        return {"id": data.get("id"), "threadId": data.get("threadId")}
