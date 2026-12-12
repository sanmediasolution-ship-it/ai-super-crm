import { useState } from 'react';
import { Download } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, downloadFile } from '../../lib/api';
import { inr } from '../../lib/format';
import { Button, Card, Empty, ErrorNote, PageLoader, errText, useAsync, useToast } from '../../components/ui';
import { PageHead } from './kit';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const Stat = ({ label, value }: { label: string; value: string | number }) => <Card className="!p-4"><p className="text-xs uppercase tracking-wide faint">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p></Card>;

export default function Reports() {
  const toast = useToast(); const today = new Date(); const [to, setTo] = useState(iso(today)); const [from, setFrom] = useState(iso(new Date(today.getTime() - 29 * 864e5)));
  const r = useAsync(() => api.get<any>(`/reports/summary?from=${from}&to=${to}`), [from, to]); const d = r.data;
  const exp = (t: string) => downloadFile(`/reports/export/${t}?from=${from}&to=${to}`, `${t}-${from}-to-${to}.csv`).catch((e) => toast('err', errText(e)));
  const conv = d && d.newLeads > 0 ? `${Math.round((d.leadsConverted / d.newLeads) * 100)}%` : '—';
  return (
    <div className="space-y-4 pb-6">
      <PageHead title="Reports" sub="Figures come straight from your invoices, payments and records" action={
        <div className="flex flex-wrap items-end gap-2"><label className="text-xs muted">From<input type="date" className="input mt-1" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <label className="text-xs muted">To<input type="date" className="input mt-1" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label></div>} />
      {r.loading && !d ? <PageLoader /> : r.error ? <ErrorNote error={r.error} /> : d && (<>
        <div className="rise grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Collected" value={inr(d.collectedPaise)} /><Stat label="Invoiced" value={inr(d.invoicedPaise)} /><Stat label="Outstanding (now)" value={inr(d.outstandingPaise)} /><Stat label="Invoices" value={d.invoiceCount} />
          <Stat label="New customers" value={d.newCustomers} /><Stat label="New leads" value={d.newLeads} /><Stat label="Leads converted" value={d.leadsConverted} /><Stat label="Lead conversion" value={conv} />
        </div>
        <Card className="rise"><h2 className="mb-3 font-semibold">Daily collections</h2>
          {d.collectedPaise === 0 && d.dailyCollections.every((x: any) => x.paise === 0) ? <Empty title="No collections in this period" /> :
            <div className="h-64 w-full"><ResponsiveContainer><BarChart data={d.dailyCollections.map((x: any) => ({ day: x.day.slice(5), rupees: x.paise / 100 }))}><CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,.25)" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 11, fill: 'currentColor' }} interval="preserveStartEnd" /><YAxis tick={{ fontSize: 11, fill: 'currentColor' }} width={48} />
              <Tooltip formatter={(v) => inr(Number(v) * 100)} contentStyle={{ background: 'rgba(20,20,20,.92)', border: '1px solid rgba(255,255,255,.15)', borderRadius: 12, color: '#fff' }} /><Bar dataKey="rupees" fill="rgb(var(--accent, 200 238 74))" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>}</Card>
        <div className="rise grid gap-4 lg:grid-cols-3">
          <List title="Top services & products" rows={d.topServices.map((x: any) => [x.name, `${x.count} · ${inr(x.paise)}`])} />
          <List title="Staff revenue" rows={d.staffRevenue.map((x: any) => [x.name, inr(x.paise)])} />
          <List title="By payment method" rows={d.byMethod.map((x: any) => [x.method.toUpperCase(), inr(x.paise)])} />
        </div>
        <Card className="rise"><h2 className="mb-3 font-semibold">Appointments by status</h2>{Object.keys(d.appointments).length === 0 ? <p className="text-sm muted">No appointments in this period.</p> :
          <div className="flex flex-wrap gap-2">{Object.entries(d.appointments).map(([k, v]) => <span key={k} className="chip muted capitalize">{k.replace('_', ' ')}: {v as number}</span>)}</div>}</Card>
        <Card className="rise"><h2 className="mb-3 font-semibold">Export (CSV)</h2><div className="flex flex-wrap gap-2">{['payments', 'invoices', 'customers', 'leads'].map((t) => <Button key={t} variant="ghost" size="sm" onClick={() => exp(t)}><Download className="h-4 w-4" />{t}</Button>)}</div></Card>
      </>)}
    </div>
  );
}
function List({ title, rows }: { title: string; rows: string[][] }) {
  return <Card><h2 className="mb-3 font-semibold">{title}</h2>{rows.length === 0 ? <p className="text-sm muted">Nothing in this period.</p> : <ul className="divide-y hairline text-sm">{rows.map(([a, b]) => <li key={a} className="flex justify-between gap-3 py-2"><span className="truncate">{a}</span><b className="shrink-0">{b}</b></li>)}</ul>}</Card>;
}
