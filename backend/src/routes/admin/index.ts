import { Router } from 'express';
import { z } from 'zod';
import { withSystem, sys } from '../../db.js';
import { CATEGORIES } from '../../domain/professions.js';
import { authenticateAdmin, clearAdminCookie, setAdminCookie } from '../../middleware/auth.js';
import { loginLimiter } from '../../middleware/security.js';
import { audit } from '../../services/audit.js';
import { sendTemplate } from '../../services/email.js';
import { provisionTenant } from '../../services/provisioning.js';
import { resolveAccess, statusAfterReactivation } from '../../services/subscription.js';
import { ApiError, conflict, notFound, parse } from '../../utils/errors.js';
import { hashPassword, verifyPassword } from '../../utils/crypto.js';
import { razorpayConfigured, smtpConfigured, config } from '../../config.js';

export const adminRouter = Router();

// ---------------------------------------------------------------- auth (separate cookie, secret, table)
adminRouter.post('/auth/login', loginLimiter, async (req, res) => {
  const { email, password } = parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128) }), req.body);
  const { rows } = await sys.query('SELECT * FROM super_admins WHERE lower(email)=$1', [email]);
  const a = rows[0];
  const bad = new ApiError(401, 'invalid_credentials', 'Incorrect email or password');
  if (!a || !a.is_active) { await verifyPassword(password, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid.'); throw bad; }
  if (a.locked_until && new Date(a.locked_until) > new Date()) throw new ApiError(429, 'account_locked', 'Too many failed attempts. Try again later.');
  if (!(await verifyPassword(password, a.password_hash))) {
    await sys.query(`UPDATE super_admins SET failed_login_count=failed_login_count+1,
      locked_until = CASE WHEN failed_login_count+1 >= 5 THEN now() + interval '15 minutes' END WHERE id=$1`, [a.id]);
    throw bad;
  }
  await withSystem(async (c) => {
    await c.query('UPDATE super_admins SET failed_login_count=0, locked_until=NULL, last_login_at=now() WHERE id=$1', [a.id]);
    await audit(c, { actorType: 'super_admin', actorId: a.id, actorLabel: a.email, action: 'admin.login', ip: req.ip });
  });
  setAdminCookie(res, a.id);
  res.json({ admin: { id: a.id, email: a.email, name: a.name } });
});
adminRouter.post('/auth/logout', (_req, res) => { clearAdminCookie(res); res.json({ ok: true }); });

adminRouter.use(authenticateAdmin);
adminRouter.get('/auth/me', (req, res) => { res.json({ admin: { id: req.admin!.adminId, email: req.admin!.email, name: req.admin!.name } }); });

const actor = (req: any) => ({ actorType: 'super_admin' as const, actorId: req.admin.adminId, actorLabel: req.admin.email, ip: req.ip });
const pageParams = (q: any) => {
  const page = Math.max(1, Number(q.page) || 1); const size = Math.min(100, Math.max(1, Number(q.pageSize) || 25));
  return { page, size, offset: (page - 1) * size };
};

