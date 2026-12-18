import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Merchant } from './types.js'

export async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  if (req.routeOptions.config?.public) return

  const header = req.headers.authorization
  if (!header?.startsWith('Bearer ')) {
    return reply.code(401).send({ error: 'unauthorized' })
  }

  const { rows } = await req.server.db.query<Merchant>('SELECT id, name FROM merchants WHERE api_key = $1', [
    header.slice('Bearer '.length),
  ])
  if (!rows[0]) {
    return reply.code(401).send({ error: 'unauthorized' })
  }
  req.merchant = rows[0]
}
