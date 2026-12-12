import { Router } from 'express';
import { z } from 'zod';
import { withTenant } from '../db.js';
import { CATEGORY_INFO, WIDGETS } from '../domain/professions.js';
import { dashboardMetrics, INR_METRICS, TITLE_METRIC } from '../services/metrics.js';
import { authenticate, requireActiveSubscription, requirePermission } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { ApiError, notFound, parse } from '../utils/errors.js';

export const tenantRouter = Router();
tenantRouter.use(authenticate);

const optText = (n = 200) => z.string().trim().max(n).nullish().transform((v) => v || null);

// ---------------------------------------------------------------- dashboard (paid functionality => gated)
tenantRouter.get('/dashboard', requireActiveSubscription, requirePermission('dashboard.view'), async (req, res) => {
  const a = req.auth!;
  const data = await withTenant(a.tenantId, async (c) => {
    const team = await c.query(`SELECT count(*)::int AS n FROM users WHERE deleted_at IS NULL AND status='active'`);
    const branches = await c.query(`SELECT count(*)::int AS n FROM branches WHERE deleted_at IS NULL`);
    const profile = (await c.query('SELECT * FROM business_profiles')).rows[0];
    return { team: team.rows[0].n, branches: branches.rows[0].n, profile, metrics: await dashboardMetrics(c) };
  });
  const p = data.profile;
  const checklist = [
    { key: 'email', label: 'Verify your email', done: true },
    { key: 'profile', label: 'Complete business profile (address and city)', done: Boolean(p.address && p.city) },
    { key: 'onboarding', label: 'Finish guided onboarding', done: Boolean(p.onboarding_completed_at) },
    { key: 'subscription', label: 'Subscribe before your trial ends', done: a.subscription.status === 'active' },
  ];
  res.json({
    category: a.category, categoryLabel: CATEGORY_INFO[a.category].label,
    stats: { teamMembers: data.team, branches: data.branches, trialDaysLeft: a.subscription.remainingDays },
    goals: p.manage_goals,
    widgets: WIDGETS[a.category].map((w) => { const k = TITLE_METRIC[w.title]; return { title: w.title, value: k ? data.metrics[k] ?? null : null, unit: k && INR_METRICS.has(k) ? 'inr' : null }; }), checklist,
  });
});

// ---------------------------------------------------------------- onboarding & settings
tenantRouter.post('/onboarding/complete', async (req, res) => {
  await withTenant(req.auth!.tenantId, async (c) => {
    await c.query(`UPDATE business_profiles SET onboarding_completed_at = COALESCE(onboarding_completed_at, now())`);
    await audit(c, { tenantId: req.auth!.tenantId, actorType: 'user', actorId: req.auth!.userId, action: 'onboarding.completed', ip: req.ip });
  });
  res.json({ ok: true });
});

tenantRouter.get('/settings/business', requirePermission('settings.view'), async (req, res) => {
  const out = await withTenant(req.auth!.tenantId, async (c) => {
    const t = (await c.query('SELECT id, name, category FROM tenants')).rows[0];
    const p = (await c.query('SELECT * FROM business_profiles')).rows[0];
    return { name: t.name, category: t.category, profile: p };
  });
  res.json(out);
});

const gstin = z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid 15-character GSTIN')
  .nullish().or(z.literal('').transform(() => null));

