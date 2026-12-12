import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import { app, H, PW, regBody, makeTenant } from './helpers.js';
import { sys, closePools } from '../src/db.js';

afterAll(async () => { await closePools(); });

describe('registration, verification and login', () => {
  it('validates registration input', async () => {
    const r = await request(app).post('/api/auth/register').set(H).send(regBody({ confirmPassword: 'nope', mobile: '12' }));
    expect(r.status).toBe(400);
    expect(r.body.error.details).toHaveProperty('confirmPassword');
    expect(r.body.error.details).toHaveProperty('mobile');
  });

  it('rejects state-changing requests without the CSRF header', async () => {
    const r = await request(app).post('/api/auth/register').send(regBody());
    expect(r.status).toBe(403);
  });

  it('full flow: register -> blocked until verified -> verify starts 14-day trial -> me -> logout', async () => {
    const body = regBody({ category: 'pmu' });
    const reg = await request(app).post('/api/auth/register').set(H).send(body);
    expect(reg.status).toBe(201);

    const early = await request(app).post('/api/auth/login').set(H).send({ email: body.email, password: PW });
    expect(early.status).toBe(403);
    expect(early.body.error.code).toBe('email_not_verified');

    const t0 = await sys.query(`SELECT s.status, s.trial_start FROM subscriptions s JOIN users u ON u.tenant_id=s.tenant_id WHERE u.email=$1`, [body.email]);
    expect(t0.rows[0].trial_start).toBeNull(); // trial does not start until email is verified

    const token = new URL(reg.body.devVerificationUrl).searchParams.get('token')!;
    const agent = request.agent(app);
    const v = await agent.post('/api/auth/verify-email').set(H).send({ token });
    expect(v.status).toBe(200);
    expect(v.body.me.tenant.category).toBe('pmu');
    expect(v.body.me.subscription.effectiveStatus).toBe('trial');
    expect(v.body.me.subscription.remainingDays).toBe(14);
    // PMU workspace hides salon-only modules and uses PMU vocabulary
    const keys = v.body.me.modules.map((m: any) => m.key);
    expect(keys).not.toContain('memberships'); expect(keys).not.toContain('inventory');
    expect(v.body.me.modules.find((m: any) => m.key === 'customers').label).toBe('Clients');

    const reuse = await request(app).post('/api/auth/verify-email').set(H).send({ token });
    expect(reuse.status).toBe(400); // single use

    expect((await agent.get('/api/auth/me')).status).toBe(200);
    const login = await request(app).post('/api/auth/login').set(H).send({ email: body.email, password: PW });
    expect(login.status).toBe(200);

    await agent.post('/api/auth/logout').set(H);
    expect((await agent.get('/api/auth/me')).status).toBe(401);

    // super admin notification + verification email were recorded (SMTP not configured in tests)
    const logs = await sys.query(`SELECT template_key, status FROM email_logs WHERE to_email IN ($1,'owner@platform.test')`, [body.email]);
    const keysSent = logs.rows.map((r) => r.template_key);
    expect(keysSent).toEqual(expect.arrayContaining(['verify_email', 'welcome', 'trial_started']));
    expect((await sys.query(`SELECT 1 FROM email_logs WHERE template_key='super_admin_new_registration' AND to_email='owner@platform.test' AND subject LIKE $1`, [`%${body.businessName}%`])).rowCount).toBeGreaterThan(0);
  });

  it('rejects duplicate emails and wrong passwords, and locks after repeated failures', async () => {
    const t = await makeTenant();
    const dup = await request(app).post('/api/auth/register').set(H).send(regBody({ email: t.email.toUpperCase() }));
    expect(dup.status).toBe(409);
    for (let i = 0; i < 5; i++) {
      const r = await request(app).post('/api/auth/login').set(H).send({ email: t.email, password: 'wrong-pass-1' });
      expect(r.status).toBe(401);
    }
    const locked = await request(app).post('/api/auth/login').set(H).send({ email: t.email, password: PW });
    expect(locked.status).toBe(429);
  });

  it('password reset works once and invalidates the old password', async () => {
    const t = await makeTenant();
    const f = await request(app).post('/api/auth/forgot-password').set(H).send({ email: t.email });
    const token = new URL(f.body.devResetUrl).searchParams.get('token')!;
    expect((await request(app).post('/api/auth/reset-password').set(H).send({ token, password: 'NewPassw0rd9' })).status).toBe(200);
    expect((await request(app).post('/api/auth/reset-password').set(H).send({ token, password: 'Another1pass' })).status).toBe(400);
    expect((await request(app).post('/api/auth/login').set(H).send({ email: t.email, password: PW })).status).toBe(401);
    expect((await request(app).post('/api/auth/login').set(H).send({ email: t.email, password: 'NewPassw0rd9' })).status).toBe(200);
    // unknown email gives the same generic response
    const unknown = await request(app).post('/api/auth/forgot-password').set(H).send({ email: 'nobody@nowhere.dev' });
    expect(unknown.status).toBe(200);
  });
});
