// Domain enums and shared types (SRS-CWMS-2026-V2.0)

export const USER_ROLES = ['CUSTOMER', 'ATTENDANT', 'MANAGER', 'ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const VEHICLE_SIZE_CATEGORIES = ['SEDAN', 'SUV', 'TRUCK_VAN'] as const;
export type VehicleSizeCategory = (typeof VEHICLE_SIZE_CATEGORIES)[number];

export const BAY_STATUSES = ['AVAILABLE', 'OCCUPIED', 'MAINTENANCE'] as const;
export type BayStatus = (typeof BAY_STATUSES)[number];

export const BOOKING_STATUSES = [
  'CREATED',
  'CONFIRMED',
  'CHECKED_IN',
  'IN_PROGRESS',
  'COMPLETED',
  'CLOSED',
  'CANCELLED',
  'NO_SHOW',
  'EXPIRED',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const PAYMENT_STATUSES = [
  'REQUIRES_PAYMENT',
  'PAID',
  'PAYMENT_FAILED',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = ['ACTIVE', 'PAST_DUE', 'CANCELED', 'UNPAID'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export interface Vehicle {
  id: string;
  userId: string;
  make: string | null;
  model: string | null;
  year: number | null;
  color: string | null;
  licensePlate: string;
  sizeCategory: VehicleSizeCategory;
  isPrimary: boolean;
  createdAt: string;
}

export interface Service {
  id: string;
  name: string;
  description: string | null;
  basePriceCents: number;
  durationMinutes: number;
  stripeProductId: string | null;
  isActive: boolean;
}

export interface AddOn {
  id: string;
  name: string;
  priceCents: number;
  durationMinutes: number;
  stripeProductId: string | null;
  isActive: boolean;
}

export interface Booking {
  id: string;
  userId: string;
  vehicleId: string;
  serviceId: string;
  bayId: string | null;
  status: BookingStatus;
  scheduledTime: string | null;
  holdExpiresAt: string | null;
  isWalkIn: boolean;
  stagingStallId: string | null;
  totalAmountCents: number | null;
  notes: string | null;
  createdAt: string;
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta: { timestamp: string; requestId: string };
}

export interface ApiError {
  success: false;
  error: { code: string; message: string; details?: unknown };
}
