import { Router } from 'express';
import { z } from 'zod';
import { config, googleConfigured, integrationKeyOk, metaWebhookConfigured } from '../config.js';
import { withTenant } from '../db.js';
import type { Db } from '../db.js';
import { authenticate, requireFeature, requireActiveSubscription, requirePermission } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { authUrl, exchangeCode, googleEmail, readState, refreshAccess, revoke, signState } from '../services/google.js';
import { getConnection, syncAppointment } from '../services/integrations.js';
import { graph, graphJson, last10, waNumber } from '../services/meta.js';
import { decryptJson, encryptJson } from '../services/secrets.js';
import { ApiError, badRequest, conflict, notFound, parse } from '../utils/errors.js';
import { page, uuid, optUuid } from '../utils/crm.js';

export const integrationsRouter = Router();
const A = (req: any) => req.auth!;
const log = (req: any, c: Db, action: string, meta: Record<string, unknown> = {}) =>
  audit(c, { tenantId: A(req).tenantId, actorType: 'user', actorId: A(req).userId, action, entityType: 'integration', meta, ip: req.ip });

// The Google redirect is a plain browser navigation; it still needs the signed-in session (checked against the state) but must not be blocked by the CSRF header rule.
integrationsRouter.get('/integrations/google/callback', authenticate, async (req, res) => {
  const back = (q: string) => res.redirect(`${config.APP_URL}/app/integrations?${q}`);
  try {
    if (!googleConfigured() || !integrationKeyOk()) return back('google=unavailable');
    if (typeof req.query.error === 'string') return back('google=denied');
    const st = readState(String(req.query.state ?? ''));
    if (st.t !== A(req).tenantId || st.u !== A(req).userId) return back('google=mismatch');
    const tok = await exchangeCode(String(req.query.code ?? ''));
    if (!tok.refresh_token) return back('google=no_refresh_token');
    const email = await googleEmail(tok.access_token);
    await withTenant(A(req).tenantId, async (c) => {
      await c.query(`INSERT INTO integration_connections (tenant_id,provider,status,display_name,secrets_enc,connected_by,last_checked_at)
        VALUES ($1,'google_calendar','connected',$2,$3,$4,now()) ON CONFLICT (tenant_id,provider) DO UPDATE SET status='connected', display_name=$2, secrets_enc=$3, last_error=NULL, connected_by=$4, last_checked_at=now()`,
        [A(req).tenantId, email, encryptJson({ refreshToken: tok.refresh_token }), A(req).userId]);
      await log(req, c, 'integration.google_connected');
    });
    return back('google=connected');
  } catch (e) { console.error('google callback failed', e); return back('google=failed'); }
});

integrationsRouter.use(authenticate, requireActiveSubscription);
integrationsRouter.use('/integrations', requireFeature('integrations'));
const manage = requirePermission('integrations.manage');

const LABEL: Record<string, string> = { whatsapp: 'WhatsApp Business', google_calendar: 'Google Calendar', meta_leads: 'Facebook & Instagram leads' };
integrationsRouter.get('/integrations', requirePermission('integrations.view'), async (req, res) => {
  const rows = await withTenant(A(req).tenantId, async (c) => (await c.query(`SELECT provider,status,display_name AS "displayName",external_ref AS "externalRef",last_error AS "lastError",last_checked_at AS "lastCheckedAt",config FROM integration_connections`)).rows);
  const platformReady = { whatsapp: integrationKeyOk() && metaWebhookConfigured(), meta_leads: integrationKeyOk() && metaWebhookConfigured(), google_calendar: integrationKeyOk() && googleConfigured() };
  const missing = (p: string) => p === 'google_calendar' ? ['INTEGRATION_ENCRYPTION_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI'].filter((k) => !(config as any)[k])
    : ['INTEGRATION_ENCRYPTION_KEY', 'META_APP_SECRET', 'META_WEBHOOK_VERIFY_TOKEN'].filter((k) => !(config as any)[k]);
  const items = (['whatsapp', 'meta_leads', 'google_calendar'] as const).map((p) => {
    const r = rows.find((x: any) => x.provider === p);
    const state = !platformReady[p] ? 'awaiting_configuration' : !r ? 'not_connected' : r.status === 'error' ? 'error' : 'connected';
    return { provider: p, label: LABEL[p], state, displayName: r?.displayName ?? null, externalRef: r?.externalRef ?? null, lastError: r?.lastError ?? null, lastCheckedAt: r?.lastCheckedAt ?? null, platformMissing: platformReady[p] ? [] : missing(p) };
  });
  res.json({ items, webhookPath: '/api/webhooks/meta' });
});

