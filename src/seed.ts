import { loadConfig } from './config.js'
import { createPool } from './db.js'

const db = createPool(loadConfig().databaseUrl)

const merchants = [
  { name: 'Acme Outdoor', apiKey: 'mk_demo_acme' },
  { name: 'Bluebird Books', apiKey: 'mk_demo_bluebird' },
]

for (const m of merchants) {
  await db.query('INSERT INTO merchants (name, api_key) VALUES ($1, $2) ON CONFLICT (api_key) DO NOTHING', [
    m.name,
    m.apiKey,
  ])
}
console.log(`seeded ${merchants.length} merchants`)
await db.end()
