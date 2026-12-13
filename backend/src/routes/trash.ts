import { assertSeats } from '../services/seats.js';
import { Router } from 'express';
import { z } from 'zod';
import { withTenant, withSystem } from '../db.js';
import { config } from '../config.js';
import { authenticate, clearUserCookie, requireActiveSubscription, requirePermission } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { sendTemplate } from '../services/email.js';
import { ENT, TRASH_TYPES, purgeRow, type TrashType } from '../services/trash.js';
import { ApiError, conflict, forbidden, notFound, parse } from '../utils/errors.js';
import { uuid } from '../utils/crm.js';
import { verifyPassword } from '../utils/crypto.js';
import { sys } from '../db.js';

export const trashRouter = Router();
// Trash and deletion stay reachable even after a trial ends: people must always be able to get their data out and erase it.
trashRouter.use(authenticate);
const A = (req: any) => req.auth!;
const DAYS = () => config.TRASH_RETENTION_DAYS;
const typeP = z.enum(TRASH_TYPES);
const log = (req: any, c: any, action: string, entityType: string | undefined, entityId: string | undefined, meta: Record<string, unknown> = {}) =>
  audit(c, { tenantId: A(req).tenantId, actorType: 'user', actorId: A(req).userId, action, entityType, entityId, meta, ip: req.ip });

trashRouter.get('/trash', requirePermission('settings.manage'), async (req, res) => {
  const items = await withTenant(A(req).tenantId, async (c) => {
    const out: any[] = [];
    for (const type of TRASH_TYPES) {
      const e = ENT[type];
      const { rows } = await c.query(
        `SELECT id, ${e.label} AS label, deleted_at AS "deletedAt" FROM ${e.table}
          WHERE deleted_at IS NOT NULL AND deleted_at > now() - make_interval(days => $1)${e.where} ${type === 'customers' ? `AND name <> 'Deleted customer'` : ''}
          ORDER BY deleted_at DESC LIMIT 300`, [DAYS()]);
      for (const r of rows) out.push({ ...r, type, purgeAt: new Date(new Date(r.deletedAt).getTime() + DAYS() * 86_400_000).toISOString() });
    }
    return out.sort((a, b) => +new Date(b.deletedAt) - +new Date(a.deletedAt));
  });
  res.json({ items, retentionDays: DAYS() });
});

trashRouter.post('/trash/:type/:id/restore', requirePermission('settings.manage'), requireActiveSubscription, async (req, res) => {
  const type = parse(typeP, req.params.type) as TrashType; const id = parse(uuid, req.params.id); const e = ENT[type];
  await withTenant(A(req).tenantId, async (c) => {
    if (type === 'appointments') {
      const ok = (await c.query(`SELECT 1 FROM appointments a JOIN customers cu ON cu.id=a.customer_id WHERE a.id=$1 AND cu.deleted_at IS NULL`, [id])).rowCount;
      if (!ok) throw conflict('Restore the customer first, then restore this appointment.', 'customer_in_trash');
    }
    try {
      const r = await c.query(`UPDATE ${e.table} SET ${e.restore} WHERE id=$1 AND deleted_at IS NOT NULL${e.where}
                                AND deleted_at > now() - make_interval(days => $2)`, [id, DAYS()]);
      if (!r.rowCount) throw notFound('This item is no longer in the trash');
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw conflict('Another active customer already uses this mobile number. Change or delete that one first.', 'duplicate');
      throw err;
    }
    if (type === 'staff') await assertSeats(c);
    await log(req, c, `${type}.restored`, type, id);
  });
  res.json({ ok: true });
});

trashRouter.delete('/trash/:type/:id', requirePermission('settings.manage'), async (req, res) => {
  const type = parse(typeP, req.params.type) as TrashType; const id = parse(uuid, req.params.id);
  const r = await withTenant(A(req).tenantId, async (c) => {
    const out = await purgeRow(c, type, id);
    if (out === 'missing') throw notFound('This item is not in the trash');
    await log(req, c, `${type}.purged`, type, id, { result: out });
    return out;
  });
  res.json({ ok: true, result: r });
});

trashRouter.post('/trash/empty', requirePermission('settings.manage'), async (req, res) => {
  const n = await withTenant(A(req).tenantId, async (c) => {
    let count = 0;
    for (const type of TRASH_TYPES) {
      const { rows } = await c.query(`SELECT id FROM ${ENT[type].table} WHERE deleted_at IS NOT NULL${ENT[type].where} ${type === 'customers' ? `AND name <> 'Deleted customer'` : ''}`);
      for (const { id } of rows) { if ((await purgeRow(c, type, id)) !== 'missing') count++; }
    }
    await log(req, c, 'trash.emptied', undefined, undefined, { count });
    return count;
  });
  res.json({ ok: true, erased: n });
});

/** Owner re-enters their password before any bulk erase. */
async function confirmOwner(req: any, password: string) {
  if (!A(req).isOwner) throw forbidden('Only the account owner can do this');
  const u = (await sys.query('SELECT password_hash FROM users WHERE id=$1', [A(req).userId])).rows[0];
  if (!u || !(await verifyPassword(password, u.password_hash))) throw new ApiError(403, 'wrong_password', 'That password is not correct.');
}

/** Offline edition: the data wipe happens on the device, so the server only re-checks the owner's password first. */
trashRouter.post('/account/confirm-password', async (req, res) => {
  await confirmOwner(req, parse(z.object({ password: z.string().min(1).max(128) }), req.body).password);
  res.json({ ok: true });
});

/** "Delete all my data": everything moves to the 30-day trash (restorable), nothing is erased immediately. */
trashRouter.post('/data/delete-all', async (req, res) => {
  const d = parse(z.object({ password: z.string().min(1).max(128), confirm: z.literal('DELETE MY DATA') }), req.body);
  await confirmOwner(req, d.password);
  const counts = await withTenant(A(req).tenantId, async (c) => {
    const out: Record<string, number> = {};
    for (const t of ['appointments', 'leads', 'customers', 'services'] as const) {
      out[t] = (await c.query(`UPDATE ${t} SET deleted_at=now() WHERE deleted_at IS NULL`)).rowCount ?? 0;
    }
    await log(req, c, 'data.delete_all', undefined, undefined, out);
    return out;
  });
  res.json({ ok: true, moved: counts, restorableDays: DAYS() });
});

/** Account deletion: the workspace is closed now and permanently erased after the retention window unless restored. */
trashRouter.post('/account/delete', async (req, res) => {
  const d = parse(z.object({ password: z.string().min(1).max(128), confirm: z.literal('DELETE MY ACCOUNT') }), req.body);
  await confirmOwner(req, d.password);
  const a = A(req);
  await withSystem(async (c) => {
    await c.query("UPDATE tenants SET deleted_at=now(), deleted_by='owner' WHERE id=$1 AND deleted_at IS NULL", [a.tenantId]);
    await audit(c, { tenantId: a.tenantId, actorType: 'user', actorId: a.userId, action: 'account.deletion_requested', ip: req.ip });
  });
  clearUserCookie(res);
  void sendTemplate('account_deletion', a.email, { name: a.fullName, business: a.business, days: config.ACCOUNT_RETENTION_DAYS, link: `${config.APP_URL}/login` }, a.tenantId);
  res.json({ ok: true, restorableDays: config.ACCOUNT_RETENTION_DAYS });
});
