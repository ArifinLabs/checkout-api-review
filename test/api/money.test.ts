import { describe, expect, it } from 'vitest'
import { feeCents, toCents } from '../../src/money.js'

describe('money', () => {
  it.each([
    [19.99, 1999],
    [0.1, 10],
    [0.3, 30],
    [1_000_000, 100_000_000],
  ])('converts %d to %d cents', (amount, cents) => {
    expect(toCents(amount)).toBe(cents)
  })

  it.each([1.005, 0.001, 0, -5, Number.NaN, Number.POSITIVE_INFINITY])('rejects %d', (amount) => {
    expect(() => toCents(amount)).toThrow(/at most 2 decimal places/)
  })

  it('charges 2.9% rounded half-up plus 30 cents', () => {
    expect(feeCents(10_000)).toBe(320) // 290 + 30
    expect(feeCents(500)).toBe(45) // 14.5 -> 15, + 30
    expect(feeCents(7_000)).toBe(233) // 203 + 30
  })
})
