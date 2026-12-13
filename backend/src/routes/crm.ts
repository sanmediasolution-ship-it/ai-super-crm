import { assertSeats } from '../services/seats.js';
import { syncAppointment } from '../services/integrations.js';
import { Router } from 'express';
import { z } from 'zod';
import { withTenant, sys } from '../db.js';
import { config } from '../config.js';
import { DEFAULT_ROLES } from '../domain/professions.js';
import { authenticate, requireActiveSubscription, requirePermission } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { sendTemplate } from '../services/email.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../utils/errors.js';
import { assertOwn, likeEsc, mobile, optEmail, optText, optUuid, page, paise, patchSql, pgConflict, uuid } from '../utils/crm.js';
import { randomToken, sha256 } from '../utils/crypto.js';

export const crmRouter = Router();
crmRouter.use(authenticate, requireActiveSubscription);
const A = (req: any) => req.auth!;
const log = (req: any, c: any, action: string, entityType: string, entityId: string, meta: Record<string, unknown> = {}) =>
  audit(c, { tenantId: A(req).tenantId, actorType: 'user', actorId: A(req).userId, action, entityType, entityId, meta, ip: req.ip });
const view = (m: string) => requirePermission(`${m}.view`);
const manage = (m: string) => requirePermission(`${m}.manage`);

// ============================================================ services
const serviceBody = z.object({
  name: z.string().trim().min(1).max(120), category: optText(80), durationMin: z.number().int().min(5).max(1440).default(30),
  pricePaise: paise.default(0), isActive: z.boolean().default(true),
});
crmRouter.get('/services', view('services'), async (req, res) => {
  const rows = await withTenant(A(req).tenantId, async (c) => (await c.query(
    `SELECT id,name,category,duration_min AS "durationMin",price_paise AS "pricePaise",is_active AS "isActive" FROM services WHERE deleted_at IS NULL ORDER BY name`)).rows);
  res.json({ items: rows });
});
crmRouter.post('/services', manage('services'), async (req, res) => {
  const d = parse(serviceBody, req.body);
  const row = await withTenant(A(req).tenantId, async (c) => {
    const r = (await c.query(`INSERT INTO services (tenant_id,name,category,duration_min,price_paise,is_active) VALUES ($1,$2,$3,$4,$5,$6)
      RETURNING id,name,category,duration_min AS "durationMin",price_paise AS "pricePaise",is_active AS "isActive"`,
      [A(req).tenantId, d.name, d.category, d.durationMin, d.pricePaise, d.isActive])).rows[0];
    await log(req, c, 'service.created', 'service', r.id);
    return r;
  });
  res.status(201).json(row);
});
crmRouter.patch('/services/:id', manage('services'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const d = parse(serviceBody.partial(), req.body);
  const col = { name: d.name, category: d.category, duration_min: d.durationMin, price_paise: d.pricePaise, is_active: d.isActive };
  const { set, values } = patchSql(col);
  const row = await withTenant(A(req).tenantId, async (c) => {
    const r = (await c.query(`UPDATE services SET ${set} WHERE id=$1 AND deleted_at IS NULL RETURNING id,name,category,duration_min AS "durationMin",price_paise AS "pricePaise",is_active AS "isActive"`, [id, ...values])).rows[0];
    if (!r) throw notFound('Service not found');
    await log(req, c, 'service.updated', 'service', id);
    return r;
  });
  res.json(row);
});
crmRouter.delete('/services/:id', manage('services'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  await withTenant(A(req).tenantId, async (c) => {
    const r = await c.query('UPDATE services SET deleted_at=now() WHERE id=$1 AND deleted_at IS NULL', [id]);
    if (!r.rowCount) throw notFound('Service not found');
    await log(req, c, 'service.deleted', 'service', id);
  });
  res.json({ ok: true });
});

// ============================================================ customers
const customerBody = z.object({
  name: z.string().trim().min(1).max(120), mobile, email: optEmail, gender: z.enum(['female', 'male', 'other']).nullish().transform((v) => v ?? null),
  dateOfBirth: z.string().date().nullish().transform((v) => v || null), address: optText(300), city: optText(80), source: optText(60),
  tags: z.array(z.string().trim().min(1).max(30)).max(15).default([]), notes: optText(2000), branchId: optUuid, whatsappOptOut: z.boolean().default(false),
});
const CUST = `id,name,mobile,email,gender,date_of_birth AS "dateOfBirth",address,city,source,tags,notes,branch_id AS "branchId",whatsapp_opt_out AS "whatsappOptOut",created_at AS "createdAt"`;

