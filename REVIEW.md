# Security and Correctness Review: checkout-api

| | |
| --- | --- |
| **Target** | `checkout-api` at tag `v0-before` (commit `ef69167`) |
| **Scope** | Payments API: customers, charges, refunds, provider webhooks, merchant balances |
| **Stack** | TypeScript, Node.js 24, Fastify 5, PostgreSQL 16 |
| **Method** | Manual code review, with a failing test written for every finding against a real Postgres |
| **Date** | 18 December 2026 |
| **Reviewer** | Miftahul Arifin |

---

## 1. Summary

The API is well organised and easy to read, and some authorization is done
correctly (`GET /charges/:id` and `GET /customers/:id` are scoped to the calling merchant).
The money paths, though, are not safe to put into production.
**Eight findings: 2 Critical, 4 High, 2 Medium.**

The two Critical issues let an outsider move money with no special access:

- **Any merchant can refund any other merchant's charges (F-01).** A buyer who also holds a
  merchant account can pay a shop, refund the payment to themselves, and keep the goods.
- **The provider webhook is unauthenticated (F-02).** Anyone who can reach
  `/webhooks/provider` can mark a pending charge as paid and credit the merchant, so goods
  ship for a payment that never happened.

The High issues are the ones that appear without an attacker, under normal retries and
traffic. A client retry duplicates a refund or charge (F-03). Two concurrent refunds
overdraw a balance (F-04). The provider's at-least-once delivery credits a charge twice
(F-05). Live credentials are written to the application log on every start (F-06).

Every finding comes with a test in `test/findings/` that fails at `v0-before`. For four
of them (F-02, F-03, F-04, F-07) I also wrote the fix on its own branch, and each fix
turns its tests green. **F-01 is the most urgent of the open findings.** Its complete
fix is a one-line diff (§4), and it should ship before anything else.

| Severity | Count | Fixed in this engagement | Open |
| --- | --- | --- | --- |
| Critical | 2 | F-02 | F-01 |
| High | 4 | F-03, F-04 | F-05, F-06 |
| Medium | 2 | F-07 | F-08 |

## 2. Severity definitions

| Severity | Meaning |
| --- | --- |
| **Critical** | Direct loss of funds or unauthorized money movement by an external party, with low effort and no special access. Fix before launch. |
| **High** | Loss of funds or credential exposure under realistic conditions (retries, concurrency, normal provider behaviour), or with modest attacker effort. Fix before launch. |
| **Medium** | Incorrect money values, or the inability to detect or reconcile errors. Not directly exploitable for large amounts, but it erodes financial integrity over time. Fix soon after launch. |
| **Low / Info** | Defence-in-depth or hygiene. Schedule normally. |

## 3. Findings

