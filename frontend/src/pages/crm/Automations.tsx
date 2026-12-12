import { useEffect, useState } from 'react';
import { Bot, Play } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, fieldError } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { Button, Card, Empty, ErrorNote, PageLoader, StatusChip, TextField, errText, useAsync, useToast } from '../../components/ui';
import { PageHead, Table, Td, useCan } from './kit';

export default function Automations() {
  const can = useCan(); const toast = useToast(); const q = useAsync(() => api.get<any>('/automations'), []); const [running, setRunning] = useState(false);
  async function runNow() {
    setRunning(true);
    try { const r = await api.post<any>('/automations/run'); toast('ok', r.sent || r.failed ? `${r.sent} sent, ${r.failed} failed` : 'Nothing due right now'); q.reload(); }
    catch (e) { toast('err', errText(e)); } finally { setRunning(false); }
  }
  if (q.loading) return <PageLoader />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const d = q.data;
  return (
    <div className="space-y-5 pb-8">
      <PageHead title="Automations" sub="Messages that go out by themselves, from your own WhatsApp number." action={can('automations.manage') && d.whatsappConnected ? <Button variant="ghost" loading={running} onClick={runNow}><Play className="h-4 w-4" />Run checks now</Button> : undefined} />
      {!d.whatsappConnected && <Card className="rise"><span className="chip border-warn/50 text-warn bg-warn/10">WhatsApp not connected</span>
        <p className="mt-3 text-sm muted">Automations send through your WhatsApp Business number. <Link className="underline" to="/app/integrations">Connect it in Integrations</Link>. Until then nothing is sent, and nothing is lost: due messages go out once it is connected.</p></Card>}
      <p className="px-1 text-xs faint">Each message needs a template approved in your WhatsApp Business account (Meta rejects free text outside 24 hours). Enter its exact name below. Customers with “do not send” ticked, no mobile number, or deleted are skipped. Each customer gets each message once; a failed send is logged and not retried.</p>
      <div className="grid gap-4 lg:grid-cols-3">{d.rules.map((r: any) => <RuleCard key={r.kind} rule={r} editable={can('automations.manage')} onSaved={q.reload} />)}</div>
      <Card className="rise !p-0"><div className="p-4 sm:p-5"><h2 className="font-semibold">Recent activity</h2></div>
        {d.runs.length === 0 ? <Empty title="Nothing sent yet" text="Messages sent by your automations appear here." /> :
          <Table head={['When', 'Automation', 'Customer', 'Result']}>{d.runs.map((r: any) => (<tr key={r.id}><Td>{fmtDateTime(r.createdAt)}</Td><Td>{d.rules.find((x: any) => x.kind === r.kind)?.title}</Td><Td>{r.customer ?? '—'}</Td>
            <Td><StatusChip status={r.status} />{r.error && <p className="mt-1 max-w-xs text-xs text-danger">{r.error}</p>}</Td></tr>))}</Table>}
      </Card>
    </div>
  );
}

function RuleCard({ rule, editable, onSaved }: { rule: any; editable: boolean; onSaved: () => void }) {
  const toast = useToast(); const [f, setF] = useState(rule); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  useEffect(() => setF(rule), [rule]);
  const dirty = JSON.stringify(f) !== JSON.stringify(rule);
  async function save() {
    setErr(null); setBusy(true);
    try { await api.put(`/automations/${rule.kind}`, { enabled: f.enabled, leadValue: Number(f.leadValue), sendHour: Number(f.sendHour), templateName: f.templateName, templateLanguage: f.templateLanguage }); toast('ok', 'Saved'); onSaved(); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <Card className="rise space-y-3">
      <div className="flex items-start justify-between gap-3"><div className="flex items-center gap-2"><Bot className="h-5 w-5 text-accent-text" /><h3 className="font-semibold">{rule.title}</h3></div>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" disabled={!editable} checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} aria-label={`Turn on ${rule.title}`} />{f.enabled ? 'On' : 'Off'}</label></div>
      <p className="text-sm muted">{rule.description}</p>
      <ErrorNote error={err} />
      <TextField label="WhatsApp template name" placeholder="appointment_reminder" hint={`Variables, in order: ${rule.params.map((p: string, i: number) => `{{${i + 1}}} ${p}`).join(', ')}`} disabled={!editable} value={f.templateName} onChange={(e) => setF({ ...f, templateName: e.target.value })} error={fieldError(err, 'templateName')} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Language code" disabled={!editable} value={f.templateLanguage} onChange={(e) => setF({ ...f, templateLanguage: e.target.value })} error={fieldError(err, 'templateLanguage')} />
        {rule.leadLabel ? <TextField label={rule.leadLabel} type="number" min={1} disabled={!editable} value={f.leadValue} onChange={(e) => setF({ ...f, leadValue: e.target.value })} error={fieldError(err, 'leadValue')} />
          : <TextField label="Send after (hour, 0–23)" type="number" min={0} max={23} disabled={!editable} value={f.sendHour} onChange={(e) => setF({ ...f, sendHour: e.target.value })} />}
      </div>
      {rule.kind === 'membership_expiry' && <TextField label="Send after (hour, 0–23)" type="number" min={0} max={23} disabled={!editable} value={f.sendHour} onChange={(e) => setF({ ...f, sendHour: e.target.value })} />}
      {editable && <Button className="w-full" disabled={!dirty} loading={busy} onClick={save}>Save</Button>}
    </Card>
  );
}