// ---------------------------------------------------------------- dashboard
adminRouter.get('/dashboard', async (_req, res) => {
  const q = (text: string) => sys.query(text).then((r) => r.rows);
  const [totals, mrr, byCat, regs, renewals, failed] = await Promise.all([
    q(`SELECT
         count(*) FILTER (WHERE t.deleted_at IS NULL)::int AS businesses,
         count(*) FILTER (WHERE t.deleted_at IS NULL AND s.status='active' AND s.current_period_end > now())::int AS active,
         count(*) FILTER (WHERE t.deleted_at IS NULL AND s.status='trial' AND s.trial_end > now())::int AS trial,
         count(*) FILTER (WHERE t.deleted_at IS NULL AND ((s.status='trial' AND (s.trial_end IS NULL OR s.trial_end <= now() ) AND t.status <> 'pending_verification')
                                                       OR (s.status='active' AND s.current_period_end <= now()) OR s.status IN ('expired','payment_pending')))::int AS expired,
         count(*) FILTER (WHERE t.deleted_at IS NULL AND s.status='cancelled')::int AS cancelled,
         count(*) FILTER (WHERE t.deleted_at IS NULL AND (s.status='suspended' OR t.status='suspended'))::int AS suspended,
         count(*) FILTER (WHERE t.deleted_at IS NULL AND t.status='pending_verification')::int AS pending_verification
       FROM tenants t JOIN subscriptions s ON s.tenant_id=t.id`),
    q(`SELECT COALESCE(sum(p.price_paise::numeric / p.period_months),0)::bigint AS mrr_paise
         FROM subscriptions s JOIN plans p ON p.id=s.plan_id JOIN tenants t ON t.id=s.tenant_id
        WHERE t.deleted_at IS NULL AND s.status='active' AND s.current_period_end > now()`),
    q(`SELECT category, count(*)::int AS n FROM tenants WHERE deleted_at IS NULL GROUP BY category`),
    q(`SELECT count(*)::int AS n FROM tenants WHERE created_at > now() - interval '30 days' AND deleted_at IS NULL`),
    q(`SELECT count(*)::int AS n FROM subscription_payments WHERE status='paid' AND kind='renewal' AND paid_at > now() - interval '30 days'`),
    q(`SELECT count(*)::int AS n FROM subscription_payments WHERE status='failed' AND created_at > now() - interval '30 days'`),
  ]);
  const byCategory = Object.fromEntries(CATEGORIES.map((c) => [c, byCat.find((r: any) => r.category === c)?.n ?? 0]));
  const mrrPaise = Number(mrr[0].mrr_paise);
  res.json({ ...totals[0], mrrPaise, arrPaise: mrrPaise * 12, newRegistrations: regs[0].n, renewals: renewals[0].n, failedPayments: failed[0].n, byCategory });
});

// ---------------------------------------------------------------- businesses
adminRouter.get('/businesses', async (req, res) => {
  const { size, offset, page } = pageParams(req.query);
  const where: string[] = []; const args: unknown[] = [];
  const view = String(req.query.view ?? 'live');
  where.push(view === 'deleted' ? 't.deleted_at IS NOT NULL' : 't.deleted_at IS NULL');
  if (req.query.category && (CATEGORIES as readonly string[]).includes(String(req.query.category))) { args.push(req.query.category); where.push(`t.category=$${args.length}`); }
  if (req.query.status) { args.push(req.query.status); where.push(`s.status=$${args.length}`); }
  if (req.query.search) { args.push(`%${String(req.query.search).slice(0, 100)}%`); where.push(`(t.name ILIKE $${args.length} OR o.email ILIKE $${args.length} OR o.full_name ILIKE $${args.length})`); }
  const W = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const base = `FROM tenants t JOIN subscriptions s ON s.tenant_id=t.id
                LEFT JOIN users o ON o.tenant_id=t.id AND o.is_owner AND o.deleted_at IS NULL
                LEFT JOIN business_profiles bp ON bp.tenant_id=t.id ${W}`;
  const total = (await sys.query(`SELECT count(*)::int AS n ${base}`, args)).rows[0].n;
  const rows = (await sys.query(
    `SELECT t.id, t.name, t.category, t.status AS tenant_status, t.created_at, t.deleted_at, t.created_by,
            o.full_name AS owner_name, o.email AS owner_email, o.mobile AS owner_mobile, bp.city, bp.state,
            s.status AS sub_status, s.trial_start, s.trial_end, s.current_period_end, s.last_payment_at
       ${base} ORDER BY t.created_at DESC LIMIT ${size} OFFSET ${offset}`, args)).rows;
  res.json({ page, pageSize: size, total, businesses: rows.map((r) => ({ ...r,
    effectiveStatus: resolveAccess({ status: r.sub_status, trial_start: r.trial_start, trial_end: r.trial_end, current_period_start: null, current_period_end: r.current_period_end }).effective })) });
});

