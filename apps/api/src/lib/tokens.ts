import { randomBytes, randomUUID, createHash } from 'node:crypto';
import argon2 from 'argon2';
import { query, withTransaction } from '../db.js';
import { config } from '../config.js';

// Refresh token format: "<rowId>.<256-bit-secret>".
// token_hash stores an Argon2id hash of the secret (lookup by row id, since
// Argon2 is non-deterministic and cannot be queried directly).

const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
};

export class RefreshTokenError extends Error {
  code: string;
  statusCode = 401;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export async function issueToken(userId: string): Promise<{ token: string; id: string }> {
  const id = randomUUID();
  const secret = randomBytes(32).toString('base64url');
  const tokenHash = await argon2.hash(secret, ARGON2_OPTIONS);
  const expiresAt = new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000);

  await query(
    `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4)`,
    [id, userId, tokenHash, expiresAt]
  );
  return { token: `${id}.${secret}`, id };
}

/**
 * Rotate a refresh token. On reuse of a revoked token, revokes ALL of the
 * user's refresh tokens (reuse detection) and throws REFRESH_TOKEN_REUSE.
 */
export async function rotateRefreshToken(
  presentedToken: string
): Promise<{ token: string; userId: string }> {
  const dot = presentedToken.indexOf('.');
  if (dot <= 0) throw new RefreshTokenError('UNAUTHORIZED', 'Malformed refresh token');
  const id = presentedToken.slice(0, dot);
  const secret = presentedToken.slice(dot + 1);

  const { rows } = await query<{
    id: string;
    user_id: string;
    token_hash: string;
    expires_at: Date;
    revoked_at: Date | null;
  }>(
    `SELECT id, user_id, token_hash, expires_at, revoked_at
     FROM refresh_tokens WHERE id = $1`,
    [id]
  );
  const row = rows[0];
  if (!row) throw new RefreshTokenError('UNAUTHORIZED', 'Unknown refresh token');

  if (row.revoked_at) {
    // Reuse of an already-rotated token -> compromise assumption: kill all sessions
    await revokeAllForUser(row.user_id);
    throw new RefreshTokenError(
      'REFRESH_TOKEN_REUSE',
      'Refresh token reuse detected; all sessions revoked'
    );
  }
  if (row.expires_at.getTime() < Date.now()) {
    throw new RefreshTokenError('UNAUTHORIZED', 'Refresh token expired');
  }
  const valid = await argon2.verify(row.token_hash, secret);
  if (!valid) throw new RefreshTokenError('UNAUTHORIZED', 'Invalid refresh token');

  const { token } = await withTransaction(async (client) => {
    await client.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [id]);
    const newId = randomUUID();
    const newSecret = randomBytes(32).toString('base64url');
    const newHash = await argon2.hash(newSecret, ARGON2_OPTIONS);
    const expiresAt = new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000);
    await client.query(
      `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [newId, row.user_id, newHash, expiresAt]
    );
    return { token: `${newId}.${newSecret}` };
  });

  return { token, userId: row.user_id };
}

export async function revokeAllForUser(userId: string): Promise<void> {
  await query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [
    userId,
  ]);
}

export async function revokeTokenById(id: string): Promise<void> {
  await query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL`, [id]);
}

/** Parse "<id>.<secret>" -> row id for logout. */
export function tokenRowId(token: string): string | null {
  const dot = token.indexOf('.');
  return dot > 0 ? token.slice(0, dot) : null;
}

export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}
