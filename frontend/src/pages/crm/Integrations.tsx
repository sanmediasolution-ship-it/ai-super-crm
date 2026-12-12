import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarDays, Megaphone, MessageCircle, Send } from 'lucide-react';
import { api, fieldError } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { Button, Card, Empty, ErrorNote, Modal, PageLoader, SelectField, TextField, TextArea, cx, errText, useAsync, useToast } from '../../components/ui';
import { ConfirmButton, PageHead, useCan } from './kit';
import { CustomerSelect } from './pickers';

const ICON: Record<string, any> = { whatsapp: MessageCircle, meta_leads: Megaphone, google_calendar: CalendarDays };
const BLURB: Record<string, string> = {
  whatsapp: 'Send and receive WhatsApp messages with customers and leads using your own WhatsApp Business (Cloud API) number.',
  meta_leads: 'Leads from your Facebook and Instagram lead-ad forms land in Leads automatically.',
  google_calendar: 'Appointments are mirrored to your Google Calendar and kept up to date when they move or are cancelled.',
};
const STATE: Record<string, { text: string; cls: string }> = {
  connected: { text: 'Connected', cls: 'border-ok/50 text-ok bg-ok/10' }, error: { text: 'Needs attention', cls: 'border-danger/50 text-danger bg-danger/10' },
  not_connected: { text: 'Not connected', cls: 'border-ink/30 muted' }, awaiting_configuration: { text: 'Awaiting configuration', cls: 'border-warn/50 text-warn bg-warn/10' },
};
const MSG: Record<string, string> = { connected: 'Google Calendar connected', denied: 'Google access was not granted', failed: 'Could not connect Google Calendar. Please try again.', mismatch: 'That connection link belongs to a different sign-in.', no_refresh_token: 'Google did not return offline access. Remove this app in your Google account permissions, then connect again.', unavailable: 'Google Calendar is awaiting server configuration.' };

export default function Integrations() {
  const can = useCan(); const toast = useToast(); const list = useAsync(() => api.get<any>('/integrations'), []); const [form, setForm] = useState<string | null>(null);
  const [sp, setSp] = useSearchParams();
  useEffect(() => { const g = sp.get('google'); if (g) { toast(g === 'connected' ? 'ok' : 'err', MSG[g] ?? 'Google Calendar'); sp.delete('google'); setSp(sp, { replace: true }); list.reload(); } }, []); // eslint-disable-line
  const act = async (fn: () => Promise<any>, ok: string) => { try { const r = await fn(); if (r?.ok === false) toast('err', r.error ?? 'Check failed'); else toast('ok', ok); list.reload(); } catch (e) { toast('err', errText(e)); } };
  const connectGoogle = async () => { try { const r = await api.get<any>('/integrations/google/connect'); window.location.href = r.url; } catch (e) { toast('err', errText(e)); } };
  const wa = list.data?.items.find((i: any) => i.provider === 'whatsapp');
  return (
    <div className="space-y-4 pb-6">
      <PageHead title="Integrations" sub="Connections are only shown as connected after the provider confirms them" />
      {list.loading && !list.data ? <PageLoader /> : list.error ? <ErrorNote error={list.error} /> : (
        <div className="rise grid gap-4 lg:grid-cols-3">{list.data!.items.map((i: any) => { const Icon = ICON[i.provider]; const s = STATE[i.state]; return (
          <Card key={i.provider} className="flex flex-col gap-3">
            <div className="flex items-start justify-between gap-2"><span className="grid h-10 w-10 place-items-center rounded-2xl bg-accent/15 text-accent-text"><Icon className="h-5 w-5" /></span><span className={cx('chip', s.cls)}>{s.text}</span></div>
            <div><h2 className="font-semibold">{i.label}</h2><p className="mt-1 text-sm muted">{BLURB[i.provider]}</p></div>
            {i.displayName && <p className="text-sm">Account: <b>{i.displayName}</b></p>}
            {i.state === 'error' && i.lastError && <p role="alert" className="text-xs text-danger">{i.lastError}</p>}
            {i.state === 'awaiting_configuration' && <p className="text-xs muted">The platform owner needs to set <code>{i.platformMissing.join(', ')}</code> on the server before this can be connected. See the deployment guide.</p>}
            {can('integrations.manage') && i.state !== 'awaiting_configuration' && <div className="mt-auto flex flex-wrap gap-2 pt-1">
              {i.state === 'not_connected' && <Button size="sm" onClick={() => i.provider === 'google_calendar' ? connectGoogle() : setForm(i.provider)}>Connect</Button>}
              {(i.state === 'connected' || i.state === 'error') && <>
                <Button size="sm" variant="ghost" onClick={() => act(() => api.post(`/integrations/${i.provider === 'meta_leads' ? 'meta-leads' : i.provider === 'google_calendar' ? 'google' : 'whatsapp'}/check`), 'Connection verified')}>Test connection</Button>
                {i.provider !== 'google_calendar' && <Button size="sm" variant="ghost" onClick={() => setForm(i.provider)}>Update</Button>}
                {i.state === 'error' && i.provider === 'google_calendar' && <Button size="sm" onClick={connectGoogle}>Reconnect</Button>}
                <ConfirmButton label="Disconnect" onConfirm={() => act(() => api.del(`/integrations/${i.provider === 'meta_leads' ? 'meta-leads' : i.provider === 'google_calendar' ? 'google' : 'whatsapp'}`), 'Disconnected')} /></>}
            </div>}
          </Card>); })}</div>)}
      {wa?.state === 'connected' && <Inbox canSend={can('customers.manage')} />}
      {form === 'whatsapp' && <WhatsAppForm onClose={() => setForm(null)} onSaved={() => { setForm(null); list.reload(); toast('ok', 'WhatsApp connected'); }} />}
      {form === 'meta_leads' && <MetaForm onClose={() => setForm(null)} onSaved={() => { setForm(null); list.reload(); toast('ok', 'Lead forms connected'); }} />}
      <p className="px-1 text-xs faint">Access tokens are encrypted before they are stored and are never shown again after saving. Webhook URL for your Meta app: <code>{list.data?.webhookPath}</code></p>
    </div>
  );
}

function WhatsAppForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ phoneNumberId: '', accessToken: '' }); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) { e.preventDefault(); setErr(null); setBusy(true); try { await api.put('/integrations/whatsapp', f); onSaved(); } catch (x) { setErr(x); } finally { setBusy(false); } }
  return (
    <Modal open onClose={onClose} title="Connect WhatsApp Business">
      <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
        <p className="text-sm muted">From Meta for Developers → your app → WhatsApp → API setup. We verify these with Meta before saving.</p>
        <TextField label="Phone number ID" inputMode="numeric" value={f.phoneNumberId} onChange={(e) => setF({ ...f, phoneNumberId: e.target.value })} error={fieldError(err, 'phoneNumberId')} autoFocus />
        <TextField label="Permanent access token" type="password" autoComplete="off" value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value })} error={fieldError(err, 'accessToken')} hint="Create a System User token so it does not expire after 24 hours" />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Verify &amp; connect</Button></div>
      </form></Modal>
  );
}
function MetaForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ pageId: '', pageAccessToken: '' }); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) { e.preventDefault(); setErr(null); setBusy(true); try { await api.put('/integrations/meta-leads', f); onSaved(); } catch (x) { setErr(x); } finally { setBusy(false); } }
  return (
    <Modal open onClose={onClose} title="Connect Facebook & Instagram leads">
      <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} />
        <p className="text-sm muted">Use the Facebook Page that runs your lead ads. The token needs the leads_retrieval and pages_manage_metadata permissions.</p>
        <TextField label="Page ID" inputMode="numeric" value={f.pageId} onChange={(e) => setF({ ...f, pageId: e.target.value })} error={fieldError(err, 'pageId')} autoFocus />
        <TextField label="Page access token" type="password" autoComplete="off" value={f.pageAccessToken} onChange={(e) => setF({ ...f, pageAccessToken: e.target.value })} error={fieldError(err, 'pageAccessToken')} />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Verify &amp; connect</Button></div>
      </form></Modal>
  );
}

