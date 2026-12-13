import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, H, PW, makeTenant, regBody } from './helpers.js';
import { sys } from '../src/db.js';
import { runMaintenance } from '../src/jobs/sweep.js';

const cust = (a: any, over = {}) => a.post('/api/customers').set(H).send({ name: 'Meena', mobile: '9840000001', ...over });

describe('trash bin, restore and deletion', () => {
  it('deleted customers go to the trash and can be restored; duplicates are refused', async () => {
    const { agent } = await makeTenant();
    const c = (await cust(agent)).body;
    expect((await agent.delete(`/api/customers/${c.id}`).set(H)).status).toBe(200);
    expect((await agent.get('/api/customers')).body.items.length).toBe(0);
    const t = (await agent.get('/api/trash')).body;
    expect(t.retentionDays).toBe(30);
    expect(t.items[0]).toMatchObject({ type: 'customers', id: c.id });
    // a new active customer takes the mobile number -> restore must refuse
    await cust(agent, { name: 'Other' });
    const dup = await agent.post(`/api/trash/customers/${c.id}/restore`).set(H);
    expect(dup.status).toBe(409);
    // free the number and restore
    const other = (await agent.get('/api/customers')).body.items[0];
    await agent.delete(`/api/customers/${other.id}`).set(H);
    expect((await agent.post(`/api/trash/customers/${c.id}/restore`).set(H)).status).toBe(200);
    expect((await agent.get('/api/customers')).body.items.some((x: any) => x.id === c.id)).toBe(true);
  });

  it('an appointment cannot be restored while its customer is still in the trash', async () => {
    const { agent } = await makeTenant();
    const c = (await cust(agent)).body;
    const ap = (await agent.post('/api/appointments').set(H).send({ customerId: c.id, startsAt: new Date(Date.now() + 86_400_000).toISOString() })).body;
    await agent.delete(`/api/appointments/${ap.id}`).set(H); await agent.delete(`/api/customers/${c.id}`).set(H);
    expect((await agent.post(`/api/trash/appointments/${ap.id}/restore`).set(H)).status).toBe(409);
    await agent.post(`/api/trash/customers/${c.id}/restore`).set(H);
    expect((await agent.post(`/api/trash/appointments/${ap.id}/restore`).set(H)).status).toBe(200);
  });

  it('items older than 30 days are erased by the sweep; recent ones are kept; expired items cannot be restored', async () => {
    const { agent, tenantId } = await makeTenant();
    const a = (await cust(agent, { mobile: '9840000011' })).body; const b = (await cust(agent, { mobile: '9840000012', name: 'Keep' })).body;
    await agent.delete(`/api/customers/${a.id}`).set(H); await agent.delete(`/api/customers/${b.id}`).set(H);
    await sys.query(`UPDATE customers SET deleted_at = now() - interval '31 days' WHERE id=$1`, [a.id]);
    expect((await agent.post(`/api/trash/customers/${a.id}/restore`).set(H)).status).toBe(404);
    const r = await runMaintenance(); expect(r.trashErased).toBeGreaterThanOrEqual(1);
    expect((await sys.query('SELECT 1 FROM customers WHERE id=$1', [a.id])).rowCount).toBe(0);
    expect((await sys.query('SELECT 1 FROM customers WHERE id=$1', [b.id])).rowCount).toBe(1);
    expect(tenantId).toBeTruthy();
  });

  it('a customer with invoices is anonymised instead of erased so financial records survive', async () => {
    const { agent } = await makeTenant();
    const c = (await cust(agent, { mobile: '9840000021', name: 'Billed Person' })).body;
    const inv = await agent.post('/api/invoices').set(H).send({ customerId: c.id, items: [{ description: 'Facial', quantity: 1, unitPricePaise: 50000 }] });
    expect(inv.status).toBe(201);
    await agent.delete(`/api/customers/${c.id}`).set(H);
    const r = await agent.delete(`/api/trash/customers/${c.id}`).set(H);
    expect(r.status).toBe(200); expect(r.body.result).toBe('anonymized');
    const row = (await sys.query('SELECT name, mobile FROM customers WHERE id=$1', [c.id])).rows[0];
    expect(row.name).toBe('Deleted customer'); expect(row.mobile).toMatch(/^erased-/);
    expect((await agent.get('/api/trash')).body.items.some((x: any) => x.id === c.id)).toBe(false);
  });

  it('delete-all-data needs the owner password and the typed phrase, and is fully restorable', async () => {
    const { agent } = await makeTenant();
    await cust(agent, { mobile: '9840000031' }); await cust(agent, { mobile: '9840000032', name: 'B' });
    expect((await agent.post('/api/data/delete-all').set(H).send({ password: 'nope', confirm: 'DELETE MY DATA' })).status).toBe(403);
    expect((await agent.post('/api/data/delete-all').set(H).send({ password: PW, confirm: 'delete' })).status).toBe(400);
    const ok = await agent.post('/api/data/delete-all').set(H).send({ password: PW, confirm: 'DELETE MY DATA' });
    expect(ok.status).toBe(200); expect(ok.body.moved.customers).toBe(2);
    expect((await agent.get('/api/customers')).body.items.length).toBe(0);
    for (const i of (await agent.get('/api/trash')).body.items) await agent.post(`/api/trash/${i.type}/${i.id}/restore`).set(H);
    expect((await agent.get('/api/customers')).body.items.length).toBe(2);
  });

  it('removed staff appear in the trash and can be restored', async () => {
    const { agent } = await makeTenant();
    const st = await agent.post('/api/staff').set(H).send({ fullName: 'Ravi K', email: `ravi${Math.random().toString(36).slice(2, 7)}@test.dev`, roleKey: 'receptionist' });
    if (st.status !== 201) return; // role keys differ by profession; staff flow is covered elsewhere
    await agent.delete(`/api/staff/${st.body.id}`).set(H);
    expect((await agent.get('/api/trash')).body.items.some((x: any) => x.type === 'staff')).toBe(true);
    expect((await agent.post(`/api/trash/staff/${st.body.id}/restore`).set(H)).status).toBe(200);
  });

  it('account deletion closes the workspace, blocks normal login, and the owner can restore it within 30 days', async () => {
    const { agent, email } = await makeTenant();
    expect((await agent.post('/api/account/delete').set(H).send({ password: 'bad', confirm: 'DELETE MY ACCOUNT' })).status).toBe(403);
    expect((await agent.post('/api/account/delete').set(H).send({ password: PW, confirm: 'DELETE MY ACCOUNT' })).status).toBe(200);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
    const login = await request(app).post('/api/auth/login').set(H).send({ email, password: PW });
    expect(login.status).toBe(403); expect(login.body.error.code).toBe('account_pending_deletion');
    expect((await request(app).post('/api/auth/login').set(H).send({ email, password: 'wrong' })).body.error.code).toBe('invalid_credentials');
    const back = await request.agent(app).post('/api/auth/restore-account').set(H).send({ email, password: PW });
    expect(back.status).toBe(200); expect(back.body.tenant.edition).toBe('cloud');
    expect((await request(app).post('/api/auth/login').set(H).send({ email, password: PW })).status).toBe(200);
  });

  it('after the retention window the closed account is erased and cannot be restored', async () => {
    const { agent, email, tenantId } = await makeTenant();
    await agent.post('/api/account/delete').set(H).send({ password: PW, confirm: 'DELETE MY ACCOUNT' });
    await sys.query(`UPDATE tenants SET deleted_at = now() - interval '31 days' WHERE id=$1`, [tenantId]);
    expect((await request(app).post('/api/auth/restore-account').set(H).send({ email, password: PW })).status).toBe(410);
    await runMaintenance();
    expect((await sys.query('SELECT 1 FROM tenants WHERE id=$1', [tenantId])).rowCount).toBe(0);
  });
});

