import type { FastifyInstance } from 'fastify'

export async function customerRoutes(app: FastifyInstance) {
  app.post<{ Body: { email: string; name?: string } }>(
    '/customers',
    {
      schema: {
        body: {
          type: 'object',
          required: ['email'],
          properties: {
            email: { type: 'string', format: 'email' },
            name: { type: 'string', maxLength: 200 },
          },
        },
      },
    },
    async (req, reply) => {
      const { rows } = await app.db.query(
        `INSERT INTO customers (merchant_id, email, name) VALUES ($1, $2, $3)
         RETURNING id, email, name, created_at`,
        [req.merchant!.id, req.body.email, req.body.name ?? null],
      )
      return reply.code(201).send(rows[0])
    },
  )

  app.get<{ Params: { id: string } }>(
    '/customers/:id',
    { schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } },
    async (req, reply) => {
      const { rows } = await app.db.query(
        'SELECT id, email, name, created_at FROM customers WHERE id = $1 AND merchant_id = $2',
        [req.params.id, req.merchant!.id],
      )
      if (!rows[0]) return reply.code(404).send({ error: 'customer_not_found' })
      return rows[0]
    },
  )
}
