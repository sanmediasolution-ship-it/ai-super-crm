import { ApiError } from '../api';
import { all, get, put, del, replaceAll, dumpAll, useDatabase, type Store } from './idb';
import { getLocalCtx } from './mode';

const DAY = 86_400_000; export const TRASH_DAYS = 30;
const GRACE_DAYS = 30; // how long the device may stay offline before it must reconnect to verify the licence
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const nul = (v: unknown) => (v === '' || v === undefined ? null : v);
const bad = (field: string, msg: string) => new ApiError(400, 'validation_error', 'Please check the highlighted fields.', { [field]: [msg] });
const notFound = (what: string) => new ApiError(404, 'not_found', `${what} not found`);

type Rec = { id: string; deletedAt?: string | null; createdAt: string; [k: string]: any };
const live = <T extends Rec>(xs: T[]) => xs.filter((x) => !x.deletedAt);
const byNewest = (a: Rec, b: Rec) => +new Date(b.createdAt) - +new Date(a.createdAt);
const normMobile = (v: unknown) => { const s = String(v ?? '').trim().replace(/[\s-]/g, ''); if (!/^\+?\d{7,15}$/.test(s)) throw bad('mobile', 'Enter a valid mobile number'); return s; };
const needName = (v: unknown) => { const s = String(v ?? '').trim(); if (!s) throw bad('name', 'Required'); return s.slice(0, 120); };
const page = (xs: any[], q: URLSearchParams) => { const p = Math.max(1, +(q.get('page') ?? 1)); const limit = Math.min(100, Math.max(1, +(q.get('limit') ?? 25))); return { items: xs.slice((p - 1) * limit, p * limit), total: xs.length, page: p, limit }; };

function licence() {
  const c = getLocalCtx(); if (!c) throw new ApiError(401, 'unauthorized', 'Please sign in.');
  if (!c.hasAccess) throw new ApiError(402, 'subscription_required', 'Your trial or licence has ended. Renew it to keep using the CRM.');
  if (Date.now() - c.lastOnlineCheck > GRACE_DAYS * DAY) throw new ApiError(402, 'licence_check_required', 'Connect to the internet once to verify your licence. Your data is safe on this device.');
  useDatabase(c.tenantId); return c;
}

const sp = (path: string) => { const u = new URL(path, 'http://local'); return { p: u.pathname.replace(/\/+$/, ''), q: u.searchParams }; };
const seg = (p: string) => p.split('/').filter(Boolean);

// ------------------------------------------------------------------ rows as the pages expect them
async function services() { return live(await all<Rec>('services')); }
async function customersMap() { return new Map((await all<Rec>('customers')).map((c) => [c.id, c])); }
async function apptView(a: Rec, cm: Map<string, Rec>, sm: Map<string, Rec>) {
  const c = cm.get(a.customerId); const s = a.serviceId ? sm.get(a.serviceId) : null;
  return { id: a.id, customerId: a.customerId, customer: c?.name ?? 'Customer', customerMobile: c?.mobile ?? '', serviceId: a.serviceId ?? null, service: s?.name ?? null,
    staffUserId: null, staff: null, branchId: null, startsAt: a.startsAt, endsAt: a.endsAt, status: a.status, notes: a.notes ?? null, onGoogle: false, googleError: null };
}
async function leadView(l: Rec, sm: Map<string, Rec>) {
  return { id: l.id, name: l.name, mobile: l.mobile, email: l.email ?? null, source: l.source, status: l.status, serviceId: l.serviceId ?? null, service: l.serviceId ? sm.get(l.serviceId)?.name ?? null : null,
    assignedTo: null, assignedName: null, nextFollowUpAt: l.nextFollowUpAt ?? null, notes: l.notes ?? null, lostReason: l.lostReason ?? null, customerId: l.customerId ?? null, createdAt: l.createdAt };
}
const custView = (c: Rec) => ({ id: c.id, name: c.name, mobile: c.mobile, email: c.email ?? null, gender: c.gender ?? null, dateOfBirth: c.dateOfBirth ?? null, address: c.address ?? null, city: c.city ?? null,
  source: c.source ?? null, tags: c.tags ?? [], notes: c.notes ?? null, branchId: null, whatsappOptOut: !!c.whatsappOptOut, createdAt: c.createdAt });

