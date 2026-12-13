import type { Request, Response, NextFunction, CookieOptions } from 'express';
import jwt from 'jsonwebtoken';
import { config, isProd } from '../config.js';
import { sys } from '../db.js';
import { forbidden, unauthorized, ApiError } from '../utils/errors.js';
import { resolveAccess, type SubStatus } from '../services/subscription.js';
import type { Category } from '../domain/professions.js';

export const USER_COOKIE = 'asc_session';
export const ADMIN_COOKIE = 'asc_admin';

export type AuthContext = {
  userId: string; tenantId: string; email: string; fullName: string; isOwner: boolean;
  roleName: string; permissions: string[]; business: string; category: Category;
  tenantStatus: string; edition: 'cloud' | 'offline';
  plan: { code: string; tier: 'offline' | 'basic' | 'pro'; maxUsers: number | null; maxProfessionals: number | null; aiEnabled: boolean; integrationsEnabled: boolean };
  subscription: { status: SubStatus; effective: SubStatus; hasAccess: boolean; accessUntil: Date | null; remainingDays: number };
};
export type AdminContext = { adminId: string; email: string; name: string };

declare module 'express-serve-static-core' {
  interface Request { auth?: AuthContext; admin?: AdminContext }
}

const cookieBase: CookieOptions = { httpOnly: true, sameSite: 'lax', secure: isProd, path: '/' };

export function setUserCookie(res: Response, userId: string, tenantId: string) {
  const token = jwt.sign({ sub: userId, tid: tenantId, typ: 'user' }, config.JWT_SECRET, { expiresIn: '7d' });
  res.cookie(USER_COOKIE, token, { ...cookieBase, maxAge: 7 * 86_400_000 });
}
export function setAdminCookie(res: Response, adminId: string) {
  const token = jwt.sign({ sub: adminId, typ: 'admin' }, config.ADMIN_JWT_SECRET, { expiresIn: '8h' });
  res.cookie(ADMIN_COOKIE, token, { ...cookieBase, maxAge: 8 * 3_600_000 });
}
export const clearUserCookie = (res: Response) => res.clearCookie(USER_COOKIE, cookieBase);
export const clearAdminCookie = (res: Response) => res.clearCookie(ADMIN_COOKIE, cookieBase);

/** Loads the signed-in user fresh from the DB on every request so deactivation/suspension apply immediately. */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.[USER_COOKIE];
    if (!token) throw unauthorized();
    let payload: any;
    try { payload = jwt.verify(token, config.JWT_SECRET); } catch { throw unauthorized('Session expired. Please sign in again.'); }
    if (payload.typ !== 'user') throw unauthorized();

    const { rows } = await sys.query(
      `SELECT u.id, u.tenant_id, u.email, u.full_name, u.is_owner, u.status AS user_status, u.deleted_at AS user_deleted,
              u.email_verified_at, r.name AS role_name, r.permissions,
              t.name AS business, t.category, t.edition, t.status AS tenant_status, t.deleted_at AS tenant_deleted,
              pl.code AS plan_code, pl.tier, pl.max_users, pl.max_professionals, pl.ai_enabled, pl.integrations_enabled,
              s.status AS sub_status, s.trial_start, s.trial_end, s.current_period_start, s.current_period_end
         FROM users u JOIN roles r ON r.id=u.role_id JOIN tenants t ON t.id=u.tenant_id
         JOIN subscriptions s ON s.tenant_id=t.id JOIN plans pl ON pl.id=s.plan_id
        WHERE u.id=$1 AND u.tenant_id=$2`, [payload.sub, payload.tid]);
    const r = rows[0];
    if (!r || r.user_deleted || r.tenant_deleted || r.user_status !== 'active' || !r.email_verified_at) throw unauthorized('Session expired. Please sign in again.');
    if (r.tenant_status === 'suspended') throw new ApiError(403, 'account_suspended', 'This account has been suspended. Please contact support.');

    const acc = resolveAccess({ status: r.sub_status, trial_start: r.trial_start, trial_end: r.trial_end,
      current_period_start: r.current_period_start, current_period_end: r.current_period_end });
    req.auth = {
      userId: r.id, tenantId: r.tenant_id, email: r.email, fullName: r.full_name, isOwner: r.is_owner,
      roleName: r.role_name, permissions: r.permissions, business: r.business, category: r.category,
      tenantStatus: r.tenant_status, edition: r.edition,
      plan: { code: r.plan_code, tier: r.tier, maxUsers: r.max_users, maxProfessionals: r.max_professionals, aiEnabled: r.ai_enabled, integrationsEnabled: r.integrations_enabled },
      subscription: { status: r.sub_status, effective: acc.effective, hasAccess: acc.hasAccess, accessUntil: acc.accessUntil, remainingDays: acc.remainingDays },
    };
    next();
  } catch (e) { next(e); }
}

/** Plan feature gate: AI and third-party integrations are not part of the Basic plan. */
export const requireFeature = (f: 'ai' | 'integrations') => (req: Request, _res: Response, next: NextFunction) => {
  const p = req.auth?.plan; const ok = f === 'ai' ? p?.aiEnabled : p?.integrationsEnabled;
  ok ? next() : next(new ApiError(403, 'plan_feature', f === 'ai' ? 'The AI assistant is included in the Online Pro plan. Upgrade your plan to use it.' : 'Integrations are included in the Online Pro plan. Upgrade your plan to use them.'));
};

export const can = (a: AuthContext, perm: string) => a.permissions.includes('*') || a.permissions.includes(perm);

export const requirePermission = (perm: string) => (req: Request, _res: Response, next: NextFunction) =>
  req.auth && can(req.auth, perm) ? next() : next(forbidden());

/** Paid CRM functionality is blocked once the trial/subscription lapses. Subscription, settings and support stay reachable. */
export function requireActiveSubscription(req: Request, _res: Response, next: NextFunction) {
  // Offline edition: business records live only on the customer's own device and are never stored or served from the cloud.
  if (req.auth?.edition === 'offline') return next(new ApiError(403, 'offline_edition', 'This workspace keeps its data on your own device. This feature is only available in the Cloud edition.'));
  if (req.auth?.subscription.hasAccess) return next();
  next(new ApiError(402, 'subscription_required', 'Your trial or subscription has ended. Subscribe to continue using the CRM.', { status: req.auth?.subscription.effective }));
}

export async function authenticateAdmin(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.[ADMIN_COOKIE];
    if (!token) throw unauthorized();
    let payload: any;
    try { payload = jwt.verify(token, config.ADMIN_JWT_SECRET); } catch { throw unauthorized('Session expired'); }
    if (payload.typ !== 'admin') throw unauthorized();
    const { rows } = await sys.query('SELECT id,email,name,is_active FROM super_admins WHERE id=$1', [payload.sub]);
    if (!rows[0] || !rows[0].is_active) throw unauthorized();
    req.admin = { adminId: rows[0].id, email: rows[0].email, name: rows[0].name };
    next();
  } catch (e) { next(e); }
}
