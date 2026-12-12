import { useState, type FormEvent } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import { api, downloadFile, fieldError } from '../../lib/api';
import { fmtDate, fmtDateTime, inr2, toPaise } from '../../lib/format';
import { Button, Card, Empty, ErrorNote, Modal, PageLoader, Pager, SelectField, StatusChip, TextField, errText, useAsync, useToast } from '../../components/ui';
import { ConfirmButton, PageHead, SearchBox, Table, Td, useCan, useDebounced } from './kit';
import { CustomerSelect } from './pickers';

export const METHODS = ['cash', 'upi', 'card', 'bank', 'other'];

export function PayForm({ invoice, customerId, onClose, onSaved }: { invoice?: any; customerId?: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ customerId: customerId ?? '', amount: invoice ? String(invoice.duePaise / 100) : '', method: 'upi', kind: invoice ? 'payment' : 'advance', reference: '' });
  const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); const amountPaise = toPaise(f.amount);
    if (!amountPaise) return setErr(new Error('Enter an amount'));
    setBusy(true);
    try { await api.post('/payments', { invoiceId: invoice?.id ?? null, customerId: invoice ? undefined : f.customerId || null, amountPaise, method: f.method, kind: f.kind, reference: f.reference || null }); onSaved(); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={invoice ? `Record payment · ${invoice.number}` : 'Record advance'}>
      <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
        {invoice ? <p className="text-sm muted">{invoice.customer} · balance due <b className="text-ink">{inr2(invoice.duePaise)}</b></p> : <CustomerSelect value={f.customerId} onChange={(v) => setF({ ...f, customerId: v })} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Amount (₹)" type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} error={fieldError(err, 'amountPaise')} autoFocus />
          <SelectField label="Method" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{METHODS.map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}</SelectField>
          {invoice && <SelectField label="Type" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="payment">Payment</option><option value="refund">Refund</option></SelectField>}
          <TextField label="Reference (optional)" placeholder="UPI ref / cheque no." value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
        </div>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div>
      </form>
    </Modal>
  );
}

export default function Invoices() {
  const can = useCan(); const toast = useToast();
  const [q, setQ] = useState(''); const dq = useDebounced(q); const [page, setPage] = useState(1); const [status, setStatus] = useState('');
  const list = useAsync(() => api.get<any>(`/invoices?page=${page}&limit=20${status ? `&status=${status}` : ''}${dq ? `&q=${encodeURIComponent(dq)}` : ''}`), [dq, page, status]);
  const [creating, setCreating] = useState(false); const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="space-y-4 pb-6">
      <PageHead title="Invoices" sub={list.data ? `Billed ${inr2(list.data.billedPaise)} · Outstanding ${inr2(list.data.duePaise)}` : ' '} action={can('invoices.manage') && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New invoice</Button>} />
      <Card className="rise !p-0">
        <div className="flex flex-wrap gap-3 border-b hairline p-4"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Invoice no., name or mobile" />
          <select aria-label="Status filter" className="input !w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option><option value="issued">Issued</option><option value="partially_paid">Part paid</option><option value="paid">Paid</option><option value="void">Void</option></select></div>
        {list.loading && !list.data ? <PageLoader /> : list.error ? <div className="p-4"><ErrorNote error={list.error} /></div> : list.data!.items.length === 0 ? <Empty title="No invoices" text="Create an invoice from services or products." /> : (<>
          <Table head={['Invoice', 'Date', 'Customer', 'Total', 'Due', 'Status']}>
            {list.data!.items.map((i: any) => <tr key={i.id} className="hover:bg-white/5">
              <Td><button className="font-medium hover:underline" onClick={() => setOpen(i.id)}>{i.number}</button></Td><Td>{fmtDate(i.issueDate)}</Td><Td>{i.customer}</Td>
              <Td>{inr2(i.totalPaise)}</Td><Td>{i.status === 'void' ? '—' : inr2(i.duePaise)}</Td><Td><StatusChip status={i.status} /></Td></tr>)}
          </Table><Pager page={page} pageSize={20} total={list.data!.total} onPage={setPage} /></>)}
      </Card>
      {creating && <InvoiceForm onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); list.reload(); toast('ok', 'Invoice created'); setOpen(id); }} />}
      {open && <InvoiceView id={open} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </div>
  );
}

