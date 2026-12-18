import { randomBytes, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyServerOptions } from 'fastify'
import { afterAll, beforeEach, inject } from 'vitest'
import { buildApp } from '../../src/app.js'
import type { Config } from '../../src/config.js'
import { createPool, type Db } from '../../src/db.js'
import { signPayload } from '../../provider-mock/src/signature.js'
import { createFakeProvider, type FakeProvider } from './fake-provider.js'

export interface TestMerchant {
  id: string
  name: string
  apiKey: string
}

export function testConfig(): Config {
  return {
    port: 0,
    databaseUrl: inject('databaseUrl'),
    providerUrl: 'http://provider.invalid',
    providerApiKey: 'sk_test_9kQm2LxV7dRp4TzW',
    webhookSecret: 'whsec_test_c81b5e2f9a7d4e60',
    logLevel: 'silent',
  }
}

export interface TestContext {
  app: FastifyInstance
  db: Db
  provider: FakeProvider
  config: Config
}

export function useTestApp(opts: { logger?: FastifyServerOptions['logger'] } = {}): TestContext {
  const config = testConfig()
  const ctx = { config } as TestContext

  beforeEach(async () => {
    if (!ctx.app) {
      ctx.db = createPool(config.databaseUrl)
      ctx.provider = createFakeProvider()
      ctx.app = await buildApp({ config, db: ctx.db, provider: ctx.provider, logger: opts.logger ?? false })
      await ctx.app.ready()
    }
    ctx.provider.reset()
    await ctx.db.query('TRUNCATE merchants CASCADE')
  })

  afterAll(async () => {
    await ctx.app?.close()
    await ctx.db?.end()
  })

  return ctx
}

export async function createMerchant(db: Db, opts: { name?: string; balance?: number } = {}): Promise<TestMerchant> {
  const apiKey = `mk_test_${randomBytes(12).toString('hex')}`
  const { rows } = await db.query('INSERT INTO merchants (name, api_key, balance_cents) VALUES ($1, $2, $3) RETURNING id, name', [
    opts.name ?? 'Test Merchant',
    apiKey,
    Math.round((opts.balance ?? 0) * 100),
  ])
  return { ...rows[0], apiKey }
}

export function client(app: FastifyInstance, merchant: TestMerchant) {
  const auth = { authorization: `Bearer ${merchant.apiKey}` }
  return {
    post: (url: string, payload: object, headers: Record<string, string> = {}) =>
      app.inject({ method: 'POST', url, payload, headers: { ...auth, 'idempotency-key': randomUUID(), ...headers } }),
    get: (url: string) => app.inject({ method: 'GET', url, headers: auth }),
  }
}

export type Api = ReturnType<typeof client>

export function providerEvent(type: string, object: Record<string, unknown>) {
  return { id: `evt_${randomUUID()}`, type, created: Math.floor(Date.now() / 1000), data: { object } }
}

export function sendWebhook(
  ctx: TestContext,
  event: object,
  opts: { secret?: string; timestamp?: number; signature?: string | null } = {},
) {
  const payload = JSON.stringify(event)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  const signature =
    opts.signature === undefined ? signPayload(opts.secret ?? ctx.config.webhookSecret, payload, opts.timestamp) : opts.signature
  if (signature !== null) headers['provider-signature'] = signature
  return ctx.app.inject({ method: 'POST', url: '/webhooks/provider', payload, headers })
}

export async function createCustomer(api: Api) {
  const res = await api.post('/customers', { email: `buyer+${randomUUID()}@example.com`, name: 'Test Buyer' })
  return res.json() as { id: string }
}

/** Creates a charge and settles it through a signed charge.succeeded webhook. */
export async function createSucceededCharge(ctx: TestContext, api: Api, amount: number) {
  const customer = await createCustomer(api)
  const res = await api.post('/charges', { customer_id: customer.id, amount })
  if (res.statusCode !== 201) throw new Error(`charge failed: ${res.statusCode} ${res.body}`)
  const charge = res.json() as { id: string }
  const providerCharge = ctx.provider.charges.at(-1)!
  await sendWebhook(ctx, providerEvent('charge.succeeded', { id: providerCharge.id, status: 'succeeded' }))
  return { ...charge, providerChargeId: providerCharge.id }
}

export async function balanceOf(api: Api): Promise<number> {
  return ((await api.get('/balance')).json() as { available: number }).available
}

/** Opens `n` pool connections up front so concurrent requests are not serialized by connection setup. */
export async function warmPool(db: Db, n = 5) {
  await Promise.all(Array.from({ length: n }, () => db.query('SELECT pg_sleep(0.05)')))
}
