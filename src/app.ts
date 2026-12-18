import Fastify, { type FastifyServerOptions } from 'fastify'
import './types.js'
import type { Config } from './config.js'
import type { Db } from './db.js'
import { authenticate } from './auth.js'
import { idempotencyOnSend, idempotencyPreHandler } from './idempotency.js'
import { createProviderClient, type ProviderClient } from './services/provider-client.js'
import { customerRoutes } from './routes/customers.js'
import { chargeRoutes } from './routes/charges.js'
import { refundRoutes } from './routes/refunds.js'
import { webhookRoutes } from './routes/webhooks.js'
import { balanceRoutes } from './routes/balance.js'

export interface AppOptions {
  config: Config
  db: Db
  provider?: ProviderClient
  logger?: FastifyServerOptions['logger']
}

export async function buildApp({ config, db, provider, logger }: AppOptions) {
  if (!config.webhookSecret) throw new Error('PROVIDER_WEBHOOK_SECRET is required')

  const app = Fastify({ logger: logger ?? { level: config.logLevel } })

  app.log.info({ config }, 'checkout-api configured')

  app.decorate('db', db)
  app.decorate('webhookSecret', config.webhookSecret)
  app.decorate('provider', provider ?? createProviderClient(config.providerUrl, config.providerApiKey))
  app.decorateRequest('merchant', null)
  app.decorateRequest('idempotencyKey', null)
  app.addHook('onRequest', authenticate)
  app.addHook('preHandler', idempotencyPreHandler)
  app.addHook('onSend', idempotencyOnSend)

  app.get('/health', { config: { public: true } }, async () => ({ ok: true }))

  await app.register(customerRoutes)
  await app.register(chargeRoutes)
  await app.register(refundRoutes)
  await app.register(webhookRoutes)
  await app.register(balanceRoutes)

  return app
}
