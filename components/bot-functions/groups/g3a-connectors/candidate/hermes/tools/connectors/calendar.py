"""Google Calendar connector (Hermes side, candidate, G3a).

Provider surface (Calendar API v3, REST):
- ``events.list`` — read events on a calendar in a time window.
- ``freebusy.query`` — availability only: busy start/end pairs, NO
  titles, attendees, or locations. Used whenever the agent only needs to
  know WHEN the user is free (the privacy-preserving default).
- ``events.insert`` — WRITE, guard-gated (``calendar.create_event``).
  ``sendUpdates`` defaults to ``"none"``: the invite is created but no
  email goes out until a human has seen the times (research finding).
  An optional caller-supplied ``event_id`` (5–1024 chars, lowercase
  alphanumerics + ``-``) makes retries idempotent: re-sending the same
  insert returns the same event instead of a duplicate.
- ``events.delete`` — WRITE, guard-gated.

Scopes (least privilege): ``calendar.freebusy`` + ``calendar.events.owned``
— never the broad ``calendar`` scope. Note ``events.list`` on calendars
the user does not own needs a wider scope; this connector targets the
user's own calendars (``primary`` by default) and fails closed otherwise.
"""

from __future__ import annotations

import re
import urllib.parse

from .base import GoogleApiConnector
from .errors import ConnectorError

BASE = "https://www.googleapis.com/calendar/v3"
_EVENT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{4,1023}$")


class CalendarConnector(GoogleApiConnector):
    service = "calendar"

    # -- read -------------------------------------------------------------
    def list_events(self, calendar_id: str = "primary", time_min: str | None = None,
                    time_max: str | None = None, max_results: int = 10) -> dict:
        if not calendar_id or not isinstance(calendar_id, str):
            raise ConnectorError("invalid_args", "calendar_id is required.")
        params = {"maxResults": self._clamp_limit(max_results),
                  "singleEvents": "true", "orderBy": "startTime"}
        if time_min:
            params["timeMin"] = time_min
        if time_max:
            params["timeMax"] = time_max
        url = (f"{BASE}/calendars/{urllib.parse.quote(calendar_id, safe='')}/events?"
               f"{urllib.parse.urlencode(params)}")
        data = self._check(self._request("GET", url))
        return {"events": [self._public_event(e) for e in data.get("items", [])],
                "nextPageToken": data.get("nextPageToken")}

    def free_busy(self, calendar_ids: list | None = None,
                  time_min: str | None = None, time_max: str | None = None) -> dict:
        if not time_min or not time_max:
            raise ConnectorError("invalid_args", "time_min and time_max (RFC 3339) are required.")
        ids = calendar_ids or ["primary"]
        if not isinstance(ids, list) or len(ids) > 20 or any(not isinstance(i, str) for i in ids):
            raise ConnectorError("invalid_args", "calendar_ids must be a list of at most 20 ids.")
        data = self._check(self._request("POST", f"{BASE}/freeBusy", json_body={
            "timeMin": time_min, "timeMax": time_max,
            "items": [{"id": cid} for cid in ids]}))
        return {"calendars": {
            cid: {"busy": [{"start": b.get("start"), "end": b.get("end")}
                           for b in info.get("busy", [])]}
            for cid, info in (data.get("calendars") or {}).items()}}

    # -- write (guard-gated) ----------------------------------------------
    def create_event(self, summary: str, start: str, end: str, *,
                     calendar_id: str = "primary", description: str | None = None,
                     location: str | None = None, attendees: list | None = None,
                     event_id: str | None = None, send_updates: str = "none") -> dict:
        if not summary or not start or not end:
            raise ConnectorError("invalid_args", "summary, start and end (RFC 3339) are required.")
        if send_updates not in ("none", "all", "externalOnly"):
            raise ConnectorError("invalid_args", "send_updates must be none, all, or externalOnly.")
        if event_id is not None and not _EVENT_ID_RE.match(event_id):
            raise ConnectorError("invalid_args",
                                 "event_id must be 5-1024 chars of lowercase letters, digits and '-'.")
        attendee_emails = []
        if attendees:
            if not isinstance(attendees, list) or len(attendees) > 50:
                raise ConnectorError("invalid_args", "attendees must be a list of at most 50 emails.")
            for addr in attendees:
                if not isinstance(addr, str) or "@" not in addr:
                    raise ConnectorError("invalid_args", f"Invalid attendee email: {addr!r}.")
                attendee_emails.append({"email": addr})
        # m3: the grant destination is the calendar alone. The old
        # "calendar_id+N attendees" destination made a grant's coverage
        # depend on the attendee count (a grant for 0 attendees did not
        # cover 2, and two different attendee sets of the same size
        # shared a grant) and was inconsistent with delete_event, which
        # already used the plain calendar_id.
        destination = calendar_id
        self._require_write_allowed("calendar.create_event", destination,
                                    purpose=f"Create event '{summary[:80]}'")
        body: dict = {"summary": summary,
                      "start": {"dateTime": start}, "end": {"dateTime": end}}
        if description:
            body["description"] = description
        if location:
            body["location"] = location
        if attendee_emails:
            body["attendees"] = attendee_emails
        if event_id:
            body["id"] = event_id
        url = (f"{BASE}/calendars/{urllib.parse.quote(calendar_id, safe='')}/events?"
               f"{urllib.parse.urlencode({'sendUpdates': send_updates})}")
        data = self._check(self._request("POST", url, json_body=body), ok_statuses=(200,))
        return {"event": self._public_event(data)}

    def delete_event(self, event_id: str, calendar_id: str = "primary") -> dict:
        if not event_id or not isinstance(event_id, str):
            raise ConnectorError("invalid_args", "event_id is required.")
        self._require_write_allowed("calendar.delete_event", calendar_id,
                                    purpose=f"Delete event {event_id[:40]}")
        url = (f"{BASE}/calendars/{urllib.parse.quote(calendar_id, safe='')}/events/"
               f"{urllib.parse.quote(event_id, safe='')}")
        self._check(self._request("DELETE", url), ok_statuses=(200, 204))
        return {"deleted": True, "event_id": event_id}

    # -- shaping -----------------------------------------------------------
    @staticmethod
    def _public_event(event: dict) -> dict:
        start = event.get("start") or {}
        end = event.get("end") or {}
        return {"id": event.get("id"), "summary": event.get("summary"),
                "status": event.get("status"),
                "start": start.get("dateTime") or start.get("date"),
                "end": end.get("dateTime") or end.get("date"),
                "location": event.get("location"),
                "description": event.get("description"),
                "attendees": [{"email": a.get("email"), "responseStatus": a.get("responseStatus")}
                              for a in event.get("attendees", [])],
                "htmlLink": event.get("htmlLink")}
