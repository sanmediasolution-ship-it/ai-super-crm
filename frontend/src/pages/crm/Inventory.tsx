import { useState, type FormEvent } from 'react';
import { api, fieldError } from '../../lib/api';
import { fmtDateTime, inr2, toPaise, fromPaise } from '../../lib/format';
import { Button, Card, Empty, ErrorNote, Modal, PageLoader, SelectField, StatusChip, TextField, errText, useAsync, useToast } from '../../components/ui';
import { PageHead, Table, Td, useCan } from './kit';

const blank = { name: '', sku: '', unit: 'pcs', quantity: '0', reorderLevel: '0', cost: '', price: '', isActive: true };

export default function Inventory() {
  const can = useCan(); const toast = useToast(); const list = useAsync(() => api.get<any>('/inventory'), []);
  const [edit, setEdit] = useState<any | null>(null); const [stock, setStock] = useState<any | null>(null); const [hist, setHist] = useState<any | null>(null);
  return (
    <div className="space-y-4 pb-6">
      <PageHead title="Inventory" sub={list.data ? `${list.data.items.length} products · ${list.data.lowCount} low on stock` : ' '} action={can('inventory.manage') && <Button onClick={() => setEdit({ ...blank })}>Add product</Button>} />
      <Card className="rise !p-0">
        {list.loading && !list.data ? <PageLoader /> : list.error ? <div className="p-4"><ErrorNote error={list.error} /></div> : list.data!.items.length === 0 ? <Empty title="No products yet" text="Add the products you use or sell to track stock." /> : (
          <Table head={['Product', 'SKU', 'In stock', 'Reorder at', 'Cost', 'Price', '']}>
            {list.data!.items.map((p: any) => <tr key={p.id} className="hover:bg-white/5">
              <Td><button className="font-medium hover:underline" onClick={() => setHist(p)}>{p.name}</button>{!p.isActive && <span className="chip muted ml-2">Inactive</span>}</Td><Td>{p.sku ?? '—'}</Td>
              <Td>{p.quantity} {p.unit} {p.low && <StatusChip status="follow_up" label="Low" />}</Td><Td>{p.reorderLevel}</Td><Td>{inr2(p.costPaise)}</Td><Td>{inr2(p.pricePaise)}</Td>
              <Td className="space-x-1 text-right">{can('inventory.manage') && <><Button size="sm" variant="ghost" onClick={() => setStock(p)}>Stock</Button>
                <Button size="sm" variant="ghost" onClick={() => setEdit({ ...p, sku: p.sku ?? '', quantity: String(p.quantity), reorderLevel: String(p.reorderLevel), cost: fromPaise(p.costPaise), price: fromPaise(p.pricePaise) })}>Edit</Button></>}</Td></tr>)}
          </Table>)}
      </Card>
      {edit && <ProductForm init={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); toast('ok', 'Product saved'); }} />}
      {stock && <StockForm item={stock} onClose={() => setStock(null)} onSaved={() => { setStock(null); list.reload(); toast('ok', 'Stock updated'); }} />}
      {hist && <History item={hist} onClose={() => setHist(null)} />}
    </div>
  );
}

function ProductForm({ init, onClose, onSaved }: { init: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(init); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false); const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    const body: any = { name: f.name, sku: f.sku || null, unit: f.unit, reorderLevel: Number(f.reorderLevel) || 0, costPaise: toPaise(f.cost || '0') ?? 0, pricePaise: toPaise(f.price || '0') ?? 0, isActive: !!f.isActive };
    if (!f.id) body.quantity = Number(f.quantity) || 0;
    try { f.id ? await api.patch(`/inventory/${f.id}`, body) : await api.post('/inventory', body); onSaved(); } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={f.id ? 'Edit product' : 'Add product'}>
      <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Name" value={f.name} onChange={set('name')} error={fieldError(err, 'name')} autoFocus /><TextField label="SKU (optional)" value={f.sku} onChange={set('sku')} />
          {!f.id && <TextField label="Opening stock" type="number" min={0} value={f.quantity} onChange={set('quantity')} />}
          <TextField label="Unit" value={f.unit} onChange={set('unit')} /><TextField label="Reorder level" type="number" min={0} value={f.reorderLevel} onChange={set('reorderLevel')} />
          <TextField label="Cost price (₹)" type="number" min={0} step="0.01" value={f.cost} onChange={set('cost')} /><TextField label="Selling price (₹)" type="number" min={0} step="0.01" value={f.price} onChange={set('price')} />
        </div>
        {f.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />Active (available for sale)</label>}
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div>
      </form>
    </Modal>
  );
}

function StockForm({ item, onClose, onSaved }: { item: any; onClose: () => void; onSaved: () => void }) {
  const [reason, setReason] = useState('purchase'); const [qty, setQty] = useState(''); const [note, setNote] = useState(''); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); const n = Math.trunc(Number(qty));
    if (!n) return setErr(new Error('Enter a quantity'));
    setBusy(true);
    try { await api.post(`/inventory/${item.id}/stock`, { delta: reason === 'usage' ? -Math.abs(n) : reason === 'purchase' ? Math.abs(n) : n, reason, note: note || null }); onSaved(); } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={`Update stock · ${item.name}`}>
      <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} /><p className="text-sm muted">Currently {item.quantity} {item.unit}</p>
        <SelectField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)}><option value="purchase">Purchase / restock (adds)</option><option value="usage">Used in services (removes)</option><option value="adjustment">Correction (use − to remove)</option></SelectField>
        <TextField label="Quantity" type="number" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus /><TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Update</Button></div>
      </form>
    </Modal>
  );
}

function History({ item, onClose }: { item: any; onClose: () => void }) {
  const h = useAsync(() => api.get<any>(`/inventory/${item.id}/movements`), [item.id]);
  return (
    <Modal open onClose={onClose} title={`${item.name} · stock history`}>
      {h.loading ? <PageLoader /> : h.error ? <ErrorNote error={h.error} /> : h.data!.items.length === 0 ? <Empty title="No movements yet" /> :
        <ul className="divide-y hairline text-sm">{h.data!.items.map((m: any) => <li key={m.id} className="flex justify-between gap-3 py-2"><span>{fmtDateTime(m.createdAt)} · {m.reason}{m.note ? ` · ${m.note}` : ''}{m.user ? ` · ${m.user}` : ''}</span><b className={m.delta < 0 ? 'text-danger' : 'text-ok'}>{m.delta > 0 ? '+' : ''}{m.delta}</b></li>)}</ul>}
    </Modal>
  );
}
void errText;
