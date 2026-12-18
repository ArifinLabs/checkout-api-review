import type { FastifyInstance } from 'fastify'
import { withTransaction } from '../db.js'
import { fromCents, toCents } from '../money.js'
import { adjustBalance, debitBalance } from '../services/balance.js'

type Reservation =
  | { ok: true; refundId: string; merchantId: string; providerChargeId: string }
  | { ok: false; status: number; error: string }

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
      const amountCents = toCents(amount)

      // Step 1: validate and reserve funds atomically. The charge row lock serializes refunds of the
      // same charge; the conditional debit makes the balance check and the write one statement.
      const reservation = await withTransaction<Reservation>(app.db, async (tx) => {
        const { rows: charges } = await tx.query('SELECT * FROM charges WHERE id = $1 FOR UPDATE', [charge_id])
        const charge = charges[0]
        if (!charge) return { ok: false, status: 404, error: 'charge_not_found' }
        if (charge.status !== 'succeeded') return { ok: false, status: 409, error: 'charge_not_refundable' }

        const { rows: previous } = await tx.query<{ refunded_cents: number }>(
          "SELECT coalesce(sum(amount_cents), 0)::bigint AS refunded_cents FROM refunds WHERE charge_id = $1 AND status <> 'failed'",
          [charge.id],
        )
        if (previous[0]!.refunded_cents + amountCents > charge.amount_cents) {
          return { ok: false, status: 422, error: 'refund_exceeds_charge' }
        }

        if (!(await debitBalance(tx, charge.merchant_id, amountCents))) {
          return { ok: false, status: 402, error: 'insufficient_balance' }
        }

        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO refunds (charge_id, merchant_id, amount_cents, status)
           VALUES ($1, $2, $3, 'pending') RETURNING id`,
          [charge.id, charge.merchant_id, amountCents],
        )
        return { ok: true, refundId: rows[0]!.id, merchantId: charge.merchant_id, providerChargeId: charge.provider_charge_id }
      })

      if (!reservation.ok) return reply.code(reservation.status).send({ error: reservation.error })

      // Step 2: call the provider outside the transaction so no row lock is held across the network.
      let providerRefund
      try {
        providerRefund = await app.provider.createRefund({
          charge: reservation.providerChargeId,
          amount: amountCents,
          reference: reservation.refundId,
        })
      } catch (err) {
        await withTransaction(app.db, async (tx) => {
          await tx.query("UPDATE refunds SET status = 'failed' WHERE id = $1", [reservation.refundId])
          await adjustBalance(tx, reservation.merchantId, amountCents)
        })
        req.log.error({ err, refundId: reservation.refundId }, 'provider refund failed; funds released')
        return reply.code(502).send({ error: 'provider_error' })
      }

      // Step 3: record the provider's result.
      const { rows } = await app.db.query(
        `UPDATE refunds SET status = $1, provider_refund_id = $2 WHERE id = $3
         RETURNING id, charge_id, amount_cents, status, created_at`,
        [providerRefund.status, providerRefund.id, reservation.refundId],
      )
      const refund = rows[0]
      return reply.code(201).send({ ...refund, amount: fromCents(refund.amount_cents) })
    },
  )
}
