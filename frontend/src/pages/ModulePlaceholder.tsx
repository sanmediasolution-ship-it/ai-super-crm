import { Navigate, useParams } from 'react-router-dom';
import { Hourglass } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { Card } from '../components/ui';
import { ICONS } from '../components/Sidebar';

const PHASE_NAME: Record<number, string> = { 2: 'Phase 2 · Dashboard, leads, customers, appointments and staff', 3: 'Phase 3 · Payments, invoices, memberships, inventory and reports', 4: 'Phase 4 · WhatsApp, Google Calendar, Facebook and Instagram', 5: 'Phase 5 · Voice-to-CRM and the AI Assistant', 6: 'Phase 6 · Automation engine, analytics and optimisation' };

export default function ModulePlaceholder() {
  const { module } = useParams(); const { me } = useAuth();
  const m = me?.modules.find((x) => x.key === module);
  if (!m) return <Navigate to="/app" replace />;
  if (m.built) return <Navigate to="/app" replace />;
  const Icon = ICONS[m.key] ?? Hourglass;
  return (
    <div className="mx-auto max-w-xl pt-10"><Card className="rise text-center">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-accent/15 text-accent-text"><Icon className="h-7 w-7" /></span>
      <h1 className="mt-4 text-2xl font-bold">{m.label}</h1>
      <p className="mt-2 text-sm muted">This module is not built yet. It is scheduled for</p>
      <p className="mt-1 font-semibold">{PHASE_NAME[m.phase]}</p>
      <p className="mt-4 text-xs faint">The sidebar already reflects your profession and permissions, so nothing will need to be reconfigured when it ships.</p>
    </Card></div>
  );
}