crmRouter.get('/customers', view('customers'), async (req, res) => {
  const { page: pg, limit, q } = parse(page.extend({ tag: z.string().max(30).optional() }), req.query);
  const tag = (req.query.tag as string | undefined) || null;
  const out = await withTenant(A(req).tenantId, async (c) => {
    const args: unknown[] = []; const w = ['deleted_at IS NULL'];
    if (q) { args.push(likeEsc(q)); w.push(`(name ILIKE $${args.length} OR mobile ILIKE $${args.length} OR email ILIKE $${args.length})`); }
    if (tag) { args.push(tag); w.push(`$${args.length} = ANY(tags)`); }
    const total = (await c.query(`SELECT count(*)::int n FROM customers WHERE ${w.join(' AND ')}`, args)).rows[0].n;
    const items = (await c.query(`SELECT ${CUST},
       (SELECT count(*)::int FROM appointments a WHERE a.customer_id=customers.id AND a.deleted_at IS NULL AND a.status='completed') AS visits,
       (SELECT max(starts_at) FROM appointments a WHERE a.customer_id=customers.id AND a.deleted_at IS NULL AND a.status='completed') AS "lastVisit"
       FROM customers WHERE ${w.join(' AND ')} ORDER BY created_at DESC LIMIT ${limit} OFFSET ${(pg - 1) * limit}`, args)).rows;
    return { items, total, page: pg, limit };
  });
  res.json(out);
});
crmRouter.get('/customers/:id', view('customers'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const out = await withTenant(A(req).tenantId, async (c) => {
    const cust = (await c.query(`SELECT ${CUST} FROM customers WHERE id=$1 AND deleted_at IS NULL`, [id])).rows[0];
    if (!cust) throw notFound('Customer not found');
    const appts = (await c.query(`SELECT a.id,a.starts_at AS "startsAt",a.ends_at AS "endsAt",a.status,s.name AS service,u.full_name AS staff
      FROM appointments a LEFT JOIN services s ON s.id=a.service_id LEFT JOIN users u ON u.id=a.staff_user_id
      WHERE a.customer_id=$1 AND a.deleted_at IS NULL ORDER BY a.starts_at DESC LIMIT 50`, [id])).rows;
    return { ...cust, appointments: appts };
  });
  res.json(out);
});
crmRouter.post('/customers', manage('customers'), async (req, res) => {
  const d = parse(customerBody, req.body);
  const row = await withTenant(A(req).tenantId, async (c) => {
    await assertOwn(c, 'branches', d.branchId);
    try {
      const r = (await c.query(`INSERT INTO customers (tenant_id,name,mobile,email,gender,date_of_birth,address,city,source,tags,notes,branch_id,whatsapp_opt_out,created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING ${CUST}`,
        [A(req).tenantId, d.name, d.mobile, d.email, d.gender, d.dateOfBirth, d.address, d.city, d.source, d.tags, d.notes, d.branchId, d.whatsappOptOut, A(req).userId])).rows[0];
      await log(req, c, 'customer.created', 'customer', r.id);
      return r;
    } catch (e) { pgConflict(e, 'A customer with this mobile number already exists'); }
  });
  res.status(201).json(row);
});
crmRouter.patch('/customers/:id', manage('customers'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const d = parse(customerBody.partial(), req.body);
  const { set, values } = patchSql({ name: d.name, mobile: d.mobile, email: d.email, gender: d.gender, date_of_birth: d.dateOfBirth, address: d.address, city: d.city, source: d.source, tags: d.tags, notes: d.notes, branch_id: d.branchId, whatsapp_opt_out: d.whatsappOptOut });
  const row = await withTenant(A(req).tenantId, async (c) => {
    if (d.branchId) await assertOwn(c, 'branches', d.branchId);
    try {
      const r = (await c.query(`UPDATE customers SET ${set} WHERE id=$1 AND deleted_at IS NULL RETURNING ${CUST}`, [id, ...values])).rows[0];
      if (!r) throw notFound('Customer not found');
      await log(req, c, 'customer.updated', 'customer', id);
      return r;
    } catch (e) { pgConflict(e, 'A customer with this mobile number already exists'); }
  });
  res.json(row);
});
crmRouter.delete('/customers/:id', manage('customers'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  await withTenant(A(req).tenantId, async (c) => {
    const r = await c.query('UPDATE customers SET deleted_at=now() WHERE id=$1 AND deleted_at IS NULL', [id]);
    if (!r.rowCount) throw notFound('Customer not found');
    await log(req, c, 'customer.deleted', 'customer', id);
  });
  res.json({ ok: true });
});

