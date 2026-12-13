import type { Quotation, Company } from './lib/types';
async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try { res = await fetch('/api' + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new Error('Cannot reach the server. Is the backend running?'); }
  const data = (res.headers.get('content-type') ?? '').includes('json') ? await res.json().catch(() => null) : null;
  if (!res.ok) throw new Error(data?.message || `Request failed (${res.status})`);
  return data as T;
}
export interface Settings { company: Company; defaults: { notes: string; specification: string; gstPercent: string } }
export interface Row { _id: string; refNumber: string; date: string; customer: { name: string }; projectName?: string; grandTotal: string; updatedAt: string }
export interface Finish { _id: string; name: string }
export interface Material { _id: string; name: string; grade?: string; workTitle?: string; unit?: string }
export const api = {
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
