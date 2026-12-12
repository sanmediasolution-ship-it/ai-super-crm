import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Mic, MicOff, Send, Sparkles } from 'lucide-react';
import { api } from '../../lib/api';
import { Button, Card, ErrorNote, PageLoader, cx, errText, useAsync, useToast } from '../../components/ui';
import { PageHead } from './kit';

type Msg = { role: 'user' | 'assistant'; text: string; proposals?: any[] };
const LANGS = [['en-IN', 'English'], ['ta-IN', 'தமிழ் (Tamil)'], ['hi-IN', 'हिन्दी (Hindi)']];
const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition : null;
const KIND: Record<string, string> = { create_lead: 'New lead', create_customer: 'New customer', create_appointment: 'New appointment' };
const EXAMPLES = ['Who has an outstanding balance?', 'What is on the calendar tomorrow?', 'How much did we collect this week?', 'Which products are low on stock?'];

export default function Assistant() {
  const toast = useToast(); const status = useAsync(() => api.get<any>('/ai/status'), []); const pending = useAsync(() => api.get<any>('/ai/proposals'), []);
  const [msgs, setMsgs] = useState<Msg[]>([]); const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<unknown>(null);
  const [voice, setVoice] = useState(false); const [lang, setLang] = useState('en-IN'); const [listening, setListening] = useState(false); const rec = useRef<any>(null); const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs, busy]);
  useEffect(() => () => rec.current?.stop?.(), []);

  async function send(message: string, mode: 'chat' | 'voice' = voice ? 'voice' : 'chat') {
    if (!message.trim() || busy) return; setErr(null); setBusy(true);
    const history = msgs.slice(-10).map((m) => ({ role: m.role, text: m.text })); setMsgs((m) => [...m, { role: 'user', text: message }]); setText('');
    try { const r = await api.post<any>('/ai/chat', { message, history, mode }); setMsgs((m) => [...m, { role: 'assistant', text: r.reply, proposals: r.proposals }]); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  }
  function toggleMic() {
    if (listening) { rec.current?.stop(); return; }
    const r = new SR(); r.lang = lang; r.interimResults = true; r.continuous = false; rec.current = r; let finalText = '';
    r.onresult = (e: any) => { let t = ''; for (const x of e.results) { t += x[0].transcript; if (x.isFinal) finalText = t; } setText(t); };
    r.onerror = (e: any) => { setListening(false); toast('err', e.error === 'not-allowed' ? 'Microphone permission was blocked.' : 'Could not hear that. Please try again.'); };
    r.onend = () => { setListening(false); if (finalText.trim() && voice) send(finalText, 'voice'); };
    r.start(); setListening(true);
  }
  const settle = (id: string) => { setMsgs((ms) => ms.map((m) => ({ ...m, proposals: m.proposals?.filter((p) => p.id !== id) }))); pending.reload(); };
  const shown = new Set(msgs.flatMap((m) => m.proposals?.map((p) => p.id) ?? []));
  const leftover = (pending.data?.items ?? []).filter((p: any) => !shown.has(p.id));

  return (
    <div className="flex h-full min-h-[70vh] flex-col space-y-4 pb-6">
      <PageHead title="AI Assistant" sub="Ask about your business, or dictate a note. It suggests; you approve." />
      {status.loading ? <PageLoader /> : status.data && !status.data.configured ? (
        <Card className="rise"><span className="chip border-warn/50 text-warn bg-warn/10">Awaiting configuration</span><p className="mt-3 text-sm muted">The AI assistant needs an API key on the server (<code>{status.data.missing.join(', ')}</code>). Once the platform owner adds it, this page works immediately. Nothing here is simulated.</p></Card>
      ) : (<>
        <Card className="rise flex min-h-[50vh] flex-1 flex-col !p-0">
          <div className="flex-1 space-y-3 overflow-y-auto p-4 sm:p-5" aria-live="polite">
            {msgs.length === 0 && leftover.length === 0 && <div className="py-6 text-center"><Sparkles className="mx-auto h-8 w-8 text-accent-text" /><p className="mt-2 font-medium">What would you like to know?</p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">{EXAMPLES.map((x) => <button key={x} className="chip muted hover:bg-white/5" onClick={() => send(x, 'chat')}>{x}</button>)}</div></div>}
            {leftover.length > 0 && <Proposals items={leftover} onDone={settle} title="Waiting for your approval" />}
            {msgs.map((m, i) => (<div key={i} className={cx('max-w-[88%] rounded-2xl px-4 py-2.5 text-sm', m.role === 'user' ? 'ml-auto bg-accent/20' : 'bg-white/10')}>
              <p className="whitespace-pre-wrap">{m.text}</p>{m.proposals && m.proposals.length > 0 && <div className="mt-3"><Proposals items={m.proposals} onDone={settle} /></div>}</div>))}
            {busy && <div className="max-w-[60%] rounded-2xl bg-white/10 px-4 py-2.5 text-sm muted">Thinking…</div>}
            <div ref={end} />
          </div>
          {err ? <div className="px-4 pb-2"><ErrorNote error={err} /></div> : null}
          <form onSubmit={(e: FormEvent) => { e.preventDefault(); send(text); }} className="space-y-2 border-t hairline p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="flex items-center gap-2"><input type="checkbox" checked={voice} onChange={(e) => setVoice(e.target.checked)} />Voice capture (turn a spoken note into a lead, customer or booking)</label>
              {SR && <select aria-label="Speech language" className="input !w-auto !py-1.5" value={lang} onChange={(e) => setLang(e.target.value)}>{LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
            </div>
            <div className="flex gap-2">
              {SR && <Button type="button" variant={listening ? 'danger' : 'ghost'} aria-label={listening ? 'Stop listening' : 'Start dictation'} onClick={toggleMic}>{listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}</Button>}
              <input aria-label="Message" className="input" placeholder={voice ? 'Dictate or type a note, e.g. “Ravi 98765 43210 wants bridal makeup, call tomorrow 10am”' : 'Ask anything about your business'} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
              <Button type="submit" loading={busy} disabled={!text.trim()} aria-label="Send"><Send className="h-4 w-4" /></Button>
            </div>
            {!SR && <p className="text-xs faint">Dictation needs a browser with speech recognition (Chrome, Edge or Safari). You can still type.</p>}
          </form>
        </Card>
        <p className="px-1 text-xs faint">Spoken audio is transcribed by your browser. Only the resulting text is sent to the AI service, and the assistant never changes your records without your approval.</p>
      </>)}
    </div>
  );
}

function Proposals({ items, onDone, title }: { items: any[]; onDone: (id: string) => void; title?: string }) {
  const toast = useToast(); const [busy, setBusy] = useState<string | null>(null);
  const run = async (id: string, what: 'apply' | 'dismiss') => { setBusy(id); try { await api.post(`/ai/proposals/${id}/${what}`); toast('ok', what === 'apply' ? 'Saved' : 'Dismissed'); onDone(id); } catch (e) { toast('err', errText(e)); } finally { setBusy(null); } };
  return (
    <div className="space-y-2">{title && <p className="text-xs font-medium muted">{title}</p>}{items.map((p) => (
      <div key={p.id} className="rounded-2xl border border-accent/40 bg-accent/5 p-3">
        <p className="text-xs uppercase tracking-wide text-accent-text">{KIND[p.kind] ?? p.kind}</p><p className="mt-0.5 text-sm font-medium">{p.summary}</p>
        {p.params?.notes && <p className="mt-0.5 text-xs muted">{p.params.notes}</p>}
        <div className="mt-2 flex gap-2"><Button size="sm" loading={busy === p.id} onClick={() => run(p.id, 'apply')}>Apply</Button><Button size="sm" variant="ghost" disabled={busy === p.id} onClick={() => run(p.id, 'dismiss')}>Dismiss</Button></div></div>))}</div>
  );
}
