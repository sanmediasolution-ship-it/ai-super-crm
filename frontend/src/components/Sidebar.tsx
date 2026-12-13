import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutGrid, Sparkles, Target, Users, CalendarCheck, CalendarDays, Scissors, UserRoundCog, UsersRound, Building2, Wallet, FileText,
  Crown, Boxes, Workflow, BarChart3, Plug, Bell, Settings, CreditCard, Search, ChevronLeft, ChevronRight, ChevronsUpDown, Sun, Moon, LogOut, LifeBuoy, Trash2,
} from 'lucide-react';
import { Logo } from './Backdrop';
import { cx } from './ui';
import { useAuth, type Module } from '../lib/auth';
import { useTheme } from '../lib/theme';

export const ICONS: Record<string, typeof LayoutGrid> = {
  dashboard: LayoutGrid, ai_assistant: Sparkles, leads: Target, customers: Users, appointments: CalendarCheck, calendar: CalendarDays,
  services: Scissors, professionals: UserRoundCog, staff: UsersRound, branches: Building2, payments: Wallet, invoices: FileText,
  memberships: Crown, inventory: Boxes, automations: Workflow, reports: BarChart3, integrations: Plug, notifications: Bell,
  settings: Settings, subscription: CreditCard, support: LifeBuoy, trash: Trash2,
};
export const pathFor = (k: string) => (k === 'dashboard' ? '/app' : `/app/${k}`);

const GROUP_LABEL: Record<string, string> = { MAIN: 'MAIN', WORKSPACE: 'WORKSPACE', ACCOUNT: 'ACCOUNT' };

