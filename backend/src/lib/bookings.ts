import { query, withTransaction } from '../db.js';
import { computeTotalPriceCents, isValidSlotTime } from '@cwms/shared';
import type { VehicleSizeCategory } from '@cwms/shared';
import type { PoolClient } from 'pg';

export const ACTIVE_BOOKING_STATUSES = [
  'CREATED',
  'CONFIRMED',
  'CHECKED_IN',
  'IN_PROGRESS',
] as const;

export class SlotConflictError extends Error {
  code = 'SLOT_CONFLICT';
  statusCode = 409;
  constructor() {
    super('No bay available for the requested slot');
  }
}

export class BookingValidationError extends Error {
  code: string;
  statusCode: number;
  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

interface CandidateBay {
  id: string;
  bay_number: number;
}

/** Fetch bookings that could overlap [windowStart, windowEnd] for given bays. */
export async function fetchNearbyBookings(
  client: PoolClient,
  bayIds: string[],
  windowStart: Date,
  windowEnd: Date
) {
  const { rows } = await client.query<{
    id: string;
    bay_id: string;
    scheduled_time: Date;
    service_minutes: number;
    addon_minutes: number;
  }>(
    `SELECT b.id, b.bay_id, b.scheduled_time,
            s.duration_minutes AS service_minutes,
            COALESCE((
              SELECT SUM(ao.duration_minutes)::int
              FROM booking_add_ons bao
              JOIN add_ons ao ON ao.id = bao.add_on_id
              WHERE bao.booking_id = b.id
            ), 0) AS addon_minutes
     FROM bookings b
     JOIN services s ON s.id = b.service_id
     WHERE b.bay_id = ANY($1)
       AND b.status = ANY($2)
       AND b.scheduled_time >= $3::timestamptz - interval '4 hours'
       AND b.scheduled_time <= $4::timestamptz + interval '4 hours'`,
    [bayIds, [...ACTIVE_BOOKING_STATUSES], windowStart, windowEnd]
  );
  return rows;
}

export function overlaps(
  existingStart: Date,
  existingMinutes: number,
  newStart: Date,
  newMinutes: number
): boolean {
  const eEnd = existingStart.getTime() + existingMinutes * 60_000;
  const nEnd = newStart.getTime() + newMinutes * 60_000;
  return existingStart.getTime() < nEnd && newStart.getTime() < eEnd;
}

/** Count bays free at a slot (for availability endpoint). */
export async function getSlotAvailability(slotTime: Date) {
  const end = new Date(slotTime.getTime() + 30 * 60_000);
  return withTransaction(async (client) => {
    const bays = await client.query<CandidateBay>(
      `SELECT id, bay_number FROM bays WHERE status <> 'MAINTENANCE' ORDER BY bay_number`
    );
    if (bays.rows.length === 0) return { slotTime: slotTime.toISOString(), availableBays: 0, totalBays: 0 };
    const bookings = await fetchNearbyBookings(
      client,
      bays.rows.map((b) => b.id),
      slotTime,
      new Date(slotTime.getTime() + 2 * 3600_000)
    );
    // Conservative: assume worst-case service length for availability display
    const busy = new Set(
      bookings
        .filter((b) => overlaps(b.scheduled_time, b.service_minutes + b.addon_minutes, slotTime, 30))
        .map((b) => b.bay_id)
    );
    return {
      slotTime: slotTime.toISOString(),
      availableBays: bays.rows.length - busy.size,
      totalBays: bays.rows.length,
    };
  });
}

export interface FreeBay {
  id: string;
  bay_number: number;
}

/**
 * Find a free operational bay for a booking window [start, start+minutes).
 * Excludes excludeBayIds, prefers bays closest to preferredBayNumber.
 * Used for maintenance reassignment and walk-in bay assignment.
 */
export async function findFreeBay(
  client: PoolClient,
  start: Date,
  durationMinutes: number,
  opts: { excludeBayIds?: string[]; preferredBayNumber?: number } = {}
): Promise<FreeBay | null> {
  const bays = await client.query<FreeBay>(
    `SELECT id, bay_number FROM bays
     WHERE status <> 'MAINTENANCE'
       AND id <> ALL($1)
     ORDER BY bay_number`,
    [opts.excludeBayIds ?? []]
  );
  if (bays.rows.length === 0) return null;

  const end = new Date(start.getTime() + durationMinutes * 60_000);
  const existing = await fetchNearbyBookings(
    client,
    bays.rows.map((b) => b.id),
    start,
    end
  );
  const busy = new Set(
    existing
      .filter((b) => overlaps(b.scheduled_time, b.service_minutes + b.addon_minutes, start, durationMinutes))
      .map((b) => b.bay_id)
  );

  const free = bays.rows.filter((b) => !busy.has(b.id));
  if (free.length === 0) return null;
  if (opts.preferredBayNumber !== undefined) {
    free.sort(
      (a, b) => Math.abs(a.bay_number - opts.preferredBayNumber!) - Math.abs(b.bay_number - opts.preferredBayNumber!)
    );
  }
  return free[0];
}

/** Find any currently-free bay for immediate (walk-in) work. */
export async function findAvailableBayNow(client: PoolClient): Promise<FreeBay | null> {
  const { rows } = await client.query<FreeBay>(
    `SELECT id, bay_number FROM bays
     WHERE status = 'AVAILABLE' AND current_booking_id IS NULL
     ORDER BY bay_number LIMIT 1`
  );
  return rows[0] ?? null;
}

export interface CreateBookingInput {
  userId: string;
  vehicleId: string;
  serviceId: string;
  addOnIds: string[];
  slotTime: Date;
  taxRate: number;
}

export interface CreatedBooking {
  id: string;
  bayId: string;
  totalAmountCents: number;
  holdExpiresAt: Date;
  serviceName: string;
  serviceBaseCents: number;
  serviceMinutes: number;
  vehicleSizeCategory: string;
  addOns: { id: string; name: string; priceCents: number; durationMinutes: number }[];
  lineItems: { name: string; unitAmountCents: number }[];
}

/**
 * Atomically pick a bay and create a CREATED booking with a 15-min hold.
 * Uses pg_try_advisory_xact_lock per bay+slot plus a FOR UPDATE row lock
 * on the bay to serialize overlapping different-slot bookings.
 */
export async function createBookingAtomic(input: CreateBookingInput): Promise<CreatedBooking> {
  const slotTime = input.slotTime;
  if (!isValidSlotTime(slotTime)) {
    throw new BookingValidationError('VALIDATION_ERROR', 'slotTime must be a 30-min boundary within 14 days', 400);
  }

  return withTransaction(async (client) => {
    // Load service + add-ons + vehicle
    const svc = await client.query<{
      id: string; name: string; base_price_cents: number; duration_minutes: number; is_active: boolean;
    }>(`SELECT id, name, base_price_cents, duration_minutes, is_active FROM services WHERE id = $1`, [input.serviceId]);
    const service = svc.rows[0];
    if (!service?.is_active) {
      throw new BookingValidationError('NOT_FOUND', 'Service not found or inactive', 404);
    }

    const veh = await client.query<{ id: string; size_category: string; user_id: string }>(
      `SELECT id, size_category, user_id FROM vehicles WHERE id = $1`, [input.vehicleId]
    );
    const vehicle = veh.rows[0];
    if (!vehicle) throw new BookingValidationError('NOT_FOUND', 'Vehicle not found', 404);

    const addOnIds = [...new Set(input.addOnIds)];
    let addOns: { id: string; name: string; price_cents: number; duration_minutes: number }[] = [];
    if (addOnIds.length > 0) {
      const ao = await client.query(
        `SELECT id, name, price_cents, duration_minutes FROM add_ons WHERE id = ANY($1) AND is_active`,
        [addOnIds]
      );
      if (ao.rows.length !== addOnIds.length) {
        throw new BookingValidationError('VALIDATION_ERROR', 'One or more add-ons are invalid or inactive');
      }
      addOns = ao.rows;
    }

    const serviceMinutes = service.duration_minutes + addOns.reduce((s, a) => s + a.duration_minutes, 0);
    const newEnd = new Date(slotTime.getTime() + serviceMinutes * 60_000);

    const pricing = computeTotalPriceCents({
      basePriceCents: service.base_price_cents,
      vehicleSizeCategory: vehicle.size_category as VehicleSizeCategory,
      addOnPricesCents: addOns.map((a) => a.price_cents),
      taxRate: input.taxRate,
    });

    // Candidate bays
    const bays = await client.query<CandidateBay>(
      `SELECT id, bay_number FROM bays WHERE status <> 'MAINTENANCE' ORDER BY bay_number FOR UPDATE`
    );
    if (bays.rows.length === 0) throw new SlotConflictError();

    const existing = await fetchNearbyBookings(
      client,
      bays.rows.map((b) => b.id),
      slotTime,
      newEnd
    );
    const busyBayIds = new Set(
      existing
        .filter((b) => overlaps(b.scheduled_time, b.service_minutes + b.addon_minutes, slotTime, serviceMinutes))
        .map((b) => b.bay_id)
    );

    let chosen: CandidateBay | null = null;
    for (const bay of bays.rows) {
      if (busyBayIds.has(bay.id)) continue;
      const lock = await client.query<{ ok: boolean }>(
        `SELECT pg_try_advisory_xact_lock(hashtext($1)) AS ok`,
        [`${bay.id}:${slotTime.toISOString()}`]
      );
      if (lock.rows[0]?.ok) {
        chosen = bay;
        break;
      }
    }
    if (!chosen) throw new SlotConflictError();

    const holdExpiresAt = new Date(Date.now() + 15 * 60_000);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO bookings
         (user_id, vehicle_id, service_id, bay_id, status, scheduled_time, hold_expires_at, total_amount_cents)
       VALUES ($1, $2, $3, $4, 'CREATED', $5, $6, $7)
       RETURNING id`,
      [input.userId, input.vehicleId, service.id, chosen.id, slotTime, holdExpiresAt, pricing.totalCents]
    );
    const bookingId = rows[0].id;

    for (const ao of addOns) {
      await client.query(
        `INSERT INTO booking_add_ons (booking_id, add_on_id, price_at_booking_cents) VALUES ($1, $2, $3)`,
        [bookingId, ao.id, ao.price_cents]
      );
    }

    // Pending payment row — webhook fills in Stripe ids
    await client.query(
      `INSERT INTO payments (booking_id, amount_cents, status) VALUES ($1, $2, 'REQUIRES_PAYMENT')`,
      [bookingId, pricing.totalCents]
    );

    const multiplier = computeTotalPriceCents({
      basePriceCents: service.base_price_cents,
      vehicleSizeCategory: vehicle.size_category as VehicleSizeCategory,
    }).subtotalCents;

    return {
      id: bookingId,
      bayId: chosen.id,
      totalAmountCents: pricing.totalCents,
      holdExpiresAt,
      serviceName: service.name,
      serviceBaseCents: multiplier,
      serviceMinutes,
      vehicleSizeCategory: vehicle.size_category,
      addOns: addOns.map((a) => ({
        id: a.id, name: a.name, priceCents: a.price_cents, durationMinutes: a.duration_minutes,
      })),
      lineItems: [
        { name: `${service.name} (${vehicle.size_category})`, unitAmountCents: multiplier },
        ...addOns.map((a) => ({ name: a.name, unitAmountCents: a.price_cents })),
        ...(pricing.taxCents > 0 ? [{ name: 'Sales Tax', unitAmountCents: pricing.taxCents }] : []),
      ],
    };
  });
}
