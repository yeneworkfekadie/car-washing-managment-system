import type { FastifyInstance } from 'fastify';
import { query } from '../db.js';
import { ok } from '../lib/envelope.js';
import { requireRole } from '../middleware/auth.js';
import { rateLimit } from '../lib/ratelimit.js';
import { SUBSCRIPTION_PLANS } from '../lib/plans.js';

interface AggRow {
  bookings_today: string;
  bookings_this_week: string;
  completed_today: string;
  avg_turnaround_min: string | null;
  revenue_30d_cents: string;
  active_subs: string;
  canceled_subs_30d: string;
  total_subs: string;
  washes_completed_30d: string;
}

export async function adminRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole('MANAGER', 'ADMIN'));
  app.addHook('preHandler', rateLimit({ name: 'admin', limit: 30, windowSeconds: 60, keyBy: 'ip' }));

  /** GET /analytics — throughput, turnaround, MRR, churn for the dashboard. */
  app.get('/analytics', async (_request, reply) => {
    const { rows } = await query<AggRow>(
      `SELECT
        (SELECT COUNT(*) FROM bookings WHERE created_at >= date_trunc('day', NOW())) AS bookings_today,
        (SELECT COUNT(*) FROM bookings WHERE created_at >= date_trunc('week', NOW())) AS bookings_this_week,
        (SELECT COUNT(*) FROM bookings WHERE status = 'COMPLETED' AND completed_at >= date_trunc('day', NOW())) AS completed_today,
        (SELECT AVG(EXTRACT(EPOCH FROM (completed_at - started_at)) / 60.0)
           FROM bookings
          WHERE status = 'COMPLETED' AND completed_at IS NOT NULL AND started_at IS NOT NULL
            AND completed_at >= NOW() - INTERVAL '30 days') AS avg_turnaround_min,
        (SELECT COALESCE(SUM(amount_cents - COALESCE(refund_amount_cents, 0)), 0)
           FROM payments WHERE status IN ('PAID','PARTIALLY_REFUNDED')
            AND created_at >= NOW() - INTERVAL '30 days') AS revenue_30d_cents,
        (SELECT COUNT(*) FROM subscriptions WHERE status = 'ACTIVE') AS active_subs,
        (SELECT COUNT(*) FROM subscriptions WHERE status = 'CANCELED' AND created_at >= NOW() - INTERVAL '30 days') AS canceled_subs_30d,
        (SELECT COUNT(*) FROM subscriptions) AS total_subs,
        (SELECT COUNT(*) FROM bookings WHERE status = 'COMPLETED' AND completed_at >= NOW() - INTERVAL '30 days') AS washes_completed_30d`
    );
    const r = rows[0];

    // MRR: sum monthly price of ACTIVE subscriptions by plan
    const { rows: planRows } = await query<{ plan_id: string | null; n: string }>(
      `SELECT plan_id, COUNT(*) AS n FROM subscriptions WHERE status = 'ACTIVE' GROUP BY plan_id`
    );
    const priceById = new Map(SUBSCRIPTION_PLANS.map((p) => [p.id, p.monthlyPriceCents]));
    const mrrCents = planRows.reduce(
      (sum, row) => sum + (row.plan_id ? (priceById.get(row.plan_id) ?? 0) : 0) * Number(row.n),
      0
    );

    const totalSubs = Number(r.total_subs);
    const canceled30d = Number(r.canceled_subs_30d);

    return ok(reply, {
      throughput: {
        bookingsToday: Number(r.bookings_today),
        bookingsThisWeek: Number(r.bookings_this_week),
        washesCompletedToday: Number(r.completed_today),
        washesCompleted30d: Number(r.washes_completed_30d),
      },
      avgTurnaroundMinutes: r.avg_turnaround_min ? Math.round(Number(r.avg_turnaround_min) * 10) / 10 : null,
      revenue: {
        last30dCents: Number(r.revenue_30d_cents),
      },
      subscriptions: {
        active: Number(r.active_subs),
        mrrCents,
        churnRate30d: totalSubs > 0 ? Math.round((canceled30d / totalSubs) * 1000) / 1000 : 0,
      },
    });
  });
}
