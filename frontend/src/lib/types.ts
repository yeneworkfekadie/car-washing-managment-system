// Shared DTO types mirroring the /api/v1 envelope payloads.

export type UserRole = 'CUSTOMER' | 'ATTENDANT' | 'MANAGER' | 'ADMIN';
export type VehicleSize = 'SEDAN' | 'SUV' | 'TRUCK_VAN';
export type BookingStatus =
  | 'CREATED' | 'CONFIRMED' | 'CHECKED_IN' | 'IN_PROGRESS'
  | 'COMPLETED' | 'CLOSED' | 'CANCELLED' | 'NO_SHOW' | 'EXPIRED';
export type BayStatus = 'AVAILABLE' | 'OCCUPIED' | 'MAINTENANCE';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  phone?: string | null;
}

export interface Session {
  accessToken: string;
  user: User;
}

export interface Vehicle {
  id: string;
  userId: string;
  make?: string | null;
  model?: string | null;
  year?: number | null;
  color?: string | null;
  licensePlate: string;
  sizeCategory: VehicleSize;
  isPrimary: boolean;
}

export interface Service {
  id: string;
  name: string;
  description?: string | null;
  basePriceCents: number;
  durationMinutes: number;
  isActive: boolean;
}

export interface AddOn {
  id: string;
  name: string;
  priceCents: number;
  durationMinutes?: number | null;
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
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface BookingDetail extends Booking {
  vehicle?: Vehicle | null;
  service?: Service | null;
  addOns?: AddOn[];
  payment?: { status: string; amountCents: number; refundAmountCents: number } | null;
}

export interface Bay {
  id: string;
  name: string;
  status: BayStatus;
  currentBookingId: string | null;
}

export interface QueueItem {
  position: number;
  bookingId: string;
  licensePlate: string | null;
  serviceName: string | null;
  notes: string | null;
  checkedInAt: string;
  estimatedWaitMinutes: number;
}

export interface Plan {
  id: string;
  name: string;
  monthlyPriceCents: number;
  monthlyWashQuota: number;
}

export interface Subscription {
  id: string;
  planId: string | null;
  planName: string | null;
  monthlyPriceCents: number | null;
  status: 'ACTIVE' | 'PAST_DUE' | 'CANCELED' | 'UNPAID';
  monthlyWashQuota: number | null;
  washesUsedThisPeriod: number;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface Analytics {
  throughput: {
    bookingsToday: number;
    bookingsThisWeek: number;
    washesCompletedToday: number;
    washesCompleted30d: number;
  };
  avgTurnaroundMinutes: number | null;
  revenue: { last30dCents: number };
  subscriptions: { active: number; mrrCents: number; churnRate30d: number };
}

export function formatCents(cents: number | null | undefined): string {
  if (cents == null) return '—';
  return `$${(cents / 100).toFixed(2)}`;
}
