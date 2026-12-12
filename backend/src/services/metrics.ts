import type { Db } from '../db.js';

/** Real, computed dashboard numbers. A widget whose title has no entry here is shown as "coming soon", never with a fake value. */
export async function dashboardMetrics(c: Db): Promise<Record<string, number>> {
  const q = async (sql: string) => Number((await c.query(sql)).rows[0].n);
  const apptByService = (pat: string, when: string) => q(`SELECT count(*) n FROM appointments a LEFT JOIN services s ON s.id=a.service_id
     WHERE a.deleted_at IS NULL AND a.status NOT IN ('cancelled','no_show') AND ${when} AND (s.name ILIKE '%${pat}%' OR s.category ILIKE '%${pat}%')`);
  const upcoming = `a.starts_at >= now()`;
  const m: Record<string, number> = {
    customers: await q(`SELECT count(*) n FROM customers WHERE deleted_at IS NULL`),
    appointments_today: await q(`SELECT count(*) n FROM appointments WHERE deleted_at IS NULL AND status NOT IN ('cancelled','no_show')
       AND starts_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'
       AND starts_at < (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 day') AT TIME ZONE 'Asia/Kolkata'`),
    appointments_upcoming: await q(`SELECT count(*) n FROM appointments WHERE deleted_at IS NULL AND status IN ('scheduled','confirmed') AND starts_at >= now()`),
    appointments_completed: await q(`SELECT count(*) n FROM appointments WHERE deleted_at IS NULL AND status='completed'`),
    staff: await q(`SELECT count(*) n FROM users WHERE deleted_at IS NULL AND status='active'`),
    services: await q(`SELECT count(*) n FROM services WHERE deleted_at IS NULL AND is_active`),
    service_categories: await q(`SELECT count(DISTINCT category) n FROM services WHERE deleted_at IS NULL AND category IS NOT NULL`),
    followups_due: await q(`SELECT count(*) n FROM leads WHERE deleted_at IS NULL AND status NOT IN ('converted','lost') AND next_follow_up_at IS NOT NULL AND next_follow_up_at <= now() + interval '1 day'`),
    bridal: await apptByService('bridal', upcoming.replace('a.', 'a.')),
    event: await apptByService('event', upcoming),
    trial: await apptByService('trial', upcoming),
    touchup: await apptByService('touch', upcoming),
    // Phase 3 (all money in paise)
    collected_month: await q(`SELECT COALESCE(sum(CASE WHEN kind='refund' THEN -amount_paise ELSE amount_paise END),0) n FROM payments WHERE voided_at IS NULL
       AND paid_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`),
    collected_today: await q(`SELECT COALESCE(sum(CASE WHEN kind='refund' THEN -amount_paise ELSE amount_paise END),0) n FROM payments WHERE voided_at IS NULL
       AND paid_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'`),
    outstanding: await q(`SELECT COALESCE(sum(total_paise-paid_paise),0) n FROM invoices WHERE status IN ('issued','partially_paid')`),
    advances: await q(`SELECT COALESCE(sum(amount_paise),0) n FROM payments WHERE kind='advance' AND invoice_id IS NULL AND voided_at IS NULL`),
    memberships_active: await q(`SELECT count(*) n FROM memberships WHERE status='active' AND expires_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date AND (visits_total IS NULL OR visits_used < visits_total)`),
    plans_active: await q(`SELECT count(*) n FROM membership_plans WHERE is_active`),
    package_balance: await q(`SELECT COALESCE(sum(visits_total-visits_used),0) n FROM memberships WHERE status='active' AND visits_total IS NOT NULL AND expires_on >= (now() AT TIME ZONE 'Asia/Kolkata')::date`),
    loyalty: await q(`SELECT COALESCE(sum(points),0) n FROM loyalty_ledger`),
    product_sales_month: await q(`SELECT COALESCE(sum(it.line_total_paise),0) n FROM invoice_items it JOIN invoices i ON i.id=it.invoice_id WHERE it.inventory_item_id IS NOT NULL AND i.status<>'void'
       AND i.issue_date >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::date`),
    inventory_items: await q(`SELECT count(*) n FROM inventory_items WHERE is_active`),
    stock_alerts: await q(`SELECT count(*) n FROM inventory_items WHERE is_active AND quantity <= reorder_level`),
    staff_revenue_month: await q(`SELECT COALESCE(sum(it.line_total_paise),0) n FROM invoice_items it JOIN invoices i ON i.id=it.invoice_id WHERE it.staff_user_id IS NOT NULL AND i.status<>'void'
       AND i.issue_date >= date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata')::date`),
  };
  return m;
}

/** Widget title -> metric key. Titles not listed here need data this product does not store yet (e.g. photos, documents). */
export const TITLE_METRIC: Record<string, string> = {
  'Total Patients': 'customers', 'Total Clients': 'customers', 'Total Customers': 'customers',
  "Today's Appointments": 'appointments_today', 'Doctors': 'staff', 'Stylists': 'staff', 'Artist Allocation': 'staff',
  'Departments': 'service_categories', 'Services': 'services', 'Package Details': 'services', 'Makeup Packages': 'services',
  'Follow-ups': 'followups_due', 'Follow-up Schedule': 'followups_due',
  'Consultation History': 'appointments_completed', 'Procedure History': 'appointments_completed', 'Treatment Records': 'appointments_completed',
  'Customer Visits': 'appointments_completed', 'Customer History': 'appointments_completed',
  'Event Scheduling': 'appointments_upcoming',
  'Payments': 'collected_month', 'Daily Collections': 'collected_today', 'Pending Payments': 'outstanding', 'Remaining Payments': 'outstanding', 'Advance Payments': 'advances', 'Booking Advance': 'advances',
  'Memberships': 'memberships_active', 'Service Packages': 'plans_active', 'Package Balances': 'package_balance', 'Loyalty Points': 'loyalty',
  'Product Sales': 'product_sales_month', 'Inventory': 'inventory_items', 'Stock Alerts': 'stock_alerts', 'Staff Revenue': 'staff_revenue_month',
  'Bridal Bookings': 'bridal', 'Event Bookings': 'event', 'Trial Sessions': 'trial', 'Touch-up Appointments': 'touchup',
};

/** Metrics that are money (paise); the UI formats them as rupees. */
export const INR_METRICS = new Set(['collected_month', 'collected_today', 'outstanding', 'advances', 'product_sales_month', 'staff_revenue_month']);
