import { useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '../lib/api';
import { bytes, fmtDate, fmtDateTime, inr, STATUS_LABEL } from '../lib/format';
import { Button, Card, Empty, ErrorNote, Modal, PageLoader, Pager, SelectField, StatusChip, TextArea, TextField, cx, errText, useAsync, useToast } from '../components/ui';

const CAT: Record<string, string> = { doctor: 'Doctors & Clinics', pmu: 'PMU', mehendi: 'Mehendi', makeup: 'Makeup', salon: 'Salons' };
const qs = (o: Record<string, string | number | undefined>) => Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
const Title = ({ children, right }: { children: string; right?: React.ReactNode }) => <div className="rise mb-4 flex flex-wrap items-center justify-between gap-3 px-1"><h1 className="text-3xl font-bold tracking-tight">{children}</h1>{right}</div>;

function csvDownload(name: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]); const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const blob = new Blob([[keys.join(','), ...rows.map((r) => keys.map((k) => esc(r[k])).join(','))].join('\n')], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
}

// ------------------------------------------------------------------ overview
export function Overview() {
  const q = useAsync(() => api.get('/admin/dashboard'), []);
  if (q.loading) return <PageLoader />; if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const d = q.data;
  const tiles: [string, string | number, string?][] = [
    ['Registered businesses', d.businesses], ['Active subscriptions', d.active], ['Trial accounts', d.trial], ['Expired', d.expired], ['Cancelled', d.cancelled], ['Suspended', d.suspended],
    ['Monthly recurring revenue', inr(d.mrrPaise)], ['Annual recurring revenue', inr(d.arrPaise)], ['New registrations (30d)', d.newRegistrations], ['Renewals (30d)', d.renewals], ['Failed payments (30d)', d.failedPayments], ['Awaiting email verification', d.pending_verification],
  ];
  const max = Math.max(1, ...Object.values<number>(d.byCategory));
  return (
    <div className="pb-6"><Title>Overview</Title>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">{tiles.map(([k, v], i) => (<Card key={k} className={cx('rise !p-5', i === 6 && '!bg-accent/15')}><p className="text-xs muted">{k}</p><p className="mt-1 text-2xl font-bold sm:text-3xl">{v}</p></Card>))}</div>
      <Card className="rise mt-4"><h2 className="mb-4 font-semibold">Businesses by profession</h2>
        <ul className="space-y-3">{Object.entries(d.byCategory as Record<string, number>).map(([k, n]) => (<li key={k} className="grid grid-cols-[130px_1fr_32px] items-center gap-3 text-sm"><span>{CAT[k]}</span>
          <span className="h-2.5 overflow-hidden rounded-full bg-white/10"><span className="block h-full rounded-full bg-accent" style={{ width: `${(n / max) * 100}%` }} /></span><span className="text-right font-semibold">{n}</span></li>))}</ul></Card>
    </div>
  );
}

