import { describe, it, expect } from 'vitest';
import {
  computeTotalPriceCents,
  estimateWaitMinutes,
  normalizeLicensePlate,
  isValidSlotTime,
} from '../src/pricing.js';

describe('computeTotalPriceCents', () => {
  it('TC-02: Deluxe ($50) + SUV (1.25x) + Ceramic Sealant ($15) + 8% tax = $83.70 (8370 cents)', () => {
    const result = computeTotalPriceCents({
      basePriceCents: 5000,
      vehicleSizeCategory: 'SUV',
      addOnPricesCents: [1500],
      taxRate: 0.08,
    });
    expect(result.totalCents).toBe(8370);
    // 5000*1.25=6250, +1500=7750, tax=620, total=8370
    expect(result.subtotalCents).toBe(7750);
    expect(result.taxCents).toBe(620);
  });

  it('SEDAN has 1.0x multiplier', () => {
    const r = computeTotalPriceCents({ basePriceCents: 2000, vehicleSizeCategory: 'SEDAN' });
    expect(r.totalCents).toBe(2000);
  });

  it('TRUCK_VAN has 1.5x multiplier', () => {
    const r = computeTotalPriceCents({ basePriceCents: 2000, vehicleSizeCategory: 'TRUCK_VAN' });
    expect(r.subtotalCents).toBe(3000);
  });

  it('applies discount before tax and floors at zero', () => {
    const r = computeTotalPriceCents({
      basePriceCents: 2000,
      vehicleSizeCategory: 'SEDAN',
      discountCents: 5000,
      taxRate: 0.08,
    });
    expect(r.subtotalCents).toBe(2000);
    expect(r.discountCents).toBe(5000);
    expect(r.taxCents).toBe(0);
    expect(r.totalCents).toBe(0);
  });

  it('rejects non-integer prices', () => {
    expect(() =>
      computeTotalPriceCents({ basePriceCents: 19.99, vehicleSizeCategory: 'SEDAN' })
    ).toThrow();
  });
});

describe('estimateWaitMinutes', () => {
  it('computes ceil(queue/bays * avg_duration)', () => {
    expect(estimateWaitMinutes({ queuePosition: 3, activeOperationalBays: 2, avgServiceDurationMinutes: 30 })).toBe(45);
  });
  it('returns 0 for position < 1', () => {
    expect(estimateWaitMinutes({ queuePosition: 0, activeOperationalBays: 4, avgServiceDurationMinutes: 30 })).toBe(0);
  });
});

describe('normalizeLicensePlate', () => {
  it('uppercases and strips non-alphanumerics', () => {
    expect(normalizeLicensePlate(' abc-123 ')).toBe('ABC123');
    expect(normalizeLicensePlate('Tx 34-567')).toBe('TX34567');
  });
});

describe('isValidSlotTime', () => {
  it('accepts 30-min boundary within 14 days', () => {
    const now = new Date('2026-12-18T10:00:00Z');
    expect(isValidSlotTime(new Date('2026-12-18T10:30:00Z'), now)).toBe(true);
    expect(isValidSlotTime(new Date('2026-12-19T10:30:00Z'), now)).toBe(true);
  });
  it('rejects non-boundary, past, and >14d slots', () => {
    const now = new Date('2026-12-18T10:00:00Z');
    expect(isValidSlotTime(new Date('2026-12-18T10:15:00Z'), now)).toBe(false);
    expect(isValidSlotTime(new Date('2026-12-18T09:30:00Z'), now)).toBe(false);
    expect(isValidSlotTime(new Date('2027-01-02T10:00:00Z'), now)).toBe(false);
  });
});
