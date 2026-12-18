import { describe, expect, it } from 'vitest'
import { signPayload } from '../../provider-mock/src/signature.js'
import { verifyWebhookSignature } from '../../src/webhook-signature.js'

const secret = 'whsec_unit'
const body = '{"id":"evt_1","type":"charge.succeeded"}'
const now = 1_800_000_000

describe('verifyWebhookSignature', () => {
  it('accepts a valid signature', () => {
    expect(verifyWebhookSignature(secret, signPayload(secret, body, now), body, now)).toBe(true)
  })

  it('accepts any matching v1 during secret rotation', () => {
    const valid = signPayload(secret, body, now).split(',')[1]
    expect(verifyWebhookSignature(secret, `t=${now},v1=${'0'.repeat(64)},${valid}`, body, now)).toBe(true)
  })

  it('rejects a modified body', () => {
    expect(verifyWebhookSignature(secret, signPayload(secret, body, now), body.replace('evt_1', 'evt_2'), now)).toBe(false)
  })

  it('rejects timestamps outside the tolerance window', () => {
    expect(verifyWebhookSignature(secret, signPayload(secret, body, now - 301), body, now)).toBe(false)
    expect(verifyWebhookSignature(secret, signPayload(secret, body, now + 301), body, now)).toBe(false)
  })

  it.each(['', 't=abc,v1=00', `t=${now}`, 'v1=00', `t=${now},v1=zz`])('rejects malformed header %j', (header) => {
    expect(verifyWebhookSignature(secret, header, body, now)).toBe(false)
  })

  it('rejects when no secret is configured', () => {
    expect(verifyWebhookSignature('', signPayload('', body, now), body, now)).toBe(false)
  })
})
