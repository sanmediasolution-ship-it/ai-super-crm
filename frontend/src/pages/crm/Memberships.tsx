import { useState, type FormEvent } from 'react';
import { api, fieldError } from '../../lib/api';
import { fmtDate, inr2, toPaise, fromPaise } from '../../lib/format';
import { Button, Card, Empty, ErrorNote, Modal, PageLoader, SelectField, StatusChip, TextField, errText, useAsync, useToast } from '../../components/ui';
import { ConfirmButton, PageHead, Table, Td, useCan } from './kit';
import { CustomerSelect } from './pickers';
import { METHODS } from './Invoices';

export default function Memberships() {
  const can = useCan(); const toast = useToast(); const [tab, setTab] = useState<'sold' | 'plans'>('sold');
  const plans = useAsync(() => api.get<any>('/membership-plans'), []); const sold = useAsync(() => api.get<any>('/memberships'), []);
  const [plan, setPlan] = useState<any | null>(null); const [sell, setSell] = useState(false);
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast('ok', ok); sold.reload(); } catch (e) { toast('err', errText(e)); } };
  return (
    <div className="space-y-4 pb-6">
      <PageHead title="Memberships & packages" sub="Sell plans, track visits, and redeem them at the counter"
        action={can('memberships.manage') && <div className="flex gap-2"><Button variant="ghost" onClick={() => setPlan({ name: '', kind: 'package', price: '', validityDays: '365', visitsIncluded: '', isActive: true })}>New plan</Button><Button onClick={() => setSell(true)} disabled={!plans.data?.items.some((p: any) => p.isActive)}>Sell a plan</Button></div>} />
      <div className="flex gap-2 px-1" role="tablist">{(['sold', 'plans'] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={tab === t ? 'btn-accent btn-sm' : 'btn-ghost btn-sm'}>{t === 'sold' ? 'Customer plans' : 'Plan catalogue'}</button>)}</div>
      <Card className="rise !p-0">
        {tab === 'sold' ? (sold.loading && !sold.data ? <PageLoader /> : sold.error ? <div className="p-4"><ErrorNote error={sold.error} /></div> : sold.data!.items.length === 0 ? <Empty title="Nothing sold yet" text="Create a plan, then sell it to a customer." /> :
          <Table head={['Customer', 'Plan', 'Visits', 'Valid until', 'Status', '']}>{sold.data!.items.map((m: any) => <tr key={m.id} className="hover:bg-white/5"><Td>{m.customer}</Td><Td>{m.planName}</Td>
            <Td>{m.visitsTotal == null ? `${m.visitsUsed} used` : `${m.visitsTotal - m.visitsUsed} of ${m.visitsTotal} left`}</Td><Td>{fmtDate(m.expiresOn)}</Td><Td><StatusChip status={m.status} /></Td>
            <Td className="space-x-1 text-right">{can('memberships.manage') && m.status === 'active' && <><Button size="sm" onClick={() => act(() => api.post(`/memberships/${m.id}/redeem`), 'Visit redeemed')}>Redeem visit</Button><ConfirmButton label="Cancel" onConfirm={() => act(() => api.post(`/memberships/${m.id}/cancel`), 'Cancelled')} /></>}</Td></tr>)}</Table>)
          : (plans.loading && !plans.data ? <PageLoader /> : plans.data!.items.length === 0 ? <Empty title="No plans yet" text="Add a membership or a service package." /> :
          <Table head={['Plan', 'Type', 'Price', 'Valid for', 'Visits', '']}>{plans.data!.items.map((p: any) => <tr key={p.id} className="hover:bg-white/5"><Td className="font-medium">{p.name}{!p.isActive && <span className="chip muted ml-2">Off sale</span>}</Td><Td className="capitalize">{p.kind}</Td><Td>{inr2(p.pricePaise)}</Td><Td>{p.validityDays} days</Td><Td>{p.visitsIncluded ?? 'Unlimited'}</Td>
            <Td className="text-right">{can('memberships.manage') && <Button size="sm" variant="ghost" onClick={() => setPlan({ ...p, price: fromPaise(p.pricePaise), validityDays: String(p.validityDays), visitsIncluded: p.visitsIncluded ?? '' })}>Edit</Button>}</Td></tr>)}</Table>)}
      </Card>
      {plan && <PlanForm init={plan} onClose={() => setPlan(null)} onSaved={() => { setPlan(null); plans.reload(); toast('ok', 'Plan saved'); }} />}
      {sell && <SellForm plans={plans.data?.items.filter((p: any) => p.isActive) ?? []} onClose={() => setSell(false)} onSaved={() => { setSell(false); sold.reload(); setTab('sold'); toast('ok', 'Plan sold and invoice created'); }} />}
    </div>
  );
}

function PlanForm({ init, onClose, onSaved }: { init: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(init); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false); const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); const price = toPaise(f.price); if (price == null) return setErr(new Error('Enter a price')); setBusy(true);
    const body = { name: f.name, kind: f.kind, pricePaise: price, validityDays: Number(f.validityDays) || 365, visitsIncluded: f.visitsIncluded === '' ? null : Number(f.visitsIncluded), isActive: !!f.isActive };
    try { f.id ? await api.patch(`/membership-plans/${f.id}`, body) : await api.post('/membership-plans', body); onSaved(); } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={f.id ? 'Edit plan' : 'New plan'}>
      <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
        <div className="grid gap-4 sm:grid-cols-2"><TextField label="Name" value={f.name} onChange={set('name')} error={fieldError(err, 'name')} autoFocus />
          <SelectField label="Type" value={f.kind} onChange={set('kind')}><option value="package">Service package</option><option value="membership">Membership</option></SelectField>
          <TextField label="Price (₹)" type="number" min={0} step="0.01" value={f.price} onChange={set('price')} /><TextField label="Valid for (days)" type="number" min={1} value={f.validityDays} onChange={set('validityDays')} />
          <TextField label="Visits included" type="number" min={1} value={f.visitsIncluded} onChange={set('visitsIncluded')} hint="Leave blank for unlimited" /></div>
        {f.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />On sale</label>}
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div>
      </form>
    </Modal>
  );
}

function SellForm({ plans, onClose, onSaved }: { plans: any[]; onClose: () => void; onSaved: () => void }) {
  const [customerId, setC] = useState(''); const [planId, setP] = useState(''); const [pay, setPay] = useState(''); const [method, setM] = useState('upi'); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); if (!customerId || !planId) return setErr(new Error('Choose a customer and a plan')); setBusy(true);
    const amt = toPaise(pay);
    try { await api.post('/memberships/sell', { customerId, planId, payment: amt ? { amountPaise: amt, method } : null }); onSaved(); } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="Sell a plan">
      <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} /><CustomerSelect value={customerId} onChange={setC} />
        <SelectField label="Plan" value={planId} onChange={(e) => setP(e.target.value)}><option value="">Select…</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {inr2(p.pricePaise)}</option>)}</SelectField>
        <div className="grid gap-4 sm:grid-cols-2"><TextField label="Collect now (₹, optional)" type="number" min={0} step="0.01" value={pay} onChange={(e) => setPay(e.target.value)} />
          <SelectField label="Method" value={method} onChange={(e) => setM(e.target.value)}>{METHODS.map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}</SelectField></div>
        <p className="text-xs muted">An invoice for the full plan price is created automatically.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Sell plan</Button></div>
      </form>
    </Modal>
  );
}
