import { Router } from 'express';
import { z } from 'zod';
import { config, isProd } from '../config.js';
import { sys, withSystem } from '../db.js';
import { CATEGORIES, CATEGORY_INFO, GOALS, modulesFor, PROFILES, WIDGETS, type Category } from '../domain/professions.js';
import { authenticate, clearUserCookie, setUserCookie } from '../middleware/auth.js';
import { loginLimiter, registerLimiter, sensitiveLimiter } from '../middleware/security.js';
import { audit } from '../services/audit.js';
import { sendTemplate, superAdminNotifyEmail } from '../services/email.js';
import { provisionTenant } from '../services/provisioning.js';
import { activateTrial, resolveAccess } from '../services/subscription.js';
import { ApiError, parse } from '../utils/errors.js';
import { hashPassword, randomToken, sha256, verifyPassword } from '../utils/crypto.js';
import { dateIN } from '../utils/format.js';

export const authRouter = Router();

const password = z.string().min(8, 'Use at least 8 characters').max(128)
  .regex(/[A-Za-z]/, 'Include at least one letter').regex(/[0-9]/, 'Include at least one number');
const mobile = z.string().trim().regex(/^\+?[0-9]{10,15}$/, 'Enter a valid mobile number');
const optUrl = z.string().trim().max(200).optional().or(z.literal('').transform(() => undefined));
const optText = (n = 200) => z.string().trim().max(n).optional().or(z.literal('').transform(() => undefined));

