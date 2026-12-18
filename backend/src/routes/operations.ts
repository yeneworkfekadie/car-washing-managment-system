import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { walkInSchema, estimateWaitMinutes, computeTotalPriceCents } from '@cwms/shared';
import type { UserRole, VehicleSizeCategory } from '@cwms/shared';
import { query, withTransaction } from '../db.js';
import { ok, fail } from '../lib/envelope.js';
import { validateBody } from '../lib/validate.js';
import { requireRole } from '../middleware/auth.js';
import { rateLimit } from '../lib/ratelimit.js';
import { auditLog } from '../lib/audit.js';
import { broadcastEvent } from '../lib/ws.js';
import { findAvailableBayNow } from '../lib/bookings.js';
import { config } from '../config.js';

const STAFF: UserRole[] = ['ATTENDANT', 'MANAGER', 'ADMIN'];

interface QueueBooking {
  id: string;
  vehicle_id: string;
  service_id: string;
  status: string;
  created_at: Date;
  notes: string | null;
  license_plate: string | null;
  service_name: string | null;
  service_minutes: number;
}

async function queueSnapshot() {
  const { rows } = await query<QueueBooking>(
    `SELECT b.id, b.vehicle_id, b.service_id, b.status, b.created_at, b.notes,
            v.license_plate, s.name AS service_name, s.duration_minutes AS service_minutes
     FROM bookings b
     LEFT JOIN vehicles v ON v.id = b.vehicle_id
     LEFT JOIN services s ON s.id = b.service_id
     WHERE b.is_walk_in = true AND b.status = 'CHECKED_IN'
     ORDER BY b.created_at ASC`
  );
  const { rows: bayRows } = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM bays WHERE status <> 'MAINTENANCE'`
  );
  const activeBays = Number(bayRows[0]?.n ?? 0);
  const avgMinutes = rows.length
    ? rows.reduce((s, r) => s + (r.service_minutes || 30), 0) / rows.length
    : 30;

  return rows.map((b, i) => ({
    position: i + 1,
    bookingId: b.id,
    licensePlate: b.license_plate,
    serviceName: b.service_name,
    notes: b.notes,
    checkedInAt: b.created_at.toISOString(),
    estimatedWaitMinutes: estimateWaitMinutes({
      queuePosition: i + 1,
      activeOperationalBays: activeBays,
      avgServiceDurationMinutes: Math.round(avgMinutes),
    }),
  }));
}

export async function operationsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole(...STAFF));
  app.addHook('preHandler', rateLimit({ name: 'operations', limit: 60, windowSeconds: 60, keyBy: 'ip' }));

  // POST /api/v1/operations/walk-ins — intake a walk-in customer
  app.post('/walk-ins', { preValidation: validateBody(walkInSchema) }, async (request, reply) => {
    const body = request.body as { vehicleId: string; serviceId: string; addOnIds?: string[]; notes?: string };
    const user = request.user!;

    const created = await withTransaction(async (client) => {
      const svc = await client.query<{ id: string; name: string; base_price_cents: number; duration_minutes: number; is_active: boolean }>(
        `SELECT id, name, base_price_cents, duration_minutes, is_active FROM services WHERE id = $1`,
        [body.serviceId]
      );
      const service = svc.rows[0];
      if (!service?.is_active) return { error: 'NOT_FOUND' as const };

      const veh = await client.query<{ id: string; size_category: string }>(
        `SELECT id, size_category FROM vehicles WHERE id = $1`,
        [body.vehicleId]
      );
      const vehicle = veh.rows[0];
      if (!vehicle) return { error: 'VEHICLE_NOT_FOUND' as const };

      const addOnIds = [...new Set(body.addOnIds ?? [])];
      let addOns: { id: string; price_cents: number; duration_minutes: number }[] = [];
      if (addOnIds.length) {
        const ao = await client.query(
          `SELECT id, price_cents, duration_minutes FROM add_ons WHERE id = ANY($1) AND is_active`,
          [addOnIds]
        );
        if (ao.rows.length !== addOnIds.length) return { error: 'INVALID_ADDONS' as const };
        addOns = ao.rows;
      }

      const pricing = computeTotalPriceCents({
        basePriceCents: service.base_price_cents,
        vehicleSizeCategory: vehicle.size_category as VehicleSizeCategory,
        addOnPricesCents: addOns.map((a) => a.price_cents),
        taxRate: config.taxRate,
      });

      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO bookings
           (user_id, vehicle_id, service_id, bay_id, status, scheduled_time, is_walk_in, notes, total_amount_cents)
         VALUES ($1, $2, $3, NULL, 'CHECKED_IN', NULL, true, $4, $5)
         RETURNING id`,
        [user.sub, body.vehicleId, service.id, body.notes ?? null, pricing.totalCents]
      );
      const bookingId = rows[0].id;

      for (const ao of addOns) {
        await client.query(
          `INSERT INTO booking_add_ons (booking_id, add_on_id, price_at_booking_cents) VALUES ($1,$2,$3)`,
          [bookingId, ao.id, ao.price_cents]
        );
      }
      await client.query(
        `INSERT INTO payments (booking_id, amount_cents, status) VALUES ($1, $2, 'REQUIRES_PAYMENT')`,
        [bookingId, pricing.totalCents]
      );
      await auditLog(
        {
          actorUserId: user.sub,
          action: 'WALK_IN_INTAKE',
          entityType: 'booking',
          entityId: bookingId,
          ipAddress: request.ip,
          changes: { vehicleId: body.vehicleId, serviceId: body.serviceId, totalAmountCents: pricing.totalCents },
        },
        client
      );
      return { bookingId, totalAmountCents: pricing.totalCents };
    });

    if ('error' in created) {
      if (created.error === 'NOT_FOUND') return fail(reply, 404, 'NOT_FOUND', 'Service not found or inactive');
      if (created.error === 'VEHICLE_NOT_FOUND') return fail(reply, 404, 'NOT_FOUND', 'Vehicle not found');
      return fail(reply, 400, 'VALIDATION_ERROR', 'One or more add-ons are invalid');
    }

    const queue = await queueSnapshot();
    const me = queue.find((q) => q.bookingId === created.bookingId);
    await broadcastEvent('queue.updated', { queue });

    return ok(reply, {
      bookingId: created.bookingId,
      status: 'CHECKED_IN',
      totalAmountCents: created.totalAmountCents,
      queuePosition: me?.position ?? null,
      estimatedWaitMinutes: me?.estimatedWaitMinutes ?? null,
    }, 201);
  });

  // GET /api/v1/operations/queue — FIFO walk-in queue with estimates
  app.get('/queue', async (_request, reply) => {
    return ok(reply, await queueSnapshot());
  });

  // GET /api/v1/operations/wait-estimate — front-of-queue estimate
  app.get('/wait-estimate', async (_request, reply) => {
    const queue = await queueSnapshot();
    const front = queue[0] ?? null;
    const { rows: bayRows } = await query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM bays WHERE status <> 'MAINTENANCE'`
    );
    return ok(reply, {
      queueLength: queue.length,
      activeOperationalBays: Number(bayRows[0]?.n ?? 0),
      frontOfQueue: front,
    });
  });

  // GET /api/v1/operations/bays/available-now — bays free for immediate assignment
  app.get('/bays/available-now', async (_request, reply) => {
    const bay = await withTransaction(async (client) => findAvailableBayNow(client));
    return ok(reply, bay);
  });
}
