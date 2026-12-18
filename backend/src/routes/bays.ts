import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assertBayTransition } from '@cwms/shared';
import type { UserRole } from '@cwms/shared';
import { query, withTransaction } from '../db.js';
import { ok, fail } from '../lib/envelope.js';
import { validateBody } from '../lib/validate.js';
import { requireRole } from '../middleware/auth.js';
import { rateLimit } from '../lib/ratelimit.js';
import { auditLog } from '../lib/audit.js';
import { broadcastEvent } from '../lib/ws.js';
import { findFreeBay } from '../lib/bookings.js';
import type { PoolClient } from 'pg';

const MANAGER_STAFF: UserRole[] = ['MANAGER', 'ADMIN'];

const bayStatusSchema = z.object({
  status: z.enum(['AVAILABLE', 'OCCUPIED', 'MAINTENANCE']),
});

interface BayRow {
  id: string;
  bay_number: number;
  name: string | null;
  status: string;
  current_booking_id: string | null;
  updated_at: Date;
}

/**
 * Reassign future CREATED/CONFIRMED bookings off a bay going into
 * MAINTENANCE. Returns list of {bookingId, fromBayId, toBayId}.
 */
async function reassignBookingsOffBay(
  client: PoolClient,
  bayId: string,
  targetBayNumber: number
): Promise<{ bookingId: string; toBayId: string; toBayNumber: number }[]> {
  const { rows: bookings } = await client.query<{
    id: string;
    scheduled_time: Date | null;
    service_minutes: number;
    addon_minutes: number;
  }>(
    `SELECT b.id, b.scheduled_time,
            s.duration_minutes AS service_minutes,
            COALESCE((
              SELECT SUM(ao.duration_minutes)::int
              FROM booking_add_ons bao JOIN add_ons ao ON ao.id = bao.add_on_id
              WHERE bao.booking_id = b.id
            ), 0) AS addon_minutes
     FROM bookings b JOIN services s ON s.id = b.service_id
     WHERE b.bay_id = $1 AND b.status IN ('CREATED','CONFIRMED')
       AND b.scheduled_time IS NOT NULL`,
    [bayId]
  );

  const moved: { bookingId: string; toBayId: string; toBayNumber: number }[] = [];
  for (const b of bookings) {
    const duration = b.service_minutes + b.addon_minutes;
    const alt = await findFreeBay(client, b.scheduled_time!, duration, {
      excludeBayIds: [bayId],
      preferredBayNumber: targetBayNumber,
    });
    if (!alt) continue; // leave booking; reported in response
    await client.query(`UPDATE bookings SET bay_id = $2 WHERE id = $1`, [b.id, alt.id]);
    moved.push({ bookingId: b.id, toBayId: alt.id, toBayNumber: alt.bay_number });
  }
  return moved;
}

export async function bayRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireRole('ATTENDANT', 'MANAGER', 'ADMIN'));
  app.addHook('preHandler', rateLimit({ name: 'bays', limit: 60, windowSeconds: 60, keyBy: 'ip' }));

  // GET /api/v1/bays — board state for POS/manager
  app.get('/', async (_request, reply) => {
    const { rows } = await query<BayRow & { current_booking_status: string | null }>(
      `SELECT bay.id, bay.bay_number, bay.name, bay.status, bay.current_booking_id,
              bay.updated_at, b.status AS current_booking_status
       FROM bays bay
       LEFT JOIN bookings b ON b.id = bay.current_booking_id
       ORDER BY bay.bay_number`
    );
    return ok(reply, rows.map((b) => ({
      id: b.id,
      bayNumber: b.bay_number,
      name: b.name,
      status: b.status,
      currentBookingId: b.current_booking_id,
      currentBookingStatus: b.current_booking_status,
      updatedAt: b.updated_at.toISOString(),
    })));
  });

  // PATCH /api/v1/bays/:id/status — MANAGER/ADMIN only
  app.patch('/:id/status', { preValidation: validateBody(bayStatusSchema) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { status } = request.body as { status: string };
    const user = request.user!;
    if (!MANAGER_STAFF.includes(user.role)) {
      return fail(reply, 403, 'UNAUTHORIZED_ROLE', 'Manager or admin role required');
    }

    const result = await withTransaction(async (client) => {
      const { rows } = await client.query<BayRow>(
        `SELECT id, bay_number, name, status, current_booking_id, updated_at
         FROM bays WHERE id = $1 FOR UPDATE`,
        [id]
      );
      const bay = rows[0];
      if (!bay) return { error: 'NOT_FOUND' as const };
      try {
        assertBayTransition(bay.status, status);
      } catch {
        return { error: 'INVALID_STATE_TRANSITION' as const, from: bay.status };
      }

      let reassigned: { bookingId: string; toBayId: string; toBayNumber: number }[] = [];
      if (status === 'MAINTENANCE') {
        reassigned = await reassignBookingsOffBay(client, id, bay.bay_number);
      }

      await client.query(
        `UPDATE bays SET status = $2::varchar, updated_at = NOW(),
           current_booking_id = CASE WHEN $2::varchar = 'AVAILABLE' THEN NULL ELSE current_booking_id END
         WHERE id = $1`,
        [id, status]
      );

      await auditLog(
        {
          actorUserId: user.sub,
          action: 'BAY_STATUS_CHANGE',
          entityType: 'bay',
          entityId: id,
          ipAddress: request.ip,
          changes: { from: bay.status, to: status, reassigned },
        },
        client
      );
      return { bay, reassigned };
    });

    if ('error' in result) {
      if (result.error === 'NOT_FOUND') return fail(reply, 404, 'NOT_FOUND', 'Bay not found');
      return fail(reply, 422, 'INVALID_STATE_TRANSITION', `Cannot transition ${result.from} -> ${status}`);
    }

    await broadcastEvent('bay.status_changed', {
      bayId: id,
      bayNumber: result.bay.bay_number,
      status,
    });
    for (const r of result.reassigned) {
      await broadcastEvent('booking.reassigned', {
        bookingId: r.bookingId,
        fromBayId: id,
        toBayId: r.toBayId,
        toBayNumber: r.toBayNumber,
        reason: 'bay_maintenance',
      });
    }

    return ok(reply, { id, status, reassigned: result.reassigned });
  });
}
