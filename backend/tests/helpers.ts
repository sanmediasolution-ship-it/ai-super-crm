import request from 'supertest';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';
import { sys } from '../src/db.js';
import { hashPassword } from '../src/utils/crypto.js';

export const app = createApp();
export const H = { 'X-Requested-By': 'ai-super-crm' };
export const PW = 'Passw0rd!x';

export const regBody = (over: Record<string, unknown> = {}) => ({
  fullName: 'Asha Rao', businessName: 'Glow Studio', email: `asha${Math.random().toString(36).slice(2, 8)}@test.dev`, mobile: '9876543210',
  password: PW, confirmPassword: PW, category: 'salon', address: '12 MG Road', city: 'Coimbatore', state: 'Tamil Nadu', country: 'India',
  employeeCount: 5, branchCount: 1, goals: ['Lead Management', 'Payments & Billing'], ...over,
});

/** Registers + verifies a business and returns an authenticated agent. */
export async function makeTenant(over: Record<string, unknown> = {}) {
  const body = regBody(over);
  const r = await request(app).post('/api/auth/register').set(H).send(body);
  if (r.status !== 201) throw new Error('register failed: ' + JSON.stringify(r.body));
  const token = new URL(r.body.devVerificationUrl).searchParams.get('token')!;
  const agent = request.agent(app);
  const v = await agent.post('/api/auth/verify-email').set(H).send({ token });
  if (v.status !== 200) throw new Error('verify failed: ' + JSON.stringify(v.body));
  return { agent, email: body.email as string, tenantId: v.body.me.tenant.id as string, userId: v.body.me.user.id as string, body };
}

export async function makeAdmin() {
  const email = `admin${Math.random().toString(36).slice(2, 8)}@platform.test`;
  await sys.query('INSERT INTO super_admins (email,password_hash,name) VALUES ($1,$2,$3)', [email, await hashPassword('AdminPassw0rd!!'), 'Root']);
  const agent = request.agent(app);
  const r = await agent.post('/api/admin/auth/login').set(H).send({ email, password: 'AdminPassw0rd!!' });
  if (r.status !== 200) throw new Error('admin login failed ' + JSON.stringify(r.body));
  return agent;
}

export const sign = (secret: string, payload: string | Buffer) => crypto.createHmac('sha256', secret).update(payload).digest('hex');

export async function seedPendingPayment(tenantId: string, amountPaise = 99900) {
  const s = (await sys.query('SELECT id, plan_id FROM subscriptions WHERE tenant_id=$1', [tenantId])).rows[0];
  const orderId = 'order_' + crypto.randomBytes(6).toString('hex');
  await sys.query(`INSERT INTO subscription_payments (tenant_id,subscription_id,plan_id,razorpay_order_id,amount_paise,status) VALUES ($1,$2,$3,$4,$5,'created')`, [tenantId, s.id, s.plan_id, orderId, amountPaise]);
  return orderId;
}
