import { describe, expect, it } from 'vitest'
import { balanceOf, client, createMerchant, createSucceededCharge, useTestApp } from '../helpers/context.js'

// F-01 (Critical): POST /refunds does not check that the charge belongs to the caller.
describe('F-01 refund authorization (IDOR)', () => {
  const ctx = useTestApp()

  it('does not let merchant B refund a charge owned by merchant A', async () => {
    const victim = client(ctx.app, await createMerchant(ctx.db, { name: 'Victim', balance: 500 }))
    const attacker = client(ctx.app, await createMerchant(ctx.db, { name: 'Attacker' }))
    const charge = await createSucceededCharge(ctx, victim, 200)
    const victimBalance = await balanceOf(victim)

    const res = await attacker.post('/refunds', { charge_id: charge.id, amount: 200 })

    expect(res.statusCode).toBe(404)
    expect(ctx.provider.refunds).toHaveLength(0)
    expect(await balanceOf(victim)).toBe(victimBalance)
  })
})
