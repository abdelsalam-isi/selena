"""G3a connector tests — prove OUR logic against stubs, no credentials.

Run: python3 -m pytest tests/ -q   (or ./run_tests.sh)
No network, no live provider, no real account. Live-provider proof is a
NAMED GAP (REPORT.md G-1..G-3), not faked here.
"""

from __future__ import annotations

import base64
import importlib.util
import json
import os
import sys
import time
import urllib.parse

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
GROUP = os.path.dirname(HERE)
CANDIDATE_HERMES = os.path.join(GROUP, "candidate", "hermes")
sys.path.insert(0, CANDIDATE_HERMES)

from tools.connectors.base import ConnectorContext, refresh_google_access_token  # noqa: E402
from tools.connectors.calendar import CalendarConnector  # noqa: E402
from tools.connectors.errors import ConnectorError  # noqa: E402
from tools.connectors.github import GitHubConnector  # noqa: E402
from tools.connectors.gmail import GmailConnector  # noqa: E402
from tools.connectors.guard import DefaultGuard, Grant, GrantStore  # noqa: E402
from tools.connectors.http import HttpResponse, StubTransport  # noqa: E402
from tools.connectors.oauth import ConnectFlow, ConnectionStore  # noqa: E402
from tools.connectors.registry import TOOL_DEFINITIONS, dispatch  # noqa: E402


