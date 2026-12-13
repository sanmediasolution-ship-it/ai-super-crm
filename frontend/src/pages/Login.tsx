import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useAuth, type Me } from '../lib/auth';
import { AuthLayout } from './AuthLayout';
import { Button, Card, ErrorNote, TextField } from '../components/ui';

export default function Login() {
  const { setMe } = useAuth(); const nav = useNavigate(); const loc = useLocation();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null);
  const [resent, setResent] = useState<{ url?: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null); setResent(null);
    try { const me = await api.post<Me>('/auth/login', { email, password }); setMe(me); nav((loc.state as any)?.from ?? '/app', { replace: true }); }
    catch (e2) { setErr(e2); } finally { setBusy(false); }
  }
  async function restoreAccount() {
    setBusy(true); try { const me = await api.post<Me>('/auth/restore-account', { email, password }); setMe(me); nav('/app', { replace: true }); } catch (e2) { setErr(e2); } finally { setBusy(false); }
  }
  async function resend() {
    const r = await api.post<{ devVerificationUrl?: string }>('/auth/resend-verification', { email }); setResent({ url: r.devVerificationUrl });
  }
  return (
    <AuthLayout><Card className="rise">
      <h1 className="text-2xl font-bold">Welcome back</h1><p className="mb-6 mt-1 text-sm muted">Sign in to your workspace.</p>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <ErrorNote error={err} />
        {err instanceof ApiError && err.code === 'email_not_verified' && (
          <div className="text-sm"><button type="button" onClick={resend} className="font-semibold text-accent-text underline">Resend verification email</button>
            {resent && <p className="mt-2 muted">If the address is registered, a new link is on its way.{resent.url && <> Dev link: <a className="break-all underline" href={resent.url}>open</a></>}</p>}</div>)}
        {err instanceof ApiError && err.code === 'account_pending_deletion' && (
          <div className="rounded-2xl border hairline bg-white/5 p-3 text-sm"><p>This workspace was deleted. You can still restore it{typeof (err.details as any)?.daysLeft === 'number' ? ` (${(err.details as any).daysLeft} days left)` : ''}.</p>
            <Button type="button" className="mt-2" loading={busy} onClick={restoreAccount}>Restore my account</Button></div>)}
        <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        <Button type="submit" loading={busy} className="w-full py-3">Sign in</Button>
      </form>
      <div className="mt-5 flex justify-between text-sm"><Link className="muted hover:text-ink" to="/forgot-password">Forgot password?</Link><span><Link className="muted hover:text-ink" to="/pricing">Pricing</Link> · <Link className="font-semibold text-accent-text" to="/register">Create account</Link></span></div>
    </Card></AuthLayout>
  );
}
