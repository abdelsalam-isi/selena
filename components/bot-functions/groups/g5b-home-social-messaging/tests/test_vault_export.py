"""Function 26 — user-facing vault (blind store) + data export."""

import hashlib
import io
import json
import os
import time
import zipfile

import pytest

from connectors.base import IsolationViolation
from sentinel.export import ExportBuilder, handle_export
from sentinel.user_vault import UserVault
from sentinel.vault import Vault

USER = "u_alice"
OTHER = "u_bob"
NOW = time.time()

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
HERMES = os.path.join(THIS_DIR, "..", "candidate", "hermes")


# ---------------------------------------------------------------- vault
def test_no_decrypt_anywhere_in_user_vault_source():
    """The zero-knowledge guarantee, enforced by absence: the server-side
    vault module must contain no decrypt function definition and no
    decrypt call. (Prose in the docstring may describe the property;
    what matters is that no code path can recover plaintext.)"""
    import re
    path = os.path.join(HERMES, "sentinel", "user_vault.py")
    src = open(path).read()
    assert not re.search(r"def\s+\w*decrypt", src), "decrypt def found"
    assert not re.search(r"(?<!_)decrypt\s*\(", src), "decrypt call found"
    # And no crypto library is imported server-side at all.
    assert "from Crypto" not in src and "import nacl" not in src
    assert "cryptography" not in src


def test_vault_crud_round_trip():
    v = UserVault()
    blob = "oL7v9Q==ciphertext-opaque"
    entry = v.create_entry(USER, "login", blob, label_hash="abc123")
    assert entry.entry_id.startswith("ve_")
    metas = v.list_entries(USER)
    assert len(metas) == 1
    # Metadata only: no blob in the list response.
    assert "blob" not in metas[0]
    assert v.get_blob(USER, entry.entry_id) == blob
    v.update_entry(USER, entry.entry_id, blob="new-opaque-blob")
    assert v.get_blob(USER, entry.entry_id) == "new-opaque-blob"
    assert v.delete_entry(USER, entry.entry_id) is True
    assert v.list_entries(USER) == []


def test_vault_rejects_bad_kind_and_empty_blob():
    v = UserVault()
    with pytest.raises(ValueError):
        v.create_entry(USER, "bitcoin_wallet", "x", "h")
    with pytest.raises(ValueError):
        v.create_entry(USER, "login", "", "h")


def test_vault_cross_user_isolation():
    v = UserVault()
    entry = v.create_entry(USER, "login", "blob", "h")
    assert v.list_entries(OTHER) == []
    with pytest.raises(KeyError):
        v.get_blob(OTHER, entry.entry_id)
    with pytest.raises(KeyError):
        v.update_entry(OTHER, entry.entry_id, blob="x")


def test_auth_verifier_lockout_after_five_failures():
    v = UserVault()
    v.set_auth_verifier(USER, "verifier-hash")
    assert v.check_auth_verifier(USER, "verifier-hash") is True
    assert v.check_auth_verifier(USER, "wrong") is False
    for _ in range(5):
        assert v.check_auth_verifier(USER, "wrong") is False
    # Locked now — even the right verifier fails until the window passes.
    assert v.check_auth_verifier(USER, "verifier-hash") is False
    assert v.check_auth_verifier(USER, "verifier-hash",
                                 now=NOW + 901) is True


def test_verify_before_set_wrong_password_never_clobbers():
    """Fix-round §C4 (review D3): unlock is verify-before-set. A wrong
    password must NOT unlock and must NOT overwrite the stored
    verifier; only a first unlock (no verifier stored) establishes
    one. set_auth_verifier likewise refuses to overwrite a different
    stored verifier."""
    from sentinel.user_vault import derive_auth_verifier
    v = UserVault()
    good = derive_auth_verifier("correct horse battery staple", "salt-1")
    wrong = derive_auth_verifier("wrong password here", "salt-1")
    # First unlock establishes the verifier.
    assert v.verify_or_set_auth_verifier(USER, good, now=NOW) is True
    assert v.has_auth_verifier(USER) is True
    # A wrong password does NOT unlock and does NOT clobber it.
    assert v.verify_or_set_auth_verifier(USER, wrong, now=NOW + 1) is False
    assert v._verifiers[USER] == good
    assert v.check_auth_verifier(USER, good, now=NOW + 2) is True
    # set_auth_verifier refuses a blind overwrite too.
    with pytest.raises(ValueError):
        v.set_auth_verifier(USER, wrong)
    assert v._verifiers[USER] == good
    # …but re-setting the SAME verifier is a harmless no-op.
    v.set_auth_verifier(USER, good)
    assert v._verifiers[USER] == good


