// Deterministic booking state machine (SRS-CWMS-2026-V2.0 §7)
import type { BookingStatus } from './types.js';

/** Allowed transitions. Terminal states have no outgoing edges. */
export const BOOKING_TRANSITIONS: Readonly<Record<BookingStatus, readonly BookingStatus[]>> = {
  CREATED: ['CONFIRMED', 'EXPIRED', 'CANCELLED'],
  CONFIRMED: ['CHECKED_IN', 'NO_SHOW', 'CANCELLED'],
  CHECKED_IN: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: ['CLOSED'],
  CLOSED: [],
  CANCELLED: [],
  NO_SHOW: [],
  EXPIRED: [],
} as const;

export function canTransitionBooking(from: BookingStatus, to: BookingStatus): boolean {
  return BOOKING_TRANSITIONS[from].includes(to);
}

/**
 * Validate a transition. Throws an error carrying code INVALID_STATE_TRANSITION.
 * Returns the transition if legal.
 */
export function assertBookingTransition(from: BookingStatus, to: BookingStatus): BookingStatus {
  if (!canTransitionBooking(from, to)) {
    const err = new Error(`Illegal booking transition: ${from} -> ${to}`) as Error & {
      code: string;
    };
    err.code = 'INVALID_STATE_TRANSITION';
    throw err;
  }
  return to;
}

/** Bay state machine. */
export const BAY_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  AVAILABLE: ['OCCUPIED', 'MAINTENANCE'],
  OCCUPIED: ['AVAILABLE', 'MAINTENANCE'],
  MAINTENANCE: ['AVAILABLE'],
} as const;

export function canTransitionBay(from: string, to: string): boolean {
  return (BAY_TRANSITIONS[from] ?? []).includes(to);
}

export function assertBayTransition(from: string, to: string): string {
  if (!canTransitionBay(from, to)) {
    const err = new Error(`Illegal bay transition: ${from} -> ${to}`) as Error & {
      code: string;
    };
    err.code = 'INVALID_STATE_TRANSITION';
    throw err;
  }
  return to;
}
