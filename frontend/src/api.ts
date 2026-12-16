import type { Quotation, Company, Item } from './lib/types';
import type { Matched } from './lib/labels';

// Login token from POST /api/login. Kept in sessionStorage (gone when the tab closes), sent on every request.
// The role stored next to it only decides which buttons are shown; the server checks the role inside the signed token.
const TOKEN_KEY = 'aps_token';
const WHO_KEY = 'aps_who';
export type Role = 'admin' | 'user';
export interface Who { username: string; role: Role }
export const AUTH_EVENT = 'aps:logged-out';
export const session = {
  token: () => sessionStorage.getItem(TOKEN_KEY) || '',
  who: (): Who | null => { try { const w = JSON.parse(sessionStorage.getItem(WHO_KEY) || 'null'); return w && (w.role === 'admin' || w.role === 'user') ? w : null; } catch { return null; } },
  save: (t: string, who: Who) => { sessionStorage.setItem(TOKEN_KEY, t); sessionStorage.setItem(WHO_KEY, JSON.stringify(who)); },
  saveWho: (who: Who) => sessionStorage.setItem(WHO_KEY, JSON.stringify(who)),
  /** Forget the token and send the app back to the login page. */
  logout: () => { sessionStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(WHO_KEY); window.dispatchEvent(new Event(AUTH_EVENT)); },
};

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = {};
  const form = body instanceof FormData;
  if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
  const token = session.token(); if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try { res = await fetch('/api' + path, { method, headers, body: body === undefined ? undefined : form ? body : JSON.stringify(body) }); }
  catch { throw new Error('Cannot reach the server. Is the backend running?'); }
  if (res.status === 401 && path !== '/login') { session.logout(); throw new Error('Please log in again.'); }
  if (!res.ok) {
    const data = (res.headers.get('content-type') ?? '').includes('json') ? await res.json().catch(() => null) : null;
    throw new Error(data?.message || `Request failed (${res.status})`);
  }
  return res;
}
async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await send(method, path, body);
  return ((res.headers.get('content-type') ?? '').includes('json') ? await res.json().catch(() => null) : null) as T;
}
const blob = async (path: string) => (await send('GET', path)).blob();
/** A download: the content and the file name the server gives (Content-Disposition). */
const download = async (path: string, fallback: string) => {
  const res = await send('GET', path);
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] || fallback;
  return { blob: await res.blob(), name };
};
const toDataUrl = (b: Blob) => new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(new Error('Could not read a picture.')); r.readAsDataURL(b); });
export interface Settings { company: Company; defaults: { notes: string; specification: string; gstPercent: string } }
export type PdfStatus = 'ok' | 'pending';
/** "app": made in this app. "upload": an existing file added with "Add quotation" (no amount, not editable). */
export type Source = 'app' | 'upload';
/** Kind of an added file. A PDF is shown as it is; Word, PowerPoint and Excel through a PDF preview made by Google Drive. */
export type FileType = 'pdf' | 'word' | 'ppt' | 'excel';
/** Added Word / PowerPoint / Excel file only: 'ok' = a PDF preview can be shown, 'missing' = only the original can be downloaded. */
export type PreviewState = 'ok' | 'missing';
export interface Row { _id: string; refNumber: string; date: string; customer: { name: string }; projectName?: string; grandTotal?: string; createdAt: string; pdfStatus: PdfStatus; revisionOf?: string; baseNo?: string; source: Source; fileType?: FileType; fileExt?: string; preview?: PreviewState; matched?: Matched; topics?: string[] }
export interface ListPage { total: number; rows: Row[]; nextCursor: string | null }
/** The record of a quotation (no quotation data): what the view page needs. */
export type QuotationMeta = Row & { pdfMessage?: string; pdfSize?: number; previewMessage?: string; subject?: string };
export interface UploadFields { refNumber: string; companyName: string; projectName: string }
/** Typed in "Add quotation" only for search: subject (as typed) and topics (UPPER CASE). */
export interface UploadExtras { subject: string; topics: string[] }
/** A picture as the server describes it; the content comes from /quotations/:id/images/:imageId. */
export interface PicRef { id: string; mime: string }
/** A saved quotation as the API returns it (pictures as references). */
export type StoredQuotation = Omit<Quotation, 'items'> & { _id: string; items: (Omit<Item, 'images'> & { images: PicRef[] })[]; source: Source; pdfStatus: PdfStatus; pdfMessage?: string; revisionOf?: string; baseNo?: string };
export interface RestoreResult { found: number; restored: string[]; skipped: number; failed: { file: string; reason: string }[] }
export interface Finish { _id: string; name: string }
export interface Material { _id: string; name: string; grade?: string; workTitle?: string; unit?: string }
export const api = {
  login: async (username: string, password: string): Promise<Who> => { const r = await req<{ token: string } & Who>('POST', '/login', { username, password }); const who = { username: r.username, role: r.role }; session.save(r.token, who); return who; },
  me: () => req<Who>('GET', '/me'),
  materials: () => req<Material[]>('GET', '/materials'),
  addMaterial: (m: { name: string; grade: string; workTitle: string; unit: string }) => req<Material>('POST', '/materials', m),
  removeMaterial: (id: string) => req<{ ok: boolean }>('DELETE', `/materials/${id}`),
  finishes: () => req<Finish[]>('GET', '/finishes'),
  addFinish: (name: string) => req<Finish>('POST', '/finishes', { name }),
  removeFinish: (id: string) => req<{ ok: boolean }>('DELETE', `/finishes/${id}`),
  settings: () => req<Settings>('GET', '/settings'),
  saveSettings: (s: Settings) => req<Settings>('PUT', '/settings', s),
  /** One page: newest first, or with q in quotation-number order. Pass nextCursor for the following page. */
  list: (q = '', limit = 50, cursor = '') => req<ListPage>('GET', `/quotations?limit=${limit}&q=${encodeURIComponent(q)}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`),
  /** The record only (from the database). */
  get: (id: string) => req<QuotationMeta>('GET', `/quotations/${id}`),
  /** The whole quotation (from its JSON copy in Google Drive), pictures as references. */
  data: (id: string) => req<StoredQuotation>('GET', `/quotations/${id}/data`),
  /** The quotation with every picture loaded as a data URL (for the edit form and the PDF). */
  load: async (id: string): Promise<Quotation & { _id: string }> => {
    const s = await api.data(id);
    const items = await Promise.all(s.items.map(async (it) => ({ ...it, images: await Promise.all(it.images.map(async (p) => {
      try { return await toDataUrl(await blob(`/quotations/${id}/images/${encodeURIComponent(p.id)}`)); }
      catch (e: any) { throw new Error(`A picture of quotation ${s.refNumber} could not be loaded: ${e.message}`); }
    })) } as Item)));
    return { ...s, items };
  },
  create: (q: unknown) => req<StoredQuotation>('POST', '/quotations', q),
  /** Saves an edited quotation as a NEW revision (<base>_<n>); the original is not changed. */
  saveRevision: (id: string, q: unknown) => req<StoredQuotation>('PUT', `/quotations/${id}`, q),
  nextRevision: (id: string) => req<{ baseNo: string; refNumber: string }>('GET', `/quotations/${id}/next-revision`),
  uploadPdf: (id: string, pdf: Blob, fileName: string) => { const fd = new FormData(); fd.append('pdf', pdf, fileName); return req<{ pdfStatus: PdfStatus }>('PUT', `/quotations/${id}/pdf`, fd); },
  /** The PDF stored in Google Drive. */
  pdf: (id: string) => blob(`/quotations/${id}/pdf`),
  /** "Add quotation": an existing PDF, Word, PowerPoint or Excel file with its number, company and project. */
  addUploaded: (file: File, f: UploadFields, x: UploadExtras = { subject: '', topics: [] }) => { const fd = new FormData(); fd.append('refNumber', f.refNumber); fd.append('companyName', f.companyName); fd.append('projectName', f.projectName); fd.append('subject', x.subject); fd.append('topics', JSON.stringify(x.topics)); fd.append('file', file, file.name); return req<QuotationMeta>('POST', '/quotations/upload', fd); },
  /** Admin: makes the missing PDF preview of an added Word / PowerPoint / Excel file (fails with the reason). */
  createPreview: (id: string) => req<QuotationMeta>('POST', `/quotations/${id}/preview`),
  /** An added file (any kind), the original, as a download. */
  file: (id: string, fallback = 'quotation') => download(`/quotations/${id}/file`, fallback),
  restoreFromDrive: () => req<RestoreResult>('POST', '/quotations/restore-from-drive'),
  remove: (id: string) => req<{ ok: boolean }>('DELETE', `/quotations/${id}`),
};
