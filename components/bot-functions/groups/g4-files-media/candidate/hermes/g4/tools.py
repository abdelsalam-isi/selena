"""Hermes tool surface for G4 (what the front agent calls).

Each entry is a tool the front agent can invoke: name, description,
JSON args schema, and a handler. Every handler takes ``user_id``
first and enforces per-user scope internally — a tool call with no
resolvable user is refused before any provider or filesystem touch.

Tools (functions 17–20):
  files.list / files.search / files.organize(move|rename|tag|delete)
  files.share_create / files.share_revoke / files.share_list
  notes.search / notes.read / notes.create / notes.append
  media.image_generate / media.speak / media.podcast_create
  media.translate
  meetings.summarize

Handlers that need a live provider (notes.*, media.* real providers)
receive their provider/transport from ``wiring.py``; with the stub
configuration they run end-to-end offline. Transcription is NOT a
tool here (G1). Video is NOT a tool here (video-forge is live).
"""

from __future__ import annotations

from .connectors import ConnectorContext, get_connector
from .connectors.g3a_compat import validate_user_id
from .connectors.transports import StubTransport
from .errors import ConnectorError, Refused
from .files.organize import Library, kind_for  # noqa: F401  (re-export)
from .files.share import ShareStore
from .media.audio import (PodcastSection, create_podcast, speak_text)
from .media.images import generate_image
from .media.translate import translate_text
from .meetings.summarize import summarize_meeting

TOOL_DEFS = [
    {"name": "files.list", "args": ["folder?", "kind?", "tag?"],
     "desc": "List the user's own files, optionally filtered."},
    {"name": "files.search", "args": ["query"],
     "desc": "Search the user's files by name, tag, or folder."},
    {"name": "files.organize", "args": ["action: move|rename|tag|delete", "entry_id", "folder?", "new_name?", "add_tags?", "remove_tags?"],
     "desc": "Organize one of the user's files (move/rename/tag/delete)."},
    {"name": "files.share_create", "args": ["entry_id", "expires_days?", "max_downloads?"],
     "desc": "Mint a share link for one of the user's files (default 7 days)."},
    {"name": "files.share_revoke", "args": ["token"],
     "desc": "Revoke a share link immediately."},
    {"name": "files.share_list", "args": [],
     "desc": "List the user's share links and their status."},
    {"name": "notes.search", "args": ["provider: google_drive|google_docs|notion", "query"],
     "desc": "Search the user's connected notes (Docs/Drive/Notion)."},
    {"name": "notes.read", "args": ["provider", "provider_id"],
     "desc": "Read one note/document as plain text."},
    {"name": "notes.create", "args": ["provider", "title", "text?", "parent_id?"],
     "desc": "Create a note/document in the user's connected account."},
    {"name": "notes.append", "args": ["provider", "provider_id", "text"],
     "desc": "Append text to a note/document."},
    {"name": "media.image_generate", "args": ["prompt", "size?", "quality?"],
     "desc": "Generate an image from a prompt; saved to the user's workspace."},
    {"name": "media.speak", "args": ["text", "voice?", "format?"],
     "desc": "Turn text into spoken audio; saved to the user's workspace."},
    {"name": "media.podcast_create", "args": ["title", "sections: [{title, text, voice?}]", "format?"],
     "desc": "Build a podcast episode from a script of sections."},
    {"name": "media.translate", "args": ["text", "source", "target", "glossary?"],
     "desc": "Translate text between languages."},
    {"name": "meetings.summarize", "args": ["title", "transcript", "date?", "attendees?"],
     "desc": "Summarise a meeting into decisions + owned tasks + summary; saved to the user's workspace."},
]


def _require_user(user_id: str) -> str:
    """G3a-aligned identity check (§36): "", unknown, local, anonymous,
    null, none, non-string, >128 chars all fail closed as ``Refused``
    (code ``denied``)."""
    try:
        return validate_user_id(user_id)
    except ConnectorError as e:
        raise Refused(str(e)) from e


def _library(user_id: str, home_root: str) -> Library:
    return Library(_require_user(user_id), home_root=home_root)


def files_list(user_id, home_root, *, folder="", kind="", tag=""):
    return [e.__dict__ for e in
            _library(user_id, home_root).list(folder=folder, kind=kind, tag=tag)]


def files_search(user_id, home_root, *, query: str):
    return [e.__dict__ for e in _library(user_id, home_root).search(query)]


def files_organize(user_id, home_root, *, action: str, entry_id: str,
                   folder: str = "", new_name: str = "",
                   add_tags=None, remove_tags=None):
    lib = _library(user_id, home_root)
    if action == "move":
        return lib.move(entry_id, folder=folder).__dict__
    if action == "rename":
        return lib.rename(entry_id, new_name=new_name).__dict__
    if action == "tag":
        return lib.tag(entry_id, add=add_tags, remove=remove_tags).__dict__
    if action == "delete":
        lib.delete(entry_id)
        return {"deleted": entry_id}
    raise ValueError(f"Unknown organize action '{action}'.")


