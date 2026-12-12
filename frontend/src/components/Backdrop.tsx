/** Blurred warm "desk scene" with the lime lightning glow, matching the glass-black reference. */
export function Backdrop() {
  return (
    <div aria-hidden className="fixed inset-0 -z-10 overflow-hidden" style={{ background: 'var(--bd-base)' }}>
      <style>{`
        [data-theme='dark'] { --bd-base: radial-gradient(1100px 700px at 18% 8%, #4b423b 0%, transparent 62%), radial-gradient(900px 600px at 92% 70%, #3a382a 0%, transparent 60%), radial-gradient(700px 500px at 60% 100%, #2a2623 0%, transparent 70%), #1b1917; }
        [data-theme='light'] { --bd-base: radial-gradient(1100px 700px at 15% 5%, #f6f3ea 0%, transparent 60%), radial-gradient(900px 600px at 95% 75%, #e6efc8 0%, transparent 60%), #e9e6df; }
        @media (max-width: 1023px) { :root[data-theme] { --bd-base: linear-gradient(180deg, #b7c7f6 0%, #d9c4ee 30%, #f4c3d3 62%, #fbd3bd 100%); } }
      `}</style>
      <svg className="absolute left-[8%] top-[18%] max-lg:hidden h-[70vh] w-[34vw] min-w-[260px] opacity-80 blur-[55px]" viewBox="0 0 64 100" fill="rgb(var(--accent))"><path d="M40 0 6 56h22L18 100 58 40H36z" /></svg>
      <div className="absolute -right-24 top-6 h-72 w-72 rounded-full bg-[#e8a35a]/20 blur-[90px] max-lg:hidden" />
      <div className="absolute bottom-0 left-1/3 h-64 w-[40vw] rounded-full bg-accent/10 blur-[110px] max-lg:hidden" />
      <div className="absolute -left-16 top-24 h-64 w-64 rounded-full bg-white/60 blur-[70px] lg:hidden" />
      <div className="absolute -right-20 top-[38%] h-72 w-72 rounded-full bg-[#ff7a9c]/35 blur-[80px] lg:hidden" />
      <div className="absolute -bottom-10 left-0 h-60 w-72 rounded-full bg-[#ffc48a]/50 blur-[80px] lg:hidden" />
    </div>
  );
}

export function Logo({ size = 44 }: { size?: number }) {
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink shadow-[0_0_30px_rgb(var(--accent)/.45)] max-lg:bg-gradient-to-br max-lg:from-[#ff5a7e] max-lg:to-[#ff2f63]" style={{ width: size, height: size }}>
      <svg viewBox="0 0 24 24" width={size * 0.5} height={size * 0.5} fill="currentColor" aria-hidden><path d="M13.5 2 5 13.5h6L9.5 22 19 9.5h-6z" /></svg>
    </span>
  );
}
