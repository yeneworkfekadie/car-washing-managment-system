import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  createBookingSchema,
  bookingStatusUpdateSchema,
  assertBookingTransition,
  CANCEL_FULL_REFUND_HOURS,
} from '@cwms/shared';
import type { BookingStatus, UserRole } from '@cwms/shared';
import { query, withTransaction } from '../db.js';
import { ok, fail } from '../lib/envelope.js';
import { validateBody, validateQuery } from '../lib/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { rateLimit } from '../lib/ratelimit.js';
import { auditLog } from '../lib/audit.js';
import { createBookingCheckoutSession, createRefund, stripeEnabled } from '../lib/stripe.js';
import {
  createBookingAtomic,
  getSlotAvailability,
  findAvailableBayNow,
  SlotConflictError,
  BookingValidationError,
} from '../lib/bookings.js';
import { broadcastEvent } from '../lib/ws.js';
import { enqueueEmail } from '../workers/notifications.js';
import { config } from '../config.js';

const STAFF: UserRole[] = ['ATTENDANT', 'MANAGER', 'ADMIN'];
const CANCEL_ROLES: UserRole[] = ['CUSTOMER', 'MANAGER', 'ADMIN'];

const availabilityQuerySchema = z.object({
  slotTime: z.string().datetime({ offset: true }),
});

const cancelSchema = z.object({ reason: z.string().max(500).optional() }).optional();

