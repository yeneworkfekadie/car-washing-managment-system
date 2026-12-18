import type { PoolClient } from 'pg';
import { query } from '../db.js';

/** Insert an immutable audit log row. Pass a tx client to join a transaction. */
export async function auditLog(
  entry: {
    actorUserId?: string | null;
    action: string;
    entityType?: string;
    entityId?: string;
    ipAddress?: string;
    changes?: unknown;
  },
  client?: PoolClient
): Promise<void> {
  const sql = `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, ip_address, changes_json)
               VALUES ($1, $2, $3, $4, $5, $6)`;
  const params = [
    entry.actorUserId ?? null,
    entry.action,
    entry.entityType ?? null,
    entry.entityId ?? null,
    entry.ipAddress ?? null,
    entry.changes ? JSON.stringify(entry.changes) : null,
  ];
  if (client) await client.query(sql, params);
  else await query(sql, params);
}
