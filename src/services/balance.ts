import type { Db } from '../db.js'

export const FEE_RATE = 0.029
export const FEE_FIXED = 0.3

export function netOfFees(amount: number): number {
  const fee = amount * FEE_RATE + FEE_FIXED
  return amount - fee
}

export async function getBalance(db: Db, merchantId: string): Promise<number> {
  const { rows } = await db.query<{ balance: string }>('SELECT balance FROM merchants WHERE id = $1', [merchantId])
  return Number(rows[0]?.balance ?? 0)
}

export async function adjustBalance(db: Db, merchantId: string, delta: number): Promise<number> {
  const current = await getBalance(db, merchantId)
  const next = current + delta
  await db.query('UPDATE merchants SET balance = $1 WHERE id = $2', [next, merchantId])
  return next
}

export async function creditSucceededCharge(db: Db, providerChargeId: string) {
  const { rows } = await db.query(
    `UPDATE charges SET status = 'succeeded', updated_at = now()
     WHERE provider_charge_id = $1
     RETURNING id, merchant_id, amount`,
    [providerChargeId],
  )
  const charge = rows[0]
  if (!charge) return null

  await adjustBalance(db, charge.merchant_id, netOfFees(Number(charge.amount)))
  return charge
}
