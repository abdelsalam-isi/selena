"""Tests: the Hermes tool surface (g4/tools.py) end-to-end with stubs."""

import pytest

from hermes.g4.connectors import (
    ConnectorError, DefaultGuard, GrantStore, StubTransport)
from hermes.g4.errors import NotConnected, Refused
from hermes.g4 import tools
from hermes.g4.media.audio import StubAudioProvider
from hermes.g4.media.images import StubImageProvider
from hermes.g4.media.translate import StubTranslator
from hermes.sentinel.vault import Vault


@pytest.fixture()
def home(tmp_path):
    return str(tmp_path)


@pytest.fixture()
def vault():
    v = Vault()
    v.store("alice", "notion.token", "tok_notion")
    return v


def test_tool_defs_cover_all_four_functions():
    names = {t["name"] for t in tools.TOOL_DEFS}
    assert len(tools.TOOL_DEFS) == 15
    for prefix in ("files.", "notes.", "media.", "meetings."):
        assert any(n.startswith(prefix) for n in names)


def test_files_tools_roundtrip(home):
    lib_tools = tools
    # Seed a file via the library, then drive it through the tools.
    from hermes.g4.files.organize import Library
    lib = Library("alice", home_root=home)
    p = lib.ws.resolve_for_write("doc.pdf")
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(b"pdf")
    entry = lib.register("doc.pdf")
    listed = lib_tools.files_list("alice", home)
    assert len(listed) == 1
    found = lib_tools.files_search("alice", home, query="doc")
    assert found[0]["id"] == entry.id
    shared = lib_tools.files_share_create("alice", home, entry_id=entry.id)
    assert shared["share_url"].startswith("/s/")
    assert len(lib_tools.files_share_list("alice", home)) == 1
    token = shared["share_url"].split("/s/")[1]
    lib_tools.files_share_revoke("alice", home, token=token)
    assert lib_tools.files_share_list("alice", home)[0]["active"] is False


def test_tools_refuse_unscoped_user(home):
    with pytest.raises(Refused):
        tools.files_list("unknown", home)
    with pytest.raises(Refused):
        tools.files_list("anonymous", home)
    with pytest.raises(Refused):
        tools.meetings_summarize("local", home, title="T",
                                 transcript="Maria: I will do it.")


def test_notes_tools_with_stub(vault, home):
    t = StubTransport()
    t.add_json("POST", "https://api.notion.com/v1/search", 200, {"results": [
        {"object": "page", "id": "pg1",
         "properties": {"title": {"type": "title",
                                  "title": [{"plain_text": "Notes"}]}}}]})
    found = tools.notes_search("alice", provider="notion", query="notes",
                               vault=vault, transport=t)
    assert found[0]["title"] == "Notes"
    # No vault, no connection: a user without credentials fails closed.
    empty_vault = Vault()
    with pytest.raises(NotConnected):
        tools.notes_search("alice", provider="notion", query="x",
                           vault=empty_vault, transport=StubTransport())


def test_notes_create_needs_guard_grant(vault):
    """D7 via the tool surface: notes.create without a guard is
    denied; with a scoped grant for (notion, notion.create, pg1) it
    succeeds and returns the created page."""
    t = StubTransport()
    t.add_json("POST", "https://api.notion.com/v1/pages", 200, {"id": "pg2"})
    with pytest.raises(ConnectorError) as exc:
        tools.notes_create("alice", provider="notion", title="T",
                           parent_id="pg1", vault=vault, transport=t)
    assert exc.value.code == "denied"
    assert not t.recorded  # denied before any provider call
    store = GrantStore()
    store.grant_once("alice", "notion", "notion.create", "pg1")
    created = tools.notes_create("alice", provider="notion", title="T",
                                 parent_id="pg1", vault=vault,
                                 transport=t, guard=DefaultGuard(store))
    assert created["provider_id"] == "pg2"


def test_notes_append_drive_refuses_cleanly(vault):
    """N1 (delta review): notes.append with provider='google_drive'
    must refuse as ConnectorError("invalid_args") — Google Drive has
    no append path and no google_drive.update dispatch entry — never
    a raw AttributeError escaping the tool surface."""
    vault.store("alice", "google.refresh_token", "refresh_abc")
    t = StubTransport()
    with pytest.raises(ConnectorError) as exc:
        tools.notes_append("alice", provider="google_drive",
                           provider_id="doc1", text="more",
                           vault=vault, transport=t)
    assert exc.value.code == "invalid_args"
    assert not t.recorded  # refused before any provider call


def test_dispatch_defs_cover_notes_tools():
    from hermes.g4.connectors import TOOL_DEFINITIONS
    names = {d["name"] for d in TOOL_DEFINITIONS}
    assert len(TOOL_DEFINITIONS) == 17
    for prefix in ("google_drive.", "google_docs.", "notion."):
        assert any(n.startswith(prefix) for n in names)
    assert all("parameters" in d and "description" in d
               for d in TOOL_DEFINITIONS)


def test_media_tools_with_stubs(home):
    img = tools.media_image_generate("alice", home, prompt="a cat",
                                     image_provider=StubImageProvider())
    assert img["entry_id"]
    audio = tools.media_speak("alice", home, text="hello",
                              audio_provider=StubAudioProvider(),
                              audio_format="wav")
    assert audio["path"].endswith(".wav")
    tr = tools.media_translate(text="hello", source="en", target="ar",
                               translator=StubTranslator())
    assert tr["translation"] == "مرحبًا"


def test_meetings_tool_end_to_end(home):
    out = tools.meetings_summarize(
        "alice", home, title="Sync",
        transcript="[00:01] Maria: We approved the plan.\n"
                   "[00:02] Maria: I will send the notes by Friday.",
        date="2026-11-11", attendees=["Maria"])
    assert out["path"].endswith(".md")
    assert len(out["summary"]["decisions"]) == 1
    assert out["summary"]["actions"][0]["owner"] == "Maria"
