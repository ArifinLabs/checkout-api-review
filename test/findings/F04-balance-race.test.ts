import { describe, expect, it } from 'vitest'
import { balanceOf, client, createMerchant, createSucceededCharge, useTestApp, warmPool } from '../helpers/context.js'

// F-04 (High): balance check and debit are separate, unlocked statements with a provider call in between.
describe('F-04 concurrent refunds', () => {
  const ctx = useTestApp()

  it('cannot refund more than the available balance when requests race', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const a = await createSucceededCharge(ctx, api, 70) // net 67.67
    const b = await createSucceededCharge(ctx, api, 70) // net 67.67
    const available = await balanceOf(api) // 135.34
    ctx.provider.latencyMs = 250 // typical provider round-trip
    await warmPool(ctx.db)

    const results = await Promise.all([
      api.post('/refunds', { charge_id: a.id, amount: 70 }),
      api.post('/refunds', { charge_id: b.id, amount: 70 }),
    ])

    const succeeded = results.filter((r) => r.statusCode === 201)
    expect(succeeded).toHaveLength(1)
    expect(ctx.provider.refunds).toHaveLength(1)
    expect(await balanceOf(api)).toBeCloseTo(available - 70, 2)
  })

  it('cannot exceed the charge amount with concurrent partial refunds', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db, { balance: 1000 }))
    const charge = await createSucceededCharge(ctx, api, 100)
    ctx.provider.latencyMs = 250
    await warmPool(ctx.db)

    const results = await Promise.all(
      Array.from({ length: 3 }, () => api.post('/refunds', { charge_id: charge.id, amount: 60 })),
    )

    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1)
    expect(ctx.provider.refunds.reduce((sum, r) => sum + r.amount, 0)).toBeLessThanOrEqual(10_000)
  })
})
