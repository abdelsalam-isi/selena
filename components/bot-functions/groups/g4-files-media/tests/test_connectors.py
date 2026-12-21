"""Tests: notes connectors (function 18) against StubTransport.

Adapted to G3a INTERFACE.md v1 (fix round): the context carries the
transport, the stub matches on FIRST registered prefix (specific
routes first), vault names are dotted (``google.refresh_token``,
``notion.token``; app secrets under ``selena-app``), errors are the
canonical ``ConnectorError`` codes, and writes are guard-gated.
"""
import json
import urllib.parse

import pytest

from hermes.g4.connectors import (
    ConnectorContext, ConnectorError, DefaultGuard, GrantStore,
    HttpResponse, StubTransport, available_providers, dispatch,
    get_connector)
from hermes.g4.errors import NotConnected, Refused
from hermes.sentinel.vault import Vault


@pytest.fixture()
def vault():
    v = Vault()
    v.store("alice", "notion.token", "secret_notion_token_123")
    v.store("alice", "google.refresh_token", "refresh_abc")
    v.store("selena-app", "google.client_id", "cid")
    v.store("selena-app", "google.client_secret", "csecret")
    return v


def _ctx(vault, transport=None, user="alice", guard=None):
    return ConnectorContext(user_id=user, vault=vault,
                            transport=transport or StubTransport(),
                            guard=guard)


def _token_route(t):
    t.add_json("POST", "https://oauth2.googleapis.com/token", 200,
               {"access_token": "acc_xyz", "expires_in": 3600})


def _grant_for(service, action, destination, user="alice"):
    store = GrantStore()
    store.grant_once(user, service, action, destination)
    return DefaultGuard(store)


def test_registry_lists_all_three(vault):
    assert set(available_providers()) == {
        "google_drive", "google_docs", "notion"}


def test_unknown_provider_refused(vault):
    with pytest.raises(Refused):
        get_connector("evernote", _ctx(vault))


def test_unconnected_user_not_connected(vault):
    with pytest.raises(NotConnected):
        get_connector("notion", _ctx(vault, user="mallory"))


def test_unscoped_user_refused(vault):
    # G3a refusal set: unknown/local/anonymous/null/none/empty.
    for bad in ("unknown", "local", "anonymous", "null", "none", ""):
        with pytest.raises(ConnectorError) as exc:
            _ctx(vault, user=bad)
        assert exc.value.code == "denied"


def test_notion_search_get_text_create(vault):
    t = StubTransport()
    t.add_json("POST", "https://api.notion.com/v1/search", 200, {"results": [
        {"object": "page", "id": "pg1", "url": "https://notion.so/pg1",
         "properties": {"title": {"type": "title",
                                  "title": [{"plain_text": "Biochem notes"}]}}}]})
    t.add_json("GET", "https://api.notion.com/v1/blocks/pg1/children", 200, {"results": [
        {"id": "b1", "type": "paragraph",
         "paragraph": {"rich_text": [{"plain_text": "Krebs cycle summary"}]}},
        {"id": "b2", "type": "paragraph",
         "paragraph": {"rich_text": [{"plain_text": "Second line"}]}}]})
    t.add_json("POST", "https://api.notion.com/v1/pages", 200, {"id": "pg2"})
    t.add_json("GET", "https://api.notion.com/v1/pages/pg2", 200,
               {"id": "pg2", "url": "https://notion.so/pg2",
                "properties": {"title": {"type": "title",
                                         "title": [{"plain_text": "New page"}]}}})
    guard = _grant_for("notion", "notion.create", "pg1")
    conn = get_connector("notion", _ctx(vault, t, guard=guard))
    found = conn.search("biochem")
    assert len(found) == 1 and found[0].title == "Biochem notes"
    assert found[0].owner_user_id == "alice"
    text = conn.get_text("pg1")
    assert "Krebs cycle summary" in text and "Second line" in text
    created = conn.create(title="New page", parent_id="pg1", text="hello")
    assert created.provider_id == "pg2"
    # The real token travelled only in the Authorization header at the
    # boundary; returned objects carry no credential.
    assert "secret_notion_token_123" not in repr(found) + repr(text)


