import type { Quotation, Company } from './lib/types';

// Login token from POST /api/login. Kept in sessionStorage (gone when the tab closes), sent on every request.
const TOKEN_KEY = 'aps_token';
export const AUTH_EVENT = 'aps:logged-out';
export const session = {
  token: () => sessionStorage.getItem(TOKEN_KEY) || '',
  save: (t: string) => sessionStorage.setItem(TOKEN_KEY, t),
  /** Forget the token and send the app back to the login page. */
  logout: () => { sessionStorage.removeItem(TOKEN_KEY); window.dispatchEvent(new Event(AUTH_EVENT)); },
};

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = session.token(); if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try { res = await fetch('/api' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new Error('Cannot reach the server. Is the backend running?'); }
  const data = (res.headers.get('content-type') ?? '').includes('json') ? await res.json().catch(() => null) : null;
  if (res.status === 401 && path !== '/login') { session.logout(); throw new Error('Please log in again.'); }
  if (!res.ok) throw new Error(data?.message || `Request failed (${res.status})`);
  return data as T;
}
export interface Settings { company: Company; defaults: { notes: string; specification: string; gstPercent: string } }
export interface Row { _id: string; refNumber: string; date: string; customer: { name: string }; projectName?: string; grandTotal: string; updatedAt: string }
export interface Finish { _id: string; name: string }
export interface Material { _id: string; name: string; grade?: string; workTitle?: string; unit?: string }
export const api = {
  login: async (password: string) => { const r = await req<{ token: string }>('POST', '/login', { password }); session.save(r.token); },
  materials: () => req<Material[]>('GET', '/materials'),
  addMaterial: (m: { name: string; grade: string; workTitle: string; unit: string }) => req<Material>('POST', '/materials', m),
  removeMaterial: (id: string) => req<{ ok: boolean }>('DELETE', `/materials/${id}`),
  finishes: () => req<Finish[]>('GET', '/finishes'),
  addFinish: (name: string) => req<Finish>('POST', '/finishes', { name }),
  removeFinish: (id: string) => req<{ ok: boolean }>('DELETE', `/finishes/${id}`),
  settings: () => req<Settings>('GET', '/settings'),
  saveSettings: (s: Settings) => req<Settings>('PUT', '/settings', s),
  list: (q = '', limit = 50) => req<{ total: number; rows: Row[] }>('GET', `/quotations?limit=${limit}&q=${encodeURIComponent(q)}`),
  get: (id: string) => req<Quotation>('GET', `/quotations/${id}`),
  create: (q: unknown) => req<Quotation>('POST', '/quotations', q),
  update: (id: string, q: unknown) => req<Quotation>('PUT', `/quotations/${id}`, q),
  remove: (id: string) => req<{ ok: boolean }>('DELETE', `/quotations/${id}`),
};