// ============================================================ leads
export const LEAD_STATUSES = ['new', 'contacted', 'follow_up', 'appointment_booked', 'converted', 'lost'] as const;
const leadBody = z.object({
  name: z.string().trim().min(1).max(120), mobile, email: optEmail, source: z.string().trim().min(1).max(60).default('manual'),
  serviceId: optUuid, assignedTo: optUuid, nextFollowUpAt: z.string().datetime({ offset: true }).nullish().transform((v) => v || null), notes: optText(2000),
});
const LEAD = `l.id,l.name,l.mobile,l.email,l.source,l.status,l.service_id AS "serviceId",s.name AS service,l.assigned_to AS "assignedTo",u.full_name AS "assignedName",
  l.next_follow_up_at AS "nextFollowUpAt",l.notes,l.lost_reason AS "lostReason",l.customer_id AS "customerId",l.created_at AS "createdAt"`;
const LEAD_FROM = `leads l LEFT JOIN services s ON s.id=l.service_id LEFT JOIN users u ON u.id=l.assigned_to`;

crmRouter.get('/leads', view('leads'), async (req, res) => {
  const { page: pg, limit, q } = parse(page, req.query);
  const status = req.query.status as string | undefined;
  if (status && !(LEAD_STATUSES as readonly string[]).includes(status)) throw badRequest('Unknown status');
  const out = await withTenant(A(req).tenantId, async (c) => {
    const args: unknown[] = []; const w = ['l.deleted_at IS NULL'];
    if (status) { args.push(status); w.push(`l.status=$${args.length}`); }
    if (req.query.source) { args.push(String(req.query.source)); w.push(`l.source=$${args.length}`); }
    if (q) { args.push(likeEsc(q)); w.push(`(l.name ILIKE $${args.length} OR l.mobile ILIKE $${args.length})`); }
    const where = w.join(' AND ');
    const total = (await c.query(`SELECT count(*)::int n FROM leads l WHERE ${where}`, args)).rows[0].n;
    const items = (await c.query(`SELECT ${LEAD} FROM ${LEAD_FROM} WHERE ${where} ORDER BY l.created_at DESC LIMIT ${limit} OFFSET ${(pg - 1) * limit}`, args)).rows;
    const counts = (await c.query(`SELECT status, count(*)::int n FROM leads WHERE deleted_at IS NULL GROUP BY status`)).rows;
    return { items, total, page: pg, limit, counts: Object.fromEntries(counts.map((r) => [r.status, r.n])) };
  });
  res.json(out);
});
crmRouter.get('/leads/:id', view('leads'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const out = await withTenant(A(req).tenantId, async (c) => {
    const l = (await c.query(`SELECT ${LEAD} FROM ${LEAD_FROM} WHERE l.id=$1 AND l.deleted_at IS NULL`, [id])).rows[0];
    if (!l) throw notFound('Lead not found');
    const acts = (await c.query(`SELECT id,kind,body,user_name AS "userName",created_at AS "createdAt" FROM lead_activities WHERE lead_id=$1 ORDER BY created_at DESC LIMIT 100`, [id])).rows;
    return { ...l, activities: acts };
  });
  res.json(out);
});
async function addActivity(c: any, req: any, leadId: string, kind: string, body: string) {
  await c.query(`INSERT INTO lead_activities (tenant_id,lead_id,kind,body,user_id,user_name) VALUES ($1,$2,$3,$4,$5,$6)`,
    [A(req).tenantId, leadId, kind, body, A(req).userId, A(req).fullName]);
}
crmRouter.post('/leads', manage('leads'), async (req, res) => {
  const d = parse(leadBody, req.body);
  const row = await withTenant(A(req).tenantId, async (c) => {
    await assertOwn(c, 'services', d.serviceId); await assertOwn(c, 'users', d.assignedTo, 'team member');
    const id = (await c.query(`INSERT INTO leads (tenant_id,name,mobile,email,source,service_id,assigned_to,next_follow_up_at,notes,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [A(req).tenantId, d.name, d.mobile, d.email, d.source, d.serviceId, d.assignedTo, d.nextFollowUpAt, d.notes, A(req).userId])).rows[0].id;
    await addActivity(c, req, id, 'note', `Lead created (${d.source})`);
    await log(req, c, 'lead.created', 'lead', id);
    return (await c.query(`SELECT ${LEAD} FROM ${LEAD_FROM} WHERE l.id=$1`, [id])).rows[0];
  });
  res.status(201).json(row);
});
crmRouter.patch('/leads/:id', manage('leads'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const d = parse(leadBody.partial().extend({ status: z.enum(LEAD_STATUSES).optional(), lostReason: optText(300) }), req.body);
  if (d.status === 'converted') throw badRequest('Use the Convert action to turn a lead into a customer');
  const { set, values } = patchSql({ name: d.name, mobile: d.mobile, email: d.email, source: d.source, service_id: d.serviceId, assigned_to: d.assignedTo,
    next_follow_up_at: d.nextFollowUpAt, notes: d.notes, status: d.status, lost_reason: d.status && d.status !== 'lost' ? null : d.lostReason });
  const row = await withTenant(A(req).tenantId, async (c) => {
    await assertOwn(c, 'services', d.serviceId); await assertOwn(c, 'users', d.assignedTo, 'team member');
    const prev = (await c.query('SELECT status FROM leads WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
    if (!prev) throw notFound('Lead not found');
    if (prev.status === 'converted') throw conflict('This lead is already converted');
    await c.query(`UPDATE leads SET ${set} WHERE id=$1`, [id, ...values]);
    if (d.status && d.status !== prev.status) await addActivity(c, req, id, 'status', `Status: ${prev.status} → ${d.status}${d.status === 'lost' && d.lostReason ? ` (${d.lostReason})` : ''}`);
    await log(req, c, 'lead.updated', 'lead', id);
    return (await c.query(`SELECT ${LEAD} FROM ${LEAD_FROM} WHERE l.id=$1`, [id])).rows[0];
  });
  res.json(row);
});
crmRouter.post('/leads/:id/activities', manage('leads'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const d = parse(z.object({ kind: z.enum(['note', 'call', 'follow_up']).default('note'), body: z.string().trim().min(1).max(1000),
    nextFollowUpAt: z.string().datetime({ offset: true }).nullish() }), req.body);
  await withTenant(A(req).tenantId, async (c) => {
    if (!(await c.query('SELECT 1 FROM leads WHERE id=$1 AND deleted_at IS NULL', [id])).rowCount) throw notFound('Lead not found');
    await addActivity(c, req, id, d.kind, d.body);
    if (d.nextFollowUpAt) await c.query(`UPDATE leads SET next_follow_up_at=$2, status=CASE WHEN status IN ('new','contacted') THEN 'follow_up' ELSE status END WHERE id=$1`, [id, d.nextFollowUpAt]);
  });
  res.status(201).json({ ok: true });
});
/** Converts a lead into a customer (re-uses an existing customer with the same mobile). */
crmRouter.post('/leads/:id/convert', manage('leads'), requirePermission('customers.manage'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const out = await withTenant(A(req).tenantId, async (c) => {
    const l = (await c.query('SELECT * FROM leads WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
    if (!l) throw notFound('Lead not found');
    if (l.status === 'converted') throw conflict('This lead is already converted');
    let cust = (await c.query('SELECT id FROM customers WHERE mobile=$1 AND deleted_at IS NULL', [l.mobile])).rows[0];
    if (!cust) cust = (await c.query(`INSERT INTO customers (tenant_id,name,mobile,email,source,notes,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [A(req).tenantId, l.name, l.mobile, l.email, l.source, l.notes, A(req).userId])).rows[0];
    await c.query(`UPDATE leads SET status='converted', customer_id=$2 WHERE id=$1`, [id, cust.id]);
    await addActivity(c, req, id, 'status', 'Converted to customer');
    await log(req, c, 'lead.converted', 'lead', id, { customerId: cust.id });
    return { customerId: cust.id };
  });
  res.json(out);
});
crmRouter.delete('/leads/:id', manage('leads'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  await withTenant(A(req).tenantId, async (c) => {
    const r = await c.query('UPDATE leads SET deleted_at=now() WHERE id=$1 AND deleted_at IS NULL', [id]);
    if (!r.rowCount) throw notFound('Lead not found');
    await log(req, c, 'lead.deleted', 'lead', id);
  });
  res.json({ ok: true });
});

// ============================================================ appointments + calendar
const APPT_STATUS = ['scheduled', 'confirmed', 'completed', 'cancelled', 'no_show'] as const;
const apptBody = z.object({
  customerId: uuid, serviceId: optUuid, staffUserId: optUuid, branchId: optUuid,
  startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }).nullish(), notes: optText(1000),
  status: z.enum(APPT_STATUS).optional(),
});
const APPT = `a.id,a.customer_id AS "customerId",cu.name AS customer,cu.mobile AS "customerMobile",a.service_id AS "serviceId",s.name AS service,
  a.staff_user_id AS "staffUserId",u.full_name AS staff,a.branch_id AS "branchId",a.starts_at AS "startsAt",a.ends_at AS "endsAt",a.status,a.notes,(a.google_event_id IS NOT NULL) AS "onGoogle",a.google_sync_error AS "googleError"`;
