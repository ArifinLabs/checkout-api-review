import type { FastifyInstance } from 'fastify'
import { adjustBalance, getBalance } from '../services/balance.js'

export async function refundRoutes(app: FastifyInstance) {
  app.post<{ Body: { charge_id: string; amount: number } }>(
    '/refunds',
    {
      config: { idempotent: true },
      schema: {
        body: {
          type: 'object',
          required: ['charge_id', 'amount'],
          properties: {
            charge_id: { type: 'string', format: 'uuid' },
            amount: { type: 'number', exclusiveMinimum: 0 },
          },
        },
      },
    },
    async (req, reply) => {
      const { charge_id, amount } = req.body

      const { rows: charges } = await app.db.query('SELECT * FROM charges WHERE id = $1', [charge_id])
      const charge = charges[0]
      if (!charge) return reply.code(404).send({ error: 'charge_not_found' })
      if (charge.status !== 'succeeded') return reply.code(409).send({ error: 'charge_not_refundable' })

      const { rows: previous } = await app.db.query<{ amount: string }>(
        "SELECT amount FROM refunds WHERE charge_id = $1 AND status <> 'failed'",
        [charge.id],
      )
      const alreadyRefunded = previous.reduce((sum, r) => sum + Number(r.amount), 0)
      if (alreadyRefunded + amount > Number(charge.amount)) {
        return reply.code(422).send({ error: 'refund_exceeds_charge' })
      }

      const balance = await getBalance(app.db, charge.merchant_id)
      if (balance < amount) return reply.code(402).send({ error: 'insufficient_balance' })

      const providerRefund = await app.provider.createRefund({
        charge: charge.provider_charge_id,
        amount: Math.round(amount * 100),
        reference: charge.id,
      })

      const { rows } = await app.db.query(
        `INSERT INTO refunds (charge_id, merchant_id, amount, status, provider_refund_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING id, charge_id, amount, status, created_at`,
        [charge.id, charge.merchant_id, amount, providerRefund.status, providerRefund.id],
      )
      await adjustBalance(app.db, charge.merchant_id, -amount)

      const refund = rows[0]
      return reply.code(201).send({ ...refund, amount: Number(refund.amount) })
    },
  )
}
