import type { FastifyInstance } from 'fastify'
import { creditSucceededCharge } from '../services/balance.js'
import { verifyWebhookSignature } from '../webhook-signature.js'

interface ProviderEvent {
  id: string
  type: string
  created: number
  data: { object: { id: string; status?: string } }
}

export async function webhookRoutes(app: FastifyInstance) {
  // The signature covers the exact bytes the provider sent, so keep the raw body for this
  // plugin only and parse JSON after verification.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body))

  app.post<{ Body: string }>('/webhooks/provider', { config: { public: true } }, async (req, reply) => {
    const signature = req.headers['provider-signature']
    if (!verifyWebhookSignature(app.webhookSecret, typeof signature === 'string' ? signature : undefined, req.body)) {
      req.log.warn('rejected provider webhook with invalid signature')
      return reply.code(401).send({ error: 'invalid_signature' })
    }

    let event: ProviderEvent
    try {
      event = JSON.parse(req.body)
    } catch {
      return reply.code(400).send({ error: 'invalid_json' })
    }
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