function need(ready: boolean, what: string) { if (!ready) throw new ApiError(503, 'awaiting_configuration', `${what} is awaiting server configuration. The platform owner needs to add the credentials first.`); }

async function save(req: any, provider: string, v: { status?: string; displayName: string | null; externalRef: string | null; secrets: unknown; config?: unknown }) {
  try {
    await withTenant(A(req).tenantId, async (c) => {
      await c.query(`INSERT INTO integration_connections (tenant_id,provider,status,display_name,external_ref,config,secrets_enc,connected_by,last_checked_at,last_error)
        VALUES ($1,$2,'connected',$3,$4,$5,$6,$7,now(),NULL) ON CONFLICT (tenant_id,provider) DO UPDATE SET status='connected', display_name=$3, external_ref=$4, config=$5, secrets_enc=$6, connected_by=$7, last_checked_at=now(), last_error=NULL`,
        [A(req).tenantId, provider, v.displayName, v.externalRef, JSON.stringify(v.config ?? {}), encryptJson(v.secrets), A(req).userId]);
      await log(req, c, `integration.${provider}_connected`);
    });
  } catch (e: any) { if (e.code === '23505') throw conflict('This account is already connected to another business on this platform.', 'already_connected'); throw e; }
}

// ---- WhatsApp: the tenant pastes their own Cloud API phone-number id + access token. We prove they work with a real Graph call before saying "connected".
integrationsRouter.put('/integrations/whatsapp', manage, async (req, res) => {
  need(integrationKeyOk() && metaWebhookConfigured(), 'WhatsApp');
  const d = parse(z.object({ phoneNumberId: z.string().trim().regex(/^\d{5,25}$/, 'Phone number ID is digits only'), accessToken: z.string().trim().min(20).max(1000) }), req.body);
  const info = await graphJson(graph(d.phoneNumberId, { fields: 'display_phone_number,verified_name' }), { headers: { Authorization: `Bearer ${d.accessToken}` } });
  await save(req, 'whatsapp', { displayName: [info.verified_name, info.display_phone_number].filter(Boolean).join(' · ') || d.phoneNumberId, externalRef: d.phoneNumberId, secrets: { accessToken: d.accessToken } });
  res.json({ ok: true, displayName: info.display_phone_number });
});
// ---- Facebook/Instagram lead forms via a Page access token; we also subscribe the page to the leadgen webhook.
integrationsRouter.put('/integrations/meta-leads', manage, async (req, res) => {
  need(integrationKeyOk() && metaWebhookConfigured(), 'Facebook & Instagram leads');
  const d = parse(z.object({ pageId: z.string().trim().regex(/^\d{5,25}$/, 'Page ID is digits only'), pageAccessToken: z.string().trim().min(20).max(1000) }), req.body);
  const bearer = { Authorization: `Bearer ${d.pageAccessToken}` };
  const info = await graphJson(graph(d.pageId, { fields: 'name' }), { headers: bearer });
  await graphJson(graph(`${d.pageId}/subscribed_apps`, { subscribed_fields: 'leadgen' }), { method: 'POST', headers: bearer });
  await save(req, 'meta_leads', { displayName: info.name ?? d.pageId, externalRef: d.pageId, secrets: { pageAccessToken: d.pageAccessToken } });
  res.json({ ok: true, displayName: info.name });
});
integrationsRouter.get('/integrations/google/connect', manage, (req, res) => {
  need(integrationKeyOk() && googleConfigured(), 'Google Calendar');
  res.json({ url: authUrl(signState(A(req).tenantId, A(req).userId)) });
});

