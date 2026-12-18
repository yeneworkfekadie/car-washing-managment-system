// Deterministic seed: catalog, bays, and demo users with real Argon2id hashes.
import pg from 'pg';
import argon2 from 'argon2';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://cwms:cwms_dev_password@localhost:5434/cwms';
const DEV_PASSWORD = 'password123'; // dev-only seed password

const client = new pg.Client({ connectionString: DATABASE_URL });
await client.connect();

try {
  await client.query('BEGIN');

  await client.query(`
    INSERT INTO services (name, description, base_price_cents, duration_minutes, is_active) VALUES
      ('Express Wash',       'Exterior wash, rinse, and dry',            2000,  15, true),
      ('Deluxe Wash',        'Exterior + interior vacuum and wipe-down', 5000,  30, true),
      ('Ceramic Detail',     'Full ceramic coating detail package',     12000, 60, true)
    ON CONFLICT DO NOTHING
  `);

  await client.query(`
    INSERT INTO add_ons (name, price_cents, duration_minutes, is_active) VALUES
      ('Ceramic Sealant',      1500, 20, true),
      ('Pet Hair Extraction',  2000, 15, true)
    ON CONFLICT DO NOTHING
  `);

  await client.query(`
    INSERT INTO bays (bay_number, name, status) VALUES
      (1, 'Bay 1', 'AVAILABLE'),
      (2, 'Bay 2', 'AVAILABLE'),
      (3, 'Bay 3', 'AVAILABLE'),
      (4, 'Bay 4', 'AVAILABLE')
    ON CONFLICT (bay_number) DO NOTHING
  `);

  const passwordHash = await argon2.hash(DEV_PASSWORD, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 4,
  });

  const users = [
    ['Admin User', 'admin@cwms.local', 'ADMIN'],
    ['Manager User', 'manager@cwms.local', 'MANAGER'],
    ['Attendant User', 'attendant@cwms.local', 'ATTENDANT'],
    ['Demo Customer', 'customer@cwms.local', 'CUSTOMER'],
  ];

  for (const [name, email, role] of users) {
    await client.query(
      `INSERT INTO users (name, email, password_hash, role, verified)
       VALUES ($1, $2, $3, $4, true)
       ON CONFLICT (email) DO NOTHING`,
      [name, email, passwordHash, role]
    );
  }

  await client.query('COMMIT');
  console.log('Seed complete.');
  console.log(`Demo users (password: ${DEV_PASSWORD}):`);
  for (const [, email] of users) console.log(`  - ${email}`);
} catch (err) {
  await client.query('ROLLBACK');
  console.error('Seed failed:', err.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