def test_notion_create_exact_request_body(vault):
    """D5: the create body must be the documented wrapped shape
    {"title": {"title": [{...}]}} — the old flat shape
    {"title": [{...}]} is wrong for the live API, and the stub would
    never catch it (it returns 200 regardless of body)."""
    t = StubTransport()
    t.add_json("POST", "https://api.notion.com/v1/pages", 200, {"id": "pg2"})
    guard = _grant_for("notion", "notion.create", "pg1")
    conn = get_connector("notion", _ctx(vault, t, guard=guard))
    conn.create(title="New page", parent_id="pg1", text="hello")
    body = json.loads(t.last().body.decode("utf-8"))
    assert body == {
        "parent": {"page_id": "pg1"},
        "properties": {"title": {"title": [{"text": {"content": "New page"}}]}},
        "children": [{"object": "block", "type": "paragraph",
                      "paragraph": {"rich_text": [{"type": "text",
                                                   "text": {"content": "hello"}}]}}]}


def test_notion_missing_page_is_not_found(vault):
    t = StubTransport()
    t.add_json("GET", "https://api.notion.com/v1/pages/nope", 404, {"object": "error", "status": 404})
    conn = get_connector("notion", _ctx(vault, t))
    with pytest.raises(ConnectorError) as exc:
        conn.get("nope")
    assert exc.value.code == "not_found"


def test_notion_write_without_guard_is_denied(vault):
    """D7: a write with no guard configured is denied fail-closed."""
    t = StubTransport()
    t.add_json("POST", "https://api.notion.com/v1/pages", 200, {"id": "pg2"})
    conn = get_connector("notion", _ctx(vault, t))
    with pytest.raises(ConnectorError) as exc:
        conn.create(title="New page", parent_id="pg1")
    assert exc.value.code == "denied"
    # No guard at all: denied with no approval to surface (G3a rule).
    assert exc.value.approval_id is None
    # Guard present but no grant: denied WITH an approval_id the
    # client can render as an approval card.
    conn2 = get_connector("notion", _ctx(vault, t, guard=DefaultGuard()))
    with pytest.raises(ConnectorError) as exc2:
        conn2.create(title="New page", parent_id="pg1")
    assert exc2.value.code == "denied"
    assert exc2.value.approval_id


def test_notion_write_wrong_destination_grant_is_denied(vault):
    """A grant for another destination does not authorise the write."""
    t = StubTransport()
    t.add_json("POST", "https://api.notion.com/v1/pages", 200, {"id": "pg2"})
    guard = _grant_for("notion", "notion.create", "some-other-page")
    conn = get_connector("notion", _ctx(vault, t, guard=guard))
    with pytest.raises(ConnectorError) as exc:
        conn.create(title="New page", parent_id="pg1")
    assert exc.value.code == "denied"


def test_stub_redacts_authorization_header(vault):
    """D6: the stub call log must never hold the real Bearer token."""
    t = StubTransport()
    t.add_json("POST", "https://api.notion.com/v1/search", 200, {"results": []})
    conn = get_connector("notion", _ctx(vault, t))
    conn.search("x")
    assert t.recorded[0].headers.get("Authorization") == "[redacted]"
    assert "secret_notion_token_123" not in repr(t.recorded)


def test_drive_search_and_text_export(vault):
    t = StubTransport()
    _token_route(t)
    # First-prefix match: specific routes BEFORE the general one.
    t.add("GET", "https://www.googleapis.com/drive/v3/files/f1/export", HttpResponse(
        status=200, headers={}, body=b"exported text here"))
    t.add_json("GET", "https://www.googleapis.com/drive/v3/files/f1", 200,
               {"id": "f1", "name": "Doc",
                "mimeType": "application/vnd.google-apps.document",
                "parents": ["root"]})
    t.add_json("GET", "https://www.googleapis.com/drive/v3/files", 200, {"files": [
        {"id": "f1", "name": "Lecture.pdf",
         "mimeType": "application/pdf",
         "modifiedTime": "2026-11-10T00:00:00Z",
         "webViewLink": "https://drive.google.com/f1", "parents": ["root"]}]})
    conn = get_connector("google_drive", _ctx(vault, t))
    found = conn.search("lecture")
    assert found and found[0].provider_id == "f1"
    assert conn.get_text("f1") == "exported text here"
    # Token refresh happened exactly once and only at the boundary.
    token_calls = [c for c in t.recorded if "oauth2" in c.url]
    assert len(token_calls) == 1