// ------------------------------------------------------------------ businesses
export function Businesses() {
  const toast = useToast();
  const [f, setF] = useState({ search: '', category: '', status: '', view: 'live', page: 1 });
  const q = useAsync(() => api.get('/admin/businesses?' + qs({ ...f, pageSize: 20 })), [f.search, f.category, f.status, f.view, f.page]);
  const [sel, setSel] = useState<string | null>(null); const [create, setCreate] = useState(false);
  return (
    <div className="pb-6"><Title right={<div className="flex gap-2"><Button variant="ghost" onClick={() => csvDownload('businesses.csv', (q.data?.businesses ?? []).map((b: any) => ({ name: b.name, category: b.category, owner: b.owner_name, email: b.owner_email, status: b.effectiveStatus, registered: b.created_at })))}><Download className="h-4 w-4" />CSV</Button><Button onClick={() => setCreate(true)}>Create account</Button></div>}>Businesses</Title>
      <Card className="rise mb-4 !p-4"><div className="grid gap-3 sm:grid-cols-4">
        <TextField label="Search" placeholder="Business, owner or email" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value, page: 1 })} />
        <SelectField label="Profession" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value, page: 1 })}><option value="">All</option>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
        <SelectField label="Subscription" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })}><option value="">All</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
        <SelectField label="Show" value={f.view} onChange={(e) => setF({ ...f, view: e.target.value, page: 1 })}><option value="live">Live accounts</option><option value="deleted">Deleted (restorable)</option></SelectField></div></Card>
      <Card className="rise !p-0">{q.loading ? <PageLoader /> : q.error ? <div className="p-5"><ErrorNote error={q.error} /></div> : q.data.businesses.length === 0 ? <Empty title="No businesses match" /> : (<>
        <div className="table-wrap"><table className="w-full"><thead><tr className="border-b hairline"><th className="th">Business</th><th className="th">Profession</th><th className="th">Owner</th><th className="th">Registered</th><th className="th">Subscription</th><th className="th">Ends</th></tr></thead>
          <tbody>{q.data.businesses.map((b: any) => (<tr key={b.id} onClick={() => setSel(b.id)} className="cursor-pointer border-b hairline last:border-0 hover:bg-white/5">
            <td className="td font-medium">{b.name}<div className="text-xs faint">{[b.city, b.state].filter(Boolean).join(', ')}</div></td><td className="td">{CAT[b.category]}</td>
            <td className="td">{b.owner_name}<div className="text-xs faint">{b.owner_email}</div></td><td className="td">{fmtDate(b.created_at)}</td>
            <td className="td">{b.tenant_status === 'pending_verification' ? <StatusChip status="pending_verification" label="Unverified" /> : <StatusChip status={b.effectiveStatus} />}</td>
            <td className="td">{fmtDate(b.sub_status === 'trial' ? b.trial_end : b.current_period_end)}</td></tr>))}</tbody></table></div>
        <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={(p) => setF({ ...f, page: p })} /></>)}</Card>
      {sel && <BusinessModal id={sel} onClose={() => setSel(null)} onChanged={q.reload} />}
      <CreateBusiness open={create} onClose={() => setCreate(false)} onDone={() => { toast('ok', 'Account created'); q.reload(); }} />
    </div>
  );
}

function BusinessModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const toast = useToast(); const q = useAsync(() => api.get(`/admin/businesses/${id}`), [id]);
  const [days, setDays] = useState('7'); const [confirm, setConfirm] = useState(''); const [del, setDel] = useState(false);
  const run = async (label: string, fn: () => Promise<unknown>) => { try { await fn(); toast('ok', label); q.reload(); onChanged(); } catch (e) { toast('err', errText(e)); } };
  if (q.loading || !q.data) return <Modal open onClose={onClose} title="Business"><PageLoader /></Modal>;
  const b = q.data.business; const deleted = !!b.deleted_at;
  return (
    <Modal open onClose={onClose} title={b.name} wide>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2"><span className="chip muted">{CAT[b.category]}</span><StatusChip status={b.sub_status} />{b.status === 'suspended' && <StatusChip status="suspended" />}{deleted && <span className="chip border-danger/50 text-danger">Deleted {fmtDate(b.deleted_at)}</span>}</div>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">{[['Registered', fmtDate(b.created_at)], ['City', b.city ?? '—'], ['Trial ends', fmtDate(b.trial_end)], ['Paid until', fmtDate(b.current_period_end)]].map(([k, v]) => (
          <div key={k} className="rounded-2xl border hairline bg-white/5 p-3"><dt className="text-[11px] muted">{k}</dt><dd className="font-semibold">{v}</dd></div>))}</dl>
        <div><h3 className="mb-2 text-sm font-semibold">Users</h3><ul className="divide-y hairline rounded-2xl border hairline text-sm">{q.data.users.map((u: any) => (<li key={u.id} className="flex items-center justify-between gap-3 px-4 py-2.5"><span>{u.full_name}{u.is_owner && <span className="ml-2 chip muted">Owner</span>}<span className="block text-xs faint">{u.email}</span></span><StatusChip status={u.status} /></li>))}</ul></div>
        <div><h3 className="mb-2 text-sm font-semibold">Recent payments</h3>{q.data.payments.length === 0 ? <p className="text-sm muted">None yet.</p> : <ul className="text-sm">{q.data.payments.map((p: any) => <li key={p.id} className="flex justify-between border-b hairline py-1.5 last:border-0"><span>{p.invoice_number ?? p.status}</span><span>{inr(p.amount_paise)} · {p.status}</span></li>)}</ul>}</div>
        <div className="flex flex-wrap items-end gap-3 border-t hairline pt-4">
          {!deleted && (b.status === 'suspended' ? <Button onClick={() => run('Account activated', () => api.post(`/admin/businesses/${id}/activate`))}>Activate</Button>
            : <><Button variant="ghost" onClick={() => run('Account suspended', () => api.post(`/admin/businesses/${id}/suspend`, {}))}>Suspend</Button>
              {b.status === 'pending_verification' && <Button variant="ghost" onClick={() => run('Account activated', () => api.post(`/admin/businesses/${id}/activate`))}>Verify & activate</Button>}</>)}
          {!deleted && b.status !== 'suspended' && <div className="flex items-end gap-2"><div className="w-24"><TextField label="Extend trial (days)" type="number" min={1} value={days} onChange={(e) => setDays(e.target.value)} /></div>
            <Button variant="ghost" onClick={() => run(`Trial extended by ${days} days`, () => api.post(`/admin/businesses/${id}/extend-trial`, { days: Number(days) }))}>Extend</Button></div>}
          {deleted ? <Button onClick={() => run('Account restored', () => api.post(`/admin/businesses/${id}/restore`))}>Restore account</Button> : <Button variant="danger" className="ml-auto" onClick={() => setDel(true)}>Delete…</Button>}
        </div>
        {del && <div className="rounded-2xl border border-danger/40 bg-danger/10 p-4"><p className="mb-3 text-sm">Deleting blocks all access now. Data is kept for the retention period and can be restored, then permanently purged. Type <b>{b.name}</b> to confirm.</p>
          <div className="flex gap-2"><input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Confirm business name" /><Button variant="danger" disabled={confirm !== b.name} onClick={() => run('Account deleted', () => api.del(`/admin/businesses/${id}`, { confirmName: confirm }))}>Delete</Button></div></div>}
      </div>
    </Modal>
  );
}

function CreateBusiness({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ fullName: '', businessName: '', email: '', mobile: '', password: '', category: 'salon', city: '' }); const [err, setErr] = useState<unknown>(null);
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function save() { setErr(null); try { await api.post('/admin/businesses', f); onDone(); onClose(); } catch (e) { setErr(e); } }
  return (<Modal open={open} onClose={onClose} title="Create account manually"><div className="space-y-3"><ErrorNote error={err} />
    <TextField label="Owner name" value={f.fullName} onChange={set('fullName')} /><TextField label="Business name" value={f.businessName} onChange={set('businessName')} />
    <SelectField label="Profession" value={f.category} onChange={set('category')}>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
    <TextField label="Email" type="email" value={f.email} onChange={set('email')} /><TextField label="Mobile" value={f.mobile} onChange={set('mobile')} /><TextField label="City" value={f.city} onChange={set('city')} />
    <TextField label="Temporary password" type="password" value={f.password} onChange={set('password')} hint="The owner should change it after first sign-in" />
    <p className="text-xs faint">Manually created accounts are pre-verified and start the free trial immediately.</p><Button className="w-full" onClick={save}>Create account</Button></div></Modal>);
}

