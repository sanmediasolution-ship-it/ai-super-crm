import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, HardDrive, WifiOff } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { Button } from './ui';

type InstallEvt = Event & { prompt: () => Promise<void> };

/** Offline edition only: where the data lives, install prompt, and a backup nudge. */
export function OfflineBar() {
  const { me } = useAuth();
  const [evt, setEvt] = useState<InstallEvt | null>(null); const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const a = (e: Event) => { e.preventDefault(); setEvt(e as InstallEvt); }; const on = () => setOnline(true); const off = () => setOnline(false);
    window.addEventListener('beforeinstallprompt', a); window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('beforeinstallprompt', a); window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  if (me?.tenant.edition !== 'offline') return null;
  let last: number | null = null; try { const v = localStorage.getItem(`asc_backup_${me.tenant.id}`); last = v ? +new Date(v) : null; } catch { /* ignore */ }
  const stale = !last || Date.now() - last > 7 * 86_400_000;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border hairline bg-white/5 px-4 py-2.5 text-xs">
      <span className="inline-flex items-center gap-1.5 font-semibold"><HardDrive className="h-3.5 w-3.5" />Offline edition · data is saved on this device</span>
      {!online && <span className="inline-flex items-center gap-1.5 text-warn"><WifiOff className="h-3.5 w-3.5" />No internet. Your work is still saved here.</span>}
      {stale && <Link to="/app/settings" className="underline">{last ? 'Backup is over a week old' : 'No backup yet'} · download one</Link>}
      {evt && <Button size="sm" className="ml-auto" onClick={async () => { await evt.prompt(); setEvt(null); }}><Download className="h-3.5 w-3.5" />Install app</Button>}
    </div>
  );
}
