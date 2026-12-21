# G3a — Connector framework + connected services (function 13)

**Candidate only. NOT live. No deploys, no live writes, no restarts.**

Selena function 13 ("Connected services") was MISSING: no Selena-side
connector for Gmail / Calendar / GitHub existed. This group builds the
Hermes connector framework and the first three connectors, plus the
per-user OAuth connect flow and the Selena-side contract.

## What is here

- `INTERFACE.md` — the shared connector interface other groups build
  against (package layout, BaseConnector contract, §36 rules, Sentinel
  wiring, research basis). Read this first.
- `candidate/hermes/tools/connectors/` — the framework + 3 connectors:
  `base.py` (context, BaseConnector, Google/GitHub auth mixins),
  `http.py` (stdlib transport + stub), `errors.py` (stable error codes),
  `guard.py` (write guard: scoped grants, ALWAYS_ASK writes),
  `oauth.py` (ConnectFlow: start/finish/list/revoke, PKCE for Google),
  `gmail.py`, `calendar.py`, `github.py`, `registry.py` (14 tool
  definitions + `dispatch()`).
- `candidate/hermes/sentinel/vault.py` — W23 vault, verbatim de-linked
  copy (md5 `e9b99161f3cd7f14a3aa6d175f05c673`, different inode).
- `candidate/selena/CONTRACT.md` + `src/lib/selena/connectors.ts` —
  endpoint + UI contract (SPEC only) and a thin TS client. The
  endpoints themselves are NOT built here.
- `tests/test_g3a_connectors.py` — 46 pytest tests, stub-only
  (32 at first build; 13 added in the 2026-11-11 fix round, REPORT §8).
- `REPORT.md` — build report, test results, named gaps.

## Run the tests

```sh
./tests/run_tests.sh        # python3 -m pytest tests/ -q
```

## Design in one paragraph

One connector instance = one user (`ConnectorContext.user_id`, validated
fail-closed). Credentials live only in the Sentinel vault as
`{{vault:NAME:xxxx}}` surrogates; the real value is resolved at the
network boundary after the guard allows the call. Reads need a
connection; writes (send / create / delete) need a scoped grant or a
user approval — otherwise denied with an `approval_id`. Providers are
spoken to as raw REST over stdlib urllib (no new dependency); tests
prove our logic against `StubTransport`. Live-provider proof is a named
gap, not claimed.
