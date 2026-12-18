# checkout-api-review

A worked sample of my **security and correctness review for payments and fintech APIs**.

The repository has two parts:

1. **`checkout-api`**: a small payments API (TypeScript, Fastify, PostgreSQL) for
   customers, charges, refunds, provider webhooks and merchant balances. It reads like
   ordinary startup code, and it contains the kind of mistakes I find in real payment
   backends.
2. **The review**: a client-style report, a failing test for every finding, and fixes for
   the four issues in scope, each on its own branch so it reads like a pull request.

📄 **Report:** [report/REVIEW.pdf](report/REVIEW.pdf) (10 pages; the Critical findings are on
pages 1–3). The same content is in [REVIEW.md](REVIEW.md).

## Before and after

| ID | Finding | Severity | `v0-before` | `v1-after` |
| --- | --- | --- | --- | --- |
| F-01 | Any merchant can refund another merchant's charge (IDOR) | Critical | ❌ exploitable | ❌ open, one-line fix in report |
| F-02 | Webhook signature not verified, no replay window | Critical | ❌ forged events credit balances | ✅ HMAC + 5-min tolerance ([PR #1](https://github.com/ArifinLabs/checkout-api-review/pull/1)) |
| F-03 | No idempotency on refunds and charges | High | ❌ retries double-refund | ✅ `Idempotency-Key` required ([PR #2](https://github.com/ArifinLabs/checkout-api-review/pull/2)) |
| F-04 | Balance check/debit race, lost updates | High | ❌ concurrent refunds overdraw | ✅ row lock + conditional debit ([PR #3](https://github.com/ArifinLabs/checkout-api-review/pull/3)) |
| F-05 | Duplicate webhook delivery credits twice | High | ❌ | ❌ open, fix in report |
| F-06 | Provider key, webhook secret, DB password logged | High | ❌ | ❌ open, fix in report |
| F-07 | Money handled as floats / numeric strings | Medium | ❌ 1.005 charged as 100¢, stored as 1.01 | ✅ integer cents end to end ([PR #4](https://github.com/ArifinLabs/checkout-api-review/pull/4)) |
| F-08 | Single mutable balance column, no ledger | Medium | ❌ | ❌ open, design in report |

**Tests** (`pnpm test:findings`, 16 tests against a real Postgres):

| | `main` (= `v0-before` code) | `v1-after` |
| --- | --- | --- |
| Findings tests passing | 0 / 16 | 11 / 16 (the remaining 5 belong to the open findings) |
| Functional tests (`pnpm test`) | 12 / 12 | 38 / 38 (adds tests for the new code) |

## Repository layout

| Ref | What it is |
| --- | --- |
| tag `v0-before` | The API as handed over for review |
| `main` | `v0-before` + failing findings tests + report |
| `fix/integer-amounts` | F-07, open as [PR #4](https://github.com/ArifinLabs/checkout-api-review/pull/4) |
| `fix/balance-locking` | F-04, open as [PR #3](https://github.com/ArifinLabs/checkout-api-review/pull/3) |
| `fix/idempotency-keys` | F-03, open as [PR #2](https://github.com/ArifinLabs/checkout-api-review/pull/2) |
| `fix/webhook-signature` | F-02, open as [PR #1](https://github.com/ArifinLabs/checkout-api-review/pull/1) |
| `after-fixes`, tag `v1-after` | `main` with the four fix branches merged |

Each fix is one commit, opened as a pull request against `main` and left unmerged so `main` keeps the
code as reviewed. Locally, `git diff main...fix/idempotency-keys` shows the same diff.

```
src/            API (routes, services, money, idempotency, webhook signature)
provider-mock/  fake payment provider that sends signed webhooks
migrations/     SQL migrations
test/api/       functional tests
test/findings/  one test file per review finding (F01–F08)
report/         REVIEW.pdf
```

## Running the tests

You need Node.js 22 or newer, pnpm and Docker. The tests use
[Testcontainers](https://testcontainers.com/) to start a throwaway `postgres:16-alpine`;
no local database is needed.

```sh
# The code as delivered: functional tests pass, the bugs are invisible to them
git checkout v0-before && pnpm install && pnpm test

# Same code plus the review: every finding has a failing test
git checkout main && pnpm install && pnpm test:findings      # 16 failed

# After the four fixes
git checkout v1-after && pnpm install
pnpm test                                                    # all pass
pnpm test:findings                                           # 11 pass, 5 fail (F-01, F-05, F-06, F-08 are open)
```

`pnpm test:all` runs both suites. `pnpm report` rebuilds the PDF from `REVIEW.md` (needs
Chrome or Edge; set `CHROME_PATH` if it is not found).

## Running the API

```sh
docker compose up --build
```

This starts Postgres, the API on `:3000` and the mock provider on `:4000`. The provider settles
each charge by sending a signed `charge.succeeded` webhook. Two demo merchants are seeded,
with API keys `mk_demo_acme` and `mk_demo_bluebird`.

```sh
curl -X POST localhost:3000/customers -H 'authorization: Bearer mk_demo_acme' \
  -H 'content-type: application/json' -d '{"email":"ada@example.com"}'
```

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/customers` | `{ email, name? }` |
| POST | `/charges` | `{ customer_id, amount }`; amount in dollars. `Idempotency-Key` required at `v1-after` |
| GET | `/charges/:id` | |
| POST | `/refunds` | `{ charge_id, amount }`. `Idempotency-Key` required at `v1-after` |
| GET | `/balance` | |
| POST | `/webhooks/provider` | called by the provider; signed at `v1-after` |

## License

MIT. See [LICENSE](LICENSE). The payment provider is a local mock; no real provider is involved.