const PROVIDER = z.enum(['whatsapp', 'meta-leads', 'google']).transform((p) => ({ whatsapp: 'whatsapp', 'meta-leads': 'meta_leads', google: 'google_calendar' } as const)[p]);
/** Re-runs the real provider check, so "connected" always reflects reality. */
integrationsRouter.post('/integrations/:provider/check', manage, async (req, res) => {
  const provider = parse(PROVIDER, req.params.provider);
  const out = await withTenant(A(req).tenantId, async (c) => {
    const conn = await getConnection(c, provider); if (!conn) throw notFound('Not connected');
    let err: string | null = null;
    try {
      if (provider === 'whatsapp') await graphJson(graph(conn.external_ref, { fields: 'display_phone_number' }), { headers: { Authorization: `Bearer ${conn.secrets.accessToken}` } });
      else if (provider === 'meta_leads') await graphJson(graph(conn.external_ref, { fields: 'name' }), { headers: { Authorization: `Bearer ${conn.secrets.pageAccessToken}` } });
      else await refreshAccess(conn.secrets.refreshToken);
    } catch (e: any) { err = e.message ?? 'Check failed'; }
    await c.query(`UPDATE integration_connections SET status=$2, last_error=$3, last_checked_at=now() WHERE provider=$1`, [provider, err ? 'error' : 'connected', err]);
    return { ok: !err, error: err };
  });
  res.json(out);
});
integrationsRouter.delete('/integrations/:provider', manage, async (req, res) => {
  const provider = parse(PROVIDER, req.params.provider);
  await withTenant(A(req).tenantId, async (c) => {
    const conn = await getConnection(c, provider).catch(() => null);
    if (provider === 'google_calendar' && conn?.secrets?.refreshToken) await revoke(conn.secrets.refreshToken);
    const r = await c.query('DELETE FROM integration_connections WHERE provider=$1', [provider]);
    if (!r.rowCount) throw notFound('Not connected');
    await log(req, c, `integration.${provider}_disconnected`);
  });
  res.json({ ok: true });
});
integrationsRouter.post('/appointments/:id/sync-calendar', requirePermission('appointments.manage'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  await syncAppointment(A(req).tenantId, id);
  const r = await withTenant(A(req).tenantId, async (c) => (await c.query('SELECT google_event_id IS NOT NULL AS "onGoogle", google_sync_error AS "googleError" FROM appointments WHERE id=$1', [id])).rows[0]);
  if (!r) throw notFound('Appointment not found');
  res.json(r);
});

// ============================================================ WhatsApp messaging
const MSG = `m.id,m.direction,m.phone,m.customer_id AS "customerId",m.lead_id AS "leadId",m.body,m.template,m.status,m.error,m.created_at AS "createdAt"`;
integrationsRouter.get('/whatsapp/messages', requirePermission('customers.view'), async (req, res) => {
  const f = parse(z.object({ customerId: uuid.optional(), leadId: uuid.optional() }).merge(page.pick({ limit: true })), req.query);
  if (!f.customerId && !f.leadId) throw badRequest('Choose a customer or a lead');
  const rows = await withTenant(A(req).tenantId, async (c) => (await c.query(`SELECT ${MSG} FROM whatsapp_messages m WHERE ${f.customerId ? 'm.customer_id=$1' : 'm.lead_id=$1'} ORDER BY m.created_at DESC LIMIT ${f.limit}`, [f.customerId ?? f.leadId])).rows);
  res.json({ items: rows.reverse() });
});
integrationsRouter.get('/whatsapp/inbox', requirePermission('customers.view'), async (req, res) => {
  const rows = await withTenant(A(req).tenantId, async (c) => (await c.query(`
    SELECT DISTINCT ON (m.phone) ${MSG}, COALESCE(cu.name, l.name) AS name,
      (SELECT count(*)::int FROM whatsapp_messages x WHERE x.phone=m.phone AND x.direction='in' AND x.created_at > COALESCE((SELECT max(created_at) FROM whatsapp_messages y WHERE y.phone=m.phone AND y.direction='out'), 'epoch')) AS "unanswered"
    FROM whatsapp_messages m LEFT JOIN customers cu ON cu.id=m.customer_id LEFT JOIN leads l ON l.id=m.lead_id ORDER BY m.phone, m.created_at DESC`)).rows);
  rows.sort((a: any, b: any) => +new Date(b.createdAt) - +new Date(a.createdAt));
  res.json({ items: rows.slice(0, 100) });
});

