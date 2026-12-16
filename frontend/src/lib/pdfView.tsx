import { useEffect, useMemo, useState } from 'react';
import { buildQuotationPdf, recompute } from './pdf';
import type { Quotation } from './types';
import { api, type Row } from '../api';

export function makePdf(q: Quotation) { return buildQuotationPdf(recompute(q)); }
export const pdfFileName = (q: Pick<Quotation, 'refNumber'>) => `${q.refNumber.replace(/[^A-Za-z0-9._-]+/g, '-') || 'quotation'}.pdf`;
export function downloadPdf(q: Quotation) { makePdf(q).save(pdfFileName(q)); }
export const pdfBlob = (q: Quotation) => new Blob([makePdf(q).output('arraybuffer')], { type: 'application/pdf' });
/** Builds the PDF with the existing jsPDF code and stores it (with the JSON copy) in Google Drive. Throws on failure. */
export async function uploadPdfToDrive(id: string, q: Quotation, blob = pdfBlob(q)) { await api.uploadPdf(id, blob, `Q-${pdfFileName(q)}`); }
/** Saves a blob as a file. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
/** true for an added Word, PowerPoint or Excel file (shown through its PDF preview when it has one). */
export const isOfficeFile = (row: Pick<Row, 'source' | 'fileType'>) => row.source === 'upload' && !!row.fileType && row.fileType !== 'pdf';
/** true for an added Word, PowerPoint or Excel file without a PDF preview: only the original can be downloaded. */
export const isDownloadOnly = (row: Pick<Row, 'source' | 'fileType' | 'preview'>) => isOfficeFile(row) && row.preview !== 'ok';
/** Downloads an added file under its own name (Q-<no>.docx ...). */
export async function downloadFile(row: Pick<Row, '_id' | 'refNumber'>) { const f = await api.file(row._id, row.refNumber); saveBlob(f.blob, f.name); }
/** The in-app viewer page of a quotation (all kinds: built PDF, added PDF, Word/PowerPoint/Excel preview). */
export const viewerPath = (id: string) => `/quotations/${id}/view`;
/**
 * The PDF of a quotation for the viewer, fetched with the login token: the copy in Google Drive (for an added
 * Word/PowerPoint/Excel file: its PDF preview); for a quotation made in the app without a usable Drive copy, one built
 * from the saved data (note says so). An added file exists only in Drive, so there is nothing to fall back to.
 */
export async function fetchQuotationPdf(row: Pick<Row, '_id' | 'pdfStatus' | 'source'>): Promise<{ blob: Blob; note: string | null }> {
  if (row.source === 'upload') return { blob: await api.pdf(row._id), note: null };
  try { if (row.pdfStatus !== 'ok') throw new Error(''); return { blob: await api.pdf(row._id), note: null }; }
  catch (e: any) { return { blob: pdfBlob(await api.load(row._id)), note: e.message ? `Google Drive copy not available (${e.message}); showing a PDF built from the saved data.` : null }; }
}

/** The PDF built from a quotation (blob and blob URL) for a preview; rebuilt when the quotation changes. */
export function usePdfUrl(q: Quotation | null) {
  const [state, setState] = useState<{ url: string | null; blob: Blob | null; error: string | null }>({ url: null, blob: null, error: null });
  const key = useMemo(() => (q ? JSON.stringify(q) : ''), [q]);
  useEffect(() => {
    if (!q) return;
    let url: string | null = null; let cancelled = false;
    const t = setTimeout(() => {
      try { const blob = new Blob([makePdf(q).output('arraybuffer')], { type: 'application/pdf' }); url = URL.createObjectURL(blob); if (!cancelled) setState({ url, blob, error: null }); }
      catch (e: any) { if (!cancelled) setState({ url: null, blob: null, error: e?.message ?? 'Could not build the PDF.' }); }
    }, 50);
    return () => { cancelled = true; clearTimeout(t); if (url) URL.revokeObjectURL(url); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}
