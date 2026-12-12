import { Router } from 'express';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import { withTenant } from '../db.js';
import type { Db } from '../db.js';
import { authenticate, requireActiveSubscription, requirePermission } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { badRequest, conflict, notFound, parse } from '../utils/errors.js';
import { assertOwn, likeEsc, optText, optUuid, page, paise, patchSql, pgConflict, uuid } from '../utils/crm.js';
import { toCsv } from '../utils/csv.js';
import { dateIN, inr } from '../utils/format.js';

export const billingRouter = Router();
billingRouter.use(authenticate, requireActiveSubscription);
const A = (req: any) => req.auth!;
const log = (req: any, c: Db, action: string, entityType: string, entityId: string, meta: Record<string, unknown> = {}) =>
  audit(c, { tenantId: A(req).tenantId, actorType: 'user', actorId: A(req).userId, action, entityType, entityId, meta, ip: req.ip });
const view = (m: string) => requirePermission(`${m}.view`);
const manage = (m: string) => requirePermission(`${m}.manage`);
export const TZ = 'Asia/Kolkata';

// ============================================================ shared helpers
async function nextNumber(c: Db, tenantId: string) {
  const { rows } = await c.query(`INSERT INTO tenant_counters (tenant_id,key,value) VALUES ($1,'invoice',1)
    ON CONFLICT (tenant_id,key) DO UPDATE SET value = tenant_counters.value + 1 RETURNING value`, [tenantId]);
  const prefix = (await c.query('SELECT invoice_prefix FROM business_profiles')).rows[0]?.invoice_prefix ?? 'INV';
  return `${prefix}-${String(rows[0].value).padStart(5, '0')}`;
}

/** Recomputes paid amount and status from the payment rows (single source of truth). */
async function syncInvoice(c: Db, invoiceId: string) {
  const inv = (await c.query('SELECT id,total_paise,status FROM invoices WHERE id=$1', [invoiceId])).rows[0];
  if (!inv || inv.status === 'void') return;
  const paid = Number((await c.query(`SELECT COALESCE(SUM(CASE WHEN kind='refund' THEN -amount_paise ELSE amount_paise END),0) n FROM payments WHERE invoice_id=$1 AND voided_at IS NULL`, [invoiceId])).rows[0].n);
  const status = paid >= Number(inv.total_paise) ? 'paid' : paid > 0 ? 'partially_paid' : 'issued';
  await c.query('UPDATE invoices SET paid_paise=$2, status=$3 WHERE id=$1', [invoiceId, Math.max(0, paid), status]);
}

type PayInput = { customerId?: string | null; invoiceId?: string | null; amountPaise: number; method: string; kind: 'payment' | 'advance' | 'refund'; reference?: string | null; notes?: string | null; paidAt?: string | null };
async function recordPayment(c: Db, req: any, p: PayInput) {
  let customerId = p.customerId ?? null;
  if (p.invoiceId) {
    const inv = (await c.query('SELECT id,customer_id,total_paise,paid_paise,status FROM invoices WHERE id=$1 FOR UPDATE', [p.invoiceId])).rows[0];
    if (!inv) throw badRequest('Selected invoice was not found');
    if (inv.status === 'void') throw conflict('This invoice is void');
    if (customerId && customerId !== inv.customer_id) throw badRequest('Invoice belongs to a different customer');
    customerId = inv.customer_id;
    const due = Number(inv.total_paise) - Number(inv.paid_paise);
    if (p.kind !== 'refund' && p.amountPaise > due) throw conflict(`Amount exceeds the balance due (${inr(due)})`, 'overpayment');
    if (p.kind === 'refund' && p.amountPaise > Number(inv.paid_paise)) throw conflict('Refund is larger than the amount paid', 'refund_too_large');
  } else {
    if (p.kind !== 'advance') throw badRequest('Choose an invoice, or record the money as an advance');
    if (!customerId) throw badRequest('Choose a customer');
    await assertOwn(c, 'customers', customerId, 'customer');
  }
  const row = (await c.query(`INSERT INTO payments (tenant_id,customer_id,invoice_id,kind,amount_paise,method,reference,notes,paid_at,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::timestamptz, now()),$10) RETURNING id, amount_paise AS "amountPaise", kind, method, paid_at AS "paidAt"`,
    [A(req).tenantId, customerId, p.invoiceId ?? null, p.kind, p.amountPaise, p.method, p.reference ?? null, p.notes ?? null, p.paidAt ?? null, A(req).userId])).rows[0];
  if (p.invoiceId) await syncInvoice(c, p.invoiceId);
  if (p.kind === 'payment') {
    const per = (await c.query('SELECT loyalty_points_per_100 n FROM business_profiles')).rows[0]?.n ?? 0;
    const pts = Math.floor(p.amountPaise / 10000) * per;
    if (pts > 0) await c.query(`INSERT INTO loyalty_ledger (tenant_id,customer_id,points,reason,payment_id) VALUES ($1,$2,$3,'Purchase',$4)`, [A(req).tenantId, customerId, pts, row.id]);
  }
  await log(req, c, 'payment.recorded', 'payment', row.id, { kind: p.kind, amountPaise: p.amountPaise });
  return row;
}

const payBody = z.object({ amountPaise: paise.refine((n) => n > 0, 'Enter an amount'), method: z.enum(['cash', 'upi', 'card', 'bank', 'other']).default('cash'),
  reference: optText(100), notes: optText(300), paidAt: z.string().datetime({ offset: true }).nullish().transform((v) => v || null) });

// ============================================================ invoices
const lineBody = z.object({ description: optText(200), serviceId: optUuid, inventoryItemId: optUuid, staffUserId: optUuid,
  quantity: z.number().int().min(1).max(10000).default(1), unitPricePaise: paise.optional() });
