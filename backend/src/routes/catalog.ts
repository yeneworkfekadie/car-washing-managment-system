import type { FastifyInstance } from 'fastify';
import { query } from '../db.js';
import { ok } from '../lib/envelope.js';
import { rateLimit } from '../lib/ratelimit.js';

/** Public service & add-on catalog — 100 req/min per IP. */
export async function catalogRoutes(app: FastifyInstance) {
  app.addHook('preHandler', rateLimit({ name: 'catalog', limit: 100, windowSeconds: 60, keyBy: 'ip' }));

  app.get('/services', async (_request, reply) => {
    const { rows } = await query(
      `SELECT id, name, description, base_price_cents, duration_minutes, is_active
       FROM services WHERE is_active ORDER BY base_price_cents`
    );
    return ok(reply, rows.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      basePriceCents: s.base_price_cents,
      durationMinutes: s.duration_minutes,
      isActive: s.is_active,
    })));
  });

  app.get('/add-ons', async (_request, reply) => {
    const { rows } = await query(
      `SELECT id, name, price_cents, duration_minutes, is_active
       FROM add_ons WHERE is_active ORDER BY price_cents`
    );
    return ok(reply, rows.map((a) => ({
      id: a.id,
      name: a.name,
      priceCents: a.price_cents,
      durationMinutes: a.duration_minutes,
      isActive: a.is_active,
    })));
  });
}
