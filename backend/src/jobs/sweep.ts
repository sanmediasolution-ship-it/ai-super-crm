import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from '../config.js';
import { sys, withSystem } from '../db.js';
import { audit } from '../services/audit.js';
import { sendTemplate } from '../services/email.js';
import { dateIN } from '../utils/format.js';
import { runAllAutomations } from '../services/automation.js';
import { purgeExpiredTrash } from '../services/trash.js';

const link = () => `${config.APP_URL}/app/subscription`;

/** Persists lapsed subscriptions, sends expiry reminders and purges accounts past their retention window. */
export async function runMaintenance() {
  const summary = { expired: 0, warned: 0, purged: 0, trashErased: 0, trashAnonymized: 0 };

  const expired = await sys.query(
    `UPDATE subscriptions s SET status='expired'
       FROM tenants t
      WHERE t.id=s.tenant_id AND t.deleted_at IS NULL AND t.status='active'
        AND ((s.status='trial' AND s.trial_start IS NOT NULL AND s.trial_end <= now()) OR (s.status='active' AND s.current_period_end <= now()))
      RETURNING s.tenant_id`);
  for (const { tenant_id } of expired.rows) {
    summary.expired++;
    const o = (await sys.query(`SELECT u.email, u.full_name, t.name AS business FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.tenant_id=$1 AND u.is_owner`, [tenant_id])).rows[0];
    await withSystem((c) => audit(c, { tenantId: tenant_id, actorType: 'system', action: 'subscription.expired' }));
    if (o) void sendTemplate('subscription_expired', o.email, { name: o.full_name, business: o.business, link: link() }, tenant_id);
  }

  const soon = await sys.query(
    `SELECT s.tenant_id, CASE WHEN s.status='trial' THEN s.trial_end ELSE s.current_period_end END AS ends_at, u.email, u.full_name, t.name AS business
       FROM subscriptions s JOIN tenants t ON t.id=s.tenant_id JOIN users u ON u.tenant_id=t.id AND u.is_owner
      WHERE t.deleted_at IS NULL AND t.status='active' AND s.status IN ('trial','active')
        AND (CASE WHEN s.status='trial' THEN s.trial_end ELSE s.current_period_end END) BETWEEN now() AND now() + interval '3 days'
        AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.tenant_id=s.tenant_id AND a.action='subscription.expiry_warning' AND a.created_at > now() - interval '4 days')`);
  for (const r of soon.rows) {
    summary.warned++;
    await withSystem((c) => audit(c, { tenantId: r.tenant_id, actorType: 'system', action: 'subscription.expiry_warning' }));
    void sendTemplate('subscription_expiring', r.email, { name: r.full_name, business: r.business, end_date: dateIN(r.ends_at), link: link() }, r.tenant_id);
  }

  const old = await sys.query(`SELECT id, name FROM tenants WHERE deleted_at IS NOT NULL AND deleted_at < now() - make_interval(days => $1)`, [config.ACCOUNT_RETENTION_DAYS]);
  for (const t of old.rows) {
    await withSystem(async (c) => {
      await audit(c, { tenantId: null, actorType: 'system', action: 'tenant.purged', entityType: 'tenant', entityId: t.id, meta: { name: t.name } });
      await c.query('DELETE FROM tenants WHERE id=$1', [t.id]); // ON DELETE CASCADE removes all tenant-owned rows
    });
    summary.purged++;
  }
  const tr = await withSystem((c) => purgeExpiredTrash(c, config.TRASH_RETENTION_DAYS));
  summary.trashErased = tr.deleted; summary.trashAnonymized = tr.anonymized;
  return summary;
}

/** BullMQ (Redis) when configured, otherwise an in-process hourly timer. */
export function startJobs() {
  if (config.REDIS_URL) {
    const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    const queue = new Queue('maintenance', { connection });
    void queue.upsertJobScheduler('hourly-maintenance', { every: 3_600_000 }, { name: 'sweep', opts: { removeOnComplete: 20, removeOnFail: 50 } });
    new Worker('maintenance', async () => runMaintenance(), { connection });
    const auto = new Queue('automations', { connection });
    void auto.upsertJobScheduler('automations-every-15m', { every: 900_000 }, { name: 'run', opts: { removeOnComplete: 20, removeOnFail: 50 } });
    new Worker('automations', async () => runAllAutomations(), { connection, concurrency: 1 });
    console.log('Background jobs: BullMQ (hourly maintenance, 15-minute automations)');
  } else {
    setInterval(() => { runMaintenance().catch((e) => console.error('maintenance failed', e)); }, 3_600_000).unref();
    setInterval(() => { runAllAutomations().catch((e) => console.error('automations failed', e)); }, 900_000).unref();
    console.log('Background jobs: in-process timer (set REDIS_URL to use BullMQ)');
  }
}
