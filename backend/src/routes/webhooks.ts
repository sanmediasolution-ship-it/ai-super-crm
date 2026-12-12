import { Router, raw } from 'express';
import { sys, withSystem } from '../db.js';
import { verifyWebhookSignature } from '../services/razorpay.js';
import { applyPaymentFailure, applyPaymentSuccess } from '../services/subscription.js';

export const webhookRouter = Router();

/** Razorpay webhook. Mounted BEFORE express.json() because the HMAC is computed over the raw bytes. */
webhookRouter.post('/razorpay', raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const body: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  if (!verifyWebhookSignature(body, req.header('x-razorpay-signature'))) {
    return res.status(400).json({ error: { code: 'invalid_signature', message: 'Invalid signature' } });
  }
  let payload: any;
  try { payload = JSON.parse(body.toString('utf8')); } catch { return res.status(400).json({ error: { code: 'bad_json', message: 'Invalid JSON' } }); }

  const eventId = req.header('x-razorpay-event-id') ?? `${payload.event}:${payload.payload?.payment?.entity?.id ?? payload.created_at}`;
  const ins = await sys.query(
    `INSERT INTO webhook_events (id, provider, event, payload) VALUES ($1,'razorpay',$2,$3) ON CONFLICT (id) DO NOTHING`,
    [eventId, payload.event, JSON.stringify(payload)]);
  if (!ins.rowCount) return res.json({ ok: true, duplicate: true });

  const pay = payload.payload?.payment?.entity;
  const orderId: string | undefined = pay?.order_id ?? payload.payload?.order?.entity?.id;
  if (orderId) {
    await withSystem(async (c) => {
      const { rows } = await c.query('SELECT id, amount_paise FROM subscription_payments WHERE razorpay_order_id=$1', [orderId]);
      if (!rows[0]) return;
      if (payload.event === 'payment.captured' || payload.event === 'order.paid') {
        // Defence in depth: the amount the gateway captured must match what we billed.
        if (pay?.amount !== undefined && Number(pay.amount) !== rows[0].amount_paise) return;
        await applyPaymentSuccess(c, rows[0].id, { paymentId: pay?.id ?? `webhook_${eventId}`, method: pay?.method, raw: payload });
      } else if (payload.event === 'payment.failed') {
        await applyPaymentFailure(c, rows[0].id, pay?.error_description ?? 'Payment failed', payload);
      }
    });
  }
  res.json({ ok: true });
});

// ============================================================ Meta (WhatsApp Cloud API + Facebook/Instagram lead ads) — one app, one webhook URL
import { config, integrationKeyOk, metaWebhookConfigured } from '../config.js';
import { withTenant } from '../db.js';
import { getConnection } from '../services/integrations.js';
import { graph, graphJson, last10, leadFromFieldData, verifyMetaSignature } from '../services/meta.js';
import { sha256 } from '../utils/crypto.js';
import { safeEqualHex } from '../utils/crypto.js';

/** Meta's one-time subscription handshake. */
webhookRouter.get('/meta', (req, res) => {
  const expected = config.META_WEBHOOK_VERIFY_TOKEN;
  const given = String(req.query['hub.verify_token'] ?? '');
  if (metaWebhookConfigured() && req.query['hub.mode'] === 'subscribe' && expected && safeEqualHex(sha256(given), sha256(expected))) return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
  res.sendStatus(403);
});

const RANK: Record<string, number> = { queued: 0, sent: 1, delivered: 2, read: 3 };

async function tenantFor(provider: string, ref: string): Promise<string | null> {
  const r = await sys.query('SELECT tenant_id FROM integration_connections WHERE provider=$1 AND external_ref=$2', [provider, ref]);
  return r.rows[0]?.tenant_id ?? null;
}