| ID | Title | Severity | Location (`v0-before`) | Status |
| --- | --- | --- | --- | --- |
| [F-01](#f-01) | Refund endpoint does not check charge ownership (IDOR) | Critical | `src/routes/refunds.ts:22` | Open |
| [F-02](#f-02) | Webhook signature not verified, no replay window | Critical | `src/routes/webhooks.ts:12-18` | Fixed |
| [F-03](#f-03) | No idempotency on refunds and charges | High | `src/routes/refunds.ts:19-53`, `src/routes/charges.ts:39-66` | Fixed |
| [F-04](#f-04) | Balance check and debit race (lost update, overdraft) | High | `src/services/balance.ts:16-21`, `src/routes/refunds.ts:36-50` | Fixed |
| [F-05](#f-05) | Duplicate webhook delivery credits twice | High | `src/services/balance.ts:24-33` | Open |
| [F-06](#f-06) | API key, webhook secret and DB password logged at startup | High | `src/app.ts:23` | Open |
| [F-07](#f-07) | Money handled as floats and numeric strings | Medium | `src/services/balance.ts:3-9`, `src/routes/charges.ts:33,57`, `src/routes/refunds.ts:31-32` | Fixed |
| [F-08](#f-08) | Balance is a single mutable column with no ledger | Medium | `migrations/001_init.sql:5`, `src/services/balance.ts:16-21` | Open |

## 4. Detailed findings

<a id="f-01"></a>
### F-01: Refund endpoint does not check charge ownership (IDOR). Critical

**Location:** `src/routes/refunds.ts:22`. The debit then goes to the charge owner at `:48` and `:50`.

```ts
const { rows: charges } = await app.db.query('SELECT * FROM charges WHERE id = $1', [charge_id])
```

**What's wrong.** `POST /refunds` loads the charge by id alone. The caller's merchant id
(`req.merchant`) is never compared with `charge.merchant_id`, and the refund is then debited
from the *charge owner's* balance. The read endpoint `GET /charges/:id` (`charges.ts:74`) does
filter by `merchant_id`, which suggests the check was simply missed here.

**How it fails in production.** Any API key works against any merchant's charges. The
buyer is the one with a motive: they buy from merchant A, sign up as merchant B (self-serve),
and refund their own purchase through B's key. A's balance pays for the refund, the provider
returns the money to the buyer's card, and A gets no request it could notice. Charge ids leak
through receipts, support tickets and order confirmation pages.

**Exploit / test:** `test/findings/F01-refund-idor.test.ts`

```text
merchant A: charge 200.00 settled, balance 693.90
merchant B (attacker): POST /refunds { charge_id: <A's charge>, amount: 200 }
v0-before: 201 Created; provider refund issued; A's balance 493.90
expected:  404, no provider call, A's balance unchanged
```

**Recommended fix.** Scope the lookup to the caller, and return 404 instead of 403 so that
charge ids can't be probed:

```diff
-      const { rows: charges } = await app.db.query('SELECT * FROM charges WHERE id = $1', [charge_id])
+      const { rows: charges } = await app.db.query(
+        'SELECT * FROM charges WHERE id = $1 AND merchant_id = $2',
+        [charge_id, req.merchant!.id],
+      )
```

Follow-up: add a lint rule or repository helper so that every query on `charges`, `refunds`
and `customers` has to take a `merchantId`.

---

<a id="f-02"></a>
### F-02: Webhook signature not verified, no replay window. Critical

**Location:** `src/routes/webhooks.ts:12-18`. `config.webhookSecret` (`src/config.ts:16`) is loaded but never read.

```ts
app.post<{ Body: ProviderEvent }>('/webhooks/provider', { config: { public: true } }, async (req, reply) => {
  const event = req.body
  ...
  case 'charge.succeeded':
    await creditSucceededCharge(app.db, event.data.object.id)
```

**What's wrong.** The route is correctly exempt from API-key auth, because the provider calls
it, but that leaves it with no authentication at all. The provider sends
`Provider-Signature: t=<unix>,v1=<HMAC-SHA256(secret, t + "." + body)>` with every event, and
the handler ignores it. It also has no timestamp check, so a captured genuine event stays valid
forever.

**How it fails in production.** An attacker creates an order (a pending charge), learns or
guesses its provider charge id (`ch_...` appears in redirects and client logs), and POSTs a
fake `charge.succeeded`. The charge flips to `succeeded`, the merchant is credited money it
never received, and fulfilment ships the order. A `charge.failed` forgery works the other way
round, cancelling legitimate orders.

**Exploit / test:** `test/findings/F02-webhook-signature.test.ts`

```sh
curl -X POST https://api.example.com/webhooks/provider -H 'content-type: application/json' \
  -d '{"id":"evt_x","type":"charge.succeeded","data":{"object":{"id":"ch_<victim>"}}}'
# v0-before: 200 {"received":true}; charge marked succeeded; merchant credited
```

The test covers three cases: an unsigned event, an event signed with the wrong secret, and a
correctly signed event replayed an hour later. All three are accepted at `v0-before`.

**Recommended fix** (branch `fix/webhook-signature`). Verify over the raw bytes before parsing,
in constant time, with a 5-minute tolerance:

```diff
+  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body))
+
-  app.post<{ Body: ProviderEvent }>('/webhooks/provider', { config: { public: true } }, async (req, reply) => {
-    const event = req.body
+  app.post<{ Body: string }>('/webhooks/provider', { config: { public: true } }, async (req, reply) => {
+    const signature = req.headers['provider-signature']
+    if (!verifyWebhookSignature(app.webhookSecret, typeof signature === 'string' ? signature : undefined, req.body)) {
+      return reply.code(401).send({ error: 'invalid_signature' })
+    }
+    const event: ProviderEvent = JSON.parse(req.body)
```

```ts
// src/webhook-signature.ts (abridged)
if (Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false
const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest()
return signatures.some((sig) => {
  const given = Buffer.from(sig, 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
})
```

The app also refuses to start without `PROVIDER_WEBHOOK_SECRET`. A replay *inside* the
5-minute window is still possible until F-05 is fixed.

---

<a id="f-03"></a>
### F-03: No idempotency on refunds and charges. High

**Location:** `src/routes/refunds.ts:19-53` and `src/routes/charges.ts:39-66`.

**What's wrong.** Neither money-moving endpoint accepts an `Idempotency-Key`, and neither
detects a repeated request. Each call creates a new row and a new provider call.

**How it fails in production.** Mobile clients, SDKs, load balancers and job queues retry on
timeout. The first request has often already succeeded by then, and only the response was
lost. Each retry of `POST /refunds` sends a second real refund to the customer's card, and
each retry of `POST /charges` charges the customer again. Refunds are the worse case, because
the money has left and the provider rarely claws it back.

**Exploit / test:** `test/findings/F03-idempotency.test.ts`

```text
POST /refunds { charge_id, amount: 40 }  Idempotency-Key: refund-order-1042   -> 201 refund A
POST /refunds { charge_id, amount: 40 }  Idempotency-Key: refund-order-1042   -> 201 refund B   (v0-before)
provider refunds issued: 2, merchant debited 80.00 instead of 40.00
```

**Recommended fix** (branch `fix/idempotency-keys`). Require the header on both endpoints,
claim the key before the handler runs, and replay the stored response:

```diff
+CREATE TABLE idempotency_keys (
+  merchant_id uuid NOT NULL REFERENCES merchants (id),
+  key text NOT NULL,
+  request_method text NOT NULL, request_path text NOT NULL, request_hash text NOT NULL,
+  response_code integer, response_body text,
+  created_at timestamptz NOT NULL DEFAULT now(),
+  PRIMARY KEY (merchant_id, key)
+);
```

```diff
   app.post('/refunds', {
+    config: { idempotent: true },
     schema: { ... },
```

```ts
// preHandler (abridged): one INSERT decides who runs the handler, even under concurrency
const claimed = await db.query(
  `INSERT INTO idempotency_keys (...) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`, [...])
if (claimed.rowCount === 1) { req.idempotencyKey = key; return }          // first request: run it
if (stored.request_hash !== requestHash) return reply.code(422).send(...) // key reused for a different body
if (stored.response_code === null)       return reply.code(409).send(...) // still in flight
return reply.code(stored.response_code).header('idempotent-replayed', 'true').send(stored.response_body)
```

An `onSend` hook stores the response, or deletes the key on a 5xx so the client can retry.

**Residual risk.** If the process dies after the provider call but before `onSend`, the key
stays "in flight" and the client gets 409. Add a sweeper that reconciles keys older than a few
minutes against the provider, and pass a stable idempotency key to the provider too (see §5).

---

<a id="f-04"></a>
### F-04: Balance check and debit race (lost update, overdraft). High

**Location:** `src/services/balance.ts:16-21` and `src/routes/refunds.ts:36-50`.

```ts
const balance = await getBalance(app.db, charge.merchant_id)            // read
if (balance < amount) return reply.code(402)...                          // check
const providerRefund = await app.provider.createRefund({ ... })          // ~300 ms network call
...
await adjustBalance(app.db, charge.merchant_id, -amount)                 // SELECT, then UPDATE balance = <absolute value>
```

**What's wrong.** The balance check, the provider call and the write are separate statements
with no transaction and no row lock. `adjustBalance` writes an absolute value computed in
JavaScript, so concurrent writers overwrite each other. The refund cap per charge
(`refunds.ts:27-34`) has the same check-then-act gap.

**How it fails in production.**
- Two refunds submitted together (a double-click, two support agents, a batch job) both pass
  `balance >= amount`. The merchant goes negative and the platform covers the difference.
- Three concurrent partial refunds of 60 against a 100 charge can all pass the cap.
- Concurrent webhook credits lose updates: two `charge.succeeded` events that each read 100
  and write 100 + net leave out one of the credits.

**Exploit / test:** `test/findings/F04-balance-race.test.ts`

```text
balance 135.34; two concurrent refunds of 70.00 on different charges
v0-before: both 201, 140.00 refunded to cards, balance still shows 65.34 (one debit lost)
           -> the merchant can withdraw 65.34 it no longer has; the platform is short 70.00
expected:  one 201, one 402, balance 65.34
```

**Recommended fix** (branch `fix/balance-locking`). Reserve funds in one transaction, lock the
charge, make the debit conditional, and keep the network call outside the transaction:

```diff
-  const current = await getBalance(db, merchantId)
-  const next = current + delta
-  await db.query('UPDATE merchants SET balance = $1 WHERE id = $2', [next, merchantId])
+  await db.query('UPDATE merchants SET balance = balance + $1 WHERE id = $2 RETURNING balance', [delta, merchantId])
```

```ts
const reservation = await withTransaction(app.db, async (tx) => {
  const charge = (await tx.query('SELECT * FROM charges WHERE id = $1 FOR UPDATE', [charge_id])).rows[0]
  // ... refund-cap check, now serialized per charge ...
  const debited = await tx.query(
    'UPDATE merchants SET balance = balance - $1 WHERE id = $2 AND balance >= $1', [amount, charge.merchant_id])
  if (debited.rowCount !== 1) return { ok: false, status: 402, error: 'insufficient_balance' }
  // INSERT refund with status 'pending'
})
// provider call outside the transaction; on failure mark the refund failed and credit the funds back
```

---

<a id="f-05"></a>
### F-05: Duplicate webhook delivery credits twice. High

**Location:** `src/services/balance.ts:24-33`, called from `src/routes/webhooks.ts:17-18`.

```ts
UPDATE charges SET status = 'succeeded', updated_at = now()
WHERE provider_charge_id = $1
RETURNING id, merchant_id, amount
```

**What's wrong.** Payment providers deliver webhooks *at least once*. They retry on timeouts and
5xx responses, and sometimes resend during incidents. The handler does not record processed
event ids, and the `UPDATE` has no guard on the current status, so every delivery of
`charge.succeeded` credits the merchant again.

**How it fails in production.** A slow response (> provider timeout) on a busy day makes the
provider retry, and the merchant gets paid twice. Merchants withdraw balances, so the
over-credit is often already paid out by the time anyone notices. Combined with F-02 at
`v0-before`, an attacker can also repeat a genuine signed event without limit.

**Exploit / test:** `test/findings/F05-webhook-dedup.test.ts`. The same signed
`charge.succeeded` sent twice leaves the balance at **193.60** instead of **96.80**.

**Recommended fix.** Make the state transition itself the guard, and record event ids:

```diff
   UPDATE charges SET status = 'succeeded', updated_at = now()
-  WHERE provider_charge_id = $1
+  WHERE provider_charge_id = $1 AND status = 'pending'
   RETURNING id, merchant_id, amount
```

```sql
CREATE TABLE processed_events (event_id text PRIMARY KEY, received_at timestamptz NOT NULL DEFAULT now());
-- in the same transaction as the credit:
INSERT INTO processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING;  -- 0 rows: already handled, return 200
```

The status guard alone covers re-sends under a new event id, and the event table covers
exact duplicates. Return 200 for duplicates so the provider stops retrying.

---

<a id="f-06"></a>
### F-06: API key, webhook secret and DB password logged at startup. High

**Location:** `src/app.ts:23`

```ts
app.log.info({ config }, 'checkout-api configured')
```

**What's wrong.** The whole `Config` object is logged at `info` on every boot. It contains
`providerApiKey` (the live payment provider secret key), `webhookSecret` (which defeats the
F-02 fix if leaked) and `databaseUrl` with the Postgres password.

**How it fails in production.** Logs go to a log aggregator (Datadog, CloudWatch, Loki) with a
wider audience and a longer retention than the secrets store, and often to third-party
vendors. Anyone with log access can issue refunds through the provider directly, forge
webhooks, or connect to the database. Rotating the keys doesn't help while the new values
are logged on the next deploy.

**Exploit / test:** `test/findings/F06-secret-logging.test.ts` captures the logger output and
checks it for all three values. At `v0-before` all three are present in plain text.

**Recommended fix.** Log only what is safe, and add a redaction backstop:

```diff
-  const app = Fastify({ logger: logger ?? { level: config.logLevel } })
-
-  app.log.info({ config }, 'checkout-api configured')
+  const app = Fastify({
+    logger: logger ?? {
+      level: config.logLevel,
+      redact: { paths: ['config.providerApiKey', 'config.webhookSecret', 'config.databaseUrl',
+                        'req.headers.authorization', '*.apiKey'], censor: '[redacted]' },
+    },
+  })
+
+  app.log.info({ port: config.port, providerUrl: config.providerUrl }, 'checkout-api configured')
```

Then **rotate** the provider key, the webhook secret and the DB password, and purge or restrict
the existing log indices.

---

<a id="f-07"></a>
### F-07: Money handled as floats and numeric strings. Medium

**Location:**
- `src/services/balance.ts:3-9`: fee math in floats
- `src/routes/charges.ts:33`, `:52`, `:57`: `amount` is a JSON number, stored as `numeric(14,2)` and sent to the provider as `Math.round(amount * 100)`
- `src/routes/refunds.ts:31-32`: refund cap summed in floats
- `migrations/001_init.sql:5`, `:21`, `:33`

**What's wrong.** Amounts move between three representations: IEEE-754 floats in JavaScript,
`numeric` in Postgres (returned to Node as strings and passed through `Number()`), and integer
cents at the provider. Each boundary rounds differently, and nothing rejects sub-cent input.

**How it fails in production.**
- **The ledger and the provider disagree.** `amount: 1.005` is charged as `Math.round(100.49999999999999) = 100` cents, but Postgres stores `1.01`. Reconciliation fails, and the merchant's statement doesn't match the payout.
- **Valid refunds are rejected.** Refunding a 0.30 charge in three parts of 0.10 fails on the third, because `0.1 + 0.1 + 0.1 = 0.30000000000000004 > 0.3`.
- **Zero-value charges.** `amount: 0.001` passes `exclusiveMinimum: 0`, is stored as `0.00`, and is sent to the provider as 0 cents.

**Exploit / test:** `test/findings/F07-amount-precision.test.ts`

**Recommended fix** (branch `fix/integer-amounts`). Use integer minor units everywhere, and
convert exactly once at the edge:

```diff
-  amount numeric(14, 2) NOT NULL,
+  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
```

```ts
export function toCents(amount: number): number {
  const scaled = amount * 100
  const cents = Math.round(scaled)
  if (!Number.isSafeInteger(cents) || cents <= 0 || Math.abs(scaled - cents) > 1e-6) {
    throw new InvalidAmountError('amount must be positive with at most 2 decimal places')   // 400
  }
  return cents
}
export function feeCents(amountCents: number): number {          // 2.9% half-up + 30c, integers only
  return Math.floor((amountCents * 290 + 5_000) / 10_000) + 30
}
```

```diff
-      const alreadyRefunded = previous.reduce((sum, r) => sum + Number(r.amount), 0)
-      if (alreadyRefunded + amount > Number(charge.amount)) {
+      // SELECT coalesce(sum(amount_cents), 0)::bigint AS refunded_cents ...
+      if (previous[0]!.refunded_cents + amountCents > charge.amount_cents) {
```

The public contract is unchanged (major units in and out), and responses also carry
`*_cents`. `int8` values are parsed with a safe-integer check, so precision can't be lost
silently.

---

<a id="f-08"></a>
### F-08: Balance is a single mutable column with no ledger. Medium

**Location:** `migrations/001_init.sql:5` (`merchants.balance`). Every write goes through
`adjustBalance` in `src/services/balance.ts:16-21`.

**What's wrong.** The balance is the only record of what a merchant is owed. Credits, fees
and refund debits overwrite it, and nothing records what changed, when, or why. The fee is
never stored at all.

**How it fails in production.** When F-04 or F-05 corrupts a balance, there is no way to
find out by how much, or to rebuild the correct value. Finance can't reconcile against the
provider's settlement reports, support can't answer "why is my balance X?", and auditors
(SOC 2, PCI, money transmitter licensing) will ask for an immutable trail.

**Exploit / test:** `test/findings/F08-ledger.test.ts` expects every balance change to have a
ledger entry, and the ledger to sum to the balance.

**Recommended fix.** Use an append-only, double-entry-style ledger as the source of truth,
with the balance derived from it (or cached and checked against it):

```sql
CREATE TABLE ledger_entries (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  merchant_id   uuid NOT NULL REFERENCES merchants (id),
  amount_cents  bigint NOT NULL,                 -- signed: credit > 0, debit < 0
  kind          text NOT NULL CHECK (kind IN ('charge', 'fee', 'refund', 'refund_reversal', 'adjustment')),
  charge_id     uuid REFERENCES charges (id),
  refund_id     uuid REFERENCES refunds (id),
  created_at    timestamptz NOT NULL DEFAULT now()
);
REVOKE UPDATE, DELETE ON ledger_entries FROM checkout_app;
CREATE UNIQUE INDEX ledger_charge_once ON ledger_entries (charge_id, kind) WHERE kind IN ('charge', 'fee');
```

Write ledger rows in the same transaction as each balance change. The unique index also
protects against F-05. Add a nightly job that compares `sum(amount_cents)` per merchant
with the cached balance and alerts on any difference.

## 5. Other observations (informational, not scored)

- **API keys are stored in plain text** (`merchants.api_key`). Store a SHA-256 hash and look
  keys up by a non-secret prefix, as Stripe does with `sk_live_…`.
- **Provider calls have no idempotency key.** `createCharge` and `createRefund` should pass a
  stable key (for example the local charge or refund id) so that our own retries can't
  duplicate money at the provider either.
- **Orphaned pending charges.** If the provider call in `POST /charges` fails, the local
  charge stays `pending` with no `provider_charge_id`, and nothing reconciles it.
- **No rate limiting** on authentication or on the webhook endpoint.
- **The idempotency key table has no expiry.** Add a TTL (for example 24 hours) and a cleanup
  job.

## 6. Out of scope

- Infrastructure, network configuration, TLS termination, secrets management platform.
- The real payment provider's API and its security. The provider here is a local mock.
- Merchant onboarding, KYC, payouts and withdrawals (no such endpoints exist).
- Frontend / checkout UI, PCI DSS scope assessment (no card data reaches this API).
- Dependency CVE audit beyond a lockfile review. Load and performance testing.
- Denial-of-service.

## 7. Reproducing the findings

Requires Node.js 22+, pnpm and Docker (the tests start a throwaway Postgres container).

```sh
git checkout main && pnpm install    # main = v0-before code + findings tests + this report
pnpm test                            # functional suite, green
pnpm test:findings                   # 16 failing tests, one file per finding

git checkout v1-after && pnpm install
pnpm test                            # functional suite, all green
pnpm test:findings                   # F-02, F-03, F-04, F-07 green; F-01, F-05, F-06, F-08 still red (open)
```

Each fix can be read on its own as a pull request:

| Branch | Finding | Diff |
| --- | --- | --- |
| `fix/webhook-signature` | F-02 | `git diff main...fix/webhook-signature` |
| `fix/idempotency-keys` | F-03 | `git diff main...fix/idempotency-keys` |
| `fix/balance-locking` | F-04 | `git diff main...fix/balance-locking` |
| `fix/integer-amounts` | F-07 | `git diff main...fix/integer-amounts` |
