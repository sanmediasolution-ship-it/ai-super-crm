import { sys, withTenant, type Db } from '../db.js';
import { graph, graphJson, waNumber } from './meta.js';
import { getConnection } from './integrations.js';
import { dateIN } from '../utils/format.js';

export const KINDS = ['appointment_reminder', 'birthday', 'membership_expiry'] as const;
export type Kind = (typeof KINDS)[number];
const TZ = 'Asia/Kolkata';
const fmtTime = (d: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
const fmtDate = (d: Date | string) => dateIN(d);

type Rule = { kind: Kind; lead_value: number; send_hour: number; template_name: string; template_language: string };
type Target = { runKey: string; customerId: string; name: string; mobile: string; params: string[] };

/** Everything a rule should message right now. Opted-out and deleted customers, and customers with no mobile, are never selected. */
async function targets(c: Db, rule: Rule): Promise<Target[]> {
  const ok = `cu.deleted_at IS NULL AND cu.whatsapp_opt_out = false AND coalesce(cu.mobile,'') <> ''`;
  if (rule.kind === 'appointment_reminder') {
    const r = await c.query(`SELECT a.id, a.starts_at, cu.id AS cid, cu.name, cu.mobile, coalesce(s.name,'your appointment') AS service
        FROM appointments a JOIN customers cu ON cu.id=a.customer_id LEFT JOIN services s ON s.id=a.service_id
       WHERE a.deleted_at IS NULL AND a.status IN ('scheduled','confirmed') AND ${ok}
         AND a.starts_at > now() AND a.starts_at <= now() + make_interval(hours => $1) ORDER BY a.starts_at LIMIT 200`, [rule.lead_value]);
    // The key includes the start time, so a rescheduled appointment is reminded again, but an unchanged one never twice.
    return r.rows.map((x) => ({ runKey: `${x.id}:${new Date(x.starts_at).getTime()}`, customerId: x.cid, name: x.name, mobile: x.mobile, params: [x.name, x.service, fmtDate(x.starts_at), fmtTime(new Date(x.starts_at))] }));
  }
  if (rule.kind === 'birthday') {
    const r = await c.query(`SELECT cu.id, cu.name, cu.mobile, to_char(now() AT TIME ZONE '${TZ}', 'YYYY') AS yr FROM customers cu
       WHERE ${ok} AND cu.date_of_birth IS NOT NULL
         AND to_char(cu.date_of_birth,'MM-DD') = to_char(now() AT TIME ZONE '${TZ}','MM-DD')
         AND extract(hour FROM now() AT TIME ZONE '${TZ}') >= $1 LIMIT 200`, [rule.send_hour]);
    return r.rows.map((x) => ({ runKey: `${x.id}:${x.yr}`, customerId: x.id, name: x.name, mobile: x.mobile, params: [x.name] }));
  }
  const r = await c.query(`SELECT m.id, m.plan_name, m.expires_on, cu.id AS cid, cu.name, cu.mobile FROM memberships m JOIN customers cu ON cu.id=m.customer_id
     WHERE m.status='active' AND ${ok}
       AND m.expires_on >= (now() AT TIME ZONE '${TZ}')::date AND m.expires_on <= (now() AT TIME ZONE '${TZ}')::date + $1::int
       AND extract(hour FROM now() AT TIME ZONE '${TZ}') >= $2 LIMIT 200`, [rule.lead_value, rule.send_hour]);
  return r.rows.map((x) => ({ runKey: `${x.id}`, customerId: x.cid, name: x.name, mobile: x.mobile, params: [x.name, x.plan_name, fmtDate(x.expires_on)] }));
}

/** Runs every enabled rule for one business. Safe to call repeatedly: each (rule, target, occasion) is claimed once. */
export async function runTenantAutomations(tenantId: string) {
  const out = { sent: 0, failed: 0, skipped: '' as '' | 'whatsapp_not_connected' };
  await withTenant(tenantId, async (c) => {
    const rules = (await c.query(`SELECT * FROM automation_rules WHERE enabled AND template_name IS NOT NULL`)).rows as Rule[];
    if (!rules.length) return;
    const conn = await getConnection(c, 'whatsapp');
    if (!conn) { out.skipped = 'whatsapp_not_connected'; return; } // nothing is claimed, so messages go out once the number is connected
    for (const rule of rules) {
      for (const t of await targets(c, rule)) {
        const claim = await c.query(`INSERT INTO automation_runs (tenant_id,kind,run_key,customer_id) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id,kind,run_key) DO NOTHING RETURNING id`, [tenantId, rule.kind, t.runKey, t.customerId]);
        if (!claim.rows[0]) continue;
        const to = waNumber(t.mobile);
        const msg = (await c.query(`INSERT INTO whatsapp_messages (tenant_id,direction,phone,customer_id,body,template,status) VALUES ($1,'out',$2,$3,$4,$5,'queued') RETURNING id`, [tenantId, to, t.customerId, t.params.join(' | '), rule.template_name])).rows[0];
        try {
          const payload = { messaging_product: 'whatsapp', to, type: 'template', template: { name: rule.template_name, language: { code: rule.template_language }, components: [{ type: 'body', parameters: t.params.map((text) => ({ type: 'text', text })) }] } };
          const res = await graphJson(graph(`${conn.external_ref}/messages`), { method: 'POST', headers: { Authorization: `Bearer ${conn.secrets.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
          await c.query(`UPDATE whatsapp_messages SET status='sent', provider_message_id=$2 WHERE id=$1`, [msg.id, res.messages?.[0]?.id ?? null]);
          await c.query(`UPDATE automation_runs SET status='sent', message_id=$2 WHERE id=$1`, [claim.rows[0].id, msg.id]); out.sent++;
        } catch (e: any) {
          const m = String(e?.message ?? e).slice(0, 300);
          await c.query(`UPDATE whatsapp_messages SET status='failed', error=$2 WHERE id=$1`, [msg.id, m]);
          await c.query(`UPDATE automation_runs SET status='failed', error=$2, message_id=$3 WHERE id=$1`, [claim.rows[0].id, m, msg.id]); out.failed++; // not retried automatically: a rejected template should not spam
        }
      }
    }
  });
  return out;
}

/** All businesses with an enabled rule and a live subscription. One tenant failing never stops the others. */
export async function runAllAutomations() {
  const ids = (await sys.query(`SELECT DISTINCT r.tenant_id FROM automation_rules r JOIN tenants t ON t.id=r.tenant_id JOIN subscriptions s ON s.tenant_id=t.id
     WHERE r.enabled AND t.deleted_at IS NULL AND t.status='active' AND s.status IN ('trial','active')`)).rows.map((r) => r.tenant_id as string);
  const total = { tenants: ids.length, sent: 0, failed: 0 };
  for (const id of ids) { try { const r = await runTenantAutomations(id); total.sent += r.sent; total.failed += r.failed; } catch (e) { console.error('automation run failed', id, e); } }
  return total;
}
