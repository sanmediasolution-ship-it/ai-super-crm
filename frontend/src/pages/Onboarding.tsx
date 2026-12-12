import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Check } from 'lucide-react';
import { api, fieldError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { AuthLayout } from './AuthLayout';
import { Button, Card, ErrorNote, PageLoader, TextField, cx, errText, useToast } from '../components/ui';

export default function Onboarding() {
  const { me, loading, refresh } = useAuth(); const nav = useNavigate(); const toast = useToast();
  const [step, setStep] = useState(0);
  const [biz, setBiz] = useState<any>(null); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);

  useEffect(() => { if (me) api.get('/settings/business').then(setBiz).catch(setErr); }, [me?.tenant.id]); // eslint-disable-line
  if (loading) return <AuthLayout><PageLoader /></AuthLayout>;
  if (!me) return <Navigate to="/login" replace />;
  if (me.tenant.onboardingCompleted) return <Navigate to="/app" replace />;

  const p = biz?.profile ?? {};
  const upd = (k: string, v: string) => setBiz((b: any) => ({ ...b, profile: { ...b.profile, [k]: v } }));

  async function saveProfile() {
    setBusy(true); setErr(null);
    try {
      await api.put('/settings/business', { name: biz.name, address: p.address, city: p.city, state: p.state, country: p.country, website: p.website, instagram: p.instagram, facebook: p.facebook,
        gstin: p.gstin || '', currency: p.currency || 'INR', invoicePrefix: p.invoice_prefix || 'INV' });
      setStep(1);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  async function finish() {
    setBusy(true);
    try { await api.post('/onboarding/complete'); await refresh(); toast('ok', 'Your workspace is ready.'); nav('/app', { replace: true }); }
    catch (e) { toast('err', errText(e)); } finally { setBusy(false); }
  }

  const steps = ['Business profile', 'Your workspace', 'Get started'];
  return (
    <AuthLayout wide>
      <div className="mx-auto max-w-2xl">
        <ol className="mb-6 flex items-center justify-center gap-2 text-xs">
          {steps.map((s, i) => (<li key={s} className={cx('flex items-center gap-2 rounded-full border px-3 py-1.5', i === step ? 'border-accent bg-accent text-accent-ink font-semibold' : i < step ? 'hairline text-accent-text' : 'hairline faint')}>
            {i < step ? <Check className="h-3.5 w-3.5" /> : <span>{i + 1}</span>}<span className="hidden sm:inline">{s}</span></li>))}
        </ol>

        {step === 0 && <Card className="rise"><h1 className="text-2xl font-bold">Welcome, {me.user.fullName.split(' ')[0]} 👋</h1>
          <p className="mb-5 mt-1 text-sm muted">Confirm your business details. You can change these any time in Settings.</p>
          {!biz ? <PageLoader /> : <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void saveProfile(); }} noValidate>
            <ErrorNote error={err} />
            <TextField label="Business name" value={biz.name} onChange={(e) => setBiz({ ...biz, name: e.target.value })} required />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="City" value={p.city ?? ''} onChange={(e) => upd('city', e.target.value)} />
              <TextField label="State" value={p.state ?? ''} onChange={(e) => upd('state', e.target.value)} />
            </div>
            <TextField label="GSTIN (optional)" value={p.gstin ?? ''} onChange={(e) => upd('gstin', e.target.value)} error={fieldError(err, 'gstin')} hint="Used on invoices. Leave blank if not GST registered." />
            <Button type="submit" loading={busy} className="w-full py-3">Save and continue</Button></form>}
        </Card>}

        {step === 1 && <Card className="rise"><h1 className="text-2xl font-bold">Your {me.tenant.categoryLabel} workspace</h1>
          <p className="mb-5 mt-1 text-sm muted">We configured the dashboard and sidebar for your profession.</p>
          <ul className="grid gap-2 sm:grid-cols-2">{me.modules.map((m) => (<li key={m.key} className="flex items-center justify-between rounded-2xl border hairline bg-white/5 px-4 py-2.5 text-sm"><span>{m.label}</span>
            <span className={cx('text-[11px]', m.built ? 'text-ok' : 'faint')}>{m.built ? 'Ready' : `Phase ${m.phase}`}</span></li>))}</ul>
          <div className="mt-6 flex gap-3"><Button variant="ghost" onClick={() => setStep(0)}>Back</Button><Button className="flex-1" onClick={() => setStep(2)}>Continue</Button></div></Card>}

        {step === 2 && <Card className="rise text-center"><h1 className="text-2xl font-bold">You’re all set</h1>
          <p className="mx-auto mb-6 mt-2 max-w-md text-sm muted">Your {me.subscription.remainingDays}-day free trial is active. Explore the workspace, then subscribe for ₹999/month to keep going after the trial.</p>
          <Button loading={busy} onClick={finish} className="px-8 py-3">Open my dashboard</Button></Card>}
      </div>
    </AuthLayout>
  );
}
