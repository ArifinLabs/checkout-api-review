import { randomBytes } from 'node:crypto'
import type { ProviderClient } from '../../src/services/provider-client.js'

const id = (prefix: string) => `${prefix}_${randomBytes(8).toString('hex')}`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export interface FakeProvider extends ProviderClient {
  charges: { id: string; amount: number; currency: string; reference: string }[]
  refunds: { id: string; charge: string; amount: number; reference: string }[]
  latencyMs: number
  failRefunds: boolean
  reset(): void
}

export function createFakeProvider(): FakeProvider {
  const fake: FakeProvider = {
    charges: [],
    refunds: [],
    latencyMs: 0,
    failRefunds: false,
    reset() {
      fake.charges.length = 0
      fake.refunds.length = 0
      fake.latencyMs = 0
      fake.failRefunds = false
    },
    async createCharge(input) {
      await sleep(fake.latencyMs)
      const charge = { id: id('ch'), ...input }
      fake.charges.push(charge)
      return { id: charge.id, status: 'pending' }
    },
    async createRefund(input) {
      await sleep(fake.latencyMs)
      if (fake.failRefunds) throw new Error('provider unavailable')
      const refund = { id: id('re'), ...input }
      fake.refunds.push(refund)
      return { id: refund.id, status: 'succeeded' }
    },
  }
  return fake
}
