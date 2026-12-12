import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { app, H, makeTenant, PW } from './helpers.js';
import { sys } from '../src/db.js';
import { net } from '../src/services/net.js';
import { runAllAutomations } from '../src/services/automation.js';

type Call = { url: string; method: string; body: any };
let calls: Call[] = []; let handler: (c: Call) => { status?: number; json?: any } = () => ({ json: {} }); let n = 0;
beforeEach(() => {
  calls = []; n = 0; handler = () => ({ json: {} });
  net.fetch = vi.fn(async (url: string, init: any = {}) => {
    const c: Call = { url, method: init.method ?? 'GET', body: typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : init.body }; calls.push(c);
    const r = handler(c); return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as any;
});
const sends = () => calls.filter((c) => c.url.endsWith('/messages'));
const okSend = () => { handler = (c) => c.url.endsWith('/messages') ? { json: { messages: [{ id: `wamid.${++n}.${Math.random()}` }] } } : { json: {} }; };
const uid = () => String(Math.floor(Math.random() * 9e14) + 1e14);
const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const rule = (kind: string, extra: any = {}) => ({ enabled: true, leadValue: 24, sendHour: 0, templateName: 'appt_reminder', templateLanguage: 'en', ...extra });

async function setup(connect = true) {
  const t = await makeTenant({ category: 'salon' });
  if (connect) { handler = () => ({ json: { display_phone_number: '+91 90000 11111', verified_name: 'Glow' } }); expect((await t.agent.put('/api/integrations/whatsapp').set(H).send({ phoneNumberId: uid(), accessToken: 'EAAG' + 'x'.repeat(40) })).status).toBe(200); }
  const cust = (await t.agent.post('/api/customers').set(H).send({ name: 'Priya Nair', mobile: '9840011122' })).body;
  calls = []; okSend();
  return { ...t, cust };
}
const appt = async (t: any, hoursFromNow: number, status = 'scheduled', customerId = t.cust.id) =>
  (await sys.query(`INSERT INTO appointments (tenant_id,customer_id,starts_at,ends_at,status) VALUES ($1,$2, now() + make_interval(hours => $3), now() + make_interval(hours => $3) + interval '1 hour', $4) RETURNING id`, [t.tenantId, customerId, hoursFromNow, status])).rows[0].id as string;
const runs = async (t: any) => (await sys.query(`SELECT * FROM automation_runs WHERE tenant_id=$1 ORDER BY created_at`, [t.tenantId])).rows;
const staffAgent = async (t: any, roleKey: string) => {
  const email = `${roleKey}${Math.random().toString(36).slice(2, 7)}@test.dev`;
  const r = await t.agent.post('/api/staff').set(H).send({ fullName: roleKey, email, roleKey });
  await request(app).post('/api/auth/reset-password').set(H).send({ token: new URL(r.body.devInviteUrl).searchParams.get('token')!, password: PW });
  const a = request.agent(app); await a.post('/api/auth/login').set(H).send({ email, password: PW }); return a;
};

describe('automations', () => {
  it('lists the three rules off by default, and refuses to enable one without a template', async () => {
    const t = await setup(false); const g = await t.agent.get('/api/automations');
    expect(g.body.rules.map((r: any) => [r.kind, r.enabled])).toEqual([['appointment_reminder', false], ['birthday', false], ['membership_expiry', false]]);
    expect(g.body.whatsappConnected).toBe(false);
    const bad = await t.agent.put('/api/automations/appointment_reminder').set(H).send(rule('x', { templateName: '' })); expect(bad.status).toBe(422); expect(bad.body.error.code).toBe('template_required');
    expect((await t.agent.put('/api/automations/nonsense').set(H).send(rule('x'))).status).toBe(400);
    expect((await t.agent.put('/api/automations/appointment_reminder').set(H).send(rule('x', { templateName: 'Bad Name!' }))).status).toBe(400);
    expect((await t.agent.put('/api/automations/appointment_reminder').set(H).send(rule('x'))).status).toBe(200);
    expect((await t.agent.get('/api/automations')).body.rules[0]).toMatchObject({ enabled: true, templateName: 'appt_reminder', leadValue: 24 });
  });

  it('sends one template reminder per appointment, never twice, again after a reschedule, and never for the wrong ones', async () => {
    const t = await setup(); await t.agent.put('/api/automations/appointment_reminder').set(H).send(rule('x'));
    const optOut = (await t.agent.post('/api/customers').set(H).send({ name: 'Opted Out', mobile: '9840099999', whatsappOptOut: true })).body; expect(optOut.whatsappOptOut).toBe(true);
    const soon = await appt(t, 5); await appt(t, 72); await appt(t, 6, 'cancelled'); await appt(t, 7, 'scheduled', optOut.id); await appt(t, -3);
    const r1 = await t.agent.post('/api/automations/run').set(H); expect(r1.status).toBe(200); expect(r1.body).toMatchObject({ sent: 1, failed: 0 });
    const s = sends(); expect(s).toHaveLength(1);
    expect(s[0].body).toMatchObject({ messaging_product: 'whatsapp', to: '919840011122', type: 'template', template: { name: 'appt_reminder', language: { code: 'en' } } });
    expect(s[0].body.template.components[0].parameters[0]).toEqual({ type: 'text', text: 'Priya Nair' });
    expect((await t.agent.post('/api/automations/run').set(H)).body.sent).toBe(0); expect(sends()).toHaveLength(1);
    await sys.query(`UPDATE appointments SET starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' WHERE id=$1`, [soon]);
    expect((await t.agent.post('/api/automations/run').set(H)).body.sent).toBe(1); expect(sends()).toHaveLength(2);
    const log = (await t.agent.get('/api/automations')).body.runs; expect(log).toHaveLength(2); expect(log[0]).toMatchObject({ kind: 'appointment_reminder', status: 'sent', customer: 'Priya Nair' });
    expect((await sys.query(`SELECT count(*)::int AS n FROM whatsapp_messages WHERE tenant_id=$1 AND direction='out' AND template='appt_reminder' AND status='sent'`, [t.tenantId])).rows[0].n).toBe(2);
  });

  it('records a provider failure honestly and does not retry it', async () => {
    const t = await setup(); await t.agent.put('/api/automations/appointment_reminder').set(H).send(rule('x')); await appt(t, 4);
    handler = () => ({ status: 400, json: { error: { message: 'Template name does not exist', code: 132001 } } });
    const r = await t.agent.post('/api/automations/run').set(H); expect(r.body).toMatchObject({ sent: 0, failed: 1 });
    expect((await runs(t))[0]).toMatchObject({ status: 'failed' }); expect((await runs(t))[0].error).toContain('Template name does not exist');
    okSend(); expect((await t.agent.post('/api/automations/run').set(H)).body).toMatchObject({ sent: 0, failed: 0 }); expect(sends().filter((c) => c.body?.type === 'template')).toHaveLength(1);
  });

  it('does nothing and claims nothing while WhatsApp is not connected, then sends once it is', async () => {
    const t = await setup(false); await t.agent.put('/api/automations/appointment_reminder').set(H).send(rule('x')); await appt(t, 4);
    const r = await t.agent.post('/api/automations/run').set(H); expect(r.status).toBe(409); expect(r.body.error.code).toBe('whatsapp_not_connected');
    await runAllAutomations(); expect(sends()).toHaveLength(0); expect(await runs(t)).toHaveLength(0);
    handler = () => ({ json: { display_phone_number: '+91 90000 11111', verified_name: 'Glow' } });
    await t.agent.put('/api/integrations/whatsapp').set(H).send({ phoneNumberId: uid(), accessToken: 'EAAG' + 'x'.repeat(40) }); okSend();
    await runAllAutomations(); expect(sends().filter((c) => c.body?.type === 'template')).toHaveLength(1);
  });

  it('wishes a customer once on their birthday and warns about expiring memberships', async () => {
    const t = await setup(); const today = todayIST();
    await t.agent.put('/api/automations/birthday').set(H).send(rule('x', { templateName: 'happy_birthday' }));
    await t.agent.put('/api/automations/membership_expiry').set(H).send(rule('x', { leadValue: 7, templateName: 'membership_expiring' }));
    await t.agent.patch(`/api/customers/${t.cust.id}`).set(H).send({ dateOfBirth: `1990-${today.slice(5)}` });
    const plan = (await sys.query(`INSERT INTO membership_plans (tenant_id,name,price_paise,validity_days) VALUES ($1,'Gold',100000,90) RETURNING id`, [t.tenantId])).rows[0];
    await sys.query(`INSERT INTO memberships (tenant_id,customer_id,plan_id,plan_name,expires_on) VALUES ($1,$2,$3,'Gold', (now() AT TIME ZONE 'Asia/Kolkata')::date + 3)`, [t.tenantId, t.cust.id, plan.id]);
    const r = await t.agent.post('/api/automations/run').set(H); expect(r.body.sent).toBe(2);
    const names = sends().map((c) => c.body.template.name).sort(); expect(names).toEqual(['happy_birthday', 'membership_expiring']);
    expect((await t.agent.post('/api/automations/run').set(H)).body.sent).toBe(0);
  });

  it('is isolated per business and restricted by role', async () => {
    const a = await setup(); const b = await setup(); await a.agent.put('/api/automations/appointment_reminder').set(H).send(rule('x')); await appt(a, 4);
    await a.agent.post('/api/automations/run').set(H);
    expect((await b.agent.get('/api/automations')).body.runs).toEqual([]); expect((await b.agent.get('/api/automations')).body.rules[0].enabled).toBe(false);
    const acct = await staffAgent(a, 'accountant');
    expect((await acct.get('/api/automations')).status).toBe(403); expect((await acct.put('/api/automations/birthday').set(H).send(rule('x'))).status).toBe(403); expect((await acct.post('/api/automations/run').set(H)).status).toBe(403);
    expect((await request(app).get('/api/automations')).status).toBe(401);
  });
});
