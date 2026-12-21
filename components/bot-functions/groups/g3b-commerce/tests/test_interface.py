"""Shared-interface conformance tests: vault surrogates, gate, registry, §36."""

import pytest

from conftest import USER_A, USER_B
from hermes.tools.commerce import (BookingTools, CommerceStore,
                                   DenyByDefaultGate, Money, build_registry)
from hermes.tools.commerce.errors import IsolationError, ValidationError
from hermes.tools.commerce.providers import DuffelClient, StripeClient
from hermes.tools.commerce.transport import StubTransport
from hermes.tools.commerce.vault_adapter import is_surrogate, redact


def test_surrogate_to_client_is_refused_fail_closed():
    with pytest.raises(ValidationError):
        DuffelClient(api_key="REDACTED_EXAMPLE")
    with pytest.raises(ValidationError):
        StripeClient(api_key="REDACTED_EXAMPLE")


def test_redact_strips_surrogates_cards_and_bearers():
    text = ("key {{vault:stripe:abcd}} card 4242424242424242 "
            "Bearer sk_live_abcdefg12345")
    out = redact(text)
    assert "{{vault:" not in out
    assert "4242424242424242" not in out
    assert "sk_live_abcdefg12345" not in out


def test_is_surrogate():
    assert is_surrogate("{{vault:duffel:3f9c}}") is True
    assert is_surrogate("duffel_test_abc") is False


def test_store_rejects_unresolvable_identity():
    store = CommerceStore()
    with pytest.raises(IsolationError):
        store.put("unknown", "bookings", "x", {})
    with pytest.raises(IsolationError):
        store.list("local", "bookings")


def test_store_rejects_cross_owner_record():
    store = CommerceStore()
    with pytest.raises(IsolationError):
        store.put(USER_A, "bookings", "x", {"user_id": USER_B})


def test_gate_allows_reads_denies_money_without_approval():
    gate = DenyByDefaultGate()
    assert gate.guard(user_id=USER_A, tool="search_flights",
                      action="search_flights", args={}).allowed is True
    assert gate.guard(user_id=USER_A, tool="book_flight",
                      action="book_flight", args={}).allowed is False
    assert gate.guard(user_id=USER_A, tool="unknown_tool_xyz",
                      action="x", args={}).allowed is False
    assert gate.guard(user_id="unknown", tool="search_flights",
                      action="x", args={}).allowed is False


def test_registry_covers_all_three_functions(bookings, payments, marketplace, tickets):
    reg = build_registry(bookings=bookings, payments=payments,
                         marketplace=marketplace, tickets=tickets)
    names = set(reg)
    for required in ("search_flights", "book_flight", "search_hotels",
                     "book_restaurant", "search_cars", "search_trains",
                     "purchase_product", "cancel_booking",
                     "create_payment", "refund_payment",
                     "create_plan_checkout", "wallet_methods",
                     "create_listing", "make_offer", "decide_offer",
                     "buy_listing", "search_events", "event_details"):
        assert required in names, required
    # Money-moving tools are all SENSITIVE; searches are SAFE.
    assert reg["book_flight"].risk == "sensitive"
    assert reg["create_payment"].risk == "sensitive"
    assert reg["search_flights"].risk == "safe"
    assert reg["search_events"].risk == "safe"


def test_sentinel_gate_adapter_wraps_real_sentinel_shape():
    import sys, os
    sentinel_root = os.path.expanduser(
        "~/workspace/muse-replication-program-20261110/parallel/"
        "sentinel-surfaces/candidate/hermes")
    if not os.path.isdir(sentinel_root):
        # The suite is self-contained (d4): the real-Sentinel check
        # runs only where the W23 candidate tree exists; elsewhere it
        # is skipped, not failed.
        pytest.skip("W23 Sentinel candidate tree not present on this machine")
    sys.path.insert(0, sentinel_root)
    from sentinel.gate import ActionProposal, Sentinel  # noqa: E402
    from hermes.tools.commerce.gate_adapter import SentinelGateAdapter  # noqa: E402
    sentinel = Sentinel()
    adapter = SentinelGateAdapter(
        sentinel,
        proposal_factory=lambda **kw: ActionProposal(
            user_id=kw["user_id"], tool=kw["tool"], action=kw["action"],
            args=kw["args"], destination=kw["destination"]))
    read = adapter.guard(user_id=USER_A, tool="search_flights",
                         action="search_flights", args={})
    money = adapter.guard(user_id=USER_A, tool="book_flight",
                          action="book_flight", args={})
    # Real Sentinel with no quota backend wired: BOTH deny fail-closed
    # (quota check cannot verify the balance — the fail-closed
    # "cannot verify" sentence, d3 — NOT the free hard-block
    # sentence). The conformance property is that the adapter surfaces
    # Sentinel's decision faithfully and never allows a money action on
    # its own.
    assert read.allowed is False
    assert money.allowed is False
    assert read.reason and money.reason