function InvoiceView({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const can = useCan(); const toast = useToast(); const d = useAsync(() => api.get<any>(`/invoices/${id}`), [id]); const [pay, setPay] = useState(false);
  const inv = d.data;
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); toast('ok', ok); d.reload(); onChanged(); } catch (e) { toast('err', errText(e)); } };
  return (
    <Modal open onClose={onClose} title={inv ? `Invoice ${inv.number}` : 'Invoice'} wide>
      {!inv ? <PageLoader /> : <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-medium">{inv.customer} <span className="muted">· {inv.customerMobile}</span></p><p className="text-xs muted">Issued {fmtDate(inv.issueDate)}{inv.dueDate ? ` · due ${fmtDate(inv.dueDate)}` : ''}</p></div><StatusChip status={inv.status} /></div>
        <Table head={['Item', 'Qty', 'Rate', 'Amount']}>{inv.items.map((it: any) => <tr key={it.id}><Td>{it.description}{it.staff && <span className="ml-2 text-xs muted">by {it.staff}</span>}</Td><Td>{it.quantity}</Td><Td>{inr2(it.unitPricePaise)}</Td><Td>{inr2(it.lineTotalPaise)}</Td></tr>)}</Table>
        <dl className="ml-auto max-w-xs space-y-1 text-sm">
          <div className="flex justify-between"><dt className="muted">Subtotal</dt><dd>{inr2(inv.subtotalPaise)}</dd></div>
          {inv.discountPaise > 0 && <div className="flex justify-between"><dt className="muted">Discount</dt><dd>−{inr2(inv.discountPaise)}</dd></div>}
          {inv.taxPaise > 0 && <div className="flex justify-between"><dt className="muted">Tax ({inv.taxBps / 100}%)</dt><dd>{inr2(inv.taxPaise)}</dd></div>}
          <div className="flex justify-between border-t hairline pt-1 font-semibold"><dt>Total</dt><dd>{inr2(inv.totalPaise)}</dd></div>
          <div className="flex justify-between"><dt className="muted">Paid</dt><dd>{inr2(inv.paidPaise)}</dd></div>
          <div className="flex justify-between font-semibold"><dt>Balance due</dt><dd>{inr2(inv.duePaise)}</dd></div>
        </dl>
        {inv.payments.length > 0 && <div><h3 className="mb-1 text-sm font-medium">Payments</h3><ul className="divide-y hairline text-sm">{inv.payments.map((p: any) => <li key={p.id} className="flex items-center justify-between gap-2 py-2">
          <span className={p.voidedAt ? 'line-through muted' : ''}>{fmtDateTime(p.paidAt)} · {p.method.toUpperCase()} · {p.kind}{p.reference ? ` · ${p.reference}` : ''}</span>
          <span className="flex items-center gap-2"><b className={p.voidedAt ? 'line-through muted' : ''}>{p.kind === 'refund' ? '−' : ''}{inr2(p.amountPaise)}</b>
            {!p.voidedAt && can('payments.manage') && <ConfirmButton label="Void" onConfirm={() => act(() => api.post(`/payments/${p.id}/void`), 'Payment voided')} />}</span></li>)}</ul></div>}
        {inv.notes && <p className="text-sm muted">{inv.notes}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => downloadFile(`/invoices/${id}/pdf`, `${inv.number}.pdf`).catch((e) => toast('err', errText(e)))}><Download className="h-4 w-4" />PDF</Button>
          {inv.status !== 'void' && can('invoices.manage') && <ConfirmButton label="Void invoice" onConfirm={() => act(() => api.post(`/invoices/${id}/void`), 'Invoice voided')} />}
          {inv.status !== 'void' && inv.duePaise > 0 && can('payments.manage') && <Button onClick={() => setPay(true)}>Record payment</Button>}
          {inv.status !== 'void' && inv.paidPaise > 0 && can('payments.manage') && <Button variant="ghost" onClick={() => setPay(true)}>Refund…</Button>}
        </div>
      </div>}
      {pay && inv && <PayForm invoice={inv} onClose={() => setPay(false)} onSaved={() => { setPay(false); d.reload(); onChanged(); toast('ok', 'Payment saved'); }} />}
    </Modal>
  );
}

