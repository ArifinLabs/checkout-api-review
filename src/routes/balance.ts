import type { FastifyInstance } from 'fastify'
import { fromCents } from '../money.js'
import { getBalanceCents } from '../services/balance.js'

export async function balanceRoutes(app: FastifyInstance) {
  app.get('/balance', async (req) => {
    const availableCents = await getBalanceCents(app.db, req.merchant!.id)
    return { currency: 'usd', available: fromCents(availableCents), available_cents: availableCents }
  })
}