// ------------------------------------------------------------------ plans & payments
export function Billing() {
  const toast = useToast(); const plans = useAsync(() => api.get('/admin/plans'), []);
  const [status, setStatus] = useState(''); const [page, setPage] = useState(1);
  const pays = useAsync(() => api.get('/admin/payments?' + qs({ status, page, pageSize: 20 })), [status, page]);
  const [edit, setEdit] = useState<any>(null);
  async function save() { try { await api.patch(`/admin/plans/${edit.id}`, { name: edit.name, pricePaise: Math.round(Number(edit.priceRupees) * 100), trialDays: Number(edit.trial_days), isActive: edit.is_active }); toast('ok', 'Plan updated'); setEdit(null); plans.reload(); } catch (e) { toast('err', errText(e)); } }
  return (
    <div className="pb-6"><Title>Plans & payments</Title>
      <div className="rise grid gap-4 md:grid-cols-2">{(plans.data?.plans ?? []).map((p: any) => (<Card key={p.id}><div className="flex items-start justify-between"><div><h2 className="font-semibold">{p.name}</h2><p className="text-xs muted">{p.subscribers} subscribers · {p.trial_days}-day trial</p></div>{p.is_active ? <StatusChip status="active" label="Live" /> : <StatusChip status="cancelled" label="Hidden" />}</div>
        <p className="mt-3 text-3xl font-bold">{inr(p.price_paise)}<span className="text-sm font-normal muted"> / month</span></p>
        <p className="mt-2 text-xs faint">Price changes apply to future payments. Existing paid periods are unaffected.</p>
        <Button variant="ghost" className="mt-4" onClick={() => setEdit({ ...p, priceRupees: p.price_paise / 100 })}>Edit pricing & trial</Button></Card>))}</div>
      <Card className="rise mt-4 !p-0"><div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4"><h2 className="font-semibold">Payments</h2>
        <div className="flex gap-2"><select aria-label="Filter status" className="input !w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option><option value="paid">Paid</option><option value="failed">Failed</option></select>
          <Button variant="ghost" onClick={() => csvDownload('payments.csv', (pays.data?.payments ?? []).map((p: any) => ({ date: p.paid_at ?? p.created_at, business: p.business, invoice: p.invoice_number, amount_inr: p.amount_paise / 100, status: p.status, method: p.method })))}><Download className="h-4 w-4" />CSV</Button></div></div>
        {pays.loading ? <PageLoader /> : pays.data.payments.length === 0 ? <Empty title="No payments yet" /> : (<><div className="table-wrap"><table className="w-full"><thead><tr className="border-y hairline"><th className="th">Date</th><th className="th">Business</th><th className="th">Invoice</th><th className="th">Amount</th><th className="th">Status</th><th className="th">Renews / ends</th></tr></thead>
          <tbody>{pays.data.payments.map((p: any) => (<tr key={p.id} className="border-b hairline last:border-0"><td className="td">{fmtDate(p.paid_at ?? p.created_at)}</td><td className="td">{p.business}</td><td className="td">{p.invoice_number ?? '—'}</td><td className="td">{inr(p.amount_paise)}</td>
            <td className="td"><StatusChip status={p.status} />{p.failure_reason && <div className="text-xs faint">{p.failure_reason}</div>}</td><td className="td">{fmtDate(p.period_end)}</td></tr>))}</tbody></table></div>
          <Pager page={pays.data.page} pageSize={pays.data.pageSize} total={pays.data.total} onPage={setPage} /></>)}</Card>
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Edit plan">{edit && <div className="space-y-4"><TextField label="Plan name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
        <TextField label="Monthly price (₹)" type="number" min={0} value={edit.priceRupees} onChange={(e) => setEdit({ ...edit, priceRupees: e.target.value })} />
        <TextField label="Free trial (days)" type="number" min={0} value={edit.trial_days} onChange={(e) => setEdit({ ...edit, trial_days: e.target.value })} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.is_active} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />Plan available for new payments</label><Button className="w-full" onClick={save}>Save plan</Button></div>}</Modal>
    </div>
  );
}

