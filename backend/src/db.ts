import pg from 'pg';
import { config } from './config.js';

// Money is stored as integer paise and counts are small: return int8 / numeric (e.g. sum() of bigint) as JS numbers, not strings.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

// Managed Postgres (Supabase pooler) needs TLS; its certificate chain is not in Node's store, so DB_SSL=true encrypts without chain verification.
const ssl = process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined;
const poolMax = Number(process.env.DB_POOL_MAX ?? 10);
// Tenant pool: DB role is subject to Row Level Security.
export const appPool = new pg.Pool({ connectionString: config.DATABASE_URL, max: poolMax, ssl });
// System pool: DB role has BYPASSRLS. Only for auth, super admin, webhooks and jobs.
export const sysPool = new pg.Pool({ connectionString: config.SYSTEM_DATABASE_URL, max: poolMax, ssl });

export type Db = pg.PoolClient;

async function tx<T>(pool: pg.Pool, setup: (c: Db) => Promise<void>, fn: (c: Db) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await setup(c);
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Runs fn inside a transaction where Postgres RLS restricts every query to one tenant. */
export function withTenant<T>(tenantId: string, fn: (c: Db) => Promise<T>): Promise<T> {
  if (!UUID.test(tenantId)) throw new Error('withTenant: invalid tenant id');
  return tx(appPool, async (c) => { await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]); }, fn);
}

/** Transaction on the privileged system role (bypasses RLS). Never expose to tenant-controlled input. */
export function withSystem<T>(fn: (c: Db) => Promise<T>): Promise<T> {
  return tx(sysPool, async () => undefined, fn);
}

export const sys = {
  query: <R extends pg.QueryResultRow = any>(text: string, params?: unknown[]) => sysPool.query<R>(text, params as any[]),
};

export async function closePools() {
  await Promise.all([appPool.end(), sysPool.end()]);
}
