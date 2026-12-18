import { describe, expect, it } from 'vitest'
import { balanceOf, client, createCustomer, createMerchant, createSucceededCharge, useTestApp } from '../helpers/context.js'

describe('refunds', () => {
  const ctx = useTestApp()

  it('refunds a settled charge and debits the balance', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db, { balance: 50 }))
    const charge = await createSucceededCharge(ctx, api, 20)
    const before = await balanceOf(api)

    const res = await api.post('/refunds', { charge_id: charge.id, amount: 20 })

    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({ charge_id: charge.id, amount: 20, status: 'succeeded' })
    expect(ctx.provider.refunds).toHaveLength(1)
    expect(ctx.provider.refunds[0]).toMatchObject({ charge: charge.providerChargeId, amount: 2000 })
    expect(await balanceOf(api)).toBeCloseTo(before - 20, 2)
  })

  it('supports partial refunds up to the charge amount', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db, { balance: 50 }))
    const charge = await createSucceededCharge(ctx, api, 30)

    expect((await api.post('/refunds', { charge_id: charge.id, amount: 10 })).statusCode).toBe(201)
    expect((await api.post('/refunds', { charge_id: charge.id, amount: 20 })).statusCode).toBe(201)
    expect((await api.post('/refunds', { charge_id: charge.id, amount: 1 })).statusCode).toBe(422)
  })

  it('rejects refunds of charges that have not settled', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db, { balance: 50 }))
    const customer = await createCustomer(api)
    const charge = (await api.post('/charges', { customer_id: customer.id, amount: 10 })).json()

    const res = await api.post('/refunds', { charge_id: charge.id, amount: 10 })
    expect(res.statusCode).toBe(409)
  })

  it('rejects a refund larger than the available balance', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const charge = await createSucceededCharge(ctx, api, 10) // credits 9.41

    const res = await api.post('/refunds', { charge_id: charge.id, amount: 10 })
    expect(res.statusCode).toBe(402)
  })

  it('releases reserved funds when the provider refund fails', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db, { balance: 50 }))
    const charge = await createSucceededCharge(ctx, api, 20)
    const before = await balanceOf(api)
    ctx.provider.failRefunds = true

    const res = await api.post('/refunds', { charge_id: charge.id, amount: 20 })

    expect(res.statusCode).toBe(502)
    expect(await balanceOf(api)).toBeCloseTo(before, 2)
    ctx.provider.failRefunds = false
    expect((await api.post('/refunds', { charge_id: charge.id, amount: 20 })).statusCode).toBe(201)
  })
})
