"""Tests: file organization (function 17 missing part) + share links."""
import os
import time

import pytest

from hermes.g4.errors import NotFound, Refused
from hermes.g4.files.organize import Library
from hermes.g4.files.share import ShareStore


@pytest.fixture()
def home(tmp_path):
    return str(tmp_path)


def _seed(lib, name="notes.pdf", content=b"hello world"):
    target = lib.ws.resolve_for_write(name)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)
    return lib.register(name)


def test_register_list_search_tag(home):
    lib = Library("alice", home_root=home)
    e = _seed(lib, "biochem.pdf", b"abc")
    assert e.kind == "document" and e.sha256
    lib.tag(e.id, add=["exam", "biochem"])
    assert lib.list(tag="exam")[0].id == e.id
    assert lib.search("biochem")[0].id == e.id
    assert lib.search("nope") == []
    assert lib.list(kind="image") == []


def test_move_rename_delete(home):
    lib = Library("alice", home_root=home)
    e = _seed(lib, "a.txt", b"data")
    moved = lib.move(e.id, folder="lectures/biochem")
    assert moved.folder == "lectures/biochem"
    assert lib.ws.resolve_for_read(moved.rel_path).is_file()
    renamed = lib.rename(e.id, new_name="b.txt")
    assert renamed.name == "b.txt"
    lib.delete(e.id)
    assert lib.list() == []
    with pytest.raises(NotFound):
        lib.get(e.id)


def test_duplicates_by_hash(home):
    lib = Library("alice", home_root=home)
    _seed(lib, "x.txt", b"same")
    _seed(lib, "y.txt", b"same")
    _seed(lib, "z.txt", b"different")
    dups = lib.duplicates()
    assert len(dups) == 1 and len(dups[0]) == 2


def test_traversal_and_other_user_refused(home):
    lib = Library("alice", home_root=home)
    _seed(lib, "a.txt", b"data")
    # ".." escape is refused, rendered as not-found (no oracle).
    with pytest.raises(NotFound):
        lib.register("../outside.txt")
    with pytest.raises(NotFound):
        lib.register("/etc/passwd")
    # Another user's workspace is not reachable through this library.
    bob = Library("bob", home_root=home)
    assert bob.list() == []
    with pytest.raises(NotFound):
        bob.get(lib.list()[0].id)


def test_unscoped_user_refused(home):
    # G3a-aligned refusal set (D9): anonymous/null/none join "", unknown, local.
    for bad in ("", "unknown", "local", "anonymous", "null", "none"):
        with pytest.raises(Refused):
            Library(bad, home_root=home)


def test_share_create_resolve_revoke(home):
    lib = Library("alice", home_root=home)
    e = _seed(lib, "report.pdf", b"pdf-bytes")
    store = ShareStore(lib, hmac_key=b"0123456789abcdef0123456789abcdef")
    share = store.create(e.id, expires_days=7)
    assert len(share.token) >= 32 and share.active
    assert store.resolve(share.token).entry_id == e.id
    store.revoke(share.token)
    assert not store.list()[0].active
    with pytest.raises(NotFound):
        store.resolve(share.token)


def test_share_unknown_token_is_uniform_not_found(home):
    lib = Library("alice", home_root=home)
    store = ShareStore(lib, hmac_key=b"0123456789abcdef0123456789abcdef")
    with pytest.raises(NotFound):
        store.resolve("never-existed-token")


def test_share_expiry_and_max_downloads(home):
    lib = Library("alice", home_root=home)
    e = _seed(lib, "f.txt", b"x")
    store = ShareStore(lib, hmac_key=b"0123456789abcdef0123456789abcdef")
    s = store.create(e.id, expires_days=0.00001, max_downloads=1)
    time.sleep(1.1)
    with pytest.raises(NotFound):
        store.resolve(s.token)
    s2 = store.create(e.id, max_downloads=1)
    store.record_download(s2.token)
    with pytest.raises(NotFound):  # limit reached
        store.resolve(s2.token)


def test_share_grant_mint_verify_tamper(home):
    lib = Library("alice", home_root=home)
    e = _seed(lib, "f.txt", b"x")
    store = ShareStore(lib, hmac_key=b"0123456789abcdef0123456789abcdef")
    s = store.create(e.id)
    grant = store.mint_download_grant(s.token)
    assert store.verify_download_grant(grant).entry_id == e.id
    with pytest.raises(NotFound):
        store.verify_download_grant(grant + "tampered")
    with pytest.raises(NotFound):
        store.verify_download_grant("bad.grant.format")