const sendBody = z.object({ customerId: optUuid, leadId: optUuid, text: z.string().trim().min(1).max(4000).optional(),
  template: z.object({ name: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, 'Template names use lowercase letters, numbers and underscores'), language: z.string().trim().min(2).max(10).default('en'), params: z.array(z.string().max(1000)).max(20).default([]) }).optional() })
  .refine((d) => !!d.customerId !== !!d.leadId, 'Choose either a customer or a lead')
  .refine((d) => !!d.text !== !!d.template, 'Send either a text or a template');
integrationsRouter.post('/whatsapp/send', requirePermission('customers.manage'), async (req, res) => {
  const d = parse(sendBody, req.body);
  const r = await withTenant(A(req).tenantId, async (c) => {
    const conn = await getConnection(c, 'whatsapp');
    if (!conn) throw new ApiError(409, 'whatsapp_not_connected', 'Connect your WhatsApp Business number in Integrations first.');
    const who = (await c.query(d.customerId ? 'SELECT id,name,mobile FROM customers WHERE id=$1 AND deleted_at IS NULL' : 'SELECT id,name,mobile FROM leads WHERE id=$1 AND deleted_at IS NULL', [d.customerId ?? d.leadId])).rows[0];
    if (!who) throw badRequest('Recipient not found');
    const to = waNumber(who.mobile);
    const payload: any = { messaging_product: 'whatsapp', to };
    if (d.template) payload.type = 'template', payload.template = { name: d.template.name, language: { code: d.template.language }, ...(d.template.params.length ? { components: [{ type: 'body', parameters: d.template.params.map((t) => ({ type: 'text', text: t })) }] } : {}) };
    else payload.type = 'text', payload.text = { body: d.text, preview_url: false };
    const row = (await c.query(`INSERT INTO whatsapp_messages (tenant_id,direction,phone,customer_id,lead_id,body,template,status,created_by) VALUES ($1,'out',$2,$3,$4,$5,$6,'queued',$7) RETURNING id`,
      [A(req).tenantId, to, d.customerId ?? null, d.leadId ?? null, d.text ?? d.template!.params.join(' | '), d.template?.name ?? null, A(req).userId])).rows[0];
    try {
      const out = await graphJson(graph(`${conn.external_ref}/messages`), { method: 'POST', headers: { Authorization: `Bearer ${conn.secrets.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      await c.query(`UPDATE whatsapp_messages SET status='sent', provider_message_id=$2 WHERE id=$1`, [row.id, out.messages?.[0]?.id ?? null]);
      await log(req, c, 'whatsapp.sent', { messageId: row.id });
      return { ok: true as const, id: row.id };
    } catch (e: any) {
      const hint = e.details?.code === 131047 ? ' Free-form messages only work within 24 hours of the customer\'s last reply — send an approved template instead.' : '';
      await c.query(`UPDATE whatsapp_messages SET status='failed', error=$2 WHERE id=$1`, [row.id, String(e.message).slice(0, 300)]);
      return { ok: false as const, id: row.id, message: e.message + hint };
    }
  });
  if (!r.ok) return res.status(502).json({ error: { code: 'whatsapp_send_failed', message: r.message }, id: r.id });
  res.status(201).json({ id: r.id, status: 'sent' });
});
void decryptJson; void last10;
