import { describe, it, expect } from 'vitest';
import { canTransitionBooking, assertBookingTransition, BOOKING_TRANSITIONS } from '../src/fsm.js';

describe('booking FSM', () => {
  it('allows the happy path CREATED -> CONFIRMED -> CHECKED_IN -> IN_PROGRESS -> COMPLETED -> CLOSED', () => {
    const path = ['CREATED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'COMPLETED', 'CLOSED'] as const;
    for (let i = 0; i < path.length - 1; i++) {
      expect(canTransitionBooking(path[i], path[i + 1])).toBe(true);
    }
  });

  it('rejects illegal transitions', () => {
    expect(canTransitionBooking('CREATED', 'IN_PROGRESS')).toBe(false);
    expect(canTransitionBooking('COMPLETED', 'IN_PROGRESS')).toBe(false);
    expect(() => assertBookingTransition('CREATED', 'COMPLETED')).toThrowError(
      expect.objectContaining({ code: 'INVALID_STATE_TRANSITION' })
    );
  });

  it('terminal states have no outgoing transitions', () => {
    for (const terminal of ['CLOSED', 'CANCELLED', 'NO_SHOW', 'EXPIRED'] as const) {
      expect(BOOKING_TRANSITIONS[terminal]).toHaveLength(0);
    }
  });

  it('allows cancellation and expiry paths', () => {
    expect(canTransitionBooking('CREATED', 'EXPIRED')).toBe(true);
    expect(canTransitionBooking('CONFIRMED', 'NO_SHOW')).toBe(true);
    expect(canTransitionBooking('CONFIRMED', 'CANCELLED')).toBe(true);
    expect(canTransitionBooking('CHECKED_IN', 'CANCELLED')).toBe(true);
  });
});