const APPT_FROM = `appointments a JOIN customers cu ON cu.id=a.customer_id LEFT JOIN services s ON s.id=a.service_id LEFT JOIN users u ON u.id=a.staff_user_id`;

async function assertNoClash(c: any, staffId: string | null, start: Date, end: Date, ignoreId?: string) {
  if (!staffId) return;
  const r = await c.query(`SELECT a.starts_at FROM appointments a WHERE a.staff_user_id=$1 AND a.deleted_at IS NULL AND a.status NOT IN ('cancelled','no_show')
      AND a.starts_at < $3 AND a.ends_at > $2 AND ($4::uuid IS NULL OR a.id <> $4) LIMIT 1`, [staffId, start, end, ignoreId ?? null]);
  if (r.rowCount) throw conflict('This team member already has an appointment in that time slot', 'slot_taken');
}
crmRouter.get('/appointments', view('appointments'), async (req, res) => {
  const q = parse(z.object({ from: z.string().datetime({ offset: true }).optional(), to: z.string().datetime({ offset: true }).optional(),
    status: z.enum(APPT_STATUS).optional(), staffUserId: uuid.optional(), customerId: uuid.optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }), req.query);
  const rows = await withTenant(A(req).tenantId, async (c) => {
    const args: unknown[] = []; const w = ['a.deleted_at IS NULL'];
    if (q.from) { args.push(q.from); w.push(`a.ends_at >= $${args.length}`); }
    if (q.to) { args.push(q.to); w.push(`a.starts_at <= $${args.length}`); }
    if (q.status) { args.push(q.status); w.push(`a.status=$${args.length}`); }
    if (q.staffUserId) { args.push(q.staffUserId); w.push(`a.staff_user_id=$${args.length}`); }
    if (q.customerId) { args.push(q.customerId); w.push(`a.customer_id=$${args.length}`); }
    return (await c.query(`SELECT ${APPT} FROM ${APPT_FROM} WHERE ${w.join(' AND ')} ORDER BY a.starts_at LIMIT ${q.limit}`, args)).rows;
  });
  res.json({ items: rows });
});
crmRouter.post('/appointments', manage('appointments'), async (req, res) => {
  const d = parse(apptBody, req.body);
  const row = await withTenant(A(req).tenantId, async (c) => {
    await assertOwn(c, 'customers', d.customerId, 'customer'); await assertOwn(c, 'services', d.serviceId);
    await assertOwn(c, 'users', d.staffUserId, 'team member'); await assertOwn(c, 'branches', d.branchId);
    const start = new Date(d.startsAt);
    let end = d.endsAt ? new Date(d.endsAt) : null;
    if (!end) {
      const dur = d.serviceId ? (await c.query('SELECT duration_min FROM services WHERE id=$1', [d.serviceId])).rows[0]?.duration_min : 30;
      end = new Date(start.getTime() + (dur ?? 30) * 60_000);
    }
    if (end <= start) throw badRequest('End time must be after the start time');
    await assertNoClash(c, d.staffUserId, start, end);
    const id = (await c.query(`INSERT INTO appointments (tenant_id,customer_id,service_id,staff_user_id,branch_id,starts_at,ends_at,status,notes,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [A(req).tenantId, d.customerId, d.serviceId, d.staffUserId, d.branchId, start, end, d.status ?? 'scheduled', d.notes, A(req).userId])).rows[0].id;
    await log(req, c, 'appointment.created', 'appointment', id);
    return (await c.query(`SELECT ${APPT} FROM ${APPT_FROM} WHERE a.id=$1`, [id])).rows[0];
  });
  res.status(201).json(row);
  void syncAppointment(A(req).tenantId, row.id);
});
crmRouter.patch('/appointments/:id', manage('appointments'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const d = parse(apptBody.partial(), req.body);
  const row = await withTenant(A(req).tenantId, async (c) => {
    const cur = (await c.query('SELECT * FROM appointments WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
    if (!cur) throw notFound('Appointment not found');
    if (d.customerId) await assertOwn(c, 'customers', d.customerId, 'customer');
    if (d.serviceId) await assertOwn(c, 'services', d.serviceId);
    if (d.staffUserId) await assertOwn(c, 'users', d.staffUserId, 'team member');
    if (d.branchId) await assertOwn(c, 'branches', d.branchId);
    const start = d.startsAt ? new Date(d.startsAt) : cur.starts_at;
    let end = d.endsAt ? new Date(d.endsAt) : cur.ends_at;
    if (d.startsAt && !d.endsAt) end = new Date(start.getTime() + (cur.ends_at.getTime() - cur.starts_at.getTime())); // keep duration when only moved
    if (end <= start) throw badRequest('End time must be after the start time');
    const staff = d.staffUserId !== undefined ? d.staffUserId : cur.staff_user_id;
    const status = d.status ?? cur.status;
    if (!['cancelled', 'no_show'].includes(status)) await assertNoClash(c, staff, start, end, id);
    const { set, values } = patchSql({ customer_id: d.customerId, service_id: d.serviceId, staff_user_id: d.staffUserId, branch_id: d.branchId,
      starts_at: start, ends_at: end, status: d.status, notes: d.notes });
    await c.query(`UPDATE appointments SET ${set} WHERE id=$1`, [id, ...values]);
    await log(req, c, 'appointment.updated', 'appointment', id, d.status ? { status: d.status } : {});
    return (await c.query(`SELECT ${APPT} FROM ${APPT_FROM} WHERE a.id=$1`, [id])).rows[0];
  });
  res.json(row);
  void syncAppointment(A(req).tenantId, id);
});
crmRouter.delete('/appointments/:id', manage('appointments'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  await withTenant(A(req).tenantId, async (c) => {
    const r = await c.query('UPDATE appointments SET deleted_at=now() WHERE id=$1 AND deleted_at IS NULL', [id]);
    if (!r.rowCount) throw notFound('Appointment not found');
    await log(req, c, 'appointment.deleted', 'appointment', id);
  });
  res.json({ ok: true });
  void syncAppointment(A(req).tenantId, id, 'delete');
});

// ============================================================ branches
const branchBody = z.object({ name: z.string().trim().min(1).max(120), address: optText(300), phone: optText(30), managerUserId: optUuid });
const BR = `id,name,address,phone,manager_user_id AS "managerUserId",is_main AS "isMain"`;
crmRouter.get('/branches', view('branches'), async (req, res) => {
  const rows = await withTenant(A(req).tenantId, async (c) => (await c.query(
    `SELECT ${BR}, (SELECT count(*)::int FROM users u WHERE u.branch_id=branches.id AND u.deleted_at IS NULL) AS "staffCount" FROM branches WHERE deleted_at IS NULL ORDER BY is_main DESC, name`)).rows);
  res.json({ items: rows });
});
crmRouter.post('/branches', manage('branches'), async (req, res) => {
  const d = parse(branchBody, req.body);
  const row = await withTenant(A(req).tenantId, async (c) => {
    await assertOwn(c, 'users', d.managerUserId, 'manager');
    const r = (await c.query(`INSERT INTO branches (tenant_id,name,address,phone,manager_user_id) VALUES ($1,$2,$3,$4,$5) RETURNING ${BR}`,
      [A(req).tenantId, d.name, d.address, d.phone, d.managerUserId])).rows[0];
    await log(req, c, 'branch.created', 'branch', r.id);
    return r;
  });
  res.status(201).json(row);
});
crmRouter.patch('/branches/:id', manage('branches'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const d = parse(branchBody.partial(), req.body);
  const { set, values } = patchSql({ name: d.name, address: d.address, phone: d.phone, manager_user_id: d.managerUserId });
  const row = await withTenant(A(req).tenantId, async (c) => {
    if (d.managerUserId) await assertOwn(c, 'users', d.managerUserId, 'manager');
    const r = (await c.query(`UPDATE branches SET ${set} WHERE id=$1 AND deleted_at IS NULL RETURNING ${BR}`, [id, ...values])).rows[0];
    if (!r) throw notFound('Branch not found');
    await log(req, c, 'branch.updated', 'branch', id);
    return r;
  });
  res.json(row);
});
crmRouter.delete('/branches/:id', manage('branches'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  await withTenant(A(req).tenantId, async (c) => {
    const b = (await c.query('SELECT is_main FROM branches WHERE id=$1 AND deleted_at IS NULL', [id])).rows[0];
    if (!b) throw notFound('Branch not found');
    if (b.is_main) throw conflict('The main branch cannot be deleted');
    await c.query('UPDATE branches SET deleted_at=now() WHERE id=$1', [id]);
    await c.query('UPDATE users SET branch_id=NULL WHERE branch_id=$1', [id]);
    await log(req, c, 'branch.deleted', 'branch', id);
  });
  res.json({ ok: true });
});

// ============================================================ staff (team) + roles
const STAFF = `u.id,u.full_name AS "fullName",u.email,u.mobile,u.status,u.is_owner AS "isOwner",r.key AS "roleKey",r.name AS "roleName",
  u.branch_id AS "branchId",b.name AS branch,u.last_login_at AS "lastLoginAt",u.created_at AS "createdAt",
  (u.password_hash = '!invited') AS "invitePending"`;
const STAFF_FROM = `users u JOIN roles r ON r.id=u.role_id LEFT JOIN branches b ON b.id=u.branch_id`;
crmRouter.get('/roles', view('staff'), async (req, res) => {
  const rows = await withTenant(A(req).tenantId, async (c) => (await c.query(`SELECT key,name,permissions FROM roles ORDER BY name`)).rows);
  res.json({ items: rows });
});
crmRouter.get('/staff', view('staff'), async (req, res) => {
  const rows = await withTenant(A(req).tenantId, async (c) => (await c.query(`SELECT ${STAFF} FROM ${STAFF_FROM} WHERE u.deleted_at IS NULL ORDER BY u.is_owner DESC, u.full_name`)).rows);
  res.json({ items: rows });
});
/** Read-only list of service providers for the "Professionals" module and appointment pickers. */
crmRouter.get('/professionals', requirePermission('professionals.view'), async (req, res) => {
  const rows = await withTenant(A(req).tenantId, async (c) => (await c.query(
    `SELECT u.id,u.full_name AS "fullName",r.name AS "roleName",b.name AS branch FROM ${STAFF_FROM} WHERE u.deleted_at IS NULL AND u.status='active' ORDER BY u.full_name`)).rows);
  res.json({ items: rows });
});
const issueInvite = async (userId: string) => {
  const token = randomToken();
  await sys.query(`UPDATE auth_tokens SET used_at=now() WHERE user_id=$1 AND purpose='reset_password' AND used_at IS NULL`, [userId]);
  await sys.query(`INSERT INTO auth_tokens (user_id,purpose,token_hash,expires_at) VALUES ($1,'reset_password',$2,now() + interval '7 days')`, [userId, sha256(token)]);
  return `${config.APP_URL}/reset-password?token=${token}`;
};
const roleOf = async (c: any, key: string) => {
  if (key === 'owner' || !DEFAULT_ROLES.some((r) => r.key === key)) throw badRequest('Choose a valid role');
  const r = (await c.query('SELECT id,name FROM roles WHERE key=$1', [key])).rows[0];
  if (!r) throw badRequest('Choose a valid role');
  return r as { id: string; name: string };
};
crmRouter.post('/staff', manage('staff'), async (req, res) => {
  const d = parse(z.object({ fullName: z.string().trim().min(1).max(120), email: z.string().trim().toLowerCase().email(), mobile: optText(20),
    roleKey: z.string(), branchId: optUuid }), req.body);
  const user = await withTenant(A(req).tenantId, async (c) => {
    const role = await roleOf(c, d.roleKey); await assertOwn(c, 'branches', d.branchId);
    try {
      // '!invited' is not a valid bcrypt hash, so the account cannot be logged into until the invite link sets a password.
      const r = (await c.query(`INSERT INTO users (tenant_id,email,password_hash,full_name,mobile,role_id,branch_id,email_verified_at) VALUES ($1,$2,'!invited',$3,$4,$5,$6,now()) RETURNING id`,
        [A(req).tenantId, d.email, d.fullName, d.mobile, role.id, d.branchId])).rows[0];
      await assertSeats(c);
      await log(req, c, 'staff.invited', 'user', r.id, { role: d.roleKey });
      return { id: r.id as string, roleName: role.name };
    } catch (e) { pgConflict(e, 'A user with this email already exists'); }
  });
  const link = await issueInvite(user.id);
  void sendTemplate('staff_invite', d.email, { name: d.fullName, inviter: A(req).fullName, business: A(req).business, role: user.roleName, link }, A(req).tenantId);
  const row = await withTenant(A(req).tenantId, async (c) => (await c.query(`SELECT ${STAFF} FROM ${STAFF_FROM} WHERE u.id=$1`, [user.id])).rows[0]);
  res.status(201).json({ ...row, ...(config.NODE_ENV === 'production' ? {} : { devInviteUrl: link }) });
});
crmRouter.post('/staff/:id/resend-invite', manage('staff'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const u = await withTenant(A(req).tenantId, async (c) => (await c.query(`SELECT u.full_name,u.email,r.name AS role,(u.password_hash='!invited') AS pending FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1 AND u.deleted_at IS NULL`, [id])).rows[0]);
  if (!u) throw notFound('Team member not found');
  if (!u.pending) throw conflict('This person has already accepted the invitation');
  const link = await issueInvite(id);
  void sendTemplate('staff_invite', u.email, { name: u.full_name, inviter: A(req).fullName, business: A(req).business, role: u.role, link }, A(req).tenantId);
  res.json({ ok: true, ...(config.NODE_ENV === 'production' ? {} : { devInviteUrl: link }) });
});
crmRouter.patch('/staff/:id', manage('staff'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const d = parse(z.object({ fullName: z.string().trim().min(1).max(120), mobile: optText(20), roleKey: z.string(), branchId: optUuid,
    status: z.enum(['active', 'deactivated']) }).partial(), req.body);
  const row = await withTenant(A(req).tenantId, async (c) => {
    const u = (await c.query('SELECT is_owner FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
    if (!u) throw notFound('Team member not found');
    if (u.is_owner && (d.roleKey || d.status)) throw forbidden('The owner account cannot be changed');
    if (id === A(req).userId && d.status === 'deactivated') throw forbidden('You cannot deactivate your own account');
    const role = d.roleKey ? await roleOf(c, d.roleKey) : null;
    if (d.branchId) await assertOwn(c, 'branches', d.branchId);
    const { set, values } = patchSql({ full_name: d.fullName, mobile: d.mobile, role_id: role?.id, branch_id: d.branchId, status: d.status });
    await c.query(`UPDATE users SET ${set} WHERE id=$1`, [id, ...values]);
    await assertSeats(c);
    await log(req, c, 'staff.updated', 'user', id, { roleKey: d.roleKey, status: d.status });
    return (await c.query(`SELECT ${STAFF} FROM ${STAFF_FROM} WHERE u.id=$1`, [id])).rows[0];
  });
  res.json(row);
});
crmRouter.delete('/staff/:id', manage('staff'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  await withTenant(A(req).tenantId, async (c) => {
    const u = (await c.query('SELECT is_owner FROM users WHERE id=$1 AND deleted_at IS NULL', [id])).rows[0];
    if (!u) throw notFound('Team member not found');
    if (u.is_owner || id === A(req).userId) throw forbidden('This account cannot be removed');
    await c.query(`UPDATE users SET deleted_at=now(), status='deactivated' WHERE id=$1`, [id]);
    await log(req, c, 'staff.removed', 'user', id);
  });
  res.json({ ok: true });
});
