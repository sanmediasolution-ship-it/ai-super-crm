import { useState } from 'react';
import { Link } from 'react-router-dom';
import { RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { fmtDate } from '../lib/format';
import { Button, Card, Empty, ErrorNote, Modal, PageLoader, errText, useAsync, useToast } from '../components/ui';

type Item = { type: string; id: string; label: string; deletedAt: string; purgeAt: string };
const TYPE_LABEL: Record<string, string> = { customers: 'Customer', leads: 'Lead', appointments: 'Appointment', services: 'Service', staff: 'Team member' };
const daysLeft = (iso: string) => Math.max(0, Math.ceil((+new Date(iso) - Date.now()) / 86_400_000));

export default function Trash() {
  const toast = useToast();
  const t = useAsync(() => api.get<{ items: Item[]; retentionDays: number }>('/trash'), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Item | 'all' | null>(null);

  async function restore(i: Item) {
    setBusy(i.id);
    try { await api.post(`/trash/${i.type}/${i.id}/restore`); toast('ok', `${TYPE_LABEL[i.type] ?? 'Item'} restored`); t.reload(); }
    catch (e) { toast('err', errText(e)); } finally { setBusy(null); }
  }
  async function erase() {
    const c = confirm; if (!c) return; setBusy('erase');
    try {
      if (c === 'all') await api.post('/trash/empty'); else await api.del(`/trash/${c.type}/${c.id}`);
      toast('ok', c === 'all' ? 'Trash emptied' : 'Deleted permanently'); setConfirm(null); t.reload();
    } catch (e) { toast('err', errText(e)); } finally { setBusy(null); }
  }

  if (t.loading) return <PageLoader />;
  if (t.error || !t.data) return <ErrorNote error={t.error} />;
  const { items, retentionDays } = t.data;
  return (
    <div className="space-y-4 pb-6">
      <div className="rise flex flex-wrap items-end justify-between gap-3 px-1">
        <div><h1 className="text-3xl font-bold tracking-tight">Trash</h1>
          <p className="mt-1 text-sm muted">Deleted items stay here for {retentionDays} days. Restore them any time before then; after that they are erased for good.</p></div>
        {items.length > 0 && <Button variant="danger" onClick={() => setConfirm('all')}><Trash2 className="h-4 w-4" />Empty trash</Button>}
      </div>
      <Card className="rise !p-0">
        {items.length === 0 ? <Empty title="Trash is empty" text="Anything you delete will wait here so you can undo it." /> : (
          <ul className="divide-y hairline">{items.map((i) => (
            <li key={`${i.type}-${i.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
              <div className="min-w-0"><p className="truncate font-semibold">{i.label}</p>
                <p className="text-xs muted">{TYPE_LABEL[i.type] ?? i.type} · deleted {fmtDate(i.deletedAt)} · <span className={daysLeft(i.purgeAt) <= 3 ? 'text-warn' : ''}>{daysLeft(i.purgeAt)} day{daysLeft(i.purgeAt) === 1 ? '' : 's'} left</span></p></div>
              <div className="flex gap-2">
                <Button size="sm" loading={busy === i.id} onClick={() => restore(i)}><RotateCcw className="h-3.5 w-3.5" />Restore</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirm(i)}>Delete forever</Button></div></li>))}</ul>)}
      </Card>
      <p className="px-1 text-xs faint">Want to wipe everything or close your account? See <Link className="underline" to="/app/settings">Settings → Data &amp; account</Link>.</p>
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm === 'all' ? 'Empty the trash?' : 'Delete forever?'}>
        <p className="text-sm muted">{confirm === 'all' ? `All ${items.length} items in the trash will be erased permanently.` : 'This item will be erased permanently.'} This cannot be undone.</p>
        <div className="mt-5 flex justify-end gap-3"><Button variant="ghost" onClick={() => setConfirm(null)}>Keep</Button><Button variant="danger" loading={busy === 'erase'} onClick={erase}>Erase permanently</Button></div>
      </Modal>
    </div>
  );
}
