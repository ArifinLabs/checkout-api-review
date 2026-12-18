import type { FastifyInstance } from 'fastify'
import { withTransaction } from '../db.js'
import { adjustBalance, debitBalance } from '../services/balance.js'

type Reservation =
  | { ok: true; refundId: string; merchantId: string; providerChargeId: string }
  | { ok: false; status: number; error: string }

export async function refundRoutes(app: FastifyInstance) {
  app.post<{ Body: { charge_id: string; amount: number } }>(
    '/refunds',
    {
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

      // Step 1: validate and reserve funds atomically. The charge row lock serializes refunds of the
      // same charge; the conditional debit makes the balance check and the write one statement.
      const reservation = await withTransaction<Reservation>(app.db, async (tx) => {
        const { rows: charges } = await tx.query('SELECT * FROM charges WHERE id = $1 FOR UPDATE', [charge_id])
        const charge = charges[0]
        if (!charge) return { ok: false, status: 404, error: 'charge_not_found' }
        if (charge.status !== 'succeeded') return { ok: false, status: 409, error: 'charge_not_refundable' }

        const { rows: previous } = await tx.query<{ amount: string }>(
          "SELECT amount FROM refunds WHERE charge_id = $1 AND status <> 'failed'",
          [charge.id],
        )
        const alreadyRefunded = previous.reduce((sum, r) => sum + Number(r.amount), 0)
        if (alreadyRefunded + amount > Number(charge.amount)) {
          return { ok: false, status: 422, error: 'refund_exceeds_charge' }
        }

        if (!(await debitBalance(tx, charge.merchant_id, amount))) {
          return { ok: false, status: 402, error: 'insufficient_balance' }
        }

        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO refunds (charge_id, merchant_id, amount, status)
           VALUES ($1, $2, $3, 'pending') RETURNING id`,
          [charge.id, charge.merchant_id, amount],
        )
        return { ok: true, refundId: rows[0]!.id, merchantId: charge.merchant_id, providerChargeId: charge.provider_charge_id }
      })

      if (!reservation.ok) return reply.code(reservation.status).send({ error: reservation.error })

      // Step 2: call the provider outside the transaction so no row lock is held across the network.
      let providerRefund
      try {
        providerRefund = await app.provider.createRefund({
          charge: reservation.providerChargeId,
          amount: Math.round(amount * 100),
          reference: reservation.refundId,
        })
      } catch (err) {
        await withTransaction(app.db, async (tx) => {
          await tx.query("UPDATE refunds SET status = 'failed' WHERE id = $1", [reservation.refundId])
          await adjustBalance(tx, reservation.merchantId, amount)
        })
        req.log.error({ err, refundId: reservation.refundId }, 'provider refund failed; funds released')
        return reply.code(502).send({ error: 'provider_error' })
      }

      // Step 3: record the provider's result.
      const { rows } = await app.db.query(
        `UPDATE refunds SET status = $1, provider_refund_id = $2 WHERE id = $3
         RETURNING id, charge_id, amount, status, created_at`,
        [providerRefund.status, providerRefund.id, reservation.refundId],
      )
      const refund = rows[0]
      return reply.code(201).send({ ...refund, amount: Number(refund.amount) })
    },
  )
}