adminRouter.get('/businesses/:id', async (req, res) => {
  const t = (await sys.query(
    `SELECT t.*, bp.*, s.status AS sub_status, s.trial_start, s.trial_end, s.current_period_start, s.current_period_end, s.last_payment_at, s.cancelled_at
       FROM tenants t JOIN business_profiles bp ON bp.tenant_id=t.id JOIN subscriptions s ON s.tenant_id=t.id WHERE t.id=$1`, [req.params.id])).rows[0];
  if (!t) throw notFound('Business not found');
  const users = (await sys.query(`SELECT u.id, u.email, u.full_name, u.mobile, u.is_owner, u.status, u.last_login_at, r.name AS role FROM users u JOIN roles r ON r.id=u.role_id WHERE u.tenant_id=$1 AND u.deleted_at IS NULL ORDER BY u.is_owner DESC, u.created_at`, [req.params.id])).rows;
  const payments = (await sys.query(`SELECT id, amount_paise, status, invoice_number, paid_at, created_at FROM subscription_payments WHERE tenant_id=$1 AND status <> 'created' ORDER BY created_at DESC LIMIT 20`, [req.params.id])).rows;
  res.json({ business: t, users, payments });
});

adminRouter.post('/businesses', async (req, res) => {
  const d = parse(z.object({
    fullName: z.string().trim().min(2).max(100), businessName: z.string().trim().min(2).max(150),
    email: z.string().trim().toLowerCase().email(), mobile: z.string().trim().regex(/^\+?[0-9]{10,15}$/),
    password: z.string().min(8).max(128).regex(/[A-Za-z]/).regex(/[0-9]/), category: z.enum(CATEGORIES),
    city: z.string().trim().max(100).optional(), state: z.string().trim().max(100).optional(), country: z.string().trim().max(100).optional(),
  }), req.body);
  const out = await provisionTenant({ ...d, passwordHash: await hashPassword(d.password), createdBy: 'super_admin', preVerified: true, goals: ['Complete Business Management'] }, req.ip, req.admin!.adminId);
  res.status(201).json({ id: out.tenantId });
});

const guardTenant = async (c: any, id: string) => {
  const { rows } = await c.query('SELECT t.*, s.id AS sub_id FROM tenants t JOIN subscriptions s ON s.tenant_id=t.id WHERE t.id=$1 FOR UPDATE OF t', [id]);
  if (!rows[0]) throw notFound('Business not found');
  return rows[0];
};

adminRouter.post('/businesses/:id/suspend', async (req, res) => {
  const { reason } = parse(z.object({ reason: z.string().trim().max(300).optional() }), req.body ?? {});
  await withSystem(async (c) => {
    const t = await guardTenant(c, req.params.id as string);
    if (t.deleted_at) throw conflict('Restore this account before changing its status');
    await c.query(`UPDATE tenants SET status='suspended' WHERE id=$1`, [t.id]);
    await c.query(`UPDATE subscriptions SET status='suspended' WHERE tenant_id=$1`, [t.id]);
    await audit(c, { ...actor(req), tenantId: t.id, action: 'tenant.suspended', entityType: 'tenant', entityId: t.id, meta: { reason } });
  });
  res.json({ ok: true });
});

adminRouter.post('/businesses/:id/activate', async (req, res) => {
  await withSystem(async (c) => {
    const t = await guardTenant(c, req.params.id as string);
    if (t.deleted_at) throw conflict('Restore this account before activating it');
    const s = (await c.query('SELECT * FROM subscriptions WHERE tenant_id=$1 FOR UPDATE', [t.id])).rows[0];
    const next = s.status === 'suspended' ? statusAfterReactivation(s) : s.status;
    await c.query(`UPDATE tenants SET status='active' WHERE id=$1`, [t.id]);
    await c.query(`UPDATE subscriptions SET status=$2 WHERE tenant_id=$1`, [t.id, next]);
    // Support ability to manually verify a stuck owner account.
    await c.query(`UPDATE users SET email_verified_at=COALESCE(email_verified_at, now()) WHERE tenant_id=$1 AND is_owner`, [t.id]);
    if (!s.trial_start) await c.query(`UPDATE subscriptions SET trial_start=now(), trial_end=now() + make_interval(days => (SELECT trial_days FROM plans WHERE id=plan_id)), status='trial' WHERE tenant_id=$1`, [t.id]);
    await audit(c, { ...actor(req), tenantId: t.id, action: 'tenant.activated', entityType: 'tenant', entityId: t.id });
  });
  res.json({ ok: true });
});