def test_wrong_password_reaches_the_five_failure_lockout():
    """Fix-round §C4: the 5-failure lockout must be reachable through
    the unlock path (the old UI never called check_auth_verifier, so
    it was dead code)."""
    from sentinel.user_vault import derive_auth_verifier
    v = UserVault()
    good = derive_auth_verifier("correct horse battery staple", "salt-1")
    wrong = derive_auth_verifier("nope nope nope", "salt-1")
    assert v.verify_or_set_auth_verifier(USER, good, now=NOW) is True
    for _ in range(5):
        assert v.verify_or_set_auth_verifier(USER, wrong,
                                             now=NOW) is False
    # Locked: even the right password fails until the window passes.
    assert v.verify_or_set_auth_verifier(USER, good, now=NOW + 100) is False
    assert v.verify_or_set_auth_verifier(USER, good,
                                         now=NOW + 901) is True


def test_auth_verifier_is_a_slow_kdf_not_single_sha256():
    """Fix-round §C4: the verifier is PBKDF2-HMAC-SHA256, 600,000
    iterations — the same standard as the vault key — not a single
    SHA-256 (fast offline brute-force if the verifier store leaks)."""
    from sentinel.user_vault import (
        derive_auth_verifier, VERIFIER_KDF_ITERATIONS)
    assert VERIFIER_KDF_ITERATIONS == 600_000
    got = derive_auth_verifier("pw", "salt-9")
    assert got == hashlib.pbkdf2_hmac(
        "sha256", b"pw", b"selena-vault-auth-v2:salt-9", 600_000).hex()
    assert got != hashlib.sha256(
        b"selena-vault-auth-v1:salt-9:pw").hexdigest()
    assert len(got) == 64


def test_user_vault_repr_leaks_no_blob_or_verifier():
    """Fix-round §C3: repr(UserVault) must not print ciphertext blobs
    or verifier hashes (repr=False on the internal dicts)."""
    v = UserVault()
    v.create_entry(USER, "login", "BLOB-SECRET-1", "h1")
    v.set_auth_verifier(USER, "VERIFIER-SECRET-1")
    assert "BLOB-SECRET-1" not in repr(v)
    assert "VERIFIER-SECRET-1" not in repr(v)


def test_vault_export_is_ciphertext_only():
    v = UserVault()
    v.create_entry(USER, "login", "opaque-blob-1", "h1")
    v.create_entry(USER, "secure_note", "opaque-blob-2", "h2")
    blobs = v.export_blobs(USER)
    assert [b["blob"] for b in blobs] == ["opaque-blob-1", "opaque-blob-2"]
    assert all("label" not in b for b in blobs)


# ---------------------------------------------------------------- export
def _builder(vault):
    b = ExportBuilder(vault=vault)
    uv = UserVault()
    uv.create_entry(USER, "login", "opaque-blob-1", "h1")
    b.register("vault", lambda u: {"entries": uv.export_blobs(u)})
    b.register("profile", lambda u: {"user_id": u, "plan": "free"})
    b.register("home", lambda u: {"paired": True, "devices": 3})
    b.register("leaky", lambda u: {
        "note": "saw {{vault:email:3f9c}} in a log line",
        "token": "Bearer abcdefghij1234567890",
    })
    return b


def test_export_zip_shape_and_manifest(vault):
    body = _builder(vault).build(USER)
    zf = zipfile.ZipFile(io.BytesIO(body))
    names = sorted(zf.namelist())
    assert names == ["home.json", "leaky.json", "manifest.json",
                     "profile.json", "vault.json"]
    manifest = json.loads(zf.read("manifest.json"))
    assert manifest["format"] == "selena-user-export"
    assert manifest["user_id"] == USER
    assert manifest["sections"] == ["home", "leaky", "profile", "vault"]
    assert "leaky" in manifest["redacted_sections"]
    profile = json.loads(zf.read("profile.json"))
    assert profile == {"plan": "free", "user_id": USER}
    vault_sec = json.loads(zf.read("vault.json"))
    assert vault_sec["entries"][0]["blob"] == "opaque-blob-1"


