import type { Db } from '../db.js';

export const TRASH_TYPES = ['customers', 'leads', 'appointments', 'services', 'staff'] as const;
export type TrashType = (typeof TRASH_TYPES)[number];

export const ENT: Record<TrashType, { table: string; label: string; where: string; restore: string }> = {
  customers: { table: 'customers', label: `name || ' · ' || mobile`, where: '', restore: 'deleted_at=NULL' },
  leads: { table: 'leads', label: 'name', where: '', restore: 'deleted_at=NULL' },
  appointments: { table: 'appointments', where: '', restore: 'deleted_at=NULL',
    label: `COALESCE((SELECT name FROM customers c WHERE c.id=appointments.customer_id),'Customer') || ' · ' || to_char(starts_at AT TIME ZONE 'Asia/Kolkata','DD Mon YYYY HH12:MI AM')` },
  services: { table: 'services', label: 'name', where: '', restore: 'deleted_at=NULL' },
  staff: { table: 'users', label: `full_name || ' · ' || email`, where: ' AND is_owner=false', restore: `deleted_at=NULL, status='active'` },
};

/**
 * Permanently erases one trashed record. A customer that still has invoices, payments or memberships cannot be removed
 * (those financial records must be kept), so its personal details are erased in place instead.
 */
export async function purgeRow(c: Db, type: TrashType, id: string): Promise<'deleted' | 'anonymized' | 'missing'> {
  const e = ENT[type];
  await c.query('SAVEPOINT purge_row');
  try {
    const r = await c.query(`DELETE FROM ${e.table} WHERE id=$1 AND deleted_at IS NOT NULL${e.where}`, [id]);
    await c.query('RELEASE SAVEPOINT purge_row');
    return r.rowCount ? 'deleted' : 'missing';
  } catch (err) {
    await c.query('ROLLBACK TO SAVEPOINT purge_row');
    if ((err as { code?: string }).code !== '23503') throw err;
    if (type === 'customers') {
      await c.query(
        `UPDATE customers SET name='Deleted customer', mobile='erased-' || id::text, email=NULL, gender=NULL, date_of_birth=NULL, address=NULL,
                city=NULL, notes=NULL, tags='{}', source=NULL WHERE id=$1 AND deleted_at IS NOT NULL`, [id]);
      return 'anonymized';
    }
    throw err;
  }
}

/** System-wide sweep: erases everything that has been in the trash longer than the retention window. */
export async function purgeExpiredTrash(c: Db, days: number) {
  const out = { deleted: 0, anonymized: 0 };
  for (const type of TRASH_TYPES) {
    const e = ENT[type];
    const { rows } = await c.query(
      `SELECT id FROM ${e.table} WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => $1)${e.where}
         ${type === 'customers' ? `AND name <> 'Deleted customer'` : ''} LIMIT 500`, [days]);
    for (const { id } of rows) {
      const r = await purgeRow(c, type, id);
      if (r === 'deleted') out.deleted++; else if (r === 'anonymized') out.anonymized++;
    }
  }
  return out;
}