// ------------------------------------------------------------------ users
export function UsersPage() {
  const toast = useToast(); const [f, setF] = useState({ type: '', search: '', page: 1 });
  const q = useAsync(() => api.get('/admin/users?' + qs({ ...f, pageSize: 25 })), [f.type, f.search, f.page]);
  async function setStatus(id: string, status: string) { try { await api.patch(`/admin/users/${id}/status`, { status }); toast('ok', `User ${status}`); q.reload(); } catch (e) { toast('err', errText(e)); } }
  return (
    <div className="pb-6"><Title>Users</Title>
      <Card className="rise mb-4 !p-4"><div className="grid gap-3 sm:grid-cols-3"><TextField label="Search" placeholder="Name or email" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value, page: 1 })} />
        <SelectField label="Type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value, page: 1 })}><option value="">All users</option><option value="owners">Business owners</option><option value="staff">Staff accounts</option></SelectField></div></Card>
      <Card className="rise !p-0">{q.loading ? <PageLoader /> : q.data.users.length === 0 ? <Empty title="No users" /> : (<><div className="table-wrap"><table className="w-full"><thead><tr className="border-b hairline"><th className="th">User</th><th className="th">Business</th><th className="th">Role</th><th className="th">Last login</th><th className="th">Status</th><th className="th" /></tr></thead>
        <tbody>{q.data.users.map((u: any) => (<tr key={u.id} className="border-b hairline last:border-0"><td className="td font-medium">{u.full_name}<div className="text-xs faint">{u.email}</div></td><td className="td">{u.business}</td><td className="td">{u.role}</td><td className="td">{fmtDateTime(u.last_login_at)}</td><td className="td"><StatusChip status={u.status} /></td>
          <td className="td text-right">{u.status === 'active' ? <Button variant="ghost" size="sm" onClick={() => setStatus(u.id, 'suspended')}>Suspend</Button> : <Button variant="ghost" size="sm" onClick={() => setStatus(u.id, 'active')}>Reactivate</Button>}</td></tr>))}</tbody></table></div>
        <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={(p) => setF({ ...f, page: p })} /></>)}</Card></div>
  );
}

