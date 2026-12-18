import type { Db, Tx } from '../db.js'
import { feeCents } from '../money.js'

export async function getBalanceCents(db: Db, merchantId: string): Promise<number> {
  const { rows } = await db.query<{ balance_cents: number }>('SELECT balance_cents FROM merchants WHERE id = $1', [
    merchantId,
  ])
  return rows[0]?.balance_cents ?? 0
}

/** Atomic increment: the database applies the delta, so concurrent writers cannot overwrite each other. */
export async function adjustBalance(db: Db | Tx, merchantId: string, deltaCents: number): Promise<number> {
  const { rows } = await db.query<{ balance_cents: number }>(
    'UPDATE merchants SET balance_cents = balance_cents + $1 WHERE id = $2 RETURNING balance_cents',
    [deltaCents, merchantId],
  )
  return rows[0]!.balance_cents
}

/** Debits only if the funds are there, in one statement. Returns false when the balance is insufficient. */
export async function debitBalance(tx: Tx, merchantId: string, amountCents: number): Promise<boolean> {
  const { rowCount } = await tx.query(
    'UPDATE merchants SET balance_cents = balance_cents - $1 WHERE id = $2 AND balance_cents >= $1',
    [amountCents, merchantId],
  )
  return rowCount === 1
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