def test_drive_token_refresh_is_form_encoded(vault):
    """G3a C1: Google's token endpoint requires
    application/x-www-form-urlencoded — a JSON body is rejected."""
    t = StubTransport()
    _token_route(t)
    t.add_json("GET", "https://www.googleapis.com/drive/v3/files", 200, {"files": []})
    conn = get_connector("google_drive", _ctx(vault, t))
    conn.search("x")
    token_call = [c for c in t.recorded if "oauth2" in c.url][0]
    assert token_call.headers.get("Content-Type") == \
        "application/x-www-form-urlencoded"
    form = urllib.parse.parse_qs(token_call.body.decode("utf-8"))
    assert form["grant_type"] == ["refresh_token"]
    assert form["refresh_token"] == ["refresh_abc"]
    assert form["client_id"] == ["cid"]
    assert form["client_secret"] == ["csecret"]
    # The body must NOT parse as JSON (the old bug).
    with pytest.raises(ValueError):
        json.loads(token_call.body.decode("utf-8"))


def test_drive_token_refresh_failure_is_auth_expired(vault):
    t = StubTransport()
    t.add_json("POST", "https://oauth2.googleapis.com/token", 400,
               {"error": "invalid_grant"})
    conn = get_connector("google_drive", _ctx(vault, t))
    with pytest.raises(ConnectorError) as exc:
        conn.search("x")
    assert exc.value.code == "auth_expired"


def test_drive_search_escapes_apostrophe(vault):
    """D10f: an apostrophe in the query must not break the Drive
    ``name contains '...'`` literal."""
    t = StubTransport()
    _token_route(t)
    t.add_json("GET", "https://www.googleapis.com/drive/v3/files", 200, {"files": []})
    conn = get_connector("google_drive", _ctx(vault, t))
    conn.search("o'brien")
    url = urllib.parse.unquote(t.calls_to("https://www.googleapis.com/drive/v3/files")[0].url)
    assert "name contains 'o\\'brien'" in url
    assert "fullText contains 'o\\'brien'" in url


def test_drive_create_with_text_writes_it(vault):
    """D4: Drive create with text must WRITE the text (Docs
    batchUpdate), not park it in extra['pending_text']."""
    t = StubTransport()
    _token_route(t)
    t.add_json("POST", "https://www.googleapis.com/drive/v3/files", 200,
               {"id": "doc1", "name": "Notes",
                "mimeType": "application/vnd.google-apps.document",
                "parents": ["root"]})
    t.add_json("POST", "https://docs.googleapis.com/v1/documents/doc1:batchUpdate", 200, {})
    guard = _grant_for("google_drive", "google_drive.create", "root")
    conn = get_connector("google_drive", _ctx(vault, t, guard=guard))
    item = conn.create(title="Notes", text="hello world")
    assert item.provider_id == "doc1"
    assert "pending_text" not in item.extra
    batch = [c for c in t.recorded if "batchUpdate" in c.url]
    assert len(batch) == 1
    body = json.loads(batch[0].body.decode("utf-8"))
    assert body["requests"][0]["insertText"]["text"] == "hello world"


def test_drive_create_without_text_skips_batch_update(vault):
    t = StubTransport()
    _token_route(t)
    t.add_json("POST", "https://www.googleapis.com/drive/v3/files", 200,
               {"id": "doc1", "name": "Notes",
                "mimeType": "application/vnd.google-apps.document",
                "parents": ["root"]})
    guard = _grant_for("google_drive", "google_drive.create", "root")
    conn = get_connector("google_drive", _ctx(vault, t, guard=guard))
    item = conn.create(title="Notes")
    assert item.provider_id == "doc1"
    assert not [c for c in t.recorded if "batchUpdate" in c.url]


def test_drive_delete_is_guard_gated(vault):
    t = StubTransport()
    _token_route(t)
    t.add_json("DELETE", "https://www.googleapis.com/drive/v3/files/f1", 204, {})
    conn = get_connector("google_drive", _ctx(vault, t))
    with pytest.raises(ConnectorError) as exc:
        conn.delete("f1")
    assert exc.value.code == "denied"
    assert not [c for c in t.recorded if "https://www.googleapis.com/drive/v3/files/f1" in c.url]
    guard = _grant_for("google_drive", "google_drive.delete", "f1")
    conn2 = get_connector("google_drive", _ctx(vault, t, guard=guard))
    conn2.delete("f1")  # no raise


def test_docs_get_text_extracts_paragraphs(vault):
    t = StubTransport()
    _token_route(t)
    t.add_json("GET", "https://docs.googleapis.com/v1/documents/doc1", 200, {
        "documentId": "doc1", "title": "Notes",
        "body": {"content": [
            {"paragraph": {"elements": [
                {"textRun": {"content": "Hello "}},
                {"textRun": {"content": "world\n"}}]}},
            {"paragraph": {"elements": [
                {"textRun": {"content": "Second para\n"}}]}}]}})
    conn = get_connector("google_docs", _ctx(vault, t))
    assert conn.get_text("doc1") == "Hello world\nSecond para\n"
    doc = conn.get("doc1")
    assert doc.title == "Notes" and doc.kind == "document"


