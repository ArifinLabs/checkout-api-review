import type { Db } from '../db.js'
import { feeCents } from '../money.js'

export async function getBalanceCents(db: Db, merchantId: string): Promise<number> {
  const { rows } = await db.query<{ balance_cents: number }>('SELECT balance_cents FROM merchants WHERE id = $1', [
    merchantId,
  ])
  return rows[0]?.balance_cents ?? 0
}

export async function adjustBalance(db: Db, merchantId: string, deltaCents: number): Promise<number> {
  const current = await getBalanceCents(db, merchantId)
  const next = current + deltaCents
  await db.query('UPDATE merchants SET balance_cents = $1 WHERE id = $2', [next, merchantId])
  return next
}

export async function creditSucceededCharge(db: Db, providerChargeId: string) {
  const { rows } = await db.query<{ id: string; merchant_id: string; amount_cents: number }>(
    `UPDATE charges SET status = 'succeeded', updated_at = now()
     WHERE provider_charge_id = $1
     RETURNING id, merchant_id, amount_cents`,
    [providerChargeId],
  )
  const charge = rows[0]
  if (!charge) return null

  await adjustBalance(db, charge.merchant_id, charge.amount_cents - feeCents(charge.amount_cents))
  return charge
}
