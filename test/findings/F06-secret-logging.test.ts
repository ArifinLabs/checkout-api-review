import { Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { useTestApp } from '../helpers/context.js'

const lines: string[] = []
const stream = new Writable({
  write(chunk, _enc, done) {
    lines.push(chunk.toString())
    done()
  },
})

// F-06 (High): the full config, including credentials, is written to the application log at startup.
describe('F-06 secrets in logs', () => {
  const ctx = useTestApp({ logger: { level: 'info', stream } })

  it('never writes the provider key, webhook secret or database password to logs', async () => {
    await ctx.app.inject({ method: 'GET', url: '/health' })
    const output = lines.join('')
    const dbPassword = new URL(ctx.config.databaseUrl).password

    expect(output.length).toBeGreaterThan(0)
    expect(output).not.toContain(ctx.config.providerApiKey)
    expect(output).not.toContain(ctx.config.webhookSecret)
    expect(output).not.toContain(dbPassword)
  })
})
