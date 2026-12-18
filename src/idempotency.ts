import { createHash } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'

const MAX_KEY_LENGTH = 255

/**
 * Idempotency-Key support for routes marked `config: { idempotent: true }`.
 *
 * preHandler claims the key with an INSERT ... ON CONFLICT DO NOTHING, so two concurrent
 * requests with the same key cannot both run the handler. A repeated key replays the stored
 * response; the same key with a different request is rejected. onSend stores the response,
 * or releases the key on a 5xx so the client can retry.
 */
export async function idempotencyPreHandler(req: FastifyRequest, reply: FastifyReply) {
  if (!req.routeOptions.config?.idempotent) return

  const key = req.headers['idempotency-key']
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) {
    return reply.code(400).send({ error: 'idempotency_key_required' })
  }

  const merchantId = req.merchant!.id
  const path = req.routeOptions.url!
  const requestHash = createHash('sha256').update(JSON.stringify(req.body ?? null)).digest('hex')

  const claimed = await req.server.db.query(
    `INSERT INTO idempotency_keys (merchant_id, key, request_method, request_path, request_hash)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [merchantId, key, req.method, path, requestHash],
  )
  if (claimed.rowCount === 1) {
    req.idempotencyKey = key
    return
  }

  const { rows } = await req.server.db.query(
    'SELECT request_method, request_path, request_hash, response_code, response_body FROM idempotency_keys WHERE merchant_id = $1 AND key = $2',
    [merchantId, key],
  )
  const stored = rows[0]
  if (!stored) {
    // Released by a failed attempt between our INSERT and SELECT; let the client retry.
    return reply.code(409).send({ error: 'idempotency_key_in_use' })
  }
  if (stored.request_method !== req.method || stored.request_path !== path || stored.request_hash !== requestHash) {
    return reply.code(422).send({ error: 'idempotency_key_reused' })
  }
  if (stored.response_code === null) {
    return reply.code(409).send({ error: 'idempotency_key_in_use' })
  }
  return reply
    .code(stored.response_code)
    .header('idempotent-replayed', 'true')
    .type('application/json; charset=utf-8')
    .send(stored.response_body)
}

export async function idempotencyOnSend(req: FastifyRequest, reply: FastifyReply, payload: unknown) {
  const key = req.idempotencyKey
  if (!key) return payload

  const merchantId = req.merchant!.id
  if (reply.statusCode >= 500) {
    await req.server.db.query('DELETE FROM idempotency_keys WHERE merchant_id = $1 AND key = $2', [merchantId, key])
  } else {
    await req.server.db.query(
      'UPDATE idempotency_keys SET response_code = $1, response_body = $2 WHERE merchant_id = $3 AND key = $4',
      [reply.statusCode, typeof payload === 'string' ? payload : JSON.stringify(payload), merchantId, key],
    )
  }
  return payload
}
