import pg from 'pg'

export type Db = pg.Pool
export type Tx = pg.PoolClient

// bigint columns hold money in cents; parse them as numbers but refuse silent precision loss.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => {
  const n = Number(value)
  if (!Number.isSafeInteger(n)) throw new RangeError(`int8 value ${value} exceeds Number.MAX_SAFE_INTEGER`)
  return n
})

export function createPool(connectionString: string): Db {
  return new pg.Pool({ connectionString, max: 10 })
}

export async function withTransaction<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect()
  try {
    await tx.query('BEGIN')
    const result = await fn(tx)
    await tx.query('COMMIT')
    return result
  } catch (err) {
    await tx.query('ROLLBACK')
    throw err
  } finally {
    tx.release()
  }
}
