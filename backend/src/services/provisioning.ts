import { withSystem, type Db } from '../db.js';
import { DEFAULT_ROLES, type Category } from '../domain/professions.js';
import { conflict } from '../utils/errors.js';
import { activateTrial } from './subscription.js';
import { audit } from './audit.js';

export type ProvisionInput = {
  fullName: string; businessName: string; email: string; mobile: string; passwordHash: string; category: Category;
  address?: string; city?: string; state?: string; country?: string;
  employeeCount?: number; branchCount?: number; website?: string; instagram?: string; facebook?: string;
  goals?: string[];
  edition?: 'cloud' | 'offline';
  planCode?: string;
  createdBy: 'self' | 'super_admin';
  /** Super-admin-created accounts skip email verification and start the trial immediately. */
  preVerified?: boolean;
};

/** Creates tenant, workspace profile, main branch, default roles, owner user and trial subscription atomically. */
export async function provisionTenant(input: ProvisionInput, ip?: string, adminId?: string) {
  return withSystem(async (c: Db) => {
    const dupe = await c.query('SELECT 1 FROM users WHERE lower(email)=lower($1)', [input.email]);
    if (dupe.rowCount) throw conflict('An account with this email already exists', 'email_taken');

    const t = await c.query(
      `INSERT INTO tenants (name, category, created_by, status, edition) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [input.businessName, input.category, input.createdBy, input.preVerified ? 'active' : 'pending_verification', input.edition ?? 'cloud']);
    const tenantId: string = t.rows[0].id;

    await c.query(
      `INSERT INTO business_profiles (tenant_id,address,city,state,country,employee_count,branch_count,website,instagram,facebook,manage_goals)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [tenantId, input.address ?? null, input.city ?? null, input.state ?? null, input.country ?? null,
       input.employeeCount ?? null, input.branchCount ?? null, input.website ?? null, input.instagram ?? null,
       input.facebook ?? null, input.goals ?? []]);

    const branch = await c.query(
      `INSERT INTO branches (tenant_id,name,address,phone,is_main) VALUES ($1,'Main Branch',$2,$3,true) RETURNING id`,
      [tenantId, input.address ?? null, input.mobile]);

    let ownerRoleId = '';
    for (const r of DEFAULT_ROLES) {
      const ins = await c.query(`INSERT INTO roles (tenant_id,key,name,permissions) VALUES ($1,$2,$3,$4) RETURNING id`,
        [tenantId, r.key, r.name, r.permissions]);
      if (r.key === 'owner') ownerRoleId = ins.rows[0].id;
    }

    const u = await c.query(
      `INSERT INTO users (tenant_id,email,password_hash,full_name,mobile,role_id,branch_id,is_owner,email_verified_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,true,$8) RETURNING id`,
      [tenantId, input.email.trim(), input.passwordHash, input.fullName, input.mobile, ownerRoleId, branch.rows[0].id,
       input.preVerified ? new Date() : null]);
    const userId: string = u.rows[0].id;

    const plan = await c.query(`SELECT id FROM plans WHERE code=$1`, [input.planCode ?? (input.edition === 'offline' ? 'offline_monthly' : 'professional')]);
    await c.query(
      `INSERT INTO subscriptions (tenant_id, plan_id, status, billing_name, billing_email) VALUES ($1,$2,'trial',$3,$4)`,
      [tenantId, plan.rows[0].id, input.businessName, input.email.trim()]);
    if (input.preVerified) await activateTrial(c, tenantId);

    await audit(c, {
      tenantId, actorType: adminId ? 'super_admin' : 'user', actorId: adminId ?? userId,
      action: adminId ? 'tenant.created_by_admin' : 'tenant.registered',
      entityType: 'tenant', entityId: tenantId, meta: { category: input.category }, ip,
    });
    return { tenantId, userId };
  });
}
