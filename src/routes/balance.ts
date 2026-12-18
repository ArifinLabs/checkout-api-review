import type { FastifyInstance } from 'fastify'
import { getBalance } from '../services/balance.js'

export async function balanceRoutes(app: FastifyInstance) {
  app.get('/balance', async (req) => {
    const available = await getBalance(app.db, req.merchant!.id)
    return { currency: 'usd', available }
  })
}
