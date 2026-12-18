import { describe, expect, it } from 'vitest'
import { client, createMerchant, useTestApp } from '../helpers/context.js'

describe('customers', () => {
  const ctx = useTestApp()

  it('rejects requests without an API key', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/customers', payload: { email: 'a@example.com' } })
    expect(res.statusCode).toBe(401)
  })

  it('creates and reads a customer', async () => {
    const api = client(ctx.app, await createMerchant(ctx.db))
    const created = await api.post('/customers', { email: 'ada@example.com', name: 'Ada' })
    expect(created.statusCode).toBe(201)

    const fetched = await api.get(`/customers/${created.json().id}`)
    expect(fetched.json()).toMatchObject({ email: 'ada@example.com', name: 'Ada' })
  })

  it('does not expose customers of other merchants', async () => {
    const a = client(ctx.app, await createMerchant(ctx.db))
    const b = client(ctx.app, await createMerchant(ctx.db))
    const created = await a.post('/customers', { email: 'ada@example.com' })
    expect((await b.get(`/customers/${created.json().id}`)).statusCode).toBe(404)
  })
})