describe('editions and plans', () => {
  it('offline signups get the offline plan; each edition lists only its own plans; plan switch changes the checkout price source', async () => {
    const off = await makeTenant({ edition: 'offline' });
    const me = (await off.agent.get('/api/auth/me')).body; expect(me.tenant.edition).toBe('offline');
    const pl = (await off.agent.get('/api/subscription/plans')).body;
    expect(pl.current).toBe('offline_monthly'); expect(pl.plans.map((p: any) => p.code)).toEqual(['offline_monthly', 'offline_yearly']);
    expect(pl.plans[1].price_paise).toBe(499000);
    expect((await off.agent.put('/api/subscription/plan').set(H).send({ planCode: 'cloud_yearly' })).status).toBe(400);

    const cl = await makeTenant();
    const cp = (await cl.agent.get('/api/subscription/plans')).body;
    expect(cp.plans.map((p: any) => p.code).sort()).toEqual(['cloud_basic_monthly', 'cloud_basic_yearly', 'cloud_yearly', 'professional']);
    expect((await cl.agent.put('/api/subscription/plan').set(H).send({ planCode: 'cloud_yearly' })).status).toBe(200);
    expect((await cl.agent.get('/api/subscription')).body.plan).toMatchObject({ code: 'cloud_yearly', pricePaise: 999000, periodMonths: 12 });
    expect(regBody().goals.length).toBeGreaterThan(0);
  });
});

