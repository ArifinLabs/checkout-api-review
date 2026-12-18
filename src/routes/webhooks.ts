import type { FastifyInstance } from 'fastify'
import { creditSucceededCharge } from '../services/balance.js'

interface ProviderEvent {
  id: string
  type: string
  created: number
  data: { object: { id: string; status?: string } }
}

export async function webhookRoutes(app: FastifyInstance) {
  app.post<{ Body: ProviderEvent }>('/webhooks/provider', { config: { public: true } }, async (req, reply) => {
    const event = req.body
    req.log.info({ eventId: event.id, type: event.type }, 'provider event received')

    switch (event.type) {
      case 'charge.succeeded':
        await creditSucceededCharge(app.db, event.data.object.id)
        break
      case 'charge.failed':
        await app.db.query(
          "UPDATE charges SET status = 'failed', updated_at = now() WHERE provider_charge_id = $1",
          [event.data.object.id],
        )
        break
      default:
        req.log.debug({ type: event.type }, 'ignoring provider event')
    }

    return reply.send({ received: true })
  })
}
