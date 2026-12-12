import { inr } from '../lib/format';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, Clock, Building2, UsersRound, ArrowUpRight } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate } from '../lib/format';
import { Card, ErrorNote, PageLoader, StatusChip, cx, useAsync } from '../components/ui';

type Dash = { categoryLabel: string; stats: { teamMembers: number; branches: number; trialDaysLeft: number }; goals: string[];
  widgets: { title: string; value: number | null; unit?: string | null }[]; checklist: { key: string; label: string; done: boolean }[] };

const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

function Ring({ days, total }: { days: number; total: number }) {
  const r = 38, c = 2 * Math.PI * r, pct = Math.min(1, days / Math.max(total, 1));
  return (<svg viewBox="0 0 96 96" className="h-24 w-24 -rotate-90" role="img" aria-label={`${days} days left`}>
    <circle cx="48" cy="48" r={r} fill="none" stroke="currentColor" strokeOpacity=".15" strokeWidth="9" />
    <circle cx="48" cy="48" r={r} fill="none" stroke="rgb(var(--accent))" strokeWidth="9" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} /></svg>);
}

export default function Dashboard() {
  const { me } = useAuth();
  const d = useAsync(() => api.get<Dash>('/dashboard'), []);
  if (!me) return null;
  if (d.loading) return <PageLoader />;
  if (d.error || !d.data) return <ErrorNote error={d.error} />;
  const s = me.subscription; const x = d.data;
  const done = x.checklist.filter((c) => c.done).length;

  return (
    <div className="space-y-4 pb-6">
      <div className="rise flex flex-wrap items-end justify-between gap-3 px-1">
        <div><p className="text-sm muted">{greet()}, {me.user.fullName.split(' ')[0]}</p>
          <h1 className="text-3xl font-bold tracking-tight">{me.tenant.name}</h1></div>
        <span className="chip text-xs muted">{x.categoryLabel}</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="rise lg:col-span-2">
          <div className="flex flex-wrap items-center gap-6">
            <div className="relative">
              <Ring days={s.remainingDays} total={s.effectiveStatus === 'trial' ? 14 : 30} />
              <div className="absolute inset-0 flex flex-col items-center justify-center"><span className="text-2xl font-bold leading-none">{s.remainingDays}</span><span className="text-[10px] muted">days left</span></div>
            </div>
            <div className="min-w-[200px] flex-1">
              <div className="flex items-center gap-2"><h2 className="text-lg font-semibold">Subscription</h2><StatusChip status={s.effectiveStatus} /></div>
              <p className="mt-1 text-sm muted">{s.effectiveStatus === 'trial' ? `Free trial ends ${fmtDate(s.trialEnd)}.` : s.effectiveStatus === 'active' ? `Renews ${fmtDate(s.periodEnd)}.` : 'Manage your plan to continue.'}</p>
              <Link to="/app/subscription" className="btn-accent mt-3 !px-4 !py-2">{s.effectiveStatus === 'active' ? 'View plan' : 'Subscribe · ₹999/mo'}<ArrowUpRight className="h-4 w-4" /></Link>
            </div>
          </div>
          <dl className="mt-6 grid grid-cols-3 gap-3 border-t hairline pt-5 text-sm">
            {[['Plan', 'Professional'], [s.effectiveStatus === 'active' ? 'Paid until' : 'Trial started', fmtDate(s.effectiveStatus === 'active' ? s.periodEnd : s.trialStart)], [s.effectiveStatus === 'active' ? 'Renews' : 'Trial ends', fmtDate(s.effectiveStatus === 'active' ? s.periodEnd : s.trialEnd)]].map(([k, v]) => (
              <div key={k}><dt className="text-[11px] muted">{k}</dt><dd className="mt-0.5 font-semibold">{v}</dd></div>))}
          </dl>
        </Card>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-1">
          <Card className="rise !p-5"><div className="flex items-center justify-between"><UsersRound className="h-5 w-5 text-accent-text" /><span className="text-xs muted">Team members</span></div><p className="mt-2 text-3xl font-bold">{x.stats.teamMembers}</p></Card>
          <Card className="rise !p-5"><div className="flex items-center justify-between"><Building2 className="h-5 w-5 text-accent-text" /><span className="text-xs muted">Branches</span></div><p className="mt-2 text-3xl font-bold">{x.stats.branches}</p></Card>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="rise lg:col-span-1">
          <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Setup progress</h2><span className="text-xs muted">{done}/{x.checklist.length}</span></div>
          <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${(done / x.checklist.length) * 100}%` }} /></div>
          <ul className="space-y-2.5">{x.checklist.map((c) => (<li key={c.key} className="flex items-start gap-2.5 text-sm">
            {c.done ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 faint" />}<span className={cx(c.done && 'muted line-through')}>{c.label}</span></li>))}</ul>
          {x.goals.length > 0 && <div className="mt-5 border-t hairline pt-4"><p className="mb-2 text-xs muted">You chose to manage</p><div className="flex flex-wrap gap-1.5">{x.goals.map((g) => <span key={g} className="chip muted">{g}</span>)}</div></div>}
        </Card>

        <Card className="rise lg:col-span-2">
          <div className="mb-4 flex items-center justify-between"><h2 className="font-semibold">{x.categoryLabel} widgets</h2>
            <span className="inline-flex items-center gap-1.5 text-xs muted"><Clock className="h-3.5 w-3.5" />Live numbers from your records</span></div>
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {x.widgets.map((w) => (<div key={w.title} className="flex items-center justify-between rounded-2xl border hairline bg-white/5 px-4 py-3"><span className="text-sm">{w.title}</span>{w.value === null ? <span className="ml-2 shrink-0 whitespace-nowrap rounded-full border hairline px-2 py-0.5 text-[10px] faint">Coming soon</span> : <span className="ml-2 text-xl font-bold">{w.unit === 'inr' ? inr(w.value) : w.value}</span>}</div>))}
          </div>
        </Card>
      </div>
    </div>
  );
}
