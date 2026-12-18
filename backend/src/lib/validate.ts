import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';

/** preValidation hook factory: parses request body with a Zod schema. */
export function validateBody<S extends z.ZodTypeAny>(schema: S) {
  return async (request: FastifyRequest) => {
    request.body = schema.parse(request.body);
  };
}

export function validateQuery<S extends z.ZodTypeAny>(schema: S) {
  return async (request: FastifyRequest) => {
    (request as { query: unknown }).query = schema.parse(request.query);
  };
}
