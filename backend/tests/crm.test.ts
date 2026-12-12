import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, H, makeTenant, PW } from './helpers.js';
import { sys } from '../src/db.js';

const inHours = (h: number, m = 0) => new Date(Date.now() + h * 3_600_000 + m * 60_000).toISOString();

describe('Phase 2 CRM', () => {
  it('customers: create, list, search, duplicate mobile, update, soft-delete', async () => {
    const { agent } = await makeTenant();
    const c1 = await agent.post('/api/customers').set(H).send({ name: 'Meena', mobile: '98765 43210', tags: ['vip'] });
    expect(c1.status).toBe(201);
    expect(c1.body.mobile).toBe('9876543210');
    expect((await agent.post('/api/customers').set(H).send({ name: 'Dup', mobile: '9876543210' })).status).toBe(409);
    expect((await agent.post('/api/customers').set(H).send({ name: 'Bad', mobile: '12' })).status).toBe(400);
    const list = await agent.get('/api/customers?q=meen&tag=vip');
    expect(list.body.total).toBe(1);
    expect((await agent.patch(`/api/customers/${c1.body.id}`).set(H).send({ city: 'Erode' })).body.city).toBe('Erode');
    expect((await agent.delete(`/api/customers/${c1.body.id}`).set(H)).status).toBe(200);
    expect((await agent.get(`/api/customers/${c1.body.id}`)).status).toBe(404);
    // mobile becomes reusable after soft delete
    expect((await agent.post('/api/customers').set(H).send({ name: 'Again', mobile: '9876543210' })).status).toBe(201);
  });

  it('is isolated between tenants, including foreign-key references to another tenant', async () => {
    const A = await makeTenant(); const B = await makeTenant();
    const ca = (await A.agent.post('/api/customers').set(H).send({ name: 'A-cust', mobile: '9000000001' })).body;
    const sa = (await A.agent.post('/api/services').set(H).send({ name: 'A-svc' })).body;
    const cb = (await B.agent.post('/api/customers').set(H).send({ name: 'B-cust', mobile: '9000000001' })).body; // same mobile ok in other tenant
    expect(cb.id).toBeTruthy();
    expect((await B.agent.get(`/api/customers/${ca.id}`)).status).toBe(404);
    expect((await B.agent.patch(`/api/customers/${ca.id}`).set(H).send({ city: 'x' })).status).toBe(404);
    expect((await B.agent.delete(`/api/customers/${ca.id}`).set(H)).status).toBe(404);
    expect((await B.agent.get('/api/customers')).body.total).toBe(1);
    // B tries to book A's customer / service / staff — must be rejected even though Postgres FKs would accept them
    const bad = await B.agent.post('/api/appointments').set(H).send({ customerId: ca.id, startsAt: inHours(2) });
    expect(bad.status).toBe(400);
    const bad2 = await B.agent.post('/api/appointments').set(H).send({ customerId: cb.id, serviceId: sa.id, startsAt: inHours(2) });
    expect(bad2.status).toBe(400);
    const bad3 = await B.agent.post('/api/appointments').set(H).send({ customerId: cb.id, staffUserId: A.userId, startsAt: inHours(2) });
    expect(bad3.status).toBe(400);
    expect((await B.agent.post('/api/leads').set(H).send({ name: 'L', mobile: '9111111111', assignedTo: A.userId })).status).toBe(400);
    expect((await B.agent.get('/api/appointments')).body.items).toHaveLength(0);
  });

  it('leads: lifecycle, activities, convert to customer', async () => {
    const { agent } = await makeTenant();
    const l = (await agent.post('/api/leads').set(H).send({ name: 'Kavya', mobile: '9222222222', source: 'instagram' })).body;
    expect(l.status).toBe('new');
    expect((await agent.patch(`/api/leads/${l.id}`).set(H).send({ status: 'converted' })).status).toBe(400);
    await agent.patch(`/api/leads/${l.id}`).set(H).send({ status: 'contacted' });
    await agent.post(`/api/leads/${l.id}/activities`).set(H).send({ kind: 'call', body: 'Called, wants bridal package', nextFollowUpAt: inHours(24) });
    let d = (await agent.get(`/api/leads/${l.id}`)).body;
    expect(d.status).toBe('follow_up');
    expect(d.activities.length).toBeGreaterThanOrEqual(3);
    const cv = await agent.post(`/api/leads/${l.id}/convert`).set(H);
    expect(cv.status).toBe(200);
    d = (await agent.get(`/api/leads/${l.id}`)).body;
    expect(d.status).toBe('converted'); expect(d.customerId).toBe(cv.body.customerId);
    expect((await agent.post(`/api/leads/${l.id}/convert`).set(H)).status).toBe(409);
    expect((await agent.get('/api/leads?status=converted')).body.total).toBe(1);
    expect((await agent.get('/api/leads?status=bogus')).status).toBe(400);
  });

  it('appointments: default duration, clash detection, reschedule keeps duration, cancel frees slot', async () => {
    const { agent, userId } = await makeTenant();
    const cu = (await agent.post('/api/customers').set(H).send({ name: 'Riya', mobile: '9333333333' })).body;
    const sv = (await agent.post('/api/services').set(H).send({ name: 'Facial', durationMin: 60, pricePaise: 150000 })).body;
    const start = inHours(5);
    const a1 = await agent.post('/api/appointments').set(H).send({ customerId: cu.id, serviceId: sv.id, staffUserId: userId, startsAt: start });
    expect(a1.status).toBe(201);
    expect(new Date(a1.body.endsAt).getTime() - new Date(a1.body.startsAt).getTime()).toBe(3_600_000);
    const clash = await agent.post('/api/appointments').set(H).send({ customerId: cu.id, staffUserId: userId, startsAt: inHours(5, 30) });
    expect(clash.status).toBe(409); expect(clash.body.error.code).toBe('slot_taken');
    expect((await agent.post('/api/appointments').set(H).send({ customerId: cu.id, staffUserId: userId, startsAt: inHours(6) })).status).toBe(201); // back-to-back ok
    expect((await agent.post('/api/appointments').set(H).send({ customerId: cu.id, startsAt: start, endsAt: inHours(4) })).status).toBe(400);
    const moved = await agent.patch(`/api/appointments/${a1.body.id}`).set(H).send({ startsAt: inHours(20) });
    expect(new Date(moved.body.endsAt).getTime() - new Date(moved.body.startsAt).getTime()).toBe(3_600_000);
    await agent.patch(`/api/appointments/${a1.body.id}`).set(H).send({ status: 'cancelled' });
    expect((await agent.post('/api/appointments').set(H).send({ customerId: cu.id, staffUserId: userId, startsAt: inHours(20, 10) })).status).toBe(201);
    const cust = (await agent.get(`/api/customers/${cu.id}`)).body;
    expect(cust.appointments.length).toBe(3);
  });

  it('branches and staff: invite flow, roles, owner protection', async () => {
    const { agent, userId } = await makeTenant();
    const br = await agent.post('/api/branches').set(H).send({ name: 'RS Puram', address: 'x' });
    expect(br.status).toBe(201);
    const main = (await agent.get('/api/branches')).body.items.find((b: any) => b.isMain);
    expect((await agent.delete(`/api/branches/${main.id}`).set(H)).status).toBe(409);

    const email = `rec${Math.random().toString(36).slice(2, 7)}@test.dev`;
    const inv = await agent.post('/api/staff').set(H).send({ fullName: 'Divya', email, roleKey: 'receptionist', branchId: br.body.id });
    expect(inv.status).toBe(201); expect(inv.body.invitePending).toBe(true);
    expect((await agent.post('/api/staff').set(H).send({ fullName: 'X', email, roleKey: 'receptionist' })).status).toBe(409);
    expect((await agent.post('/api/staff').set(H).send({ fullName: 'X', email: 'o@test.dev', roleKey: 'owner' })).status).toBe(400);
    // cannot log in before accepting
    expect((await request(app).post('/api/auth/login').set(H).send({ email, password: PW })).status).toBe(401);
    // accept invite: set password
    const token = new URL(inv.body.devInviteUrl).searchParams.get('token')!;
    expect((await request(app).post('/api/auth/reset-password').set(H).send({ token, password: PW })).status).toBe(200);
    const rec = request.agent(app);
    expect((await rec.post('/api/auth/login').set(H).send({ email, password: PW })).status).toBe(200);
    // receptionist: can manage customers, cannot manage staff/branches/services
    expect((await rec.post('/api/customers').set(H).send({ name: 'Walk-in', mobile: '9444444444' })).status).toBe(201);
    expect((await rec.post('/api/staff').set(H).send({ fullName: 'Z', email: 'z@test.dev', roleKey: 'admin' })).status).toBe(403);
    expect((await rec.post('/api/branches').set(H).send({ name: 'Nope' })).status).toBe(403);
    expect((await rec.post('/api/services').set(H).send({ name: 'Nope' })).status).toBe(403);
    expect((await rec.get('/api/services')).status).toBe(200);
    // owner protections
    expect((await agent.patch(`/api/staff/${userId}`).set(H).send({ status: 'deactivated' })).status).toBe(403);
    expect((await agent.delete(`/api/staff/${userId}`).set(H)).status).toBe(403);
    // deactivate -> immediately locked out
    expect((await agent.patch(`/api/staff/${inv.body.id}`).set(H).send({ status: 'deactivated' })).status).toBe(200);
    expect((await rec.get('/api/customers')).status).toBe(401);
  });

  it('is blocked with 402 once the trial has expired', async () => {
    const { agent, tenantId } = await makeTenant();
    expect((await agent.get('/api/customers')).status).toBe(200);
    await sys.query(`UPDATE subscriptions SET trial_end = now() - interval '1 day' WHERE tenant_id=$1`, [tenantId]);
    const r = await agent.get('/api/customers');
    expect(r.status).toBe(402); expect(r.body.error.code).toBe('subscription_required');
    expect((await agent.post('/api/leads').set(H).send({ name: 'x', mobile: '9555555555' })).status).toBe(402);
  });

  it('dashboard shows real computed numbers', async () => {
    const { agent, userId } = await makeTenant({ category: 'salon' });
    const cu = (await agent.post('/api/customers').set(H).send({ name: 'D1', mobile: '9666666661' })).body;
    await agent.post('/api/customers').set(H).send({ name: 'D2', mobile: '9666666662' });
    await agent.post('/api/appointments').set(H).send({ customerId: cu.id, staffUserId: userId, startsAt: new Date().toISOString(), endsAt: inHours(1) });
    const d = (await agent.get('/api/dashboard')).body;
    const w = (t: string) => d.widgets.find((x: any) => x.title === t)?.value;
    expect(w('Total Customers')).toBe(2);
    expect(w('Stylists')).toBe(1);
    expect(w("Today's Appointments")).toBe(1);
  });
});
