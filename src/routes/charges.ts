import type { FastifyInstance } from 'fastify'
import { fromCents, toCents } from '../money.js'

interface ChargeRow {
  id: string
  customer_id: string
  amount_cents: number
  currency: string
  status: string
  created_at: Date
}

export function serializeCharge(row: ChargeRow) {
  return {
    id: row.id,
    customer_id: row.customer_id,
    amount: fromCents(row.amount_cents),
    amount_cents: row.amount_cents,
    currency: row.currency,
    status: row.status,
    created_at: row.created_at,
  }
}

export async function chargeRoutes(app: FastifyInstance) {
  app.post<{ Body: { customer_id: string; amount: number; currency?: string } }>(
    '/charges',
    {
      config: { idempotent: true },
      schema: {
        body: {
          type: 'object',
          required: ['customer_id', 'amount'],
          properties: {
            customer_id: { type: 'string', format: 'uuid' },
            amount: { type: 'number', exclusiveMinimum: 0, maximum: 1_000_000 },
            currency: { type: 'string', enum: ['usd'], default: 'usd' },
          },
        },
      },
    },
    async (req, reply) => {
      const merchant = req.merchant!
      const { customer_id, amount, currency = 'usd' } = req.body
      const amountCents = toCents(amount)

      const customer = await app.db.query('SELECT id FROM customers WHERE id = $1 AND merchant_id = $2', [
        customer_id,
        merchant.id,
      ])
      if (!customer.rowCount) return reply.code(404).send({ error: 'customer_not_found' })

      const { rows } = await app.db.query<ChargeRow>(
        `INSERT INTO charges (merchant_id, customer_id, amount_cents, currency)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [merchant.id, customer_id, amountCents, currency],
      )
      const charge = rows[0]!

      const providerCharge = await app.provider.createCharge({
        amount: amountCents,
        currency,
        reference: charge.id,
      })

      const updated = await app.db.query<ChargeRow>(
        'UPDATE charges SET provider_charge_id = $1, updated_at = now() WHERE id = $2 RETURNING *',
        [providerCharge.id, charge.id],
      )
      return reply.code(201).send(serializeCharge(updated.rows[0]!))
    },
  )

  app.get<{ Params: { id: string } }>(
    '/charges/:id',
    { schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } },
    async (req, reply) => {
      const { rows } = await app.db.query<ChargeRow>('SELECT * FROM charges WHERE id = $1 AND merchant_id = $2', [
        req.params.id,
        req.merchant!.id,
      ])
      if (!rows[0]) return reply.code(404).send({ error: 'charge_not_found' })
      return serializeCharge(rows[0])
    },
  )
}