// ------------------------------------------------------------------ handlers
async function customers(method: string, parts: string[], q: URLSearchParams, body: any) {
  const id = parts[1];
  if (method === 'GET' && !id) {
    const term = (q.get('q') ?? '').toLowerCase(); const tag = q.get('tag');
    const appts = live(await all<Rec>('appointments')).filter((a) => a.status === 'completed');
    let xs = live(await all<Rec>('customers'));
    if (term) xs = xs.filter((c) => [c.name, c.mobile, c.email].some((v) => String(v ?? '').toLowerCase().includes(term)));
    if (tag) xs = xs.filter((c) => (c.tags ?? []).includes(tag));
    const pg = page(xs.sort(byNewest), q);
    return { ...pg, items: pg.items.map((c) => { const v = appts.filter((a) => a.customerId === c.id).sort((a, b) => +new Date(b.startsAt) - +new Date(a.startsAt));
      return { ...custView(c), visits: v.length, lastVisit: v[0]?.startsAt ?? null }; }) };
  }
  if (method === 'GET') {
    const c = await get<Rec>('customers', id); if (!c || c.deletedAt) throw notFound('Customer');
    const sm = new Map((await all<Rec>('services')).map((s) => [s.id, s]));
    const ap = live(await all<Rec>('appointments')).filter((a) => a.customerId === id).sort((a, b) => +new Date(b.startsAt) - +new Date(a.startsAt)).slice(0, 50)
      .map((a) => ({ id: a.id, startsAt: a.startsAt, endsAt: a.endsAt, status: a.status, service: a.serviceId ? sm.get(a.serviceId)?.name ?? null : null, staff: null }));
    return { ...custView(c), appointments: ap };
  }
  if (method === 'POST') {
    const mobile = normMobile(body.mobile); const name = needName(body.name);
    if (live(await all<Rec>('customers')).some((c) => c.mobile === mobile)) throw new ApiError(409, 'duplicate', 'A customer with this mobile number already exists');
    const c: Rec = { id: uid(), name, mobile, email: nul(body.email), gender: nul(body.gender), dateOfBirth: nul(body.dateOfBirth), address: nul(body.address), city: nul(body.city),
      source: nul(body.source), tags: body.tags ?? [], notes: nul(body.notes), whatsappOptOut: !!body.whatsappOptOut, createdAt: now(), deletedAt: null };
    await put('customers', c); return custView(c);
  }
  if (method === 'PATCH') {
    const c = await get<Rec>('customers', id); if (!c || c.deletedAt) throw notFound('Customer');
    const next: Rec = { ...c };
    for (const k of ['email', 'gender', 'dateOfBirth', 'address', 'city', 'source', 'notes'] as const) if (k in body) next[k] = nul(body[k]);
    if ('tags' in body) next.tags = body.tags ?? []; if ('whatsappOptOut' in body) next.whatsappOptOut = !!body.whatsappOptOut;
    if ('name' in body) next.name = needName(body.name);
    if ('mobile' in body) { next.mobile = normMobile(body.mobile);
      if (live(await all<Rec>('customers')).some((x) => x.id !== id && x.mobile === next.mobile)) throw new ApiError(409, 'duplicate', 'A customer with this mobile number already exists'); }
    await put('customers', next); return custView(next);
  }
  if (method === 'DELETE') { const c = await get<Rec>('customers', id); if (!c || c.deletedAt) throw notFound('Customer'); await put('customers', { ...c, deletedAt: now() }); return { ok: true }; }
  throw notFound('Route');
}

