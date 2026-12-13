import { useState, type FormEvent } from 'react';
import { CircleDashed } from 'lucide-react';
import { api, fieldError } from '../lib/api';
import { can, useAuth } from '../lib/auth';
import { Button, Card, ErrorNote, PageLoader, SelectField, TextField, cx, errText, useAsync, useToast } from '../components/ui';

const TABS = ['Business', 'Profile & security', 'Integrations', 'Data & account'] as const;
const INTEGRATIONS = [
  ['WhatsApp Business', 'Phase 4'], ['Google Calendar', 'Phase 4'], ['Facebook', 'Phase 4'], ['Instagram', 'Phase 4'],
  ['Razorpay (subscription billing)', 'Platform-managed'], ['Email provider', 'Platform-managed'], ['AI provider', 'Phase 5'],
];

import DataAccount from './DataAccount';
export default function Settings() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Business');
  return (
    <div className="space-y-4 pb-6">
      <h1 className="rise px-1 text-3xl font-bold tracking-tight">Settings</h1>
      <div role="tablist" className="rise flex gap-2 overflow-x-auto px-1">{TABS.map((t) => (
        <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx('whitespace-nowrap rounded-full border px-4 py-2 text-sm transition', tab === t ? 'border-accent bg-accent font-semibold text-accent-ink' : 'hairline bg-white/5 hover:bg-white/10')}>{t}</button>))}</div>
      {tab === 'Business' && <BusinessTab />}{tab === 'Profile & security' && <ProfileTab />}{tab === 'Integrations' && <IntegrationsTab />}{tab === 'Data & account' && <DataAccount />}
    </div>
  );
}

function BusinessTab() {
  const { me, refresh } = useAuth(); const toast = useToast();
  const q = useAsync(() => api.get('/settings/business'), []);
  const [f, setF] = useState<any>(null); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  if (q.loading) return <PageLoader />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const v = f ?? { name: q.data.name, ...q.data.profile };
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...v, [k]: e.target.value });
  const editable = can(me, 'settings.manage');
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api.put('/settings/business', { name: v.name, address: v.address, city: v.city, state: v.state, country: v.country, website: v.website, instagram: v.instagram, facebook: v.facebook,
      gstin: v.gstin || '', currency: v.currency, invoicePrefix: v.invoice_prefix, loyaltyPointsPer100: Number(v.loyalty_points_per_100 ?? 1), defaultTaxBps: Math.round(Number(v.default_tax_pct ?? (v.default_tax_bps ?? 0) / 100) * 100) }); toast('ok', 'Business settings saved'); await refresh(); }
    catch (e2) { setErr(e2); toast('err', errText(e2)); } finally { setBusy(false); }
  }
  const fe = (k: string) => fieldError(err, k);
  return (
    <Card className="rise"><form onSubmit={save} className="space-y-4" noValidate>
      <fieldset disabled={!editable} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Business name" value={v.name ?? ''} onChange={set('name')} error={fe('name')} />
          <TextField label="Profession" value={me?.tenant.categoryLabel ?? ''} readOnly disabled />
          <div className="sm:col-span-2"><TextField label="Address" value={v.address ?? ''} onChange={set('address')} error={fe('address')} /></div>
          <TextField label="City" value={v.city ?? ''} onChange={set('city')} /><TextField label="State" value={v.state ?? ''} onChange={set('state')} />
          <TextField label="Country" value={v.country ?? ''} onChange={set('country')} />
          <SelectField label="Currency" value={v.currency ?? 'INR'} onChange={set('currency')}>{['INR', 'USD', 'AED', 'GBP', 'EUR', 'SGD'].map((c) => <option key={c}>{c}</option>)}</SelectField>
          <TextField label="GSTIN" value={v.gstin ?? ''} onChange={set('gstin')} error={fe('gstin')} />
          <TextField label="Invoice prefix" value={v.invoice_prefix ?? 'INV'} onChange={set('invoice_prefix')} error={fe('invoicePrefix')} />
          <TextField label="Default tax / GST (%)" type="number" min={0} max={100} step="0.01" value={v.default_tax_pct ?? (v.default_tax_bps ?? 0) / 100} onChange={set('default_tax_pct')} error={fe('defaultTaxBps')} hint="Applied to new invoices; you can change it per invoice" />
          <TextField label="Loyalty points per ₹100 paid" type="number" min={0} max={100} value={v.loyalty_points_per_100 ?? 1} onChange={set('loyalty_points_per_100')} error={fe('loyaltyPointsPer100')} hint="Set 0 to turn loyalty points off" />
          <TextField label="Website" value={v.website ?? ''} onChange={set('website')} /><TextField label="Instagram" value={v.instagram ?? ''} onChange={set('instagram')} />
          <TextField label="Facebook" value={v.facebook ?? ''} onChange={set('facebook')} />
        </div>
      </fieldset>
      {editable ? <Button type="submit" loading={busy}>Save changes</Button> : <p className="text-sm muted">You have view-only access to business settings.</p>}
    </form></Card>
  );
}

function ProfileTab() {
  const { me, refresh } = useAuth(); const toast = useToast();
  const [p, setP] = useState({ fullName: me?.user.fullName ?? '', mobile: me?.user.mobile ?? '' }); const [pe, setPe] = useState<unknown>(null);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' }); const [we, setWe] = useState<unknown>(null);
  async function saveP(e: FormEvent) { e.preventDefault(); setPe(null); try { await api.put('/settings/profile', p); toast('ok', 'Profile updated'); await refresh(); } catch (x) { setPe(x); } }
  async function savePw(e: FormEvent) { e.preventDefault(); setWe(null); try { await api.post('/auth/change-password', pw); toast('ok', 'Password changed'); setPw({ currentPassword: '', newPassword: '' }); } catch (x) { setWe(x); } }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="rise"><h2 className="mb-4 font-semibold">Profile</h2><form onSubmit={saveP} className="space-y-4" noValidate><ErrorNote error={pe} />
        <TextField label="Full name" value={p.fullName} onChange={(e) => setP({ ...p, fullName: e.target.value })} error={fieldError(pe, 'fullName')} />
        <TextField label="Email" value={me?.user.email ?? ''} readOnly disabled /><TextField label="Mobile" value={p.mobile} onChange={(e) => setP({ ...p, mobile: e.target.value })} error={fieldError(pe, 'mobile')} />
        <TextField label="Role" value={me?.user.role ?? ''} readOnly disabled /><Button type="submit">Save profile</Button></form></Card>
      <Card className="rise"><h2 className="mb-4 font-semibold">Change password</h2><form onSubmit={savePw} className="space-y-4" noValidate><ErrorNote error={we} />
        <TextField label="Current password" type="password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} autoComplete="current-password" />
        <TextField label="New password" type="password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} error={fieldError(we, 'newPassword')} hint="8+ characters with a letter and a number" autoComplete="new-password" />
        <Button type="submit">Update password</Button></form></Card>
    </div>
  );
}

function IntegrationsTab() {
  return (
    <Card className="rise"><p className="mb-4 text-sm muted">Each integration connects through the official API with your own account. Connection screens ship with their phase; nothing here is a placeholder button.</p>
      <ul className="divide-y hairline">{INTEGRATIONS.map(([n, s]) => (<li key={n} className="flex items-center justify-between gap-3 py-3 text-sm">
        <span>{n}</span><span className="chip muted"><CircleDashed className="h-3 w-3" />{s === 'Platform-managed' ? 'Managed by platform' : `Awaiting ${s}`}</span></li>))}</ul></Card>
  );
}
