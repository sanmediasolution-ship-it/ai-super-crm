import type { Db } from '../db.js';

export type AuditInput = {
  tenantId?: string | null;
  actorType: 'super_admin' | 'user' | 'system';
  actorId?: string | null;
  actorLabel?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  meta?: Record<string, unknown>;
  ip?: string;
};

/** Writes an audit row on the given transaction (so it commits/rolls back with the change). */
export async function audit(c: Db, a: AuditInput) {
  await c.query(
    `INSERT INTO audit_logs (tenant_id, actor_type, actor_id, actor_label, action, entity_type, entity_id, meta, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [a.tenantId ?? null, a.actorType, a.actorId ?? null, a.actorLabel ?? null, a.action, a.entityType ?? null,
     a.entityId ?? null, JSON.stringify(a.meta ?? {}), a.ip ?? null],
  );
}
