import { useState, type FormEvent } from 'react';
import { api, fieldError } from '../../lib/api';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { Button, Card, Empty, ErrorNote, Modal, PageLoader, Pager, StatusChip, TextArea, TextField, SelectField, errText, useAsync, useToast } from '../../components/ui';
import { ConfirmButton, PageHead, SearchBox, Table, Td, useCan, useDebounced, useLabel } from './kit';

const blank = { name: '', mobile: '', email: '', gender: '', dateOfBirth: '', city: '', address: '', source: '', tags: '', notes: '', whatsappOptOut: false };

export default function Customers() {
  const label = useLabel()('customers', 'Customers'); const can = useCan(); const toast = useToast();
  const [q, setQ] = useState(''); const dq = useDebounced(q); const [page, setPage] = useState(1);
  const list = useAsync(() => api.get<any>(`/customers?page=${page}&limit=20${dq ? `&q=${encodeURIComponent(dq)}` : ''}`), [dq, page]);
  const [edit, setEdit] = useState<any | null>(null); const [view, setView] = useState<string | null>(null);
  const one = label.replace(/s$/, '');
  return (
    <div className="space-y-4 pb-6">
      <PageHead title={label} sub={`${list.data?.total ?? 0} ${label.toLowerCase()}`} action={can('customers.manage') && <Button onClick={() => setEdit({ ...blank })}>Add {one.toLowerCase()}</Button>} />
      <Card className="rise !p-0">
        <div className="border-b hairline p-4"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search name, mobile or email" /></div>
        {list.loading && !list.data ? <PageLoader /> : list.error ? <div className="p-4"><ErrorNote error={list.error} /></div> : list.data!.items.length === 0 ? (
          <Empty title={dq ? 'No matches' : `No ${label.toLowerCase()} yet`} text={dq ? 'Try a different search.' : `Add your first ${one.toLowerCase()} or convert a lead.`} />) : (<>
          <Table head={['Name', 'Mobile', 'City', 'Visits', 'Last visit', '']}>
            {list.data!.items.map((c: any) => (
              <tr key={c.id} className="hover:bg-white/5">
                <Td><button className="text-left font-medium hover:underline" onClick={() => setView(c.id)}>{c.name}</button>{c.tags.length > 0 && <span className="ml-2 inline-flex gap-1">{c.tags.slice(0, 2).map((t: string) => <span key={t} className="chip muted">{t}</span>)}</span>}</Td>
                <Td>{c.mobile}</Td><Td>{c.city ?? '—'}</Td><Td>{c.visits}</Td><Td>{fmtDate(c.lastVisit)}</Td>
                <Td className="text-right">{can('customers.manage') && <Button size="sm" variant="ghost" onClick={() => setEdit({ ...c, email: c.email ?? '', gender: c.gender ?? '', dateOfBirth: c.dateOfBirth?.slice(0, 10) ?? '', city: c.city ?? '', address: c.address ?? '', source: c.source ?? '', tags: c.tags.join(', '), notes: c.notes ?? '' })}>Edit</Button>}</Td>
              </tr>))}
          </Table>
          <Pager page={page} pageSize={20} total={list.data!.total} onPage={setPage} /></>)}
      </Card>
      {edit && <CustomerForm init={edit} label={one} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); toast('ok', `${one} saved`); }} />}
      {view && <CustomerView id={view} label={one} onClose={() => setView(null)} onDeleted={() => { setView(null); list.reload(); }} />}
    </div>
  );
}

function CustomerForm({ init, label, onClose, onSaved }: { init: any; label: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(init); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    const body = { name: f.name, mobile: f.mobile, email: f.email || null, gender: f.gender || null, dateOfBirth: f.dateOfBirth || null, city: f.city || null, address: f.address || null,
      source: f.source || null, tags: String(f.tags).split(',').map((t) => t.trim()).filter(Boolean), notes: f.notes || null, whatsappOptOut: !!f.whatsappOptOut };
    try { f.id ? await api.patch(`/customers/${f.id}`, body) : await api.post('/customers', body); onSaved(); } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={f.id ? `Edit ${label.toLowerCase()}` : `Add ${label.toLowerCase()}`} wide>
      <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Full name" value={f.name} onChange={set('name')} error={fieldError(err, 'name')} autoFocus />
          <TextField label="Mobile" inputMode="tel" value={f.mobile} onChange={set('mobile')} error={fieldError(err, 'mobile')} />
          <TextField label="Email (optional)" type="email" value={f.email} onChange={set('email')} error={fieldError(err, 'email')} />
          <SelectField label="Gender" value={f.gender} onChange={set('gender')}><option value="">—</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></SelectField>
          <TextField label="Date of birth" type="date" value={f.dateOfBirth} onChange={set('dateOfBirth')} />
          <TextField label="City" value={f.city} onChange={set('city')} />
          <TextField label="Source" placeholder="Instagram, referral…" value={f.source} onChange={set('source')} />
          <TextField label="Tags" hint="Comma separated" value={f.tags} onChange={set('tags')} />
        </div>
        <TextField label="Address" value={f.address} onChange={set('address')} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.whatsappOptOut} onChange={(e) => setF({ ...f, whatsappOptOut: e.target.checked })} />Do not send automatic WhatsApp messages (reminders, birthday wishes)</label>
        <TextArea label="Notes" rows={3} value={f.notes} onChange={set('notes')} />
        <Button type="submit" loading={busy} className="w-full">Save</Button>
      </form>
    </Modal>
  );
}

function CustomerView({ id, label, onClose, onDeleted }: { id: string; label: string; onClose: () => void; onDeleted: () => void }) {
  const can = useCan(); const toast = useToast(); const q = useAsync(() => api.get<any>(`/customers/${id}`), [id]);
  async function del() { try { await api.del(`/customers/${id}`); toast('ok', `${label} removed`); onDeleted(); } catch (e) { toast('err', errText(e)); } }
  const c = q.data;
  return (
    <Modal open onClose={onClose} title={c?.name ?? label} wide>
      {!c ? <PageLoader /> : <div className="space-y-5">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          {[['Mobile', c.mobile], ['Email', c.email], ['City', c.city], ['Gender', c.gender], ['Birthday', c.dateOfBirth && fmtDate(c.dateOfBirth)], ['Source', c.source]].map(([k, v]) => (
            <div key={k as string}><dt className="text-xs faint">{k}</dt><dd className="font-medium">{(v as string) || '—'}</dd></div>))}
        </dl>
        {c.notes && <p className="whitespace-pre-wrap rounded-2xl border hairline bg-white/5 p-4 text-sm">{c.notes}</p>}
        <div><h3 className="mb-2 font-semibold">Appointment history</h3>
          {c.appointments.length === 0 ? <p className="text-sm muted">No appointments yet.</p> : <ul className="divide-y hairline rounded-2xl border hairline">{c.appointments.map((a: any) => (
            <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm"><span><span className="font-medium">{a.service ?? 'Appointment'}</span><span className="block text-xs faint">{fmtDateTime(a.startsAt)}{a.staff ? ` · ${a.staff}` : ''}</span></span><StatusChip status={a.status} /></li>))}</ul>}</div>
        {can('customers.manage') && <div className="flex justify-end"><ConfirmButton label={`Delete ${label.toLowerCase()}`} onConfirm={del} /></div>}
      </div>}
    </Modal>
  );
}
