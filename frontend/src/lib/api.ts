import { isLocalRequest } from './offline/mode';
export class ApiError extends Error {
  status: number; code: string; details?: Record<string, string[]>;
  constructor(status: number, code: string, message: string, details?: Record<string, string[]>) {
    super(message); this.status = status; this.code = code; this.details = details;
  }
}

async function request<T>(method: string, path: string, body?: unknown, base = '/api'): Promise<T> {
  // Offline edition: the data lives on this device, so these calls never leave it.
  if (base === '/api' && isLocalRequest(path)) { const { localRequest } = await import('./offline/engine'); return (await localRequest(method, path, body)) as T; }
  const res = await fetch(base + path, {
    method, credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-By': 'ai-super-crm' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('json') ? await res.json().catch(() => ({})) : null;
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'error', e.message ?? 'Something went wrong. Please try again.', e.details);
  }
  return data as T;
}

export const api = {
  get: <T = any>(p: string) => request<T>('GET', p),
  post: <T = any>(p: string, b?: unknown) => request<T>('POST', p, b ?? {}),
  put: <T = any>(p: string, b?: unknown) => request<T>('PUT', p, b ?? {}),
  patch: <T = any>(p: string, b?: unknown) => request<T>('PATCH', p, b ?? {}),
  del: <T = any>(p: string, b?: unknown) => request<T>('DELETE', p, b ?? {}),
};

export async function downloadFile(path: string, filename: string) {
  const res = await fetch('/api' + path, { credentials: 'include' });
  if (!res.ok) throw new ApiError(res.status, 'download_failed', 'Could not download the file');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const fieldError = (e: unknown, field: string) => (e instanceof ApiError ? e.details?.[field]?.[0] : undefined);
