import { describe, expect, it } from 'vitest'
import { client, createCustomer, createMerchant, useTestApp, warmPool } from '../helpers/context.js'

describe('Idempotency-Key', () => {
  const ctx = useTestApp()

  it('is required on money-moving endpoints', async () => {
    const merchant = await createMerchant(ctx.db)
    const customer = await createCustomer(client(ctx.app, merchant))

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/charges',
      headers: { authorization: `Bearer ${merchant.apiKey}` },
      payload: { customer_id: customer.id, amount: 10 },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().error).toBe('idempotency_key_required')
    expect(ctx.provider.charges).toHaveLength(0)
  })

  it('marks replayed responses', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(api)
    const headers = { 'idempotency-key': 'order-1' }

    await api.post('/charges', { customer_id: customer.id, amount: 10 }, headers)
    const replay = await api.post('/charges', { customer_id: customer.id, amount: 10 }, headers)

    expect(replay.statusCode).toBe(201)
    expect(replay.headers['idempotent-replayed']).toBe('true')
  })

  it('runs the handler once when the same key arrives concurrently', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(api)
    ctx.provider.latencyMs = 100
    await warmPool(ctx.db)

    const results = await Promise.all(
      Array.from({ length: 3 }, () =>
        api.post('/charges', { customer_id: customer.id, amount: 10 }, { 'idempotency-key': 'order-2' }),
      ),
    )

    expect(ctx.provider.charges).toHaveLength(1)
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409, 409])
  })

  it('scopes keys per merchant', async () => {
    const a = client(ctx.app, await createMerchant(ctx.db))
    const b = client(ctx.app, await createMerchant(ctx.db))
    const headers = { 'idempotency-key': 'shared-key' }

    await a.post('/charges', { customer_id: (await createCustomer(a)).id, amount: 10 }, headers)
    const res = await b.post('/charges', { customer_id: (await createCustomer(b)).id, amount: 10 }, headers)

    expect(res.statusCode).toBe(201)
    expect(ctx.provider.charges).toHaveLength(2)
  })
})