const listQuerySchema = z.object({
  status: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

interface BookingRow {
  id: string;
  user_id: string;
  vehicle_id: string;
  service_id: string;
  bay_id: string | null;
  status: BookingStatus;
  scheduled_time: Date | null;
  hold_expires_at: Date | null;
  is_walk_in: boolean;
  staging_stall_id: string | null;
  total_amount_cents: number | null;
  notes: string | null;
  started_at: Date | null;
  completed_at: Date | null;
  created_at: Date;
}

function toBookingDto(b: BookingRow) {
  return {
    id: b.id,
    userId: b.user_id,
    vehicleId: b.vehicle_id,
    serviceId: b.service_id,
    bayId: b.bay_id,
    status: b.status,
    scheduledTime: b.scheduled_time?.toISOString() ?? null,
    holdExpiresAt: b.hold_expires_at?.toISOString() ?? null,
    isWalkIn: b.is_walk_in,
    stagingStallId: b.staging_stall_id,
    totalAmountCents: b.total_amount_cents,
    notes: b.notes,
    startedAt: b.started_at?.toISOString() ?? null,
    completedAt: b.completed_at?.toISOString() ?? null,
    createdAt: b.created_at.toISOString(),
  };
}

const BOOKING_COLS = `id, user_id, vehicle_id, service_id, bay_id, status, scheduled_time,
  hold_expires_at, is_walk_in, staging_stall_id, total_amount_cents, notes,
  started_at, completed_at, created_at`;

function isStaff(role: UserRole) {
  return STAFF.includes(role);
}

export async function bookingRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);
  app.addHook('preHandler', rateLimit({ name: 'bookings', limit: 10, windowSeconds: 60, keyBy: 'ip' }));

  // GET /api/v1/bookings/availability?slotTime=ISO
  app.get('/availability', { preValidation: validateQuery(availabilityQuerySchema) }, async (request, reply) => {
    const { slotTime } = request.query as { slotTime: string };
    const result = await getSlotAvailability(new Date(slotTime));
    return ok(reply, result);
  });

  // POST /api/v1/bookings
  app.post('/', { preValidation: validateBody(createBookingSchema) }, async (request, reply) => {
    const body = request.body as {
      vehicleId: string; serviceId: string; addOnIds?: string[];
      slotTime: string; promoCode?: string;
    };
    const user = request.user!;

    // Customers may only book their own vehicles; staff may book for anyone
    if (!isStaff(user.role)) {
      const v = await query<{ user_id: string }>(`SELECT user_id FROM vehicles WHERE id = $1`, [body.vehicleId]);
      if (!v.rows[0] || v.rows[0].user_id !== user.sub) {
        return fail(reply, 403, 'UNAUTHORIZED_ROLE', 'Vehicle does not belong to you');
      }
    }

    let created;
    try {
      created = await createBookingAtomic({
        userId: user.sub,
        vehicleId: body.vehicleId,
        serviceId: body.serviceId,
        addOnIds: body.addOnIds ?? [],
        slotTime: new Date(body.slotTime),
        taxRate: config.taxRate,
      });
    } catch (err) {
      if (err instanceof SlotConflictError) return fail(reply, 409, 'SLOT_CONFLICT', err.message);
      if (err instanceof BookingValidationError) {
        return fail(reply, err.statusCode, err.code, err.message);
      }
      throw err;
    }

    const { rows: userRows } = await query<{ email: string }>(`SELECT email FROM users WHERE id = $1`, [user.sub]);
    const checkout = await createBookingCheckoutSession({
      bookingId: created.id,
      userId: user.sub,
      vehicleId: body.vehicleId,
      customerEmail: userRows[0]?.email ?? '',
      amountCents: created.totalAmountCents,
      description: `Car wash booking ${created.id}`,
      lineItems: created.lineItems,
      allowPromotionCodes: Boolean(body.promoCode) || true,
    });

    return ok(
      reply,
      {
        bookingId: created.id,
        status: 'CREATED',
        bayId: created.bayId,
        totalAmountCents: created.totalAmountCents,
        holdExpiresAt: created.holdExpiresAt.toISOString(),
        stripeCheckoutUrl: checkout.url,
        checkoutSessionId: checkout.id,
        stripeEnabled,
      },
      201
    );
  });

  // GET /api/v1/bookings
  app.get('/', { preValidation: validateQuery(listQuerySchema) }, async (request, reply) => {
    const q = request.query as { status?: string; page: number; limit: number };
    const staff = isStaff(request.user!.role);
    const where: string[] = [];
    const params: unknown[] = [];
    if (!staff) {
      params.push(request.user!.sub);
      where.push(`user_id = $${params.length}`);
    }
    if (q.status) {
      params.push(q.status);
      where.push(`status = $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const offset = (q.page - 1) * q.limit;
    params.push(q.limit, offset);
    const { rows } = await query<BookingRow>(
      `SELECT ${BOOKING_COLS} FROM bookings ${whereSql}
       ORDER BY scheduled_time DESC NULLS LAST LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return ok(reply, rows.map(toBookingDto));
  });

  // GET /api/v1/bookings/:id
  app.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { rows } = await query<BookingRow>(`SELECT ${BOOKING_COLS} FROM bookings WHERE id = $1`, [id]);
    const booking = rows[0];
    if (!booking) return fail(reply, 404, 'NOT_FOUND', 'Booking not found');
    if (!isStaff(request.user!.role) && booking.user_id !== request.user!.sub) {
      return fail(reply, 404, 'NOT_FOUND', 'Booking not found');
    }

    const [addOns, vehicle, service, payment] = await Promise.all([
      query(
        `SELECT ao.id, ao.name, bao.price_at_booking_cents AS price_cents
         FROM booking_add_ons bao JOIN add_ons ao ON ao.id = bao.add_on_id
         WHERE bao.booking_id = $1`,
        [id]
      ),
      query(`SELECT id, make, model, year, license_plate, size_category FROM vehicles WHERE id = $1`, [booking.vehicle_id]),
      query(`SELECT id, name, base_price_cents, duration_minutes FROM services WHERE id = $1`, [booking.service_id]),
      query(
        `SELECT id, stripe_checkout_session_id, stripe_payment_intent_id, amount_cents, status,
                refund_amount_cents, currency, created_at
         FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [id]
      ),
    ]);

    return ok(reply, {
      ...toBookingDto(booking),
      addOns: addOns.rows,
      vehicle: vehicle.rows[0] ?? null,
      service: service.rows[0] ?? null,
      payment: payment.rows[0] ?? null,
    });
  });

  // POST /api/v1/bookings/:id/cancel — >=2h before slot: 100% refund; <2h: 50%
  app.post('/:id/cancel', { preValidation: validateBody(cancelSchema) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { reason } = (request.body ?? {}) as { reason?: string };
    const user = request.user!;

    const { rows } = await query<BookingRow & { bay_status: string | null }>(
      `SELECT b.*, bay.status AS bay_status FROM bookings b
       LEFT JOIN bays bay ON bay.id = b.bay_id WHERE b.id = $1`,
      [id]
    );
    const booking = rows[0];
    if (!booking) return fail(reply, 404, 'NOT_FOUND', 'Booking not found');
    if (!isStaff(user.role) && booking.user_id !== user.sub) {
      return fail(reply, 404, 'NOT_FOUND', 'Booking not found');
    }
    if (user.role === 'ATTENDANT' && booking.user_id !== user.sub) {
      return fail(reply, 403, 'UNAUTHORIZED_ROLE', 'Attendants cannot cancel customer bookings');
    }

    try {
      assertBookingTransition(booking.status, 'CANCELLED');
    } catch {
      return fail(reply, 422, 'INVALID_STATE_TRANSITION', `Cannot cancel booking in status ${booking.status}`);
    }

    const { rows: payRows } = await query<{
      id: string; stripe_payment_intent_id: string | null; amount_cents: number;
      refund_amount_cents: number; status: string;
    }>(
      `SELECT id, stripe_payment_intent_id, amount_cents, refund_amount_cents, status
       FROM payments WHERE booking_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [id]
    );
    const payment = payRows[0];

    // Determine refund: only for paid CONFIRMED bookings
    let refundCents = 0;
    let refundPercent = 0;
    if (booking.status === 'CONFIRMED' && payment?.status === 'PAID' && booking.scheduled_time) {
      const hoursUntil = (new Date(booking.scheduled_time).getTime() - Date.now()) / 3_600_000;
      refundPercent = hoursUntil >= CANCEL_FULL_REFUND_HOURS ? 100 : 50;
      const alreadyRefunded = payment.refund_amount_cents ?? 0;
      refundCents = Math.max(0, Math.round((payment.amount_cents * refundPercent) / 100) - alreadyRefunded);
    }

    // Call Stripe refund first (idempotent-ish via payment intent)
    let stripeRefundId: string | null = null;
    if (refundCents > 0 && payment?.stripe_payment_intent_id) {
      const refund = await createRefund({
        paymentIntentId: payment.stripe_payment_intent_id,
        amountCents: refundCents,
        reason: reason ?? 'Booking cancelled',
      });
      stripeRefundId = refund.id;
    }

    await withTransaction(async (client) => {
      await client.query(`UPDATE bookings SET status = 'CANCELLED' WHERE id = $1`, [id]);
      if (payment && refundCents > 0) {
        const newRefunded = payment.refund_amount_cents + refundCents;
        const newStatus = newRefunded >= payment.amount_cents ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
        await client.query(
          `UPDATE payments SET refund_amount_cents = $2, status = $3 WHERE id = $1`,
          [payment.id, newRefunded, newStatus]
        );
      }
      await auditLog(
        {
          actorUserId: user.sub,
          action: 'BOOKING_CANCELLED',
          entityType: 'booking',
          entityId: id,
          ipAddress: request.ip,
          changes: { reason, refundCents, refundPercent, stripeRefundId, priorStatus: booking.status },
        },
        client
      );
    });

    setImmediate(async () => {
      try {
        const { rows } = await query<{ email: string; name: string }>(
          `SELECT email, name FROM users WHERE id = $1`, [booking.user_id]
        );
        const c = rows[0];
        if (c) {
          await enqueueEmail(
            c.email,
            'Booking cancelled — CWMS',
            `Hi ${c.name}, your booking has been cancelled. Refund of $${(refundCents / 100).toFixed(2)} issued if applicable.`
          );
        }
      } catch { /* notification is best-effort */ }
    });

    return ok(reply, { cancelled: true, refundCents, refundPercent });
  });

  // PATCH /api/v1/bookings/:id/status — staff only
  app.patch('/:id/status', { preValidation: validateBody(bookingStatusUpdateSchema) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { status, reason } = request.body as { status: BookingStatus; reason?: string };
    const user = request.user!;
    if (!isStaff(user.role)) {
      return fail(reply, 403, 'UNAUTHORIZED_ROLE', 'Staff role required');
    }

    const result = await withTransaction(async (client) => {
      const { rows } = await client.query<BookingRow>(
        `SELECT ${BOOKING_COLS} FROM bookings WHERE id = $1 FOR UPDATE`,
        [id]
      );
      const booking = rows[0];
      if (!booking) return { error: 'NOT_FOUND' as const };
      try {
        assertBookingTransition(booking.status, status);
      } catch {
        return { error: 'INVALID_STATE_TRANSITION' as const, from: booking.status };
      }

      // Resolve bay assignment BEFORE mutating status so failures roll back cleanly
      let assignedBayId: string | null = null;
      if (status === 'IN_PROGRESS' && !booking.bay_id) {
        const free = await findAvailableBayNow(client);
        if (!free) return { error: 'NO_BAYS_AVAILABLE' as const };
        assignedBayId = free.id;
      }

      const tsSet = status === 'IN_PROGRESS' ? ', started_at = NOW()'
        : status === 'COMPLETED' ? ', completed_at = NOW()' : '';
      const params = [id, status];
      if (assignedBayId) params.push(assignedBayId);
      const bayClause = assignedBayId ? `, bay_id = $${params.length}` : '';
      await client.query(`UPDATE bookings SET status = $2${bayClause}${tsSet} WHERE id = $1`, params);

      // Bay side-effects
      if (status === 'IN_PROGRESS') {
        const bayId = booking.bay_id ?? assignedBayId;
        if (bayId) {
          await client.query(
            `UPDATE bays SET status = 'OCCUPIED', current_booking_id = $2, updated_at = NOW() WHERE id = $1`,
            [bayId, id]
          );
        }
      } else if (status === 'COMPLETED') {
        const { rows: fresh } = await client.query<{ bay_id: string | null }>(
          `SELECT bay_id FROM bookings WHERE id = $1`,
          [id]
        );
        const bayId = fresh[0]?.bay_id ?? booking.bay_id;
        if (bayId) {
          await client.query(
            `UPDATE bays SET status = 'AVAILABLE', current_booking_id = NULL, updated_at = NOW() WHERE id = $1`,
            [bayId]
          );
        }
      }

      await auditLog(
        {
          actorUserId: user.sub,
          action: 'BOOKING_STATUS_CHANGE',
          entityType: 'booking',
          entityId: id,
          ipAddress: request.ip,
          changes: { from: booking.status, to: status, reason },
        },
        client
      );
      return { booking };
    });

    if ('error' in result) {
      if (result.error === 'NOT_FOUND') return fail(reply, 404, 'NOT_FOUND', 'Booking not found');
      if (result.error === 'NO_BAYS_AVAILABLE') {
        return fail(reply, 409, 'SLOT_CONFLICT', 'No bay available to start the wash');
      }
      return fail(reply, 422, 'INVALID_STATE_TRANSITION', `Cannot transition ${result.from} -> ${status}`);
    }
    await broadcastEvent('booking.status_changed', { bookingId: id, status });
    return ok(reply, { id, status });
  });
}