// ------------------------------------------------------------------ support
export function SupportAdmin() {
  const [status, setStatus] = useState(''); const q = useAsync(() => api.get('/admin/support/tickets?' + qs({ status, pageSize: 50 })), [status]); const [sel, setSel] = useState<string | null>(null);
  return (
    <div className="pb-6"><Title right={<select aria-label="Filter status" className="input !w-auto" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{['open', 'pending', 'resolved', 'closed'].map((s) => <option key={s}>{s}</option>)}</select>}>Support</Title>
      <Card className="rise !p-0">{q.loading ? <PageLoader /> : q.data.tickets.length === 0 ? <Empty title="No tickets" /> : <ul className="divide-y hairline">{q.data.tickets.map((t: any) => (<li key={t.id}><button onClick={() => setSel(t.id)} className="flex w-full items-center justify-between gap-3 px-6 py-4 text-left hover:bg-white/5">
        <span><span className="block font-medium">{t.subject}</span><span className="text-xs faint">{t.business} · {t.created_by_name} · {fmtDateTime(t.created_at)}{t.assigned_to ? ` · ${t.assigned_to}` : ''}</span></span><span className="flex items-center gap-2"><span className="chip muted">{t.priority}</span><StatusChip status={t.status} /></span></button></li>))}</ul>}</Card>
      {sel && <AdminTicket id={sel} onClose={() => { setSel(null); q.reload(); }} />}</div>
  );
}
function AdminTicket({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useToast(); const q = useAsync(() => api.get(`/admin/support/tickets/${id}`), [id]); const [body, setBody] = useState('');
  async function reply() { try { await api.post(`/admin/support/tickets/${id}/replies`, { body }); setBody(''); toast('ok', 'Reply sent'); q.reload(); } catch (e) { toast('err', errText(e)); } }
  async function patch(b: object) { try { await api.patch(`/admin/support/tickets/${id}`, b); q.reload(); } catch (e) { toast('err', errText(e)); } }
  return (<Modal open onClose={onClose} title={q.data?.ticket.subject ?? 'Ticket'} wide>{q.loading || !q.data ? <PageLoader /> : <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2"><StatusChip status={q.data.ticket.status} /><span className="text-xs faint">{q.data.ticket.business}</span>
      <div className="ml-auto flex gap-2"><Button variant="ghost" size="sm" onClick={() => patch({ assignToMe: true })}>Assign to me</Button><Button variant="ghost" size="sm" onClick={() => patch({ status: 'resolved' })}>Resolve</Button><Button variant="ghost" size="sm" onClick={() => patch({ status: 'closed' })}>Close</Button></div></div>
    <p className="whitespace-pre-wrap rounded-2xl border hairline bg-white/5 p-4 text-sm">{q.data.ticket.body}</p>
    {q.data.replies.map((r: any) => <div key={r.id} className={cx('rounded-2xl border p-4', r.author_type === 'super_admin' ? 'border-accent/30 bg-accent/10' : 'hairline bg-white/5')}><p className="mb-1 text-xs muted">{r.author_name} · {fmtDateTime(r.created_at)}</p><p className="whitespace-pre-wrap text-sm">{r.body}</p></div>)}
    <TextArea label="Reply (emailed to the customer)" value={body} onChange={(e) => setBody(e.target.value)} /><Button disabled={!body.trim()} onClick={reply}>Send reply</Button></div>}</Modal>);
}

// ------------------------------------------------------------------ system, audit, templates
export function System() {
  const [tab, setTab] = useState<'health' | 'audit' | 'templates' | 'settings'>('health');
  return (<div className="pb-6"><Title>System & audit</Title>
    <div className="rise mb-4 flex gap-2 overflow-x-auto px-1">{(['health', 'audit', 'templates', 'settings'] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={cx('whitespace-nowrap rounded-full border px-4 py-2 text-sm capitalize', tab === t ? 'border-accent bg-accent font-semibold text-accent-ink' : 'hairline bg-white/5 hover:bg-white/10')}>{t === 'audit' ? 'Audit logs' : t === 'templates' ? 'Email templates' : t}</button>)}</div>
    {tab === 'health' && <Health />}{tab === 'audit' && <Audit />}{tab === 'templates' && <Templates />}{tab === 'settings' && <PlatformSettings />}</div>);
}
const intStatus = (s: string) => s === 'configured' || s === 'up' ? <StatusChip status="active" label={s === 'up' ? 'Up' : 'Configured'} /> : s === 'down' ? <StatusChip status="expired" label="Down" /> : <StatusChip status="payment_pending" label="Awaiting configuration" />;
function Health() {
  const q = useAsync(() => api.get('/admin/system/health'), []); if (q.loading || !q.data) return <PageLoader />; const h = q.data;
  return (<div className="space-y-4"><div className="rise grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
    {[['Database', <>{intStatus(h.database.status)}<span className="ml-2 text-xs muted">{h.database.latencyMs} ms · {bytes(h.database.sizeBytes)}</span></>], ['Redis / job queue', intStatus(h.redis === 'not_configured' ? 'awaiting' : h.redis)], ['Razorpay', intStatus(h.integrations.razorpay)], ['Razorpay webhook', intStatus(h.integrations.razorpayWebhook)], ['Email (SMTP)', intStatus(h.integrations.smtp)]].map(([k, v]: any) => <Card key={k} className="!p-5"><p className="mb-2 text-xs muted">{k}</p><div className="flex flex-wrap items-center">{v}</div></Card>)}
    <Card className="!p-5"><p className="mb-2 text-xs muted">Records</p><p className="text-sm">{h.counts.tenants} businesses · {h.counts.users} users · {h.counts.audit_logs} audit rows</p></Card></div>
    <Card className="rise"><h2 className="mb-3 font-semibold">Emails (last 24h)</h2>{h.emailsLast24h.length === 0 ? <p className="text-sm muted">No emails.</p> : <div className="flex flex-wrap gap-2">{h.emailsLast24h.map((e: any) => <span key={e.status} className="chip muted">{e.status.replace('_', ' ')}: {e.n}</span>)}</div>}</Card>
    <Card className="rise !p-0"><h2 className="px-6 pb-2 pt-5 font-semibold">Recent API errors</h2>{h.recentErrors.length === 0 ? <Empty title="No errors logged" /> : <ul className="divide-y hairline text-sm">{h.recentErrors.map((e: any) => <li key={e.id} className="px-6 py-3"><span className="font-mono text-xs">{e.method} {e.path}</span><span className="block muted">{e.message}</span><span className="text-xs faint">{fmtDateTime(e.created_at)}</span></li>)}</ul>}</Card></div>);
}
function Audit() {
  const [page, setPage] = useState(1); const [actor, setActor] = useState(''); const q = useAsync(() => api.get('/admin/audit-logs?' + qs({ page, actorType: actor, pageSize: 30 })), [page, actor]);
  return (<Card className="rise !p-0"><div className="flex items-center justify-between px-6 py-4"><h2 className="font-semibold">Audit logs</h2><select aria-label="Actor" className="input !w-auto" value={actor} onChange={(e) => { setActor(e.target.value); setPage(1); }}><option value="">All actors</option><option value="super_admin">Super admin</option><option value="user">Users</option><option value="system">System</option></select></div>
    {q.loading ? <PageLoader /> : <><div className="table-wrap"><table className="w-full"><thead><tr className="border-y hairline"><th className="th">When</th><th className="th">Actor</th><th className="th">Action</th><th className="th">Business</th><th className="th">IP</th></tr></thead>
      <tbody>{q.data.logs.map((l: any) => <tr key={l.id} className="border-b hairline last:border-0"><td className="td whitespace-nowrap">{fmtDateTime(l.created_at)}</td><td className="td">{l.actor_label ?? l.actor_type}</td><td className="td font-mono text-xs">{l.action}</td><td className="td">{l.business ?? '—'}</td><td className="td text-xs faint">{l.ip ?? '—'}</td></tr>)}</tbody></table></div>
      <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} /></>}</Card>);
}
function Templates() {
  const toast = useToast(); const q = useAsync(() => api.get('/admin/email-templates'), []); const [e, setE] = useState<any>(null);
  async function save() { try { await api.put(`/admin/email-templates/${e.key}`, { subject: e.subject, bodyHtml: e.body_html }); toast('ok', 'Template saved'); setE(null); q.reload(); } catch (x) { toast('err', errText(x)); } }
  return (<Card className="rise !p-0">{q.loading ? <PageLoader /> : <ul className="divide-y hairline">{q.data.templates.map((t: any) => <li key={t.key}><button onClick={() => setE(t)} className="flex w-full items-center justify-between gap-3 px-6 py-3.5 text-left hover:bg-white/5"><span><span className="block font-medium">{t.name}</span><span className="text-xs faint">{t.subject}</span></span><span className="text-xs muted">Edit</span></button></li>)}</ul>}
    <Modal open={!!e} onClose={() => setE(null)} title={e?.name ?? ''} wide>{e && <div className="space-y-4"><TextField label="Subject" value={e.subject} onChange={(x) => setE({ ...e, subject: x.target.value })} /><TextArea label="HTML body" value={e.body_html} onChange={(x) => setE({ ...e, body_html: x.target.value })} />
      <p className="text-xs faint">Use {'{{name}}'}, {'{{business}}'}, {'{{link}}'} and other placeholders already in the template. Values are HTML-escaped automatically.</p><Button onClick={save}>Save template</Button></div>}</Modal></Card>);
}
function PlatformSettings() {
  const toast = useToast(); const q = useAsync(() => api.get('/admin/settings'), []); const [v, setV] = useState<string | null>(null);
  if (q.loading) return <PageLoader />;
  async function save() { try { await api.put('/admin/settings', { superAdminNotifyEmail: v ?? q.data.superAdminNotifyEmail }); toast('ok', 'Saved'); q.reload(); } catch (e) { toast('err', errText(e)); } }
  return <Card className="rise max-w-xl space-y-4"><TextField label="New-registration alert email" type="email" value={v ?? q.data.superAdminNotifyEmail} onChange={(e) => setV(e.target.value)} hint="Every new business registration is emailed here. Falls back to SUPER_ADMIN_NOTIFY_EMAIL if empty." /><Button onClick={save}>Save</Button></Card>;
}
