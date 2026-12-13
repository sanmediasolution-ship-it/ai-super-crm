import { useState } from 'react';
import { CheckCircle2, Download, ShieldCheck } from 'lucide-react';
import { api, downloadFile, ApiError, fieldError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, inr, STATUS_LABEL } from '../lib/format';
import { Button, Card, ErrorNote, Modal, PageLoader, StatusChip, TextField, errText, useAsync, useToast, Empty } from '../components/ui';

type Sub = { plan: { name: string; pricePaise: number; listPricePaise?: number | null; periodMonths: number; trialDays: number; features: string[] }; status: string; effectiveStatus: string; hasAccess: boolean; remainingDays: number;
  accessUntil: string | null; trialStart: string | null; trialEnd: string | null; periodEnd: string | null; cancelledAt: string | null; billing: { name: string | null; email: string | null; gstin: string | null; address: string | null };
  paymentsEnabled: boolean; canManage: boolean };
type Pay = { id: string; kind: string; amount_paise: number; status: string; method: string | null; invoice_number: string | null; paid_at: string | null; period_end: string | null; failure_reason: string | null; created_at: string };

declare global { interface Window { Razorpay?: new (o: any) => { open: () => void; on: (e: string, cb: (r: any) => void) => void } } }
function loadRazorpay() {
  return new Promise<boolean>((resolve) => {
    if (window.Razorpay) return resolve(true);
    const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve(true); s.onerror = () => resolve(false); document.body.appendChild(s);
  });
}

