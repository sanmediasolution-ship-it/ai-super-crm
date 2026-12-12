import { useState, type FormEvent } from 'react';
import { api, fieldError } from '../../lib/api';
import { inr } from '../../lib/format';
import { Button, Card, Empty, ErrorNote, Modal, PageLoader, SelectField, StatusChip, TextField, errText, useAsync, useToast } from '../../components/ui';
import { ConfirmButton, PageHead, Table, Td, useCan, useLabel } from './kit';

/* ------------------------------------------------------------ services */
export function Services() {
  const label = useLabel()('services', 'Services'); const can = useCan(); const toast = useToast();
  const list = useAsync(() => api.get<any>('/services'), []); const [edit, setEdit] = useState<any | null>(null);
  return (
    <div className="space-y-4 pb-6">
      <PageHead title={label} sub="What you offer, how long it takes and what it costs" action={can('services.manage') && <Button onClick={() => setEdit({ name: '', category: '', durationMin: 30, price: '0', isActive: true })}>Add</Button>} />
      <Card className="rise !p-0">{list.loading ? <PageLoader /> : list.error ? <div className="p-4"><ErrorNote error={list.error} /></div> : list.data!.items.length === 0 ? <Empty title={`No ${label.toLowerCase()} yet`} text="Add what you offer so appointments and invoices can use it." /> : (
        <Table head={['Name', 'Category', 'Duration', 'Price', 'Status', '']}>{list.data!.items.map((s: any) => (
          <tr key={s.id}><Td className="font-medium">{s.name}</Td><Td>{s.category ?? '—'}</Td><Td>{s.durationMin} min</Td><Td>{inr(s.pricePaise)}</Td><Td><StatusChip status={s.isActive ? 'active' : 'deactivated'} /></Td>
            <Td className="text-right">{can('services.manage') && <span className="flex justify-end gap-1.5"><Button size="sm" variant="ghost" onClick={() => setEdit({ ...s, category: s.category ?? '', price: String(s.pricePaise / 100) })}>Edit</Button>
              <ConfirmButton label="Delete" onConfirm={async () => { try { await api.del(`/services/${s.id}`); list.reload(); } catch (e) { toast('err', errText(e)); } }} /></span>}</Td></tr>))}</Table>)}</Card>
      {edit && <ServiceForm init={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
    </div>
  );
}
function ServiceForm({ init, onClose, onSaved }: { init: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(init); const [err, setErr] = useState<unknown>(null); const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) { e.preventDefault(); setErr(null);
    const body = { name: f.name, category: f.category || null, durationMin: Number(f.durationMin), pricePaise: Math.round(Number(f.price) * 100), isActive: f.isActive };
    if (!Number.isFinite(body.pricePaise)) return setErr(new Error('Enter a valid price'));
    try { f.id ? await api.patch(`/services/${f.id}`, body) : await api.post('/services', body); onSaved(); } catch (x) { setErr(x); } }
  return (
    <Modal open onClose={onClose} title={f.id ? 'Edit' : 'Add'}><form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
      <TextField label="Name" value={f.name} onChange={set('name')} error={fieldError(err, 'name')} autoFocus /><TextField label="Category" value={f.category} onChange={set('category')} />
      <div className="grid grid-cols-2 gap-4"><TextField label="Duration (min)" type="number" min={5} value={f.durationMin} onChange={set('durationMin')} error={fieldError(err, 'durationMin')} /><TextField label="Price (₹)" type="number" min={0} step="0.01" value={f.price} onChange={set('price')} error={fieldError(err, 'pricePaise')} /></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Available for booking</label>
      <Button type="submit" className="w-full">Save</Button></form></Modal>
  );
}

/* ------------------------------------------------------------ branches */
export function Branches() {
  const can = useCan(); const toast = useToast(); const list = useAsync(() => api.get<any>('/branches'), []); const [edit, setEdit] = useState<any | null>(null);
  return (
    <div className="space-y-4 pb-6">
      <PageHead title="Branches" sub="Locations of your business" action={can('branches.manage') && <Button onClick={() => setEdit({ name: '', address: '', phone: '' })}>Add branch</Button>} />
      <div className="rise grid gap-4 md:grid-cols-2 xl:grid-cols-3">{list.loading ? <PageLoader /> : list.data?.items.map((b: any) => (
        <Card key={b.id}><div className="flex items-start justify-between gap-2"><h3 className="font-semibold">{b.name}</h3>{b.isMain && <span className="chip border-accent/50 text-accent-text">Main</span>}</div>
          <p className="mt-2 text-sm muted">{b.address ?? 'No address'}</p><p className="text-sm muted">{b.phone ?? 'No phone'}</p><p className="mt-2 text-xs faint">{b.staffCount} team member{b.staffCount === 1 ? '' : 's'}</p>
          {can('branches.manage') && <div className="mt-3 flex gap-1.5"><Button size="sm" variant="ghost" onClick={() => setEdit({ ...b, address: b.address ?? '', phone: b.phone ?? '' })}>Edit</Button>
            {!b.isMain && <ConfirmButton label="Delete" onConfirm={async () => { try { await api.del(`/branches/${b.id}`); list.reload(); } catch (e) { toast('err', errText(e)); } }} />}</div>}</Card>))}</div>
      {edit && <BranchForm init={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
    </div>
  );
}
function BranchForm({ init, onClose, onSaved }: { init: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(init); const [err, setErr] = useState<unknown>(null); const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) { e.preventDefault(); setErr(null); const body = { name: f.name, address: f.address || null, phone: f.phone || null };
    try { f.id ? await api.patch(`/branches/${f.id}`, body) : await api.post('/branches', body); onSaved(); } catch (x) { setErr(x); } }
  return (<Modal open onClose={onClose} title={f.id ? 'Edit branch' : 'Add branch'}><form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
    <TextField label="Branch name" value={f.name} onChange={set('name')} error={fieldError(err, 'name')} autoFocus /><TextField label="Address" value={f.address} onChange={set('address')} /><TextField label="Phone" value={f.phone} onChange={set('phone')} />
    <Button type="submit" className="w-full">Save</Button></form></Modal>);
}

/* ------------------------------------------------------------ staff */
export function Staff() {
  const can = useCan(); const toast = useToast();
  const data = useAsync(async () => { const [s, r, b] = await Promise.all([api.get<any>('/staff'), api.get<any>('/roles'), api.get<any>('/branches').catch(() => ({ items: [] }))]); return { staff: s.items, roles: r.items, branches: b.items }; }, []);
  const [edit, setEdit] = useState<any | null>(null); const [invite, setInvite] = useState<string | null>(null);
  const act = async (fn: () => Promise<any>, ok: string) => { try { const r = await fn(); toast('ok', ok); if (r?.devInviteUrl) setInvite(r.devInviteUrl); data.reload(); } catch (e) { toast('err', errText(e)); } };
  return (
    <div className="space-y-4 pb-6">
      <PageHead title="Staff" sub="Team members and their access" action={can('staff.manage') && <Button onClick={() => setEdit({ fullName: '', email: '', mobile: '', roleKey: 'receptionist', branchId: '' })}>Invite team member</Button>} />
      {invite && <p className="rise rounded-2xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm">Development mode — email is not configured. Invite link: <a className="break-all underline" href={invite}>{invite}</a></p>}
      <Card className="rise !p-0">{data.loading ? <PageLoader /> : data.error ? <div className="p-4"><ErrorNote error={data.error} /></div> : (
        <Table head={['Name', 'Role', 'Branch', 'Status', '']}>{data.data!.staff.map((s: any) => (
          <tr key={s.id}><Td><span className="font-medium">{s.fullName}</span><span className="block text-xs faint">{s.email}</span></Td><Td>{s.roleName}</Td><Td>{s.branch ?? '—'}</Td>
            <Td>{s.invitePending ? <StatusChip status="pending" label="Invited" /> : <StatusChip status={s.status} />}</Td>
            <Td className="text-right">{can('staff.manage') && !s.isOwner && <span className="flex flex-wrap justify-end gap-1.5">
              <Button size="sm" variant="ghost" onClick={() => setEdit({ ...s, mobile: s.mobile ?? '', branchId: s.branchId ?? '' })}>Edit</Button>
              {s.invitePending && <Button size="sm" variant="ghost" onClick={() => act(() => api.post(`/staff/${s.id}/resend-invite`), 'Invitation sent')}>Resend</Button>}
              <ConfirmButton label="Remove" onConfirm={() => act(() => api.del(`/staff/${s.id}`), 'Removed')} /></span>}</Td></tr>))}</Table>)}</Card>
      {edit && data.data && <StaffForm init={edit} roles={data.data.roles} branches={data.data.branches} onClose={() => setEdit(null)} onSaved={(r) => { setEdit(null); if (r?.devInviteUrl) setInvite(r.devInviteUrl); data.reload(); toast('ok', 'Saved'); }} />}
    </div>
  );
}
function StaffForm({ init, roles, branches, onClose, onSaved }: { init: any; roles: any[]; branches: any[]; onClose: () => void; onSaved: (r: any) => void }) {
  const [f, setF] = useState(init); const [err, setErr] = useState<unknown>(null); const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function submit(e: FormEvent) { e.preventDefault(); setErr(null);
    try { const r = f.id ? await api.patch(`/staff/${f.id}`, { fullName: f.fullName, mobile: f.mobile || null, roleKey: f.roleKey, branchId: f.branchId || null, status: f.status }) : await api.post('/staff', { fullName: f.fullName, email: f.email, mobile: f.mobile || null, roleKey: f.roleKey, branchId: f.branchId || null }); onSaved(r); } catch (x) { setErr(x); } }
  return (<Modal open onClose={onClose} title={f.id ? 'Edit team member' : 'Invite team member'}><form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
    <TextField label="Full name" value={f.fullName} onChange={set('fullName')} error={fieldError(err, 'fullName')} autoFocus />
    {!f.id && <TextField label="Email" type="email" value={f.email} onChange={set('email')} error={fieldError(err, 'email')} hint="They receive a link to set their password" />}
    <TextField label="Mobile" value={f.mobile} onChange={set('mobile')} />
    <SelectField label="Role" value={f.roleKey} onChange={set('roleKey')}>{roles.filter((r) => r.key !== 'owner').map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</SelectField>
    <SelectField label="Branch" value={f.branchId} onChange={set('branchId')}><option value="">—</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</SelectField>
    {f.id && <SelectField label="Access" value={f.status} onChange={set('status')}><option value="active">Active</option><option value="deactivated">Deactivated</option></SelectField>}
    <Button type="submit" className="w-full">{f.id ? 'Save' : 'Send invitation'}</Button></form></Modal>);
}

/* ------------------------------------------------------------ professionals (read only) */
export function Professionals() {
  const label = useLabel()('professionals', 'Professionals'); const list = useAsync(() => api.get<any>('/professionals'), []);
  return (
    <div className="space-y-4 pb-6"><PageHead title={label} sub="Team members available for appointments" />
      <div className="rise grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{list.loading ? <PageLoader /> : list.data?.items.map((p: any) => (
        <Card key={p.id} className="flex items-center gap-4"><span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent/15 font-bold text-accent-text">{p.fullName[0]}</span>
          <span><span className="block font-semibold">{p.fullName}</span><span className="text-sm muted">{p.roleName}{p.branch ? ` · ${p.branch}` : ''}</span></span></Card>))}</div></div>
  );
}
