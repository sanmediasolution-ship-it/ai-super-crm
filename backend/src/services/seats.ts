import { ApiError } from '../utils/errors.js';

/** Roles that count as "doctors / professionals" against a plan's professional limit. */
export const PROVIDER_ROLES = ['professional', 'stylist', 'makeup_artist'];

/**
 * Call inside the same transaction right after a user is added, re-activated or re-roled.
 * Counts active people and throws (rolling the change back) if the plan's limits are exceeded.
 * Doctors/professionals and other users are limited separately; the owner counts as a user.
 */
export async function assertSeats(c: { query: (q: string, v?: unknown[]) => Promise<{ rows: any[] }> }) {
  const lim = (await c.query('SELECT p.max_users, p.max_professionals, p.name FROM subscriptions s JOIN plans p ON p.id=s.plan_id')).rows[0];
  if (!lim || (lim.max_users == null && lim.max_professionals == null)) return;
  const n = (await c.query(
    `SELECT count(*) FILTER (WHERE r.key = ANY($1))::int AS pros, count(*) FILTER (WHERE NOT (r.key = ANY($1)))::int AS others
       FROM users u JOIN roles r ON r.id=u.role_id WHERE u.deleted_at IS NULL AND u.status='active'`, [PROVIDER_ROLES])).rows[0];
  if (lim.max_professionals != null && n.pros > lim.max_professionals)
    throw new ApiError(403, 'plan_limit', `Your ${lim.name} plan allows up to ${lim.max_professionals} doctors/professionals. Upgrade your plan or contact us for a custom pack.`);
  if (lim.max_users != null && n.others > lim.max_users)
    throw new ApiError(403, 'plan_limit', `Your ${lim.name} plan allows up to ${lim.max_users} users (the owner counts as one). Upgrade your plan or contact us for a custom pack.`);
}
