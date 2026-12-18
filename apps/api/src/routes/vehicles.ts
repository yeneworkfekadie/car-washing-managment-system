import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createVehicleSchema, updateVehicleSchema, paginationSchema } from '@cwms/shared';
import type { VehicleSizeCategory, UserRole } from '@cwms/shared';
import { normalizeLicensePlate } from '@cwms/shared';
import { query, withTransaction } from '../db.js';
import { ok, fail } from '../lib/envelope.js';
import { validateBody, validateQuery } from '../lib/validate.js';
import { requireAuth } from '../middleware/auth.js';

const createVehicleBodySchema = createVehicleSchema.extend({
  userId: z.string().uuid().optional(),
});

const vehicleQuerySchema = paginationSchema.extend({
  userId: z.string().uuid().optional(),
});

const STAFF_ROLES: UserRole[] = ['ATTENDANT', 'MANAGER', 'ADMIN'];

interface VehicleRow {
  id: string;
  user_id: string;
  make: string | null;
  model: string | null;
  year: number | null;
  color: string | null;
  license_plate: string;
  size_category: VehicleSizeCategory;
  is_primary: boolean;
  created_at: Date;
}

function toVehicleDto(v: VehicleRow) {
  return {
    id: v.id,
    userId: v.user_id,
    make: v.make,
    model: v.model,
    year: v.year,
    color: v.color,
    licensePlate: v.license_plate,
    sizeCategory: v.size_category,
    isPrimary: v.is_primary,
    createdAt: v.created_at.toISOString(),
  };
}

const VEHICLE_COLS = `id, user_id, make, model, year, color, license_plate, size_category, is_primary, created_at`;

function isStaff(role: UserRole) {
  return STAFF_ROLES.includes(role);
}

/** Resolve which user's vehicles the caller may access. null = all (staff). */
function scopeUserId(request: FastifyRequest, requested?: string): string | null {
  if (isStaff(request.user!.role)) return requested ?? null;
  return request.user!.sub;
}

