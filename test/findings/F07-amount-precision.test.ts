import { describe, expect, it } from 'vitest'
import { client, createCustomer, createMerchant, createSucceededCharge, useTestApp } from '../helpers/context.js'

// F-07 (Medium): money is handled as JS floats and Postgres numeric strings that round differently.
describe('F-07 amount precision', () => {
  const ctx = useTestApp()

  it('allows partial refunds that add up exactly to the charge', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db, { balance: 100 }))
    const charge = await createSucceededCharge(ctx, api, 0.3)

    const statuses = []
    for (let i = 0; i < 3; i++) {
      statuses.push((await api.post('/refunds', { charge_id: charge.id, amount: 0.1 })).statusCode)
    }

    expect(statuses).toEqual([201, 201, 201]) // third fails: 0.1 + 0.1 + 0.1 > 0.3
  })

  it('records the same amount that the provider charged', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(api)

    const res = await api.post('/charges', { customer_id: customer.id, amount: 1.005 })

    // Either reject sub-cent input, or keep both sides consistent.
    if (res.statusCode === 201) {
      expect(Math.round(res.json().amount * 100)).toBe(ctx.provider.charges[0]!.amount)
    } else {
      expect(res.statusCode).toBe(400)
    }
  })

  it('rejects amounts that round to zero cents', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(api)

    const res = await api.post('/charges', { customer_id: customer.id, amount: 0.001 })

    expect(res.statusCode).toBe(400)
    expect(ctx.provider.charges).toHaveLength(0)
  })
})