def files_share_create(user_id, home_root, *, entry_id: str,
                       expires_days: float = 7, max_downloads=None):
    store = ShareStore(_library(user_id, home_root))
    share = store.create(entry_id, expires_days=expires_days,
                         max_downloads=max_downloads)
    return {"share_url": f"/s/{share.token}", "expires_at": share.expires_at,
            "entry_id": entry_id}


def files_share_revoke(user_id, home_root, *, token: str):
    ShareStore(_library(user_id, home_root)).revoke(token)
    return {"revoked": True}


def files_share_list(user_id, home_root):
    store = ShareStore(_library(user_id, home_root))
    return [{"share_url": f"/s/{s.token}", "entry_id": s.entry_id,
             "active": s.active, "expires_at": s.expires_at,
             "download_count": s.download_count} for s in store.list()]


def _notes_ctx(user_id, vault, transport, guard=None):
    """Connector context for the notes handlers: the transport lives
    IN the context (G3a shape), and write handlers pass the guard
    through — no guard means connector writes are denied (D7)."""
    return ConnectorContext(user_id=_require_user(user_id), vault=vault,
                            transport=transport or StubTransport(),
                            guard=guard)


def notes_search(user_id, *, provider: str, query: str, vault,
                 transport=None):
    ctx = _notes_ctx(user_id, vault, transport)
    conn = get_connector(provider, ctx)
    return [i.__dict__ for i in conn.search(query)]


def notes_read(user_id, *, provider: str, provider_id: str, vault,
               transport=None):
    ctx = _notes_ctx(user_id, vault, transport)
    conn = get_connector(provider, ctx)
    return {"provider_id": provider_id, "text": conn.get_text(provider_id)}


def notes_create(user_id, *, provider: str, title: str, text: str = "",
                 parent_id: str = "", vault, transport=None,
                 guard=None):
    ctx = _notes_ctx(user_id, vault, transport, guard=guard)
    conn = get_connector(provider, ctx)
    return conn.create(title=title, text=text, parent_id=parent_id).__dict__


def notes_append(user_id, *, provider: str, provider_id: str, text: str,
                 vault, transport=None, guard=None):
    ctx = _notes_ctx(user_id, vault, transport, guard=guard)
    conn = get_connector(provider, ctx)
    if not hasattr(conn, "update"):
        # N1 (delta review): Google Drive has no append path — a Drive
        # file is not a Google Doc, and dispatch has no
        # google_drive.update entry either. Refuse cleanly as
        # ConnectorError("invalid_args") instead of letting a raw
        # AttributeError escape through the documented tool surface.
        raise ConnectorError(
            "invalid_args",
            f"notes.append is not supported for provider '{provider}': "
            "append works for google_docs and notion only.")
    return conn.update(provider_id, text=text).__dict__


def media_image_generate(user_id, home_root, *, prompt: str,
                         image_provider, size: str = "1024x1024",
                         quality: str = "standard"):
    img = generate_image(user_id=_require_user(user_id), prompt=prompt,
                         home_root=home_root, provider=image_provider,
                         size=size, quality=quality)
    return {"entry_id": img.entry_id, "model": img.model,
            "mime_type": img.mime_type}


def media_speak(user_id, home_root, *, text: str, audio_provider,
                voice: str = "alloy", audio_format: str = "mp3"):
    return {"path": speak_text(user_id=_require_user(user_id), text=text,
                               home_root=home_root, provider=audio_provider,
                               voice=voice, audio_format=audio_format)}


def media_podcast_create(user_id, home_root, *, title: str, sections: list,
                         audio_provider, audio_format: str = "mp3"):
    ep = create_podcast(user_id=_require_user(user_id), title=title,
                        sections=[PodcastSection(**s) for s in sections],
                        home_root=home_root, provider=audio_provider,
                        audio_format=audio_format)
    return {"title": ep.title, "segments": ep.segment_paths,
            "manifest": ep.manifest_path}


def media_translate(*, text: str, source: str, target: str,
                    translator, glossary=None):
    return {"translation": translate_text(text, source=source, target=target,
                                          translator=translator,
                                          glossary=glossary)}


def meetings_summarize(user_id, home_root, *, title: str, transcript: str,
                       date: str = "", attendees=None, extractor=None):
    summary, path = summarize_meeting(
        user_id=_require_user(user_id), title=title, transcript=transcript,
        date=date, attendees=attendees or [], home_root=home_root,
        extractor=extractor)
    return {"path": path, "summary": summary.to_dict()}
