import { Link } from 'react-router-dom';
import { AlertTriangle, Bell, Info } from 'lucide-react';
import { api } from '../../lib/api';
import { Card, Empty, ErrorNote, PageLoader, useAsync } from '../../components/ui';
import { PageHead } from './kit';

export default function Notifications() {
  const n = useAsync(() => api.get<any>('/notifications'), []);
  return (
    <div className="space-y-4 pb-6"><PageHead title="Notifications" sub="Things that need attention right now, worked out live from your records" />
      <Card className="rise !p-0">{n.loading && !n.data ? <PageLoader /> : n.error ? <div className="p-4"><ErrorNote error={n.error} /></div> : n.data!.items.length === 0 ? <Empty title="You're all caught up" text="Follow-ups, overdue invoices, low stock and expiring plans will show up here." /> :
        <ul className="divide-y hairline">{n.data!.items.map((x: any) => <li key={x.id}><Link to={x.link} className="flex items-start gap-3 px-5 py-4 hover:bg-white/5">
          {x.severity === 'danger' ? <AlertTriangle className="mt-0.5 h-5 w-5 text-danger" /> : x.severity === 'warn' ? <Bell className="mt-0.5 h-5 w-5 text-warn" /> : <Info className="mt-0.5 h-5 w-5 text-accent-text" />}
          <div><p className="font-medium">{x.title}</p><p className="text-sm muted">{x.detail}</p></div></Link></li>)}</ul>}</Card></div>
  );
}
