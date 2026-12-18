// Ordered SQL migration runner. Applies db/migrations/*.sql in filename order.
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://cwms:cwms_dev_password@localhost:5434/cwms';

const client = new pg.Client({ connectionString: DATABASE_URL });
await client.connect();

await client.query(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    filename VARCHAR(255) PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`);

const files = readdirSync(join(__dirname, 'migrations'))
  .filter((f) => f.endsWith('.sql'))
  .sort();

for (const file of files) {
  const { rows } = await client.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file]);
  if (rows.length > 0) {
    console.log(`skip  ${file} (already applied)`);
    continue;
  }
  const sql = readFileSync(join(__dirname, 'migrations', file), 'utf8');
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
    await client.query('COMMIT');
    console.log(`apply ${file}`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(`FAIL  ${file}: ${err.message}`);
    process.exitCode = 1;
    break;
  }
}

await client.end();
