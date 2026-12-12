import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { app, H, makeTenant, PW, sign } from './helpers.js';
import { sys } from '../src/db.js';
import { net } from '../src/services/net.js';
import { signState } from '../src/services/google.js';

type Call = { url: string; method: string; body: any; auth?: string };
let calls: Call[] = []; let handler: (c: Call) => { status?: number; json?: any } = () => ({ json: {} });
beforeEach(() => {
  calls = []; handler = () => ({ json: {} });
  net.fetch = vi.fn(async (url: string, init: any = {}) => {
    const body = typeof init.body === 'string' ? (init.body.startsWith('{') ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(init.body))) : init.body;
    const c: Call = { url, method: init.method ?? 'GET', body, auth: init.headers?.Authorization }; calls.push(c);
    const r = handler(c); return new Response(r.status === 204 ? null : JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as any;
});
const uid = () => String(Math.floor(Math.random() * 9e14) + 1e14);
const TOKEN = 'EAAG' + 'x'.repeat(40);
const wait = async (fn: () => boolean | Promise<boolean>, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('timed out'); };
const post = (path: string, payload: any, secret = 'test_meta_secret') => { const raw = JSON.stringify(payload); return request(app).post(path).set('Content-Type', 'application/json').set('X-Hub-Signature-256', 'sha256=' + sign(secret, raw)).send(raw); };
const waEvent = (phoneId: string, value: any) => ({ object: 'whatsapp_business_account', entry: [{ id: 'waba', changes: [{ field: 'messages', value: { metadata: { phone_number_id: phoneId }, ...value } }] }] });

async function waTenant() {
  const t = await makeTenant({ category: 'salon' }); const phoneId = uid();
  handler = () => ({ json: { display_phone_number: '+91 90000 11111', verified_name: 'Glow' } });
  const r = await t.agent.put('/api/integrations/whatsapp').set(H).send({ phoneNumberId: phoneId, accessToken: TOKEN }); expect(r.status).toBe(200);
  const cust = (await t.agent.post('/api/customers').set(H).send({ name: 'Priya', mobile: '9840011122' })).body;
  return { ...t, phoneId, cust };
}

describe('WhatsApp', () => {
  it('only reports connected after a real provider check; tokens are encrypted and never returned', async () => {
    const t = await makeTenant(); const phoneId = uid();
    handler = () => ({ status: 401, json: { error: { message: 'Invalid OAuth access token', code: 190 } } });
    const bad = await t.agent.put('/api/integrations/whatsapp').set(H).send({ phoneNumberId: phoneId, accessToken: TOKEN });
    expect(bad.status).toBe(400); expect(bad.body.error.message).toContain('Invalid OAuth');
    expect((await t.agent.get('/api/integrations')).body.items.find((i: any) => i.provider === 'whatsapp').state).toBe('not_connected');
    handler = () => ({ json: { display_phone_number: '+91 90000 11111', verified_name: 'Glow' } });
    expect((await t.agent.put('/api/integrations/whatsapp').set(H).send({ phoneNumberId: phoneId, accessToken: TOKEN })).status).toBe(200);
    expect(calls.at(-1)!.auth).toBe(`Bearer ${TOKEN}`);
    const list = await t.agent.get('/api/integrations'); const wa = list.body.items.find((i: any) => i.provider === 'whatsapp');
    expect(wa.state).toBe('connected'); expect(JSON.stringify(list.body)).not.toContain(TOKEN);
    const stored = (await sys.query(`SELECT secrets_enc FROM integration_connections WHERE tenant_id=$1 AND provider='whatsapp'`, [t.tenantId])).rows[0].secrets_enc;
    expect(stored.startsWith('v1.')).toBe(true); expect(stored).not.toContain(TOKEN);
    const other = await makeTenant();
    expect((await other.agent.put('/api/integrations/whatsapp').set(H).send({ phoneNumberId: phoneId, accessToken: TOKEN })).status).toBe(409); // same number, different business
    expect((await t.agent.put('/api/integrations/whatsapp').set(H).send({ phoneNumberId: 'abc', accessToken: TOKEN })).status).toBe(400);
    expect((await other.agent.post('/api/integrations/whatsapp/check').set(H)).status).toBe(404);
    expect((await t.agent.delete('/api/integrations/whatsapp').set(H)).status).toBe(200);
    expect((await t.agent.delete('/api/integrations/whatsapp').set(H)).status).toBe(404);
  });

  it('sends text and templates, records failures, and blocks cross-tenant recipients', async () => {
    const t = await waTenant();
    let n = 0; handler = () => ({ json: { messages: [{ id: `wamid.OUT${++n}` }] } });
    const ok = await t.agent.post('/api/whatsapp/send').set(H).send({ customerId: t.cust.id, text: 'Your appointment is tomorrow' }); expect(ok.status).toBe(201);
    const sent = calls.at(-1)!; expect(sent.url).toContain(`/${t.phoneId}/messages`); expect(sent.body).toMatchObject({ to: '919840011122', type: 'text', text: { body: 'Your appointment is tomorrow' } });
    await t.agent.post('/api/whatsapp/send').set(H).send({ customerId: t.cust.id, template: { name: 'appt_reminder', language: 'en', params: ['Priya', '5 PM'] } });
    expect(calls.at(-1)!.body.template).toMatchObject({ name: 'appt_reminder', components: [{ type: 'body', parameters: [{ text: 'Priya' }, { text: '5 PM' }] }] });
    handler = () => ({ status: 400, json: { error: { message: 'Re-engagement message', code: 131047 } } });
    const failed = await t.agent.post('/api/whatsapp/send').set(H).send({ customerId: t.cust.id, text: 'hello?' });
    expect(failed.status).toBe(502); expect(failed.body.error.message).toContain('template');
    const msgs = (await t.agent.get(`/api/whatsapp/messages?customerId=${t.cust.id}`)).body.items;
    expect(msgs.map((m: any) => m.status)).toEqual(['sent', 'sent', 'failed']);
    expect((await t.agent.post('/api/whatsapp/send').set(H).send({ customerId: t.cust.id })).status).toBe(400);
    expect((await t.agent.post('/api/whatsapp/send').set(H).send({ customerId: t.cust.id, leadId: t.cust.id, text: 'x' })).status).toBe(400);
    const B = await makeTenant();
    expect((await B.agent.post('/api/whatsapp/send').set(H).send({ customerId: t.cust.id, text: 'x' })).status).toBe(409); // B has no WhatsApp
    expect((await B.agent.get(`/api/whatsapp/messages?customerId=${t.cust.id}`)).body.items).toHaveLength(0);
  });

  it('webhook: verifies the handshake and signature, files inbound messages, tracks delivery, ignores replays', async () => {
    const t = await waTenant();
    expect((await request(app).get('/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=test_verify_token&hub.challenge=1234')).text).toBe('1234');
    expect((await request(app).get('/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1234')).status).toBe(403);
    const ev = waEvent(t.phoneId, { messages: [{ from: '919840011122', id: 'wamid.IN1', type: 'text', text: { body: 'Can I reschedule?' } }] });
    expect((await post('/api/webhooks/meta', ev, 'wrong_secret')).status).toBe(401);
    expect((await request(app).post('/api/webhooks/meta').set('Content-Type', 'application/json').send(JSON.stringify(ev))).status).toBe(401);
    expect((await post('/api/webhooks/meta', ev)).status).toBe(200);
    expect((await post('/api/webhooks/meta', ev)).body.duplicate).toBe(true);
    const inbound = (await t.agent.get(`/api/whatsapp/messages?customerId=${t.cust.id}`)).body.items; // matched to the existing customer by phone
    expect(inbound).toHaveLength(1); expect(inbound[0]).toMatchObject({ direction: 'in', body: 'Can I reschedule?', status: 'received' });
    // unknown number -> becomes a lead
    await post('/api/webhooks/meta', waEvent(t.phoneId, { contacts: [{ wa_id: '919700000001', profile: { name: 'New Person' } }], messages: [{ from: '919700000001', id: 'wamid.IN2', type: 'text', text: { body: 'Price for bridal makeup?' } }] }));
    const leads = (await t.agent.get('/api/leads')).body.items; expect(leads.find((l: any) => l.name === 'New Person')).toMatchObject({ source: 'whatsapp' });
    const inbox = (await t.agent.get('/api/whatsapp/inbox')).body.items; expect(inbox.map((m: any) => m.name)).toEqual(expect.arrayContaining(['Priya', 'New Person']));
    // delivery receipts only move forward
    handler = () => ({ json: { messages: [{ id: 'wamid.OUT9' }] } });
    await t.agent.post('/api/whatsapp/send').set(H).send({ customerId: t.cust.id, text: 'ok' });
    const st = (s: string, n: number) => post('/api/webhooks/meta', waEvent(t.phoneId, { statuses: [{ id: 'wamid.OUT9', status: s, n }] }));
    const status = async () => (await t.agent.get(`/api/whatsapp/messages?customerId=${t.cust.id}`)).body.items.find((m: any) => m.body === 'ok').status;
    await st('read', 1); expect(await status()).toBe('read'); await st('delivered', 2); expect(await status()).toBe('read');
    await post('/api/webhooks/meta', waEvent(t.phoneId, { statuses: [{ id: 'wamid.OUT9', status: 'failed', errors: [{ title: 'Undeliverable' }] }] })); expect(await status()).toBe('failed');
    // events for a number nobody owns are acknowledged and dropped
    expect((await post('/api/webhooks/meta', waEvent('999999999999', { messages: [{ from: '1', id: 'x', type: 'text', text: { body: 'hi' } }] }))).status).toBe(200);
    // another business sees none of it
    const B = await makeTenant(); expect((await B.agent.get('/api/whatsapp/inbox')).body.items).toHaveLength(0);
  });
});

describe('Facebook & Instagram lead ads', () => {
  it('connects a page (subscribing to leadgen), creates leads from the webhook and de-duplicates', async () => {
    const t = await makeTenant(); const pageId = uid();
    handler = (c) => c.url.includes('subscribed_apps') ? { json: { success: true } } : { json: { name: 'Glow Studio Page' } };
    expect((await t.agent.put('/api/integrations/meta-leads').set(H).send({ pageId, pageAccessToken: TOKEN })).status).toBe(200);
    expect(calls.some((c) => c.method === 'POST' && c.url.includes(`${pageId}/subscribed_apps`) && c.url.includes('leadgen'))).toBe(true);
    handler = () => ({ json: { platform: 'ig', ad_name: 'Bridal Offer', field_data: [{ name: 'full_name', values: ['Divya R'] }, { name: 'phone_number', values: ['+91 98765 43210'] }, { name: 'email', values: ['d@x.com'] }, { name: 'preferred_date', values: ['June'] }] } });
    const ev = { object: 'page', entry: [{ id: pageId, changes: [{ field: 'leadgen', value: { page_id: pageId, leadgen_id: 'LG1', form_id: 'F1' } }] }] };
    expect((await post('/api/webhooks/meta', ev)).status).toBe(200);
    expect(calls.at(-1)!.url).toContain('/LG1?'); expect(calls.at(-1)!.auth).toBe(`Bearer ${TOKEN}`);
    await post('/api/webhooks/meta', { ...ev, entry: [{ ...ev.entry[0], time: 2 }] }); // same lead delivered again with a different envelope
    const leads = (await t.agent.get('/api/leads')).body.items; expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ name: 'Divya R', source: 'instagram', email: 'd@x.com' }); expect(leads[0].mobile).toContain('9876543210');
    // provider failure -> 500 so Meta retries, and the replay then succeeds
    handler = () => ({ status: 500, json: { error: { message: 'temporary' } } });
    const ev2 = { ...ev, entry: [{ id: pageId, changes: [{ field: 'leadgen', value: { page_id: pageId, leadgen_id: 'LG2' } }] }] };
    expect((await post('/api/webhooks/meta', ev2)).status).toBe(500);
    handler = () => ({ json: { field_data: [{ name: 'full_name', values: ['Second'] }, { name: 'phone_number', values: ['9111111111'] }] } });
    expect((await post('/api/webhooks/meta', ev2)).status).toBe(200); expect((await t.agent.get('/api/leads')).body.items).toHaveLength(2);
  });
});

