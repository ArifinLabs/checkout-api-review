import { describe, expect, it } from 'vitest'
import { balanceOf, client, createCustomer, createMerchant, createSucceededCharge, useTestApp } from '../helpers/context.js'

// F-03 (High): POST /refunds and POST /charges ignore Idempotency-Key, so client retries duplicate money movement.
describe('F-03 idempotent money movement', () => {
  const ctx = useTestApp()

  it('a retried refund with the same Idempotency-Key refunds once', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db, { balance: 1000 }))
    const charge = await createSucceededCharge(ctx, api, 100)
    const before = await balanceOf(api)
    const headers = { 'idempotency-key': 'refund-order-1042' }

    const first = await api.post('/refunds', { charge_id: charge.id, amount: 40 }, headers)
    const retry = await api.post('/refunds', { charge_id: charge.id, amount: 40 }, headers)

    expect(first.statusCode).toBe(201)
    expect(retry.statusCode).toBe(201)
    expect(retry.json().id).toBe(first.json().id)
    expect(ctx.provider.refunds).toHaveLength(1)
    expect(await balanceOf(api)).toBeCloseTo(before - 40, 2)
  })

  it('a retried charge with the same Idempotency-Key charges the customer once', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(api)
    const headers = { 'idempotency-key': 'checkout-session-77' }

    const first = await api.post('/charges', { customer_id: customer.id, amount: 25 }, headers)
    const retry = await api.post('/charges', { customer_id: customer.id, amount: 25 }, headers)

    expect(retry.json().id).toBe(first.json().id)
    expect(ctx.provider.charges).toHaveLength(1)
  })

  it('rejects reuse of an Idempotency-Key with a different request body', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db, { balance: 1000 }))
    const charge = await createSucceededCharge(ctx, api, 100)
    const headers = { 'idempotency-key': 'refund-order-1043' }

    await api.post('/refunds', { charge_id: charge.id, amount: 10 }, headers)
    const reused = await api.post('/refunds', { charge_id: charge.id, amount: 90 }, headers)

    expect(reused.statusCode).toBe(422)
    expect(ctx.provider.refunds).toHaveLength(1)
  })
})