const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  businessName: z.string().trim().min(2).max(150),
  email: z.string().trim().toLowerCase().email().max(200),
  mobile, password, confirmPassword: z.string(),
  category: z.enum(CATEGORIES),
  address: z.string().trim().min(3).max(300), city: z.string().trim().min(2).max(100),
  state: z.string().trim().min(2).max(100), country: z.string().trim().min(2).max(100),
  employeeCount: z.coerce.number().int().min(0).max(100000).optional(),
  branchCount: z.coerce.number().int().min(1).max(1000).optional(),
  website: optUrl, instagram: optText(), facebook: optText(),
  goals: z.array(z.enum(GOALS)).min(1, 'Select at least one'),
  edition: z.enum(['cloud', 'offline']).default('cloud'),
  planCode: z.string().max(40).optional(),
}).refine((d) => d.password === d.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match' });

authRouter.get('/categories', async (_req, res) => {
  const plans = (await sys.query(`SELECT code, name, edition, tier, price_paise, list_price_paise, period_months, trial_days, max_users, max_professionals, ai_enabled, integrations_enabled, features FROM plans WHERE is_active ORDER BY CASE tier WHEN 'offline' THEN 0 WHEN 'basic' THEN 1 ELSE 2 END, period_months`)).rows;
  res.json({ categories: CATEGORIES.map((k) => ({ key: k, ...CATEGORY_INFO[k] })), goals: GOALS, plans });
});

const customSchema = z.object({
  name: z.string().trim().min(2).max(120), email: z.string().trim().toLowerCase().email().max(200), phone: z.string().trim().max(30).optional().transform((v) => v || null),
  business: z.string().trim().max(160).optional().transform((v) => v || null), usersNeeded: z.coerce.number().int().min(1).max(100000).optional(),
  requirements: z.string().trim().min(10, 'Tell us a little about what you need').max(3000),
});
/** "Custom pack" enquiry from the pricing page. Always saved; also emailed to the sales inbox when SMTP is configured. */
authRouter.post('/custom-request', registerLimiter, async (req, res) => {
  const d = parse(customSchema, req.body);
  const { rows } = await sys.query(`INSERT INTO custom_requests (name,email,phone,business,users_needed,requirements) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [d.name, d.email, d.phone, d.business, d.usersNeeded ?? null, d.requirements]);
  const r = await sendTemplate('custom_request', config.SALES_EMAIL, { name: d.name, email: d.email, phone: d.phone ?? '-', business: d.business ?? '-', users: d.usersNeeded ?? '-', requirements: d.requirements });
  if (r.status === 'sent') await sys.query('UPDATE custom_requests SET emailed=true WHERE id=$1', [rows[0].id]);
  res.status(201).json({ ok: true, emailed: r.status === 'sent' });
});

async function issueToken(userId: string, purpose: 'verify_email' | 'reset_password', ttlMs: number) {
  const token = randomToken();
  await sys.query(`UPDATE auth_tokens SET used_at=now() WHERE user_id=$1 AND purpose=$2 AND used_at IS NULL`, [userId, purpose]);
  await sys.query(`INSERT INTO auth_tokens (user_id,purpose,token_hash,expires_at) VALUES ($1,$2,$3,now() + make_interval(secs => $4))`,
    [userId, purpose, sha256(token), ttlMs / 1000]);
  return token;
}

authRouter.post('/register', registerLimiter, async (req, res) => {
  const d = parse(registerSchema, req.body);
  if (d.planCode) {
    const ok = (await sys.query('SELECT 1 FROM plans WHERE code=$1 AND is_active AND edition=$2', [d.planCode, d.edition])).rows[0];
    if (!ok) throw new ApiError(400, 'invalid_plan', 'That plan is not available for the selected edition.');
  }
  const { tenantId, userId } = await provisionTenant({
    ...d, passwordHash: await hashPassword(d.password), createdBy: 'self',
  }, req.ip);

  const token = await issueToken(userId, 'verify_email', 24 * 3_600_000);
  const link = `${config.APP_URL}/verify-email?token=${token}`;
  const { rows } = await sys.query('SELECT trial_days FROM plans WHERE code=$1', ['professional']);
  void sendTemplate('verify_email', d.email, { name: d.fullName, link, trial_days: rows[0].trial_days }, tenantId);

  const adminEmail = await superAdminNotifyEmail();
  if (adminEmail) void sendTemplate('super_admin_new_registration', adminEmail,
    { business: d.businessName, category: CATEGORY_INFO[d.category].label, name: d.fullName, email: d.email, mobile: d.mobile, city: d.city }, tenantId);

  res.status(201).json({
    message: 'Account created. Check your email to verify your address and start your free trial.',
    email: d.email,
    // Only outside production, so local development works without an SMTP server.
    ...(isProd ? {} : { devVerificationUrl: link }),
  });
});

/** The Offline edition ships the core records; the rest need the cloud (invoicing, staff, integrations, AI). */
const OFFLINE_MODULES = new Set(['dashboard', 'leads', 'customers', 'appointments', 'calendar', 'services', 'settings', 'subscription']);

async function buildMe(userId: string) {
  const { rows } = await sys.query(
    `SELECT u.id, u.email, u.full_name, u.mobile, u.is_owner, r.name AS role_name, r.permissions,
            t.id AS tenant_id, t.name AS business, t.category, t.edition, bp.onboarding_completed_at, bp.currency,
            pl.code AS plan_code, pl.tier, pl.max_users, pl.max_professionals, pl.ai_enabled, pl.integrations_enabled,
            s.status, s.trial_start, s.trial_end, s.current_period_end, s.current_period_start
       FROM users u JOIN roles r ON r.id=u.role_id JOIN tenants t ON t.id=u.tenant_id
       JOIN business_profiles bp ON bp.tenant_id=t.id JOIN subscriptions s ON s.tenant_id=t.id JOIN plans pl ON pl.id=s.plan_id WHERE u.id=$1`, [userId]);
  const r = rows[0];
  const acc = resolveAccess({ status: r.status, trial_start: r.trial_start, trial_end: r.trial_end, current_period_start: r.current_period_start, current_period_end: r.current_period_end });
  const category = r.category as Category;
  return {
    user: { id: r.id, email: r.email, fullName: r.full_name, mobile: r.mobile, isOwner: r.is_owner, role: r.role_name },
    tenant: { id: r.tenant_id, name: r.business, category, edition: r.edition as 'cloud' | 'offline', categoryLabel: CATEGORY_INFO[category].label, currency: r.currency,
      onboardingCompleted: !!r.onboarding_completed_at },
    permissions: r.permissions as string[],
    modules: modulesFor(category, r.permissions).filter((m) => (r.edition !== 'offline' || OFFLINE_MODULES.has(m.key))
      && (r.ai_enabled || m.key !== 'ai_assistant') && (r.integrations_enabled || !['integrations', 'automations'].includes(m.key))),
    plan: { code: r.plan_code, tier: r.tier, maxUsers: r.max_users, maxProfessionals: r.max_professionals, aiEnabled: r.ai_enabled, integrationsEnabled: r.integrations_enabled },
    widgets: WIDGETS[category],
    vocabulary: PROFILES[category].labels,
    subscription: { status: r.status, effectiveStatus: acc.effective, hasAccess: acc.hasAccess, remainingDays: acc.remainingDays,
      trialStart: r.trial_start, trialEnd: r.trial_end, periodEnd: r.current_period_end },
  };
}

authRouter.post('/verify-email', sensitiveLimiter, async (req, res) => {
  const { token } = parse(z.object({ token: z.string().min(20).max(200) }), req.body);
  const result = await withSystem(async (c) => {
    const { rows } = await c.query(
      `SELECT at.id, at.user_id, u.tenant_id, u.email, u.full_name, u.email_verified_at, t.name AS business
         FROM auth_tokens at JOIN users u ON u.id=at.user_id JOIN tenants t ON t.id=u.tenant_id
        WHERE at.token_hash=$1 AND at.purpose='verify_email' AND at.used_at IS NULL AND at.expires_at > now() FOR UPDATE OF at`, [sha256(token)]);
    const t = rows[0];
    if (!t) throw new ApiError(400, 'invalid_token', 'This verification link is invalid or has expired. Request a new one.');
    await c.query('UPDATE auth_tokens SET used_at=now() WHERE id=$1', [t.id]);
    let trial: { trial_end: Date; trialDays: number } | null = null;
    if (!t.email_verified_at) {
      await c.query('UPDATE users SET email_verified_at=now() WHERE id=$1', [t.user_id]);
      await c.query(`UPDATE tenants SET status='active' WHERE id=$1 AND status='pending_verification'`, [t.tenant_id]);
      trial = await activateTrial(c, t.tenant_id);
      await audit(c, { tenantId: t.tenant_id, actorType: 'user', actorId: t.user_id, action: 'user.email_verified', ip: req.ip, meta: { trialDays: trial!.trialDays } });
    }
    return { ...t, trial };
  });
  if (result.trial) {
    const vars = { name: result.full_name, business: result.business, trial_end: dateIN(result.trial.trial_end),
      trial_days: result.trial.trialDays, link: `${config.APP_URL}/app` };
    void sendTemplate('welcome', result.email, vars, result.tenant_id);
    void sendTemplate('trial_started', result.email, vars, result.tenant_id);
  }
  setUserCookie(res, result.user_id, result.tenant_id);
  res.json({ verified: true, redirect: '/app/onboarding', me: await buildMe(result.user_id) });
});

authRouter.post('/resend-verification', sensitiveLimiter, async (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().toLowerCase().email() }), req.body);
  const { rows } = await sys.query(
    `SELECT u.id, u.full_name, u.tenant_id, p.trial_days FROM users u CROSS JOIN plans p
      WHERE lower(u.email)=$1 AND u.email_verified_at IS NULL AND u.deleted_at IS NULL AND p.code='professional'`, [email]);
  let devVerificationUrl: string | undefined;
  if (rows[0]) {
    const token = await issueToken(rows[0].id, 'verify_email', 24 * 3_600_000);
    const link = `${config.APP_URL}/verify-email?token=${token}`;
    devVerificationUrl = link;
    void sendTemplate('verify_email', email, { name: rows[0].full_name, link, trial_days: rows[0].trial_days }, rows[0].tenant_id);
  }
  // Same response whether or not the account exists (no account enumeration).
  res.json({ message: 'If that email is registered and unverified, a new link has been sent.', ...(isProd ? {} : { devVerificationUrl }) });
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const { email, password: pw } = parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128) }), req.body);
  const { rows } = await sys.query(
    `SELECT u.*, t.status AS tenant_status, t.deleted_at AS tenant_deleted, t.deleted_by AS tenant_deleted_by FROM users u JOIN tenants t ON t.id=u.tenant_id
      WHERE lower(u.email)=$1 AND u.deleted_at IS NULL`, [email]);
  const u = rows[0];
  const generic = new ApiError(401, 'invalid_credentials', 'Incorrect email or password');
  if (!u) { await verifyPassword(pw, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid.'); throw generic; }
  if (u.tenant_deleted) {
    // Closed workspace: only the owner who knows the password learns it can still be restored within the retention window.
    const left = Math.ceil(config.ACCOUNT_RETENTION_DAYS - (Date.now() - new Date(u.tenant_deleted).getTime()) / 86_400_000);
    if (u.is_owner && u.tenant_deleted_by === 'owner' && left > 0 && (await verifyPassword(pw, u.password_hash)))
      throw new ApiError(403, 'account_pending_deletion', `This account was deleted and will be erased in ${left} day${left === 1 ? '' : 's'}. You can restore it.`, { daysLeft: [String(left)] });
    await verifyPassword(pw, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid.'); throw generic;
  }
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw new ApiError(429, 'account_locked', 'Too many failed attempts. Try again in 15 minutes.');
  if (!(await verifyPassword(pw, u.password_hash))) {
    const failed = u.failed_login_count + 1;
    await sys.query(`UPDATE users SET failed_login_count=$2, locked_until = CASE WHEN $2 >= 5 THEN now() + interval '15 minutes' ELSE NULL END WHERE id=$1`, [u.id, failed]);
    throw generic;
  }
  if (!u.email_verified_at) throw new ApiError(403, 'email_not_verified', 'Please verify your email before signing in.');
  if (u.status !== 'active') throw new ApiError(403, 'user_inactive', 'This user account is not active. Contact your account owner.');
  if (u.tenant_status === 'suspended') throw new ApiError(403, 'account_suspended', 'This account has been suspended. Please contact support.');

  await sys.query('UPDATE users SET failed_login_count=0, locked_until=NULL, last_login_at=now() WHERE id=$1', [u.id]);
  await withSystem((c) => audit(c, { tenantId: u.tenant_id, actorType: 'user', actorId: u.id, action: 'user.login', ip: req.ip }));
  setUserCookie(res, u.id, u.tenant_id);
  res.json(await buildMe(u.id));
});

authRouter.post('/restore-account', loginLimiter, async (req, res) => {
  const { email, password: pw } = parse(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128) }), req.body);
  const { rows } = await sys.query(
    `SELECT u.id, u.tenant_id, u.password_hash, u.full_name, u.email, t.name AS business, t.deleted_at, t.deleted_by FROM users u JOIN tenants t ON t.id=u.tenant_id
      WHERE lower(u.email)=$1 AND u.is_owner AND u.deleted_at IS NULL`, [email]);
  const u = rows[0]; const generic = new ApiError(401, 'invalid_credentials', 'Incorrect email or password');
  if (!u || !u.deleted_at || u.deleted_by !== 'owner' || !(await verifyPassword(pw, u.password_hash))) throw generic;
  if (Date.now() - new Date(u.deleted_at).getTime() > config.ACCOUNT_RETENTION_DAYS * 86_400_000) throw new ApiError(410, 'account_erased', 'The restore period has ended and this account has been erased.');
  await withSystem(async (c) => {
    await c.query('UPDATE tenants SET deleted_at=NULL WHERE id=$1', [u.tenant_id]);
    await audit(c, { tenantId: u.tenant_id, actorType: 'user', actorId: u.id, action: 'account.restored', ip: req.ip });
  });
  void sendTemplate('account_restored', u.email, { name: u.full_name, business: u.business, link: `${config.APP_URL}/app` }, u.tenant_id);
  setUserCookie(res, u.id, u.tenant_id);
  res.json(await buildMe(u.id));
});

authRouter.post('/logout', (_req, res) => { clearUserCookie(res); res.json({ ok: true }); });

authRouter.get('/me', authenticate, async (req, res) => { res.json(await buildMe(req.auth!.userId)); });

authRouter.post('/forgot-password', sensitiveLimiter, async (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().toLowerCase().email() }), req.body);
  const { rows } = await sys.query(`SELECT id, full_name, tenant_id FROM users WHERE lower(email)=$1 AND deleted_at IS NULL AND email_verified_at IS NOT NULL`, [email]);
  let devResetUrl: string | undefined;
  if (rows[0]) {
    const token = await issueToken(rows[0].id, 'reset_password', 3_600_000);
    devResetUrl = `${config.APP_URL}/reset-password?token=${token}`;
    void sendTemplate('reset_password', email, { name: rows[0].full_name, link: devResetUrl }, rows[0].tenant_id);
  }
  res.json({ message: 'If that email is registered, a reset link has been sent.', ...(isProd ? {} : { devResetUrl }) });
});

authRouter.post('/reset-password', sensitiveLimiter, async (req, res) => {
  const { token, password: pw } = parse(z.object({ token: z.string().min(20).max(200), password }), req.body);
  await withSystem(async (c) => {
    const { rows } = await c.query(
      `SELECT at.id, at.user_id, u.tenant_id FROM auth_tokens at JOIN users u ON u.id=at.user_id
        WHERE at.token_hash=$1 AND at.purpose='reset_password' AND at.used_at IS NULL AND at.expires_at > now() FOR UPDATE OF at`, [sha256(token)]);
    if (!rows[0]) throw new ApiError(400, 'invalid_token', 'This reset link is invalid or has expired.');
    await c.query('UPDATE auth_tokens SET used_at=now() WHERE id=$1', [rows[0].id]);
    await c.query('UPDATE users SET password_hash=$2, failed_login_count=0, locked_until=NULL WHERE id=$1', [rows[0].user_id, await hashPassword(pw)]);
    await audit(c, { tenantId: rows[0].tenant_id, actorType: 'user', actorId: rows[0].user_id, action: 'user.password_reset', ip: req.ip });
  });
  res.json({ ok: true });
});

authRouter.post('/change-password', authenticate, async (req, res) => {
  const { currentPassword, newPassword } = parse(z.object({ currentPassword: z.string().min(1), newPassword: password }), req.body);
  const { rows } = await sys.query('SELECT password_hash FROM users WHERE id=$1', [req.auth!.userId]);
  if (!(await verifyPassword(currentPassword, rows[0].password_hash))) throw new ApiError(400, 'wrong_password', 'Current password is incorrect');
  await withSystem(async (c) => {
    await c.query('UPDATE users SET password_hash=$2 WHERE id=$1', [req.auth!.userId, await hashPassword(newPassword)]);
    await audit(c, { tenantId: req.auth!.tenantId, actorType: 'user', actorId: req.auth!.userId, action: 'user.password_changed', ip: req.ip });
  });
  res.json({ ok: true });
});

