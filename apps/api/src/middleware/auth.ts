import type { FastifyReply, FastifyRequest } from 'fastify';
import type { UserRole } from '@cwms/shared';
import { verifyAccessToken } from '../lib/jwt.js';
import { fail } from '../lib/envelope.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: { sub: string; role: UserRole; email: string };
  }
}

/** preHandler: requires a valid Bearer access token. */
export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    return fail(reply, 401, 'UNAUTHORIZED', 'Missing bearer token');
  }
  try {
    request.user = verifyAccessToken(header.slice(7));
  } catch {
    return fail(reply, 401, 'UNAUTHORIZED', 'Invalid or expired token');
  }
}

/** preHandler factory: requires auth + one of the given roles. */
export function requireRole(...roles: UserRole[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    await requireAuth(request, reply);
    if (reply.sent) return;
    if (!request.user || !roles.includes(request.user.role)) {
      return fail(reply, 403, 'UNAUTHORIZED_ROLE', 'Insufficient role');
    }
  };
}