async function findVehicle(id: string) {
  const { rows } = await query<VehicleRow>(`SELECT ${VEHICLE_COLS} FROM vehicles WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

function canWrite(request: FastifyRequest, vehicle: VehicleRow): boolean {
  if (isStaff(request.user!.role)) return true;
  return vehicle.user_id === request.user!.sub;
}

function isPgError(err: unknown, code: string): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === code;
}

export async function vehicleRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  // GET /api/v1/vehicles?userId=&page=&limit=
  app.get('/', { preValidation: validateQuery(vehicleQuerySchema) }, async (request, reply) => {
    const q = request.query as { page: number; limit: number; userId?: string };
    const userId = scopeUserId(request, q.userId);
    const offset = (q.page - 1) * q.limit;

    const where = userId ? 'WHERE user_id = $1' : '';
    const params: unknown[] = userId ? [userId] : [];
    const { rows } = await query<VehicleRow>(
      `SELECT ${VEHICLE_COLS} FROM vehicles ${where} ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, q.limit, offset]
    );
    return ok(reply, rows.map(toVehicleDto));
  });

  // POST /api/v1/vehicles
  app.post('/', { preValidation: validateBody(createVehicleBodySchema) }, async (request, reply) => {
    const body = request.body as {
      make?: string; model?: string; year?: number; color?: string;
      licensePlate: string; sizeCategory: VehicleSizeCategory; isPrimary?: boolean;
      userId?: string;
    };
    const targetUserId = request.user!.role === 'CUSTOMER'
      ? request.user!.sub
      : (body.userId ?? request.user!.sub);

    const plate = normalizeLicensePlate(body.licensePlate);
    if (!plate) return fail(reply, 400, 'VALIDATION_ERROR', 'licensePlate is required');

    try {
      const vehicle = await withTransaction(async (client) => {
        if (body.isPrimary) {
          await client.query(`UPDATE vehicles SET is_primary = false WHERE user_id = $1`, [targetUserId]);
        }
        const { rows } = await client.query<VehicleRow>(
          `INSERT INTO vehicles (user_id, make, model, year, color, license_plate, size_category, is_primary)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING ${VEHICLE_COLS}`,
          [targetUserId, body.make ?? null, body.model ?? null, body.year ?? null,
           body.color ?? null, plate, body.sizeCategory, body.isPrimary ?? false]
        );
        return rows[0];
      });
      return ok(reply, toVehicleDto(vehicle), 201);
    } catch (err) {
      if (isPgError(err, '23505')) {
        return fail(reply, 409, 'LICENSE_PLATE_TAKEN', 'This license plate is already registered');
      }
      if (isPgError(err, 'P0001') || (err as Error).message === 'VEHICLE_LIMIT_EXCEEDED') {
        return fail(reply, 400, 'VEHICLE_LIMIT_EXCEEDED', 'Maximum of 10 vehicles per customer');
      }
      throw err;
    }
  });

  // GET /api/v1/vehicles/:id
  app.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const vehicle = await findVehicle(id);
    if (!vehicle) return fail(reply, 404, 'NOT_FOUND', 'Vehicle not found');
    const userId = scopeUserId(request);
    if (userId && vehicle.user_id !== userId) {
      return fail(reply, 404, 'NOT_FOUND', 'Vehicle not found');
    }
    return ok(reply, toVehicleDto(vehicle));
  });

  // PATCH /api/v1/vehicles/:id
  app.patch('/:id', { preValidation: validateBody(updateVehicleSchema) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as Partial<{
      make: string; model: string; year: number; color: string;
      licensePlate: string; sizeCategory: VehicleSizeCategory; isPrimary: boolean;
    }>;
    const vehicle = await findVehicle(id);
    if (!vehicle) return fail(reply, 404, 'NOT_FOUND', 'Vehicle not found');
    if (!canWrite(request, vehicle)) {
      return fail(reply, 403, 'UNAUTHORIZED_ROLE', 'Cannot modify this vehicle');
    }

    const sets: string[] = [];
    const params: unknown[] = [];
    const fields: [string, string, unknown][] = [
      ['make', 'make', body.make],
      ['model', 'model', body.model],
      ['year', 'year', body.year],
      ['color', 'color', body.color],
      ['size_category', 'size_category', body.sizeCategory],
      ['is_primary', 'is_primary', body.isPrimary],
    ];
    for (const [col, , val] of fields) {
      if (val !== undefined) {
        params.push(val);
        sets.push(`${col} = $${params.length}`);
      }
    }
    if (body.licensePlate !== undefined) {
      const plate = normalizeLicensePlate(body.licensePlate);
      if (!plate) return fail(reply, 400, 'VALIDATION_ERROR', 'licensePlate is required');
      params.push(plate);
      sets.push(`license_plate = $${params.length}`);
    }
    if (sets.length === 0) return fail(reply, 400, 'VALIDATION_ERROR', 'No fields to update');

    try {
      const updated = await withTransaction(async (client) => {
        if (body.isPrimary === true) {
          await client.query(`UPDATE vehicles SET is_primary = false WHERE user_id = $1 AND id <> $2`, [
            vehicle.user_id, id,
          ]);
        }
        params.push(id);
        const { rows } = await client.query<VehicleRow>(
          `UPDATE vehicles SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING ${VEHICLE_COLS}`,
          params
        );
        return rows[0];
      });
      return ok(reply, toVehicleDto(updated));
    } catch (err) {
      if (isPgError(err, '23505')) {
        return fail(reply, 409, 'LICENSE_PLATE_TAKEN', 'This license plate is already registered');
      }
      throw err;
    }
  });

  // DELETE /api/v1/vehicles/:id
  app.delete('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const vehicle = await findVehicle(id);
    if (!vehicle) return fail(reply, 404, 'NOT_FOUND', 'Vehicle not found');
    if (!canWrite(request, vehicle)) {
      return fail(reply, 403, 'UNAUTHORIZED_ROLE', 'Cannot delete this vehicle');
    }
    try {
      await query(`DELETE FROM vehicles WHERE id = $1`, [id]);
      return ok(reply, { deleted: true });
    } catch (err) {
      if (isPgError(err, '23503')) {
        return fail(reply, 409, 'VEHICLE_IN_USE', 'Vehicle has associated bookings and cannot be deleted');
      }
      throw err;
    }
  });
}
