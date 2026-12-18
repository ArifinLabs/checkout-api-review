import { describe, expect, it } from 'vitest'
import { balanceOf, client, createCustomer, createMerchant, providerEvent, sendWebhook, useTestApp } from '../helpers/context.js'

// F-05 (High): the provider delivers at least once; a duplicate charge.succeeded credits the merchant twice.
describe('F-05 duplicate webhook delivery', () => {
  const ctx = useTestApp()

  it('credits a charge once when the same event is delivered twice', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(api)
    await api.post('/charges', { customer_id: customer.id, amount: 100 })
    const event = providerEvent('charge.succeeded', { id: ctx.provider.charges[0]!.id })

    expect((await sendWebhook(ctx, event)).statusCode).toBe(200)
    expect((await sendWebhook(ctx, event)).statusCode).toBe(200)

    expect(await balanceOf(api)).toBe(96.8)
  })

  it('credits a charge once even if the provider re-sends it under a new event id', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(api)
    await api.post('/charges', { customer_id: customer.id, amount: 100 })
    const chargeId = ctx.provider.charges[0]!.id

    await sendWebhook(ctx, providerEvent('charge.succeeded', { id: chargeId }))
    await sendWebhook(ctx, providerEvent('charge.succeeded', { id: chargeId }))

    expect(await balanceOf(api)).toBe(96.8)
  })
})
