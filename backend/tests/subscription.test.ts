import { describe, it, expect, afterAll, vi } from 'vitest';
import request from 'supertest';
import { app, H, makeTenant, seedPendingPayment, sign } from './helpers.js';
import { sys, closePools } from '../src/db.js';
import { razorpayGateway } from '../src/services/razorpay.js';
import { runMaintenance } from '../src/jobs/sweep.js';

afterAll(async () => { await closePools(); });
const ENV = { key: 'test_key_secret', hook: 'test_webhook_secret' };

describe('trial gating and subscription state', () => {
  it('blocks paid functionality after trial expiry but keeps subscription pages reachable', async () => {
    const t = await makeTenant();
    expect((await t.agent.get('/api/dashboard')).status).toBe(200);
    await sys.query(`UPDATE subscriptions SET trial_end = now() - interval '1 minute' WHERE tenant_id=$1`, [t.tenantId]);
    const blocked = await t.agent.get('/api/dashboard');
    expect(blocked.status).toBe(402);
    expect(blocked.body.error.code).toBe('subscription_required');
    const sub = await t.agent.get('/api/subscription');
    expect(sub.status).toBe(200);
    expect(sub.body.effectiveStatus).toBe('expired');
    expect(sub.body.pricePaise ?? sub.body.plan.pricePaise).toBe(99900);
    expect((await t.agent.get('/api/auth/me')).status).toBe(200);
    expect((await t.agent.post('/api/support/tickets').set(H).send({ subject: 'Help', body: 'expired trial' })).status).toBe(201);
  });

  it('maintenance job persists expiry and sends the expiry email once', async () => {
    const t = await makeTenant();
    await sys.query(`UPDATE subscriptions SET trial_end = now() - interval '1 minute' WHERE tenant_id=$1`, [t.tenantId]);
    const r = await runMaintenance();
    expect(r.expired).toBeGreaterThanOrEqual(1);
    expect((await sys.query('SELECT status FROM subscriptions WHERE tenant_id=$1', [t.tenantId])).rows[0].status).toBe('expired');
    await new Promise((r2) => setTimeout(r2, 100));
    expect((await sys.query(`SELECT 1 FROM email_logs WHERE tenant_id=$1 AND template_key='subscription_expired'`, [t.tenantId])).rowCount).toBe(1);
  });

  it('sends one expiry warning when 3 days remain', async () => {
    const t = await makeTenant();
    await sys.query(`UPDATE subscriptions SET trial_end = now() + interval '2 days' WHERE tenant_id=$1`, [t.tenantId]);
    await runMaintenance(); await runMaintenance();
    await new Promise((r) => setTimeout(r, 100));
    expect((await sys.query(`SELECT 1 FROM email_logs WHERE tenant_id=$1 AND template_key='subscription_expiring'`, [t.tenantId])).rowCount).toBe(1);
  });

  it('checkout takes the amount from the server plan and creates a pending order', async () => {
    const t = await makeTenant();
    const spy = vi.spyOn(razorpayGateway, 'createOrder').mockResolvedValue({ id: 'order_mock123', amount: 99900, currency: 'INR' });
    const r = await t.agent.post('/api/subscription/checkout').set(H).send({ amount: 1 }); // client-supplied amount ignored
    expect(r.status).toBe(201);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ amountPaise: 99900, currency: 'INR' }));
    expect(r.body.keyId).toBe('rzp_test_key');
    expect((await sys.query(`SELECT status FROM subscription_payments WHERE razorpay_order_id='order_mock123'`)).rows[0].status).toBe('created');
    spy.mockRestore();
  });

  it('server-side verify: bad signature rejected; valid signature activates, is idempotent, and produces an invoice PDF', async () => {
    const t = await makeTenant();
    const orderId = await seedPendingPayment(t.tenantId);
    const payId = 'pay_' + Math.random().toString(36).slice(2, 10);

    const bad = await t.agent.post('/api/subscription/verify').set(H).send({ razorpay_order_id: orderId, razorpay_payment_id: payId, razorpay_signature: 'f'.repeat(64) });
    expect(bad.status).toBe(400);
    expect((await sys.query('SELECT status FROM subscriptions WHERE tenant_id=$1', [t.tenantId])).rows[0].status).toBe('trial');

    const sig = sign(ENV.key, `${orderId}|${payId}`);
    const ok = await t.agent.post('/api/subscription/verify').set(H).send({ razorpay_order_id: orderId, razorpay_payment_id: payId, razorpay_signature: sig });
    expect(ok.status).toBe(200);
    const again = await t.agent.post('/api/subscription/verify').set(H).send({ razorpay_order_id: orderId, razorpay_payment_id: payId, razorpay_signature: sig });
    expect(again.body.alreadyProcessed).toBe(true);

    const sub = await t.agent.get('/api/subscription');
    expect(sub.body.status).toBe('active');
    expect(sub.body.remainingDays).toBeGreaterThanOrEqual(29);
    const pays = await t.agent.get('/api/subscription/payments');
    expect(pays.body.payments).toHaveLength(1);
    expect(pays.body.payments[0].invoice_number).toMatch(/^ASC-\d{4}-\d{6}$/);

    const pdf = await t.agent.get(`/api/subscription/payments/${pays.body.payments[0].id}/invoice`).buffer(true).parse((res, cb) => { const d: Buffer[] = []; res.on('data', (x) => d.push(x)); res.on('end', () => cb(null, Buffer.concat(d))); });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });

  it("cannot verify another tenant's order", async () => {
    const a = await makeTenant(); const b = await makeTenant();
    const orderId = await seedPendingPayment(a.tenantId);
    const sig = sign(ENV.key, `${orderId}|pay_x1y2z3`);
    const r = await b.agent.post('/api/subscription/verify').set(H).send({ razorpay_order_id: orderId, razorpay_payment_id: 'pay_x1y2z3', razorpay_signature: sig });
    expect(r.status).toBe(404);
  });

  it('webhook: rejects bad signature, activates on capture, is idempotent, and ignores amount mismatch', async () => {
    const t = await makeTenant();
    const orderId = await seedPendingPayment(t.tenantId);
    const event = { event: 'payment.captured', created_at: 1, payload: { payment: { entity: { id: 'pay_wh1', order_id: orderId, amount: 99900, method: 'upi' } } } };
    const raw = JSON.stringify(event);

    const bad = await request(app).post('/api/webhooks/razorpay').set('Content-Type', 'application/json').set('x-razorpay-signature', 'deadbeef').send(raw);
    expect(bad.status).toBe(400);

    const send = (body: string, id: string) => request(app).post('/api/webhooks/razorpay').set('Content-Type', 'application/json')
      .set('x-razorpay-signature', sign(ENV.hook, body)).set('x-razorpay-event-id', id).send(body);

    const mismatch = JSON.stringify({ ...event, payload: { payment: { entity: { ...event.payload.payment.entity, amount: 100 } } } });
    expect((await send(mismatch, 'evt_mismatch')).status).toBe(200);
    expect((await sys.query('SELECT status FROM subscriptions WHERE tenant_id=$1', [t.tenantId])).rows[0].status).toBe('trial');

    expect((await send(raw, 'evt_1')).status).toBe(200);
    expect((await sys.query('SELECT status FROM subscriptions WHERE tenant_id=$1', [t.tenantId])).rows[0].status).toBe('active');
    const dupe = await send(raw, 'evt_1');
    expect(dupe.body.duplicate).toBe(true);
    expect((await sys.query(`SELECT count(*)::int n FROM subscription_payments WHERE tenant_id=$1 AND status='paid'`, [t.tenantId])).rows[0].n).toBe(1);
  });

  it('webhook payment.failed marks failure and moves a lapsed account to payment_pending', async () => {
    const t = await makeTenant();
    await sys.query(`UPDATE subscriptions SET trial_end = now() - interval '1 day' WHERE tenant_id=$1`, [t.tenantId]);
    const orderId = await seedPendingPayment(t.tenantId);
    const body = JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_f1', order_id: orderId, error_description: 'Card declined' } } } });
    const r = await request(app).post('/api/webhooks/razorpay').set('Content-Type', 'application/json').set('x-razorpay-signature', sign(ENV.hook, body)).set('x-razorpay-event-id', 'evt_fail').send(body);
    expect(r.status).toBe(200);
    expect((await sys.query('SELECT status FROM subscriptions WHERE tenant_id=$1', [t.tenantId])).rows[0].status).toBe('payment_pending');
    expect((await sys.query('SELECT failure_reason FROM subscription_payments WHERE razorpay_order_id=$1', [orderId])).rows[0].failure_reason).toBe('Card declined');
  });

  it('a paid renewal extends from the current period end; cancel keeps access until then', async () => {
    const t = await makeTenant();
    const o1 = await seedPendingPayment(t.tenantId);
    await t.agent.post('/api/subscription/verify').set(H).send({ razorpay_order_id: o1, razorpay_payment_id: 'pay_r1aaaa', razorpay_signature: sign(ENV.key, `${o1}|pay_r1aaaa`) });
    const end1 = (await sys.query('SELECT current_period_end e FROM subscriptions WHERE tenant_id=$1', [t.tenantId])).rows[0].e as Date;
    const o2 = await seedPendingPayment(t.tenantId);
    await t.agent.post('/api/subscription/verify').set(H).send({ razorpay_order_id: o2, razorpay_payment_id: 'pay_r2bbbb', razorpay_signature: sign(ENV.key, `${o2}|pay_r2bbbb`) });
    const end2 = (await sys.query('SELECT current_period_end e FROM subscriptions WHERE tenant_id=$1', [t.tenantId])).rows[0].e as Date;
    expect(end2.getTime()).toBeGreaterThan(end1.getTime() + 27 * 86400000);
    expect((await sys.query(`SELECT kind FROM subscription_payments WHERE razorpay_order_id=$1`, [o2])).rows[0].kind).toBe('renewal');

    const c = await t.agent.post('/api/subscription/cancel').set(H);
    expect(c.status).toBe(200);
    const s = await t.agent.get('/api/subscription');
    expect(s.body.status).toBe('cancelled'); expect(s.body.hasAccess).toBe(true);
    expect((await t.agent.get('/api/dashboard')).status).toBe(200);
  });
});
