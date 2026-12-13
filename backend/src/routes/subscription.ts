import { Router } from 'express';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import { razorpayConfigured, config } from '../config.js';
import { withTenant, withSystem } from '../db.js';
import { authenticate, requirePermission } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { sendTemplate } from '../services/email.js';
import { razorpayGateway, verifyCheckoutSignature } from '../services/razorpay.js';
import { applyPaymentSuccess, resolveAccess } from '../services/subscription.js';
import { ApiError, notFound, parse } from '../utils/errors.js';
import { dateIN, inr } from '../utils/format.js';

export const subscriptionRouter = Router();
// Subscription pages stay reachable after the trial lapses so owners can pay.
subscriptionRouter.use(authenticate);

subscriptionRouter.get('/', requirePermission('subscription.view'), async (req, res) => {
  const a = req.auth!;
  const out = await withTenant(a.tenantId, async (c) => {
    const s = (await c.query('SELECT * FROM subscriptions')).rows[0];
    const p = (await c.query('SELECT code, name, price_paise, list_price_paise, currency, period_months, trial_days, features FROM plans WHERE id=$1', [s.plan_id])).rows[0];
    return { s, p };
  });
  const acc = resolveAccess(out.s);
  res.json({
    plan: { code: out.p.code, name: out.p.name, pricePaise: out.p.price_paise, listPricePaise: out.p.list_price_paise, currency: out.p.currency, periodMonths: out.p.period_months, trialDays: out.p.trial_days, features: out.p.features },
    status: out.s.status, effectiveStatus: acc.effective, hasAccess: acc.hasAccess, remainingDays: acc.remainingDays, accessUntil: acc.accessUntil,
    trialStart: out.s.trial_start, trialEnd: out.s.trial_end, periodStart: out.s.current_period_start, periodEnd: out.s.current_period_end,
    cancelledAt: out.s.cancelled_at, lastPaymentAt: out.s.last_payment_at,
    billing: { name: out.s.billing_name, email: out.s.billing_email, gstin: out.s.billing_gstin, address: out.s.billing_address },
    paymentsEnabled: razorpayConfigured(), canManage: a.permissions.includes('*') || a.permissions.includes('subscription.manage'),
  });
});

subscriptionRouter.get('/plans', requirePermission('subscription.view'), async (req, res) => {
  const out = await withTenant(req.auth!.tenantId, async (c) => {
    const t = (await c.query('SELECT edition FROM tenants')).rows[0];
    const cur = (await c.query('SELECT p.code FROM subscriptions s JOIN plans p ON p.id=s.plan_id')).rows[0];
    const plans = (await c.query(`SELECT code, name, tier, price_paise, list_price_paise, currency, period_months, trial_days, features FROM plans WHERE is_active AND edition=$1 ORDER BY CASE tier WHEN 'basic' THEN 0 ELSE 1 END, period_months`, [t.edition])).rows;
    return { edition: t.edition, current: cur.code, plans };
  });
  res.json(out);
});

subscriptionRouter.put('/plan', requirePermission('subscription.manage'), async (req, res) => {
  const { planCode } = parse(z.object({ planCode: z.string().min(2).max(40) }), req.body);
  await withTenant(req.auth!.tenantId, async (c) => {
    const t = (await c.query('SELECT edition FROM tenants')).rows[0];
    const p = (await c.query('SELECT id FROM plans WHERE code=$1 AND is_active AND edition=$2', [planCode, t.edition])).rows[0];
    if (!p) throw new ApiError(400, 'invalid_plan', 'That plan is not available for your edition.');
    await c.query('UPDATE subscriptions SET plan_id=$1', [p.id]);
  });
  res.json({ ok: true });
});

subscriptionRouter.get('/payments', requirePermission('subscription.view'), async (req, res) => {
  const rows = await withTenant(req.auth!.tenantId, async (c) =>
    (await c.query(`SELECT id, kind, amount_paise, currency, status, method, invoice_number, paid_at, period_start, period_end, failure_reason, created_at
                      FROM subscription_payments WHERE status <> 'created' ORDER BY created_at DESC LIMIT 200`)).rows);
  res.json({ payments: rows });
});

subscriptionRouter.post('/checkout', requirePermission('subscription.manage'), async (req, res) => {
  const a = req.auth!;
  const { sub, plan } = await withTenant(a.tenantId, async (c) => {
    const sub = (await c.query('SELECT * FROM subscriptions')).rows[0];
    const plan = (await c.query('SELECT id, name, price_paise, currency, is_active FROM plans WHERE id=$1', [sub.plan_id])).rows[0];
    return { sub, plan };
  });
  if (sub.status === 'suspended') throw new ApiError(403, 'account_suspended', 'This account is suspended. Please contact support.');
  if (!plan.is_active) throw new ApiError(409, 'plan_unavailable', 'This plan is no longer available.');
  if (!razorpayConfigured()) throw new ApiError(503, 'integration_not_configured', 'Online payments are awaiting configuration. Please contact support.');

  const receipt = `sub_${sub.id.slice(0, 8)}_${Date.now()}`;
  // Amount is always taken from the server-side plan; the client cannot influence it.
  const order = await razorpayGateway.createOrder({ amountPaise: plan.price_paise, currency: plan.currency, receipt, notes: { tenant_id: a.tenantId } });
  await withTenant(a.tenantId, async (c) => {
    await c.query(
      `INSERT INTO subscription_payments (tenant_id, subscription_id, plan_id, razorpay_order_id, amount_paise, currency, status)
       VALUES ($1,$2,$3,$4,$5,$6,'created')`, [a.tenantId, sub.id, plan.id, order.id, order.amount, order.currency]);
  });
  res.status(201).json({ orderId: order.id, amount: order.amount, currency: order.currency, keyId: config.RAZORPAY_KEY_ID,
    prefill: { name: a.fullName, email: a.email }, description: plan.name });
});