function Inbox({ canSend }: { canSend: boolean }) {
  const inbox = useAsync(() => api.get<any>('/whatsapp/inbox'), []); const [sel, setSel] = useState<any | null>(null); const [compose, setCompose] = useState(false);
  return (
    <Card className="rise !p-0"><div className="flex items-center justify-between border-b hairline px-5 py-3"><h2 className="font-semibold">WhatsApp conversations</h2>{canSend && <Button size="sm" onClick={() => setCompose(true)}><Send className="h-4 w-4" />New message</Button>}</div>
      {inbox.loading && !inbox.data ? <PageLoader /> : inbox.data!.items.length === 0 ? <Empty title="No conversations yet" text="Messages you send or receive on your WhatsApp number appear here." /> :
        <ul className="divide-y hairline">{inbox.data!.items.map((m: any) => <li key={m.phone}><button className="flex w-full items-center justify-between gap-3 px-5 py-3 text-left hover:bg-white/5" onClick={() => setSel(m)}>
          <div className="min-w-0"><p className="font-medium">{m.name ?? `+${m.phone}`}{m.unanswered > 0 && <span className="chip ml-2 border-accent/50 text-accent-text bg-accent/10">{m.unanswered} new</span>}</p><p className="truncate text-sm muted">{m.direction === 'out' ? 'You: ' : ''}{m.body}</p></div>
          <span className="shrink-0 text-xs faint">{fmtDateTime(m.createdAt)}</span></button></li>)}</ul>}
      {sel && <Thread who={sel} canSend={canSend} onClose={() => { setSel(null); inbox.reload(); }} />}
      {compose && <Compose onClose={() => setCompose(false)} onSent={() => { setCompose(false); inbox.reload(); }} />}
    </Card>
  );
}

function Thread({ who, canSend, onClose }: { who: any; canSend: boolean; onClose: () => void }) {
  const toast = useToast(); const q = who.customerId ? `customerId=${who.customerId}` : `leadId=${who.leadId}`;
  const t = useAsync(() => api.get<any>(`/whatsapp/messages?${q}&limit=100`), [q]); const [text, setText] = useState(''); const [busy, setBusy] = useState(false);
  async function send(e: FormEvent) { e.preventDefault(); if (!text.trim()) return; setBusy(true); try { await api.post('/whatsapp/send', { ...(who.customerId ? { customerId: who.customerId } : { leadId: who.leadId }), text }); setText(''); } catch (x) { toast('err', errText(x)); } finally { setBusy(false); t.reload(); } }
  return (
    <Modal open onClose={onClose} title={who.name ?? `+${who.phone}`} wide>
      <div className="space-y-3">
        <div className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">{t.loading && !t.data ? <PageLoader /> : t.data!.items.map((m: any) => (
          <div key={m.id} className={cx('max-w-[80%] rounded-2xl px-3.5 py-2 text-sm', m.direction === 'out' ? 'ml-auto bg-accent/20' : 'bg-white/10')}>
            <p className="whitespace-pre-wrap">{m.body}</p><p className="mt-1 text-[10px] faint">{fmtDateTime(m.createdAt)}{m.direction === 'out' ? ` · ${m.status}` : ''}{m.error ? ` · ${m.error}` : ''}</p></div>))}</div>
        {canSend && <form onSubmit={send} className="flex gap-2"><input aria-label="Message" className="input" placeholder="Type a message" value={text} onChange={(e) => setText(e.target.value)} /><Button type="submit" loading={busy}>Send</Button></form>}
        <p className="text-xs faint">WhatsApp only allows free-form replies within 24 hours of the customer&apos;s last message. After that, send an approved template.</p>
      </div>
    </Modal>
  );
}

function Compose({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [customerId, setC] = useState(''); const [mode, setMode] = useState('template'); const [text, setText] = useState(''); const [tpl, setTpl] = useState({ name: '', language: 'en', params: '' });
  const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); if (!customerId) return setErr(new Error('Choose a customer')); setBusy(true);
    try { await api.post('/whatsapp/send', { customerId, ...(mode === 'text' ? { text } : { template: { name: tpl.name, language: tpl.language, params: tpl.params.split('|').map((s) => s.trim()).filter(Boolean) } }) }); onSent(); } catch (x) { setErr(x); } finally { setBusy(false); }
  }
  return (
    <Modal open onClose={onClose} title="New WhatsApp message">
      <form onSubmit={submit} className="space-y-4" noValidate><ErrorNote error={err} /><CustomerSelect value={customerId} onChange={setC} />
        <SelectField label="Type" value={mode} onChange={(e) => setMode(e.target.value)}><option value="template">Approved template (works any time)</option><option value="text">Free text (only within 24h of their reply)</option></SelectField>
        {mode === 'text' ? <TextArea label="Message" value={text} onChange={(e) => setText(e.target.value)} /> : <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Template name" placeholder="appointment_reminder" value={tpl.name} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} error={fieldError(err, 'template')} /><TextField label="Language" value={tpl.language} onChange={(e) => setTpl({ ...tpl, language: e.target.value })} />
          <div className="sm:col-span-2"><TextField label="Variables" hint="Separate with | in the order of {{1}} | {{2}}" value={tpl.params} onChange={(e) => setTpl({ ...tpl, params: e.target.value })} /></div></div>}
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Send</Button></div>
      </form></Modal>
  );
}