const LEAD_STATUSES = ['new', 'contacted', 'follow_up', 'appointment_booked', 'converted', 'lost'];
async function addAct(leadId: string, kind: string, text: string) { const c = getLocalCtx()!; await put('activities', { id: uid(), leadId, kind, body: text, userName: c.userName, createdAt: now() }); }
async function leads(method: string, parts: string[], q: URLSearchParams, body: any) {
  const id = parts[1]; const sub = parts[2]; const sm = new Map((await services()).map((s) => [s.id, s]));
  if (method === 'GET' && !id) {
    const term = (q.get('q') ?? '').toLowerCase(); const status = q.get('status'); const src = q.get('source');
    const base = live(await all<Rec>('leads')); let xs = base;
    if (status) xs = xs.filter((l) => l.status === status); if (src) xs = xs.filter((l) => l.source === src);
    if (term) xs = xs.filter((l) => [l.name, l.mobile].some((v) => String(v ?? '').toLowerCase().includes(term)));
    const counts: Record<string, number> = {}; for (const l of base) counts[l.status] = (counts[l.status] ?? 0) + 1;
    const pg = page(xs.sort(byNewest), q);
    return { ...pg, items: await Promise.all(pg.items.map((l) => leadView(l, sm))), counts };
  }
  if (method === 'GET') {
    const l = await get<Rec>('leads', id); if (!l || l.deletedAt) throw notFound('Lead');
    const acts = (await all<Rec>('activities')).filter((a) => a.leadId === id).sort(byNewest).slice(0, 100).map((a) => ({ id: a.id, kind: a.kind, body: a.body, userName: a.userName, createdAt: a.createdAt }));
    return { ...(await leadView(l, sm)), activities: acts };
  }
  if (method === 'POST' && !id) {
    const l: Rec = { id: uid(), name: needName(body.name), mobile: normMobile(body.mobile), email: nul(body.email), source: body.source || 'manual', status: 'new', serviceId: nul(body.serviceId),
      nextFollowUpAt: nul(body.nextFollowUpAt), notes: nul(body.notes), lostReason: null, customerId: null, createdAt: now(), deletedAt: null };
    await put('leads', l); await addAct(l.id, 'note', `Lead created (${l.source})`); return leadView(l, sm);
  }
  const l = await get<Rec>('leads', id); if (!l || l.deletedAt) throw notFound('Lead');
  if (method === 'PATCH') {
    if (body.status === 'converted') throw new ApiError(400, 'bad_request', 'Use the Convert action to turn a lead into a customer');
    if (body.status && !LEAD_STATUSES.includes(body.status)) throw new ApiError(400, 'bad_request', 'Unknown status');
    if (l.status === 'converted') throw new ApiError(409, 'conflict', 'This lead is already converted');
    const next: Rec = { ...l };
    for (const k of ['email', 'source', 'serviceId', 'nextFollowUpAt', 'notes'] as const) if (k in body) next[k] = nul(body[k]);
    if ('name' in body) next.name = needName(body.name); if ('mobile' in body) next.mobile = normMobile(body.mobile);
    if (body.status) { next.status = body.status; next.lostReason = body.status === 'lost' ? nul(body.lostReason) : null; }
    await put('leads', next);
    if (body.status && body.status !== l.status) await addAct(id, 'status', `Status: ${l.status} → ${body.status}${body.status === 'lost' && body.lostReason ? ` (${body.lostReason})` : ''}`);
    return leadView(next, sm);
  }
  if (method === 'POST' && sub === 'activities') {
    const text = String(body.body ?? '').trim(); if (!text) throw bad('body', 'Required');
    await addAct(id, body.kind ?? 'note', text.slice(0, 1000));
    if (body.nextFollowUpAt) await put('leads', { ...l, nextFollowUpAt: body.nextFollowUpAt, status: ['new', 'contacted'].includes(l.status) ? 'follow_up' : l.status });
    return { ok: true };
  }
  if (method === 'POST' && sub === 'convert') {
    if (l.status === 'converted') throw new ApiError(409, 'conflict', 'This lead is already converted');
    let c = live(await all<Rec>('customers')).find((x) => x.mobile === l.mobile);
    if (!c) { c = { id: uid(), name: l.name, mobile: l.mobile, email: l.email, source: l.source, notes: l.notes, tags: [], whatsappOptOut: false, createdAt: now(), deletedAt: null }; await put('customers', c); }
    await put('leads', { ...l, status: 'converted', customerId: c.id }); await addAct(id, 'status', 'Converted to customer');
    return { customerId: c.id };
  }
  if (method === 'DELETE') { await put('leads', { ...l, deletedAt: now() }); return { ok: true }; }
  throw notFound('Route');
}

