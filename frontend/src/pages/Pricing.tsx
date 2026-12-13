import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { fieldError } from '../lib/api';
import { AuthLayout } from './AuthLayout';
import { Button, Card, ErrorNote, TextField, TextArea, useAsync, PageLoader } from '../components/ui';
import { PeriodToggle, PlanCards, type PlanInfo } from '../components/PlanCards';

const SALES = 'Sanmediasolution@gmail.com';

export default function Pricing() {
  const meta = useAsync(() => api.get<{ plans: PlanInfo[] }>('/auth/categories'), []);
  const [period, setPeriod] = useState<1 | 12>(1);
  const [f, setF] = useState({ name: '', email: '', phone: '', business: '', usersNeeded: '', requirements: '' });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [sent, setSent] = useState<{ emailed: boolean } | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const r = await api.post<{ emailed: boolean }>('/auth/custom-request', { ...f, usersNeeded: f.usersNeeded === '' ? undefined : Number(f.usersNeeded) });
      setSent(r);
      // Hand the same details to the visitor's mail app so the request also reaches our inbox directly.
      const body = `Name: ${f.name}\nEmail: ${f.email}\nPhone: ${f.phone || '-'}\nBusiness: ${f.business || '-'}\nUsers needed: ${f.usersNeeded || '-'}\n\nRequirements:\n${f.requirements}`;
      window.location.href = `mailto:${SALES}?subject=${encodeURIComponent('Custom plan request from ' + f.name)}&body=${encodeURIComponent(body)}`;
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  }

  return (
    <AuthLayout wide>
      <div className="mx-auto max-w-5xl space-y-8">
        <div className="text-center"><h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Simple pricing. Launch offer.</h1>
          <p className="mx-auto mt-2 max-w-xl text-sm muted">Every plan starts with a 14-day free trial. No payment needed to start.</p>
          <div className="mt-5"><PeriodToggle period={period} onChange={setPeriod} /></div></div>
        {meta.loading ? <PageLoader /> : meta.error ? <ErrorNote error={meta.error} /> : <PlanCards plans={meta.data!.plans} period={period} ctaTo={(p) => `/register?plan=${p.code}`} />}

        <Card id="custom" className="rise">
          <h2 className="text-xl font-bold">Need a custom pack?</h2>
          <p className="mb-4 mt-1 text-sm muted">More users or doctors, several branches, or special integrations? Tell us what you need. Your details are saved and also open in your email app addressed to {SALES}, so you can press send.</p>
          {sent ? (<div className="rounded-2xl border hairline bg-white/5 p-4 text-sm"><p className="font-semibold">Thanks, we have your request.</p>
            <p className="mt-1 muted">If your email app did not open, write to <a className="underline" href={`mailto:${SALES}`}>{SALES}</a> and mention your name and what you need. We will reply soon.</p></div>) : (
            <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate><div className="sm:col-span-2"><ErrorNote error={err} /></div>
              <TextField label="Your name" value={f.name} onChange={set('name')} error={fieldError(err, 'name')} autoComplete="name" required />
              <TextField label="Email" type="email" value={f.email} onChange={set('email')} error={fieldError(err, 'email')} autoComplete="email" required />
              <TextField label="Phone / WhatsApp" value={f.phone} onChange={set('phone')} error={fieldError(err, 'phone')} autoComplete="tel" />
              <TextField label="Business name" value={f.business} onChange={set('business')} error={fieldError(err, 'business')} />
              <TextField label="How many users?" type="number" min={1} value={f.usersNeeded} onChange={set('usersNeeded')} error={fieldError(err, 'usersNeeded')} />
              <div className="sm:col-span-2"><TextArea label="Your requirements" value={f.requirements} onChange={set('requirements')} error={fieldError(err, 'requirements')} rows={5} placeholder="What do you want to manage? Number of doctors, branches, integrations, timeline…" /></div>
              <div className="sm:col-span-2"><Button type="submit" loading={busy}>Send request</Button></div></form>)}
        </Card>
        <p className="text-center text-sm muted">Already have an account? <Link className="font-semibold text-accent-text" to="/login">Sign in</Link></p>
      </div>
    </AuthLayout>
  );
}