type Line = { key: number; kind: 'service' | 'product' | 'custom'; refId: string; description: string; quantity: string; price: string; staffId: string };
let k = 1;
function InvoiceForm({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const can = useCan(); const services = useAsync(() => api.get<any>('/services'), []); const stock = useAsync(() => api.get<any>('/inventory'), []).data; const team = useAsync(() => api.get<any>('/professionals'), []).data;
  const [customerId, setCustomerId] = useState(''); const [lines, setLines] = useState<Line[]>([{ key: k++, kind: 'service', refId: '', description: '', quantity: '1', price: '', staffId: '' }]);
  const [discount, setDiscount] = useState(''); const [tax, setTax] = useState(''); const [dueDate, setDueDate] = useState(''); const [notes, setNotes] = useState('');
  const [payNow, setPayNow] = useState(''); const [method, setMethod] = useState('upi'); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const svc = services.data?.items ?? []; const prods = (stock?.items ?? []).filter((p: any) => p.isActive);
  const upd = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const priceOf = (l: Line) => l.price !== '' ? toPaise(l.price) ?? 0 : l.kind === 'service' ? svc.find((s: any) => s.id === l.refId)?.pricePaise ?? 0 : l.kind === 'product' ? prods.find((p: any) => p.id === l.refId)?.pricePaise ?? 0 : 0;
  const subtotal = lines.reduce((a, l) => a + priceOf(l) * (Number(l.quantity) || 0), 0);
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null);
    if (!customerId) return setErr(new Error('Choose a customer'));
    const items = lines.map((l) => ({ serviceId: l.kind === 'service' ? l.refId || null : null, inventoryItemId: l.kind === 'product' ? l.refId || null : null, staffUserId: l.staffId || null,
      description: l.kind === 'custom' ? l.description : l.description || null, quantity: Number(l.quantity) || 1, ...(l.price !== '' || l.kind === 'custom' ? { unitPricePaise: toPaise(l.price) ?? 0 } : {}) }));
    const pay = toPaise(payNow);
    setBusy(true);
    try {
      const r = await api.post<any>('/invoices', { customerId, items, discountPaise: toPaise(discount) ?? 0, ...(tax !== '' ? { taxBps: Math.round(Number(tax) * 100) } : {}), dueDate: dueDate || null, notes: notes || null,
        payment: pay ? { amountPaise: pay, method } : null });
      onSaved(r.id);
    } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="New invoice" wide>
      <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
        <CustomerSelect value={customerId} onChange={setCustomerId} />
        <div className="space-y-3">{lines.map((l) => (
          <div key={l.key} className="grid gap-2 rounded-2xl border hairline p-3 sm:grid-cols-12">
            <select aria-label="Line type" className="input sm:col-span-2" value={l.kind} onChange={(e) => upd(l.key, { kind: e.target.value as Line['kind'], refId: '', price: '' })}><option value="service">Service</option><option value="product">Product</option><option value="custom">Custom</option></select>
            {l.kind === 'custom' ? <input aria-label="Description" className="input sm:col-span-4" placeholder="Description" value={l.description} onChange={(e) => upd(l.key, { description: e.target.value })} />
              : <select aria-label="Item" className="input sm:col-span-4" value={l.refId} onChange={(e) => upd(l.key, { refId: e.target.value, price: '' })}><option value="">Select…</option>
                {(l.kind === 'service' ? svc : prods).map((x: any) => <option key={x.id} value={x.id}>{x.name} · {inr2(x.pricePaise)}{l.kind === 'product' ? ` (${x.quantity} in stock)` : ''}</option>)}</select>}
            <input aria-label="Quantity" className="input sm:col-span-1" type="number" min={1} value={l.quantity} onChange={(e) => upd(l.key, { quantity: e.target.value })} />
            <input aria-label="Price" className="input sm:col-span-2" type="number" min={0} step="0.01" placeholder={l.kind === 'custom' ? 'Price ₹' : inr2(priceOf(l)).replace('₹', '')} value={l.price} onChange={(e) => upd(l.key, { price: e.target.value })} />
            <select aria-label="Staff" className="input sm:col-span-2" value={l.staffId} onChange={(e) => upd(l.key, { staffId: e.target.value })}><option value="">Staff (optional)</option>{team?.items?.map((s: any) => <option key={s.id} value={s.id}>{s.fullName}</option>)}</select>
            <button type="button" aria-label="Remove line" className="btn-ghost btn-sm sm:col-span-1" disabled={lines.length === 1} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}><Trash2 className="h-4 w-4" /></button>
          </div>))}
          <Button type="button" variant="ghost" size="sm" onClick={() => setLines([...lines, { key: k++, kind: 'service', refId: '', description: '', quantity: '1', price: '', staffId: '' }])}><Plus className="h-4 w-4" />Add line</Button></div>
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField label="Discount (₹)" type="number" min={0} step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} error={fieldError(err, 'discountPaise')} />
          <TextField label="Tax % (blank = default)" type="number" min={0} max={100} step="0.01" value={tax} onChange={(e) => setTax(e.target.value)} />
          <TextField label="Due date" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>
        {can('payments.manage') && <div className="grid gap-4 sm:grid-cols-2"><TextField label="Collect now (₹, optional)" type="number" min={0} step="0.01" value={payNow} onChange={(e) => setPayNow(e.target.value)} />
          <SelectField label="Method" value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}</SelectField></div>}
        <TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <div className="flex items-center justify-between"><p className="text-sm muted">Subtotal before discount &amp; tax: <b className="text-ink">{inr2(subtotal)}</b></p>
          <div className="flex gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Create invoice</Button></div></div>
      </form>
    </Modal>
  );
}