def test_docs_search_shares_one_token_refresh(vault):
    """D10g: Docs search reuses the one shared Drive client and the
    one ctx.token_cache — one refresh for the whole context."""
    t = StubTransport()
    _token_route(t)
    t.add_json("GET", "https://www.googleapis.com/drive/v3/files", 200, {"files": [
        {"id": "d1", "name": "Doc",
         "mimeType": "application/vnd.google-apps.document",
         "parents": ["root"]}]})
    conn = get_connector("google_docs", _ctx(vault, t))
    found = conn.search("doc")
    assert len(found) == 1
    assert len([c for c in t.recorded if "oauth2" in c.url]) == 1


def test_docs_create_with_text_writes_it(vault):
    """Docs create still writes its text (via update path) — the D4
    fix must not break the path that already worked."""
    t = StubTransport()
    _token_route(t)
    t.add_json("POST", "https://www.googleapis.com/drive/v3/files", 200,
               {"id": "doc1", "name": "Notes",
                "mimeType": "application/vnd.google-apps.document",
                "parents": ["root"]})
    # batchUpdate prefix must be registered BEFORE the GET doc route
    # (first-prefix match: the GET prefix also matches the batch URL).
    t.add_json("POST", "https://docs.googleapis.com/v1/documents/doc1:batchUpdate", 200, {})
    t.add_json("GET", "https://docs.googleapis.com/v1/documents/doc1", 200, {
        "documentId": "doc1", "title": "Notes",
        "body": {"content": [{"endIndex": 2}]}})
    guard = _grant_for("google_docs", "google_docs.create", "root")
    conn = get_connector("google_docs", _ctx(vault, t, guard=guard))
    item = conn.create(title="Notes", text="hello docs")
    assert item.provider_id == "doc1"
    batch = [c for c in t.recorded if "batchUpdate" in c.url]
    assert len(batch) == 1
    assert json.loads(batch[0].body.decode("utf-8"))["requests"][0] \
        ["insertText"]["text"] == "hello docs"


def test_vault_surrogate_never_leaks_into_items(vault):
    """The agent-facing layer sees surrogates; provider clients resolve
    them only at the boundary. A surrogate string must never appear in
    a returned ConnectorItem."""
    t = StubTransport()
    t.add_json("POST", "https://api.notion.com/v1/search", 200, {"results": []})
    conn = get_connector("notion", _ctx(vault, t))
    items = conn.search("x")
    assert all("{{vault:" not in repr(i) for i in items)


def test_dispatch_never_raises(vault):
    """D1: the canonical agent surface returns JSON, never raises —
    unknown tool, provider 404, missing arg, and unguarded write all
    come back as {"ok": false, ...}."""
    t = StubTransport()
    t.add_json("POST", "https://api.notion.com/v1/search", 200, {"results": [
        {"object": "page", "id": "pg1",
         "properties": {"title": {"type": "title",
                                  "title": [{"plain_text": "Notes"}]}}}]})
    t.add_json("GET", "https://api.notion.com/v1/pages/nope", 404, {"object": "error", "status": 404})
    ctx = _ctx(vault, t)
    out = json.loads(dispatch(ctx, "notion.search", {"query": "notes"}))
    assert out["ok"] is True
    assert out["result"]["items"][0]["title"] == "Notes"
    assert json.loads(dispatch(ctx, "nope.tool", {}))["error"]["code"] == "invalid_args"
    missing = json.loads(dispatch(ctx, "notion.get", {"provider_id": "nope"}))
    assert missing["ok"] is False and missing["error"]["code"] == "not_found"
    bad_arg = json.loads(dispatch(ctx, "notion.get", {}))
    assert bad_arg["ok"] is False and bad_arg["error"]["code"] == "invalid_args"
    denied = json.loads(dispatch(ctx, "notion.create",
                                {"title": "T", "parent_id": "pg1"}))
    assert denied["ok"] is False and denied["error"]["code"] == "denied"


def test_dispatch_unconnected_user_is_json_error(vault):
    t = StubTransport()
    ctx = _ctx(vault, t, user="mallory")
    out = json.loads(dispatch(ctx, "notion.search", {"query": "x"}))
    assert out["ok"] is False and out["error"]["code"] == "not_connected"
