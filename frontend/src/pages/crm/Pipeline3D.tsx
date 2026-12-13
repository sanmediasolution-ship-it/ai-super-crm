import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { Button, Modal, TextField, errText, useToast } from '../../components/ui';

const COLS = ['new', 'contacted', 'follow_up', 'appointment_booked', 'converted', 'lost'];
const LABEL: Record<string, string> = { new: 'New', contacted: 'Contacted', follow_up: 'Follow-up', appointment_booked: 'Booked', converted: 'Converted', lost: 'Lost' };
const HUE: Record<string, string> = { new: '#7c8cff', contacted: '#38bdf8', follow_up: '#f59e0b', appointment_booked: '#a855f7', converted: '#22c55e', lost: '#94a3b8' };

/** Pipeline lanes in perspective. Press and hold a card (or drag on desktop) and drop it on a lane to change its status. */
export function Pipeline3D({ leads, canManage, onChanged, onOpen }: { leads: any[]; canManage: boolean; onChanged: () => void; onOpen: (id: string) => void }) {
  const toast = useToast(); const nav = useNavigate();
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; name: string } | null>(null);
  const [over, setOver] = useState<string | null>(null); const [lost, setLost] = useState<{ id: string; reason: string } | null>(null);
  const dragged = useRef(false); const scroller = useRef<HTMLDivElement>(null); const lanes = useRef<Record<string, HTMLDivElement | null>>({}); const s = useRef({ id: '', from: '', sx: 0, sy: 0, active: false, timer: 0 as any, name: '' });
  const laneAt = (x: number, y: number) => COLS.find((c) => { const r = lanes.current[c]?.getBoundingClientRect(); return r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; }) ?? null;
  const move = async (id: string, to: string) => {
    try {
      if (to === 'converted') { await api.post(`/leads/${id}/convert`); toast('ok', 'Converted to customer'); nav('/app/customers'); return; }
      if (to === 'lost') { setLost({ id, reason: '' }); return; }
      await api.patch(`/leads/${id}`, { status: to }); toast('ok', `Moved to ${LABEL[to]}`); onChanged();
    } catch (e) { toast('err', errText(e)); }
  };
  const down = (e: React.PointerEvent, l: any) => {
    if (!canManage || l.status === 'converted') return; const st = s.current; st.id = l.id; st.from = l.status; st.sx = e.clientX; st.sy = e.clientY; st.name = l.name; st.active = false;
    const el = e.currentTarget as HTMLElement; const pid = e.pointerId;
    const start = () => { st.active = true; try { el.setPointerCapture(pid); } catch { /* ignore */ } navigator.vibrate?.(12); setDrag({ id: l.id, x: st.sx, y: st.sy, name: l.name }); };
    if (e.pointerType === 'mouse') start(); else st.timer = setTimeout(start, 260);
  };
  const mv = (e: React.PointerEvent) => {
    const st = s.current; if (!st.id) return;
    if (!st.active) { if (Math.hypot(e.clientX - st.sx, e.clientY - st.sy) > 8) { clearTimeout(st.timer); st.id = ''; } return; } // scrolling, not dragging
    setDrag({ id: st.id, x: e.clientX, y: e.clientY, name: st.name }); setOver(laneAt(e.clientX, e.clientY));
    const sc = scroller.current; if (sc) { if (e.clientX > window.innerWidth - 56) sc.scrollLeft += 14; else if (e.clientX < 56) sc.scrollLeft -= 14; } // edge auto-scroll
  };
  const up = (e: React.PointerEvent) => {
    const st = s.current; clearTimeout(st.timer);
    if (st.active) { dragged.current = true; setTimeout(() => { dragged.current = false; }, 80); const to = laneAt(e.clientX, e.clientY); if (to && to !== st.from) void move(st.id, to); }
    st.id = ''; st.active = false; setDrag(null); setOver(null);
  };
  return (
    <div className="rise" style={{ perspective: '1400px' }}>
      <div ref={scroller} className="flex gap-3 overflow-x-auto pb-4" style={{ transformStyle: 'preserve-3d', scrollSnapType: 'x proximity' }}>
        {COLS.map((c, i) => { const items = leads.filter((l) => l.status === c); const hot = over === c;
          return (
            <div key={c} ref={(el) => { lanes.current[c] = el; }} className="glass w-[250px] shrink-0 rounded-[26px] p-3 transition-transform duration-300"
              style={{ scrollSnapAlign: 'center', transform: hot ? 'translateZ(40px) rotateY(0deg) scale(1.03)' : `rotateY(${(i - 2.5) * -2.2}deg)`, boxShadow: hot ? `0 0 0 3px ${HUE[c]}, 0 24px 50px -12px ${HUE[c]}` : undefined }}>
              <div className="mb-2 flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: HUE[c] }} /><b className="text-sm">{LABEL[c]}</b><span className="ml-auto text-xs muted">{items.length}</span></div>
              <div className="space-y-2" style={{ transformStyle: 'preserve-3d' }}>
                {items.length === 0 && <p className="rounded-2xl border border-dashed hairline p-4 text-center text-xs muted">{canManage ? 'Drop a lead here' : 'Empty'}</p>}
                {items.map((l, k) => (
                  <div key={l.id} onPointerDown={(e) => down(e, l)} onPointerMove={mv} onPointerUp={up} onPointerCancel={up} onClick={() => !dragged.current && onOpen(l.id)}
                    className="cursor-grab select-none rounded-2xl bg-white/70 p-3 shadow-[0_10px_24px_-10px_rgba(90,20,70,.45)] active:cursor-grabbing"
                    style={{ transform: `translateZ(${Math.max(0, 14 - k * 3)}px)`, opacity: drag?.id === l.id ? 0.3 : 1, touchAction: 'pan-x pan-y' }}>
                    <p className="truncate text-sm font-semibold">{l.name}</p><p className="truncate text-xs muted">{l.mobile} · <span className="capitalize">{l.source}</span></p>
                  </div>))}
              </div>
            </div>); })}
      </div>
      {canManage && <p className="mt-1 text-center text-xs muted">Press and hold a lead, then drop it on another lane.</p>}
      {drag && <div className="pointer-events-none fixed z-[70] w-44 rounded-2xl bg-white p-3 text-sm font-semibold shadow-2xl" style={{ left: drag.x, top: drag.y, transform: 'translate(-50%,-60%) rotate(-4deg) scale(1.06)' }}>{drag.name}</div>}
      {lost && <Modal open title="Mark as lost" onClose={() => setLost(null)}>
        <div className="space-y-3"><TextField label="Reason" value={lost.reason} onChange={(e) => setLost({ ...lost, reason: e.target.value })} />
          <Button variant="danger" disabled={!lost.reason.trim()} onClick={async () => { try { await api.patch(`/leads/${lost.id}`, { status: 'lost', lostReason: lost.reason }); toast('ok', 'Marked as lost'); setLost(null); onChanged(); } catch (e) { toast('err', errText(e)); } }}>Mark lost</Button></div>
      </Modal>}
    </div>
  );
}