// Never trust the browser's "payment succeeded": verify the signature server-side first.
subscriptionRouter.post('/verify', requirePermission('subscription.manage'), async (req, res) => {
  const a = req.auth!;
  const d = parse(z.object({
    razorpay_order_id: z.string().min(5).max(100), razorpay_payment_id: z.string().min(5).max(100), razorpay_signature: z.string().min(10).max(200),
  }), req.body);
  const pay = await withTenant(a.tenantId, async (c) =>
    (await c.query('SELECT id, status FROM subscription_payments WHERE razorpay_order_id=$1', [d.razorpay_order_id])).rows[0]);
  if (!pay) throw notFound('Unknown order');
  if (!verifyCheckoutSignature(d.razorpay_order_id, d.razorpay_payment_id, d.razorpay_signature)) {
    throw new ApiError(400, 'invalid_signature', 'Payment verification failed. If money was deducted it will be reconciled automatically.');
  }
  const result = await withSystem((c) => applyPaymentSuccess(c, pay.id, { paymentId: d.razorpay_payment_id, actor: a.userId }));
  res.json({ verified: true, alreadyProcessed: !result.applied });
});

subscriptionRouter.post('/cancel', requirePermission('subscription.manage'), async (req, res) => {
  const a = req.auth!;
  const out = await withTenant(a.tenantId, async (c) => {
    const s = (await c.query('SELECT * FROM subscriptions FOR UPDATE')).rows[0];
    if (s.status === 'cancelled') throw new ApiError(409, 'already_cancelled', 'Subscription is already cancelled.');
    if (s.status === 'suspended') throw new ApiError(403, 'account_suspended', 'This account is suspended.');
    await c.query(`UPDATE subscriptions SET status='cancelled', cancelled_at=now() WHERE id=$1`, [s.id]);
    await audit(c, { tenantId: a.tenantId, actorType: 'user', actorId: a.userId, action: 'subscription.cancelled', ip: req.ip });
    return resolveAccess({ ...s, status: 'cancelled' });
  });
  void sendTemplate('subscription_cancelled', a.email, { name: a.fullName, business: a.business, end_date: dateIN(out.accessUntil) }, a.tenantId);
  res.json({ ok: true, accessUntil: out.accessUntil });
});

subscriptionRouter.put('/billing', requirePermission('subscription.manage'), async (req, res) => {
  const d = parse(z.object({
    name: z.string().trim().min(2).max(150), email: z.string().trim().email().max(200),
    gstin: z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid GSTIN').nullish().or(z.literal('').transform(() => null)),
    address: z.string().trim().max(300).nullish().transform((v) => v || null),
  }), req.body);
  await withTenant(req.auth!.tenantId, async (c) => {
    await c.query('UPDATE subscriptions SET billing_name=$1, billing_email=$2, billing_gstin=$3, billing_address=$4', [d.name, d.email, d.gstin ?? null, d.address]);
    await audit(c, { tenantId: req.auth!.tenantId, actorType: 'user', actorId: req.auth!.userId, action: 'subscription.billing_updated' });
  });
  res.json({ ok: true });
});

subscriptionRouter.get('/payments/:id/invoice', requirePermission('subscription.view'), async (req, res) => {
  const row = await withTenant(req.auth!.tenantId, async (c) => (await c.query(
    `SELECT p.*, s.billing_name, s.billing_email, s.billing_gstin, s.billing_address, pl.name AS plan_name
       FROM subscription_payments p JOIN subscriptions s ON s.id=p.subscription_id JOIN plans pl ON pl.id=p.plan_id
      WHERE p.id=$1 AND p.status='paid'`, [req.params.id])).rows[0]);
  if (!row) throw notFound('Invoice not found');

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${row.invoice_number}.pdf"`);
  const doc = new PDFDocument({ size: 'A4', margin: 50 });
  doc.pipe(res);
  doc.fontSize(20).text('AI SUPER CRM', { continued: false });
  doc.fontSize(10).fillColor('#555').text('Subscription invoice').moveDown();
  doc.fillColor('#000').fontSize(11)
    .text(`Invoice number: ${row.invoice_number}`).text(`Invoice date: ${dateIN(row.paid_at)}`)
    .text(`Payment reference: ${row.razorpay_payment_id ?? '—'}`).moveDown();
  doc.fontSize(12).text('Billed to').fontSize(11)
    .text(row.billing_name ?? req.auth!.business).text(row.billing_email ?? '').text(row.billing_address ?? '');
  if (row.billing_gstin) doc.text(`GSTIN: ${row.billing_gstin}`);
  doc.moveDown().fontSize(12).text('Details');
  doc.fontSize(11).text(`${row.plan_name}`).text(`Service period: ${dateIN(row.period_start)} – ${dateIN(row.period_end)}`)
    .moveDown().fontSize(13).text(`Amount paid: ${inr(row.amount_paise)}`).moveDown()
    .fontSize(9).fillColor('#666').text('This is a computer-generated invoice. Taxes, if applicable, are included in the amount shown.');
  doc.end();
});