async function appointments(method: string, parts: string[], q: URLSearchParams, body: any) {
  const id = parts[1]; const cm = await customersMap(); const sm = new Map((await services()).map((s) => [s.id, s]));
  const times = (b: any, cur?: Rec) => {
    const start = new Date(b.startsAt ?? cur?.startsAt); if (isNaN(+start)) throw bad('startsAt', 'Pick a valid start time');
    let end = b.endsAt ? new Date(b.endsAt) : null;
    if (!end) { if (cur && !b.startsAt) end = new Date(cur.endsAt); else if (cur && b.startsAt) end = new Date(start.getTime() + (+new Date(cur.endsAt) - +new Date(cur.startsAt)));
      else end = new Date(+start + ((b.serviceId && sm.get(b.serviceId)?.durationMin) || 30) * 60_000); }
    if (+end <= +start) throw new ApiError(400, 'bad_request', 'End time must be after the start time');
    return { startsAt: start.toISOString(), endsAt: end.toISOString() };
  };
  if (method === 'GET') {
    let xs = live(await all<Rec>('appointments')).filter((a) => { const c = cm.get(a.customerId); return c && !c.deletedAt; });
    const from = q.get('from'), to = q.get('to'), st = q.get('status'), cu = q.get('customerId');
    if (from) xs = xs.filter((a) => +new Date(a.endsAt) >= +new Date(from)); if (to) xs = xs.filter((a) => +new Date(a.startsAt) <= +new Date(to));
    if (st) xs = xs.filter((a) => a.status === st); if (cu) xs = xs.filter((a) => a.customerId === cu);
    xs.sort((a, b) => +new Date(a.startsAt) - +new Date(b.startsAt));
    return { items: await Promise.all(xs.slice(0, Math.min(500, +(q.get('limit') ?? 200))).map((a) => apptView(a, cm, sm))) };
  }
  if (method === 'POST') {
    const c = cm.get(body.customerId); if (!c || c.deletedAt) throw new ApiError(400, 'bad_request', 'Selected customer was not found');
    const a: Rec = { id: uid(), customerId: c.id, serviceId: nul(body.serviceId), ...times(body), status: body.status ?? 'scheduled', notes: nul(body.notes), createdAt: now(), deletedAt: null };
    await put('appointments', a); return apptView(a, cm, sm);
  }
  const cur = await get<Rec>('appointments', id); if (!cur || cur.deletedAt) throw notFound('Appointment');
  if (method === 'PATCH') {
    if (body.customerId && !(cm.get(body.customerId) && !cm.get(body.customerId)!.deletedAt)) throw new ApiError(400, 'bad_request', 'Selected customer was not found');
    const next: Rec = { ...cur, ...times(body, cur) };
    if (body.customerId) next.customerId = body.customerId; if ('serviceId' in body) next.serviceId = nul(body.serviceId);
    if (body.status) next.status = body.status; if ('notes' in body) next.notes = nul(body.notes);
    await put('appointments', next); return apptView(next, cm, sm);
  }
  if (method === 'DELETE') { await put('appointments', { ...cur, deletedAt: now() }); return { ok: true }; }
  throw notFound('Route');
}

async function svc(method: string, parts: string[], _q: URLSearchParams, body: any) {
  const id = parts[1]; const view = (s: Rec) => ({ id: s.id, name: s.name, category: s.category ?? null, durationMin: s.durationMin, pricePaise: s.pricePaise, isActive: s.isActive });
  const fields = (b: any, s: Partial<Rec> = {}) => ({ name: 'name' in b ? needName(b.name) : s.name, category: 'category' in b ? nul(b.category) : s.category ?? null,
    durationMin: 'durationMin' in b ? Math.min(1440, Math.max(5, Math.round(+b.durationMin || 30))) : s.durationMin ?? 30,
    pricePaise: 'pricePaise' in b ? Math.max(0, Math.round(+b.pricePaise || 0)) : s.pricePaise ?? 0, isActive: 'isActive' in b ? !!b.isActive : s.isActive ?? true });
  if (method === 'GET') return { items: (await services()).sort((a, b) => a.name.localeCompare(b.name)).map(view) };
  if (method === 'POST') { const s: Rec = { id: uid(), ...fields(body), createdAt: now(), deletedAt: null }; await put('services', s); return view(s); }
  const s = await get<Rec>('services', id); if (!s || s.deletedAt) throw notFound('Service');
  if (method === 'PATCH') { const n = { ...s, ...fields(body, s) }; await put('services', n); return view(n); }
  if (method === 'DELETE') { await put('services', { ...s, deletedAt: now() }); return { ok: true }; }
  throw notFound('Route');
}

