import { createContext, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { NavLink, Navigate, Outlet, useNavigate } from 'react-router-dom';
import { Activity, Building2, CreditCard, LayoutGrid, LifeBuoy, LogOut, Moon, ShieldCheck, Sun, Users } from 'lucide-react';
import { api } from '../lib/api';
import { useTheme } from '../lib/theme';
import { Backdrop, Logo } from '../components/Backdrop';
import { Button, Card, ErrorNote, PageLoader, TextField, cx } from '../components/ui';

type Admin = { id: string; email: string; name: string };
const Ctx = createContext<{ admin: Admin | null; loading: boolean; setAdmin: (a: Admin | null) => void }>(null as any);
export const useAdmin = () => useContext(Ctx);

export function AdminProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<Admin | null>(null); const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!window.location.pathname.startsWith('/admin')) { setLoading(false); return; } // don't probe admin session on tenant pages
    api.get<{ admin: Admin }>('/admin/auth/me').then((r) => setAdmin(r.admin)).catch(() => setAdmin(null)).finally(() => setLoading(false)); }, []);
  return <Ctx.Provider value={{ admin, loading, setAdmin }}>{children}</Ctx.Provider>;
}

const NAV = [
  ['/admin', 'Overview', LayoutGrid, true], ['/admin/businesses', 'Businesses', Building2, false], ['/admin/billing', 'Plans & payments', CreditCard, false],
  ['/admin/users', 'Users', Users, false], ['/admin/support', 'Support', LifeBuoy, false], ['/admin/system', 'System & audit', Activity, false],
] as const;

export function AdminShell() {
  const { admin, loading, setAdmin } = useAdmin(); const { theme, toggle } = useTheme(); const nav = useNavigate();
  const out = useCallback(async () => { await api.post('/admin/auth/logout').catch(() => undefined); setAdmin(null); nav('/admin/login'); }, [nav, setAdmin]);
  if (loading) return <><Backdrop /><PageLoader /></>;
  if (!admin) return <Navigate to="/admin/login" replace />;
  return (
    <div className="min-h-screen"><Backdrop />
      <div className="mx-auto flex min-h-screen max-w-[1700px] flex-col gap-4 p-3 sm:p-4 lg:h-screen lg:flex-row">
        <aside className="glass flex shrink-0 flex-col rounded-[32px] p-4 lg:w-[280px]">
          <div className="flex items-center gap-3 px-1 pb-3"><Logo size={48} /><div><div className="font-bold leading-tight tracking-tight">Super Admin</div><div className="flex items-center gap-1 text-xs muted"><ShieldCheck className="h-3 w-3" />AI SUPER CRM</div></div></div>
          <nav className="flex gap-1 overflow-x-auto lg:flex-1 lg:flex-col lg:overflow-visible" aria-label="Admin">
            {NAV.map(([to, label, Icon, end]) => (<NavLink key={to} to={to} end={end} className={({ isActive }) => cx('flex shrink-0 items-center gap-3 whitespace-nowrap rounded-full border px-4 py-2.5 text-sm transition', isActive ? 'border-white/25 bg-white/10 font-semibold' : 'border-transparent hover:bg-white/5')}>
              <Icon className="h-[18px] w-[18px]" strokeWidth={1.8} />{label}</NavLink>))}
          </nav>
          <div className="mt-3 flex items-center gap-2 border-t hairline pt-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-white/25 bg-black/40 font-bold text-accent-text">{admin.name.charAt(0)}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{admin.name}</span><span className="block truncate text-xs muted">{admin.email}</span></span>
            <button onClick={toggle} aria-label="Toggle theme" className="rounded-full p-2 hover:bg-white/10">{theme === 'dark' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}</button>
            <button onClick={out} aria-label="Sign out" className="rounded-full p-2 hover:bg-white/10"><LogOut className="h-4 w-4" /></button>
          </div>
        </aside>
        <main className="min-w-0 flex-1 overflow-y-auto px-1 pt-1"><Outlet /></main>
      </div>
    </div>
  );
}

export function AdminLogin() {
  const { admin, setAdmin } = useAdmin(); const nav = useNavigate();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  if (admin) return <Navigate to="/admin" replace />;
  async function submit(e: FormEvent) { e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await api.post<{ admin: Admin }>('/admin/auth/login', { email, password }); setAdmin(r.admin); nav('/admin'); } catch (x) { setErr(x); } finally { setBusy(false); } }
  return (
    <div className="min-h-screen"><Backdrop /><div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
      <div className="mb-6 flex items-center gap-3"><Logo size={48} /><div><div className="text-lg font-bold">Super Admin</div><div className="text-xs muted">Authorised personnel only</div></div></div>
      <Card className="rise"><form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
        <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
        <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        <Button type="submit" loading={busy} className="w-full py-3">Sign in</Button></form></Card></div></div>
  );
}
