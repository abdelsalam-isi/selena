# G5a — Selena surface contracts (Function 21 + 22)

> **STATUS: SPEC-ONLY (fix round, 2026-11-11).** The endpoints below
> have NO HTTP implementation anywhere in this candidate — no server,
> no routes, no handlers. They are the contract the Hermes endpoint
> layer must implement when it is built; that layer is a named gap
> (G5a-6 in REPORT.md). The candidate engines (health/finance services)
> are the callable surface the endpoints will wrap. Do not treat this
> document as proof that any endpoint works on live Selena.

Selena is frontend/interface ONLY; everything below is a contract for
Hermes endpoints the Selena chat / pages call. No backend logic lives
in the Selena web tree. All endpoints are per-user (§36): the gateway
injects the requesting user's id; a call with a foreign or missing
user id fails closed (HTTP 403, no data).

## Function 21 — Health

| Selena intent (chat) | Hermes endpoint | Notes |
|---|---|---|
| "connect my Apple Health" / "pair my watch" | `POST /v1/health/pairing/start {provider: healthkit\|healthconnect, device_id?}` | Returns pairing instructions for the phone permission sheet. Status stays `pending` until confirmed. |
| (phone reports grant) | `POST /v1/health/pairing/confirm {granted_categories[]}` | Partial grants kept; denied types are UNKNOWN, not zero. |
| "disconnect health" | `POST /v1/health/pairing/revoke` | Stops sync; synced records remain until an explicit delete. |
| "how did I sleep / how many steps last week" | `GET /v1/health/summary?metrics=steps,sleep_total_sec&start=&end=` | Default window: last 7 days. Response always carries `coverage` (`days_with_data/days_in_window` + `missing_days`). Missing days are shown as "no data", never as 0. |
| "prepare for my doctor visit" | `POST /v1/health/visit-review {concern, period_start?, period_end?}` | Returns the one-page markdown summary + `urgent_flags`. Urgent symptoms (chest pain, fainting) surface a "seek timely care first" banner before any history. Never suggests medication changes. |
| "add my lab result" | `POST /v1/health/records {kind, title, value_text, unit, reference_range, source, result_date}` | `kind` in lab/medication/condition/allergy/vital/note/immunization/visit. Values are stored verbatim with source + dates. |

Pairing reality: HealthKit/Health Connect are read on-device; the
phone app uploads aggregates to Hermes. There is no server-side Apple
Health API and no provider login. One active provider per user.

## Function 22 — Budgets / spending / debts

| Selena intent (chat) | Hermes endpoint | Notes |
|---|---|---|
| "link my bank" | `POST /v1/finance/link-token` → Plaid Link in the client → `POST /v1/finance/link-exchange {public_token}` | Bank credentials are typed into Plaid Link only. The access token is stored in the Sentinel vault; the response returns only `item_id` + `vault_name`. |
| "how much did I spend on groceries in October" | `GET /v1/finance/report?period=YYYY-MM` | Per-category spend vs budget, income, pending (separate, not counted), transfers excluded. Multi-currency is reported per currency, never merged. |
| "set a 200 budget for dining" | `POST /v1/finance/budgets {period, category, limit, currency}` | Monthly budgets per category. |
| "can I pay my bills on time" | `POST /v1/finance/cash-check {period, bills[]}` | Per-due-date check against available balances; a bill due on the 3rd cannot wait for payday on the 15th. |
| "which debt should I pay first" | `POST /v1/finance/debts/compare {extra_per_month}` | Avalanche vs snowball arithmetic (months, total interest, payoff order). No advice to borrow/refinance/move money. |
| "upload my bank statement" | `POST /v1/finance/import-csv {account_id, csv_text}` | No-link fallback; unparseable rows are reported, never guessed; re-import dedupes. |
| "what bills repeat every month" | `GET /v1/finance/recurring?item_id=` | Only `is_active` streams confirmed by a recent transaction count as current bills. |

Plaid is read-only: it cannot move money, pay a bill or trade.
Balances are Plaid's last reported figures, not live. The Selena
token-quota counter (300,000 / 300,000) is TOKEN usage, not money
budgeting — the two are never mixed; no endpoint here reads the quota.

## Error contract (both functions)

- `400` — bad input (unknown provider/metric/category, bad dates).
- `403` — user mismatch / no active pairing / no linked institution
  (fail closed; no data in the body).
- `502` — provider (Plaid / phone sync) unavailable or stale; the body
  names which coverage is missing and never presents a partial total
  as complete.