def test_share_only_own_file(home):
    alice = Library("alice", home_root=home)
    e = _seed(alice, "a.txt", b"x")
    bob_store = ShareStore(Library("bob", home_root=home),
                           hmac_key=b"0123456789abcdef0123456789abcdef")
    with pytest.raises(NotFound):
        bob_store.create(e.id)


def test_rename_onto_existing_name_is_refused(home):
    """D2 (reviewer probe): renaming a.txt -> b.txt used to destroy
    b.txt's bytes and leave two index entries named b.txt."""
    lib = Library("alice", home_root=home)
    a = _seed(lib, "a.txt", b"aaa")
    b = _seed(lib, "b.txt", b"bbb")
    with pytest.raises(Refused):
        lib.rename(a.id, new_name="b.txt")
    # Nothing was overwritten: b.txt still holds its own bytes, and
    # the index still has exactly one entry named b.txt.
    assert lib.ws.resolve_for_read("b.txt").read_bytes() == b"bbb"
    assert lib.ws.resolve_for_read("a.txt").read_bytes() == b"aaa"
    assert [e.name for e in lib.list()].count("b.txt") == 1
    assert [e.name for e in lib.list()].count("a.txt") == 1


def test_move_onto_existing_name_is_refused(home):
    lib = Library("alice", home_root=home)
    a = _seed(lib, "a.txt", b"aaa")
    _seed(lib, "sub/a.txt", b"sub-bytes")
    with pytest.raises(Refused):
        lib.move(a.id, folder="sub")
    assert lib.ws.resolve_for_read("sub/a.txt").read_bytes() == b"sub-bytes"
    assert lib.ws.resolve_for_read("a.txt").read_bytes() == b"aaa"
    assert lib.get(a.id).folder == ""


def test_rename_to_same_name_is_noop(home):
    lib = Library("alice", home_root=home)
    e = _seed(lib, "a.txt", b"aaa")
    same = lib.rename(e.id, new_name="a.txt")
    assert same.name == "a.txt"
    assert lib.ws.resolve_for_read("a.txt").read_bytes() == b"aaa"


def test_share_grant_verifies_across_instances(home):
    """D3: a grant minted by one ShareStore instance must verify in
    another instance over the same workspace (the old fresh-random
    key per instance made every cross-process grant fail)."""
    lib = Library("alice", home_root=home)
    e = _seed(lib, "f.txt", b"x")
    store1 = ShareStore(lib)  # no explicit key: persisted key file
    share = store1.create(e.id)
    grant = store1.mint_download_grant(share.token)
    # A second instance (separate Library object, same workspace)
    # reads the same persisted key and verifies the grant.
    store2 = ShareStore(Library("alice", home_root=home))
    assert store2.verify_download_grant(grant).entry_id == e.id
    # The key file exists, holds 32 bytes, and is 0600.
    key_path = lib.ws.root / "library" / ".shares-hmac-key"
    assert key_path.is_file()
    assert len(bytes.fromhex(key_path.read_text().strip())) == 32
    assert (key_path.stat().st_mode & 0o777) == 0o600
    # A third instance reuses the same key (same file contents).
    store3 = ShareStore(Library("alice", home_root=home))
    assert store3.verify_download_grant(grant).entry_id == e.id


def test_concurrent_registers_do_not_lose_entries(home):
    """D10i: two Library instances registering concurrently (threads,
    same host) must not lose each other's index entries — the
    library lock serialises read-modify-write."""
    import threading
    from hermes.g4.files.organize import Library as Lib

    lib = Lib("alice", home_root=home)
    errors = []

    def _work(n):
        try:
            l = Lib("alice", home_root=home)
            target = l.ws.resolve_for_write(f"t{n}.txt")
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(f"data-{n}".encode())
            l.register(f"t{n}.txt")
        except Exception as e:  # noqa: BLE001
            errors.append(e)

    threads = [threading.Thread(target=_work, args=(n,)) for n in range(10)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()
    assert errors == []
    assert len(Lib("alice", home_root=home).list()) == 10
