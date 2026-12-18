import { describe, expect, it } from 'vitest'
import { balanceOf, client, createMerchant, createSucceededCharge, useTestApp } from '../helpers/context.js'

// F-08 (Medium): the balance is a single mutable column; nothing records why it changed.
describe('F-08 balance audit trail', () => {
  const ctx = useTestApp()

  it('every balance change has a ledger entry and the ledger sums to the balance', async () => {
    const merchant = await createMerchant(ctx.db)
    const api = client(ctx.app, merchant)
    const charge = await createSucceededCharge(ctx, api, 100)
    await api.post('/refunds', { charge_id: charge.id, amount: 40 })

    const { rows: tables } = await ctx.db.query("SELECT to_regclass('public.ledger_entries') AS t")
    expect(tables[0].t, 'ledger_entries table').not.toBeNull()

    const { rows } = await ctx.db.query(
      'SELECT count(*)::int AS n, sum(amount_cents)::bigint AS total FROM ledger_entries WHERE merchant_id = $1',
      [merchant.id],
    )
    expect(rows[0].n).toBeGreaterThanOrEqual(3) // charge credit, fee, refund debit
    expect(Number(rows[0].total)).toBe(Math.round((await balanceOf(api)) * 100))
  })
})
