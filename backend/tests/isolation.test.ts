import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import { app, H, makeTenant } from './helpers.js';
import { appPool, withTenant, sys, closePools } from '../src/db.js';

afterAll(async () => { await closePools(); });

describe('tenant isolation (Postgres RLS)', () => {
  it('app role sees nothing without a tenant context', async () => {
    await makeTenant();
    for (const t of ['tenants', 'users', 'branches', 'roles', 'subscriptions', 'business_profiles', 'audit_logs', 'subscription_payments']) {
      const r = await appPool.query(`SELECT count(*)::int AS n FROM ${t}`);
      expect(r.rows[0].n, t).toBe(0);
    }
  });

  it('each tenant only sees its own rows, at the database level', async () => {
    const a = await makeTenant({ businessName: 'Alpha Clinic', category: 'doctor' });
    const b = await makeTenant({ businessName: 'Beta Salon' });
    const ra = await withTenant(a.tenantId, async (c) => ({
      tenants: (await c.query('SELECT name FROM tenants')).rows, users: (await c.query('SELECT email FROM users')).rows,
      branches: (await c.query('SELECT tenant_id FROM branches')).rows, audit: (await c.query('SELECT DISTINCT tenant_id FROM audit_logs')).rows,
    }));
    expect(ra.tenants).toEqual([{ name: 'Alpha Clinic' }]);
    expect(ra.users).toEqual([{ email: a.email }]);
    expect(ra.branches.every((r) => r.tenant_id === a.tenantId)).toBe(true);
    expect(ra.audit.every((r) => r.tenant_id === a.tenantId)).toBe(true);

    // direct lookup of another tenant's rows by primary key returns nothing
    const cross = await withTenant(a.tenantId, async (c) => (await c.query('SELECT * FROM users WHERE tenant_id=$1', [b.tenantId])).rowCount);
    expect(cross).toBe(0);
  });

  it('cannot write or modify another tenant\'s data', async () => {
    const a = await makeTenant(); const b = await makeTenant();
    await expect(withTenant(a.tenantId, (c) => c.query(
      `INSERT INTO branches (tenant_id, name) VALUES ($1,'Sneaky')`, [b.tenantId]))).rejects.toThrow(/row-level security/);
    const upd = await withTenant(a.tenantId, (c) => c.query(`UPDATE users SET full_name='pwned' WHERE tenant_id=$1`, [b.tenantId]));
    expect(upd.rowCount).toBe(0);
    const del = await withTenant(a.tenantId, (c) => c.query(`DELETE FROM branches WHERE tenant_id=$1`, [b.tenantId]));
    expect(del.rowCount).toBe(0);
    const still = await sys.query('SELECT full_name FROM users WHERE tenant_id=$1', [b.tenantId]);
    expect(still.rows[0].full_name).not.toBe('pwned');
  });

  it('platform-only tables are not readable by the tenant DB role', async () => {
    await makeTenant();
    for (const t of ['super_admins', 'auth_tokens', 'email_logs', 'webhook_events', 'app_settings']) {
      await expect(appPool.query(`SELECT 1 FROM ${t} LIMIT 1`), t).rejects.toThrow(/permission denied/);
    }
  });

  it('API: support tickets are scoped to the tenant and cross-tenant ids 404', async () => {
    const a = await makeTenant(); const b = await makeTenant();
    const t = await a.agent.post('/api/support/tickets').set(H).send({ subject: 'Need help', body: 'Cannot find setting' });
    expect(t.status).toBe(201);
    expect((await a.agent.get(`/api/support/tickets/${t.body.id}`)).status).toBe(200);
    expect((await b.agent.get(`/api/support/tickets/${t.body.id}`)).status).toBe(404);
    expect((await b.agent.post(`/api/support/tickets/${t.body.id}/replies`).set(H).send({ body: 'hi' })).status).toBe(404);
    expect((await b.agent.get('/api/support/tickets')).body.tickets).toHaveLength(0);
  });

  it('API: settings update only touches own tenant', async () => {
    const a = await makeTenant({ businessName: 'Aaa Studio' }); const b = await makeTenant({ businessName: 'Bbb Studio' });
    const r = await a.agent.put('/api/settings/business').set(H).send({ name: 'Aaa Renamed', city: 'Chennai', gstin: '33ABCDE1234F1Z5', currency: 'INR', invoicePrefix: 'AAA' });
    expect(r.status).toBe(200);
    expect((await sys.query('SELECT name FROM tenants WHERE id=$1', [b.tenantId])).rows[0].name).toBe('Bbb Studio');
    const bad = await a.agent.put('/api/settings/business').set(H).send({ name: 'X Studio', gstin: 'BADGSTIN' });
    expect(bad.status).toBe(400);
  });

  it('permissions: a receptionist cannot manage settings or subscription; unauthenticated is rejected', async () => {
    const t = await makeTenant();
    const role = (await sys.query(`SELECT id FROM roles WHERE tenant_id=$1 AND key='receptionist'`, [t.tenantId])).rows[0];
    const bcrypt = (await import('bcryptjs')).default;
    await sys.query(`INSERT INTO users (tenant_id,email,password_hash,full_name,role_id,email_verified_at) VALUES ($1,$2,$3,'Rec',$4,now())`,
      [t.tenantId, 'rec@test.dev', await bcrypt.hash('Passw0rd!x', 4), role.id]);
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').set(H).send({ email: 'rec@test.dev', password: 'Passw0rd!x' })).status).toBe(200);
    expect((await agent.put('/api/settings/business').set(H).send({ name: 'Hacked' })).status).toBe(403);
    expect((await agent.get('/api/subscription')).status).toBe(403);
    expect((await agent.post('/api/subscription/cancel').set(H)).status).toBe(403);
    expect((await agent.get('/api/dashboard')).status).toBe(200);
    expect((await request(app).get('/api/dashboard')).status).toBe(401);
    const me = await agent.get('/api/auth/me');
    expect(me.body.modules.map((m: any) => m.key)).not.toContain('settings');
  });

  it('tenant session cannot reach the super admin API', async () => {
    const t = await makeTenant();
    expect((await t.agent.get('/api/admin/dashboard')).status).toBe(401);
  });
});