describe('Google Calendar', () => {
  async function connected() {
    const t = await makeTenant({ category: 'salon' });
    const url = new URL((await t.agent.get('/api/integrations/google/connect')).body.url);
    expect(url.hostname).toBe('accounts.google.com'); expect(url.searchParams.get('access_type')).toBe('offline'); expect(url.searchParams.get('scope')).toContain('calendar.events');
    handler = (c) => c.url.includes('oauth2.googleapis.com/token') ? { json: { access_token: 'AT1', refresh_token: 'RT1' } } : c.url.includes('userinfo') ? { json: { email: 'owner@glow.com' } } : { json: {} };
    const cb = await t.agent.get(`/api/integrations/google/callback?code=abc&state=${encodeURIComponent(url.searchParams.get('state')!)}`);
    expect(cb.status).toBe(302); expect(cb.headers.location).toContain('google=connected');
    return t;
  }
  it('connects through OAuth, rejects forged state, and stores the refresh token encrypted', async () => {
    const t = await connected();
    expect((await t.agent.get('/api/integrations')).body.items.find((i: any) => i.provider === 'google_calendar')).toMatchObject({ state: 'connected', displayName: 'owner@glow.com' });
    expect((await sys.query(`SELECT secrets_enc FROM integration_connections WHERE tenant_id=$1 AND provider='google_calendar'`, [t.tenantId])).rows[0].secrets_enc).not.toContain('RT1');
    const other = await makeTenant(); const forged = signState(t.tenantId, t.userId); // a state minted for someone else cannot be completed by another signed-in user
    expect((await other.agent.get(`/api/integrations/google/callback?code=abc&state=${forged}`)).headers.location).toContain('google=mismatch');
    expect((await t.agent.get('/api/integrations/google/callback?code=abc&state=garbage')).headers.location).toContain('google=failed');
    expect((await t.agent.get('/api/integrations/google/callback?error=access_denied')).headers.location).toContain('google=denied');
  });
  it('mirrors appointments create / move / cancel to the calendar, and records failures instead of breaking the booking', async () => {
    const t = await connected();
    const cust = (await t.agent.post('/api/customers').set(H).send({ name: 'Meena', mobile: '9840011199' })).body;
    handler = (c) => c.url.includes('oauth2.googleapis.com/token') ? { json: { access_token: 'AT2' } } : c.method === 'POST' ? { json: { id: 'ev123' } } : c.method === 'PATCH' ? { json: { id: 'ev123' } } : { status: 204 };
    const start = new Date(Date.now() + 86400e3);
    const a = (await t.agent.post('/api/appointments').set(H).send({ customerId: cust.id, startsAt: start.toISOString(), endsAt: new Date(+start + 3600e3).toISOString() })).body;
    await wait(() => calls.some((c) => c.url.includes('/calendar/v3/calendars/primary/events') && c.method === 'POST'));
    const ev = calls.find((c) => c.method === 'POST' && c.url.endsWith('/events'))!; expect(ev.auth).toBe('Bearer AT2'); expect(ev.body.summary).toContain('Meena'); expect(ev.body.start.timeZone).toBe('Asia/Kolkata');
    await wait(async () => (await t.agent.get(`/api/appointments`)).body.items.find((x: any) => x.id === a.id)?.onGoogle === true);
    await t.agent.patch(`/api/appointments/${a.id}`).set(H).send({ notes: 'bring photos' });
    await wait(() => calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/ev123')));
    await t.agent.patch(`/api/appointments/${a.id}`).set(H).send({ status: 'cancelled' });
    await wait(() => calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/ev123')));
    // Google outage: booking still succeeds, error is visible and retry works
    handler = (c) => c.url.includes('oauth2.googleapis.com/token') ? { json: { access_token: 'AT3' } } : { status: 503, json: { error: { message: 'Backend Error' } } };
    const s2 = new Date(+start + 7200e3);
    const b = await t.agent.post('/api/appointments').set(H).send({ customerId: cust.id, startsAt: s2.toISOString(), endsAt: new Date(+s2 + 3600e3).toISOString() }); expect(b.status).toBe(201);
        await wait(async () => !!(await t.agent.get('/api/appointments')).body.items.find((x: any) => x.id === b.body.id)?.googleError);
    expect((await t.agent.get('/api/integrations')).body.items.find((i: any) => i.provider === 'google_calendar').state).toBe('error');
    handler = (c) => c.url.includes('oauth2.googleapis.com/token') ? { json: { access_token: 'AT4' } } : { json: { id: 'ev999' } };
    expect((await t.agent.post(`/api/appointments/${b.body.id}/sync-calendar`).set(H)).body).toEqual({ onGoogle: true, googleError: null });
    expect((await t.agent.get('/api/integrations')).body.items.find((i: any) => i.provider === 'google_calendar').state).toBe('connected');
  });
  it('does nothing when Google is not connected', async () => {
    const t = await makeTenant({ category: 'salon' }); const cust = (await t.agent.post('/api/customers').set(H).send({ name: 'X', mobile: '9840011155' })).body;
    await t.agent.post('/api/appointments').set(H).send({ customerId: cust.id, startsAt: new Date(Date.now() + 864e5).toISOString() });
    await new Promise((r) => setTimeout(r, 200)); expect(calls).toHaveLength(0);
  });
});

describe('permissions', () => {
  it('only roles with integrations.manage can connect or disconnect', async () => {
    const t = await makeTenant({ category: 'salon' }); const email = `rec${Math.random().toString(36).slice(2, 7)}@test.dev`;
    const r = await t.agent.post('/api/staff').set(H).send({ fullName: 'Rec', email, roleKey: 'receptionist' });
    await request(app).post('/api/auth/reset-password').set(H).send({ token: new URL(r.body.devInviteUrl).searchParams.get('token')!, password: PW });
    const rec = request.agent(app); await rec.post('/api/auth/login').set(H).send({ email, password: PW });
    expect((await rec.put('/api/integrations/whatsapp').set(H).send({ phoneNumberId: uid(), accessToken: TOKEN })).status).toBe(403);
    expect((await rec.get('/api/integrations/google/connect')).status).toBe(403);
    expect((await rec.delete('/api/integrations/whatsapp').set(H)).status).toBe(403);
    expect((await request(app).get('/api/integrations')).status).toBe(401);
  });
});
