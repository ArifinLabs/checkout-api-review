import { buildApp } from './app.js'
import { loadConfig } from './config.js'
import { createPool } from './db.js'

const config = loadConfig()
const db = createPool(config.databaseUrl)
const app = await buildApp({ config, db })

app.addHook('onClose', async () => {
  await db.end()
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    app.close().then(() => process.exit(0))
  })
}

await app.listen({ port: config.port, host: '0.0.0.0' })
