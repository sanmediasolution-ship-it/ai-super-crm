import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, H, makeTenant, PW } from './helpers.js';
import { sys } from '../src/db.js';

async function setup() {
  const t = await makeTenant({ category: 'salon' });
  const cust = (await t.agent.post('/api/customers').set(H).send({ name: 'Priya', mobile: '9100000001' })).body;
  const svc = (await t.agent.post('/api/services').set(H).send({ name: 'Haircut', pricePaise: 50000, durationMin: 30 })).body;
  return { ...t, cust, svc };
}
const inv = (t: any, body: any) => t.agent.post('/api/invoices').set(H).send({ customerId: t.cust.id, ...body });

describe('Phase 3 billing', () => {
  it('prices come from the server, totals add up, numbers are sequential per tenant', async () => {
    const t = await setup();
    const r = await inv(t, { items: [{ serviceId: t.svc.id, quantity: 2 }, { description: 'Custom add-on', quantity: 1, unitPricePaise: 10000 }], discountPaise: 10000, taxBps: 1800 });
    expect(r.status).toBe(201);
    expect(r.body.subtotalPaise).toBe(110000); // 2*500 + 100
    expect(r.body.taxPaise).toBe(Math.round(100000 * 0.18)); expect(r.body.totalPaise).toBe(118000);
    expect(r.body.number).toBe('INV-00001'); expect(r.body.status).toBe('issued');
    expect((await inv(t, { items: [{ serviceId: t.svc.id }] })).body.number).toBe('INV-00002');
    const other = await setup(); expect((await inv(other, { items: [{ serviceId: other.svc.id }] })).body.number).toBe('INV-00001');
    expect((await inv(t, { items: [{ description: 'x', unitPricePaise: 100 }], discountPaise: 5000 })).status).toBe(400); // discount > subtotal
    expect((await inv(t, { items: [{ description: 'no price' }] })).status).toBe(400);
  });

  it('payments: partial -> paid, overpayment blocked, refund and void recompute the status', async () => {
    const t = await setup(); const i = (await inv(t, { items: [{ serviceId: t.svc.id }] })).body; // 500.00
    const pay = (b: any) => t.agent.post('/api/payments').set(H).send({ invoiceId: i.id, ...b });
    const p1 = await pay({ amountPaise: 20000, method: 'upi' }); expect(p1.status).toBe(201);
    expect((await t.agent.get(`/api/invoices/${i.id}`)).body.status).toBe('partially_paid');
    const over = await pay({ amountPaise: 40000 }); expect(over.status).toBe(409); expect(over.body.error.code).toBe('overpayment');
    expect((await pay({ amountPaise: 30000 })).status).toBe(201);
    let cur = (await t.agent.get(`/api/invoices/${i.id}`)).body; expect(cur.status).toBe('paid'); expect(cur.duePaise).toBe(0);
    expect((await pay({ amountPaise: 1 })).status).toBe(409);
    expect((await pay({ amountPaise: 10000, kind: 'refund' })).status).toBe(201);
    cur = (await t.agent.get(`/api/invoices/${i.id}`)).body; expect(cur.status).toBe('partially_paid'); expect(cur.paidPaise).toBe(40000);
    expect((await pay({ amountPaise: 99999999, kind: 'refund' })).status).toBe(409);
    expect((await t.agent.post(`/api/payments/${p1.body.id}/void`).set(H)).status).toBe(200);
    cur = (await t.agent.get(`/api/invoices/${i.id}`)).body; expect(cur.paidPaise).toBe(20000);
    expect((await t.agent.post(`/api/invoices/${i.id}/void`).set(H)).status).toBe(409); // still has payments
    expect((await t.agent.post('/api/payments').set(H).send({ customerId: t.cust.id, amountPaise: 100 })).status).toBe(400); // payment needs an invoice
  });

  it('advances can be applied to an invoice; loyalty accrues and reverses', async () => {
    const t = await setup();
    const adv = await t.agent.post('/api/payments').set(H).send({ customerId: t.cust.id, kind: 'advance', amountPaise: 20000, method: 'cash' });
    expect(adv.status).toBe(201);
    expect((await t.agent.get(`/api/customers/${t.cust.id}/billing`)).body.advancePaise).toBe(20000);
    const i = (await inv(t, { items: [{ serviceId: t.svc.id }] })).body;
    expect((await t.agent.post(`/api/payments/${adv.body.id}/attach`).set(H).send({ invoiceId: i.id })).status).toBe(200);
    expect((await t.agent.get(`/api/invoices/${i.id}`)).body.paidPaise).toBe(20000);
    expect((await t.agent.post(`/api/payments/${adv.body.id}/attach`).set(H).send({ invoiceId: i.id })).status).toBe(409); // already attached
    const p = await t.agent.post('/api/payments').set(H).send({ invoiceId: i.id, amountPaise: 30000 }); // ₹300 => 3 points at 1/₹100
    expect((await t.agent.get(`/api/customers/${t.cust.id}/billing`)).body.loyaltyPoints).toBe(3);
    await t.agent.post(`/api/payments/${p.body.id}/void`).set(H);
    expect((await t.agent.get(`/api/customers/${t.cust.id}/billing`)).body.loyaltyPoints).toBe(0);
    expect((await t.agent.post(`/api/customers/${t.cust.id}/loyalty`).set(H).send({ points: -5, reason: 'x' })).status).toBe(409);
    expect((await t.agent.post(`/api/customers/${t.cust.id}/loyalty`).set(H).send({ points: 50, reason: 'Birthday bonus' })).body.loyaltyPoints).toBe(50);
  });

  it('inventory: stock moves on sale/void, never goes negative, concurrent sales cannot oversell', async () => {
    const t = await setup();
    const item = (await t.agent.post('/api/inventory').set(H).send({ name: 'Shampoo', sku: 'SH-1', quantity: 3, reorderLevel: 2, pricePaise: 25000 })).body;
    expect(item.low).toBe(false);
    expect((await t.agent.post('/api/inventory').set(H).send({ name: 'Dup', sku: 'sh-1' })).status).toBe(409);
    const sale = await inv(t, { items: [{ inventoryItemId: item.id, quantity: 2 }] });
    expect(sale.status).toBe(201); expect(sale.body.totalPaise).toBe(50000);
    let list = (await t.agent.get('/api/inventory')).body; expect(list.items[0].quantity).toBe(1); expect(list.lowCount).toBe(1);
    const nope = await inv(t, { items: [{ inventoryItemId: item.id, quantity: 2 }] }); expect(nope.status).toBe(409); expect(nope.body.error.code).toBe('insufficient_stock');
    expect((await t.agent.get('/api/inventory')).body.items[0].quantity).toBe(1); // failed sale rolled back
    expect((await t.agent.post(`/api/invoices/${sale.body.id}/void`).set(H)).status).toBe(200);
    expect((await t.agent.get('/api/inventory')).body.items[0].quantity).toBe(3);
    const results = await Promise.all([1, 2, 3, 4].map(() => inv(t, { items: [{ inventoryItemId: item.id, quantity: 2 }] })));
    expect(results.filter((r: any) => r.status === 201)).toHaveLength(1);
    expect((await t.agent.get('/api/inventory')).body.items[0].quantity).toBe(1);
    expect((await t.agent.post(`/api/inventory/${item.id}/stock`).set(H).send({ delta: -5, reason: 'usage' })).status).toBe(409);
    expect((await t.agent.post(`/api/inventory/${item.id}/stock`).set(H).send({ delta: 10, reason: 'purchase', note: 'restock' })).body.quantity).toBe(11);
    expect((await t.agent.get(`/api/inventory/${item.id}/movements`)).body.items.length).toBeGreaterThan(3);
  });

  it('memberships: sell creates an invoice, visits are tracked, used-up and expired cannot be redeemed', async () => {
    const t = await setup();
    const plan = (await t.agent.post('/api/membership-plans').set(H).send({ name: '5 Facials', kind: 'package', pricePaise: 400000, visitsIncluded: 2, validityDays: 90 })).body;
    const sold = await t.agent.post('/api/memberships/sell').set(H).send({ customerId: t.cust.id, planId: plan.id, payment: { amountPaise: 100000, method: 'upi' } });
    expect(sold.status).toBe(201);
    expect(sold.body.invoice.totalPaise).toBe(400000); expect(sold.body.invoice.status).toBe('partially_paid');
    const mid = sold.body.membership.id;
    expect((await t.agent.post(`/api/memberships/${mid}/redeem`).set(H)).body.visitsUsed).toBe(1);
    await t.agent.post(`/api/memberships/${mid}/redeem`).set(H);
    const used = await t.agent.post(`/api/memberships/${mid}/redeem`).set(H); expect(used.status).toBe(409);
    expect((await t.agent.get(`/api/memberships?status=used_up`)).body.items).toHaveLength(1);
    const m2 = (await t.agent.post('/api/memberships/sell').set(H).send({ customerId: t.cust.id, planId: plan.id })).body.membership.id;
    await sys.query(`UPDATE memberships SET expires_on = current_date - 1 WHERE id=$1`, [m2]);
    expect((await t.agent.post(`/api/memberships/${m2}/redeem`).set(H)).status).toBe(409);
    expect((await t.agent.get(`/api/memberships?status=expired`)).body.items).toHaveLength(1);
    await t.agent.patch(`/api/membership-plans/${plan.id}`).set(H).send({ isActive: false });
    expect((await t.agent.post('/api/memberships/sell').set(H).send({ customerId: t.cust.id, planId: plan.id })).status).toBe(409);
  });

  it('is isolated across tenants, including foreign ids inside invoice lines and payments', async () => {
    const A = await setup(); const B = await setup();
    const ia = (await inv(A, { items: [{ serviceId: A.svc.id }] })).body;
    const item = (await A.agent.post('/api/inventory').set(H).send({ name: 'A-item', quantity: 5 })).body;
    expect((await B.agent.get(`/api/invoices/${ia.id}`)).status).toBe(404);
    expect((await B.agent.get('/api/invoices')).body.total).toBe(0);
    expect((await B.agent.post('/api/payments').set(H).send({ invoiceId: ia.id, amountPaise: 100 })).status).toBe(400);
    expect((await B.agent.post(`/api/invoices/${ia.id}/void`).set(H)).status).toBe(404);
    expect((await inv(B, { items: [{ serviceId: A.svc.id }] })).status).toBe(400);
    expect((await inv(B, { items: [{ inventoryItemId: item.id, description: 'x' }] })).status).toBe(400);
    expect((await inv(B, { customerId: A.cust.id, items: [{ description: 'x', unitPricePaise: 1 }] })).status).toBe(400);
    expect((await B.agent.post(`/api/inventory/${item.id}/stock`).set(H).send({ delta: -1, reason: 'usage' })).status).toBe(400);
    expect((await B.agent.get(`/api/invoices/${ia.id}/pdf`)).status).toBe(404);
    expect((await B.agent.get(`/api/customers/${A.cust.id}/billing`)).status).toBe(400);
  });

  it('enforces role permissions and subscription gating', async () => {
    const t = await setup();
    const email = `rec${Math.random().toString(36).slice(2, 7)}@test.dev`;
    const inviteOf = async (roleKey: string, em: string) => {
      const r = await t.agent.post('/api/staff').set(H).send({ fullName: roleKey, email: em, roleKey });
      await request(app).post('/api/auth/reset-password').set(H).send({ token: new URL(r.body.devInviteUrl).searchParams.get('token')!, password: PW });
      const a = request.agent(app); await a.post('/api/auth/login').set(H).send({ email: em, password: PW }); return a;
    };
    const rec = await inviteOf('receptionist', email);
    expect((await rec.post('/api/invoices').set(H).send({ customerId: t.cust.id, items: [{ serviceId: t.svc.id }] })).status).toBe(403);
    expect((await rec.get('/api/invoices')).status).toBe(403);
    const acc = await inviteOf('accountant', `acc${email}`);
    const ok = await acc.post('/api/invoices').set(H).send({ customerId: t.cust.id, items: [{ serviceId: t.svc.id }] }); expect(ok.status).toBe(201);
    expect((await acc.post('/api/payments').set(H).send({ invoiceId: ok.body.id, amountPaise: 1000 })).status).toBe(201);
    expect((await acc.get('/api/reports/summary')).status).toBe(200);
    expect((await acc.post('/api/inventory').set(H).send({ name: 'x' })).status).toBe(403);
    await sys.query(`UPDATE subscriptions SET trial_end = now() - interval '1 day' WHERE tenant_id=$1`, [t.tenantId]);
    expect((await t.agent.get('/api/invoices')).status).toBe(402);
    expect((await t.agent.get('/api/reports/summary')).status).toBe(402);
  });

  it('invoice PDF, reports, CSV export (formula-safe) and notifications', async () => {
    const t = await setup();
    const item = (await t.agent.post('/api/inventory').set(H).send({ name: 'Serum', quantity: 1, reorderLevel: 1, pricePaise: 10000 })).body;
    const i = (await inv(t, { items: [{ serviceId: t.svc.id, staffUserId: t.userId }, { inventoryItemId: item.id }], dueDate: '2020-01-01' })).body;
    await t.agent.post('/api/payments').set(H).send({ invoiceId: i.id, amountPaise: 30000, method: 'upi' });
    const pdf = await t.agent.get(`/api/invoices/${i.id}/pdf`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(pdf.status).toBe(200); expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const r = (await t.agent.get('/api/reports/summary')).body;
    expect(r.collectedPaise).toBe(30000); expect(r.invoicedPaise).toBe(60000); expect(r.outstandingPaise).toBe(30000); expect(r.newCustomers).toBe(1);
    expect(r.byMethod[0]).toEqual({ method: 'upi', paise: 30000 }); expect(r.topServices.map((x: any) => x.name)).toContain('Haircut');
    expect(r.staffRevenue[0].paise).toBe(50000); expect(r.dailyCollections.reduce((a: number, d: any) => a + d.paise, 0)).toBe(30000);
    expect((await t.agent.get('/api/reports/summary?from=2026-02-01&to=2026-01-01')).status).toBe(400);
    await t.agent.post('/api/customers').set(H).send({ name: '=HYPERLINK("http://evil")', mobile: '9100000009' });
    const csv = (await t.agent.get('/api/reports/export/customers')).text;
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`); expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect((await t.agent.get('/api/reports/export/payments')).text).toContain('upi');
    expect((await t.agent.get('/api/reports/export/secrets')).status).toBe(400);
    const n = (await t.agent.get('/api/notifications')).body.items.map((x: any) => x.id);
    expect(n).toEqual(expect.arrayContaining(['overdue', 'lowstock']));
    const d = (await t.agent.get('/api/dashboard')).body.widgets; const w = (k: string) => d.find((x: any) => x.title === k);
    expect(w('Daily Collections')).toMatchObject({ value: 30000, unit: 'inr' }); expect(w('Stock Alerts').value).toBe(1);
  });
});
