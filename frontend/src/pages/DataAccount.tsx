import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, HardDrive, Upload } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Card, ErrorNote, TextField, errText, useToast } from '../components/ui';
import { fieldError } from '../lib/api';
import { eraseDevice, makeBackup, restoreBackup, TRASH_DAYS } from '../lib/offline/engine';

function Danger({ title, text, phrase, endpoint, button, onDone, local }: { local?: boolean; title: string; text: string; phrase: string; endpoint: string; button: string; onDone: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false); const [pw, setPw] = useState(''); const [typed, setTyped] = useState(''); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  async function go() { setBusy(true); setErr(null); try { if (local) await api.post('/account/confirm-password', { password: pw }); await api.post(endpoint, { password: pw, confirm: typed }); await onDone(); } catch (e) { setErr(e); } finally { setBusy(false); } }
  return (
    <div className="rounded-2xl border border-danger/40 p-4">
      <h3 className="font-semibold">{title}</h3><p className="mt-1 text-sm muted">{text}</p>
      {!open ? <Button variant="danger" className="mt-3" onClick={() => setOpen(true)}>{button}</Button> : (
        <div className="mt-4 space-y-3"><ErrorNote error={err} />
          <TextField label="Your password" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" error={fieldError(err, 'password')} />
          <TextField label={`Type ${phrase} to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} error={fieldError(err, 'confirm')} autoComplete="off" />
          <div className="flex gap-3"><Button variant="ghost" onClick={() => { setOpen(false); setPw(''); setTyped(''); setErr(null); }}>Cancel</Button>
            <Button variant="danger" loading={busy} disabled={typed !== phrase || !pw} onClick={go}>{button}</Button></div></div>)}
    </div>
  );
}

function OfflineBackup() {
  const toast = useToast(); const file = useRef<HTMLInputElement>(null);
  const [pass, setPass] = useState(''); const [busy, setBusy] = useState(false);
  async function backup() {
    setBusy(true);
    try { const { blob, filename } = await makeBackup(pass || undefined); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast('ok', 'Backup downloaded. Keep it somewhere safe.'); }
    catch (e) { toast('err', errText(e)); } finally { setBusy(false); }
  }
  async function restore(f: File) {
    if (!window.confirm('Restoring replaces everything currently saved on this device with the backup. Continue?')) return;
    try { const r = await restoreBackup(await f.text(), pass || undefined); toast('ok', `Restored ${r.customers} customers, ${r.leads} leads, ${r.appointments} appointments.`); }
    catch (e) { toast('err', errText(e)); }
    if (file.current) file.current.value = '';
  }
  return (
    <Card className="rise"><div className="flex items-center gap-2"><HardDrive className="h-5 w-5 text-accent-text" /><h2 className="font-semibold">Your data lives on this device</h2></div>
      <p className="mt-2 text-sm muted">Offline edition: customers, leads, appointments and services are saved only in this browser on this device. Nothing is uploaded, so we cannot recover it for you. Download a backup regularly, and before you clear browser data or switch phones.</p>
      <div className="mt-4 max-w-sm"><TextField label="Backup passphrase (optional)" type="password" value={pass} onChange={(e) => setPass(e.target.value)} hint="If set, the backup file is encrypted. You need the same passphrase to restore it." autoComplete="off" /></div>
      <div className="mt-4 flex flex-wrap gap-3"><Button loading={busy} onClick={backup}><Download className="h-4 w-4" />Download backup</Button>
        <Button variant="ghost" onClick={() => file.current?.click()}><Upload className="h-4 w-4" />Restore from backup</Button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} /></div></Card>
  );
}

export default function DataAccount() {
  const { me, setMe } = useAuth(); const nav = useNavigate(); const toast = useToast();
  if (!me) return null;
  const offline = me.tenant.edition === 'offline';
  return (
    <div className="space-y-4">
      {offline && <OfflineBackup />}
      <Card className="rise space-y-4">
        <div><h2 className="font-semibold">Delete data &amp; close account</h2>
          <p className="mt-1 text-sm muted">Nothing here is instant-and-final. Deleted data waits in the <Link className="underline" to="/app/trash">Trash</Link> for {TRASH_DAYS} days so you can restore it.</p></div>
        {me.user.isOwner ? (<>
          <Danger title="Delete all my data" phrase="DELETE MY DATA" endpoint="/data/delete-all" button="Delete all data" local={offline}
            text={offline ? `Moves every customer, lead, appointment and service on this device to the Trash. Restorable for ${TRASH_DAYS} days.` : `Moves every customer, lead, appointment and service to the Trash. Restorable for ${TRASH_DAYS} days. Your account and subscription stay.`}
            onDone={async () => { toast('ok', `All data moved to Trash. You can restore it for ${TRASH_DAYS} days.`); nav('/app/trash'); }} />
          <Danger title="Delete my account" phrase="DELETE MY ACCOUNT" endpoint="/account/delete" button="Delete account"
            text={`Closes your workspace and signs everyone out. Sign in again with your password within ${TRASH_DAYS} days to restore it. After that everything is erased permanently.${offline ? ' Data stored on this device is not touched until you erase it below.' : ''}`}
            onDone={async () => { if (offline) { /* keep device data for the restore window */ } setMe(null); nav('/login', { replace: true }); }} />
          {offline && <div className="rounded-2xl border border-danger/40 p-4"><h3 className="font-semibold">Erase this device now</h3>
            <p className="mt-1 text-sm muted">Permanently removes the CRM data saved in this browser, including the trash. Cannot be undone. Download a backup first.</p>
            <Button variant="danger" className="mt-3" onClick={async () => { if (window.confirm('Erase ALL CRM data saved on this device, including the trash? This cannot be undone.')) { await eraseDevice(); toast('ok', 'This device has been erased.'); } }}>Erase this device</Button></div>}
        </>) : <p className="text-sm muted">Only the account owner can delete data or close the account.</p>}
      </Card>
    </div>
  );
}