export function Sidebar({ collapsed, onToggle, onNavigate, openSearch }: { collapsed: boolean; onToggle: () => void; onNavigate?: () => void; openSearch: () => void }) {
  const { me, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const nav = useNavigate();
  const [menu, setMenu] = useState(false);
  if (!me) return null;
  const groups = ['MAIN', 'WORKSPACE', 'ACCOUNT'].map((g) => ({ g, items: [...me.modules, { key: 'support', group: 'ACCOUNT', phase: 1, built: true, label: 'Support' } as Module, { key: 'trash', group: 'ACCOUNT', phase: 1, built: true, label: 'Trash' } as Module].filter((m) => m.group === g) }));

  const Item = ({ m }: { m: Module }) => {
    const Icon = ICONS[m.key] ?? LayoutGrid;
    return (
      <NavLink to={pathFor(m.key)} end={m.key === 'dashboard'} onClick={onNavigate} title={collapsed ? m.label : undefined}
        className={({ isActive }) => cx('group relative flex items-center rounded-full border text-[15px] transition',
          collapsed ? 'mx-auto h-11 w-11 justify-center' : 'gap-3 px-4 py-2',
          isActive ? 'border-white/25 bg-white/10 font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,.15)]' : 'border-transparent hover:bg-white/5',
          !m.built && 'opacity-80')}>
        <Icon className="h-[19px] w-[19px] shrink-0" strokeWidth={1.8} />
        {!collapsed && <span className="truncate">{m.label}</span>}
        {!collapsed && !m.built && <span className="ml-auto rounded-full border hairline px-1.5 py-px text-[10px] faint">P{m.phase}</span>}
      </NavLink>
    );
  };

  return (
    <aside className={cx('glass relative flex h-full flex-col overflow-visible', collapsed ? 'w-[76px] rounded-[40px] py-4' : 'w-[300px] rounded-[40px] p-4')}>
      {/* lime glow behind the glass */}
      <svg aria-hidden className="pointer-events-none absolute right-2 top-1/3 h-72 w-44 opacity-30 blur-[40px]" viewBox="0 0 64 100" fill="rgb(var(--accent))"><path d="M40 0 6 56h22L18 100 58 40H36z" /></svg>

      <button onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        className="absolute -right-3.5 top-9 z-10 hidden h-8 w-8 items-center justify-center rounded-full bg-white text-black shadow-lg lg:flex">
        {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
      </button>

      <div className={cx('relative flex items-center', collapsed ? 'flex-col gap-3' : 'gap-3 px-1 pb-3 pt-1')}>
        <Link to="/app" aria-label="Home" className={cx('flex items-center', collapsed ? 'flex-col gap-3' : 'min-w-0 gap-3')}>
          <Logo size={collapsed ? 46 : 56} />
          {!collapsed && <div className="min-w-0"><div className="truncate text-xl font-bold tracking-tight">AI SUPER CRM</div><div className="truncate text-sm muted">{me.tenant.name}</div></div>}
        </Link>
      </div>

      <button onClick={openSearch} aria-label="Search modules" title="Search (⌘K)"
        className={cx('relative mb-1 flex items-center rounded-full border hairline bg-white/5 text-sm muted transition hover:bg-white/10', collapsed ? 'mx-auto mt-2 h-11 w-11 justify-center' : 'gap-3 px-4 py-2.5')}>
        <Search className="h-[18px] w-[18px]" />
        {!collapsed && <><span>Search modules</span><kbd className="ml-auto rounded-md bg-white/10 px-1.5 py-0.5 text-[11px]">⌘K</kbd></>}
      </button>

      <nav className="relative -mr-2 mt-1 flex-1 space-y-0.5 overflow-y-auto pr-2" aria-label="Main">
        {groups.map(({ g, items }) => items.length > 0 && (
          <div key={g}>
            {collapsed ? <div className="mx-auto my-2.5 h-px w-8 bg-white/15" /> : <div className="section-label">{GROUP_LABEL[g]}</div>}
            <div className="space-y-0.5">{items.map((m) => <Item key={m.key} m={m} />)}</div>
          </div>
        ))}
      </nav>

      <div className={cx('relative mt-2 border-t hairline pt-3', collapsed && 'flex flex-col items-center gap-3')}>
        <button onClick={toggle} role="switch" aria-checked={theme === 'dark'} aria-label="Night mode" title="Night mode"
          className={cx('flex items-center max-lg:hidden', collapsed ? 'h-11 w-11 justify-center rounded-full hover:bg-white/10' : 'w-full gap-3 rounded-full px-4 py-2 hover:bg-white/5')}>
          {theme === 'dark' ? <Moon className="h-[19px] w-[19px]" strokeWidth={1.8} /> : <Sun className="h-[19px] w-[19px]" strokeWidth={1.8} />}
          {!collapsed && <>
            <span className="text-[15px]">Night mode</span>
            <span className={cx('ml-auto flex h-7 w-12 items-center rounded-full p-1 transition', theme === 'dark' ? 'bg-accent' : 'bg-black/20')}>
              <span className={cx('h-5 w-5 rounded-full shadow transition', theme === 'dark' ? 'translate-x-5 bg-black' : 'translate-x-0 bg-white')} />
            </span></>}
        </button>

        <div className="relative">
          <button onClick={() => setMenu((v) => !v)} aria-haspopup="menu" aria-expanded={menu} aria-label="Account menu"
            className={cx('flex items-center rounded-full hover:bg-white/5', collapsed ? 'h-12 w-12 justify-center' : 'w-full gap-3 p-2')}>
            <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-white/25 bg-black/40 text-lg font-bold text-accent-text">
              {me.user.fullName.charAt(0).toUpperCase()}<span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-[#2b2825] bg-emerald-400" />
            </span>
            {!collapsed && <><span className="min-w-0 text-left"><span className="block truncate font-semibold">{me.user.fullName}</span><span className="block truncate text-sm muted">{me.user.role}</span></span><ChevronsUpDown className="ml-auto h-4 w-4 muted" /></>}
          </button>
          {menu && (
            <div role="menu" className={cx('glass glass-strong absolute bottom-full z-20 mb-2 w-56 rounded-3xl p-2', collapsed ? 'left-0' : 'left-0')}>
              <button role="menuitem" className="flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-sm hover:bg-white/10" onClick={() => { setMenu(false); nav('/app/settings'); onNavigate?.(); }}><Settings className="h-4 w-4" />Settings</button>
              <button role="menuitem" className="flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-sm hover:bg-white/10" onClick={() => { setMenu(false); void logout().then(() => nav('/login')); }}><LogOut className="h-4 w-4" />Sign out</button>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}

