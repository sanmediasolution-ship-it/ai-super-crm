import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Menu, Search, X } from 'lucide-react';
import { Sidebar, ICONS, pathFor } from './Sidebar';
import { Backdrop, Logo } from './Backdrop';
import { PageLoader, cx } from './ui';
import { useAuth } from '../lib/auth';
import { fmtDate } from '../lib/format';

function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { me } = useAuth(); const nav = useNavigate(); const [q, setQ] = useState(''); const [idx, setIdx] = useState(0);
  const items = useMemo(() => [...(me?.modules ?? []), { key: 'support', label: 'Support', built: true, phase: 1 } as any]
    .filter((m) => m.label.toLowerCase().includes(q.toLowerCase())), [me, q]);
  useEffect(() => { if (open) { setQ(''); setIdx(0); } }, [open]);
  if (!open) return null;
  const go = (k: string) => { nav(pathFor(k)); onClose(); };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 p-4 pt-[12vh] backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Search modules" className="glass glass-strong rise w-full max-w-lg overflow-hidden rounded-[28px]">
        <div className="flex items-center gap-3 border-b hairline px-5 py-4"><Search className="h-5 w-5 muted" />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setIdx(0); }} placeholder="Jump to a module…" className="w-full bg-transparent text-base outline-none placeholder:text-ink/40"
            onKeyDown={(e) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowDown') setIdx((i) => Math.min(i + 1, items.length - 1)); if (e.key === 'ArrowUp') setIdx((i) => Math.max(i - 1, 0)); if (e.key === 'Enter' && items[idx]) go(items[idx].key); }} /></div>
        <ul className="max-h-80 overflow-y-auto p-2">
          {items.length === 0 && <li className="px-4 py-6 text-center text-sm muted">No modules match “{q}”.</li>}
          {items.map((m, i) => { const Icon = ICONS[m.key]; return (
            <li key={m.key}><button onMouseEnter={() => setIdx(i)} onClick={() => go(m.key)} className={cx('flex w-full items-center gap-3 rounded-2xl px-4 py-2.5 text-left text-sm', i === idx && 'bg-white/10')}>
              {Icon && <Icon className="h-4 w-4" />}<span>{m.label}</span>{!m.built && <span className="ml-auto text-[11px] faint">Phase {m.phase}</span>}</button></li>); })}
        </ul>
      </div>
    </div>
  );
}

export function AppShell() {
  const { me, loading } = useAuth(); const loc = useLocation();
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('asc_sidebar') === '1'; } catch { return false; } });
  const [drawer, setDrawer] = useState(false); const [search, setSearch] = useState(false);
  useEffect(() => { try { localStorage.setItem('asc_sidebar', collapsed ? '1' : '0'); } catch { /* ignore */ } }, [collapsed]);
  useEffect(() => { setDrawer(false); }, [loc.pathname]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch((s) => !s); } };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, []);

  if (loading) return <><Backdrop /><PageLoader /></>;
  if (!me) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (!me.tenant.onboardingCompleted && loc.pathname !== '/app/onboarding') return <Navigate to="/app/onboarding" replace />;

  const s = me.subscription;
  const banner = !s.hasAccess ? { tone: 'bg-danger/15 border-danger/40 text-danger', text: s.effectiveStatus === 'suspended' ? 'Your account is suspended.' : 'Your trial or subscription has ended — CRM features are paused until you subscribe.' }
    : s.effectiveStatus === 'trial' && s.remainingDays <= 3 ? { tone: 'bg-warn/15 border-warn/40 text-warn', text: `Your free trial ends in ${s.remainingDays} day${s.remainingDays === 1 ? '' : 's'} (${fmtDate(s.trialEnd)}).` } : null;

  return (
    <div className="min-h-screen">
      <Backdrop />
      <div className="mx-auto flex h-screen max-w-[1700px] gap-4 p-3 sm:p-4">
        <div className="hidden h-full shrink-0 lg:block"><Sidebar collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} openSearch={() => setSearch(true)} /></div>

        {drawer && (
          <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden" onMouseDown={(e) => e.target === e.currentTarget && setDrawer(false)}>
            <div className="h-full w-[320px] max-w-[88vw] p-3"><Sidebar collapsed={false} onToggle={() => setDrawer(false)} onNavigate={() => setDrawer(false)} openSearch={() => { setDrawer(false); setSearch(true); }} /></div>
          </div>
        )}

        <main className="min-w-0 flex-1 overflow-y-auto px-1 pt-1" id="main">
          <header className="mb-4 flex items-center gap-3 lg:hidden">
            <button className="glass flex h-11 w-11 items-center justify-center rounded-full" aria-label="Open menu" onClick={() => setDrawer(true)}><Menu className="h-5 w-5" /></button>
            <Logo size={36} /><span className="font-bold tracking-tight">AI SUPER CRM</span>
            <button className="glass ml-auto flex h-11 w-11 items-center justify-center rounded-full" aria-label="Search modules" onClick={() => setSearch(true)}><Search className="h-5 w-5" /></button>
          </header>
          {banner && <div role="status" className={cx('mb-4 flex flex-wrap items-center gap-3 rounded-3xl border px-5 py-3 text-sm', banner.tone)}>
            <span>{banner.text}</span><Link to="/app/subscription" className="ml-auto font-semibold underline">Manage subscription</Link></div>}
          <Outlet />
        </main>
      </div>
      <CommandPalette open={search} onClose={() => setSearch(false)} />
      {drawer && <button className="fixed right-4 top-4 z-50 rounded-full bg-white p-2 text-black lg:hidden" aria-label="Close menu" onClick={() => setDrawer(false)}><X className="h-4 w-4" /></button>}
    </div>
  );
}
