import type { Db } from '../db.js';
import { config } from '../config.js';
import { audit } from './audit.js';
import { sendTemplate } from './email.js';
import { dateIN, inr } from '../utils/format.js';

export type SubStatus = 'trial' | 'active' | 'payment_pending' | 'expired' | 'cancelled' | 'suspended';

export type SubRow = {
  status: SubStatus;
  trial_start: Date | null; trial_end: Date | null;
  current_period_start: Date | null; current_period_end: Date | null;
};

const ms = (d: Date | null) => (d ? new Date(d).getTime() : 0);

/** Pure function: what access does this subscription grant right now? */
export function resolveAccess(sub: SubRow, now = new Date()) {
  const t = now.getTime();
  let effective: SubStatus = sub.status;
  let accessUntil: Date | null = null;
  let hasAccess = false;

  switch (sub.status) {
    case 'trial':
      accessUntil = sub.trial_end;
      hasAccess = !!sub.trial_start && t < ms(sub.trial_end);
      if (!hasAccess) effective = 'expired';
      break;
    case 'active':
      accessUntil = sub.current_period_end;
      hasAccess = t < ms(sub.current_period_end);
      if (!hasAccess) effective = 'expired';
      break;
    case 'cancelled': {
      accessUntil = sub.current_period_end && ms(sub.current_period_end) > ms(sub.trial_end) ? sub.current_period_end : sub.trial_end;
      hasAccess = t < ms(accessUntil);
      break;
    }
    case 'payment_pending':
    case 'expired':
    case 'suspended':
      hasAccess = false;
      break;
  }
  const remainingDays = hasAccess && accessUntil ? Math.max(0, Math.ceil((ms(accessUntil) - t) / 86_400_000)) : 0;
  return { effective, hasAccess, accessUntil, remainingDays };
}

/** Status a suspended/paused account should return to when reactivated. */
export function statusAfterReactivation(sub: { last_payment_at: Date | null } & SubRow, now = new Date()): SubStatus {
  const t = now.getTime();
  if (sub.last_payment_at && t < ms(sub.current_period_end)) return 'active';
  if (t < ms(sub.trial_end)) return 'trial';
  return 'expired';
}

export async function activateTrial(c: Db, tenantId: string, trialDays?: number) {
  const { rows } = await c.query(
    `SELECT s.id, p.trial_days FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.tenant_id=$1`, [tenantId]);
  const days = trialDays ?? rows[0].trial_days;
  const { rows: out } = await c.query(
    `UPDATE subscriptions SET status='trial', trial_start=now(), trial_end=now() + make_interval(days => $2)
     WHERE tenant_id=$1 RETURNING trial_start, trial_end`, [tenantId, days]);
  return { ...out[0], trialDays: days as number };
}

type PaymentRow = {
  id: string; tenant_id: string; subscription_id: string; amount_paise: number; status: string; plan_id: string;
};

/**
 * Idempotently marks a payment as paid and extends the subscription.
 * Called from server-side signature verification and from the Razorpay webhook; whichever arrives first wins.
 */
