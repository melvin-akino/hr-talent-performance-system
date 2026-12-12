import { Client } from 'pg';
import { hashPassword } from '../common/crypto';

async function main() {
  const connString =
    process.env.ADMIN_DATABASE_URL ||
    process.env.DATABASE_URL ||
    (process.env.NODE_ENV !== 'production'
      ? 'postgres://hr_migrator:devmigrator@127.0.0.1:15432/hr'
      : undefined);

  if (!connString) {
    throw new Error('ADMIN_DATABASE_URL or DATABASE_URL is required');
  }

  const email = process.argv[2] || process.env.SUPERADMIN_EMAIL || 'superadmin@summitlogic.io';
  const password =
    process.argv[3] ||
    process.env.SUPERADMIN_PASSWORD ||
    (process.env.NODE_ENV !== 'production' ? 'SuperAdminPassword123!' : undefined);
  const name = process.argv[4] || 'Summit Platform Superadmin';

  if (!password || password.length < 12) {
    throw new Error('A superadmin password (>= 12 chars) must be provided via arg or SUPERADMIN_PASSWORD');
  }

  const client = new Client({ connectionString: connString });
  await client.connect();

  console.log(`Seeding superadmin: ${email}...`);
  const hashed = await hashPassword(password);

  const res = await client.query(
    `INSERT INTO app.platform_superadmin (email, password_hash, full_name, is_active)
     VALUES ($1, $2, $3, TRUE)
     ON CONFLICT (email) DO UPDATE
       SET password_hash = EXCLUDED.password_hash,
           full_name = EXCLUDED.full_name,
           is_active = TRUE,
           updated_at = now()
     RETURNING id, email, full_name`,
    [email.toLowerCase(), hashed, name],
  );

  console.log('Superadmin ready:', res.rows[0]);
  await client.end();
}

main().catch((err) => {
  console.error('Failed to seed superadmin:', err);
  process.exit(1);
});