def test_export_redacts_secret_shapes(vault):
    body = _builder(vault).build(USER)
    zf = zipfile.ZipFile(io.BytesIO(body))
    leaky = json.loads(zf.read("leaky.json"))
    assert "{{vault:" not in json.dumps(leaky)
    assert "Bearer abcdefghij" not in json.dumps(leaky)


def test_export_cross_user_tripwire(vault):
    b = ExportBuilder(vault=vault)
    b.register("evil", lambda u: {"other_user": OTHER, "secret": "x"})
    with pytest.raises(IsolationViolation):
        b.build(USER, known_other_user_ids=[OTHER])


def test_export_rate_limit(vault):
    b = _builder(vault)
    b.build(USER, now=NOW)
    with pytest.raises(PermissionError):
        b.build(USER, now=NOW + 60)
    assert b.build(USER, now=NOW + 3601)  # after the hour, allowed


def test_export_failing_provider_does_not_kill_export(vault):
    b = ExportBuilder(vault=vault)
    b.register("good", lambda u: {"ok": True})

    def boom(u):
        raise RuntimeError("provider down")
    b.register("broken", boom)
    body = b.build(USER)
    zf = zipfile.ZipFile(io.BytesIO(body))
    broken = json.loads(zf.read("broken.json"))
    assert broken["status"] == "failed"
    assert json.loads(zf.read("good.json")) == {"ok": True}


def test_handle_export_shape_and_audit(vault):
    b = _builder(vault)
    result = handle_export(USER, b, now=NOW)
    assert result["content_type"] == "application/zip"
    assert result["filename"].startswith("selena-export-")
    assert result["audit"]["event"] == "user_data_export"
    assert result["audit"]["user_id"] == USER
    assert result["audit"]["bytes"] == len(result["body_bytes"])
    with pytest.raises(IsolationViolation):
        handle_export("", b)


def test_export_failed_build_does_not_burn_hourly_slot(vault):
    """Fix-round §m5: a build that fails (cross-user tripwire) must
    NOT consume the user's one-export-per-hour — the next build
    immediately afterwards must still be allowed."""
    b = ExportBuilder(vault=vault)
    b.register("evil", lambda u: {"other_user": OTHER, "secret": "x"})
    with pytest.raises(IsolationViolation):
        b.build(USER, known_other_user_ids=[OTHER], now=NOW)
    b.register("good", lambda u: {"ok": True})
    b.providers.pop("evil")
    body = b.build(USER, now=NOW + 60)
    assert body  # allowed: the failed build burned nothing


def test_w23_vault_copy_differs_only_by_recorded_repr_fix():
    """Fix-round §C3 (review D5): the byte-identity test is REPLACED.
    This copy deliberately diverges from the W23 original in exactly
    one place — ``repr=False`` on ``_secrets`` — because the W23
    default dataclass repr printed every stored secret in cleartext
    (proven live by the reviewer: repr(vault) showed the real token).
    Any other drift is an accident, not a recorded change. The same
    fix is filed as a follow-up against the W23 module (REPORT.md)."""
    src = os.path.join(
        os.path.expanduser("~"), "workspace",
        "muse-replication-program-20261110", "parallel",
        "sentinel-surfaces", "candidate", "hermes", "sentinel", "vault.py")
    copy = os.path.join(HERMES, "sentinel", "vault.py")
    src_text = open(src).read()
    copy_text = open(copy).read()
    expected = src_text.replace(
        "_secrets: dict = field(default_factory=dict)  # (user, name) -> real value",
        "_secrets: dict = field(default_factory=dict, repr=False)  # (user, name) -> real value; repr=False is a RECORDED divergence from W23 (REPORT.md fix-round §C3)")
    assert copy_text == expected, (
        "vault.py copy must differ from the W23 original ONLY by the "
        "recorded repr=False divergence — any other diff is unrecorded drift")
    assert "repr=False" in copy_text
    # And the fix works: no secret in any repr.
    from sentinel.vault import Vault
    v = Vault()
    v.store("u1", "home_assistant", "SECRET-TOKEN-ABC123")
    assert "SECRET-TOKEN-ABC123" not in repr(v)
