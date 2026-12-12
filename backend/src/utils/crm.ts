import { z } from 'zod';
import type { Db } from '../db.js';
import { badRequest, conflict } from './errors.js';

export const optText = (n = 300) => z.string().trim().max(n).nullish().transform((v) => v || null);
export const uuid = z.string().uuid();
export const optUuid = z.string().uuid().nullish().transform((v) => v || null);
export const mobile = z.string().trim().transform((s) => s.replace(/[\s-]/g, '')).refine((s) => /^\+?\d{7,15}$/.test(s), 'Enter a valid mobile number');
export const optEmail = z.string().trim().toLowerCase().email().max(200).nullish().or(z.literal('')).transform((v) => v || null);
export const paise = z.number().int().min(0).max(100_000_000_00);
export const page = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(25), q: z.string().trim().max(100).optional() });

/**
 * Foreign keys are validated by Postgres with RLS bypassed, so a client could reference another
 * tenant's row id. Every referenced id is therefore re-read under the tenant's RLS context.
 */
export async function assertOwn(c: Db, table: 'customers' | 'services' | 'users' | 'branches' | 'leads' | 'appointments' | 'invoices' | 'inventory_items' | 'memberships' | 'membership_plans', id: string | null | undefined, label: string = table) {
  if (!id) return;
  const soft = ['inventory_items', 'membership_plans', 'memberships', 'invoices'].includes(table) ? '' : ' AND deleted_at IS NULL';
  const { rowCount } = await c.query(`SELECT 1 FROM ${table} WHERE id=$1${soft}`, [id]);
  if (!rowCount) throw badRequest(`Selected ${label.replace(/s$/, '').replace('_', ' ')} was not found`);
}

export function pgConflict(e: unknown, msg: string): never {
  if ((e as { code?: string })?.code === '23505') throw conflict(msg, 'duplicate');
  throw e;
}

/** Builds "SET a=$2, b=$3" from only the keys present in the patch. */
export function patchSql(patch: Record<string, unknown>, startAt = 2) {
  const keys = Object.keys(patch).filter((k) => patch[k] !== undefined);
  if (!keys.length) throw badRequest('Nothing to update');
  return { set: keys.map((k, i) => `${k}=$${i + startAt}`).join(', '), values: keys.map((k) => patch[k]) };
}
export const likeEsc = (s: string) => `%${s.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
