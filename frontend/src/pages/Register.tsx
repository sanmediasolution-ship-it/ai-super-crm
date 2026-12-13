import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Stethoscope, PenTool, Flower2, Palette, Scissors, ArrowLeft, MailCheck, Check } from 'lucide-react';
import { api, ApiError, fieldError } from '../lib/api';
import { AuthLayout } from './AuthLayout';
import { Button, Card, ErrorNote, SelectField, TextField, cx, useAsync } from '../components/ui';

const ICON: Record<string, typeof Stethoscope> = { doctor: Stethoscope, pmu: PenTool, mehendi: Flower2, makeup: Palette, salon: Scissors };
type Cat = { key: string; label: string; description: string };

const empty = { fullName: '', businessName: '', email: '', mobile: '', password: '', confirmPassword: '', address: '', city: '', state: '', country: 'India',
  employeeCount: '', branchCount: '1', website: '', instagram: '', facebook: '' };

export default function Register() {
  const meta = useAsync(() => api.get<{ categories: Cat[]; goals: string[]; plans: { code: string; name: string; edition: 'cloud' | 'offline'; price_paise: number; period_months: number }[] }>('/auth/categories'), []);
  const [cat, setCat] = useState<string | null>(null);
  const [edition, setEdition] = useState<'cloud' | 'offline'>('cloud');
  const [f, setF] = useState(empty);
  const [goals, setGoals] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [done, setDone] = useState<{ email: string; devUrl?: string } | null>(null);
  useEffect(() => { window.scrollTo(0, 0); }, [cat, done]);

  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const toggleGoal = (g: string) => setGoals((s) => (s.includes(g) ? s.filter((x) => x !== g) : [...s, g]));
  const fe = (k: string) => fieldError(err, k);

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const r = await api.post<{ email: string; devVerificationUrl?: string }>('/auth/register', {
        ...f, category: cat, goals, edition,
        employeeCount: f.employeeCount === '' ? undefined : Number(f.employeeCount), branchCount: f.branchCount === '' ? undefined : Number(f.branchCount),
      });
      setDone({ email: r.email, devUrl: r.devVerificationUrl });
    } catch (e2) { setErr(e2); window.scrollTo({ top: 0, behavior: 'smooth' }); } finally { setBusy(false); }
  }

  if (done) return (
    <AuthLayout><Card className="rise text-center">
      <MailCheck className="mx-auto h-12 w-12 text-accent-text" />
      <h1 className="mt-4 text-2xl font-bold">Check your email</h1>
      <p className="mt-2 muted">We sent a verification link to <b className="text-ink">{done.email}</b>. Verify it to start your free trial.</p>
      {done.devUrl && <div className="mt-5 rounded-2xl border border-warn/40 bg-warn/10 p-3 text-left text-xs text-warn">
        Development mode: email delivery is not configured, so the link is shown here.
        <a className="mt-2 block break-all font-semibold underline" href={done.devUrl}>Open verification link</a></div>}
      <p className="mt-6 text-sm muted">Already verified? <Link className="font-semibold text-accent-text" to="/login">Sign in</Link></p>
    </Card></AuthLayout>
  );

  return (
    <AuthLayout wide>
      <div className="rise mb-8 text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Welcome to AI SUPER CRM</h1>
        <p className="mt-2 text-base muted sm:text-lg">Manage your entire business from one intelligent platform.</p>
      </div>

      {!cat ? (
        <div className="rise">
          <h2 className="mb-4 text-center text-sm font-semibold uppercase tracking-[0.18em] faint">Step 1 · Select your profession</h2>
          {meta.error ? <ErrorNote error={meta.error} /> : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
              {(meta.data?.categories ?? []).map((c, i) => { const Icon = ICON[c.key]; return (
                <button key={c.key} onClick={() => setCat(c.key)} className={cx('glass group rounded-[28px] p-6 text-left transition hover:-translate-y-0.5 hover:border-accent/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent lg:col-span-2', i >= 3 && 'lg:col-span-3')}>
                  <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-accent text-accent-ink"><Icon className="h-6 w-6" /></span>
                  <span className="block text-lg font-semibold">{c.label}</span><span className="mt-1 block text-sm muted">{c.description}</span>
                </button>); })}
            </div>)}
          <p className="mt-8 text-center text-sm muted">Already have an account? <Link className="font-semibold text-accent-text" to="/login">Sign in</Link></p>
        </div>
      ) : (
        <form onSubmit={submit} className="rise mx-auto max-w-3xl space-y-5" noValidate>
          <button type="button" onClick={() => setCat(null)} className="inline-flex items-center gap-2 text-sm muted hover:text-ink"><ArrowLeft className="h-4 w-4" />Change profession · <b className="text-accent-text">{meta.data?.categories.find((c) => c.key === cat)?.label}</b></button>
          <ErrorNote error={err instanceof ApiError && err.code !== 'validation_error' ? err : null} />
          {err instanceof ApiError && err.code === 'validation_error' && <ErrorNote error={err} />}

          <Card><h2 className="mb-4 font-semibold">Your details</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Full name" value={f.fullName} onChange={set('fullName')} error={fe('fullName')} autoComplete="name" required />
              <TextField label="Business name" value={f.businessName} onChange={set('businessName')} error={fe('businessName')} required />
              <TextField label="Email address" type="email" value={f.email} onChange={set('email')} error={fe('email')} autoComplete="email" required />
              <TextField label="Mobile number" type="tel" inputMode="tel" value={f.mobile} onChange={set('mobile')} error={fe('mobile')} placeholder="9876543210" autoComplete="tel" required />
              <TextField label="Password" type="password" value={f.password} onChange={set('password')} error={fe('password')} hint="8+ characters with a letter and a number" autoComplete="new-password" required />
              <TextField label="Confirm password" type="password" value={f.confirmPassword} onChange={set('confirmPassword')} error={fe('confirmPassword')} autoComplete="new-password" required />
            </div></Card>

          <Card><h2 className="mb-4 font-semibold">Business location</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><TextField label="Business address" value={f.address} onChange={set('address')} error={fe('address')} required /></div>
              <TextField label="City" value={f.city} onChange={set('city')} error={fe('city')} required />
              <TextField label="State" value={f.state} onChange={set('state')} error={fe('state')} required />
              <TextField label="Country" value={f.country} onChange={set('country')} error={fe('country')} required />
              <SelectField label="Number of branches" value={f.branchCount} onChange={set('branchCount')} error={fe('branchCount')}>
                {['1', '2', '3', '4', '5', '10'].map((n) => <option key={n} value={n}>{n}{n === '10' ? '+' : ''}</option>)}</SelectField>
              <TextField label="Number of employees" type="number" min={0} value={f.employeeCount} onChange={set('employeeCount')} error={fe('employeeCount')} />
            </div></Card>

          <Card><h2 className="mb-4 font-semibold">Online presence <span className="text-xs font-normal faint">(optional)</span></h2>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField label="Website" value={f.website} onChange={set('website')} placeholder="https://" />
              <TextField label="Instagram profile" value={f.instagram} onChange={set('instagram')} placeholder="@yourbrand" />
              <TextField label="Facebook page" value={f.facebook} onChange={set('facebook')} />
            </div></Card>

          <Card><h2 className="font-semibold">Where should your data live?</h2>
            <p className="mb-4 mt-1 text-sm muted">Both editions start with a 14-day free trial.</p>
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Edition">
              {(['cloud', 'offline'] as const).map((ed) => { const pl = (meta.data?.plans ?? []).filter((p) => p.edition === ed); const on = edition === ed; return (
                <button type="button" role="radio" aria-checked={on} key={ed} onClick={() => setEdition(ed)} className={cx('rounded-2xl border p-4 text-left transition', on ? 'border-accent bg-accent/10' : 'hairline bg-white/5 hover:bg-white/10')}>
                  <span className="block font-semibold">{ed === 'cloud' ? 'Cloud' : 'Offline (on your device)'}</span>
                  <span className="mt-1 block text-sm muted">{ed === 'cloud' ? 'Saved securely online. Use it from any phone or computer, with your whole team, invoices, reports and AI.' : 'Installs like an app and saves customers, leads, appointments and services only on your own device. Works with no internet. You keep your own backups.'}</span>
                  <span className="mt-2 block text-sm font-semibold">{pl.map((p) => `₹${(p.price_paise / 100).toLocaleString('en-IN')}/${p.period_months === 12 ? 'year' : p.period_months === 1 ? 'month' : `${p.period_months} months`}`).join(' or ')}</span>
                </button>); })}</div></Card>

          <Card><h2 className="font-semibold">What do you want to manage using AI SUPER CRM?</h2>
            <p className="mb-4 mt-1 text-sm muted">Select all that apply.</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Goals">
              {(meta.data?.goals ?? []).map((g) => { const on = goals.includes(g); return (
                <button type="button" key={g} aria-pressed={on} onClick={() => toggleGoal(g)}
                  className={cx('inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-sm transition', on ? 'border-accent bg-accent text-accent-ink font-semibold' : 'hairline bg-white/5 hover:bg-white/10')}>
                  {on && <Check className="h-3.5 w-3.5" />}{g}</button>); })}
            </div>
            {fe('goals') && <p role="alert" className="mt-2 text-xs text-danger">{fe('goals')}</p>}
          </Card>

          <div className="flex flex-col items-center gap-3 pb-4">
            <Button type="submit" loading={busy} className="w-full max-w-sm py-3.5 text-base">Create account · 14-day free trial</Button>
            <p className="text-center text-xs faint">No payment needed to start. After the trial, pay only for the edition you picked.</p>
          </div>
        </form>
      )}
    </AuthLayout>
  );
}
