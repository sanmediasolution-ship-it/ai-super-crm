import { config } from '../config.js';
import { hmacSha256Hex, safeEqualHex } from '../utils/crypto.js';
import { ApiError } from '../utils/errors.js';
import { net } from './net.js';

export const graph = (path: string, qs: Record<string, string> = {}) =>
  `https://graph.facebook.com/${config.META_GRAPH_VERSION}/${path}${Object.keys(qs).length ? '?' + new URLSearchParams(qs) : ''}`;

/** Meta signs the raw body with the app secret: X-Hub-Signature-256: sha256=<hex>. */
export function verifyMetaSignature(raw: Buffer, header: string | undefined) {
  if (!config.META_APP_SECRET || !header?.startsWith('sha256=')) return false;
  return safeEqualHex(hmacSha256Hex(config.META_APP_SECRET, raw), header.slice(7));
}

export async function graphJson(url: string, init?: RequestInit): Promise<any> {
  let res: Response;
  try { res = await net.fetch(url, init); } catch { throw new ApiError(502, 'provider_unreachable', 'Could not reach Meta. Please try again in a moment.'); }
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body?.error) {
    const e = body?.error ?? {};
    throw new ApiError(res.status === 401 || e.code === 190 ? 400 : 502, 'provider_error', e.error_user_msg ?? e.message ?? `Meta returned an error (${res.status})`, { code: e.code, subcode: e.error_subcode });
  }
  return body;
}

/** Normalises a stored mobile to the digits-only international format WhatsApp wants (10-digit numbers are treated as Indian). */
export const waNumber = (mobile: string) => { const d = mobile.replace(/\D/g, ''); return d.length === 10 ? `91${d}` : d; };
export const last10 = (s: string) => s.replace(/\D/g, '').slice(-10);

/** Maps a Meta lead-form submission (field_data) to our lead fields. */
export function leadFromFieldData(fields: { name: string; values: string[] }[] = []) {
  const get = (...keys: string[]) => fields.find((f) => keys.some((k) => f.name.toLowerCase().includes(k)))?.values?.[0]?.trim();
  return { name: get('full_name', 'name') ?? 'Meta lead', mobile: get('phone', 'mobile') ?? '', email: get('email') ?? null,
    other: fields.filter((f) => !/name|phone|mobile|email/i.test(f.name)).map((f) => `${f.name.replace(/_/g, ' ')}: ${f.values?.join(', ')}`).join('\n') };
}
