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

// F-02 (Critical): webhook signatures are never verified and there is no timestamp tolerance.
describe('F-02 webhook authenticity', () => {
  const ctx = useTestApp()

  async function pendingCharge() {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const customer = await createCustomer(api)
    const charge = (await api.post('/charges', { customer_id: customer.id, amount: 500 })).json()
    return { api, charge, providerChargeId: ctx.provider.charges.at(-1)!.id }
  }

  it('rejects an unsigned charge.succeeded event and does not credit the merchant', async () => {
    const { api, charge, providerChargeId } = await pendingCharge()

    const res = await sendWebhook(ctx, providerEvent('charge.succeeded', { id: providerChargeId }), { signature: null })

    expect(res.statusCode).toBe(401)
    expect((await api.get(`/charges/${charge.id}`)).json().status).toBe('pending')
    expect(await balanceOf(api)).toBe(0)
  })

  it('rejects an event signed with the wrong secret', async () => {
    const { api, providerChargeId } = await pendingCharge()

    const res = await sendWebhook(ctx, providerEvent('charge.succeeded', { id: providerChargeId }), {
      secret: 'whsec_attacker_guess',
    })

    expect(res.statusCode).toBe(401)
    expect(await balanceOf(api)).toBe(0)
  })

  it('rejects a correctly signed event that is older than the tolerance window (replay)', async () => {
    const { api, providerChargeId } = await pendingCharge()
    const oneHourAgo = Math.floor(Date.now() / 1000) - 3600

    const res = await sendWebhook(ctx, providerEvent('charge.succeeded', { id: providerChargeId }), {
      timestamp: oneHourAgo,
    })

    expect(res.statusCode).toBe(401)
    expect(await balanceOf(api)).toBe(0)
  })
})