const invoiceBody = z.object({
  customerId: uuid, appointmentId: optUuid, branchId: optUuid, items: z.array(lineBody).min(1).max(50),
  discountPaise: paise.default(0), taxBps: z.number().int().min(0).max(10000).optional(), dueDate: z.string().date().nullish().transform((v) => v || null), notes: optText(500),
  payment: payBody.nullish(),
});
const INV = `i.id,i.number,i.status,i.issue_date AS "issueDate",i.due_date AS "dueDate",i.subtotal_paise AS "subtotalPaise",i.discount_paise AS "discountPaise",i.tax_bps AS "taxBps",
  i.tax_paise AS "taxPaise",i.total_paise AS "totalPaise",i.paid_paise AS "paidPaise",(i.total_paise - i.paid_paise) AS "duePaise",i.notes,i.customer_id AS "customerId",cu.name AS customer,cu.mobile AS "customerMobile",i.created_at AS "createdAt"`;
const INV_FROM = `invoices i JOIN customers cu ON cu.id=i.customer_id`;

/** Builds an invoice (and decrements stock) inside the caller's transaction. Prices come from the server's records unless explicitly overridden. */
export async function createInvoice(c: Db, req: any, d: z.infer<typeof invoiceBody>) {
  await assertOwn(c, 'customers', d.customerId, 'customer'); await assertOwn(c, 'appointments', d.appointmentId, 'appointment'); await assertOwn(c, 'branches', d.branchId);
  const lines: { description: string; serviceId: string | null; itemId: string | null; staffId: string | null; qty: number; unit: number }[] = [];
  for (const it of d.items) {
    await assertOwn(c, 'services', it.serviceId); await assertOwn(c, 'users', it.staffUserId, 'team member');
    let desc = it.description, unit = it.unitPricePaise;
    if (it.serviceId) { const s = (await c.query('SELECT name,price_paise FROM services WHERE id=$1', [it.serviceId])).rows[0]; desc ??= s.name; unit ??= Number(s.price_paise); }
    if (it.inventoryItemId) {
      const s = (await c.query('SELECT name,price_paise,is_active FROM inventory_items WHERE id=$1', [it.inventoryItemId])).rows[0];
      if (!s) throw badRequest('Selected product was not found');
      desc ??= s.name; unit ??= Number(s.price_paise);
    }
    if (!desc) throw badRequest('Every line needs a description');
    if (unit === undefined) throw badRequest(`Enter a price for "${desc}"`);
    lines.push({ description: desc, serviceId: it.serviceId, itemId: it.inventoryItemId, staffId: it.staffUserId, qty: it.quantity, unit });
  }
  const subtotal = lines.reduce((a, l) => a + l.qty * l.unit, 0);
  if (d.discountPaise > subtotal) throw badRequest('Discount cannot be more than the subtotal');
  const taxBps = d.taxBps ?? (await c.query('SELECT default_tax_bps n FROM business_profiles')).rows[0]?.n ?? 0;
  const taxable = subtotal - d.discountPaise; const tax = Math.round((taxable * taxBps) / 10000); const total = taxable + tax;
  const number = await nextNumber(c, A(req).tenantId);
  const inv = (await c.query(`INSERT INTO invoices (tenant_id,number,customer_id,appointment_id,branch_id,due_date,subtotal_paise,discount_paise,tax_bps,tax_paise,total_paise,notes,created_by,status)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [A(req).tenantId, number, d.customerId, d.appointmentId, d.branchId, d.dueDate, subtotal, d.discountPaise, taxBps, tax, total, d.notes, A(req).userId, total === 0 ? 'paid' : 'issued'])).rows[0];
  for (const l of lines) {
    await c.query(`INSERT INTO invoice_items (tenant_id,invoice_id,description,service_id,inventory_item_id,staff_user_id,quantity,unit_price_paise,line_total_paise) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [A(req).tenantId, inv.id, l.description, l.serviceId, l.itemId, l.staffId, l.qty, l.unit, l.qty * l.unit]);
    if (l.itemId) await moveStock(c, req, l.itemId, -l.qty, 'sale', inv.id, number);
  }
  await log(req, c, 'invoice.created', 'invoice', inv.id, { number, totalPaise: total });
  if (d.payment) await recordPayment(c, req, { ...d.payment, customerId: d.customerId, invoiceId: inv.id, kind: 'payment' });
  return inv.id as string;
}
const loadInvoice = async (c: Db, id: string) => {
  const inv = (await c.query(`SELECT ${INV} FROM ${INV_FROM} WHERE i.id=$1`, [id])).rows[0];
  if (!inv) return null;
  inv.items = (await c.query(`SELECT it.id,it.description,it.quantity,it.unit_price_paise AS "unitPricePaise",it.line_total_paise AS "lineTotalPaise",u.full_name AS staff FROM invoice_items it LEFT JOIN users u ON u.id=it.staff_user_id WHERE it.invoice_id=$1 ORDER BY it.description`, [id])).rows;
  inv.payments = (await c.query(`SELECT id,kind,amount_paise AS "amountPaise",method,reference,paid_at AS "paidAt",voided_at AS "voidedAt" FROM payments WHERE invoice_id=$1 ORDER BY paid_at`, [id])).rows;
  return inv;
};

