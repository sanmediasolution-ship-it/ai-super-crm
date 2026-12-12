// Production entry for single-service hosting (Render). Creates the two least-privilege DB roles, migrates, seeds the super admin, then starts the API.
// Needs ADMIN_DATABASE_URL (the database owner), plus APP_DB_PASSWORD and SYSTEM_DB_PASSWORD (any long random strings).
import pg from 'pg';
import { spawnSync } from 'node:child_process';

const admin = process.env.ADMIN_DATABASE_URL;
const { APP_DB_PASSWORD: appPw, SYSTEM_DB_PASSWORD: sysPw } = process.env;
if (!admin || !appPw || !sysPw) { console.error('Set ADMIN_DATABASE_URL, APP_DB_PASSWORD and SYSTEM_DB_PASSWORD'); process.exit(1); }

const client = new pg.Client({ connectionString: admin });
await client.connect();
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const ensure = async (name, attrs, pw) => {
  const has = (await client.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [name])).rowCount;
  await client.query(has ? `ALTER ROLE ${name} LOGIN ${attrs} PASSWORD ${lit(pw)}` : `CREATE ROLE ${name} LOGIN ${attrs} PASSWORD ${lit(pw)}`);
};
try {
  await ensure('aisupercrm_app', 'NOSUPERUSER NOBYPASSRLS', appPw);
  await ensure('aisupercrm_system', 'NOSUPERUSER BYPASSRLS', sysPw);
} catch (e) { console.error('Could not create database roles (the system role needs BYPASSRLS, which this database user may not be allowed to grant):', e.message); process.exit(1); }
await client.end();

const withUser = (u, pw) => { const x = new URL(admin); x.username = u; x.password = pw; return x.toString(); };
process.env.DATABASE_URL = withUser('aisupercrm_app', appPw);
process.env.SYSTEM_DATABASE_URL = withUser('aisupercrm_system', sysPw);
process.env.MIGRATION_DATABASE_URL = admin;
process.env.NODE_ENV = 'production';
process.env.SERVE_FRONTEND = 'true';

const { runMigrations } = await import('../dist/src/migrate.js');
await runMigrations();
if (process.env.SEED_SUPERADMIN_EMAIL && process.env.SEED_SUPERADMIN_PASSWORD) {
  const r = spawnSync(process.execPath, ['dist/src/scripts/seedSuperAdmin.js'], { stdio: 'inherit', env: process.env });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
await import('../dist/src/server.js');