async function dashboard() {
  const c = getLocalCtx()!; const [cu, le, ap, sv] = await Promise.all([all<Rec>('customers'), all<Rec>('leads'), all<Rec>('appointments'), all<Rec>('services')]);
  const cs = live(cu), ls = live(le), as = live(ap), ss = live(sv);
  const today = new Date().toDateString(); const todays = as.filter((a) => new Date(a.startsAt).toDateString() === today).length;
  return { categoryLabel: c.categoryLabel, stats: { teamMembers: 1, branches: 1, trialDaysLeft: c.remainingDays }, goals: [],
    widgets: [{ title: 'Customers', value: cs.length }, { title: 'Open leads', value: ls.filter((l) => !['converted', 'lost'].includes(l.status)).length },
      { title: "Today's appointments", value: todays }, { title: 'Services', value: ss.length }],
    checklist: [{ key: 'c', label: 'Add your first customer', done: cs.length > 0 }, { key: 's', label: 'Add a service', done: ss.length > 0 },
      { key: 'a', label: 'Book an appointment', done: as.length > 0 }, { key: 'b', label: 'Download a backup of your data', done: localStorage.getItem(`asc_backup_${c.tenantId}`) !== null }] };
}

// ------------------------------------------------------------------ trash (30 days, on this device)
const TRASH: Record<string, { store: Store; label: (r: Rec, cm: Map<string, Rec>) => string }> = {
  customers: { store: 'customers', label: (r) => `${r.name} · ${r.mobile}` },
  leads: { store: 'leads', label: (r) => r.name },
  appointments: { store: 'appointments', label: (r, cm) => `${cm.get(r.customerId)?.name ?? 'Customer'} · ${new Date(r.startsAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` },
  services: { store: 'services', label: (r) => r.name },
};
export async function purgeExpired() {
  const cut = Date.now() - TRASH_DAYS * DAY;
  for (const [type, t] of Object.entries(TRASH)) for (const r of await all<Rec>(t.store)) if (r.deletedAt && +new Date(r.deletedAt) < cut) {
    await del(t.store, r.id);
    if (type === 'leads') for (const a of await all<Rec>('activities')) if (a.leadId === r.id) await del('activities', a.id);
  }
}
async function trash(method: string, parts: string[], body: any) {
  const [, type, id, action] = parts; await purgeExpired(); const cm = await customersMap();
  if (method === 'GET') {
    const items: any[] = [];
    for (const [t, d] of Object.entries(TRASH)) for (const r of await all<Rec>(d.store)) if (r.deletedAt) items.push({ type: t, id: r.id, label: d.label(r, cm), deletedAt: r.deletedAt, purgeAt: new Date(+new Date(r.deletedAt) + TRASH_DAYS * DAY).toISOString() });
    return { items: items.sort((a, b) => +new Date(b.deletedAt) - +new Date(a.deletedAt)), retentionDays: TRASH_DAYS };
  }
  if (type === 'empty' && method === 'POST') {
    let n = 0; for (const d of Object.values(TRASH)) for (const r of await all<Rec>(d.store)) if (r.deletedAt) { await del(d.store, r.id); n++; } return { ok: true, erased: n };
  }
  const d = TRASH[type]; if (!d) throw notFound('Item'); const r = await get<Rec>(d.store, id); if (!r || !r.deletedAt) throw notFound('This item is not in the trash');
  if (method === 'DELETE') { await del(d.store, id); return { ok: true, result: 'deleted' }; }
  if (method === 'POST' && action === 'restore') {
    if (type === 'appointments' && (!cm.get(r.customerId) || cm.get(r.customerId)!.deletedAt)) throw new ApiError(409, 'customer_in_trash', 'Restore the customer first, then restore this appointment.');
    if (type === 'customers' && live(await all<Rec>('customers')).some((c) => c.mobile === r.mobile)) throw new ApiError(409, 'duplicate', 'Another active customer already uses this mobile number. Change or delete that one first.');
    await put(d.store, { ...r, deletedAt: null }); return { ok: true };
  }
  void body; throw notFound('Route');
}
async function deleteAll(body: any) {
  if (body?.confirm !== 'DELETE MY DATA') throw new ApiError(400, 'validation_error', 'Type DELETE MY DATA to confirm.');
  const moved: Record<string, number> = {};
  for (const [t, d] of Object.entries(TRASH)) { let n = 0; for (const r of await all<Rec>(d.store)) if (!r.deletedAt) { await put(d.store, { ...r, deletedAt: now() }); n++; } moved[t] = n; }
  return { ok: true, moved, restorableDays: TRASH_DAYS };
}

