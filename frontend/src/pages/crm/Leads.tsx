import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, fieldError } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { Button, Card, Empty, ErrorNote, Modal, PageLoader, Pager, SelectField, StatusChip, TextArea, TextField, cx, errText, useAsync, useToast } from '../../components/ui';
import { Pipeline3D } from './Pipeline3D';
import { ConfirmButton, PageHead, SearchBox, Table, Td, fromLocalInput, toLocalInput, useCan, useDebounced } from './kit';

const STATUSES = ['new', 'contacted', 'follow_up', 'appointment_booked', 'converted', 'lost'];
const LABEL: Record<string, string> = { new: 'New', contacted: 'Contacted', follow_up: 'Follow-up', appointment_booked: 'Appointment booked', converted: 'Converted', lost: 'Lost' };
const SOURCES = ['manual', 'instagram', 'facebook', 'whatsapp', 'website', 'referral', 'walk-in', 'google'];

export default function Leads() {
  const can = useCan(); const toast = useToast();
  const [board, setBoard] = useState(false); const [status, setStatus] = useState(''); const [q, setQ] = useState(''); const dq = useDebounced(q); const [page, setPage] = useState(1);
  const list = useAsync(() => api.get<any>(`/leads?page=${page}&limit=${board ? 100 : 20}${status ? `&status=${status}` : ''}${dq ? `&q=${encodeURIComponent(dq)}` : ''}`), [status, dq, page, board]);
  const [edit, setEdit] = useState<any | null>(null); const [view, setView] = useState<string | null>(null);
  const counts = list.data?.counts ?? {}; const all = Object.values(counts).reduce((a: number, b: any) => a + b, 0) as number;
  return (
    <div className="space-y-4 pb-6">
      <PageHead title="Leads" sub="Track enquiries from first contact to customer" action={can('leads.manage') && <Button onClick={() => setEdit({ name: '', mobile: '', email: '', source: 'manual', notes: '', nextFollowUpAt: '' })}>Add lead</Button>} />
      <div className="rise flex flex-wrap gap-2">
        {[['', 'All', all], ...STATUSES.map((s) => [s, LABEL[s], counts[s] ?? 0])].map(([s, l, n]) => (
          <button key={s as string} onClick={() => { setStatus(s as string); setPage(1); }} className={cx('chip !px-3 !py-1.5 text-sm', status === s ? 'border-accent bg-accent/15 text-accent-text' : 'muted hover:bg-white/5')}>{l} <span className="ml-1 faint">{n}</span></button>))}
      </div>
      <div className="rise flex gap-2"><button onClick={() => setBoard(false)} className={cx('chip !px-4 !py-1.5 text-sm', !board && 'border-accent bg-accent/15 text-accent-text')}>List</button>
        <button onClick={() => { setBoard(true); setStatus(''); setPage(1); }} className={cx('chip !px-4 !py-1.5 text-sm', board && 'border-accent bg-accent/15 text-accent-text')}>3D pipeline</button></div>
      {board && list.data && <Pipeline3D leads={list.data.items} canManage={can('leads.manage')} onChanged={list.reload} onOpen={setView} />}
      {!board && <Card className="rise !p-0">
        <div className="border-b hairline p-4"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Search name or mobile" /></div>
        {list.loading && !list.data ? <PageLoader /> : list.error ? <div className="p-4"><ErrorNote error={list.error} /></div> : list.data!.items.length === 0 ? <Empty title="No leads here" text="Add a lead manually. Leads from Meta and WhatsApp can be connected in Integrations." /> : (<>
          <Table head={['Name', 'Mobile', 'Source', 'Status', 'Next follow-up', 'Owner']}>
            {list.data!.items.map((l: any) => (
              <tr key={l.id} className="hover:bg-white/5"><Td><button className="font-medium hover:underline" onClick={() => setView(l.id)}>{l.name}</button></Td><Td>{l.mobile}</Td>
                <Td className="capitalize">{l.source}</Td><Td><StatusChip status={l.status} label={LABEL[l.status]} /></Td><Td>{fmtDateTime(l.nextFollowUpAt)}</Td><Td>{l.assignedName ?? '—'}</Td></tr>))}
          </Table><Pager page={page} pageSize={20} total={list.data!.total} onPage={setPage} /></>)}
      </Card>}
      {edit && <LeadForm init={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); toast('ok', 'Lead saved'); }} />}
      {view && <LeadView id={view} onClose={() => { setView(null); list.reload(); }} onEdit={(l) => { setView(null); setEdit({ ...l, email: l.email ?? '', notes: l.notes ?? '', nextFollowUpAt: toLocalInput(l.nextFollowUpAt) }); }} />}
    </div>
  );
}

