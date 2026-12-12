import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import { app, H, PW, makeTenant, makeAdmin, regBody } from './helpers.js';
import { sys, closePools } from '../src/db.js';
import { runMaintenance } from '../src/jobs/sweep.js';

afterAll(async () => { await closePools(); });

describe('super admin', () => {
  it('requires admin authentication and has no public registration', async () => {
    expect((await request(app).get('/api/admin/dashboard')).status).toBe(401);
    expect((await request(app).post('/api/admin/auth/register').set(H).send({})).status).toBe(401);
    const bad = await request(app).post('/api/admin/auth/login').set(H).send({ email: 'x@y.dev', password: 'whatever12345' });
    expect(bad.status).toBe(401);
  });

  it('dashboard reflects registrations, profession split, trials, MRR/ARR', async () => {
    const admin = await makeAdmin();
    const before = (await admin.get('/api/admin/dashboard')).body;
    const t = await makeTenant({ category: 'mehendi' });
    const { seedPendingPayment, sign } = await import('./helpers.js');
    const o = await seedPendingPayment(t.tenantId);
    await t.agent.post('/api/subscription/verify').set(H).send({ razorpay_order_id: o, razorpay_payment_id: 'pay_dash1xx', razorpay_signature: sign('test_key_secret', `${o}|pay_dash1xx`) });
    const after = (await admin.get('/api/admin/dashboard')).body;
    expect(after.businesses).toBe(before.businesses + 1);
    expect(after.byCategory.mehendi).toBe(before.byCategory.mehendi + 1);
    expect(after.active).toBe(before.active + 1);
    expect(after.mrrPaise).toBe(before.mrrPaise + 99900);
    expect(after.arrPaise).toBe(after.mrrPaise * 12);
  });

  it('suspend blocks the tenant immediately; activate restores; both are audited', async () => {
    const admin = await makeAdmin(); const t = await makeTenant();
    expect((await admin.post(`/api/admin/businesses/${t.tenantId}/suspend`).set(H).send({ reason: 'abuse' })).status).toBe(200);
    expect((await t.agent.get('/api/dashboard')).status).toBe(403);
    const login = await request(app).post('/api/auth/login').set(H).send({ email: t.email, password: PW });
    expect(login.status).toBe(403); expect(login.body.error.code).toBe('account_suspended');
    expect((await admin.post(`/api/admin/businesses/${t.tenantId}/activate`).set(H)).status).toBe(200);
    expect((await t.agent.get('/api/dashboard')).status).toBe(200);
    const logs = (await admin.get(`/api/admin/audit-logs?tenantId=${t.tenantId}`)).body.logs.map((l: any) => l.action);
    expect(logs).toEqual(expect.arrayContaining(['tenant.suspended', 'tenant.activated']));
  });

  it('extend trial revives an expired account', async () => {
    const admin = await makeAdmin(); const t = await makeTenant();
    await sys.query(`UPDATE subscriptions SET trial_end=now()-interval '2 days', status='expired' WHERE tenant_id=$1`, [t.tenantId]);
    expect((await t.agent.get('/api/dashboard')).status).toBe(402);
    expect((await admin.post(`/api/admin/businesses/${t.tenantId}/extend-trial`).set(H).send({ days: 7 })).status).toBe(200);
    expect((await t.agent.get('/api/dashboard')).status).toBe(200);
    expect((await admin.post(`/api/admin/businesses/${t.tenantId}/extend-trial`).set(H).send({ days: 0 })).status).toBe(400);
  });

  it('soft delete requires typing the name, blocks login, can be restored, and old deletions are purged', async () => {
    const admin = await makeAdmin(); const t = await makeTenant({ businessName: 'Delete Me Studio' });
    expect((await admin.delete(`/api/admin/businesses/${t.tenantId}`).set(H).send({ confirmName: 'wrong' })).status).toBe(400);
    expect((await admin.delete(`/api/admin/businesses/${t.tenantId}`).set(H).send({ confirmName: 'Delete Me Studio' })).status).toBe(200);
    expect((await t.agent.get('/api/auth/me')).status).toBe(401);
    expect((await request(app).post('/api/auth/login').set(H).send({ email: t.email, password: PW })).status).toBe(401);
    expect((await admin.post(`/api/admin/businesses/${t.tenantId}/restore`).set(H)).status).toBe(200);
    expect((await request(app).post('/api/auth/login').set(H).send({ email: t.email, password: PW })).status).toBe(200);

    await admin.delete(`/api/admin/businesses/${t.tenantId}`).set(H).send({ confirmName: 'Delete Me Studio' });
    await sys.query(`UPDATE tenants SET deleted_at = now() - interval '31 days' WHERE id=$1`, [t.tenantId]);
    const r = await runMaintenance();
    expect(r.purged).toBeGreaterThanOrEqual(1);
    expect((await sys.query('SELECT 1 FROM tenants WHERE id=$1', [t.tenantId])).rowCount).toBe(0);
    expect((await sys.query('SELECT 1 FROM users WHERE tenant_id=$1', [t.tenantId])).rowCount).toBe(0);
    expect((await sys.query(`SELECT 1 FROM audit_logs WHERE action='tenant.purged' AND entity_id=$1`, [t.tenantId])).rowCount).toBe(1);
  });

  it('plan price and trial duration are editable and applied to new accounts and checkout amount', async () => {
    const admin = await makeAdmin();
    const plan = (await admin.get('/api/admin/plans')).body.plans[0];
    expect(plan.price_paise).toBe(99900);
    expect((await admin.patch(`/api/admin/plans/${plan.id}`).set(H).send({ pricePaise: 149900, trialDays: 7 })).status).toBe(200);
    const t = await makeTenant();
    expect((await t.agent.get('/api/subscription')).body.plan.pricePaise).toBe(149900);
    expect((await t.agent.get('/api/auth/me')).body.subscription.remainingDays).toBe(7);
    await admin.patch(`/api/admin/plans/${plan.id}`).set(H).send({ pricePaise: 99900, trialDays: 14 });
  });

  it('manual account creation is pre-verified with an active trial and can log in', async () => {
    const admin = await makeAdmin();
    const b = regBody();
    const r = await admin.post('/api/admin/businesses').set(H).send({ fullName: b.fullName, businessName: 'Manual Clinic', email: b.email, mobile: b.mobile, password: PW, category: 'doctor' });
    expect(r.status).toBe(201);
    const login = await request(app).post('/api/auth/login').set(H).send({ email: b.email, password: PW });
    expect(login.status).toBe(200);
    expect(login.body.subscription.effectiveStatus).toBe('trial');
  });

  it('business list supports search/filter, users list works, tickets can be replied to, templates editable, health reports integrations', async () => {
    const admin = await makeAdmin(); const t = await makeTenant({ businessName: 'Searchable Brows', category: 'pmu' });
    const list = (await admin.get('/api/admin/businesses?search=Searchable&category=pmu')).body;
    expect(list.total).toBe(1); expect(list.businesses[0].name).toBe('Searchable Brows');
    expect((await admin.get('/api/admin/users?type=owners&search=' + encodeURIComponent(t.email))).body.total).toBe(1);

    const tk = await t.agent.post('/api/support/tickets').set(H).send({ subject: 'Billing query', body: 'Where is my invoice?' });
    expect((await admin.get('/api/admin/support/tickets')).body.tickets.some((x: any) => x.id === tk.body.id)).toBe(true);
    expect((await admin.post(`/api/admin/support/tickets/${tk.body.id}/replies`).set(H).send({ body: 'On its way' })).status).toBe(201);
    const detail = await t.agent.get(`/api/support/tickets/${tk.body.id}`);
    expect(detail.body.replies.map((r: any) => r.body)).toContain('On its way');
    expect(detail.body.ticket.status).toBe('pending');
    await admin.patch(`/api/admin/support/tickets/${tk.body.id}`).set(H).send({ status: 'closed' });
    expect((await t.agent.post(`/api/support/tickets/${tk.body.id}/replies`).set(H).send({ body: 'again' })).status).toBe(409);

    expect((await admin.put('/api/admin/email-templates/welcome').set(H).send({ subject: 'Hi {{name}}', bodyHtml: '<p>Hello {{business}}</p>' })).status).toBe(200);
    const h = (await admin.get('/api/admin/system/health')).body;
    expect(h.database.status).toBe('up'); expect(h.integrations.smtp).toBe('awaiting_configuration'); expect(h.integrations.razorpay).toBe('configured');
    expect((await admin.put('/api/admin/settings').set(H).send({ superAdminNotifyEmail: 'boss@platform.test' })).status).toBe(200);
    expect((await admin.get('/api/admin/settings')).body.superAdminNotifyEmail).toBe('boss@platform.test');
  });

  it('template variables are HTML-escaped (no injection through business names)', async () => {
    const { renderTemplate } = await import('../src/services/email.js');
    expect(renderTemplate('<p>{{business}}</p>', { business: '<script>alert(1)</script>' })).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
  });
});
