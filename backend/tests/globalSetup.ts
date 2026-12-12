import pg from 'pg';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Rebuild the test schema from the real migration files before the suite runs.
export default async function setup() {
  const c = new pg.Client({ connectionString: 'postgres://aisupercrm_owner:devpass@localhost:5432/aisupercrm_test' });
  await c.connect();
  await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO aisupercrm_owner;');
  const dir = path.resolve(__dirname, '../migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await c.query(readFileSync(path.join(dir, f), 'utf8'));
  await c.end();
}