export async function applyPaymentSuccess(
  c: Db, paymentRowId: string, info: { paymentId: string; method?: string; raw?: unknown; actor?: string },
): Promise<{ applied: boolean }> {
  const { rows } = await c.query<PaymentRow>(`SELECT * FROM subscription_payments WHERE id=$1 FOR UPDATE`, [paymentRowId]);
  const pay = rows[0];
  if (!pay) throw new Error('payment row not found');
  if (pay.status === 'paid') return { applied: false };

  const { rows: subRows } = await c.query(
    `SELECT s.*, p.period_months FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.id=$1 FOR UPDATE`, [pay.subscription_id]);
  const sub = subRows[0];
  const wasPaidBefore = !!sub.last_payment_at;

  const now = new Date();
  const stillActive = sub.status === 'active' && sub.current_period_end && new Date(sub.current_period_end) > now;
  const periodStart = stillActive ? new Date(sub.current_period_end) : now;
  const { rows: pe } = await c.query(`SELECT ($1::timestamptz + make_interval(months => $2)) AS end`, [periodStart, sub.period_months]);
  const periodEnd: Date = pe[0].end;
  const { rows: inv } = await c.query(`SELECT nextval('subscription_invoice_seq') AS n`);
  const invoiceNumber = `ASC-${now.getUTCFullYear()}-${String(inv[0].n).padStart(6, '0')}`;

  await c.query(
    `UPDATE subscription_payments SET status='paid', razorpay_payment_id=$2, method=$3, invoice_number=$4, paid_at=now(),
       period_start=$5, period_end=$6, failure_reason=NULL, raw=COALESCE($7::jsonb, raw), kind=$8 WHERE id=$1`,
    [pay.id, info.paymentId, info.method ?? null, invoiceNumber, periodStart, periodEnd,
     info.raw ? JSON.stringify(info.raw) : null, wasPaidBefore ? 'renewal' : 'initial']);
  // A suspended account stays suspended: payment is recorded but access is a super-admin decision.
  const newStatus = sub.status === 'suspended' ? 'suspended' : 'active';
  await c.query(
    `UPDATE subscriptions SET status=$2, current_period_start=$3, current_period_end=$4, last_payment_at=now(), cancelled_at=NULL WHERE id=$1`,
    [sub.id, newStatus, periodStart, periodEnd]);

  await audit(c, { tenantId: pay.tenant_id, actorType: info.actor ? 'user' : 'system', action: 'subscription.payment_success',
    entityType: 'subscription_payment', entityId: pay.id, meta: { invoiceNumber, amount_paise: pay.amount_paise, paymentId: info.paymentId } });

  const { rows: owner } = await c.query(
    `SELECT u.email, u.full_name, t.name AS business FROM users u JOIN tenants t ON t.id=u.tenant_id
     WHERE u.tenant_id=$1 AND u.is_owner AND u.deleted_at IS NULL`, [pay.tenant_id]);
  if (owner[0]) {
    const vars = { name: owner[0].full_name, business: owner[0].business, amount: inr(pay.amount_paise),
      invoice_number: invoiceNumber, period_end: dateIN(periodEnd) };
    // fire-and-forget; email failures never fail the payment
    void sendTemplate('payment_successful', owner[0].email, vars, pay.tenant_id);
    if (!wasPaidBefore) void sendTemplate('subscription_activated', owner[0].email, vars, pay.tenant_id);
  }
  return { applied: true };
}

export async function applyPaymentFailure(c: Db, paymentRowId: string, reason: string, raw?: unknown) {
  const { rows } = await c.query<PaymentRow>(`SELECT * FROM subscription_payments WHERE id=$1 FOR UPDATE`, [paymentRowId]);
  const pay = rows[0];
  if (!pay || pay.status === 'paid' || pay.status === 'failed') return { applied: false };
  await c.query(`UPDATE subscription_payments SET status='failed', failure_reason=$2, raw=COALESCE($3::jsonb, raw) WHERE id=$1`,
    [pay.id, reason, raw ? JSON.stringify(raw) : null]);
  const { rows: subRows } = await c.query(`SELECT * FROM subscriptions WHERE id=$1 FOR UPDATE`, [pay.subscription_id]);
  const access = resolveAccess(subRows[0]);
  if (!access.hasAccess && subRows[0].status !== 'suspended') {
    await c.query(`UPDATE subscriptions SET status='payment_pending' WHERE id=$1`, [pay.subscription_id]);
  }
  await audit(c, { tenantId: pay.tenant_id, actorType: 'system', action: 'subscription.payment_failed', entityType: 'subscription_payment', entityId: pay.id, meta: { reason } });
  const { rows: owner } = await c.query(
    `SELECT u.email, u.full_name, t.name AS business FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE u.tenant_id=$1 AND u.is_owner AND u.deleted_at IS NULL`, [pay.tenant_id]);
  if (owner[0]) void sendTemplate('payment_failed', owner[0].email,
    { name: owner[0].full_name, business: owner[0].business, amount: inr(pay.amount_paise), link: `${config.APP_URL}/app/subscription` }, pay.tenant_id);
  return { applied: true };
}