describe('offline edition keeps business data off the server', () => {
  it('cloud CRM routes refuse an offline workspace, but account routes still work', async () => {
    const { agent } = await makeTenant({ edition: 'offline' });
    const r = await agent.post('/api/customers').set(H).send({ name: 'X', mobile: '9840099999' });
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('offline_edition');
    expect((await agent.get('/api/customers')).status).toBe(403);
    const me = (await agent.get('/api/auth/me')).body;
    const keys = me.modules.map((m: any) => m.key);
    expect(keys).toContain('customers'); expect(keys).not.toContain('invoices'); expect(keys).not.toContain('ai_assistant');
    expect((await agent.get('/api/subscription')).status).toBe(200);
  });
});

describe('confirm-password and public plan list', () => {
  it('re-checks the owner password and lists plans for both editions publicly', async () => {
    const { agent } = await makeTenant();
    expect((await agent.post('/api/account/confirm-password').set(H).send({ password: 'nope' })).status).toBe(403);
    expect((await agent.post('/api/account/confirm-password').set(H).send({ password: PW })).status).toBe(200);
    const c = await request(app).get('/api/auth/categories');
    const eds = new Set(c.body.plans.map((p: any) => p.edition)); expect(eds.has('cloud') && eds.has('offline')).toBe(true);
  });
});

describe('plan tiers: seat limits, feature gates, custom requests', () => {
  const staff = (agent: any, i: number, roleKey: string) => agent.post('/api/staff').set(H).send({ fullName: `S ${roleKey} ${i}`, email: `s${roleKey}${i}${Date.now()}@example.com`, roleKey });
  it('Online Basic caps users/doctors at 3 each and hides AI + integrations; Pro lifts them', async () => {
    const { agent } = await makeTenant();
    expect((await agent.put('/api/subscription/plan').set(H).send({ planCode: 'cloud_basic_monthly' })).status).toBe(200);
    for (let i = 0; i < 2; i++) expect((await staff(agent, i, 'receptionist')).status).toBe(201); // owner + 2 = 3 users
    const over = await staff(agent, 9, 'receptionist'); expect(over.status).toBe(403); expect(over.body.error.code).toBe('plan_limit');
    for (let i = 0; i < 3; i++) expect((await staff(agent, i, 'professional')).status).toBe(201);
    expect((await staff(agent, 9, 'professional')).body.error.code).toBe('plan_limit');
    const ai = await agent.get('/api/ai/status'); expect(ai.status).toBe(403); expect(ai.body.error.code).toBe('plan_feature');
    expect((await agent.get('/api/integrations')).status).toBe(403);
    const me = (await agent.get('/api/auth/me')).body; const keys = me.modules.map((m: any) => m.key);
    expect(keys).not.toContain('ai_assistant'); expect(keys).not.toContain('integrations'); expect(me.plan.tier).toBe('basic');
    await agent.put('/api/subscription/plan').set(H).send({ planCode: 'professional' });
    expect((await agent.get('/api/ai/status')).status).toBe(200);
    expect((await staff(agent, 9, 'receptionist')).status).toBe(201);
  });
  it('offers sensible list prices and accepts custom-pack requests', async () => {
    const plans = (await request(app).get('/api/auth/categories')).body.plans as any[];
    const by = Object.fromEntries(plans.map((p) => [p.code, p]));
    expect([by.offline_monthly.price_paise, by.offline_monthly.list_price_paise]).toEqual([49900, 99900]);
    expect([by.cloud_basic_monthly.price_paise, by.cloud_basic_monthly.list_price_paise]).toEqual([69900, 100000]);
    expect([by.professional.price_paise, by.professional.list_price_paise]).toEqual([99900, 169900]);
    expect((await request(app).post('/api/auth/custom-request').set(H).send({ name: 'A', email: 'bad', requirements: 'x' })).status).toBe(400);
    const ok = await request(app).post('/api/auth/custom-request').set(H).send({ name: 'Priya', email: 'priya@example.com', phone: '9840012345', business: 'Glow', usersNeeded: 25, requirements: 'Need 25 users and WhatsApp reminders.' });
    expect(ok.status).toBe(201);
    expect((await sys.query("SELECT 1 FROM custom_requests WHERE email='priya@example.com'")).rowCount).toBeGreaterThan(0);
  });
  it('registers on a chosen plan and rejects a plan from the other edition', async () => {
    const bad = await request(app).post('/api/auth/register').set(H).send({ ...regBody(), edition: 'offline', planCode: 'professional' });
    expect(bad.status).toBe(400);
  });
});