async function handleWhatsApp(value: any) {
  const tenantId = await tenantFor('whatsapp', String(value?.metadata?.phone_number_id ?? ''));
  if (!tenantId) return; // not one of ours: acknowledge and ignore
  await withTenant(tenantId, async (c) => {
    for (const st of value.statuses ?? []) {
      const row = (await c.query('SELECT id,status FROM whatsapp_messages WHERE provider_message_id=$1', [st.id])).rows[0];
      if (!row) continue;
      const next = String(st.status);
      if (next === 'failed') await c.query(`UPDATE whatsapp_messages SET status='failed', error=$2 WHERE id=$1`, [row.id, String(st.errors?.[0]?.title ?? st.errors?.[0]?.message ?? 'Delivery failed').slice(0, 300)]);
      else if ((RANK[next] ?? -1) > (RANK[row.status] ?? -1)) await c.query('UPDATE whatsapp_messages SET status=$2 WHERE id=$1', [row.id, next]); // never move a message backwards
    }
    for (const m of value.messages ?? []) {
      const phone = String(m.from ?? ''); if (!phone) continue;
      const body = m.type === 'text' ? m.text?.body : `[${m.type ?? 'message'}]`;
      const tail = last10(phone);
      let cust = (await c.query(`SELECT id FROM customers WHERE deleted_at IS NULL AND right(regexp_replace(mobile,'\\D','','g'),10)=$1 LIMIT 1`, [tail])).rows[0];
      let lead = cust ? null : (await c.query(`SELECT id FROM leads WHERE deleted_at IS NULL AND right(regexp_replace(mobile,'\\D','','g'),10)=$1 ORDER BY created_at DESC LIMIT 1`, [tail])).rows[0];
      if (!cust && !lead) {
        const name = value.contacts?.find((x: any) => x.wa_id === phone)?.profile?.name ?? `+${phone}`;
        lead = (await c.query(`INSERT INTO leads (tenant_id,name,mobile,source,notes) VALUES ($1,$2,$3,'whatsapp','Started a WhatsApp conversation') RETURNING id`, [tenantId, String(name).slice(0, 120), phone.slice(-15)])).rows[0];
      }
      await c.query(`INSERT INTO whatsapp_messages (tenant_id,direction,phone,customer_id,lead_id,body,status,provider_message_id) VALUES ($1,'in',$2,$3,$4,$5,'received',$6) ON CONFLICT DO NOTHING`,
        [tenantId, phone, cust?.id ?? null, lead?.id ?? null, String(body ?? '').slice(0, 4000), m.id ?? null]);
    }
  });
}

async function handleLeadgen(value: any) {
  const pageId = String(value?.page_id ?? ''); const leadgenId = String(value?.leadgen_id ?? '');
  const tenantId = await tenantFor('meta_leads', pageId); if (!tenantId || !leadgenId) return;
  await withTenant(tenantId, async (c) => {
    const conn = await getConnection(c, 'meta_leads'); if (!conn) return;
    const l = await graphJson(graph(leadgenId, { fields: 'field_data,created_time,platform,ad_name,form_id' }), { headers: { Authorization: `Bearer ${conn.secrets.pageAccessToken}` } });
    const f = leadFromFieldData(l.field_data);
    const source = l.platform === 'ig' ? 'instagram' : 'facebook';
    const notes = [f.other, l.ad_name && `Ad: ${l.ad_name}`].filter(Boolean).join('\n') || null;
    await c.query(`INSERT INTO leads (tenant_id,name,mobile,email,source,notes,external_id) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      [tenantId, f.name.slice(0, 120), (f.mobile || 'unknown').replace(/[^\d+]/g, '').slice(0, 20) || 'unknown', f.email, source, notes, leadgenId]);
  });
}

webhookRouter.post('/meta', raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const body: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  if (!metaWebhookConfigured() || !integrationKeyOk() || !verifyMetaSignature(body, req.header('x-hub-signature-256'))) return res.status(401).json({ error: { code: 'invalid_signature', message: 'Invalid signature' } });
  let payload: any; try { payload = JSON.parse(body.toString('utf8')); } catch { return res.status(400).json({ error: { code: 'bad_json', message: 'Invalid JSON' } }); }
  const id = `meta:${sha256(body.toString('utf8'))}`;
  const ins = await sys.query(`INSERT INTO webhook_events (id,provider,event,payload) VALUES ($1,'meta',$2,$3) ON CONFLICT (id) DO NOTHING`, [id, String(payload.object ?? 'unknown'), JSON.stringify(payload)]);
  if (!ins.rowCount) return res.json({ ok: true, duplicate: true });
  try {
    for (const entry of payload.entry ?? []) for (const ch of entry.changes ?? []) {
      if (ch.field === 'messages') await handleWhatsApp(ch.value);
      else if (ch.field === 'leadgen') await handleLeadgen(ch.value);
    }
    res.json({ ok: true });
  } catch (e) {
    await sys.query('DELETE FROM webhook_events WHERE id=$1', [id]); // let Meta retry; inserts are idempotent
    console.error('meta webhook failed', e);
    res.status(500).json({ error: { code: 'processing_failed', message: 'Could not process the event' } });
  }
});
