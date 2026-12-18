import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import type { TestProject } from 'vitest/node'
import { createPool } from '../src/db.js'
import { migrate } from '../src/migrate.js'

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string
  }
}

let container: StartedPostgreSqlContainer

export async function setup(project: TestProject) {
  container = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('checkout_test')
    .withUsername('checkout')
    .withPassword('pg-Secret-7f3a91')
    .start()

  const url = container.getConnectionUri()
  const db = createPool(url)
  await migrate(db)
  await db.end()

  project.provide('databaseUrl', url)
}

export async function teardown() {
  await container?.stop()
}
