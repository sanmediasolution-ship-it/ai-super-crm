import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from './config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = [path.resolve(here, '../migrations'), path.resolve(here, '../../migrations')].find((d) => fs.existsSync(d))!;

export async function runMigrations(log = true) {
  const url = config.MIGRATION_DATABASE_URL ?? config.SYSTEM_DATABASE_URL;
  const client = new pg.Client({ connectionString: url, ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined });
  await client.connect();
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    // Read-only fast path: when everything is already applied, run no DDL at all (the runtime role has no CREATE privilege in production).
    const exists = (await client.query(`SELECT to_regclass('public.schema_migrations') AS t`)).rows[0].t;
    if (exists) {
      const applied = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
      if (files.every((f) => applied.has(f))) return;
    }
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const f of files) {
      if (done.has(f)) continue;
      await client.query('BEGIN');
      try {
        await client.query(fs.readFileSync(path.join(dir, f), 'utf8'));
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f]);
        await client.query('COMMIT');
        if (log) console.log(`applied ${f}`);
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${f} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  runMigrations().then(() => console.log('migrations up to date')).catch((e) => { console.error(e); process.exit(1); });
}
