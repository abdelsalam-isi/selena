"""G5a tests — Function 21 (health) + Function 22 (budgets).

Stdlib-only, pytest. Everything runs against StubTransport / in-memory
SQLite (temp files); no network, no phone, no Plaid credentials, no
live services. Tests prove OUR logic: §36 scoping, pairing rules,
aggregate-only trends with UNKNOWN missing days, visit-review safety
rules, Plaid link flow shape, transfer exclusion, cash-check dates,
avalanche-vs-snowball arithmetic, CSV import dedup.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "candidate" / "hermes"))

import pytest

from tools.health.service import HealthService
from tools.health.store import HealthStore
from tools.health.providers import StubTransport
from tools.health.trends import summarize_metric
from tools.finance.service import FinanceService
from tools.finance.store import FinanceStore
from tools.finance.plaid_connector import StubTransport as PlaidStub
from sentinel.vault import Vault


@pytest.fixture()
def hstore(tmp_path):
    s = HealthStore(tmp_path / "health.db")
    yield s
    s.close()


@pytest.fixture()
def fstore(tmp_path):
    s = FinanceStore(tmp_path / "finance.db")
    yield s
    s.close()


@pytest.fixture()
def health(hstore):
    return HealthService(hstore, transport=StubTransport())


@pytest.fixture()
def finance(fstore):
    return FinanceService(fstore, plaid_client_id="{{vault:plaid_client_id:aaaa}}",
                          plaid_secret="REDACTED_EXAMPLE",
                          plaid_environment="sandbox",
                          transport=PlaidStub())


# ---- §36 isolation -------------------------------------------------------
def test_empty_user_fails_closed_health(hstore):
    with pytest.raises(ValueError):
        hstore.daily_metrics("", "2026-11-01", "2026-11-07")


def test_empty_user_fails_closed_finance(fstore):
    with pytest.raises(ValueError):
        fstore.accounts("")


def test_health_rows_are_per_user(hstore):
    hstore.upsert_daily_metric("u1", "2026-11-01", "steps", 8000, "count", "healthkit", None, "2026-11-01T00:00:00Z")
    hstore.upsert_daily_metric("u2", "2026-11-01", "steps", 100, "count", "healthkit", None, "2026-11-01T00:00:00Z")
    assert [r["value"] for r in hstore.daily_metrics("u1", "2026-11-01", "2026-11-07", "steps")] == [8000.0]
    assert [r["value"] for r in hstore.daily_metrics("u2", "2026-11-01", "2026-11-07", "steps")] == [100.0]


def test_finance_rows_are_per_user(fstore):
    fstore.upsert_account("u1", "a1", "i1", "Checking", "depository", "checking", "1234", "USD", 100, 100, None)
    assert fstore.accounts("u2") == []


# ---- Function 21: pairing -------------------------------------------------
def test_pairing_start_pending_with_instructions(health):
    r = health.start_pairing("u1", "healthkit", device_id="iphone-1")
    assert r["status"] == "pending"
    assert "iPhone" in r["instructions"] or "Health" in r["instructions"]
    assert r["provider"] == "healthkit"


def test_pairing_unknown_provider_rejected(health):
    with pytest.raises(ValueError):
        health.start_pairing("u1", "fitbit")


def test_pairing_partial_grant_kept(health):
    health.start_pairing("u1", "healthconnect")
    r = health.confirm_pairing("u1", ["steps", "sleep"])
    assert r["status"] == "active"
    assert r["granted_categories"] == ["steps", "sleep"]
    assert "heart_rate" in r["denied_or_unknown_categories"]


def test_pairing_confirm_without_start_rejected(health):
    with pytest.raises(ValueError):
        health.confirm_pairing("u9", ["steps"])


def test_revoke_keeps_records(health, hstore):
    health.start_pairing("u1", "healthkit")
    health.confirm_pairing("u1", ["steps"])
    hstore.upsert_daily_metric("u1", "2026-11-01", "steps", 5000, "count", "healthkit", None, "2026-11-01T00:00:00Z")
    r = health.revoke_pairing("u1")
    assert r["status"] == "revoked"
    assert hstore.daily_metrics("u1", "2026-11-01", "2026-11-07", "steps")  # records remain


def test_one_active_provider_replaced(health):
    health.start_pairing("u1", "healthkit")
    health.confirm_pairing("u1", ["steps"])
    r = health.start_pairing("u1", "healthconnect")
    assert r["replaces_active_provider"] is True


def test_sync_requires_active_pairing(health):
    with pytest.raises(ValueError):
        health.sync_metrics("u1", "2026-11-01", "2026-11-07", ["steps"])


# ---- Function 21: trends ---------------------------------------------------
def test_missing_days_are_unknown_not_zero(hstore):
    hstore.upsert_daily_metric("u1", "2026-11-01", "steps", 8000, "count", "healthkit", None, "x")
    hstore.upsert_daily_metric("u1", "2026-11-03", "steps", 9000, "count", "healthkit", None, "x")
    rows = hstore.daily_metrics("u1", "2026-11-01", "2026-11-07", "steps")
    s = summarize_metric(rows, "2026-11-01", "2026-11-07", "steps")
    assert s["coverage"] == "2/7"
    assert s["missing_days"] == ["2026-11-02", "2026-11-04", "2026-11-05",
                                 "2026-11-06", "2026-11-07"]
    assert s["average"] == 8500.0
    assert s["latest"] == 9000.0


def test_multi_source_day_not_summed(hstore):
    hstore.upsert_daily_metric("u1", "2026-11-01", "steps", 8000, "count", "healthkit", None, "x")
    hstore.upsert_daily_metric("u1", "2026-11-01", "steps", 8000, "count", "watch", None, "x")
    rows = hstore.daily_metrics("u1", "2026-11-01", "2026-11-01", "steps")
    s = summarize_metric(rows, "2026-11-01", "2026-11-01", "steps")
    assert s["multi_source_days"] == ["2026-11-01"]
    assert s["average"] == 8000.0  # one source wins; never 16000


def test_upsert_per_day_overwrites(hstore):
    hstore.upsert_daily_metric("u1", "2026-11-01", "steps", 8000, "count", "healthkit", None, "x")
    hstore.upsert_daily_metric("u1", "2026-11-01", "steps", 8100, "count", "healthkit", None, "y")
    rows = hstore.daily_metrics("u1", "2026-11-01", "2026-11-01", "steps")
    assert len(rows) == 1 and rows[0]["value"] == 8100.0


def test_high_bp_flagged_not_diagnosed(hstore):
    hstore.upsert_daily_metric("u1", "2026-11-01", "systolic_mmhg", 185, "mmHg", "healthkit", None, "x")
    rows = hstore.daily_metrics("u1", "2026-11-01", "2026-11-01", "systolic_mmhg")
    s = summarize_metric(rows, "2026-11-01", "2026-11-01", "systolic_mmhg")
    assert s["flags"] and "clinician" in s["flags"][0]
    assert "diagnos" not in " ".join(s["flags"]).lower().replace("do not diagnose", "")


def test_weekly_summary_defaults_7_days(health, hstore):
    health.start_pairing("u1", "healthkit")
    health.confirm_pairing("u1", ["steps"])
    s = health.weekly_summary("u1", "2026-11-01", "2026-11-07", metrics=("steps",))
    assert s["metrics"]["steps"]["coverage"] == "0/7"
    assert "do not diagnose" in s["coverage_note"]


def test_sync_metrics_stores_aggregates(health):
    data = {"metrics": {"coverage": {"complete": True}, "records": [
        {"date": "2026-11-01", "steps": 7000, "source": "healthkit"},
        {"date": "2026-11-02", "steps": 7500, "source": "healthkit"},
    ]}}
    svc = HealthService(health.store, transport=StubTransport(data))
    svc.start_pairing("u1", "healthkit")
    svc.confirm_pairing("u1", ["steps"])
    r = svc.sync_metrics("u1", "2026-11-01", "2026-11-02", ["steps"])
    assert r["stored"] == 2
    assert health.store.daily_metrics("u1", "2026-11-01", "2026-11-02", "steps")[0]["value"] == 7000.0


def test_sync_incomplete_coverage_warns(health):
    data = {"metrics": {"coverage": {"complete": False, "warning": "gap"}, "records": []}}
    svc = HealthService(health.store, transport=StubTransport(data))
    svc.start_pairing("u1", "healthkit")
    svc.confirm_pairing("u1", ["steps"])
    r = svc.sync_metrics("u1", "2026-11-01", "2026-11-07", ["steps"])
    assert r["coverage_warning"] and "UNKNOWN" in r["coverage_warning"]


def test_unknown_metric_rejected(health):
    health.start_pairing("u1", "healthkit")
    health.confirm_pairing("u1", ["steps"])
    with pytest.raises(Exception):
        health.sync_metrics("u1", "2026-11-01", "2026-11-07", ["telepathy"])


# ---- Function 21: visit review ---------------------------------------------
def test_visit_summary_labels_provenance_and_gaps(health):
    health.add_record("u1", "r1", "condition", "diabetes", source="patient portal",
                      result_date="2025-01-10")
    health.add_record("u1", "r2", "lab", "HbA1c", source="lab report",
                      value_text="7.1", unit="%", reference_range="4.0-5.6",
                      result_date="2024-01-05")
    out = health.visit_summary("u1", "feeling tired lately")
    assert "[record]" in out["markdown"]
    assert "[interpretation" in out["markdown"]
    assert "over a year ago" in out["markdown"]  # stale HbA1c flagged
    # No medication advice: the exact sentence must be present, and no
    # start/stop-taking language anywhere (no vacuous `or True` guard).
    assert "No medication change is suggested here" in out["markdown"]
    assert "stop taking" not in out["markdown"].lower()
    assert "start taking" not in out["markdown"].lower()


def test_visit_summary_urgent_first(health):
    out = health.visit_summary("u1", "I had chest pain this morning")
    assert out["urgent_flags"] == ["Chest pain"]
    assert out["markdown"].index("Seek timely care first") < out["markdown"].index("Current concern")


def test_visit_summary_missing_test_is_not_normal(health):
    out = health.visit_summary("u1", "routine checkup")
    assert "not a normal result" in out["markdown"]


def test_visit_summary_requires_concern(health):
    with pytest.raises(ValueError):
        health.visit_summary("u1", "   ")


# ---- Function 22: Plaid -----------------------------------------------------
def test_plaid_link_token_flow(finance):
    tok = finance.create_link_token("u1")
    assert tok["link_token"].startswith("link-sandbox-stub")


def test_plaid_sandbox_link_records_vault_name_not_token(finance):
    r = finance.link_item_sandbox("u1")
    assert r["item_id"] == "stub-item-1"
    assert r["vault_name"] == "plaid_stub-item-1"
    assert "access-sandbox-stub-token" not in str(r)
    items = finance.linked_items("u1")
    assert items[0]["item_id"] == "stub-item-1"


def test_plaid_requires_config():
    svc = FinanceService(FinanceStore(":memory:"), plaid_client_id=None, plaid_secret=None)
    with pytest.raises(ValueError):
        svc.create_link_token("u1")


def test_plaid_sandbox_helper_rejected_outside_sandbox(fstore):
    svc = FinanceService(fstore, plaid_client_id="x", plaid_secret="y",
                         plaid_environment="production", transport=PlaidStub())
    with pytest.raises(ValueError):
        svc.link_item_sandbox("u1")


def test_sync_accounts_stores_mask_only(finance):
    data = {"accounts": {"accounts": [{
        "account_id": "acc1", "name": "Checking", "type": "depository",
        "subtype": "checking", "mask": "1234",
        "balances": {"iso_currency_code": "USD", "available": 500.0, "current": 520.0, "limit": None}}]}}
    svc = FinanceService(finance.store, plaid_client_id="x", plaid_secret="y",
                         plaid_environment="sandbox", transport=PlaidStub(data))
    svc.link_item_sandbox("u1")
    r = svc.sync_accounts("u1", "stub-item-1")
    assert r["accounts"] == 1
    acct = finance.store.accounts("u1")[0]
    assert acct["mask"] == "1234" and acct["available"] == 500.0


def test_sync_transactions_sign_convention(finance):
    data = {"transactions": {"accounts": [], "total_transactions": 2, "transactions": [
        {"transaction_id": "t1", "account_id": "acc1", "date": "2026-11-02",
         "name": "GROCERY STORE", "amount": 42.5, "iso_currency_code": "USD",
         "merchant_name": "Grocery", "personal_finance_category": {"primary": "FOOD_AND_DRINK"},
         "pending": False, "authorized_date": None},
        {"transaction_id": "t2", "account_id": "acc1", "date": "2026-11-02",
         "name": "PAYROLL", "amount": -1500.0, "iso_currency_code": "USD",
         "merchant_name": None, "personal_finance_category": {"primary": "INCOME"},
         "pending": False, "authorized_date": None},
    ]}}
    svc = FinanceService(finance.store, plaid_client_id="x", plaid_secret="y",
                         plaid_environment="sandbox", transport=PlaidStub(data))
    svc.link_item_sandbox("u1")
    r = svc.sync_transactions("u1", "stub-item-1", "2026-11-01", "2026-11-30")
    assert r["stored"] == 2
    txns = finance.store.transactions("u1", "2026-11-01", "2026-11-30")
    assert txns[0]["amount"] == 42.5   # outflow positive
    assert txns[1]["amount"] == -1500.0  # inflow negative


# ---- Function 22: budgets ---------------------------------------------------
def _seed_spending(fstore, user="u1"):
    # Groceries 120 + dining 80 posted; 50 pending (not counted);
    # 200 transfer out + 200 transfer in (excluded).
    rows = [
        ("t1", "a1", "2026-11-03", "GROCERY", 120.0, "FOOD_AND_DRINK", False),
        ("t2", "a1", "2026-11-05", "RESTAURANT", 80.0, "FOOD_AND_DRINK", False),
        ("t3", "a1", "2026-11-06", "PENDING SHOP", 50.0, "SHOPPING", True),
        ("t4", "a1", "2026-11-07", "TRANSFER TO SAVINGS", 200.0, None, False),
        ("t5", "a2", "2026-11-07", "TRANSFER FROM CHECKING", -200.0, None, False),
        ("t6", "a1", "2026-11-08", "PAYROLL", -2000.0, "INCOME", False),
    ]
    for tid, acc, d, name, amt, cat, pend in rows:
        fstore.upsert_transaction(user, tid, acc, "i1", d, name, amt,
                                  currency="USD", category=cat, pending=pend)


def test_month_report_excludes_transfers_and_pending(fstore, finance):
    _seed_spending(fstore)
    finance.set_budget("u1", "2026-11", "FOOD_AND_DRINK", 150.0, "USD")
    rep = finance.month_report("u1", "2026-11")
    assert rep["total_spent"]["USD"] == 200.0
    assert rep["income"]["USD"] == 2000.0
    assert rep["pending_count"] == 1 and rep["pending_total"]["USD"] == 50.0
    assert rep["transfers_excluded_count"] == 2
    food = rep["spending_by_category"]["FOOD_AND_DRINK"]["USD"]
    assert food["spent"] == 200.0 and food["limit"] == 150.0
    assert food["over"] is True and food["remaining"] == -50.0


def test_cash_check_due_date_matters(fstore, finance):
    fstore.upsert_account("u1", "a1", "i1", "Checking", "depository", "checking",
                          "1234", "USD", 300.0, 300.0, None)
    out = finance.cash_check("u1", "2026-11", [
        {"name": "Rent", "amount": 250.0, "due_date": "2026-11-03", "currency": "USD"},
        {"name": "Electric", "amount": 100.0, "due_date": "2026-11-05", "currency": "USD"},
    ])
    assert out["bills"][0]["payable"] is True
    assert out["bills"][1]["payable"] is False  # 300-250=50 < 100 on the 5th
    assert len(out["shortfall"]) == 1


def test_recurring_only_active_and_confirmed(finance):
    payload = {"outflow_streams": [
        {"description": "Streaming", "is_active": True,
         "last_amount": {"amount": 12.0, "iso_currency_code": "USD"},
         "average_amount": {"amount": 12.0, "iso_currency_code": "USD"},
         "frequency": "MONTHLY", "last_date": "2026-11-01"},
        {"description": "Old gym", "is_active": False,
         "last_amount": {"amount": 30.0, "iso_currency_code": "USD"},
         "frequency": "MONTHLY", "last_date": "2025-01-01"},
    ]}
    recent = [{"posted_date": "2026-11-01", "amount": 12.0}]
    from tools.finance.budget_engine import recurring_bills as rb
    bills = rb(payload, recent)
    assert len(bills) == 1 and bills[0]["name"] == "Streaming"
    assert bills[0]["confirmed_by_transaction"] is True


def test_csv_import_and_dedup(finance):
    csv_text = ("Date,Description,Amount\n"
                "2026-11-02,GROCERY STORE,42.50\n"
                "2026-11-03,COFFEE,-3.00\n"
                "bad-date,BROKEN,10.00\n")
    r1 = finance.import_csv("u1", "a1", "manual", csv_text)
    assert r1["parsed"] == 2 and len(r1["errors"]) == 1
    r2 = finance.import_csv("u1", "a1", "manual", csv_text)
    assert r2["stored"] == 2  # re-import upserts, no duplicates
    assert len(finance.store.transactions("u1", "2026-11-01", "2026-11-30")) == 2


def test_payoff_avalanche_cheaper_than_snowball(finance, fstore):
    fstore.upsert_debt("u1", "d1", "Card A", "credit", 1000.0, apr=24.0, min_payment=25.0)
    fstore.upsert_debt("u1", "d2", "Card B", "credit", 500.0, apr=10.0, min_payment=25.0)
    out = finance.payoff_comparison("u1", 100.0)
    assert out["avalanche_highest_apr_first"]["done"] is True
    assert out["snowball_smallest_balance_first"]["done"] is True
    assert out["cheapest_by_interest"] == "avalanche"
    assert out["avalanche_highest_apr_first"]["total_interest"] <= \
        out["snowball_smallest_balance_first"]["total_interest"]
    assert out["avalanche_highest_apr_first"]["payoff_order"][0] == "Card A"
    assert out["snowball_smallest_balance_first"]["payoff_order"][0] == "Card B"


# ---- Reference CLI transport (fake health-cli binary) ----------------------
def test_cli_transport_parses_real_shaped_output(tmp_path):
    import json, stat
    from tools.health.providers import HealthCliTransport, HealthProvider
    script = tmp_path / "health-cli"
    script.write_text(
        '#!/bin/sh\n'
        'echo \'{"coverage": {"complete": true}, "records": '
        '[{"date": "2026-11-01", "steps": 7000, "source": "healthkit"}]}\'\n')
    script.chmod(stat.S_IRWXU)
    transport = HealthCliTransport(cli=str(script))
    provider = HealthProvider(provider="healthkit", user_id="u1", transport=transport)
    payload = provider.metrics("2026-11-01", "2026-11-01", ["steps"])
    assert payload["records"][0]["steps"] == 7000
    assert payload["coverage"]["complete"] is True


def test_cli_transport_missing_binary_fails_closed(tmp_path):
    from tools.health.providers import HealthCliTransport, HealthProvider, HealthProviderError
    transport = HealthCliTransport(cli=str(tmp_path / "no-such-cli"))
    provider = HealthProvider(provider="healthkit", user_id="u1", transport=transport)
    with pytest.raises(HealthProviderError):
        provider.status()


# ---- Fix round (REVIEW.md C1–C3, D4–D10) ---------------------------------

# C1/D1: provider-named fields must be stored, not silently dropped.
def test_sync_metrics_stores_provider_named_fields(health):
    data = {"metrics": {"coverage": {"complete": True}, "records": [
        {"date": "2026-11-01", "steps_count": 7000, "source": "healthkit"},
        {"date": "2026-11-02", "steps_count": 7500, "source": "healthkit"},
    ]}}
    svc = HealthService(health.store, transport=StubTransport(data))
    svc.start_pairing("u1", "healthkit")
    svc.confirm_pairing("u1", ["steps"])
    r = svc.sync_metrics("u1", "2026-11-01", "2026-11-02", ["steps"])
    assert r["stored"] == 2  # was 0 before the fix (provider names dropped)
    rows = health.store.daily_metrics("u1", "2026-11-01", "2026-11-02", "steps")
    assert [row["value"] for row in rows] == [7000.0, 7500.0]


# C2/D2: the exchanged access token must land in the vault at link time.
def test_sandbox_link_stores_token_in_vault_roundtrip(fstore):
    vault = Vault()
    svc = FinanceService(fstore, plaid_client_id="x", plaid_secret="y",
                         plaid_environment="sandbox", transport=PlaidStub(),
                         vault=vault)
    r = svc.link_item_sandbox("u1")
    assert r["vault_name"] == "plaid_stub-item-1"
    assert "access-sandbox-stub-token" not in str(r)  # token never returned
    # The vault name must fit the vault's surrogate grammar
    # ([A-Za-z0-9_.-]+, no colon) or resolve/redact cannot parse it.
    import re
    assert re.fullmatch(r"[A-Za-z0-9_.-]+", r["vault_name"])
    assert r["vault_surrogate"] not in vault.redact(
        f"linked {r['vault_surrogate']}")  # surrogate is redacted from logs
    assert vault.has("u1", "plaid_stub-item-1")
    assert vault.resolve("u1", r["vault_surrogate"]) == "access-sandbox-stub-token"
    assert vault.resolve("u2", r["vault_surrogate"]) is None  # per-user bound
    # The link -> sync chain now authenticates through the vault-stored token.
    out = svc.sync_accounts("u1", "stub-item-1")
    assert out["accounts"] == 0


def test_link_exchange_stores_token_in_vault(fstore):
    # Production Link flow (create_link_token -> Link -> exchange).
    vault = Vault()
    svc = FinanceService(fstore, plaid_client_id="x", plaid_secret="y",
                         plaid_environment="production", transport=PlaidStub(),
                         vault=vault)
    r = svc.link_exchange("u1", "public-sandbox-stub-token", "Test Bank")
    assert r["vault_name"] == "plaid_stub-item-1"
    assert vault.resolve("u1", r["vault_surrogate"]) == "access-sandbox-stub-token"
    assert "access-sandbox-stub-token" not in str(r)


def test_injected_resolver_takes_precedence_over_vault(fstore):
    vault = Vault()
    seen = []

    def resolver(uid, name):
        seen.append((uid, name))
        return "injected-token"

    svc = FinanceService(fstore, plaid_client_id="x", plaid_secret="y",
                         plaid_environment="sandbox", transport=PlaidStub(),
                         vault=vault, resolve_access_token=resolver)
    svc.link_item_sandbox("u1")
    svc.sync_accounts("u1", "stub-item-1")
    assert seen == [("u1", "plaid_stub-item-1")]
    assert vault.has("u1", "plaid_stub-item-1")  # link still stored it


def test_sync_without_vault_token_fails_closed(fstore):
    # An item recorded without a vault entry (e.g. pre-fix rows) must
    # refuse, never silently fall back to the vault NAME as a token.
    svc = FinanceService(fstore, plaid_client_id="x", plaid_secret="y",
                         plaid_environment="sandbox", transport=PlaidStub())
    svc.store.upsert_item("u1", "legacy-item", "Old Bank", "plaid_legacy-item",
                          "sandbox", "2026-11-01T00:00:00Z")
    with pytest.raises(ValueError):
        svc.sync_accounts("u1", "legacy-item")


# C3/D3: active-but-unconfirmed streams are excluded, not returned.
def test_recurring_excludes_unconfirmed_active(finance):
    from tools.finance.budget_engine import recurring_bills as rb
    payload = {"outflow_streams": [
        {"description": "Streaming", "is_active": True,
         "last_amount": {"amount": 12.0, "iso_currency_code": "USD"},
         "frequency": "MONTHLY", "last_date": "2026-11-01"},
        {"description": "Gym", "is_active": True,
         "last_amount": {"amount": 30.0, "iso_currency_code": "USD"},
         "frequency": "MONTHLY", "last_date": "2026-11-01"},
    ]}
    recent = [{"posted_date": "2026-11-01", "amount": 12.0}]
    bills = rb(payload, recent)
    assert [b["name"] for b in bills] == ["Streaming"]
    assert bills[0]["confirmed_by_transaction"] is True


# D4: same category can hold a budget in more than one currency.
def test_budget_per_currency_same_category(fstore, finance):
    finance.set_budget("u1", "2026-11", "SHOPPING", 80.0, "USD")
    finance.set_budget("u1", "2026-11", "SHOPPING", 40.0, "EUR")
    budgets = {(b["category"], b["currency"]): b["limit_amt"]
               for b in fstore.budgets("u1", "2026-11")}
    assert budgets[("SHOPPING", "USD")] == 80.0
    assert budgets[("SHOPPING", "EUR")] == 40.0  # was overwritten to None before
    rep = finance.month_report("u1", "2026-11")
    shop = rep["spending_by_category"]["SHOPPING"]
    assert shop["USD"]["limit"] == 80.0
    assert shop["EUR"]["limit"] == 40.0


# D9: a budget in a currency with no spending still appears in the report.
def test_budget_currency_without_spending_still_reported(fstore, finance):
    _seed_spending(fstore)  # USD spending only
    finance.set_budget("u1", "2026-11", "TRAVEL", 300.0, "EUR")
    rep = finance.month_report("u1", "2026-11")
    assert "EUR" in rep["currencies"]
    travel = rep["spending_by_category"]["TRAVEL"]["EUR"]
    assert travel["limit"] == 300.0 and travel["spent"] == 0.0


# D5: starting a replacement must not kill the active pairing.
def test_replacement_pairing_keeps_active_until_confirmed(health):
    health.start_pairing("u1", "healthkit")
    health.confirm_pairing("u1", ["steps"])
    r = health.start_pairing("u1", "healthconnect")
    assert r["replaces_active_provider"] is True
    status = health.pairing_status("u1")
    assert status["status"] == "active" and status["provider"] == "healthkit"
    assert status["pending_replacement"]["provider"] == "healthconnect"
    # Sync still works on the old active pairing (was refused before).
    out = health.sync_metrics("u1", "2026-11-01", "2026-11-07", ["steps"])
    assert out["stored"] == 0
    # Only confirmation switches the provider over.
    confirmed = health.confirm_pairing("u1", ["steps"])
    assert confirmed["provider"] == "healthconnect"
    assert confirmed["status"] == "active"
    assert health.pairing_status("u1")["pending_replacement"] is None


# D8: the two gap types that had no asserting test.
def test_visit_summary_meds_without_condition_gap(health):
    health.add_record("u1", "m1", "medication", "Metformin",
                      source="patient portal", result_date="2026-01-10")
    out = health.visit_summary("u1", "routine checkup")
    assert any("without a linked condition" in q for q in out["gap_questions"])


def test_visit_summary_condition_without_monitoring_test_gap(health):
    health.add_record("u1", "c1", "condition", "hypertension",
                      source="patient portal", result_date="2026-01-10")
    out = health.visit_summary("u1", "routine checkup")
    assert any("hypertension" in q and "blood pressure" in q
               for q in out["gap_questions"])


# D7: paid_off_month is filled per debt (None only if never paid off).
def test_payoff_per_debt_paid_off_month(finance, fstore):
    fstore.upsert_debt("u1", "d1", "Card A", "credit", 1000.0, apr=24.0, min_payment=25.0)
    fstore.upsert_debt("u1", "d2", "Card B", "credit", 500.0, apr=10.0, min_payment=25.0)
    out = finance.payoff_comparison("u1", 100.0)
    av = {d["name"]: d["paid_off_month"]
          for d in out["avalanche_highest_apr_first"]["per_debt"]}
    sn = {d["name"]: d["paid_off_month"]
          for d in out["snowball_smallest_balance_first"]["per_debt"]}
    assert av["Card A"] is not None and av["Card B"] is not None
    assert av["Card A"] < av["Card B"]  # avalanche pays A first
    assert sn["Card B"] < sn["Card A"]  # snowball pays B first
    assert out["avalanche_highest_apr_first"]["payoff_order"][0] == "Card A"


# D10b: explicit, approval-gated delete (revoke never deletes).
def test_health_delete_requires_explicit_confirm(health, hstore):
    health.start_pairing("u1", "healthkit")
    health.confirm_pairing("u1", ["steps"])
    hstore.upsert_daily_metric("u1", "2026-11-01", "steps", 5000, "count",
                               "healthkit", None, "x")
    with pytest.raises(ValueError):
        health.delete_user_data("u1")
    with pytest.raises(ValueError):
        health.delete_user_data("u1", confirm=False)
    assert hstore.daily_metrics("u1", "2026-11-01", "2026-11-07", "steps")
    out = health.delete_user_data("u1", confirm=True)
    assert out["deleted"]["daily_metrics"] == 1
    assert hstore.daily_metrics("u1", "2026-11-01", "2026-11-07", "steps") == []
    assert health.pairing_status("u1")["paired"] is False


def test_health_delete_scoped_to_one_user(health, hstore):
    hstore.upsert_daily_metric("u1", "2026-11-01", "steps", 5000, "count",
                               "healthkit", None, "x")
    hstore.upsert_daily_metric("u2", "2026-11-01", "steps", 100, "count",
                               "healthkit", None, "x")
    health.delete_user_data("u1", confirm=True)
    assert hstore.daily_metrics("u2", "2026-11-01", "2026-11-07", "steps")


def test_daily_metrics_metric_filter_multi_metric(hstore):
    # Fix round 2, ND1/C4: the metric filter must actually filter.
    # Regression: "AND metric=?" appended AFTER ORDER BY was parsed as
    # part of the ORDER BY expression, so metric="steps" returned every
    # metric in the window (valid SQL, no error). Steps exist only on
    # 11-01; heart-rate on 11-01 and 11-02.
    hstore.upsert_daily_metric("u1", "2026-11-01", "steps", 7000, "count",
                               "healthkit", None, "2026-11-01T00:00:00Z")
    hstore.upsert_daily_metric("u1", "2026-11-01", "heart_rate_avg_bpm", 62,
                               "bpm", "healthkit", None, "2026-11-01T00:00:00Z")
    hstore.upsert_daily_metric("u1", "2026-11-02", "heart_rate_avg_bpm", 64,
                               "bpm", "healthkit", None, "2026-11-02T00:00:00Z")
    steps = hstore.daily_metrics("u1", "2026-11-01", "2026-11-02", "steps")
    assert [r["metric"] for r in steps] == ["steps"]
    assert [r["value"] for r in steps] == [7000.0]
    hr = hstore.daily_metrics("u1", "2026-11-01", "2026-11-02",
                              "heart_rate_avg_bpm")
    assert [r["metric"] for r in hr] == ["heart_rate_avg_bpm",
                                         "heart_rate_avg_bpm"]
    assert [r["value"] for r in hr] == [62.0, 64.0]
    # Unfiltered query still returns everything.
    assert len(hstore.daily_metrics("u1", "2026-11-01", "2026-11-02")) == 3
    # metric_dates (which delegates to daily_metrics) must match.
    assert hstore.metric_dates("u1", "2026-11-01", "2026-11-02",
                               "steps") == ["2026-11-01"]
    assert hstore.metric_dates("u1", "2026-11-01", "2026-11-02",
                               "heart_rate_avg_bpm") == ["2026-11-01",
                                                         "2026-11-02"]


def test_finance_delete_requires_explicit_confirm(finance, fstore):
    fstore.upsert_account("u1", "a1", "i1", "Checking", "depository",
                          "checking", "1234", "USD", 100, 100, None)
    finance.set_budget("u1", "2026-11", "FOOD_AND_DRINK", 150.0, "USD")
    with pytest.raises(ValueError):
        finance.delete_user_data("u1")
    with pytest.raises(ValueError):
        finance.delete_user_data("u1", confirm=False)
    assert fstore.accounts("u1")
    out = finance.delete_user_data("u1", confirm=True)
    assert out["deleted"]["accounts"] == 1
    assert out["deleted"]["budgets"] == 1
    assert fstore.accounts("u1") == []
    assert fstore.budgets("u1", "2026-11") == []
