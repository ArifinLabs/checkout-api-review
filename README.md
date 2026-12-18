# checkout-api

Payments API for merchant checkouts: customers, charges, refunds, provider
webhooks and merchant balances. Fastify + PostgreSQL.

## Run locally

```sh
docker compose up --build
```

This starts Postgres, the API on `:3000` and a mock payment provider on `:4000`
that settles charges by sending `charge.succeeded` webhooks. Two demo merchants
are seeded with API keys `mk_demo_acme` and `mk_demo_bluebird`.

```sh
curl -X POST localhost:3000/customers \
  -H 'authorization: Bearer mk_demo_acme' -H 'content-type: application/json' \
  -d '{"email":"ada@example.com"}'
```

## API

| Method | Path | Body |
| --- | --- | --- |
| POST | `/customers` | `{ email, name? }` |
| GET | `/customers/:id` | |
| POST | `/charges` | `{ customer_id, amount, currency? }` |
| GET | `/charges/:id` | |
| POST | `/refunds` | `{ charge_id, amount }` |
| GET | `/balance` | |
| POST | `/webhooks/provider` | provider event |

Amounts are in dollars. Fees are 2.9% + $0.30 per settled charge.

## Tests

```sh
pnpm install
pnpm test   # needs Docker: starts a throwaway Postgres
```