export async function localRequest(method: string, path: string, body: any): Promise<any> {
  licence();
  const { p, q } = sp(path); const parts = seg(p);
  switch (parts[0]) {
    case 'customers': return customers(method, parts, q, body ?? {});
    case 'leads': return leads(method, parts, q, body ?? {});
    case 'appointments': return appointments(method, parts, q, body ?? {});
    case 'services': return svc(method, parts, q, body ?? {});
    case 'professionals': return { items: [] };
    case 'branches': return { items: [{ id: 'main', name: 'Main Branch', address: null, phone: null, managerUserId: null, isMain: true }] };
    case 'dashboard': return dashboard();
    case 'trash': return trash(method, parts, body);
    case 'data': return deleteAll(body);
  }
  throw notFound('Route');
}

// ------------------------------------------------------------------ backup / restore / erase
async function key(pass: string, salt: Uint8Array) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt as BufferSource, iterations: 250_000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u)); const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function makeBackup(passphrase?: string): Promise<{ blob: Blob; filename: string }> {
  const c = licence(); const data = await dumpAll();
  const payload = JSON.stringify({ app: 'ai-super-crm-offline', version: 1, tenantId: c.tenantId, exportedAt: now(), data });
  const stamp = new Date().toISOString().slice(0, 10);
  localStorage.setItem(`asc_backup_${c.tenantId}`, now());
  if (!passphrase) return { blob: new Blob([payload], { type: 'application/json' }), filename: `crm-backup-${stamp}.json` };
  const salt = crypto.getRandomValues(new Uint8Array(16)); const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(passphrase, salt), new TextEncoder().encode(payload)));
  return { blob: new Blob([JSON.stringify({ app: 'ai-super-crm-offline', encrypted: true, salt: b64(salt), iv: b64(iv), data: b64(ct) })], { type: 'application/json' }), filename: `crm-backup-${stamp}.encrypted.json` };
}
export async function restoreBackup(text: string, passphrase?: string) {
  const c = licence(); let doc: any;
  try { doc = JSON.parse(text); } catch { throw new ApiError(400, 'bad_backup', 'This file is not a CRM backup.'); }
  if (doc?.app !== 'ai-super-crm-offline') throw new ApiError(400, 'bad_backup', 'This file is not a CRM backup.');
  if (doc.encrypted) {
    if (!passphrase) throw new ApiError(400, 'passphrase_required', 'This backup is encrypted. Enter its passphrase.');
    try { doc = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(doc.iv) as BufferSource }, await key(passphrase, unb64(doc.salt)), unb64(doc.data) as BufferSource))); }
    catch { throw new ApiError(400, 'wrong_passphrase', 'Wrong passphrase, or the file is damaged.'); }
  }
  const d = doc.data; if (!d || typeof d !== 'object') throw new ApiError(400, 'bad_backup', 'This backup file is damaged.');
  await replaceAll(d); return { customers: (d.customers ?? []).length, leads: (d.leads ?? []).length, appointments: (d.appointments ?? []).length, tenantId: c.tenantId };
}
export async function eraseDevice() { const c = getLocalCtx(); if (!c) return; useDatabase(c.tenantId); await replaceAll({}); localStorage.removeItem(`asc_backup_${c.tenantId}`); }
