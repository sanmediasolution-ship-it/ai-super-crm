import type { Db } from '../db.js';
import { withTenant } from '../db.js';
import { decryptJson } from './secrets.js';
import { calendarCall, refreshAccess, TZ } from './google.js';

export type Provider = 'whatsapp' | 'google_calendar' | 'meta_leads';
export async function getConnection(c: Db, provider: Provider) {
  const r = (await c.query('SELECT * FROM integration_connections WHERE provider=$1', [provider])).rows[0];
  return r ? { ...r, secrets: r.secrets_enc ? decryptJson(r.secrets_enc) : {} } : null;
}

/**
 * Mirrors an appointment into the business's Google Calendar. Never throws: appointment saving must not depend on Google being up.
 * A failure is recorded on the appointment (google_sync_error) so the UI can show it and offer a retry.
 */
export async function syncAppointment(tenantId: string, appointmentId: string, action: 'upsert' | 'delete' = 'upsert') {
  try {
    await withTenant(tenantId, async (c) => {
      const conn = await getConnection(c, 'google_calendar');
      if (!conn) return; // 'error' status is informational: keep retrying so a transient outage heals itself
      const a = (await c.query(`SELECT a.*, cu.name AS customer, cu.mobile, s.name AS service, u.full_name AS staff FROM appointments a JOIN customers cu ON cu.id=a.customer_id
        LEFT JOIN services s ON s.id=a.service_id LEFT JOIN users u ON u.id=a.staff_user_id WHERE a.id=$1`, [appointmentId])).rows[0];
      if (!a) return;
      try {
        const token = await refreshAccess(conn.secrets.refreshToken);
        const dead = action === 'delete' || a.deleted_at || a.status === 'cancelled';
        if (dead) { if (a.google_event_id) await calendarCall(token, 'DELETE', a.google_event_id); await c.query('UPDATE appointments SET google_event_id=NULL, google_synced_at=now(), google_sync_error=NULL WHERE id=$1', [a.id]); return; }
        const body = { summary: `${a.service ?? 'Appointment'} – ${a.customer}`, description: [`Customer: ${a.customer} (${a.mobile})`, a.staff && `With: ${a.staff}`, a.notes].filter(Boolean).join('\n'),
          start: { dateTime: new Date(a.starts_at).toISOString(), timeZone: TZ }, end: { dateTime: new Date(a.ends_at).toISOString(), timeZone: TZ } };
        const ev = a.google_event_id ? await calendarCall(token, 'PATCH', a.google_event_id, body) : await calendarCall(token, 'POST', null, body);
        await c.query('UPDATE appointments SET google_event_id=$2, google_synced_at=now(), google_sync_error=NULL WHERE id=$1', [a.id, ev.id]);
        await c.query(`UPDATE integration_connections SET status='connected', last_error=NULL, last_checked_at=now() WHERE provider='google_calendar'`);
      } catch (e: any) {
        await c.query('UPDATE appointments SET google_sync_error=$2 WHERE id=$1', [a.id, String(e?.message ?? e).slice(0, 300)]);
        await c.query(`UPDATE integration_connections SET status='error', last_error=$1, last_checked_at=now() WHERE provider='google_calendar'`, [String(e?.message ?? e).slice(0, 300)]);
      }
    });
  } catch (e) { console.error('calendar sync failed', e); }
}
