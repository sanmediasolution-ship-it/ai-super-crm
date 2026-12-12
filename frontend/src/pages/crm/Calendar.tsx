import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../../lib/api';
import { Button, Card, ErrorNote, cx, useAsync } from '../../components/ui';
import { AppointmentForm, editAppt, newAppt } from './Appointments';
import { PageHead, fmtTime, useCan } from './kit';

const HOURS = Array.from({ length: 18 }, (_, i) => i + 6); // 6:00 – 23:00 (earlier/later appointments are shown in the first/last row)
const rowOf = (d: Date) => Math.min(23, Math.max(6, d.getHours()));
const mondayOf = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const STATUS_BG: Record<string, string> = { scheduled: 'border-accent/50 bg-accent/15', confirmed: 'border-ok/50 bg-ok/15', completed: 'border-ink/20 bg-white/5 opacity-70', cancelled: 'hidden', no_show: 'hidden' };

export default function CalendarPage() {
  const can = useCan(); const [week, setWeek] = useState(() => mondayOf(new Date())); const [edit, setEdit] = useState<any | null>(null);
  const end = new Date(week); end.setDate(end.getDate() + 7);
  const list = useAsync(() => api.get<any>(`/appointments?from=${week.toISOString()}&to=${end.toISOString()}&limit=500`), [week.getTime()]);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(week); d.setDate(d.getDate() + i); return d; });
  const shift = (n: number) => setWeek((w) => { const x = new Date(w); x.setDate(x.getDate() + n * 7); return x; });
  const today = new Date().toDateString();
  return (
    <div className="space-y-4 pb-6">
      <PageHead title="Calendar" sub={`${days[0].toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${days[6].toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`}
        action={<div className="flex gap-2"><Button variant="ghost" aria-label="Previous week" onClick={() => shift(-1)}><ChevronLeft className="h-4 w-4" /></Button><Button variant="ghost" onClick={() => setWeek(mondayOf(new Date()))}>Today</Button>
          <Button variant="ghost" aria-label="Next week" onClick={() => shift(1)}><ChevronRight className="h-4 w-4" /></Button></div>} />
      <ErrorNote error={list.error} />
      <Card className="rise overflow-x-auto !p-0">
        <div className="grid min-w-[860px] grid-cols-[56px_repeat(7,1fr)]">
          <div className="border-b hairline" />
          {days.map((d) => <div key={d.toISOString()} className={cx('border-b border-l hairline px-2 py-3 text-center text-sm', d.toDateString() === today && 'text-accent-text')}><span className="block text-xs faint">{d.toLocaleDateString('en-IN', { weekday: 'short' })}</span><span className="font-semibold">{d.getDate()}</span></div>)}
          {HOURS.map((h) => (<div key={h} className="contents">
            <div className="h-16 border-b hairline pr-2 pt-1 text-right text-[11px] faint">{h}:00</div>
            {days.map((d) => {
              const cell = (list.data?.items ?? []).filter((a: any) => { const s = new Date(a.startsAt); return s.toDateString() === d.toDateString() && rowOf(s) === h; });
              return (<div key={d.toISOString() + h} className="relative h-16 border-b border-l hairline">
                {can('appointments.manage') && <button aria-label={`New appointment ${d.toDateString()} ${h}:00`} className="absolute inset-0 opacity-0 hover:bg-white/5 hover:opacity-100" onClick={() => { const s = new Date(d); s.setHours(h, 0, 0, 0); setEdit(newAppt(s)); }} />}
                {cell.map((a: any, i: number) => (<button key={a.id} onClick={() => can('appointments.manage') && setEdit(editAppt(a))} style={{ top: 2 + i * 14, height: 'calc(100% - 4px)' }}
                  className={cx('absolute inset-x-1 z-10 overflow-hidden rounded-xl border px-1.5 py-0.5 text-left text-[11px] leading-tight', STATUS_BG[a.status])}><b>{fmtTime(a.startsAt)}</b> {a.customer}<span className="block truncate faint">{a.service ?? ''}</span></button>))}
              </div>);
            })}</div>))}
        </div>
      </Card>
      {edit && <AppointmentForm init={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
    </div>
  );
}