adminRouter.post('/businesses/:id/extend-trial', async (req, res) => {
  const { days } = parse(z.object({ days: z.coerce.number().int().min(1).max(365) }), req.body);
  const out = await withSystem(async (c) => {
    const t = await guardTenant(c, req.params.id as string);
    const s = (await c.query('SELECT * FROM subscriptions WHERE tenant_id=$1 FOR UPDATE', [t.id])).rows[0];
    if (s.status === 'suspended') throw conflict('Activate the account before extending the trial');
    if (s.status === 'active' && s.current_period_end && new Date(s.current_period_end) > new Date()) throw conflict('This business has an active paid subscription');
    const r = await c.query(
      `UPDATE subscriptions SET status='trial', trial_start=COALESCE(trial_start, now()),
         trial_end = GREATEST(COALESCE(trial_end, now()), now()) + make_interval(days => $2), cancelled_at=NULL
       WHERE tenant_id=$1 RETURNING trial_end`, [t.id, days]);
    await audit(c, { ...actor(req), tenantId: t.id, action: 'subscription.trial_extended', entityType: 'tenant', entityId: t.id, meta: { days } });
    return r.rows[0].trial_end as Date;
  });
  res.json({ trialEnd: out });
});

adminRouter.delete('/businesses/:id', async (req, res) => {
  const { confirmName } = parse(z.object({ confirmName: z.string() }), req.body ?? {});
  await withSystem(async (c) => {
    const t = await guardTenant(c, req.params.id as string);
    if (t.deleted_at) throw conflict('Already deleted');
    if (confirmName !== t.name) throw new ApiError(400, 'confirmation_mismatch', 'Type the exact business name to confirm deletion');
    await c.query("UPDATE tenants SET deleted_at=now(), deleted_by='admin' WHERE id=$1", [t.id]);
    await audit(c, { ...actor(req), tenantId: t.id, action: 'tenant.deleted', entityType: 'tenant', entityId: t.id, meta: { name: t.name, purgeAfterDays: config.ACCOUNT_RETENTION_DAYS } });
  });
  res.json({ ok: true, purgeAfterDays: config.ACCOUNT_RETENTION_DAYS });
});

