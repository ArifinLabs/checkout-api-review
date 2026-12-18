import type { Db, Tx } from '../db.js'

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

/** Atomic increment: the database applies the delta, so concurrent writers cannot overwrite each other. */
export async function adjustBalance(db: Db | Tx, merchantId: string, delta: number): Promise<number> {
  const { rows } = await db.query<{ balance: string }>(
    'UPDATE merchants SET balance = balance + $1 WHERE id = $2 RETURNING balance',
    [delta, merchantId],
  )
  return Number(rows[0]!.balance)
}

/** Debits only if the funds are there, in one statement. Returns false when the balance is insufficient. */
export async function debitBalance(tx: Tx, merchantId: string, amount: number): Promise<boolean> {
  const { rowCount } = await tx.query(
    'UPDATE merchants SET balance = balance - $1 WHERE id = $2 AND balance >= $1',
    [amount, merchantId],
  )
  return rowCount === 1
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