billingRouter.get('/invoices', view('invoices'), async (req, res) => {
  const { page: pg, limit, q } = parse(page, req.query);
  const f = parse(z.object({ status: z.enum(['issued', 'partially_paid', 'paid', 'void']).optional(), customerId: uuid.optional(), outstanding: z.enum(['1']).optional(),
    from: z.string().date().optional(), to: z.string().date().optional() }), req.query);
  const out = await withTenant(A(req).tenantId, async (c) => {
    const args: unknown[] = []; const w = ['true'];
    if (f.status) { args.push(f.status); w.push(`i.status=$${args.length}`); }
    if (f.customerId) { args.push(f.customerId); w.push(`i.customer_id=$${args.length}`); }
    if (f.outstanding) w.push(`i.status IN ('issued','partially_paid')`);
    if (f.from) { args.push(f.from); w.push(`i.issue_date >= $${args.length}`); }
    if (f.to) { args.push(f.to); w.push(`i.issue_date <= $${args.length}`); }
    if (q) { args.push(likeEsc(q)); w.push(`(i.number ILIKE $${args.length} OR cu.name ILIKE $${args.length} OR cu.mobile ILIKE $${args.length})`); }
    const where = w.join(' AND ');
    const agg = (await c.query(`SELECT count(*)::int n, COALESCE(sum(i.total_paise) FILTER (WHERE i.status<>'void'),0)::bigint billed,
        COALESCE(sum(i.total_paise - i.paid_paise) FILTER (WHERE i.status IN ('issued','partially_paid')),0)::bigint due FROM ${INV_FROM} WHERE ${where}`, args)).rows[0];
    const items = (await c.query(`SELECT ${INV} FROM ${INV_FROM} WHERE ${where} ORDER BY i.created_at DESC LIMIT ${limit} OFFSET ${(pg - 1) * limit}`, args)).rows;
    return { items, total: agg.n, page: pg, limit, billedPaise: Number(agg.billed), duePaise: Number(agg.due) };
  });
  res.json(out);
});
billingRouter.post('/invoices', manage('invoices'), async (req, res) => {
  const d = parse(invoiceBody, req.body);
  if (d.payment) { const need = ['payments.manage']; if (!need.every((p) => A(req).permissions.includes('*') || A(req).permissions.includes(p))) throw badRequest('You do not have permission to record payments'); }
  const inv = await withTenant(A(req).tenantId, async (c) => loadInvoice(c, await createInvoice(c, req, d)));
  res.status(201).json(inv);
});
billingRouter.get('/invoices/:id', view('invoices'), async (req, res) => {
  const inv = await withTenant(A(req).tenantId, (c) => loadInvoice(c, parse(uuid, req.params.id)));
  if (!inv) throw notFound('Invoice not found');
  res.json(inv);
});
billingRouter.post('/invoices/:id/void', manage('invoices'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const inv = await withTenant(A(req).tenantId, async (c) => {
    const cur = (await c.query('SELECT number,status FROM invoices WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!cur) throw notFound('Invoice not found');
    if (cur.status === 'void') throw conflict('Invoice is already void');
    if ((await c.query('SELECT 1 FROM payments WHERE invoice_id=$1 AND voided_at IS NULL LIMIT 1', [id])).rowCount) throw conflict('Void or refund the payments on this invoice first', 'has_payments');
    const sold = (await c.query(`SELECT inventory_item_id, quantity FROM invoice_items WHERE invoice_id=$1 AND inventory_item_id IS NOT NULL`, [id])).rows;
    for (const s of sold) await moveStock(c, req, s.inventory_item_id, s.quantity, 'return', id, `Void ${cur.number}`);
    await c.query(`UPDATE invoices SET status='void', voided_at=now() WHERE id=$1`, [id]);
    await log(req, c, 'invoice.voided', 'invoice', id);
    return loadInvoice(c, id);
  });
  res.json(inv);
});
billingRouter.get('/invoices/:id/pdf', view('invoices'), async (req, res) => {
  const a = A(req);
  const data = await withTenant(a.tenantId, async (c) => {
    const inv = await loadInvoice(c, parse(uuid, req.params.id));
    if (!inv) throw notFound('Invoice not found');
    const biz = (await c.query(`SELECT t.name, p.address, p.city, p.state, p.gstin FROM tenants t JOIN business_profiles p ON p.tenant_id=t.id`)).rows[0];
    return { inv, biz };
  });
  const { inv, biz } = data;
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="${inv.number}.pdf"`);
  const doc = new PDFDocument({ size: 'A4', margin: 50 }); doc.pipe(res);
  doc.fontSize(20).fillColor('#111').text(biz.name); doc.fontSize(9).fillColor('#555').text([biz.address, biz.city, biz.state].filter(Boolean).join(', '));
  if (biz.gstin) doc.text(`GSTIN: ${biz.gstin}`);
  doc.moveDown().fontSize(14).fillColor('#111').text(inv.status === 'void' ? `INVOICE ${inv.number} (VOID)` : `INVOICE ${inv.number}`);
  doc.fontSize(10).fillColor('#333').text(`Date: ${dateIN(inv.issueDate)}${inv.dueDate ? `   Due: ${dateIN(inv.dueDate)}` : ''}`).text(`Billed to: ${inv.customer} (${inv.customerMobile})`).moveDown();
  const y0 = doc.y; doc.fontSize(9).fillColor('#777').text('Description', 50, y0).text('Qty', 330, y0, { width: 40, align: 'right' }).text('Rate', 375, y0, { width: 80, align: 'right' }).text('Amount', 460, y0, { width: 85, align: 'right' });
  doc.moveTo(50, y0 + 14).lineTo(545, y0 + 14).strokeColor('#ccc').stroke(); doc.fillColor('#111').fontSize(10);
  let y = y0 + 22;
  for (const it of inv.items) { doc.text(it.description, 50, y, { width: 270 }).text(String(it.quantity), 330, y, { width: 40, align: 'right' }).text(inr(it.unitPricePaise), 375, y, { width: 80, align: 'right' }).text(inr(it.lineTotalPaise), 460, y, { width: 85, align: 'right' }); y = Math.max(doc.y, y + 16) + 4; }
  y += 8; const row = (l: string, v: string, bold = false) => { doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').text(l, 330, y, { width: 125, align: 'right' }).text(v, 460, y, { width: 85, align: 'right' }); y += 16; };
  row('Subtotal', inr(inv.subtotalPaise)); if (inv.discountPaise > 0) row('Discount', '-' + inr(inv.discountPaise)); if (inv.taxPaise > 0) row(`Tax (${inv.taxBps / 100}%)`, inr(inv.taxPaise));
  row('Total', inr(inv.totalPaise), true); row('Paid', inr(inv.paidPaise)); row('Balance due', inr(inv.duePaise), true);
  if (inv.notes) doc.font('Helvetica').moveDown(2).fontSize(9).fillColor('#555').text(inv.notes, 50);
  doc.end();
});

// ============================================================ payments
billingRouter.get('/payments', view('payments'), async (req, res) => {
  const { page: pg, limit } = parse(page, req.query);
  const f = parse(z.object({ method: z.enum(['cash', 'upi', 'card', 'bank', 'other']).optional(), kind: z.enum(['payment', 'advance', 'refund']).optional(), customerId: uuid.optional(),
    from: z.string().date().optional(), to: z.string().date().optional() }), req.query);
  const out = await withTenant(A(req).tenantId, async (c) => {
    const args: unknown[] = []; const w = ['p.voided_at IS NULL'];
    if (f.method) { args.push(f.method); w.push(`p.method=$${args.length}`); }
    if (f.kind) { args.push(f.kind); w.push(`p.kind=$${args.length}`); }
    if (f.customerId) { args.push(f.customerId); w.push(`p.customer_id=$${args.length}`); }
    if (f.from) { args.push(f.from); w.push(`p.paid_at >= ($${args.length}::date::timestamp AT TIME ZONE '${TZ}')`); }
    if (f.to) { args.push(f.to); w.push(`p.paid_at < (($${args.length}::date + 1)::timestamp AT TIME ZONE '${TZ}')`); }
    const where = w.join(' AND ');
    const agg = (await c.query(`SELECT count(*)::int n, COALESCE(sum(CASE WHEN p.kind='refund' THEN -p.amount_paise ELSE p.amount_paise END),0)::bigint net FROM payments p WHERE ${where}`, args)).rows[0];
    const items = (await c.query(`SELECT p.id,p.kind,p.amount_paise AS "amountPaise",p.method,p.reference,p.notes,p.paid_at AS "paidAt",p.customer_id AS "customerId",cu.name AS customer,i.number AS "invoiceNumber",p.invoice_id AS "invoiceId"
      FROM payments p JOIN customers cu ON cu.id=p.customer_id LEFT JOIN invoices i ON i.id=p.invoice_id WHERE ${where} ORDER BY p.paid_at DESC LIMIT ${limit} OFFSET ${(pg - 1) * limit}`, args)).rows;
    return { items, total: agg.n, page: pg, limit, netPaise: Number(agg.net) };
  });
  res.json(out);
});
billingRouter.post('/payments', manage('payments'), async (req, res) => {
  const d = parse(payBody.extend({ customerId: optUuid, invoiceId: optUuid, kind: z.enum(['payment', 'advance', 'refund']).default('payment') }), req.body);
  const row = await withTenant(A(req).tenantId, async (c) => {
    if (d.invoiceId) await assertOwn(c, 'invoices', d.invoiceId, 'invoice'); if (d.customerId) await assertOwn(c, 'customers', d.customerId, 'customer');
    return recordPayment(c, req, d);
  });
  res.status(201).json(row);
});
/** Applies an unattached advance to an invoice of the same customer. */
billingRouter.post('/payments/:id/attach', manage('payments'), async (req, res) => {
  const id = parse(uuid, req.params.id); const { invoiceId } = parse(z.object({ invoiceId: uuid }), req.body);
  await withTenant(A(req).tenantId, async (c) => {
    const p = (await c.query('SELECT * FROM payments WHERE id=$1 AND voided_at IS NULL FOR UPDATE', [id])).rows[0];
    if (!p) throw notFound('Payment not found');
    if (p.kind !== 'advance' || p.invoice_id) throw conflict('Only an unattached advance can be applied to an invoice');
    const inv = (await c.query('SELECT customer_id,total_paise,paid_paise,status FROM invoices WHERE id=$1 FOR UPDATE', [invoiceId])).rows[0];
    if (!inv) throw badRequest('Selected invoice was not found');
    if (inv.customer_id !== p.customer_id) throw badRequest('Advance belongs to a different customer');
    if (inv.status === 'void') throw conflict('This invoice is void');
    if (Number(p.amount_paise) > Number(inv.total_paise) - Number(inv.paid_paise)) throw conflict('Advance is larger than the balance due', 'overpayment');
    await c.query('UPDATE payments SET invoice_id=$2 WHERE id=$1', [id, invoiceId]);
    await syncInvoice(c, invoiceId); await log(req, c, 'payment.advance_applied', 'payment', id, { invoiceId });
  });
  res.json({ ok: true });
});
billingRouter.post('/payments/:id/void', manage('payments'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  await withTenant(A(req).tenantId, async (c) => {
    const p = (await c.query('SELECT * FROM payments WHERE id=$1 AND voided_at IS NULL FOR UPDATE', [id])).rows[0];
    if (!p) throw notFound('Payment not found');
    await c.query('UPDATE payments SET voided_at=now() WHERE id=$1', [id]);
    if (p.invoice_id) await syncInvoice(c, p.invoice_id);
    const pts = (await c.query('SELECT COALESCE(sum(points),0)::int n FROM loyalty_ledger WHERE payment_id=$1', [id])).rows[0].n;
    if (pts > 0) await c.query(`INSERT INTO loyalty_ledger (tenant_id,customer_id,points,reason,payment_id) VALUES ($1,$2,$3,'Payment voided',$4)`, [A(req).tenantId, p.customer_id, -pts, id]);
    await log(req, c, 'payment.voided', 'payment', id);
  });
  res.json({ ok: true });
});

// ============================================================ customer billing view + loyalty
billingRouter.get('/customers/:id/billing', requirePermission('customers.view'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const out = await withTenant(A(req).tenantId, async (c) => {
    await assertOwn(c, 'customers', id, 'customer');
    const num = async (sql: string) => Number((await c.query(sql, [id])).rows[0].n);
    const invoices = (await c.query(`SELECT i.id,i.number,i.status,i.total_paise AS "totalPaise",i.paid_paise AS "paidPaise",i.issue_date AS "issueDate" FROM invoices i WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 20`, [id])).rows;
    const memberships = (await c.query(`SELECT id,plan_name AS "planName",expires_on AS "expiresOn",visits_total AS "visitsTotal",visits_used AS "visitsUsed",status FROM memberships WHERE customer_id=$1 ORDER BY created_at DESC`, [id])).rows;
    return { invoices, memberships,
      advancePaise: await num(`SELECT COALESCE(sum(amount_paise),0) n FROM payments WHERE customer_id=$1 AND kind='advance' AND invoice_id IS NULL AND voided_at IS NULL`),
      duePaise: await num(`SELECT COALESCE(sum(total_paise-paid_paise),0) n FROM invoices WHERE customer_id=$1 AND status IN ('issued','partially_paid')`),
      loyaltyPoints: await num(`SELECT COALESCE(sum(points),0) n FROM loyalty_ledger WHERE customer_id=$1`) };
  });
  res.json(out);
});
billingRouter.post('/customers/:id/loyalty', manage('customers'), async (req, res) => {
  const id = parse(uuid, req.params.id); const d = parse(z.object({ points: z.number().int().refine((n) => n !== 0 && Math.abs(n) <= 100000), reason: z.string().trim().min(1).max(100) }), req.body);
  const bal = await withTenant(A(req).tenantId, async (c) => {
    await assertOwn(c, 'customers', id, 'customer');
    await c.query('SELECT id FROM customers WHERE id=$1 FOR UPDATE', [id]);
    const cur = Number((await c.query('SELECT COALESCE(sum(points),0) n FROM loyalty_ledger WHERE customer_id=$1', [id])).rows[0].n);
    if (cur + d.points < 0) throw conflict('Not enough loyalty points', 'insufficient_points');
    await c.query(`INSERT INTO loyalty_ledger (tenant_id,customer_id,points,reason) VALUES ($1,$2,$3,$4)`, [A(req).tenantId, id, d.points, d.reason]);
    await log(req, c, 'loyalty.adjusted', 'customer', id, { points: d.points });
    return cur + d.points;
  });
  res.json({ loyaltyPoints: bal });
});

// ============================================================ inventory
async function moveStock(c: Db, req: any, itemId: string, delta: number, reason: string, invoiceId: string | null, note: string | null) {
  const it = (await c.query('SELECT name,quantity FROM inventory_items WHERE id=$1 FOR UPDATE', [itemId])).rows[0];
  if (!it) throw badRequest('Selected product was not found');
  if (it.quantity + delta < 0) throw conflict(`Not enough stock for "${it.name}" (${it.quantity} left)`, 'insufficient_stock');
  await c.query('UPDATE inventory_items SET quantity=quantity+$2 WHERE id=$1', [itemId, delta]);
  await c.query(`INSERT INTO stock_movements (tenant_id,item_id,delta,reason,invoice_id,note,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [A(req).tenantId, itemId, delta, reason, invoiceId, note, A(req).userId]);
}
const ITEM = `id,name,sku,unit,quantity,reorder_level AS "reorderLevel",cost_paise AS "costPaise",price_paise AS "pricePaise",is_active AS "isActive",(quantity <= reorder_level AND is_active) AS "low"`;
const itemBody = z.object({ name: z.string().trim().min(1).max(120), sku: optText(40), unit: z.string().trim().min(1).max(20).default('pcs'),
  reorderLevel: z.number().int().min(0).max(1_000_000).default(0), costPaise: paise.default(0), pricePaise: paise.default(0), isActive: z.boolean().default(true) });

billingRouter.get('/inventory', view('inventory'), async (req, res) => {
  const rows = await withTenant(A(req).tenantId, async (c) => (await c.query(`SELECT ${ITEM} FROM inventory_items ORDER BY is_active DESC, name`)).rows);
  res.json({ items: rows, lowCount: rows.filter((r: any) => r.low).length });
});
billingRouter.post('/inventory', manage('inventory'), async (req, res) => {
  const d = parse(itemBody.extend({ quantity: z.number().int().min(0).max(1_000_000).default(0) }), req.body);
  const row = await withTenant(A(req).tenantId, async (c) => {
    try {
      const id = (await c.query(`INSERT INTO inventory_items (tenant_id,name,sku,unit,reorder_level,cost_paise,price_paise,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [A(req).tenantId, d.name, d.sku, d.unit, d.reorderLevel, d.costPaise, d.pricePaise, d.isActive])).rows[0].id;
      if (d.quantity > 0) await moveStock(c, req, id, d.quantity, 'opening', null, 'Opening stock');
      await log(req, c, 'inventory.created', 'inventory_item', id);
      return (await c.query(`SELECT ${ITEM} FROM inventory_items WHERE id=$1`, [id])).rows[0];
    } catch (e) { pgConflict(e, 'Another product already uses this SKU'); }
  });
  res.status(201).json(row);
});
billingRouter.patch('/inventory/:id', manage('inventory'), async (req, res) => {
  const id = parse(uuid, req.params.id); const d = parse(itemBody.partial(), req.body);
  const { set, values } = patchSql({ name: d.name, sku: d.sku, unit: d.unit, reorder_level: d.reorderLevel, cost_paise: d.costPaise, price_paise: d.pricePaise, is_active: d.isActive });
  const row = await withTenant(A(req).tenantId, async (c) => {
    try {
      const r = (await c.query(`UPDATE inventory_items SET ${set} WHERE id=$1 RETURNING ${ITEM}`, [id, ...values])).rows[0];
      if (!r) throw notFound('Product not found');
      await log(req, c, 'inventory.updated', 'inventory_item', id); return r;
    } catch (e) { pgConflict(e, 'Another product already uses this SKU'); }
  });
  res.json(row);
});
billingRouter.post('/inventory/:id/stock', manage('inventory'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const d = parse(z.object({ delta: z.number().int().refine((n) => n !== 0 && Math.abs(n) <= 1_000_000, 'Enter a non-zero quantity'), reason: z.enum(['purchase', 'usage', 'adjustment']), note: optText(200) }), req.body);
  if (d.reason === 'purchase' && d.delta < 0) throw badRequest('A purchase must add stock');
  if (d.reason === 'usage' && d.delta > 0) throw badRequest('Usage must remove stock');
  const row = await withTenant(A(req).tenantId, async (c) => {
    await moveStock(c, req, id, d.delta, d.reason, null, d.note); await log(req, c, 'inventory.stock', 'inventory_item', id, { delta: d.delta, reason: d.reason });
    return (await c.query(`SELECT ${ITEM} FROM inventory_items WHERE id=$1`, [id])).rows[0];
  });
  res.json(row);
});
billingRouter.get('/inventory/:id/movements', view('inventory'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const rows = await withTenant(A(req).tenantId, async (c) => (await c.query(`SELECT m.id,m.delta,m.reason,m.note,m.created_at AS "createdAt",u.full_name AS "user" FROM stock_movements m LEFT JOIN users u ON u.id=m.user_id WHERE m.item_id=$1 ORDER BY m.created_at DESC LIMIT 100`, [id])).rows);
  res.json({ items: rows });
});

// ============================================================ memberships & packages
const planBody = z.object({ name: z.string().trim().min(1).max(120), kind: z.enum(['membership', 'package']).default('package'), pricePaise: paise,
  validityDays: z.number().int().min(1).max(3650).default(365), visitsIncluded: z.number().int().min(1).max(10000).nullish().transform((v) => v ?? null), isActive: z.boolean().default(true) });
const PLAN = `id,name,kind,price_paise AS "pricePaise",validity_days AS "validityDays",visits_included AS "visitsIncluded",is_active AS "isActive"`;
billingRouter.get('/membership-plans', view('memberships'), async (req, res) => {
  res.json({ items: await withTenant(A(req).tenantId, async (c) => (await c.query(`SELECT ${PLAN} FROM membership_plans ORDER BY is_active DESC, name`)).rows) });
});
billingRouter.post('/membership-plans', manage('memberships'), async (req, res) => {
  const d = parse(planBody, req.body);
  const row = await withTenant(A(req).tenantId, async (c) => (await c.query(`INSERT INTO membership_plans (tenant_id,name,kind,price_paise,validity_days,visits_included,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${PLAN}`,
    [A(req).tenantId, d.name, d.kind, d.pricePaise, d.validityDays, d.visitsIncluded, d.isActive])).rows[0]);
  res.status(201).json(row);
});
billingRouter.patch('/membership-plans/:id', manage('memberships'), async (req, res) => {
  const id = parse(uuid, req.params.id); const d = parse(planBody.partial(), req.body);
  const { set, values } = patchSql({ name: d.name, kind: d.kind, price_paise: d.pricePaise, validity_days: d.validityDays, visits_included: d.visitsIncluded, is_active: d.isActive });
  const row = await withTenant(A(req).tenantId, async (c) => (await c.query(`UPDATE membership_plans SET ${set} WHERE id=$1 RETURNING ${PLAN}`, [id, ...values])).rows[0]);
  if (!row) throw notFound('Plan not found'); res.json(row);
});
const MEM = `m.id,m.customer_id AS "customerId",cu.name AS customer,m.plan_name AS "planName",m.starts_on AS "startsOn",m.expires_on AS "expiresOn",m.visits_total AS "visitsTotal",m.visits_used AS "visitsUsed",
  m.invoice_id AS "invoiceId", CASE WHEN m.status='cancelled' THEN 'cancelled' WHEN m.expires_on < (now() AT TIME ZONE '${TZ}')::date THEN 'expired'
    WHEN m.visits_total IS NOT NULL AND m.visits_used >= m.visits_total THEN 'used_up' ELSE 'active' END AS status`;
billingRouter.get('/memberships', view('memberships'), async (req, res) => {
  const f = parse(z.object({ customerId: uuid.optional(), status: z.enum(['active', 'expired', 'used_up', 'cancelled']).optional() }), req.query);
  const rows = await withTenant(A(req).tenantId, async (c) => {
    const all = (await c.query(`SELECT ${MEM} FROM memberships m JOIN customers cu ON cu.id=m.customer_id ${f.customerId ? 'WHERE m.customer_id=$1' : ''} ORDER BY m.created_at DESC LIMIT 300`, f.customerId ? [f.customerId] : [])).rows;
    return f.status ? all.filter((r: any) => r.status === f.status) : all;
  });
  res.json({ items: rows });
});
/** Sells a plan: creates the customer's membership and a matching invoice (optionally with the first payment) in one transaction. */
billingRouter.post('/memberships/sell', manage('memberships'), requirePermission('invoices.manage'), async (req, res) => {
  const d = parse(z.object({ customerId: uuid, planId: uuid, payment: payBody.nullish() }), req.body);
  const out = await withTenant(A(req).tenantId, async (c) => {
    await assertOwn(c, 'customers', d.customerId, 'customer');
    const plan = (await c.query('SELECT * FROM membership_plans WHERE id=$1', [d.planId])).rows[0];
    if (!plan) throw badRequest('Selected plan was not found'); if (!plan.is_active) throw conflict('This plan is no longer on sale');
    const invoiceId = await createInvoice(c, req, { customerId: d.customerId, items: [{ description: plan.name, quantity: 1, unitPricePaise: Number(plan.price_paise) }], discountPaise: 0, taxBps: 0, payment: d.payment ?? null } as any);
    const m = (await c.query(`INSERT INTO memberships (tenant_id,customer_id,plan_id,plan_name,expires_on,visits_total,invoice_id,created_by)
      VALUES ($1,$2,$3,$4,(now() AT TIME ZONE '${TZ}')::date + $5::int,$6,$7,$8) RETURNING id`, [A(req).tenantId, d.customerId, d.planId, plan.name, plan.validity_days, plan.visits_included, invoiceId, A(req).userId])).rows[0];
    await log(req, c, 'membership.sold', 'membership', m.id, { planId: d.planId });
    return { membership: (await c.query(`SELECT ${MEM} FROM memberships m JOIN customers cu ON cu.id=m.customer_id WHERE m.id=$1`, [m.id])).rows[0], invoice: await loadInvoice(c, invoiceId) };
  });
  res.status(201).json(out);
});
billingRouter.post('/memberships/:id/redeem', manage('memberships'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const row = await withTenant(A(req).tenantId, async (c) => {
    const m = (await c.query(`SELECT ${MEM} FROM memberships m JOIN customers cu ON cu.id=m.customer_id WHERE m.id=$1 FOR UPDATE OF m`, [id])).rows[0];
    if (!m) throw notFound('Membership not found');
    if (m.status !== 'active') throw conflict(`This membership is ${m.status.replace('_', ' ')}`, 'not_redeemable');
    await c.query('UPDATE memberships SET visits_used=visits_used+1 WHERE id=$1', [id]); await log(req, c, 'membership.redeemed', 'membership', id);
    return (await c.query(`SELECT ${MEM} FROM memberships m JOIN customers cu ON cu.id=m.customer_id WHERE m.id=$1`, [id])).rows[0];
  });
  res.json(row);
});
billingRouter.post('/memberships/:id/cancel', manage('memberships'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  await withTenant(A(req).tenantId, async (c) => { const r = await c.query(`UPDATE memberships SET status='cancelled' WHERE id=$1`, [id]); if (!r.rowCount) throw notFound('Membership not found'); await log(req, c, 'membership.cancelled', 'membership', id); });
  res.json({ ok: true });
});

// ============================================================ reports
const range = (q: any) => {
  const r = parse(z.object({ from: z.string().date().optional(), to: z.string().date().optional() }), q);
  const to = r.to ?? new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const from = r.from ?? new Date(new Date(to).getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
  if (from > to) throw badRequest('Start date must be before the end date');
  if ((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000 > 400) throw badRequest('Choose a range of 400 days or less');
  return { from, to };
};
const PAY_IN = (a = 'p.paid_at') => `${a} >= ($1::date::timestamp AT TIME ZONE '${TZ}') AND ${a} < (($2::date + 1)::timestamp AT TIME ZONE '${TZ}')`;
billingRouter.get('/reports/summary', view('reports'), async (req, res) => {
  const { from, to } = range(req.query);
  const out = await withTenant(A(req).tenantId, async (c) => {
    const one = async (sql: string) => Number((await c.query(sql, [from, to])).rows[0].n);
    const net = `COALESCE(sum(CASE WHEN p.kind='refund' THEN -p.amount_paise ELSE p.amount_paise END),0)`;
    const created = (t: string) => `SELECT count(*) n FROM ${t} WHERE deleted_at IS NULL AND created_at >= ($1::date::timestamp AT TIME ZONE '${TZ}') AND created_at < (($2::date + 1)::timestamp AT TIME ZONE '${TZ}')`;
    const daily = (await c.query(`SELECT to_char(d::date,'YYYY-MM-DD') AS day, COALESCE((SELECT ${net} FROM payments p WHERE p.voided_at IS NULL AND (p.paid_at AT TIME ZONE '${TZ}')::date = d::date),0)::bigint AS paise
        FROM generate_series($1::date,$2::date,'1 day') d ORDER BY d`, [from, to])).rows.map((r) => ({ day: r.day, paise: Number(r.paise) }));
    const leads = await one(created('leads')); const converted = await one(`SELECT count(*) n FROM leads WHERE deleted_at IS NULL AND status='converted' AND updated_at >= ($1::date::timestamp AT TIME ZONE '${TZ}') AND updated_at < (($2::date + 1)::timestamp AT TIME ZONE '${TZ}')`);
    return {
      from, to, dailyCollections: daily,
      collectedPaise: await one(`SELECT ${net} n FROM payments p WHERE p.voided_at IS NULL AND ${PAY_IN()}`),
      invoicedPaise: await one(`SELECT COALESCE(sum(total_paise),0) n FROM invoices i WHERE status<>'void' AND issue_date BETWEEN $1::date AND $2::date`),
      invoiceCount: await one(`SELECT count(*) n FROM invoices i WHERE status<>'void' AND issue_date BETWEEN $1::date AND $2::date`),
      outstandingPaise: 0, // replaced below with the point-in-time figure
      newCustomers: await one(created('customers')), newLeads: leads, leadsConverted: converted,
      appointments: Object.fromEntries((await c.query(`SELECT status, count(*)::int n FROM appointments a WHERE deleted_at IS NULL AND starts_at >= ($1::date::timestamp AT TIME ZONE '${TZ}') AND starts_at < (($2::date + 1)::timestamp AT TIME ZONE '${TZ}') GROUP BY status`, [from, to])).rows.map((r) => [r.status, r.n])),
      byMethod: (await c.query(`SELECT p.method, ${net}::bigint AS paise FROM payments p WHERE p.voided_at IS NULL AND ${PAY_IN()} GROUP BY p.method ORDER BY 2 DESC`, [from, to])).rows.map((r) => ({ method: r.method, paise: Number(r.paise) })),
      topServices: (await c.query(`SELECT it.description AS name, sum(it.quantity)::int AS count, sum(it.line_total_paise)::bigint AS paise FROM invoice_items it JOIN invoices i ON i.id=it.invoice_id
          WHERE i.status<>'void' AND i.issue_date BETWEEN $1::date AND $2::date GROUP BY it.description ORDER BY 3 DESC LIMIT 8`, [from, to])).rows.map((r) => ({ ...r, paise: Number(r.paise) })),
      staffRevenue: (await c.query(`SELECT u.full_name AS name, sum(it.line_total_paise)::bigint AS paise, count(*)::int AS lines FROM invoice_items it JOIN invoices i ON i.id=it.invoice_id JOIN users u ON u.id=it.staff_user_id
          WHERE i.status<>'void' AND i.issue_date BETWEEN $1::date AND $2::date GROUP BY u.full_name ORDER BY 2 DESC LIMIT 10`, [from, to])).rows.map((r) => ({ ...r, paise: Number(r.paise) })),
    };
  });
  // outstanding is a point-in-time figure, not a period figure
  out.outstandingPaise = await withTenant(A(req).tenantId, async (c) => Number((await c.query(`SELECT COALESCE(sum(total_paise-paid_paise),0) n FROM invoices WHERE status IN ('issued','partially_paid')`)).rows[0].n));
  res.json(out);
});
billingRouter.get('/reports/export/:type', view('reports'), async (req, res) => {
  const type = parse(z.enum(['payments', 'invoices', 'customers', 'leads']), req.params.type); const { from, to } = range(req.query);
  const csv = await withTenant(A(req).tenantId, async (c) => {
    if (type === 'payments') return toCsv(['Date', 'Customer', 'Invoice', 'Kind', 'Method', 'Amount (INR)', 'Reference'], (await c.query(`SELECT p.paid_at,cu.name,i.number,p.kind,p.method,p.amount_paise,p.reference FROM payments p JOIN customers cu ON cu.id=p.customer_id LEFT JOIN invoices i ON i.id=p.invoice_id WHERE p.voided_at IS NULL AND ${PAY_IN()} ORDER BY p.paid_at`, [from, to])).rows.map((r) => [r.paid_at, r.name, r.number, r.kind, r.method, (Number(r.amount_paise) / 100).toFixed(2), r.reference]));
    if (type === 'invoices') return toCsv(['Number', 'Date', 'Customer', 'Status', 'Total (INR)', 'Paid (INR)', 'Due (INR)'], (await c.query(`SELECT i.number,i.issue_date,cu.name,i.status,i.total_paise,i.paid_paise FROM invoices i JOIN customers cu ON cu.id=i.customer_id WHERE i.issue_date BETWEEN $1::date AND $2::date ORDER BY i.created_at`, [from, to])).rows.map((r) => [r.number, r.issue_date.toISOString?.().slice(0, 10) ?? r.issue_date, r.name, r.status, (Number(r.total_paise) / 100).toFixed(2), (Number(r.paid_paise) / 100).toFixed(2), ((Number(r.total_paise) - Number(r.paid_paise)) / 100).toFixed(2)]));
    if (type === 'customers') return toCsv(['Name', 'Mobile', 'Email', 'City', 'Source', 'Created'], (await c.query(`SELECT name,mobile,email,city,source,created_at FROM customers WHERE deleted_at IS NULL AND created_at >= ($1::date::timestamp AT TIME ZONE '${TZ}') AND created_at < (($2::date + 1)::timestamp AT TIME ZONE '${TZ}') ORDER BY created_at`, [from, to])).rows.map((r) => [r.name, r.mobile, r.email, r.city, r.source, r.created_at]));
    return toCsv(['Name', 'Mobile', 'Source', 'Status', 'Created'], (await c.query(`SELECT name,mobile,source,status,created_at FROM leads WHERE deleted_at IS NULL AND created_at >= ($1::date::timestamp AT TIME ZONE '${TZ}') AND created_at < (($2::date + 1)::timestamp AT TIME ZONE '${TZ}') ORDER BY created_at`, [from, to])).rows.map((r) => [r.name, r.mobile, r.source, r.status, r.created_at]));
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${type}-${from}-to-${to}.csv"`); res.send(csv);
});

// ============================================================ notifications (computed live from records; nothing is faked)
billingRouter.get('/notifications', view('notifications'), async (req, res) => {
  const items = await withTenant(A(req).tenantId, async (c) => {
    const n = async (sql: string) => Number((await c.query(sql)).rows[0].n);
    const out: { id: string; kind: string; severity: 'info' | 'warn' | 'danger'; title: string; detail: string; link: string }[] = [];
    const add = (cnt: number, o: Omit<(typeof out)[number], 'detail'> & { detail: (n: number) => string }) => { if (cnt > 0) out.push({ ...o, detail: o.detail(cnt) }); };
    add(await n(`SELECT count(*) n FROM leads WHERE deleted_at IS NULL AND status NOT IN ('converted','lost') AND next_follow_up_at IS NOT NULL AND next_follow_up_at <= now()`), { id: 'followups', kind: 'leads', severity: 'warn', title: 'Lead follow-ups due', detail: (k) => `${k} lead${k > 1 ? 's' : ''} need a follow-up`, link: '/app/leads' });
    add(await n(`SELECT count(*) n FROM appointments WHERE deleted_at IS NULL AND status IN ('scheduled','confirmed') AND starts_at >= now() AND starts_at < now() + interval '24 hours'`), { id: 'appts24', kind: 'appointments', severity: 'info', title: 'Appointments in the next 24 hours', detail: (k) => `${k} upcoming`, link: '/app/appointments' });
    add(await n(`SELECT count(*) n FROM invoices WHERE status IN ('issued','partially_paid') AND due_date IS NOT NULL AND due_date < (now() AT TIME ZONE '${TZ}')::date`), { id: 'overdue', kind: 'invoices', severity: 'danger', title: 'Overdue invoices', detail: (k) => `${k} invoice${k > 1 ? 's are' : ' is'} past the due date`, link: '/app/invoices' });
    add(await n(`SELECT count(*) n FROM inventory_items WHERE is_active AND quantity <= reorder_level`), { id: 'lowstock', kind: 'inventory', severity: 'warn', title: 'Low stock', detail: (k) => `${k} product${k > 1 ? 's are' : ' is'} at or below the reorder level`, link: '/app/inventory' });
    add(await n(`SELECT count(*) n FROM memberships WHERE status='active' AND expires_on BETWEEN (now() AT TIME ZONE '${TZ}')::date AND (now() AT TIME ZONE '${TZ}')::date + 7`), { id: 'memexp', kind: 'memberships', severity: 'info', title: 'Memberships expiring soon', detail: (k) => `${k} expire within 7 days`, link: '/app/memberships' });
    return out;
  });
  res.json({ items });
});