adminRouter.post('/businesses/:id/restore', async (req, res) => {
  await withSystem(async (c) => {
    const t = await guardTenant(c, req.params.id as string);
    if (!t.deleted_at) throw conflict('This account is not deleted');
    await c.query('UPDATE tenants SET deleted_at=NULL, deleted_by=NULL WHERE id=$1', [t.id]);
    await audit(c, { ...actor(req), tenantId: t.id, action: 'tenant.restored', entityType: 'tenant', entityId: t.id });
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- plans & payments
adminRouter.get('/plans', async (_req, res) => {
  const { rows } = await sys.query(`SELECT p.*, (SELECT count(*)::int FROM subscriptions s WHERE s.plan_id=p.id) AS subscribers FROM plans p ORDER BY created_at`);
  res.json({ plans: rows });
});
adminRouter.patch('/plans/:id', async (req, res) => {
  const d = parse(z.object({
    name: z.string().trim().min(2).max(120).optional(),
    pricePaise: z.coerce.number().int().min(0).max(100_000_00).optional(),
    trialDays: z.coerce.number().int().min(0).max(365).optional(),
    isActive: z.boolean().optional(),
  }), req.body);
  await withSystem(async (c) => {
    const before = (await c.query('SELECT * FROM plans WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
    if (!before) throw notFound('Plan not found');
    await c.query(`UPDATE plans SET name=COALESCE($2,name), price_paise=COALESCE($3,price_paise), trial_days=COALESCE($4,trial_days), is_active=COALESCE($5,is_active) WHERE id=$1`,
      [before.id, d.name ?? null, d.pricePaise ?? null, d.trialDays ?? null, d.isActive ?? null]);
    await audit(c, { ...actor(req), action: 'plan.updated', entityType: 'plan', entityId: before.id,
      meta: { before: { price_paise: before.price_paise, trial_days: before.trial_days, is_active: before.is_active }, after: d } });
  });
  res.json({ ok: true });
});

adminRouter.get('/payments', async (req, res) => {
  const { size, offset, page } = pageParams(req.query);
  const args: unknown[] = []; const where: string[] = [`p.status <> 'created'`];
  if (req.query.status) { args.push(req.query.status); where.push(`p.status=$${args.length}`); }
  const W = `WHERE ${where.join(' AND ')}`;
  const total = (await sys.query(`SELECT count(*)::int AS n FROM subscription_payments p ${W}`, args)).rows[0].n;
  const rows = (await sys.query(
    `SELECT p.id, p.amount_paise, p.status, p.method, p.kind, p.invoice_number, p.failure_reason, p.paid_at, p.period_end, p.created_at, t.id AS tenant_id, t.name AS business
       FROM subscription_payments p JOIN tenants t ON t.id=p.tenant_id ${W} ORDER BY p.created_at DESC LIMIT ${size} OFFSET ${offset}`, args)).rows;
  res.json({ page, pageSize: size, total, payments: rows });
});

// ---------------------------------------------------------------- users
adminRouter.get('/users', async (req, res) => {
  const { size, offset, page } = pageParams(req.query);
  const args: unknown[] = []; const where: string[] = ['u.deleted_at IS NULL'];
  if (req.query.type === 'owners') where.push('u.is_owner'); else if (req.query.type === 'staff') where.push('NOT u.is_owner');
  if (req.query.search) { args.push(`%${String(req.query.search).slice(0, 100)}%`); where.push(`(u.email ILIKE $${args.length} OR u.full_name ILIKE $${args.length})`); }
  const W = `WHERE ${where.join(' AND ')}`;
  const total = (await sys.query(`SELECT count(*)::int AS n FROM users u ${W}`, args)).rows[0].n;
  const rows = (await sys.query(
    `SELECT u.id, u.email, u.full_name, u.mobile, u.is_owner, u.status, u.last_login_at, u.created_at, r.name AS role, t.id AS tenant_id, t.name AS business
       FROM users u JOIN roles r ON r.id=u.role_id JOIN tenants t ON t.id=u.tenant_id ${W} ORDER BY u.created_at DESC LIMIT ${size} OFFSET ${offset}`, args)).rows;
  res.json({ page, pageSize: size, total, users: rows });
});
adminRouter.patch('/users/:id/status', async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['active', 'deactivated', 'suspended']) }), req.body);
  await withSystem(async (c) => {
    const u = (await c.query('SELECT id, tenant_id FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [req.params.id])).rows[0];
    if (!u) throw notFound('User not found');
    await c.query('UPDATE users SET status=$2 WHERE id=$1', [u.id, status]);
    await audit(c, { ...actor(req), tenantId: u.tenant_id, action: 'user.status_changed', entityType: 'user', entityId: u.id, meta: { status } });
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- support
adminRouter.get('/support/tickets', async (req, res) => {
  const { size, offset, page } = pageParams(req.query);
  const args: unknown[] = []; const where: string[] = [];
  if (req.query.status) { args.push(req.query.status); where.push(`st.status=$${args.length}`); }
  const W = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await sys.query(`SELECT count(*)::int AS n FROM support_tickets st ${W}`, args)).rows[0].n;
  const rows = (await sys.query(
    `SELECT st.id, st.subject, st.status, st.priority, st.created_at, st.updated_at, st.assigned_admin_id, t.name AS business, u.full_name AS created_by_name, a.name AS assigned_to
       FROM support_tickets st JOIN tenants t ON t.id=st.tenant_id LEFT JOIN users u ON u.id=st.created_by LEFT JOIN super_admins a ON a.id=st.assigned_admin_id
       ${W} ORDER BY st.created_at DESC LIMIT ${size} OFFSET ${offset}`, args)).rows;
  res.json({ page, pageSize: size, total, tickets: rows });
});
adminRouter.get('/support/tickets/:id', async (req, res) => {
  const t = (await sys.query(`SELECT st.*, t.name AS business FROM support_tickets st JOIN tenants t ON t.id=st.tenant_id WHERE st.id=$1`, [req.params.id])).rows[0];
  if (!t) throw notFound('Ticket not found');
  const replies = (await sys.query('SELECT id, author_type, author_name, body, created_at FROM support_ticket_replies WHERE ticket_id=$1 ORDER BY created_at', [t.id])).rows;
  res.json({ ticket: t, replies });
});
adminRouter.post('/support/tickets/:id/replies', async (req, res) => {
  const { body } = parse(z.object({ body: z.string().trim().min(1).max(5000) }), req.body);
  const info = await withSystem(async (c) => {
    const t = (await c.query(`SELECT st.id, st.tenant_id, st.subject, u.email, u.full_name FROM support_tickets st LEFT JOIN users u ON u.id=st.created_by WHERE st.id=$1 FOR UPDATE OF st`, [req.params.id])).rows[0];
    if (!t) throw notFound('Ticket not found');
    await c.query(`INSERT INTO support_ticket_replies (ticket_id, tenant_id, author_type, author_id, author_name, body) VALUES ($1,$2,'super_admin',$3,$4,$5)`,
      [t.id, t.tenant_id, req.admin!.adminId, req.admin!.name, body]);
    await c.query(`UPDATE support_tickets SET status='pending', assigned_admin_id=COALESCE(assigned_admin_id,$2) WHERE id=$1`, [t.id, req.admin!.adminId]);
    await audit(c, { ...actor(req), tenantId: t.tenant_id, action: 'support.reply', entityType: 'support_ticket', entityId: t.id });
    return t;
  });
  if (info.email) void sendTemplate('support_ticket_update', info.email, { name: info.full_name, subject: info.subject, message: body }, info.tenant_id);
  res.status(201).json({ ok: true });
});
adminRouter.patch('/support/tickets/:id', async (req, res) => {
  const d = parse(z.object({ status: z.enum(['open', 'pending', 'resolved', 'closed']).optional(), assignToMe: z.boolean().optional(), priority: z.enum(['low', 'normal', 'high', 'urgent']).optional() }), req.body);
  await withSystem(async (c) => {
    const t = (await c.query('SELECT id, tenant_id FROM support_tickets WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
    if (!t) throw notFound('Ticket not found');
    await c.query(`UPDATE support_tickets SET status=COALESCE($2,status), priority=COALESCE($3,priority), assigned_admin_id=CASE WHEN $4 THEN $5::uuid ELSE assigned_admin_id END WHERE id=$1`,
      [t.id, d.status ?? null, d.priority ?? null, d.assignToMe ?? false, req.admin!.adminId]);
    await audit(c, { ...actor(req), tenantId: t.tenant_id, action: 'support.ticket_updated', entityType: 'support_ticket', entityId: t.id, meta: d });
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- system, audit, templates, settings
adminRouter.get('/audit-logs', async (req, res) => {
  const { size, offset, page } = pageParams(req.query);
  const args: unknown[] = []; const where: string[] = [];
  if (req.query.actorType) { args.push(req.query.actorType); where.push(`a.actor_type=$${args.length}`); }
  if (req.query.tenantId) { args.push(req.query.tenantId); where.push(`a.tenant_id=$${args.length}`); }
  const W = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await sys.query(`SELECT count(*)::int AS n FROM audit_logs a ${W}`, args)).rows[0].n;
  const rows = (await sys.query(`SELECT a.id, a.actor_type, a.actor_label, a.action, a.entity_type, a.entity_id, a.meta, a.ip, a.created_at, t.name AS business
    FROM audit_logs a LEFT JOIN tenants t ON t.id=a.tenant_id ${W} ORDER BY a.id DESC LIMIT ${size} OFFSET ${offset}`, args)).rows;
  res.json({ page, pageSize: size, total, logs: rows });
});

adminRouter.get('/system/health', async (_req, res) => {
  const t0 = Date.now();
  await sys.query('SELECT 1');
  const dbMs = Date.now() - t0;
  const [size, counts, emails, errors] = await Promise.all([
    sys.query(`SELECT pg_database_size(current_database())::bigint AS bytes`),
    sys.query(`SELECT (SELECT count(*) FROM tenants)::int AS tenants, (SELECT count(*) FROM users)::int AS users, (SELECT count(*) FROM audit_logs)::int AS audit_logs`),
    sys.query(`SELECT status, count(*)::int AS n FROM email_logs WHERE created_at > now() - interval '24 hours' GROUP BY status`),
    sys.query(`SELECT id, method, path, message, created_at FROM api_error_logs ORDER BY id DESC LIMIT 20`),
  ]);
  let redis: 'up' | 'down' | 'not_configured' = 'not_configured';
  if (config.REDIS_URL) {
    try { const { Redis } = await import('ioredis'); const r = new Redis(config.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 1500 }); await r.connect(); await r.ping(); r.disconnect(); redis = 'up'; } catch { redis = 'down'; }
  }
  res.json({
    database: { status: 'up', latencyMs: dbMs, sizeBytes: Number(size.rows[0].bytes) }, redis,
    integrations: { razorpay: razorpayConfigured() ? 'configured' : 'awaiting_configuration', smtp: smtpConfigured() ? 'configured' : 'awaiting_configuration',
      razorpayWebhook: config.RAZORPAY_WEBHOOK_SECRET ? 'configured' : 'awaiting_configuration' },
    counts: counts.rows[0], emailsLast24h: emails.rows, recentErrors: errors.rows, uptimeSeconds: Math.round(process.uptime()),
  });
});

adminRouter.get('/email-templates', async (_req, res) => { res.json({ templates: (await sys.query('SELECT key,name,subject,body_html,updated_at FROM email_templates ORDER BY key')).rows }); });
adminRouter.put('/email-templates/:key', async (req, res) => {
  const d = parse(z.object({ subject: z.string().trim().min(1).max(250), bodyHtml: z.string().trim().min(1).max(20000) }), req.body);
  await withSystem(async (c) => {
    const r = await c.query('UPDATE email_templates SET subject=$2, body_html=$3, updated_at=now() WHERE key=$1', [req.params.key, d.subject, d.bodyHtml]);
    if (!r.rowCount) throw notFound('Template not found');
    await audit(c, { ...actor(req), action: 'email_template.updated', entityType: 'email_template', entityId: String(req.params.key) });
  });
  res.json({ ok: true });
});

adminRouter.get('/settings', async (_req, res) => {
  const { rows } = await sys.query(`SELECT value FROM app_settings WHERE key='super_admin_notify_email'`);
  res.json({ superAdminNotifyEmail: rows[0]?.value ?? '' });
});
adminRouter.put('/settings', async (req, res) => {
  const d = parse(z.object({ superAdminNotifyEmail: z.string().trim().email().or(z.literal('')) }), req.body);
  await withSystem(async (c) => {
    await c.query(`INSERT INTO app_settings (key,value) VALUES ('super_admin_notify_email',$1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(d.superAdminNotifyEmail)]);
    await audit(c, { ...actor(req), action: 'settings.updated', meta: { key: 'super_admin_notify_email' } });
  });
  res.json({ ok: true });
});

