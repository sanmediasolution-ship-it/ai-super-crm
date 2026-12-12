export const inr = (paise: number | null | undefined) =>
  paise == null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(paise / 100);
export const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const fmtDateTime = (d?: string | null) => (d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const bytes = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${(n / 1e6).toFixed(1)} MB`);
export const STATUS_LABEL: Record<string, string> = {
  trial: 'Trial', active: 'Active', payment_pending: 'Payment pending', expired: 'Expired', issued: 'Issued', partially_paid: 'Part paid', void: 'Void', used_up: 'Used up', cancelled: 'Cancelled', suspended: 'Suspended',
};
export const inr2 = (paise: number | null | undefined) =>
  paise == null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100);
/** "499" or "499.50" typed by a person -> integer paise (null when invalid). */
export const toPaise = (v: string | number) => { const n = Number(v); return v === '' || !Number.isFinite(n) || n < 0 ? null : Math.round(n * 100); };
export const fromPaise = (p: number) => String(p / 100);
