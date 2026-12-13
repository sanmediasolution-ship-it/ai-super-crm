import { useRef, type ReactNode } from 'react';

/** Cards that lean toward your finger or pointer with a soft glare. Pure CSS 3D; disabled when the user prefers reduced motion. */
export function Tilt({ children, className = '', max = 9 }: { children: ReactNode; className?: string; max?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const set = (e: React.PointerEvent) => {
    if (reduce || !el.current) return; const r = el.current.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width - 0.5; const y = (e.clientY - r.top) / r.height - 0.5;
    el.current.style.transform = `perspective(800px) rotateX(${(-y * max).toFixed(2)}deg) rotateY(${(x * max).toFixed(2)}deg) translateZ(6px)`;
    el.current.style.setProperty('--gx', `${(x + 0.5) * 100}%`); el.current.style.setProperty('--gy', `${(y + 0.5) * 100}%`);
  };
  const reset = () => { if (el.current) el.current.style.transform = ''; };
  return (
    <div ref={el} onPointerMove={set} onPointerLeave={reset} onPointerUp={reset} onPointerCancel={reset}
      className={`tilt relative transition-transform duration-200 ease-out will-change-transform ${className}`}>{children}</div>
  );
}
