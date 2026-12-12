import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, type Me } from '../lib/auth';
import { AuthLayout } from './AuthLayout';
import { Card, Spinner, errText } from '../components/ui';

export default function VerifyEmail() {
  const [sp] = useSearchParams(); const nav = useNavigate(); const { setMe } = useAuth();
  const [state, setState] = useState<'working' | 'ok' | 'bad'>('working'); const [msg, setMsg] = useState('');
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return; once.current = true; // tokens are single-use; guard against StrictMode double-run
    const token = sp.get('token');
    if (!token) { setState('bad'); setMsg('This verification link is incomplete.'); return; }
    api.post<{ me: Me }>('/auth/verify-email', { token })
      .then((r) => { setMe(r.me); setState('ok'); setTimeout(() => nav('/app/onboarding', { replace: true }), 1200); })
      .catch((e) => { setState('bad'); setMsg(errText(e)); });
  }, [sp, nav, setMe]);
  return (
    <AuthLayout><Card className="rise text-center">
      {state === 'working' && <><Spinner className="mx-auto h-8 w-8" /><p className="mt-4 muted">Verifying your email…</p></>}
      {state === 'ok' && <><CheckCircle2 className="mx-auto h-12 w-12 text-accent-text" /><h1 className="mt-4 text-2xl font-bold">Email verified</h1><p className="mt-2 muted">Your 14-day free trial has started. Taking you to your workspace…</p></>}
      {state === 'bad' && <><XCircle className="mx-auto h-12 w-12 text-danger" /><h1 className="mt-4 text-2xl font-bold">Link not valid</h1><p className="mt-2 muted">{msg}</p><Link to="/login" className="btn-accent mt-6">Go to sign in</Link></>}
    </Card></AuthLayout>
  );
}
