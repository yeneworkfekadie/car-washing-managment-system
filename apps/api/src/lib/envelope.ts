import { randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

export function ok<T>(reply: FastifyReply, data: T, statusCode = 200) {
  return reply.status(statusCode).send({
    success: true,
    data,
    meta: { timestamp: new Date().toISOString(), requestId: reply.request.id },
  });
}

export function fail(
  reply: FastifyReply,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown
) {
  return reply.status(statusCode).send({
    success: false,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
  });
}

const STATUS_BY_CODE: Record<string, number> = {
  SLOT_CONFLICT: 409,
  INVALID_STATE_TRANSITION: 422,
  WEBHOOK_SIGNATURE_INVALID: 400,
  RATE_LIMIT_EXCEEDED: 429,
  REFUND_AMOUNT_EXCEEDED: 400,
  UNAUTHORIZED_ROLE: 403,
  UNAUTHORIZED: 401,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
  VEHICLE_LIMIT_EXCEEDED: 400,
};

/** Error handler mapping coded errors to standard envelopes + HTTP statuses. */
export function errorHandler(err: unknown, request: FastifyRequest, reply: FastifyReply) {
  const e = err as Error & { code?: string; statusCode?: number };
  const code = e?.code ?? 'INTERNAL_ERROR';
  const status =
    e?.statusCode ??
    STATUS_BY_CODE[code] ??
    (e?.name === 'ZodError' ? 400 : 500);

  if (status >= 500) {
    request.log.error(err);
  }

  if (e?.name === 'ZodError') {
    return fail(reply, 400, 'VALIDATION_ERROR', 'Request validation failed', (e as { issues?: unknown }).issues);
  }

  return fail(reply, status, code, e?.message ?? 'Internal server error');
}

export function newRequestId(): string {
  return randomUUID();
}
