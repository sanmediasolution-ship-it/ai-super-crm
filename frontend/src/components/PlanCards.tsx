import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { cx } from './ui';

export type PlanInfo = { code: string; name: string; edition: 'cloud' | 'offline'; tier: 'offline' | 'basic' | 'pro'; price_paise: number; list_price_paise: number | null; period_months: number;
  max_users: number | null; max_professionals: number | null; ai_enabled: boolean; integrations_enabled: boolean; features: string[] };

export const TIERS: { tier: PlanInfo['tier']; title: string; blurb: string }[] = [
  { tier: 'offline', title: 'Offline', blurb: 'Saved on your own device. Works with no internet.' },
  { tier: 'basic', title: 'Online Basic', blurb: 'Cloud CRM for small teams. No AI or integrations.' },
  { tier: 'pro', title: 'Online Pro', blurb: 'Cloud CRM with AI assistant and integrations.' },
];
export const rupees = (paise: number) => '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 });
export const planFor = (plans: PlanInfo[], tier: PlanInfo['tier'], period: 1 | 12) => plans.find((p) => p.tier === tier && p.period_months === period);

/** One card per tier. Shows the original price struck through next to the offer price. */
export function PlanCards({ plans, period, selected, onSelect, ctaTo }: { plans: PlanInfo[]; period: 1 | 12; selected?: PlanInfo['tier']; onSelect?: (t: PlanInfo['tier']) => void; ctaTo?: (p: PlanInfo) => string }) {
  return (
    <div className="grid gap-4 md:grid-cols-3" role={onSelect ? 'radiogroup' : undefined} aria-label="Plans">
      {TIERS.map(({ tier, title, blurb }) => {
        const p = planFor(plans, tier, period); if (!p) return null;
        const on = selected === tier; const save = p.list_price_paise ? Math.round((1 - p.price_paise / p.list_price_paise) * 100) : 0;
        const unit = period === 12 ? 'year' : 'month';
        const lines = [
          p.max_users ? `Up to ${p.max_users} users and ${p.max_professionals} doctors/professionals` : tier === 'offline' ? 'Customers, leads, appointments, services' : 'Unlimited local records',
          ...(tier === 'offline' ? ['Data stays on your device; works with no internet', 'Backup and restore file you control'] : []),
          ...(tier !== 'offline' ? ['Leads, customers, appointments, billing, inventory, reports', 'Data saved securely in the cloud'] : []),
          p.ai_enabled ? 'AI assistant' : tier === 'basic' ? 'No AI assistant' : '', p.integrations_enabled ? 'WhatsApp, Google Calendar and Meta integrations' : tier === 'basic' ? 'No integrations' : '',
          '30-day trash bin with restore', '14-day free trial',
        ].filter(Boolean);
        const body = (<>
          <span className="flex items-start justify-between gap-2"><span className="text-lg font-bold">{title}</span>
            {tier === 'pro' && <span className="rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-bold text-accent-ink">Most popular</span>}</span>
          <span className="mt-1 block text-sm muted">{blurb}</span>
          <span className="mt-4 block">
            {p.list_price_paise && <span className="mr-2 text-base muted line-through">{rupees(p.list_price_paise)}</span>}
            <span className="text-4xl font-extrabold">{rupees(p.price_paise)}</span><span className="muted"> / {unit}</span></span>
          {save > 0 && <span className="mt-1 inline-block rounded-full bg-accent/15 px-2.5 py-0.5 text-xs font-bold text-accent-text">Offer · save {save}%</span>}
          <span className="mt-4 block space-y-1.5 text-sm">{lines.map((l) => <span key={l} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" />{l}</span>)}</span>
        </>);
        const cls = cx('block rounded-3xl border p-5 text-left transition', on || (tier === 'pro' && !onSelect) ? 'border-accent bg-accent/10' : 'hairline bg-white/5 hover:bg-white/10');
        return onSelect
          ? <button type="button" role="radio" aria-checked={on} key={tier} onClick={() => onSelect(tier)} className={cls}>{body}</button>
          : (<div key={tier} className={cls}>{body}<Link to={ctaTo!(p)} className="mt-5 block rounded-full bg-accent px-5 py-3 text-center font-semibold text-accent-ink">Start free trial</Link></div>);
      })}
    </div>
  );
}

export function PeriodToggle({ period, onChange }: { period: 1 | 12; onChange: (p: 1 | 12) => void }) {
  return (
    <div role="tablist" aria-label="Billing period" className="inline-flex rounded-full border hairline bg-white/5 p-1 text-sm">
      {([1, 12] as const).map((v) => (
        <button key={v} role="tab" aria-selected={period === v} onClick={() => onChange(v)} className={cx('rounded-full px-4 py-1.5 font-semibold transition', period === v ? 'bg-accent text-accent-ink' : 'muted')}>
          {v === 1 ? 'Monthly' : 'Yearly · 2 months free'}</button>))}
    </div>
  );
}
