import { useEffect, useState, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { can, useAuth } from '../../lib/auth';
import { Button } from '../../components/ui';

export const useLabel = () => { const { me } = useAuth(); return (k: string, fallback = k) => me?.modules.find((m) => m.key === k)?.label ?? fallback; };
export const useCan = () => { const { me } = useAuth(); return (perm: string) => can(me, perm); };

export function PageHead({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="rise flex flex-wrap items-end justify-between gap-3 px-1">
      <div><h1 className="text-3xl font-bold tracking-tight">{title}</h1>{sub && <p className="mt-1 text-sm muted">{sub}</p>}</div>
      {action}
    </div>
  );
}

export function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

export function SearchBox({ value, onChange, placeholder = 'Search…' }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="relative w-full max-w-xs"><Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 faint" />
      <input aria-label="Search" className="input !pl-10" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} /></div>
  );
}

export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
      <thead><tr className="border-b hairline text-xs uppercase tracking-wide faint">{head.map((h) => <th key={h} className="px-5 py-3 font-medium">{h}</th>)}</tr></thead>
      <tbody className="divide-y hairline">{children}</tbody></table></div>
  );
}
export const Td = ({ children, className = '' }: { children?: ReactNode; className?: string }) => <td className={`px-5 py-3.5 align-middle ${className}`}>{children}</td>;

export function ConfirmButton({ label, onConfirm, size = 'sm' }: { label: string; onConfirm: () => void; size?: 'sm' }) {
  const [ask, setAsk] = useState(false);
  return ask ? (
    <span className="inline-flex items-center gap-1.5"><Button size={size} variant="danger" onClick={() => { setAsk(false); onConfirm(); }}>Confirm</Button><Button size={size} variant="ghost" onClick={() => setAsk(false)}>Cancel</Button></span>
  ) : <Button size={size} variant="ghost" onClick={() => setAsk(true)}>{label}</Button>;
}

/** <input type=datetime-local> <-> ISO */
export const toLocalInput = (iso?: string | null) => { if (!iso) return ''; const d = new Date(iso); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
export const dayKey = (iso: string) => new Date(iso).toDateString();