function LeadForm({ init, onClose, onSaved }: { init: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(init); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    const body = { name: f.name, mobile: f.mobile, email: f.email || null, source: f.source, notes: f.notes || null, nextFollowUpAt: fromLocalInput(f.nextFollowUpAt) };
    try { f.id ? await api.patch(`/leads/${f.id}`, body) : await api.post('/leads', body); onSaved(); } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title={f.id ? 'Edit lead' : 'Add lead'}>
      <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
        <TextField label="Name" value={f.name} onChange={set('name')} error={fieldError(err, 'name')} autoFocus />
        <TextField label="Mobile" inputMode="tel" value={f.mobile} onChange={set('mobile')} error={fieldError(err, 'mobile')} />
        <TextField label="Email (optional)" type="email" value={f.email} onChange={set('email')} error={fieldError(err, 'email')} />
        <SelectField label="Source" value={f.source} onChange={set('source')}>{SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}</SelectField>
        <TextField label="Next follow-up" type="datetime-local" value={f.nextFollowUpAt} onChange={set('nextFollowUpAt')} />
        <TextArea label="Notes" rows={3} value={f.notes} onChange={set('notes')} />
        <Button type="submit" loading={busy} className="w-full">Save lead</Button>
      </form>
    </Modal>
  );
}

function LeadView({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: (l: any) => void }) {
  const can = useCan(); const toast = useToast(); const nav = useNavigate(); const q = useAsync(() => api.get<any>(`/leads/${id}`), [id]);
  const [note, setNote] = useState(''); const [kind, setKind] = useState('note'); const [lostReason, setLostReason] = useState('');
  const l = q.data;
  const run = async (fn: () => Promise<any>, ok?: string) => { try { await fn(); if (ok) toast('ok', ok); q.reload(); } catch (e) { toast('err', errText(e)); } };
  return (
    <Modal open onClose={onClose} title={l?.name ?? 'Lead'} wide>
      {!l ? <PageLoader /> : <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-3"><StatusChip status={l.status} label={LABEL[l.status]} /><span className="text-sm muted">{l.mobile}{l.email ? ` · ${l.email}` : ''} · via {l.source}</span></div>
        {l.notes && <p className="whitespace-pre-wrap rounded-2xl border hairline bg-white/5 p-4 text-sm">{l.notes}</p>}
        {can('leads.manage') && l.status !== 'converted' && <div className="space-y-3 rounded-2xl border hairline p-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-52"><SelectField label="Move to" value={l.status} onChange={(e) => e.target.value !== 'lost' && run(() => api.patch(`/leads/${id}`, { status: e.target.value }))}>
              {STATUSES.filter((s) => s !== 'converted').map((s) => <option key={s} value={s}>{LABEL[s]}</option>)}</SelectField></div>
            {can('customers.manage') && <Button onClick={() => run(async () => { const r = await api.post(`/leads/${id}/convert`); nav('/app/customers'); void r; }, 'Converted to customer')}>Convert to customer</Button>}
            <Button variant="ghost" onClick={() => onEdit(l)}>Edit</Button>
          </div>
          <div className="flex flex-wrap items-end gap-2"><div className="w-64"><TextField label="Mark as lost — reason" value={lostReason} onChange={(e) => setLostReason(e.target.value)} /></div>
            <Button variant="danger" size="sm" disabled={!lostReason.trim()} onClick={() => run(() => api.patch(`/leads/${id}`, { status: 'lost', lostReason }), 'Marked as lost')}>Mark lost</Button></div>
        </div>}
        {can('leads.manage') && <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (note.trim()) run(async () => { await api.post(`/leads/${id}/activities`, { kind, body: note }); setNote(''); }); }}>
          <div className="w-32"><SelectField label="Log" value={kind} onChange={(e) => setKind(e.target.value)}><option value="note">Note</option><option value="call">Call</option></SelectField></div>
          <div className="min-w-[200px] flex-1"><TextField label="What happened?" value={note} onChange={(e) => setNote(e.target.value)} /></div><Button type="submit" disabled={!note.trim()}>Add</Button></form>}
        <div><h3 className="mb-2 font-semibold">Activity</h3><ul className="space-y-2">{l.activities.map((a: any) => (
          <li key={a.id} className="rounded-2xl border hairline bg-white/5 px-4 py-2.5 text-sm"><span className="chip muted mr-2 capitalize">{a.kind}</span>{a.body}<span className="mt-0.5 block text-xs faint">{a.userName} · {fmtDateTime(a.createdAt)}</span></li>))}</ul></div>
        {can('leads.manage') && <div className="flex justify-end"><ConfirmButton label="Delete lead" onConfirm={() => run(async () => { await api.del(`/leads/${id}`); onClose(); })} /></div>}
      </div>}
    </Modal>
  );
}
