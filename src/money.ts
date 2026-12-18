/** Card fee: 2.9% (in basis points) + 30 cents, per settled charge. */
const FEE_BPS = 290
const FEE_FIXED_CENTS = 30

export class InvalidAmountError extends Error {
  readonly statusCode = 400
  readonly code = 'INVALID_AMOUNT'
}

/**
 * Converts an API amount in major units (19.99) to integer cents.
 * Rejects anything that is not an exact, positive number of cents
 * instead of silently rounding it.
 */
export function toCents(amount: number): number {
  const scaled = amount * 100
  const cents = Math.round(scaled)
  if (!Number.isSafeInteger(cents) || cents <= 0 || Math.abs(scaled - cents) > 1e-6) {
    throw new InvalidAmountError('amount must be positive with at most 2 decimal places')
  }
  return cents
}

/** For API responses only; never do arithmetic on the result. */
export function fromCents(cents: number): number {
  return cents / 100
}

/** Fee in cents, percentage part rounded half-up to the cent. */
export function feeCents(amountCents: number): number {
  return Math.floor((amountCents * FEE_BPS + 5_000) / 10_000) + FEE_FIXED_CENTS
}