tenantRouter.put('/settings/business', requirePermission('settings.manage'), async (req, res) => {
  const d = parse(z.object({
    name: z.string().trim().min(2).max(150),
    address: optText(300), city: optText(100), state: optText(100), country: optText(100),
    website: optText(), instagram: optText(), facebook: optText(),
    gstin, currency: z.enum(['INR', 'USD', 'AED', 'GBP', 'EUR', 'SGD']).default('INR'),
    invoicePrefix: z.string().trim().regex(/^[A-Za-z0-9-]{1,10}$/, 'Up to 10 letters, numbers or dashes').default('INV'),
    loyaltyPointsPer100: z.number().int().min(0).max(100).default(1), defaultTaxBps: z.number().int().min(0).max(10000).default(0),
  }), req.body);
  await withTenant(req.auth!.tenantId, async (c) => {
    await c.query('UPDATE tenants SET name=$1', [d.name]);
    await c.query(
      `UPDATE business_profiles SET address=$1, city=$2, state=$3, country=$4, website=$5, instagram=$6, facebook=$7,
         gstin=$8, currency=$9, invoice_prefix=$10, loyalty_points_per_100=$11, default_tax_bps=$12`,
      [d.address, d.city, d.state, d.country, d.website, d.instagram, d.facebook, d.gstin ?? null, d.currency, d.invoicePrefix, d.loyaltyPointsPer100, d.defaultTaxBps]);
    await audit(c, { tenantId: req.auth!.tenantId, actorType: 'user', actorId: req.auth!.userId, action: 'settings.business_updated', ip: req.ip });
  });
  res.json({ ok: true });
});

tenantRouter.put('/settings/profile', async (req, res) => {
  const d = parse(z.object({
    fullName: z.string().trim().min(2).max(100),
    mobile: z.string().trim().regex(/^\+?[0-9]{10,15}$/, 'Enter a valid mobile number'),
  }), req.body);
  await withTenant(req.auth!.tenantId, async (c) => {
    await c.query('UPDATE users SET full_name=$2, mobile=$3 WHERE id=$1', [req.auth!.userId, d.fullName, d.mobile]);
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- support tickets (reachable even when trial has lapsed)
tenantRouter.get('/support/tickets', async (req, res) => {
  const rows = await withTenant(req.auth!.tenantId, async (c) =>
    (await c.query(`SELECT id, subject, status, priority, created_at, updated_at FROM support_tickets ORDER BY created_at DESC LIMIT 100`)).rows);
  res.json({ tickets: rows });
});

tenantRouter.post('/support/tickets', async (req, res) => {
  const d = parse(z.object({ subject: z.string().trim().min(3).max(200), body: z.string().trim().min(5).max(5000),
    priority: z.enum(['low', 'normal', 'high']).default('normal') }), req.body);
  const id = await withTenant(req.auth!.tenantId, async (c) => {
    const { rows } = await c.query(`INSERT INTO support_tickets (tenant_id, created_by, subject, body, priority) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [req.auth!.tenantId, req.auth!.userId, d.subject, d.body, d.priority]);
    await audit(c, { tenantId: req.auth!.tenantId, actorType: 'user', actorId: req.auth!.userId, action: 'support.ticket_created', entityType: 'support_ticket', entityId: rows[0].id });
    return rows[0].id as string;
  });
  res.status(201).json({ id });
});

tenantRouter.get('/support/tickets/:id', async (req, res) => {
  const out = await withTenant(req.auth!.tenantId, async (c) => {
    const t = (await c.query('SELECT * FROM support_tickets WHERE id=$1', [req.params.id])).rows[0];
    if (!t) return null;
    const replies = (await c.query('SELECT id, author_type, author_name, body, created_at FROM support_ticket_replies WHERE ticket_id=$1 ORDER BY created_at', [t.id])).rows;
    return { ticket: t, replies };
  });
  if (!out) throw notFound('Ticket not found');
  res.json(out);
});

tenantRouter.post('/support/tickets/:id/replies', async (req, res) => {
  const { body } = parse(z.object({ body: z.string().trim().min(1).max(5000) }), req.body);
  await withTenant(req.auth!.tenantId, async (c) => {
    const t = (await c.query('SELECT id, status FROM support_tickets WHERE id=$1', [req.params.id])).rows[0];
    if (!t) throw notFound('Ticket not found');
    if (t.status === 'closed') throw new ApiError(409, 'ticket_closed', 'This ticket is closed. Please open a new one.');
    await c.query(`INSERT INTO support_ticket_replies (ticket_id, tenant_id, author_type, author_id, author_name, body) VALUES ($1,$2,'user',$3,$4,$5)`,
      [t.id, req.auth!.tenantId, req.auth!.userId, req.auth!.fullName, body]);
    await c.query(`UPDATE support_tickets SET status='open' WHERE id=$1`, [t.id]);
  });
  res.status(201).json({ ok: true });
});

