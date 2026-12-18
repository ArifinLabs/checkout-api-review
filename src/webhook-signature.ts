import { createHmac, timingSafeEqual } from 'node:crypto'

/** Reject events signed more than 5 minutes away from our clock (replay window). */
export const SIGNATURE_TOLERANCE_SECONDS = 300

/**
 * Verifies a `Provider-Signature: t=<unix>,v1=<hex hmac>` header over `${t}.${rawBody}`.
 * Several v1 entries are accepted so the provider can rotate secrets.
 */
export function verifyWebhookSignature(
  secret: string,
  header: string | undefined,
  rawBody: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret || !header) return false

  let timestamp: number | undefined
  const signatures: string[] = []
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=', 2)
    if (k === 't' && v && /^\d+$/.test(v)) timestamp = Number(v)
    if (k === 'v1' && v) signatures.push(v)
  }
  if (timestamp === undefined || signatures.length === 0) return false
  if (Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false

  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest()
  return signatures.some((sig) => {
    const given = Buffer.from(sig, 'hex')
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
}
