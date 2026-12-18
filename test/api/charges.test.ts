import { describe, expect, it } from 'vitest'
import {
  balanceOf,
  client,
  createCustomer,
  createMerchant,
  providerEvent,
  sendWebhook,
  useTestApp,
} from '../helpers/context.js'

describe('charges', () => {
  const ctx = useTestApp()

  it('creates a pending charge with the provider', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(api)

    const res = await api.post('/charges', { customer_id: customer.id, amount: 49.99 })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({ amount: 49.99, currency: 'usd', status: 'pending' })
    expect(ctx.provider.charges).toHaveLength(1)
    expect(ctx.provider.charges[0]).toMatchObject({ amount: 4999, currency: 'usd' })
  })

  it('settles a charge and credits the merchant net of fees', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(api)
    const charge = (await api.post('/charges', { customer_id: customer.id, amount: 100 })).json()

    const res = await sendWebhook(ctx, providerEvent('charge.succeeded', { id: ctx.provider.charges[0]!.id }))

    expect(res.statusCode).toBe(200)
    expect((await api.get(`/charges/${charge.id}`)).json().status).toBe('succeeded')
    expect(await balanceOf(api)).toBe(96.8) // 100 - (2.9% + 0.30)
  })

  it('marks a charge failed', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(api)
    const charge = (await api.post('/charges', { customer_id: customer.id, amount: 20 })).json()

    await sendWebhook(ctx, providerEvent('charge.failed', { id: ctx.provider.charges[0]!.id }))

    expect((await api.get(`/charges/${charge.id}`)).json().status).toBe('failed')
    expect(await balanceOf(api)).toBe(0)
  })

  it('rejects a charge for another merchant’s customer', async () => {
    const a = client(ctx.app, await createMerchant(ctx.db))
    const b = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(a)

    const res = await b.post('/charges', { customer_id: customer.id, amount: 10 })
    expect(res.statusCode).toBe(404)
  })

  it('hides charges from other merchants', async () => {
    const a = client(ctx.app, await createMerchant(ctx.db))
    const b = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(a)
    const charge = (await a.post('/charges', { customer_id: customer.id, amount: 10 })).json()

    expect((await b.get(`/charges/${charge.id}`)).statusCode).toBe(404)
  })
})
