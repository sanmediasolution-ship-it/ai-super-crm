import { useState, type FormEvent } from 'react';
import { api, fieldError } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { Button, Card, Empty, ErrorNote, Modal, PageLoader, SelectField, StatusChip, TextArea, TextField, errText, useAsync, useToast } from '../components/ui';

export default function Support() {
  const toast = useToast();
  const list = useAsync(() => api.get<{ tickets: any[] }>('/support/tickets'), []);
  const [open, setOpen] = useState(false); const [f, setF] = useState({ subject: '', body: '', priority: 'normal' }); const [err, setErr] = useState<unknown>(null);
  const [sel, setSel] = useState<string | null>(null);
  async function create(e: FormEvent) { e.preventDefault(); setErr(null);
    try { await api.post('/support/tickets', f); toast('ok', 'Ticket created'); setOpen(false); setF({ subject: '', body: '', priority: 'normal' }); list.reload(); } catch (x) { setErr(x); } }
  return (
    <div className="space-y-4 pb-6">
      <div className="rise flex items-center justify-between px-1"><h1 className="text-3xl font-bold tracking-tight">Support</h1><Button onClick={() => setOpen(true)}>New ticket</Button></div>
      <Card className="rise !p-0">{list.loading ? <PageLoader /> : (list.data?.tickets.length ?? 0) === 0 ? <Empty title="No tickets yet" text="Need help? Open a ticket and our team will reply here and by email." /> : (
        <ul className="divide-y hairline">{list.data!.tickets.map((t) => (<li key={t.id}><button onClick={() => setSel(t.id)} className="flex w-full items-center justify-between gap-3 px-6 py-4 text-left hover:bg-white/5">
          <span><span className="block font-medium">{t.subject}</span><span className="text-xs faint">{fmtDateTime(t.created_at)}</span></span><StatusChip status={t.status} /></button></li>))}</ul>)}</Card>
      <Modal open={open} onClose={() => setOpen(false)} title="New support ticket"><form onSubmit={create} className="space-y-4" noValidate><ErrorNote error={err} />
        <TextField label="Subject" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} error={fieldError(err, 'subject')} />
        <SelectField label="Priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></SelectField>
        <TextArea label="How can we help?" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} error={fieldError(err, 'body')} /><Button type="submit" className="w-full">Submit ticket</Button></form></Modal>
      {sel && <TicketModal id={sel} onClose={() => { setSel(null); list.reload(); }} />}
    </div>
  );
}

function TicketModal({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useToast(); const q = useAsync(() => api.get<{ ticket: any; replies: any[] }>(`/support/tickets/${id}`), [id]); const [body, setBody] = useState('');
  async function reply(e: FormEvent) { e.preventDefault(); try { await api.post(`/support/tickets/${id}/replies`, { body }); setBody(''); q.reload(); } catch (x) { toast('err', errText(x)); } }
  return (
    <Modal open onClose={onClose} title={q.data?.ticket.subject ?? 'Ticket'} wide>
      {q.loading || !q.data ? <PageLoader /> : <div className="space-y-4">
        <div className="flex items-center gap-2"><StatusChip status={q.data.ticket.status} /><span className="text-xs faint">{fmtDateTime(q.data.ticket.created_at)}</span></div>
        <p className="whitespace-pre-wrap rounded-2xl border hairline bg-white/5 p-4 text-sm">{q.data.ticket.body}</p>
        {q.data.replies.map((r) => (<div key={r.id} className={r.author_type === 'super_admin' ? 'rounded-2xl border border-accent/30 bg-accent/10 p-4' : 'rounded-2xl border hairline bg-white/5 p-4'}>
          <p className="mb-1 text-xs muted">{r.author_type === 'super_admin' ? 'Support team' : r.author_name} · {fmtDateTime(r.created_at)}</p><p className="whitespace-pre-wrap text-sm">{r.body}</p></div>))}
        {q.data.ticket.status !== 'closed' ? <form onSubmit={reply} className="space-y-3"><TextArea label="Reply" value={body} onChange={(e) => setBody(e.target.value)} /><Button type="submit" disabled={!body.trim()}>Send reply</Button></form> : <p className="text-sm muted">This ticket is closed.</p>}</div>}
    </Modal>
  );
}
