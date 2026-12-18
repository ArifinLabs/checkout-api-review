import type { Db } from './db.js'
import type { ProviderClient } from './services/provider-client.js'

export interface Merchant {
  id: string
  name: string
}

declare module 'fastify' {
  interface FastifyInstance {
    db: Db
    provider: ProviderClient
    webhookSecret: string
  }
  interface FastifyRequest {
    merchant: Merchant | null
    idempotencyKey: string | null
  }
  interface FastifyContextConfig {
    public?: boolean
    idempotent?: boolean
  }
}
