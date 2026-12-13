import { OfflineBar } from './OfflineBar';
import { Orbit } from './Orbit';
import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Home, LayoutGrid, Menu, Search, X } from 'lucide-react';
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

function MobileChrome({ onSearch, onMore, onOrbit }: { onSearch: () => void; onMore: () => void; onOrbit: () => void }) {
  const { me } = useAuth(); const nav = useNavigate();
  if (!me) return null;
  const has = (k: string) => me.modules.some((m) => m.key === k);
  const pick = (...ks: string[]) => ks.find(has);
  const second = pick('customers', 'leads'); const fourth = pick('appointments', 'calendar', 'payments');
  const chips = me.modules.filter((m) => m.built && m.group !== 'ACCOUNT' && m.key !== 'dashboard').slice(0, 9);
  return (
    <>
      <header className="mb-3 lg:hidden">
        <div className="flex items-center gap-2.5">
          <Link to="/app" aria-label="Home" className="flex items-center gap-2.5"><Logo size={38} /><span className="text-xl font-extrabold tracking-tight text-accent-text">ai super crm</span></Link>
          <button onClick={() => nav('/app/settings')} aria-label="Account and settings"
            className="relative ml-auto flex h-11 w-11 items-center justify-center rounded-full border-2 border-white bg-gradient-to-br from-[#ffb3c6] to-[#ff7a9c] text-base font-bold text-white shadow-lg">
            {me.user.fullName.charAt(0).toUpperCase()}<span className="absolute -right-0.5 -top-0.5 h-3.5 w-3.5 rounded-full border-2 border-white bg-accent" />
          </button>
        </div>
        <button onClick={onSearch} aria-label="Search modules" className="glass mt-3 flex w-full items-center gap-3 rounded-full py-2.5 pl-5 pr-2.5 text-left">
          <Search className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold leading-tight">Where to?</span><span className="block truncate text-xs muted">Jump to any module · customers, leads, calendar</span></span>
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink shadow-[0_8px_18px_-6px_rgb(var(--accent)/.8)]"><ArrowRight className="h-5 w-5" /></span>
        </button>
        <nav aria-label="Modules" className="no-scrollbar -mx-3 mt-3 flex gap-2.5 overflow-x-auto px-3 pb-1">
          {chips.map((m) => { const Icon = ICONS[m.key] ?? LayoutGrid; return (
            <NavLink key={m.key} to={pathFor(m.key)} className={({ isActive }) => cx('glass relative flex h-[68px] w-[78px] shrink-0 flex-col items-center justify-center gap-1 rounded-[22px] text-[11px] font-medium', isActive && '!bg-white/90 text-accent-text')}>
              {({ isActive }) => (<><Icon className="h-[22px] w-[22px]" strokeWidth={1.7} /><span className="max-w-[68px] truncate">{m.label}</span>
                {isActive && <span className="absolute bottom-1 h-[3px] w-6 rounded-full bg-accent" />}</>)}
            </NavLink>); })}
        </nav>
      </header>

      <nav aria-label="Primary" className="glass fixed inset-x-3 bottom-3 z-30 flex h-[68px] items-center justify-between rounded-full px-3 lg:hidden"
        style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
        <Tab to="/app" end icon={Home} label="Home" />
        {second ? <Tab to={pathFor(second)} icon={ICONS[second]} label={me.modules.find((m) => m.key === second)!.label} /> : <span className="w-14" />}
        <button onClick={onOrbit} aria-label="Open Orbit navigation" className="-mt-8 flex h-[74px] w-[74px] items-center justify-center rounded-full border-4 border-white/80 bg-white shadow-[0_16px_30px_-8px_rgba(255,47,99,.75)] active:scale-95 transition-transform">
          <img src="/logo-mark.png" alt="" className="h-[58px] w-[58px] rounded-[26%]" /></button>
        {fourth ? <Tab to={pathFor(fourth)} icon={ICONS[fourth]} label={me.modules.find((m) => m.key === fourth)!.label} /> : <span className="w-14" />}
        <button onClick={onMore} className="flex w-14 flex-col items-center gap-0.5 text-[11px] font-medium muted" aria-label="All modules"><Menu className="h-[22px] w-[22px]" strokeWidth={1.8} />More</button>
      </nav>
    </>
  );
}

function Tab({ to, end, icon: Icon, label }: { to: string; end?: boolean; icon: typeof Home; label: string }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => cx('flex w-14 flex-col items-center gap-0.5 text-[11px] font-medium', isActive ? 'text-accent-text' : 'muted')}>
      <Icon className="h-[22px] w-[22px]" strokeWidth={1.8} /><span className="max-w-[56px] truncate">{label}</span>
    </NavLink>
  );
}

export function AppShell() {
  const { me, loading } = useAuth(); const loc = useLocation();
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('asc_sidebar') === '1'; } catch { return false; } });
  const [drawer, setDrawer] = useState(false); const [search, setSearch] = useState(false); const [orbit, setOrbit] = useState(false);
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
      <div className="mx-auto flex h-[100dvh] max-w-[1700px] gap-4 p-3 sm:p-4">
        <div className="hidden h-full shrink-0 lg:block"><Sidebar collapsed={collapsed} onToggle={() => setCollapsed((c) => !c)} openSearch={() => setSearch(true)} /></div>

        {drawer && (
          <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm max-lg:bg-[#4a2040]/30 lg:hidden" onMouseDown={(e) => e.target === e.currentTarget && setDrawer(false)}>
            <div className="h-full w-[320px] max-w-[88vw] p-3"><Sidebar collapsed={false} onToggle={() => setDrawer(false)} onNavigate={() => setDrawer(false)} openSearch={() => { setDrawer(false); setSearch(true); }} /></div>
          </div>
        )}

        <main className="min-w-0 flex-1 overflow-y-auto px-1 pb-28 pt-1 lg:pb-0" id="main">
          <MobileChrome onSearch={() => setSearch(true)} onMore={() => setDrawer(true)} onOrbit={() => setOrbit(true)} />
          {banner && <div role="status" className={cx('mb-4 flex flex-wrap items-center gap-3 rounded-3xl border px-5 py-3 text-sm', banner.tone)}>
            <span>{banner.text}</span><Link to="/app/subscription" className="ml-auto font-semibold underline">Manage subscription</Link></div>}
          <OfflineBar /><div key={loc.pathname} className="page-3d"><Outlet /></div>
        </main>
      </div>
      <CommandPalette open={search} onClose={() => setSearch(false)} />
      <button onClick={() => setOrbit(true)} aria-label="Open Orbit navigation" title="Orbit: spin through every module"
        className="fixed bottom-6 right-6 z-30 hidden h-16 w-16 items-center justify-center rounded-full bg-white shadow-[0_16px_34px_-8px_rgba(255,47,99,.7)] transition-transform hover:scale-110 active:scale-95 lg:flex">
        <img src="/logo-mark.png" alt="" className="h-12 w-12 rounded-[26%]" /></button>
      <Orbit open={orbit} onClose={() => setOrbit(false)} />
      {drawer && <button className="fixed right-4 top-4 z-50 rounded-full bg-white p-2 text-black lg:hidden" aria-label="Close menu" onClick={() => setDrawer(false)}><X className="h-4 w-4" /></button>}
    </div>
  );
}
