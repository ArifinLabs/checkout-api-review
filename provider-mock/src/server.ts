import { randomBytes } from 'node:crypto'
import Fastify from 'fastify'
import { signPayload } from './signature.js'

const port = Number(process.env.PORT ?? 4000)
const webhookUrl = process.env.WEBHOOK_URL ?? 'http://localhost:3000/webhooks/provider'
const webhookSecret = process.env.PROVIDER_WEBHOOK_SECRET ?? 'whsec_local'
const duplicateDelivery = process.env.DUPLICATE_DELIVERY === 'true'
const failAboveCents = Number(process.env.FAIL_ABOVE_CENTS ?? Infinity)

const app = Fastify({ logger: true })
const id = (prefix: string) => `${prefix}_${randomBytes(12).toString('hex')}`

async function deliver(type: string, object: Record<string, unknown>) {
  const event = { id: id('evt'), type, created: Math.floor(Date.now() / 1000), data: { object } }
  const body = JSON.stringify(event)
  const attempts = duplicateDelivery ? 2 : 1
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'provider-signature': signPayload(webhookSecret, body) },
        body,
      })
      app.log.info({ eventId: event.id, type, status: res.status, attempt: i + 1 }, 'webhook delivered')
    } catch (err) {
      app.log.warn({ err, eventId: event.id }, 'webhook delivery failed')
    }
  }
}

app.addHook('onRequest', async (req, reply) => {
  if (!req.headers.authorization?.startsWith('Bearer ')) {
    return reply.code(401).send({ error: 'missing api key' })
  }
})

app.post<{ Body: { amount: number; currency: string; reference: string } }>('/v1/charges', async (req) => {
  const charge = { id: id('ch'), amount: req.body.amount, currency: req.body.currency, reference: req.body.reference }
  const status = charge.amount > failAboveCents ? 'failed' : 'succeeded'
  setTimeout(() => void deliver(`charge.${status}`, { ...charge, status }), 300)
  return { id: charge.id, status: 'pending' }
})

app.post<{ Body: { charge: string; amount: number; reference: string } }>('/v1/refunds', async (req) => {
  return { id: id('re'), charge: req.body.charge, amount: req.body.amount, status: 'succeeded' }
})

await app.listen({ port, host: '0.0.0.0' })
