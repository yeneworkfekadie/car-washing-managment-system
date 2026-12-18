import type { FastifyInstance } from 'fastify';
import { randomInt } from 'node:crypto';
import {
  registerSchema,
  loginSchema,
  verifyEmailSchema,
} from '@cwms/shared';
import { query } from '../db.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { signAccessToken } from '../lib/jwt.js';
import {
  issueToken,
  rotateRefreshToken,
  revokeTokenById,
  tokenRowId,
  sha256,
  RefreshTokenError,
} from '../lib/tokens.js';
import { sendEmail } from '../lib/notifications.js';
import { ok, fail } from '../lib/envelope.js';
import { validateBody } from '../lib/validate.js';
import { rateLimit } from '../lib/ratelimit.js';
import { requireAuth } from '../middleware/auth.js';
import { config } from '../config.js';
import type { UserRole } from '@cwms/shared';

const REFRESH_COOKIE = 'cwms_refresh';
const VERIFICATION_TTL_MINUTES = 15;

function setRefreshCookie(reply: import('fastify').FastifyReply, token: string) {
  reply.setCookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/api/v1/auth',
    maxAge: config.refreshTokenTtlDays * 24 * 60 * 60,
  });
}

function clearRefreshCookie(reply: import('fastify').FastifyReply) {
  reply.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth' });
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  phone: string | null;
  verified: boolean;
  stripe_customer_id: string | null;
  created_at: Date;
}

function toUserDto(u: UserRow) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    phone: u.phone,
    verified: u.verified,
    stripeCustomerId: u.stripe_customer_id,
    createdAt: u.created_at.toISOString(),
  };
}

async function issueSession(reply: import('fastify').FastifyReply, user: UserRow) {
  const { token: refreshToken } = await issueToken(user.id);
  setRefreshCookie(reply, refreshToken);
  const accessToken = signAccessToken({ sub: user.id, role: user.role, email: user.email });
  return { accessToken, user: toUserDto(user) };
}

export async function authRoutes(app: FastifyInstance) {
  const authLimit = rateLimit({ name: 'auth', limit: 5, windowSeconds: 60, keyBy: 'ip' });
  app.addHook('preHandler', authLimit);

  app.post('/register', { preValidation: validateBody(registerSchema) }, async (request, reply) => {
    const { name, email, password, phone } = request.body as {
      name: string; email: string; password: string; phone?: string;
    };

    const existing = await query(`SELECT id FROM users WHERE email = $1`, [email]);
    if (existing.rows.length > 0) {
      return fail(reply, 409, 'EMAIL_TAKEN', 'An account with this email already exists');
    }

    const passwordHash = await hashPassword(password);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const codeHash = sha256(`${email}:${code}`);
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MINUTES * 60_000);

    const { rows } = await query<UserRow>(
      `INSERT INTO users (name, email, password_hash, role, phone, verification_code_hash, verification_expires_at)
       VALUES ($1, $2, $3, 'CUSTOMER', $4, $5, $6)
       RETURNING id, name, email, role, phone, verified, stripe_customer_id, created_at`,
      [name, email, passwordHash, phone ?? null, codeHash, expiresAt]
    );

    await sendEmail(
      email,
      'Verify your CWMS account',
      `Your verification code is ${code}. It expires in ${VERIFICATION_TTL_MINUTES} minutes.`
    );

    return ok(reply, { user: toUserDto(rows[0]), verificationSent: true }, 201);
  });

  app.post('/verify-email', { preValidation: validateBody(verifyEmailSchema) }, async (request, reply) => {
    const { email, code } = request.body as { email: string; code: string };
    const codeHash = sha256(`${email}:${code}`);

    const { rows } = await query<UserRow>(
      `UPDATE users
       SET verified = true, verification_code_hash = NULL, verification_expires_at = NULL
       WHERE email = $1
         AND verification_code_hash = $2
         AND verification_expires_at > NOW()
         AND verified = false
       RETURNING id, name, email, role, phone, verified, stripe_customer_id, created_at`,
      [email, codeHash]
    );

    if (rows.length === 0) {
      return fail(reply, 400, 'INVALID_VERIFICATION_CODE', 'Invalid or expired verification code');
    }
    return ok(reply, { verified: true });
  });

  app.post('/resend-verification', async (request, reply) => {
    const { email } = (request.body ?? {}) as { email?: string };
    if (!email) return fail(reply, 400, 'VALIDATION_ERROR', 'email is required');

    const { rows } = await query<{ verification_code_hash: string | null }>(
      `SELECT verification_code_hash FROM users WHERE email = $1 AND verified = false`,
      [email]
    );
    if (rows.length === 0) return ok(reply, { sent: false }); // don't leak account state

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MINUTES * 60_000);
    await query(
      `UPDATE users SET verification_code_hash = $2, verification_expires_at = $3 WHERE email = $1`,
      [email, sha256(`${email}:${code}`), expiresAt]
    );
    await sendEmail(email, 'Verify your CWMS account', `Your verification code is ${code}.`);
    return ok(reply, { sent: true });
  });

  app.post('/login', { preValidation: validateBody(loginSchema) }, async (request, reply) => {
    const { email, password } = request.body as { email: string; password: string };

    const { rows } = await query<UserRow & { password_hash: string }>(
      `SELECT id, name, email, role, phone, verified, stripe_customer_id, created_at, password_hash
       FROM users WHERE email = $1`,
      [email]
    );
    const user = rows[0];
    const okPassword = user ? await verifyPassword(user.password_hash, password) : false;
    if (!user || !okPassword) {
      return fail(reply, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (!user.verified) {
      return fail(reply, 403, 'EMAIL_NOT_VERIFIED', 'Please verify your email before logging in');
    }

    const session = await issueSession(reply, user);
    return ok(reply, session);
  });

  app.post('/refresh', async (request, reply) => {
    const presented = request.cookies[REFRESH_COOKIE];
    if (!presented) return fail(reply, 401, 'UNAUTHORIZED', 'No refresh token');

    try {
      const { token: newRefresh, userId } = await rotateRefreshToken(presented);
      const { rows } = await query<UserRow>(
        `SELECT id, name, email, role, phone, verified, stripe_customer_id, created_at
         FROM users WHERE id = $1`,
        [userId]
      );
      const user = rows[0];
      if (!user) return fail(reply, 401, 'UNAUTHORIZED', 'User not found');

      setRefreshCookie(reply, newRefresh);
      const accessToken = signAccessToken({ sub: user.id, role: user.role, email: user.email });
      return ok(reply, { accessToken, user: toUserDto(user) });
    } catch (err) {
      if (err instanceof RefreshTokenError) {
        clearRefreshCookie(reply);
        return fail(reply, err.statusCode, err.code, err.message);
      }
      throw err;
    }
  });

  app.post('/logout', async (request, reply) => {
    const presented = request.cookies[REFRESH_COOKIE];
    if (presented) {
      const id = tokenRowId(presented);
      if (id) await revokeTokenById(id);
    }
    clearRefreshCookie(reply);
    return ok(reply, { loggedOut: true });
  });

  app.get('/me', { preHandler: requireAuth }, async (request, reply) => {
    const { rows } = await query<UserRow>(
      `SELECT id, name, email, role, phone, verified, stripe_customer_id, created_at
       FROM users WHERE id = $1`,
      [request.user!.sub]
    );
    if (rows.length === 0) return fail(reply, 404, 'NOT_FOUND', 'User not found');
    return ok(reply, toUserDto(rows[0]));
  });
}
