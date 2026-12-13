import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { X } from 'lucide-react';
import { ICONS, pathFor } from './Sidebar';
import { useAuth } from '../lib/auth';

/** Opens the Orbit: a 3D ring of every module. Drag (or swipe, arrow keys, wheel) to spin it with momentum; tap the front card to open it. */
export function Orbit({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { me } = useAuth(); const nav = useNavigate(); const loc = useLocation();
  const items = useMemo(() => [...(me?.modules ?? []).filter((m) => m.key !== 'dashboard' || true), { key: 'trash', label: 'Trash', built: true } as any, { key: 'support', label: 'Support', built: true } as any]
    .filter((m, i, a) => a.findIndex((x) => x.key === m.key) === i), [me]);
  const n = items.length; const step = 360 / n;
  const ring = useRef<HTMLDivElement>(null); const cards = useRef<(HTMLButtonElement | null)[]>([]);
  const st = useRef({ a: 0, v: 0, drag: false, lastX: 0, lastT: 0, moved: 0, raf: 0, target: null as number | null });
  const [front, setFront] = useState(0);
  const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const radius = () => { const w = Math.min(window.innerWidth, 520); const cw = w < 420 ? 108 : 132; return Math.max(150, (cw / 2) / Math.tan(Math.PI / Math.max(n, 6))); };

  const paint = useCallback(() => {
    const s = st.current; const r = radius();
    if (ring.current) ring.current.style.transform = `translateZ(${-r}px) rotateX(-10deg) rotateY(${s.a}deg)`;
    let best = 0, bd = 999;
    items.forEach((_, i) => {
      const el = cards.current[i]; if (!el) return;
      let d = ((i * step + s.a) % 360 + 540) % 360 - 180; const ad = Math.abs(d); // 0 = facing us
      if (ad < bd) { bd = ad; best = i; }
      el.style.transform = `rotateY(${i * step}deg) translateZ(${r}px) scale(${1 + 0.18 * Math.max(0, 1 - ad / 40)})`;
      el.style.opacity = String(Math.max(0.12, 1 - ad / 150)); el.style.filter = ad > 70 ? 'blur(1.2px)' : 'none';
    });
    setFront((f) => (f === best ? f : best));
  }, [items, step, n]); // eslint-disable-line react-hooks/exhaustive-deps

  const frame = useCallback(() => {
    const s = st.current;
    if (!s.drag) {
      if (s.target != null) { const d = s.target - s.a; s.a += d * 0.14; if (Math.abs(d) < 0.05) { s.a = s.target; s.target = null; } }
      else if (Math.abs(s.v) > 0.02) { s.a += s.v; s.v *= 0.94; if (Math.abs(s.v) <= 0.6) s.target = Math.round(s.a / step) * step; } // glide, then magnetise to a card
    }
    paint();
    s.raf = requestAnimationFrame(frame);
  }, [paint, step]);

  useEffect(() => {
    if (!open) return;
    const idx = Math.max(0, items.findIndex((m) => pathFor(m.key) === loc.pathname));
    st.current.a = reduce ? -idx * step : -idx * step - 240; st.current.target = -idx * step; st.current.v = 0;
    st.current.raf = requestAnimationFrame(frame);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') st.current.target = Math.round(st.current.a / step) * step - step;
      if (e.key === 'ArrowLeft') st.current.target = Math.round(st.current.a / step) * step + step;
      if (e.key === 'Enter') go(items[((Math.round(-st.current.a / step) % n) + n) % n].key);
    };
    window.addEventListener('keydown', key); document.body.style.overflow = 'hidden';
    return () => { cancelAnimationFrame(st.current.raf); window.removeEventListener('keydown', key); document.body.style.overflow = ''; };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  const go = (k: string) => { nav(pathFor(k)); onClose(); };
  const down = (e: React.PointerEvent) => { const s = st.current; s.drag = true; s.lastX = e.clientX; s.lastT = performance.now(); s.moved = 0; s.v = 0; s.target = null; };
  const move = (e: React.PointerEvent) => {
    const s = st.current; if (!s.drag) return; const now = performance.now(); const dx = e.clientX - s.lastX;
    s.a += dx * 0.45; s.moved += Math.abs(dx); if (s.moved > 6 && !(e.currentTarget as HTMLElement).hasPointerCapture(e.pointerId)) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); s.v = (dx * 0.45) / Math.max(1, now - s.lastT) * 16; s.lastX = e.clientX; s.lastT = now;
  };
  const up = () => { const s = st.current; s.drag = false; if (Math.abs(s.v) < 0.6) s.target = Math.round(s.a / step) * step; };
  const cur = items[front];
  return (
    <div className="fixed inset-0 z-[60] select-none overflow-hidden bg-[#3a1a3c]/55 backdrop-blur-md" role="dialog" aria-modal="true" aria-label="Orbit navigation"
      onWheel={(e) => { st.current.target = null; st.current.v += (e.deltaY + e.deltaX) * -0.02; }}>
      <button onClick={onClose} aria-label="Close orbit" className="absolute right-4 top-4 z-10 rounded-full bg-white/90 p-3 text-[#3a1a3c] shadow-lg"><X className="h-5 w-5" /></button>
      <p className="absolute left-0 right-0 top-6 text-center text-xs font-semibold uppercase tracking-[0.3em] text-white/80">Orbit · drag to spin</p>
      <img src="/logo-mark.png" alt="" aria-hidden className="pointer-events-none absolute left-1/2 top-[26%] h-24 w-24 -translate-x-1/2 -translate-y-1/2 animate-[float_4s_ease-in-out_infinite] rounded-3xl opacity-90 shadow-[0_0_80px_rgba(255,56,92,.6)]" />
      <div className="absolute inset-0 touch-none" style={{ perspective: '1100px', perspectiveOrigin: '50% 38%' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div ref={ring} className="absolute left-1/2 top-[40%] h-0 w-0" style={{ transformStyle: 'preserve-3d' }}>
          {items.map((m, i) => { const Icon = ICONS[m.key]; return (
            <button key={m.key} ref={(el) => { cards.current[i] = el; }} aria-label={m.label} tabIndex={i === front ? 0 : -1}
              onClick={() => { const s = st.current; if (s.moved > 6) return; if (i === front) go(m.key); else { const cur = Math.round(s.a / step); let want = -i; const k = Math.round((cur - want) / n); s.target = (want + k * n) * step; } }}
              className="absolute left-0 top-0 flex h-[132px] w-[108px] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center gap-2 rounded-[26px] border border-white/60 bg-white/85 p-2 text-center shadow-[0_20px_50px_rgba(90,20,70,.35)] sm:w-[132px]"
              style={{ transformStyle: 'preserve-3d', backfaceVisibility: 'hidden' }}>
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-[#ff5a7e] to-[#ff2d55] text-white">{Icon ? <Icon className="h-6 w-6" /> : null}</span>
              <span className="line-clamp-2 text-[13px] font-bold leading-tight text-[#3a1a3c]">{m.label}</span>
            </button>); })}
        </div>
      </div>
      <div className="pointer-events-none absolute bottom-[12%] left-0 right-0 text-center">
        <p className="text-3xl font-extrabold text-white drop-shadow">{cur?.label}</p>
        <p className="mt-1 text-sm text-white/80">Tap the front card to open</p>
      </div>
    </div>
  );
}
