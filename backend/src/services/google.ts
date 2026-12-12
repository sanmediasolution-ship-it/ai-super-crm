import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { ApiError } from '../utils/errors.js';
import { net } from './net.js';

const SCOPES = ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/userinfo.email'];
export const TZ = 'Asia/Kolkata';

export const signState = (tenantId: string, userId: string) => jwt.sign({ t: tenantId, u: userId, p: 'google' }, config.JWT_SECRET, { expiresIn: '10m' });
export function readState(s: string): { t: string; u: string } {
  try { const d: any = jwt.verify(s, config.JWT_SECRET); if (d.p !== 'google') throw new Error(); return d; } catch { throw new ApiError(400, 'bad_state', 'This connection link has expired. Please start again.'); }
}
export const authUrl = (state: string) => 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: config.GOOGLE_CLIENT_ID!, redirect_uri: config.GOOGLE_REDIRECT_URI!, response_type: 'code', scope: SCOPES.join(' '),
  access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state });

async function tokenCall(params: Record<string, string>) {
  const res = await net.fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: config.GOOGLE_CLIENT_ID!, client_secret: config.GOOGLE_CLIENT_SECRET!, ...params }) });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(502, 'google_token_error', body.error_description ?? 'Google rejected the request');
  return body;
}
export const exchangeCode = (code: string) => tokenCall({ code, grant_type: 'authorization_code', redirect_uri: config.GOOGLE_REDIRECT_URI! });
export const refreshAccess = async (refreshToken: string): Promise<string> => (await tokenCall({ refresh_token: refreshToken, grant_type: 'refresh_token' })).access_token;

export async function googleEmail(accessToken: string): Promise<string | null> {
  const r = await net.fetch('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { Authorization: `Bearer ${accessToken}` } });
  return r.ok ? ((await r.json()) as any).email ?? null : null;
}
export async function revoke(token: string) { await net.fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(token), { method: 'POST' }).catch(() => {}); }

const EV = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
export async function calendarCall(accessToken: string, method: 'POST' | 'PATCH' | 'DELETE', eventId: string | null, body?: unknown) {
  const res = await net.fetch(eventId ? `${EV}/${encodeURIComponent(eventId)}` : EV, { method, headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (method === 'DELETE' && (res.status === 204 || res.status === 404 || res.status === 410)) return null;
  const out: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(502, 'google_calendar_error', out?.error?.message ?? `Google Calendar returned ${res.status}`);
  return out;
}
