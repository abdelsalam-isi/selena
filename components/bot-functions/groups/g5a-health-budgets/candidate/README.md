"""G5a — Function 21 (health/fitness) + Function 22 (budgets/spending/debts).

CANDIDATE ONLY. Hermes-side backend (Selena is frontend/interface only).
No live writes, no deploys, no restarts. Every call is scoped to the
requesting user (§36 isolation, fail closed); agent code sees only
``{{vault:NAME:xxxx}}`` surrogates — real secrets are swapped at the
network boundary after an allow decision (see sentinel/vault.py, a
de-linked copy of the W23 candidate; different inode, same md5).

Layout (mirrors the Hermes tools layout used by the 40-agent program):

    candidate/hermes/tools/health/    Function 21 engine + connectors
    candidate/hermes/tools/finance/  Function 22 engine + connectors
    candidate/hermes/sentinel/vault.py  de-linked vault stand-in copy
    candidate/selena/CONTRACTS.md     Hermes endpoints + Selena intents
                                      (SPEC-ONLY: no HTTP implementation
                                      in this candidate — gap G5a-6)
    tests/                            pytest, stdlib-only, stub transports

Design (researched by meaning, 2026-11-11):
- Health: there is NO server-side Apple Health API. HealthKit is read
  on-device (iOS app, HKHealthStore, per-type permission) and Health
  Connect is read on-device (Android 14+ store / app); the phone/app
  uploads permitted aggregates to the backend. The backend is the source
  of truth: one row per (user, date, metric, source), upsert per day.
  Never sum raw samples — use the platform aggregation APIs (HealthKit
  statistics query / Health Connect ``aggregate``), which dedupe
  overlapping sources (iPhone + Watch recording the same walk). One
  active provider per user, or the same walk is counted twice. Missing
  days are UNKNOWN, not zero; coverage is reported, never inferred.
  Sources: Medium/Aravind Nair 2026 step-sync write-up, Kanopy Labs
  wearable-integration guide, Agnotic HealthKit→FHIR guide,
  OpenWearables HealthKit-to-backend guide.
- Finance: Plaid is the aggregator — one API over 12,000+ institutions.
  Flow: server creates ``link_token`` → user links in Plaid Link (bank
  credentials never touch our code) → ``public_token`` exchanged
  server-side for a long-lived ``access_token`` (a vault credential) →
  product endpoints (Accounts / Transactions / Liabilities /
  Investments). Sandbox is free with fake institutions (``user_good`` /
  ``pass_good``); production needs a Plaid contract. Plaid is read-only:
  it cannot move money, pay a bill or trade. Sources: Plaid quickstart
  docs via itexus/apidog/bitrupt/Nexla guides, 2026.
- Both engines keep finance/health data per user in SQLite, every query
  ``WHERE user_id = ?``; an empty/foreign user_id fails closed.
- The Selena token-quota counter (300,000 / 300,000) is TOKEN usage, not
  money budgeting — the two are never mixed anywhere in this code.
"""
