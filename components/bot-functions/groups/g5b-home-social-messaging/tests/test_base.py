"""Shared connector interface — base behaviour, transports, §36."""

import pytest

from connectors.base import (BaseConnector, ConnectorError, CredentialMissing,
                             IsolationViolation, Response, SandboxTransport,
                             StubTransport, UrllibTransport)
from sentinel.vault import Vault


class _Dummy(BaseConnector):
    provider = "dummy"
    credential_name = "dummy"

    def api_surface(self):
        return {"provider": "dummy"}

    def requires_live(self):
        return {"status": "NAMED GAP — no live proof", "unblocks": []}


def test_empty_user_fails_closed(vault, stub):
    with pytest.raises(IsolationViolation):
        _Dummy(user_id="", vault=vault, transport=stub,
               credential_name="dummy")


def test_stub_404_for_unregistered_endpoint(vault, stub):
    c = _Dummy(user_id="u1", vault=vault, transport=stub,
               credential_name="dummy")
    resp = c._call("GET", "https://example.com/nope")
    assert resp.ok is False
    assert resp.provider_status == 404
    assert resp.provenance == "stub"


def test_stub_provenance_never_claims_live(vault, stub):
    c = _Dummy(user_id="u1", vault=vault, transport=stub,
               credential_name="dummy")
    stub.register("GET", "https://example.com/", 200, {"ok": True})
    resp = c._call("GET", "https://example.com/")
    assert resp.ok is True
    assert resp.provenance == "stub"  # never "live" from a stub


def test_sandbox_refuses_production_host(vault, stub):
    sandbox = SandboxTransport(stub, allowed_hosts=["sandbox.example.com"])
    c = _Dummy(user_id="u1", vault=vault, transport=sandbox,
               credential_name="dummy")
    resp = c._call("GET", "https://api.example.com/v1/x")
    assert resp.ok is False
    assert "sandbox" in resp.error


def test_credential_resolution_only_at_boundary(vault, stub):
    # The agent-facing surrogate never equals the real secret…
    surrogate = vault.store("u1", "dummy", "real-secret-value")
    assert surrogate.startswith("{{vault:dummy:")
    assert "real-secret-value" not in surrogate
    c = _Dummy(user_id="u1", vault=vault, transport=stub,
               credential_name="dummy")
    # …and resolving happens inside _auth_headers, never stored on self.
    headers = c._auth_headers()
    assert headers["Authorization"] == "Bearer real-secret-value"
    # The connector holds no token attribute of its own…
    own = {k: v for k, v in vars(c).items() if k != "vault"}
    assert "real-secret-value" not in repr(own)
    # …it borrows the vault object, which is the ONLY holder.
    assert c.vault is vault
    # Fix-round §C3: the Vault dataclass repr no longer prints _secrets
    # (repr=False), so repr(vault) / repr(connector) cannot leak it
    # either — see test_vault_repr_leaks_no_secret below.


def test_vault_repr_leaks_no_secret(vault, stub):
    """Fix-round §C3 (review D5): repr(vault) / repr(connector) /
    repr(store) must never print a real secret. The W23 Vault dataclass
    used to print _secrets in cleartext; this copy sets repr=False on
    _secrets (recorded divergence — see REPORT.md fix-round §C3)."""
    from connectors.home.pairing import PairingStore
    vault.store("u1", "home_assistant", "SECRET-TOKEN-ABC123")
    assert "SECRET-TOKEN-ABC123" not in repr(vault)
    c = _Dummy(user_id="u1", vault=vault, transport=stub,
               credential_name="home_assistant")
    assert "SECRET-TOKEN-ABC123" not in repr(c)
    store = PairingStore(vault=vault)
    assert "SECRET-TOKEN-ABC123" not in repr(store)


def test_unresolved_surrogate_in_body_or_url_refused(vault, stub):
    """Fix-round §m8: a {{vault:…}} stand-in that was never resolved at
    the boundary must be refused, never sent to the provider as
    literal text — and no transport call is made."""
    c = _Dummy(user_id="u1", vault=vault, transport=stub,
               credential_name="dummy")
    stub.register("POST", "https://example.com/x", 200, {"ok": True})
    resp = c._call("POST", "https://example.com/x",
                   body={"note": "see {{vault:email:3f9c}} here"})
    assert resp.ok is False
    assert "unresolved credential surrogate" in resp.error
    assert stub.calls == []
    resp = c._call("GET", "https://example.com/{{vault:email:3f9c}}")
    assert resp.ok is False
    assert stub.calls == []


def test_401_surfaces_as_expired_credential(vault, stub):
    """Fix-round §m9: a provider 401 is not a generic error — it means
    the credential expired or was revoked and a re-connect is needed
    (no token-refresh flow is built; see gap #2)."""
    c = _Dummy(user_id="u1", vault=vault, transport=stub,
               credential_name="dummy")
    stub.register("GET", "https://example.com/me", 401,
                  {"error": "unauthorized"})
    resp = c._call("GET", "https://example.com/me")
    assert resp.ok is False
    assert resp.provider_status == 401
    assert "401" in resp.error and "re-connect" in resp.error


def test_placeholder_user_ids_rejected(vault, stub):
    """Fix-round §m9: placeholder identities can never be a connector
    user (G3a rejects them too) — they fail closed at construction
    and at every call."""
    for bad in ("unknown", "local", "anonymous", "null", "x" * 129):
        with pytest.raises(IsolationViolation):
            _Dummy(user_id=bad, vault=vault, transport=stub,
                   credential_name="dummy")
    c = _Dummy(user_id="u1", vault=vault, transport=stub,
               credential_name="dummy")
    with pytest.raises(IsolationViolation):
        c._check_user("unknown")


def test_missing_credential_raises(vault, stub):
    c = _Dummy(user_id="u1", vault=vault, transport=stub,
               credential_name="dummy")
    assert c.is_connected() is False
    with pytest.raises(CredentialMissing):
        c._auth_headers()
