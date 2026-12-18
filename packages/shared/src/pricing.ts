// Pricing math — all monetary values are integer USD cents. No floats for money.
import type { VehicleSizeCategory } from './types.js';

export const VEHICLE_MULTIPLIERS: Record<VehicleSizeCategory, number> = {
  SEDAN: 1.0,
  SUV: 1.25,
  TRUCK_VAN: 1.5,
};

export const SLOT_GRANULARITY_MINUTES = 30;
export const MAX_BOOKING_HORIZON_DAYS = 14;
export const BOOKING_HOLD_MINUTES = 15;
export const NO_SHOW_GRACE_MINUTES = 15;
export const CANCEL_FULL_REFUND_HOURS = 2;

/** Normalize a license plate: uppercase, strip spaces/hyphens/non-alphanumerics. */
export function normalizeLicensePlate(plate: string): string {
  return plate.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Total_Price_Cents =
 *   round(base_price_cents * vehicle_multiplier)
 *   + sum(add_on_prices_cents)
 *   - discount_cents
 *   + computed_tax_cents
 *
 * Tax is computed on the discounted subtotal and rounded to the nearest cent.
 */
export function computeTotalPriceCents(input: {
  basePriceCents: number;
  vehicleSizeCategory: VehicleSizeCategory;
  addOnPricesCents?: number[];
  discountCents?: number;
  taxRate?: number; // e.g. 0.08 for 8%
}): { subtotalCents: number; discountCents: number; taxCents: number; totalCents: number } {
  const { basePriceCents, vehicleSizeCategory } = input;
  if (!Number.isInteger(basePriceCents) || basePriceCents < 0) {
    throw new Error('basePriceCents must be a non-negative integer');
  }
  const multiplier = VEHICLE_MULTIPLIERS[vehicleSizeCategory];
  if (multiplier === undefined) throw new Error(`Unknown vehicle size: ${vehicleSizeCategory}`);

  const serviceCents = Math.round(basePriceCents * multiplier);
  const addOnsCents = (input.addOnPricesCents ?? []).reduce((sum, p) => {
    if (!Number.isInteger(p) || p < 0) throw new Error('add-on prices must be non-negative integers');
    return sum + p;
  }, 0);

  const discountCents = Math.max(0, input.discountCents ?? 0);
  const subtotalAfterDiscount = Math.max(0, serviceCents + addOnsCents - discountCents);
  const taxCents = Math.round(subtotalAfterDiscount * (input.taxRate ?? 0));
  const totalCents = subtotalAfterDiscount + taxCents;

  return { subtotalCents: serviceCents + addOnsCents, discountCents, taxCents, totalCents };
}

/**
 * Walk-in FIFO wait estimate:
 *   Estimated_Wait_Minutes = ceil((queue_position / active_operational_bays) * avg_service_duration_minutes)
 * queue_position is 1-based (first in line = 1).
 */
export function estimateWaitMinutes(input: {
  queuePosition: number;
  activeOperationalBays: number;
  avgServiceDurationMinutes: number;
}): number {
  const { queuePosition, activeOperationalBays, avgServiceDurationMinutes } = input;
  if (queuePosition < 1) return 0;
  if (activeOperationalBays < 1) return avgServiceDurationMinutes; // no bays -> full duration
  return Math.ceil((queuePosition / activeOperationalBays) * avgServiceDurationMinutes);
}

/** Validate a booking slot time: must be a 30-min boundary within the 14-day horizon. */
export function isValidSlotTime(slotTime: Date, now: Date = new Date()): boolean {
  const ms = slotTime.getTime();
  if (Number.isNaN(ms)) return false;
  if (ms % (SLOT_GRANULARITY_MINUTES * 60_000) !== 0) return false;
  if (slotTime.getTime() <= now.getTime()) return false;
  const horizon = now.getTime() + MAX_BOOKING_HORIZON_DAYS * 24 * 60 * 60_000;
  return slotTime.getTime() <= horizon;
}
