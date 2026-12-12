import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, fieldError } from '../lib/api';
import { AuthLayout } from './AuthLayout';
import { Button, Card, ErrorNote, TextField, useToast } from '../components/ui';

export function ForgotPassword() {
  const [email, setEmail] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null); const [sent, setSent] = useState<{ url?: string } | null>(null);
  async function submit(e: FormEvent) { e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await api.post<{ devResetUrl?: string }>('/auth/forgot-password', { email }); setSent({ url: r.devResetUrl }); } catch (e2) { setErr(e2); } finally { setBusy(false); } }
  return (
    <AuthLayout><Card className="rise">
      <h1 className="text-2xl font-bold">Reset your password</h1>
      {sent ? <div className="mt-4 space-y-3 text-sm muted"><p>If that email is registered, a reset link has been sent. It is valid for one hour.</p>
        {sent.url && <p className="rounded-2xl border border-warn/40 bg-warn/10 p-3 text-warn">Development mode: <a className="break-all font-semibold underline" href={sent.url}>open reset link</a></p>}
        <Link to="/login" className="font-semibold text-accent-text">Back to sign in</Link></div> : (
        <form onSubmit={submit} className="mt-5 space-y-4" noValidate><ErrorNote error={err} />
          <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <Button type="submit" loading={busy} className="w-full py-3">Send reset link</Button>
          <Link to="/login" className="block text-center text-sm muted hover:text-ink">Back to sign in</Link></form>)}
    </Card></AuthLayout>
  );
}

export function ResetPassword() {
  const [sp] = useSearchParams(); const nav = useNavigate(); const toast = useToast();
  const [password, setPassword] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null);
  async function submit(e: FormEvent) { e.preventDefault(); setBusy(true); setErr(null);
    try { await api.post('/auth/reset-password', { token: sp.get('token') ?? '', password }); toast('ok', 'Password updated. Please sign in.'); nav('/login'); } catch (e2) { setErr(e2); } finally { setBusy(false); } }
  return (
    <AuthLayout><Card className="rise"><h1 className="text-2xl font-bold">Choose a new password</h1>
      <form onSubmit={submit} className="mt-5 space-y-4" noValidate><ErrorNote error={err} />
        <TextField label="New password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} error={fieldError(err, 'password')} hint="8+ characters with a letter and a number" autoComplete="new-password" required />
        <Button type="submit" loading={busy} className="w-full py-3">Update password</Button></form></Card></AuthLayout>
  );
}
