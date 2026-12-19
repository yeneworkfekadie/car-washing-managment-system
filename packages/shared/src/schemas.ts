// Zod request schemas for /api/v1/* endpoints
import { z } from 'zod';
import { USER_ROLES, VEHICLE_SIZE_CATEGORIES } from './types.js';

const uuid = z.string().uuid();

export const registerSchema = z.object({
  name: z.string().min(1).max(100),
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  phone: z.string().max(30).optional(),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const verifyEmailSchema = z.object({
  email: z.string().email(),
  code: z.string().regex(/^\d{6}$/, 'Verification code must be 6 digits'),
});

export const createVehicleSchema = z.object({
  make: z.string().max(50).optional(),
  model: z.string().max(50).optional(),
  year: z.number().int().min(1900).max(2100).optional(),
  color: z.string().max(30).optional(),
  licensePlate: z.string().min(1).max(20),
  sizeCategory: z.enum(VEHICLE_SIZE_CATEGORIES),
  isPrimary: z.boolean().optional(),
});

export const updateVehicleSchema = createVehicleSchema.partial();

export const createBookingSchema = z.object({
  vehicleId: uuid,
  serviceId: uuid,
  addOnIds: z.array(uuid).max(20).optional(),
  slotTime: z.string().datetime({ offset: true }),
  promoCode: z.string().max(50).optional(),
});

export const bookingStatusUpdateSchema = z.object({
  status: z.enum([
    'CONFIRMED',
    'CHECKED_IN',
    'IN_PROGRESS',
    'COMPLETED',
    'CLOSED',
    'CANCELLED',
    'NO_SHOW',
    'EXPIRED',
  ]),
  reason: z.string().max(500).optional(),
});

export const bayStatusUpdateSchema = z.object({
  status: z.enum(['AVAILABLE', 'OCCUPIED', 'MAINTENANCE']),
});

export const walkInSchema = z.object({
  vehicleId: uuid,
  serviceId: uuid,
  addOnIds: z.array(uuid).max(20).optional(),
  notes: z.string().max(1000).optional(),
});

export const refundSchema = z.object({
  amountCents: z.number().int().positive().optional(),
  reason: z.string().min(1).max(500),
});

export const serviceUpsertSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(2000).optional(),
  basePriceCents: z.number().int().min(0),
  durationMinutes: z.number().int().positive(),
  isActive: z.boolean().optional(),
});

export const addOnUpsertSchema = z.object({
  name: z.string().min(1).max(100),
  priceCents: z.number().int().min(0),
  durationMinutes: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});

export const updateRoleSchema = z.object({
  userId: uuid,
  role: z.enum(USER_ROLES),
});

export const bookingAvailabilityQuerySchema = z.object({
  slotTime: z.string().datetime({ offset: true }),
});

export const bookingCancelSchema = z.object({
  reason: z.string().max(500).optional(),
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const subscriptionCheckoutSchema = z.object({
  planId: z.string().min(1).max(100),
  vehicleId: uuid.optional(),
});