export default function Subscription() {
  const { refresh } = useAuth(); const toast = useToast();
  const sub = useAsync(() => api.get<Sub>('/subscription'), []);
  const pays = useAsync(() => api.get<{ payments: Pay[] }>('/subscription/payments'), []);
  const plans = useAsync(() => api.get<{ edition: string; current: string; plans: { code: string; name: string; tier: string; price_paise: number; list_price_paise: number | null; period_months: number; features: string[] }[] }>('/subscription/plans'), []);
  const [busy, setBusy] = useState(false); const [cancel, setCancel] = useState(false); const [billingOpen, setBillingOpen] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const reloadAll = async () => { sub.reload(); pays.reload(); plans.reload(); await refresh(); };

  async function pay() {
    setBusy(true); setErr(null);
    try {
      const o = await api.post<{ orderId: string; amount: number; currency: string; keyId: string; prefill: any; description: string }>('/subscription/checkout');
      if (!(await loadRazorpay())) throw new ApiError(0, 'checkout_unavailable', 'Could not load the payment window. Check your connection and try again.');
      const rz = new window.Razorpay!({
        key: o.keyId, order_id: o.orderId, amount: o.amount, currency: o.currency, name: 'AI SUPER CRM', description: o.description, prefill: o.prefill, theme: { color: '#c8ee4a' },
        // The browser's success callback is NOT trusted: the server verifies the signature before activating anything.
        handler: async (r: any) => {
          try { await api.post('/subscription/verify', r); toast('ok', 'Payment verified. Subscription active.'); await reloadAll(); }
          catch (e) { toast('err', errText(e)); await reloadAll(); }
        },
        modal: { ondismiss: () => setBusy(false) },
      });
      rz.on('payment.failed', () => { toast('err', 'Payment failed. You have not been charged for a subscription period.'); void reloadAll(); });
      rz.open();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }

  async function switchPlan(code: string) {
    try { await api.put('/subscription/plan', { planCode: code }); toast('ok', 'Plan changed'); await reloadAll(); } catch (e) { toast('err', errText(e)); }
  }
  async function doCancel() {
    try { await api.post('/subscription/cancel'); toast('ok', 'Subscription cancelled. Access continues until the end of the period.'); setCancel(false); await reloadAll(); }
    catch (e) { toast('err', errText(e)); }
  }

  if (sub.loading) return <PageLoader />;
  if (sub.error || !sub.data) return <ErrorNote error={sub.error} />;
  const s = sub.data;
  const live = s.effectiveStatus === 'active';
  const ctaLabel = live ? 'Renew now' : s.effectiveStatus === 'cancelled' ? 'Resubscribe' : 'Subscribe';

  return (
    <div className="space-y-4 pb-6">
      <h1 className="rise px-1 text-3xl font-bold tracking-tight">Subscription</h1>
      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="rise lg:col-span-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="text-xs muted">Current plan</p><h2 className="mt-0.5 text-xl font-semibold">{s.plan.name}</h2></div>
            <StatusChip status={s.effectiveStatus} />
          </div>
          <p className="mt-4">{s.plan.listPricePaise ? <span className="mr-2 text-lg muted line-through">{inr(s.plan.listPricePaise)}</span> : null}<span className="text-4xl font-bold">{inr(s.plan.pricePaise)}</span><span className="muted"> / {s.plan.periodMonths === 12 ? 'year' : s.plan.periodMonths === 1 ? 'month' : s.plan.periodMonths + ' months'}</span></p>
          <ul className="mt-4 space-y-2 text-sm">{s.plan.features.map((f) => <li key={f} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" />{f}</li>)}</ul>

          <dl className="mt-6 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {[['Trial start', fmtDate(s.trialStart)], ['Trial end', fmtDate(s.trialEnd)], ['Remaining days', String(s.remainingDays)], ['Status', STATUS_LABEL[s.effectiveStatus] ?? s.effectiveStatus]].map(([k, v]) => (
              <div key={k} className="rounded-2xl border hairline bg-white/5 p-3"><dt className="text-[11px] muted">{k}</dt><dd className="mt-0.5 font-semibold">{v}</dd></div>))}
          </dl>
          {s.periodEnd && <p className="mt-3 text-sm muted">Paid period ends <b className="text-ink">{fmtDate(s.periodEnd)}</b>.</p>}
          {s.status === 'cancelled' && <p className="mt-3 text-sm text-warn">Cancelled — access continues until {fmtDate(s.accessUntil)}.</p>}

          <div className="mt-6 space-y-3">
            <ErrorNote error={err} />
            {s.canManage ? (<div className="flex flex-wrap gap-3">
              <Button loading={busy} onClick={pay} disabled={!s.paymentsEnabled} className="px-6">{ctaLabel} · {inr(s.plan.pricePaise)}</Button>
              {s.status !== 'cancelled' && s.effectiveStatus !== 'suspended' && (s.effectiveStatus === 'active' || s.effectiveStatus === 'trial') && <Button variant="ghost" onClick={() => setCancel(true)}>Cancel subscription</Button>}
              <Button variant="ghost" onClick={() => setBillingOpen(true)}>Billing information</Button></div>)
              : <p className="text-sm muted">Only the account owner can manage billing.</p>}
            {!s.paymentsEnabled && <p className="rounded-2xl border border-warn/40 bg-warn/10 px-4 py-2.5 text-xs text-warn">Online payments are awaiting configuration on this platform. Contact support to subscribe.</p>}
            <p className="flex items-center gap-1.5 text-xs faint"><ShieldCheck className="h-3.5 w-3.5" />Payments by Razorpay: UPI, cards and net banking. Every payment is verified on our server.</p>
          </div>
        </Card>

        <Card className="rise lg:col-span-2">
          <h2 className="mb-1 font-semibold">Billing details</h2><p className="mb-3 text-xs muted">Printed on your invoices.</p>
          <dl className="space-y-2 text-sm">{[['Name', s.billing.name], ['Email', s.billing.email], ['GSTIN', s.billing.gstin], ['Address', s.billing.address]].map(([k, v]) => (
            <div key={k as string} className="flex justify-between gap-4"><dt className="muted">{k}</dt><dd className="text-right">{v || '—'}</dd></div>))}</dl>
          <p className="mt-5 border-t hairline pt-4 text-xs faint">This is your CRM subscription. Charges your own customers pay you are separate and handled in the Payments module. WhatsApp, AI and voice usage are billed separately in future.</p>
        </Card>
      </div>

      {s.canManage && (plans.data?.plans.length ?? 0) > 1 && !live && (
        <Card className="rise"><h2 className="font-semibold">Choose your plan</h2><p className="mb-3 mt-1 text-xs muted">Pick before you pay. The selected plan is what you are charged for.</p>
          <div className="grid gap-3 sm:grid-cols-2">{plans.data!.plans.map((p) => { const on = plans.data!.current === p.code; return (
            <button key={p.code} onClick={() => !on && switchPlan(p.code)} aria-pressed={on} className={'rounded-2xl border p-4 text-left transition ' + (on ? 'border-accent bg-accent/10' : 'hairline bg-white/5 hover:bg-white/10')}>
              <span className="block font-semibold">{p.name}</span><span className="mt-1 block text-2xl font-bold">{p.list_price_paise ? <span className="mr-2 text-sm font-normal muted line-through">{inr(p.list_price_paise)}</span> : null}{inr(p.price_paise)}<span className="text-sm font-normal muted"> / {p.period_months === 12 ? 'year' : p.period_months === 1 ? 'month' : p.period_months + ' months'}</span></span>
              {p.period_months === 12 && <span className="mt-1 block text-xs text-accent-text">Billed once a year</span>}</button>); })}</div></Card>)}

      <Card className="rise !p-0">
        <h2 className="px-6 pb-2 pt-5 font-semibold">Payment history</h2>
        {pays.loading ? <PageLoader /> : (pays.data?.payments.length ?? 0) === 0 ? <Empty title="No payments yet" text="Your payments and invoices will appear here." /> : (
          <div className="table-wrap"><table className="w-full">
            <thead><tr className="border-b hairline"><th className="th">Date</th><th className="th">Invoice</th><th className="th">Amount</th><th className="th">Status</th><th className="th">Method</th><th className="th" /></tr></thead>
            <tbody>{pays.data!.payments.map((p) => (<tr key={p.id} className="border-b hairline last:border-0">
              <td className="td">{fmtDate(p.paid_at ?? p.created_at)}</td><td className="td">{p.invoice_number ?? '—'}</td><td className="td">{inr(p.amount_paise)}</td>
              <td className="td"><StatusChip status={p.status} />{p.failure_reason && <span className="ml-2 text-xs faint">{p.failure_reason}</span>}</td><td className="td capitalize">{p.method ?? '—'}</td>
              <td className="td text-right">{p.status === 'paid' && <Button variant="ghost" size="sm" onClick={() => downloadFile(`/subscription/payments/${p.id}/invoice`, `${p.invoice_number}.pdf`).catch((e) => toast('err', errText(e)))}><Download className="h-3.5 w-3.5" />Invoice</Button>}</td></tr>))}</tbody></table></div>)}
      </Card>

      <Modal open={cancel} onClose={() => setCancel(false)} title="Cancel subscription?">
        <p className="text-sm muted">You keep access until {fmtDate(s.accessUntil ?? s.periodEnd ?? s.trialEnd)}. Your data is retained, and you can resubscribe any time.</p>
        <div className="mt-5 flex justify-end gap-3"><Button variant="ghost" onClick={() => setCancel(false)}>Keep subscription</Button><Button variant="danger" onClick={doCancel}>Yes, cancel</Button></div>
      </Modal>
      <BillingModal open={billingOpen} onClose={() => setBillingOpen(false)} initial={s.billing} onSaved={() => { sub.reload(); }} />
    </div>
  );
}

function BillingModal({ open, onClose, initial, onSaved }: { open: boolean; onClose: () => void; initial: Sub['billing']; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: initial.name ?? '', email: initial.email ?? '', gstin: initial.gstin ?? '', address: initial.address ?? '' });
  const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  async function save() { setBusy(true); setErr(null); try { await api.put('/subscription/billing', f); toast('ok', 'Billing information updated'); onSaved(); onClose(); } catch (e) { setErr(e); } finally { setBusy(false); } }
  return (
    <Modal open={open} onClose={onClose} title="Billing information">
      <div className="space-y-4"><ErrorNote error={err} />
        <TextField label="Billing name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={fieldError(err, 'name')} />
        <TextField label="Billing email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} error={fieldError(err, 'email')} />
        <TextField label="GSTIN (optional)" value={f.gstin} onChange={(e) => setF({ ...f, gstin: e.target.value })} error={fieldError(err, 'gstin')} />
        <TextField label="Address" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
        <div className="flex justify-end gap-3"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></div></div>
    </Modal>
  );
}
