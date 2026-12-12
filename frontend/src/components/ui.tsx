import { createContext, useCallback, useContext, useEffect, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Loader2, X, CheckCircle2, AlertTriangle } from 'lucide-react';
import { ApiError } from '../lib/api';
import { STATUS_LABEL } from '../lib/format';

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');

export function Spinner({ className = '' }: { className?: string }) { return <Loader2 className={cx('h-4 w-4 animate-spin', className)} aria-label="Loading" />; }
export function PageLoader() { return <div className="flex h-64 items-center justify-center muted"><Spinner className="h-6 w-6" /></div>; }

export function Button({ variant = 'accent', size, loading, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'accent' | 'ghost' | 'danger'; size?: 'sm'; loading?: boolean }) {
  return (
    <button {...p} disabled={p.disabled || loading} className={cx(`btn-${variant}`, size === 'sm' && 'btn-sm', className)}>
      {loading && <Spinner />}{children}
    </button>
  );
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: (id: string, invalid: boolean) => ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="label">{label}</label>
      {children(id, !!error)}
      {error ? <p role="alert" className="mt-1 text-xs text-danger">{error}</p> : hint ? <p className="mt-1 text-xs faint">{hint}</p> : null}
    </div>
  );
}
export function TextField({ label, error, hint, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  return <Field label={label} error={error} hint={hint}>{(id, bad) => <input id={id} aria-invalid={bad} className="input" {...p} />}</Field>;
}
export function SelectField({ label, error, children, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; error?: string }) {
  return <Field label={label} error={error}>{(id, bad) => <select id={id} aria-invalid={bad} className="input" {...p}>{children}</select>}</Field>;
}
export function TextArea({ label, error, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string }) {
  return <Field label={label} error={error}>{(id, bad) => <textarea id={id} aria-invalid={bad} rows={4} className="input resize-y" {...p} />}</Field>;
}

export function Card({ className, children, ...p }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return <div {...p} className={cx('glass rounded-[28px] p-5 sm:p-6', className)}>{children}</div>;
}

const TONE: Record<string, string> = {
  trial: 'border-accent/50 text-accent-text bg-accent/10', active: 'border-ok/50 text-ok bg-ok/10',
  payment_pending: 'border-warn/50 text-warn bg-warn/10', expired: 'border-danger/50 text-danger bg-danger/10',
  cancelled: 'border-ink/30 muted', suspended: 'border-danger/50 text-danger bg-danger/10',
  paid: 'border-ok/50 text-ok bg-ok/10', failed: 'border-danger/50 text-danger bg-danger/10', created: 'border-ink/30 muted',
  open: 'border-accent/50 text-accent-text bg-accent/10', pending: 'border-warn/50 text-warn bg-warn/10', resolved: 'border-ok/50 text-ok bg-ok/10', closed: 'border-ink/30 muted',
  deactivated: 'border-ink/30 muted', scheduled: 'border-accent/50 text-accent-text bg-accent/10', confirmed: 'border-ok/50 text-ok bg-ok/10', completed: 'border-ok/50 text-ok bg-ok/10', no_show: 'border-danger/50 text-danger bg-danger/10',
  issued: 'border-warn/50 text-warn bg-warn/10', partially_paid: 'border-warn/50 text-warn bg-warn/10', void: 'border-ink/30 muted', used_up: 'border-ink/30 muted',
  new: 'border-accent/50 text-accent-text bg-accent/10', contacted: 'border-ink/30 muted', follow_up: 'border-warn/50 text-warn bg-warn/10', appointment_booked: 'border-accent/50 text-accent-text bg-accent/10', converted: 'border-ok/50 text-ok bg-ok/10', lost: 'border-danger/50 text-danger bg-danger/10', pending_verification: 'border-warn/50 text-warn bg-warn/10',
};
export function StatusChip({ status, label }: { status: string; label?: string }) {
  return <span className={cx('chip', TONE[status] ?? 'muted')}>{label ?? STATUS_LABEL[status] ?? status.replace(/_/g, ' ')}</span>;
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', h); return () => document.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm sm:items-center sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cx('glass glass-strong rise max-h-[92vh] w-full overflow-y-auto rounded-t-[28px] p-6 sm:rounded-[28px]', wide ? 'sm:max-w-3xl' : 'sm:max-w-md')}>
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---- toasts
type Toast = { id: number; kind: 'ok' | 'err'; text: string };
const ToastCtx = createContext<(kind: Toast['kind'], text: string) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast['kind'], text: string) => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s, { id, kind, text }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className="glass glass-strong rise pointer-events-auto flex max-w-md items-center gap-2 rounded-full px-4 py-2.5 text-sm">
            {t.kind === 'ok' ? <CheckCircle2 className="h-4 w-4 text-ok" /> : <AlertTriangle className="h-4 w-4 text-danger" />}{t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
export const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

export function Empty({ title, text }: { title: string; text?: string }) {
  return <div className="px-6 py-12 text-center"><p className="font-medium">{title}</p>{text && <p className="mt-1 text-sm muted">{text}</p>}</div>;
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return <p role="alert" className="rounded-2xl border border-danger/40 bg-danger/10 px-4 py-2.5 text-sm text-danger">{errText(error)}</p>;
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between px-4 py-3 text-xs muted">
      <span>{total} total</span>
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</Button>
        <span>Page {page} / {pages}</span>
        <Button variant="ghost" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true; setLoading(true);
    fn().then((d) => { if (live) { setData(d); setError(null); } }).catch((e) => live && setError(e)).finally(() => live && setLoading(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, loading, reload: () => setTick((t) => t + 1) };
}
