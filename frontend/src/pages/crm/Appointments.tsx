import { useState, type FormEvent } from 'react';
import { api, fieldError } from '../../lib/api';
import { fmtDate, inr } from '../../lib/format';
import { Button, Card, Empty, ErrorNote, Modal, PageLoader, SelectField, StatusChip, TextArea, TextField, cx, errText, useAsync, useToast } from '../../components/ui';
import { ConfirmButton, PageHead, dayKey, fmtTime, fromLocalInput, toLocalInput, useCan, useLabel } from './kit';

export const APPT_LABEL: Record<string, string> = { scheduled: 'Scheduled', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show' };
const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

/** Shared appointment editor used by the list, the calendar and the customer screens. */
export function AppointmentForm({ init, onClose, onSaved }: { init: any; onClose: () => void; onSaved: () => void }) {
  const label = useLabel(); const can = useCan(); const toast = useToast();
  const lists = useAsync(async () => {
    const [c, s, p, b] = await Promise.all([
      can('customers.view') ? api.get<any>('/customers?limit=100') : Promise.resolve({ items: [] }),
      api.get<any>('/services').catch(() => ({ items: [] })), api.get<any>('/professionals').catch(() => ({ items: [] })), api.get<any>('/branches').catch(() => ({ items: [] }))]);
    return { customers: c.items, services: s.items.filter((x: any) => x.isActive), pros: p.items, branches: b.items };
  }, []);
  const [f, setF] = useState(init); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    const body: any = { customerId: f.customerId, serviceId: f.serviceId || null, staffUserId: f.staffUserId || null, branchId: f.branchId || null, startsAt: fromLocalInput(f.startsAt), notes: f.notes || null };
    if (f.endsAt) body.endsAt = fromLocalInput(f.endsAt); if (f.id) body.status = f.status;
    try { f.id ? await api.patch(`/appointments/${f.id}`, body) : await api.post('/appointments', body); toast('ok', 'Appointment saved'); onSaved(); } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  const d = lists.data;
  return (
    <Modal open onClose={onClose} title={f.id ? `Edit ${label('appointments', 'appointment').toLowerCase()}` : `New ${label('appointments', 'appointment').toLowerCase().replace(/s$/, '')}`} wide>
      {!d ? <PageLoader /> : <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label={label('customers', 'Customer').replace(/s$/, '')} value={f.customerId} onChange={set('customerId')} error={fieldError(err, 'customerId')}><option value="">Select…</option>{d.customers.map((c: any) => <option key={c.id} value={c.id}>{c.name} · {c.mobile}</option>)}</SelectField>
          <SelectField label="Service" value={f.serviceId} onChange={(e) => { const sv = d.services.find((x: any) => x.id === e.target.value); setF({ ...f, serviceId: e.target.value, endsAt: sv && f.startsAt ? toLocalInput(new Date(new Date(f.startsAt).getTime() + sv.durationMin * 60000).toISOString()) : f.endsAt }); }}>
            <option value="">—</option>{d.services.map((s: any) => <option key={s.id} value={s.id}>{s.name} ({s.durationMin} min · {inr(s.pricePaise)})</option>)}</SelectField>
          <TextField label="Starts" type="datetime-local" value={f.startsAt} onChange={set('startsAt')} error={fieldError(err, 'startsAt')} />
          <TextField label="Ends" type="datetime-local" value={f.endsAt} onChange={set('endsAt')} hint="Leave empty to use the service duration" />
          <SelectField label="Assigned to" value={f.staffUserId} onChange={set('staffUserId')}><option value="">Unassigned</option>{d.pros.map((p: any) => <option key={p.id} value={p.id}>{p.fullName} ({p.roleName})</option>)}</SelectField>
          <SelectField label="Branch" value={f.branchId} onChange={set('branchId')}><option value="">—</option>{d.branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}</SelectField>
          {f.id && <SelectField label="Status" value={f.status} onChange={set('status')}>{Object.entries(APPT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>}
        </div>
        <TextArea label="Notes" rows={3} value={f.notes} onChange={set('notes')} />
        <div className="flex gap-2"><Button type="submit" loading={busy} className="flex-1">Save</Button>
          {f.id && <ConfirmButton label="Delete" onConfirm={async () => { try { await api.del(`/appointments/${f.id}`); onSaved(); } catch (x) { toast('err', errText(x)); } }} />}</div>
      </form>}
    </Modal>
  );
}
export const newAppt = (start?: Date) => ({ customerId: '', serviceId: '', staffUserId: '', branchId: '', startsAt: toLocalInput((start ?? new Date()).toISOString()), endsAt: '', notes: '' });
export const editAppt = (a: any) => ({ ...a, serviceId: a.serviceId ?? '', staffUserId: a.staffUserId ?? '', branchId: a.branchId ?? '', startsAt: toLocalInput(a.startsAt), endsAt: toLocalInput(a.endsAt), notes: a.notes ?? '' });

export default function Appointments() {
  const label = useLabel()('appointments', 'Appointments'); const can = useCan(); const toast = useToast();
  const [range, setRange] = useState<'today' | 'week' | 'upcoming' | 'past'>('today'); const [status, setStatus] = useState('');
  const now = new Date(); const from = range === 'today' ? startOfDay(now) : range === 'past' ? addDays(now, -90) : range === 'week' ? startOfDay(now) : now;
  const to = range === 'today' ? addDays(startOfDay(now), 1) : range === 'week' ? addDays(startOfDay(now), 7) : range === 'past' ? now : addDays(now, 365);
  const list = useAsync(() => api.get<any>(`/appointments?from=${from.toISOString()}&to=${to.toISOString()}${status ? `&status=${status}` : ''}`), [range, status]);
  const [edit, setEdit] = useState<any | null>(null);
  const quick = async (a: any, s: string) => { try { await api.patch(`/appointments/${a.id}`, { status: s }); list.reload(); } catch (e) { toast('err', errText(e)); } };
  const items: any[] = list.data?.items ?? []; const days = [...new Set(items.map((a) => dayKey(a.startsAt)))];
  if (range === 'past') days.reverse();
  return (
    <div className="space-y-4 pb-6">
      <PageHead title={label} action={can('appointments.manage') && <Button onClick={() => setEdit(newAppt())}>New</Button>} />
      <div className="rise flex flex-wrap items-center gap-2">
        {(['today', 'week', 'upcoming', 'past'] as const).map((r) => <button key={r} onClick={() => setRange(r)} className={cx('chip !px-3 !py-1.5 text-sm capitalize', range === r ? 'border-accent bg-accent/15 text-accent-text' : 'muted hover:bg-white/5')}>{r === 'week' ? 'Next 7 days' : r}</button>)}
        <div className="ml-auto w-44"><select aria-label="Status" className="input !py-2" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{Object.entries(APPT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      </div>
      {list.loading && !list.data ? <PageLoader /> : list.error ? <ErrorNote error={list.error} /> : items.length === 0 ? <Card className="rise"><Empty title="Nothing scheduled" text="Pick another range or create a new one." /></Card> :
        days.map((d) => (
          <Card key={d} className="rise !p-0"><h2 className="border-b hairline px-5 py-3 text-sm font-semibold">{fmtDate(new Date(d).toISOString())}</h2>
            <ul className="divide-y hairline">{items.filter((a) => dayKey(a.startsAt) === d).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                <span className="w-28 text-sm font-semibold">{fmtTime(a.startsAt)}–{fmtTime(a.endsAt)}</span>
                <span className="min-w-[140px] flex-1"><span className="block font-medium">{a.customer}</span><span className="text-xs faint">{a.service ?? 'No service'}{a.staff ? ` · ${a.staff}` : ''}{a.onGoogle ? ' · On Google Calendar' : ''}</span>{a.googleError && <span role="alert" className="block text-xs text-warn">Calendar sync failed: {a.googleError} <button className="underline" onClick={async () => { try { await api.post(`/appointments/${a.id}/sync-calendar`); } catch (e) { toast('err', errText(e)); } list.reload(); }}>Retry</button></span>}</span>
                <StatusChip status={a.status} label={APPT_LABEL[a.status]} />
                {can('appointments.manage') && <span className="flex gap-1.5">
                  {a.status === 'scheduled' && <Button size="sm" variant="ghost" onClick={() => quick(a, 'confirmed')}>Confirm</Button>}
                  {['scheduled', 'confirmed'].includes(a.status) && <Button size="sm" variant="ghost" onClick={() => quick(a, 'completed')}>Complete</Button>}
                  <Button size="sm" variant="ghost" onClick={() => setEdit(editAppt(a))}>Edit</Button></span>}
              </li>))}</ul></Card>))}
      {edit && <AppointmentForm init={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
    </div>
  );
}