# -- the real W23 vault, loaded from the de-linked copy in this tree -----
def _load_vault_class():
    path = os.path.join(CANDIDATE_HERMES, "sentinel", "vault.py")
    spec = importlib.util.spec_from_file_location("g3a_vault_under_test", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["g3a_vault_under_test"] = module  # dataclasses looks the module up here
    spec.loader.exec_module(module)
    return module.Vault


Vault = _load_vault_class()

GOOGLE_TOKEN = "REDACTED_EXAMPLE"


def b64url(text: str) -> str:
    return base64.urlsafe_b64encode(text.encode()).decode().rstrip("=")


# -- fixtures --------------------------------------------------------------
@pytest.fixture()
def vault():
    v = Vault()
    v.store("selena-app", "google.client_id", "test-client-id")
    v.store("selena-app", "google.client_secret", "test-client-secret")
    return v


@pytest.fixture()
def google_stub():
    stub = StubTransport()
    stub.add_json("POST", GOOGLE_TOKEN, 200,
                  {"access_token": "tok-alice", "expires_in": 3600, "token_type": "Bearer"})
    return stub


def google_connected_ctx(vault, stub, user="alice", guard=None, cache=None):
    vault.store(user, "google.refresh_token", f"refresh-{user}")
    return ConnectorContext(user_id=user, vault=vault, transport=stub,
                            guard=guard, token_cache=cache if cache is not None else {})


def github_connected_ctx(vault, stub, user="alice", guard=None):
    vault.store(user, "github.token", f"gh-token-{user}")
    return ConnectorContext(user_id=user, vault=vault, transport=stub, guard=guard)


def gmail_list_fixture():
    return {"messages": [{"id": "m1", "threadId": "t1"}, {"id": "m2", "threadId": "t1"}],
            "nextPageToken": "pg2", "resultSizeEstimate": 2}


def gmail_get_fixture():
    return {"id": "m1", "threadId": "t1", "labelIds": ["INBOX", "UNREAD"],
            "snippet": "Hello Alice",
            "payload": {
                "headers": [{"name": "From", "value": "user@example.com"},
                            {"name": "To", "value": "user@example.com"},
                            {"name": "Subject", "value": "Midterm"},
                            {"name": "Date", "value": "Tue, 10 Nov 2026 09:00:00 +0200"}],
                "mimeType": "multipart/alternative",
                "parts": [
                    {"mimeType": "text/plain", "filename": "",
                     "body": {"size": 11, "data": b64url("Hello Alice")}},
                    {"mimeType": "application/pdf", "filename": "notes.pdf",
                     "body": {"size": 1234}},
                ]}}


# -- §36 isolation ----------------------------------------------------------
def test_invalid_user_ids_denied(vault, google_stub):
    for bad in ("", "unknown", "local", "anonymous", "  "):
        with pytest.raises(ConnectorError) as exc:
            ConnectorContext(user_id=bad, vault=vault, transport=google_stub)
        assert exc.value.code == "denied"


def test_cross_user_vault_does_not_resolve(vault):
    surrogate = vault.store("alice", "google.refresh_token", "refresh-alice")
    assert vault.resolve("bob", surrogate) is None
    assert vault.resolve("alice", surrogate) == "refresh-alice"
    assert not vault.has("bob", "google.refresh_token")


def test_other_user_has_no_connection(vault, google_stub):
    ctx = google_connected_ctx(vault, google_stub, user="alice")
    assert GmailConnector(ctx).is_connected()
    bob = ConnectorContext(user_id="bob", vault=vault, transport=google_stub)
    assert not GmailConnector(bob).is_connected()
    google_stub.add_json("GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                         200, gmail_list_fixture())
    with pytest.raises(ConnectorError) as exc:
        GmailConnector(bob).search_messages("test")
    assert exc.value.code == "not_connected"


def test_dispatch_never_raises_and_is_scoped(vault, google_stub):
    out = json.loads(dispatch(
        ConnectorContext(user_id="bob", vault=vault, transport=google_stub),
        "gmail.search", {"query": "x"}))
    assert out["ok"] is False and out["error"]["code"] == "not_connected"


# -- vault behaviour ---------------------------------------------------------
def test_vault_redact_strips_bearer_and_surrogate(vault):
    surrogate = vault.store("alice", "github.token", "gh-secret-12345")
    text = f"call with Bearer gh-secret-12345 and ref {surrogate} and reset https://x/reset-password/abc"
    redacted = vault.redact(text)
    assert "gh-secret-12345" not in redacted
    assert surrogate not in redacted
    assert "reset-password" not in redacted


# -- Gmail -------------------------------------------------------------------
def test_gmail_search(vault, google_stub):
    google_stub.add_json("GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                         200, gmail_list_fixture())
    ctx = google_connected_ctx(vault, google_stub)
    result = GmailConnector(ctx).search_messages("from:user@example.com is:unread", max_results=5)
    assert [m["id"] for m in result["messages"]] == ["m1", "m2"]
    assert result["nextPageToken"] == "pg2"
    req = google_stub.last()
    assert "q=from" in req.url and "maxResults=5" in req.url
    assert req.headers.get("Authorization") == "[redacted]"
    # The live token never appears in the recorded request or the result.
    assert "tok-alice" not in json.dumps(req.headers)
    assert "tok-alice" not in json.dumps(result)


def test_gmail_get_parses_body_and_headers(vault, google_stub):
    google_stub.add_json("GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages/m1",
                         200, gmail_get_fixture())
    ctx = google_connected_ctx(vault, google_stub)
    msg = GmailConnector(ctx).get_message("m1")
    assert msg["headers"]["subject"] == "Midterm"
    assert msg["headers"]["from"] == "user@example.com"
    assert msg["body"] == "Hello Alice"
    assert msg["attachments"] == [{"filename": "notes.pdf", "mimeType": "application/pdf", "size": 1234}]


def test_gmail_get_rejects_bad_id(vault, google_stub):
    ctx = google_connected_ctx(vault, google_stub)
    with pytest.raises(ConnectorError) as exc:
        GmailConnector(ctx).get_message("a/b")
    assert exc.value.code == "invalid_args"


def test_gmail_send_denied_without_guard(vault, google_stub):
    ctx = google_connected_ctx(vault, google_stub, guard=None)
    with pytest.raises(ConnectorError) as exc:
        GmailConnector(ctx).send_message("user@example.com", "Hi", "hello")
    assert exc.value.code == "denied"
    assert google_stub.calls_to("https://gmail.googleapis.com/gmail/v1/users/me/messages/send") == []


def test_gmail_send_denied_without_grant_but_mints_approval_id(vault, google_stub):
    google_stub.add_json("POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                         200, {"id": "sent1", "threadId": "t9"})
    ctx = google_connected_ctx(vault, google_stub, guard=DefaultGuard())
    with pytest.raises(ConnectorError) as exc:
        GmailConnector(ctx).send_message("user@example.com", "Hi", "hello")
    assert exc.value.code == "denied"
    assert exc.value.approval_id is not None
    assert google_stub.calls_to("https://gmail.googleapis.com/gmail/v1/users/me/messages/send") == []


def test_gmail_send_allowed_with_once_grant_and_consumed(vault, google_stub):
    google_stub.add_json("POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                         200, {"id": "sent1", "threadId": "t9"})
    store = GrantStore()
    store.grant_once("alice", "gmail", "gmail.send", "user@example.com")
    ctx = google_connected_ctx(vault, google_stub, guard=DefaultGuard(store))
    sent = GmailConnector(ctx).send_message("user@example.com", "Hi", "hello body")
    assert sent == {"id": "sent1", "threadId": "t9"}
    req = google_stub.calls_to("https://gmail.googleapis.com/gmail/v1/users/me/messages/send")[0]
    raw = json.loads(req.body)["raw"]
    decoded = base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)).decode()
    assert "Subject: Hi" in decoded and "user@example.com" in decoded
    # Grant was single-use: a second send is denied.
    with pytest.raises(ConnectorError) as exc:
        GmailConnector(ctx).send_message("user@example.com", "again", "x")
    assert exc.value.code == "denied"


def test_gmail_grant_for_other_recipient_does_not_cover(vault, google_stub):
    store = GrantStore()
    store.grant_once("alice", "gmail", "gmail.send", "user@example.com")
    ctx = google_connected_ctx(vault, google_stub, guard=DefaultGuard(store))
    with pytest.raises(ConnectorError) as exc:
        GmailConnector(ctx).send_message("user@example.com", "Hi", "x")
    assert exc.value.code == "denied"


def test_gmail_401_refreshes_and_retries_once(vault):
    stub = StubTransport()
    calls = {"get": 0}

    def gmail_route(method, url, headers, body):
        calls["get"] += 1
        if calls["get"] == 1:
            return HttpResponse(status=401, headers={}, body=b"{}")
        return HttpResponse(status=200, headers={},
                            body=json.dumps(gmail_list_fixture()).encode())

    stub.add("GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages", gmail_route)
    stub.add_json("POST", GOOGLE_TOKEN, 200, {"access_token": "tok-fresh", "expires_in": 3600})
    # Pre-warm the cache with a stale token so the only token-endpoint
    # call is the one the 401 triggers (not the cold-cache first auth).
    import time as _time
    cache = {("alice", "google"): ("tok-stale", _time.time() + 3600)}
    ctx = google_connected_ctx(vault, stub, cache=cache)
    result = GmailConnector(ctx).search_messages("x")
    assert [m["id"] for m in result["messages"]] == ["m1", "m2"]
    assert calls["get"] == 2
    assert len(stub.calls_to(GOOGLE_TOKEN)) == 1
    # The retried call used the fresh token (only the redacted header is recorded).
    assert stub.calls_to("https://gmail.googleapis.com")[1].headers["Authorization"] == "[redacted]"


def test_gmail_refresh_failure_is_auth_expired(vault):
    stub = StubTransport()
    stub.add_json("GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                  401, {})
    stub.add_json("POST", GOOGLE_TOKEN, 400, {"error": "invalid_grant"})
    ctx = google_connected_ctx(vault, stub)
    with pytest.raises(ConnectorError) as exc:
        GmailConnector(ctx).search_messages("x")
    assert exc.value.code == "auth_expired"


def test_unmatched_stub_is_provider_error_not_silent_success(vault, google_stub):
    # A call with no stub route returns the stub's 404, which _check
    # surfaces as not_found — the point is it RAISES (loud failure),
    # never a silent empty success.
    ctx = google_connected_ctx(vault, google_stub)
    with pytest.raises(ConnectorError) as exc:
        GmailConnector(ctx).search_messages("x")
    assert exc.value.code == "not_found"


# -- Calendar ------------------------------------------------------------------
def _calendar_event_fixture():
    return {"items": [{"id": "ev1", "summary": "Biochemistry midterm",
                       "status": "confirmed",
                       "start": {"dateTime": "2026-11-13T09:00:00+02:00"},
                       "end": {"dateTime": "2026-11-13T11:00:00+02:00"},
                       "location": "Hall A",
                       "attendees": [{"email": "user@example.com", "responseStatus": "accepted"}],
                       "htmlLink": "https://calendar.google.com/event?eid=ev1"}]}


def test_calendar_freebusy_returns_busy_only(vault, google_stub):
    google_stub.add_json("POST", "https://www.googleapis.com/calendar/v3/freeBusy", 200,
                         {"calendars": {"primary": {"busy": [
                             {"start": "2026-11-13T09:00:00+02:00",
                              "end": "2026-11-13T11:00:00+02:00"}]}}})
    ctx = google_connected_ctx(vault, google_stub)
    result = CalendarConnector(ctx).free_busy(
        time_min="2026-11-13T00:00:00+02:00", time_max="2026-11-14T00:00:00+02:00")
    busy = result["calendars"]["primary"]["busy"]
    assert busy == [{"start": "2026-11-13T09:00:00+02:00", "end": "2026-11-13T11:00:00+02:00"}]
    assert "Biochemistry" not in json.dumps(result)  # no titles leak through freebusy


def test_calendar_list_events(vault, google_stub):
    google_stub.add_json("GET", "https://www.googleapis.com/calendar/v3/calendars/primary/events",
                         200, _calendar_event_fixture())
    ctx = google_connected_ctx(vault, google_stub)
    result = CalendarConnector(ctx).list_events(time_min="2026-11-13T00:00:00+02:00")
    assert result["events"][0]["summary"] == "Biochemistry midterm"
    assert result["events"][0]["start"] == "2026-11-13T09:00:00+02:00"


def test_calendar_create_defaults_send_updates_none(vault, google_stub):
    google_stub.add_json("POST", "https://www.googleapis.com/calendar/v3/calendars/primary/events",
                         200, _calendar_event_fixture()["items"][0])
    store = GrantStore()
    store.grant_once("alice", "calendar", "calendar.create_event", "primary")
    ctx = google_connected_ctx(vault, google_stub, guard=DefaultGuard(store))
    created = CalendarConnector(ctx).create_event(
        "Study group", "2026-11-12T18:00:00+02:00", "2026-11-12T19:00:00+02:00")
    assert created["event"]["id"] == "ev1"
    req = google_stub.last()
    assert "sendUpdates=none" in req.url
    assert json.loads(req.body)["summary"] == "Study group"


def test_calendar_create_idempotent_event_id(vault, google_stub):
    google_stub.add_json("POST", "https://www.googleapis.com/calendar/v3/calendars/primary/events",
                         200, _calendar_event_fixture()["items"][0])
    store = GrantStore()
    store.grant_once("alice", "calendar", "calendar.create_event", "primary")
    ctx = google_connected_ctx(vault, google_stub, guard=DefaultGuard(store))
    CalendarConnector(ctx).create_event("S", "2026-11-12T18:00:00+02:00",
                                        "2026-11-12T19:00:00+02:00", event_id="evt-abc123")
    assert json.loads(google_stub.last().body)["id"] == "evt-abc123"
    with pytest.raises(ConnectorError) as exc:
        CalendarConnector(ctx).create_event("S", "2026-11-12T18:00:00+02:00",
                                            "2026-11-12T19:00:00+02:00", event_id="BAD ID!")
    assert exc.value.code == "invalid_args"


def test_calendar_create_denied_without_grant(vault, google_stub):
    ctx = google_connected_ctx(vault, google_stub, guard=DefaultGuard())
    with pytest.raises(ConnectorError) as exc:
        CalendarConnector(ctx).create_event("S", "2026-11-12T18:00:00+02:00",
                                            "2026-11-12T19:00:00+02:00")
    assert exc.value.code == "denied"


def test_calendar_delete_denied_without_grant(vault, google_stub):
    ctx = google_connected_ctx(vault, google_stub, guard=DefaultGuard())
    with pytest.raises(ConnectorError) as exc:
        CalendarConnector(ctx).delete_event("ev1")
    assert exc.value.code == "denied"


# -- GitHub --------------------------------------------------------------------
def test_github_list_repos(vault):
    stub = StubTransport()
    stub.add_json("GET", "https://api.github.com/user/repos", 200,
                  [{"full_name": "alice/selena-notes", "name": "selena-notes",
                    "private": True, "description": "notes", "html_url": "https://github.com/alice/selena-notes",
                    "updated_at": "2026-11-10T00:00:00Z"}])
    ctx = github_connected_ctx(vault, stub)
    result = GitHubConnector(ctx).list_repos()
    assert result["repos"][0]["full_name"] == "alice/selena-notes"
    req = stub.last()
    assert req.headers["X-GitHub-Api-Version"] == "2022-11-28"
    assert req.headers["Authorization"] == "[redacted]"


def test_github_list_issues_and_create_issue_gated(vault):
    stub = StubTransport()
    stub.add_json("GET", "https://api.github.com/repos/alice/demo/issues", 200,
                  [{"number": 3, "title": "Fix login", "state": "open", "labels": [{"name": "bug"}],
                    "user": {"login": "alice"}, "html_url": "https://github.com/alice/demo/issues/3",
                    "created_at": "2026-11-09T00:00:00Z"}])
    ctx = github_connected_ctx(vault, stub, guard=DefaultGuard())
    issues = GitHubConnector(ctx).list_issues("alice", "demo")
    assert issues["issues"][0]["number"] == 3
    with pytest.raises(ConnectorError) as exc:
        GitHubConnector(ctx).create_issue("alice", "demo", "New bug")
    assert exc.value.code == "denied"
    stub.add_json("POST", "https://api.github.com/repos/alice/demo/issues", 201,
                  {"number": 4, "title": "New bug", "state": "open", "labels": [],
                   "user": {"login": "alice"}, "html_url": "https://github.com/alice/demo/issues/4",
                   "created_at": "2026-11-11T00:00:00Z"})
    store = GrantStore()
    store.grant_once("alice", "github", "github.create_issue", "alice/demo")
    ctx2 = github_connected_ctx(vault, stub, guard=DefaultGuard(store))
    created = GitHubConnector(ctx2).create_issue("alice", "demo", "New bug", body="steps")
    assert created["issue"]["number"] == 4


def test_github_get_file_decodes_and_caps(vault):
    stub = StubTransport()
    big = b"A" * 300_000
    stub.add_json("GET", "https://api.github.com/repos/alice/demo/contents/big.txt", 200,
                  {"type": "file", "path": "big.txt", "sha": "abc", "size": 300000,
                   "content": base64.b64encode(big).decode()})
    stub.add_json("GET", "https://api.github.com/repos/alice/demo/contents/README.md", 200,
                  {"type": "file", "path": "README.md", "sha": "def", "size": 5,
                   "content": base64.b64encode(b"hello").decode()})
    stub.add_json("GET", "https://api.github.com/repos/alice/demo/contents/docs", 200,
                  [{"name": "a.md", "type": "file", "path": "docs/a.md", "size": 10}])
    ctx = github_connected_ctx(vault, stub)
    small = GitHubConnector(ctx).get_file("alice", "demo", "README.md")
    assert small["content"] == "hello" and small["truncated"] is False
    capped = GitHubConnector(ctx).get_file("alice", "demo", "big.txt")
    assert capped["truncated"] is True and len(capped["content"].encode()) == 256 * 1024
    listing = GitHubConnector(ctx).get_file("alice", "demo", "docs")
    assert listing["type"] == "dir" and listing["entries"][0]["name"] == "a.md"


def test_github_rate_limit_and_not_found(vault):
    stub = StubTransport()
    stub.add_json("GET", "https://api.github.com/repos/alice/demo/issues", 403,
                  {"message": "API rate limit exceeded"},
                  headers={"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "1790000000"})
    ctx = github_connected_ctx(vault, stub)
    with pytest.raises(ConnectorError) as exc:
        GitHubConnector(ctx).list_issues("alice", "demo")
    assert exc.value.code == "rate_limited" and exc.value.retryable is True
    stub2 = StubTransport()
    stub2.add_json("GET", "https://api.github.com/repos/alice/demo/contents/nope.txt", 404,
                   {"message": "Not Found"})
    ctx2 = github_connected_ctx(vault, stub2)
    with pytest.raises(ConnectorError) as exc2:
        GitHubConnector(ctx2).get_file("alice", "demo", "nope.txt")
    assert exc2.value.code == "not_found"


def test_github_owner_repo_path_validation(vault):
    stub = StubTransport()
    ctx = github_connected_ctx(vault, stub)
    with pytest.raises(ConnectorError) as exc:
        GitHubConnector(ctx).list_issues("a/b", "demo")
    assert exc.value.code == "invalid_args"


# -- OAuth connect flow ---------------------------------------------------------
def test_oauth_start_google_requires_https_and_pkce(vault):
    flow = ConnectFlow(vault)
    with pytest.raises(ConnectorError):
        flow.start_connect("alice", "gmail", "http://localhost/cb", "cid")
    started = flow.start_connect("alice", "gmail", "https://selena.example/cb", "cid")
    assert "accounts.google.com" in started["auth_url"]
    assert "gmail.readonly" in started["auth_url"]
    assert "code_challenge_method=S256" in started["auth_url"]
    assert started["state"]


def test_oauth_finish_google_and_list_and_revoke(vault, tmp_path):
    stub = StubTransport()
    stub.add_json("POST", GOOGLE_TOKEN, 200,
                  {"access_token": "tok-new", "refresh_token": "refresh-alice-new",
                   "expires_in": 3600})
    flow = ConnectFlow(vault, ConnectionStore(base_dir=str(tmp_path)))
    started = flow.start_connect("alice", "gmail", "https://selena.example/cb", "cid")
    conn = flow.finish_connect("alice", "gmail", "code123", started["state"],
                               "https://selena.example/cb", stub, "cid", "csec")
    assert conn.status == "connected"
    assert vault.has("alice", "google.refresh_token")
    assert vault.resolve("alice", vault.surrogate_for("alice", "google.refresh_token")) == "refresh-alice-new"
    listed = flow.list_connections("alice")
    assert len(listed) == 1 and listed[0]["service"] == "gmail"
    assert "refresh-alice-new" not in json.dumps(listed)
    assert "tok-new" not in json.dumps(listed)
    # Access token is never persisted to the connections file.
    on_disk = (tmp_path / "alice" / "connections.json").read_text()
    assert "tok-new" not in on_disk and "refresh-alice-new" not in on_disk
    # State is single-use.
    with pytest.raises(ConnectorError) as exc:
        flow.finish_connect("alice", "gmail", "code123", started["state"],
                            "https://selena.example/cb", stub, "cid", "csec")
    assert exc.value.code == "denied"
    # Other users see nothing.
    assert flow.list_connections("bob") == []
    # Revoke invalidates the credential and the listing.
    assert flow.revoke("alice", "gmail") is True
    assert flow.list_connections("alice") == []
    assert vault.resolve("alice", vault.surrogate_for("alice", "google.refresh_token")) == ""


def test_oauth_state_is_bound_to_user_and_service(vault):
    stub = StubTransport()
    stub.add_json("POST", GOOGLE_TOKEN, 200, {"access_token": "t", "refresh_token": "r"})
    flow = ConnectFlow(vault)
    started = flow.start_connect("alice", "gmail", "https://selena.example/cb", "cid")
    with pytest.raises(ConnectorError) as exc:
        flow.finish_connect("bob", "gmail", "code", started["state"],
                            "https://selena.example/cb", stub, "cid", "csec")
    assert exc.value.code == "denied"
    with pytest.raises(ConnectorError):
        flow.finish_connect("alice", "calendar", "code", started["state"],
                            "https://selena.example/cb", stub, "cid", "csec")


def test_oauth_finish_github(vault):
    stub = StubTransport()
    stub.add_json("POST", "https://github.com/login/oauth/access_token", 200,
                  {"access_token": "gh-oauth-token", "token_type": "bearer"})
    flow = ConnectFlow(vault)
    started = flow.start_connect("alice", "github", "https://selena.example/cb", "cid")
    assert "github.com/login/oauth/authorize" in started["auth_url"]
    conn = flow.finish_connect("alice", "github", "code9", started["state"],
                               "https://selena.example/cb", stub, "cid", "csec")
    assert conn.service == "github"
    assert vault.resolve("alice", vault.surrogate_for("alice", "github.token")) == "gh-oauth-token"


# -- registry -------------------------------------------------------------------
def test_registry_definitions_unique_and_dispatch_routing(vault, google_stub):
    names = [d["name"] for d in TOOL_DEFINITIONS]
    assert len(names) == len(set(names)) == 14
    google_stub.add_json("GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages/m1",
                         200, gmail_get_fixture())
    ctx = google_connected_ctx(vault, google_stub)
    out = json.loads(dispatch(ctx, "gmail.read", {"message_id": "m1"}))
    assert out["ok"] is True and out["result"]["headers"]["subject"] == "Midterm"
    out = json.loads(dispatch(ctx, "nope.tool", {}))
    assert out["ok"] is False and out["error"]["code"] == "invalid_args"
    flow = ConnectFlow(vault)
    out = json.loads(dispatch(ctx, "connectors.list", {}, connect_flow=flow))
    assert out["ok"] is True and out["result"] == {"connections": []}


def test_guard_grant_expiry_and_wildcard():
    store = GrantStore()
    expired = store.grant_once("alice", "gmail", "gmail.send", "user@example.com", ttl_seconds=-1)
    assert store.find("alice", "gmail", "gmail.send", "user@example.com") is None
    store.grant_once("alice", "gmail", "gmail.send", "*", allow_wildcard=True)
    assert store.find("alice", "gmail", "gmail.send", "user@example.com") is not None


# -- fix round 2026-11-11 (REVIEW.md conditions C1–C2, minors m3–m12) --------
def test_google_refresh_sends_form_encoded(vault, google_stub):
    # C1: Google's token endpoint requires application/x-www-form-urlencoded;
    # a JSON body is rejected with invalid_request / unsupported_grant_type.
    ctx = google_connected_ctx(vault, google_stub)
    token, _ = refresh_google_access_token(ctx)
    assert token == "tok-alice"
    req = google_stub.calls_to(GOOGLE_TOKEN)[0]
    assert req.headers.get("Content-Type") == "application/x-www-form-urlencoded"
    form = urllib.parse.parse_qs(req.body.decode())
    assert form == {"client_id": ["test-client-id"],
                    "client_secret": ["test-client-secret"],
                    "refresh_token": ["refresh-alice"],
                    "grant_type": ["refresh_token"]}
    with pytest.raises(ValueError):
        json.loads(req.body.decode())


def test_oauth_finish_google_sends_form_encoded(vault):
    # C1, code-exchange side: the body must parse as form data, not JSON.
    stub = StubTransport()
    stub.add_json("POST", GOOGLE_TOKEN, 200,
                  {"access_token": "tok-new", "refresh_token": "refresh-alice-new",
                   "expires_in": 3600})
    flow = ConnectFlow(vault)
    started = flow.start_connect("alice", "gmail", "https://selena.example/cb", "cid")
    flow.finish_connect("alice", "gmail", "code123", started["state"],
                        "https://selena.example/cb", stub, "cid", "csec")
    req = stub.calls_to(GOOGLE_TOKEN)[0]
    assert req.headers.get("Content-Type") == "application/x-www-form-urlencoded"
    form = urllib.parse.parse_qs(req.body.decode())
    assert form["grant_type"] == ["authorization_code"]
    assert form["code"] == ["code123"]
    assert form["client_id"] == ["cid"]
    assert form["code_verifier"]  # PKCE verifier is part of the form body
    with pytest.raises(ValueError):
        json.loads(req.body.decode())


def test_revoke_disconnects_connector(vault, tmp_path):
    # C2: after revoke(), is_connected() is False and no provider call is
    # attempted (the vault key still exists — overwritten to "" — but an
    # empty resolved credential counts as disconnected).
    stub = StubTransport()
    stub.add_json("POST", GOOGLE_TOKEN, 200,
                  {"access_token": "tok-new", "refresh_token": "refresh-alice-new",
                   "expires_in": 3600})
    flow = ConnectFlow(vault, ConnectionStore(base_dir=str(tmp_path)))
    started = flow.start_connect("alice", "gmail", "https://selena.example/cb", "cid")
    flow.finish_connect("alice", "gmail", "code123", started["state"],
                        "https://selena.example/cb", stub, "cid", "csec")
    ctx = ConnectorContext(user_id="alice", vault=vault, transport=stub)
    assert GmailConnector(ctx).is_connected() is True
    assert flow.revoke("alice", "gmail") is True
    assert GmailConnector(ctx).is_connected() is False
    with pytest.raises(ConnectorError) as exc:
        GmailConnector(ctx).search_messages("x")
    assert exc.value.code == "not_connected"
    # No refresh was attempted after revoke: the only token call is the
    # one finish_connect made.
    assert len(stub.calls_to(GOOGLE_TOKEN)) == 1


def test_reconnect_without_refresh_token_after_revoke(vault, tmp_path):
    # C6/d1: the delta reviewer's probe — connect → revoke → reconnect
    # with a token response containing NO refresh_token must NOT record
    # a stale "connected" connection. The old fallback used key-existence
    # (vault.has), which stayed True after revoke overwrote the entry
    # to "", so finish_connect returned a connection that is_connected()
    # reported as disconnected. It must now raise provider_error and
    # leave no lingering record; the parked access token is also not
    # seeded, so nothing usable is left behind.
    stub = StubTransport()
    stub.add_json("POST", GOOGLE_TOKEN, 200,
                  {"access_token": "tok-first", "refresh_token": "refresh-alice",
                   "expires_in": 3600})
    flow = ConnectFlow(vault, ConnectionStore(base_dir=str(tmp_path)))
    started = flow.start_connect("alice", "gmail", "https://selena.example/cb", "cid")
    flow.finish_connect("alice", "gmail", "code1", started["state"],
                        "https://selena.example/cb", stub, "cid", "csec")
    ctx = ConnectorContext(user_id="alice", vault=vault, transport=stub)
    assert GmailConnector(ctx).is_connected() is True
    assert flow.revoke("alice", "gmail") is True
    assert GmailConnector(ctx).is_connected() is False
    assert flow.list_connections("alice") == []
    flow.take_access_token("alice")  # drain the first parked token
    # Reconnect: Google omits the refresh token this time (fresh stub —
    # StubTransport serves the first matching route, so a second
    # registration for the same token URL would never be reached).
    stub2 = StubTransport()
    stub2.add_json("POST", GOOGLE_TOKEN, 200,
                   {"access_token": "tok-second", "expires_in": 3600})
    started = flow.start_connect("alice", "gmail", "https://selena.example/cb", "cid")
    with pytest.raises(ConnectorError) as exc:
        flow.finish_connect("alice", "gmail", "code2", started["state"],
                            "https://selena.example/cb", stub2, "cid", "csec")
    assert exc.value.code == "provider_error"
    assert flow.list_connections("alice") == []
    assert GmailConnector(ctx).is_connected() is False
    assert vault.resolve("alice", vault.surrogate_for("alice", "google.refresh_token")) == ""
    assert flow.take_access_token("alice") is None


def test_refresh_rejects_empty_resolved_values(vault, google_stub):
    # C2: an empty resolved refresh token is rejected before any network
    # call — no request reaches the token endpoint.
    vault.store("alice", "google.refresh_token", "")
    ctx = ConnectorContext(user_id="alice", vault=vault, transport=google_stub)
    assert GmailConnector(ctx).is_connected() is False
    with pytest.raises(ConnectorError) as exc:
        refresh_google_access_token(ctx)
    assert exc.value.code == "not_connected"
    assert google_stub.calls_to(GOOGLE_TOKEN) == []


def test_request_refuses_surrogate_in_url(vault, google_stub):
    # m8: _request() refuses a surrogate smuggled into the URL, not just
    # the body — and no transport call is made.
    ctx = google_connected_ctx(vault, google_stub)
    with pytest.raises(ConnectorError) as exc:
        GmailConnector(ctx)._request(
            "GET", "https://example.com/x/{{vault:google.refresh_token:abcd}}")
    assert exc.value.code == "denied"
    assert google_stub.calls_to("https://example.com") == []


def test_oauth_state_expiry(vault):
    # m11: a pending state past STATE_TTL_SECONDS is rejected.
    stub = StubTransport()
    stub.add_json("POST", GOOGLE_TOKEN, 200, {"access_token": "t", "refresh_token": "r"})
    flow = ConnectFlow(vault)
    started = flow.start_connect("alice", "gmail", "https://selena.example/cb", "cid")
    flow._pending[started["state"]].expires_at = time.time() - 1
    with pytest.raises(ConnectorError) as exc:
        flow.finish_connect("alice", "gmail", "code", started["state"],
                            "https://selena.example/cb", stub, "cid", "csec")
    assert exc.value.code == "denied"
    assert stub.calls_to(GOOGLE_TOKEN) == []


def test_github_get_file_malformed_base64(vault):
    # m9: malformed base64 content is a provider_error, not a raw
    # binascii.Error escaping the connector; newline-wrapped base64
    # (GitHub's real format) still decodes.
    stub = StubTransport()
    stub.add_json("GET", "https://api.github.com/repos/alice/demo/contents/bad.txt", 200,
                  {"type": "file", "path": "bad.txt", "sha": "x", "size": 3,
                   "content": "!!!not-base64!!!"})
    wrapped = base64.b64encode(b"hello world").decode()
    wrapped = wrapped[:4] + "\n" + wrapped[4:]
    stub.add_json("GET", "https://api.github.com/repos/alice/demo/contents/wrapped.txt", 200,
                  {"type": "file", "path": "wrapped.txt", "sha": "y", "size": 11,
                   "content": wrapped})
    ctx = github_connected_ctx(vault, stub)
    with pytest.raises(ConnectorError) as exc:
        GitHubConnector(ctx).get_file("alice", "demo", "bad.txt")
    assert exc.value.code == "provider_error"
    assert GitHubConnector(ctx).get_file("alice", "demo", "wrapped.txt")["content"] == "hello world"


def test_github_secondary_rate_limit(vault):
    # m10: a 403 with Retry-After (secondary limit, remaining != 0) is
    # rate_limited, not provider_error.
    stub = StubTransport()
    stub.add_json("GET", "https://api.github.com/repos/alice/demo/issues", 403,
                  {"message": "You have triggered an abuse detection mechanism"},
                  headers={"X-RateLimit-Remaining": "4999", "Retry-After": "120"})
    ctx = github_connected_ctx(vault, stub)
    with pytest.raises(ConnectorError) as exc:
        GitHubConnector(ctx).list_issues("alice", "demo")
    assert exc.value.code == "rate_limited" and exc.value.retryable is True
    assert "120" in exc.value.message


def test_registry_new_tools_routing(vault, google_stub):
    # C3: gmail.list_labels and github.get_repo are registered and
    # dispatchable (previously implemented but unreachable).
    google_stub.add_json("GET", "https://gmail.googleapis.com/gmail/v1/users/me/labels",
                         200, {"labels": [{"id": "INBOX", "name": "INBOX", "type": "system"}]})
    ctx = google_connected_ctx(vault, google_stub)
    out = json.loads(dispatch(ctx, "gmail.list_labels", {}))
    assert out["ok"] is True and out["result"]["labels"][0]["id"] == "INBOX"
    stub = StubTransport()
    stub.add_json("GET", "https://api.github.com/repos/alice/demo", 200,
                  {"full_name": "alice/demo", "name": "demo", "private": False,
                   "description": "d", "html_url": "https://github.com/alice/demo",
                   "updated_at": "2026-11-10T00:00:00Z"})
    ctx2 = github_connected_ctx(vault, stub)
    out = json.loads(dispatch(ctx2, "github.get_repo", {"owner": "alice", "repo": "demo"}))
    assert out["ok"] is True and out["result"]["repo"]["full_name"] == "alice/demo"


def test_grant_default_expiry_and_wildcard_enforced():
    # m4: a Grant minted without an expiry now defaults to a finite
    # lifetime (no more never-expiring grants), and an unflagged
    # wildcard grant is refused by the store.
    grant = Grant("alice", "gmail", "gmail.send", "user@example.com")
    assert 0 < grant.expires_at - time.time() <= 600.0
    store = GrantStore()
    with pytest.raises(ValueError):
        store.grant_once("alice", "gmail", "gmail.send", "*")
    with pytest.raises(ValueError):
        store.add(Grant("alice", "gmail", "gmail.send", "*"))
    store.grant_once("alice", "gmail", "gmail.send", "*", allow_wildcard=True)
    assert store.find("alice", "gmail", "gmail.send", "user@example.com") is not None


def test_calendar_create_grant_covers_attendees(vault, google_stub):
    # m3: the grant destination is the calendar alone, so a grant for
    # "primary" covers a create with attendees (previously the
    # destination was "primary+N attendees" and the grant did not cover).
    google_stub.add_json("POST", "https://www.googleapis.com/calendar/v3/calendars/primary/events",
                         200, _calendar_event_fixture()["items"][0])
    store = GrantStore()
    store.grant_once("alice", "calendar", "calendar.create_event", "primary")
    ctx = google_connected_ctx(vault, google_stub, guard=DefaultGuard(store))
    created = CalendarConnector(ctx).create_event(
        "S", "2026-11-12T18:00:00+02:00", "2026-11-12T19:00:00+02:00",
        attendees=["user@example.com", "user@example.com"])
    assert created["event"]["id"] == "ev1"


def test_connection_store_file_modes(vault, tmp_path):
    # m6: connection-store files are 0600 under a 0700 per-user dir.
    stub = StubTransport()
    stub.add_json("POST", GOOGLE_TOKEN, 200,
                  {"access_token": "tok-new", "refresh_token": "refresh-alice-new",
                   "expires_in": 3600})
    flow = ConnectFlow(vault, ConnectionStore(base_dir=str(tmp_path)))
    started = flow.start_connect("alice", "gmail", "https://selena.example/cb", "cid")
    flow.finish_connect("alice", "gmail", "code123", started["state"],
                        "https://selena.example/cb", stub, "cid", "csec")
    path = tmp_path / "alice" / "connections.json"
    assert oct(os.stat(path).st_mode & 0o777) == "0o600"
    assert oct(os.stat(tmp_path / "alice").st_mode & 0o777) == "0o700"


def test_take_access_token_accessor(vault):
    # m5: the fresh access token has a defined, consume-once, per-user
    # accessor (take_access_token) instead of the ad-hoc
    # _last_access_token attribute; it is never persisted.
    stub = StubTransport()
    stub.add_json("POST", GOOGLE_TOKEN, 200,
                  {"access_token": "tok-new", "refresh_token": "refresh-alice-new",
                   "expires_in": 3600})
    flow = ConnectFlow(vault)
    assert flow.take_access_token("alice") is None
    started = flow.start_connect("alice", "gmail", "https://selena.example/cb", "cid")
    flow.finish_connect("alice", "gmail", "code123", started["state"],
                        "https://selena.example/cb", stub, "cid", "csec")
    token, expires_at = flow.take_access_token("alice")
    assert token == "tok-new" and expires_at > time.time()
    assert flow.take_access_token("alice") is None  # consumed once
    assert flow.take_access_token("bob") is None
    assert not hasattr(flow, "_last_access_token")
