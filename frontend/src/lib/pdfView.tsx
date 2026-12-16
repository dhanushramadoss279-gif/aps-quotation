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
/**
 * Opens a quotation's PDF in a new tab: the copy in Google Drive when it is there, otherwise one built from the saved data.
 * An added PDF ("upload") exists only in Drive, so there is nothing to fall back to. An added Word, PowerPoint or Excel
 * file opens as its PDF preview; without one the original is downloaded instead.
 * The tab is opened at once (inside the click) so pop-up blockers allow it, then pointed at the PDF.
 */
export async function openPdf(row: Pick<Row, '_id' | 'pdfStatus' | 'source' | 'fileType' | 'refNumber' | 'preview'>): Promise<string | null> {
  if (isDownloadOnly(row)) { await downloadFile(row); return null; }
  const w = window.open('', '_blank');
  let note: string | null = null; let blob: Blob;
  try {
    if (row.source === 'upload') blob = await api.pdf(row._id);
    else {
      try { if (row.pdfStatus !== 'ok') throw new Error(''); blob = await api.pdf(row._id); }
      catch (e: any) { if (e.message) note = `Google Drive copy not available (${e.message}); showing a PDF built from the saved data.`; blob = pdfBlob(await api.load(row._id)); }
    }
  } catch (e) { w?.close(); throw e; }
  const url = URL.createObjectURL(blob);
  if (w) w.location.href = url; else window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
  return note;
}

/** Blob URL of the PDF for the preview frame; rebuilt when the quotation changes. */
export function usePdfUrl(q: Quotation | null) {
  const [state, setState] = useState<{ url: string | null; error: string | null }>({ url: null, error: null });
  const key = useMemo(() => (q ? JSON.stringify(q) : ''), [q]);
  useEffect(() => {
    if (!q) return;
    let url: string | null = null; let cancelled = false;
    const t = setTimeout(() => {
      try { url = URL.createObjectURL(new Blob([makePdf(q).output('arraybuffer')], { type: 'application/pdf' })); if (!cancelled) setState({ url, error: null }); }
      catch (e: any) { if (!cancelled) setState({ url: null, error: e?.message ?? 'Could not build the PDF.' }); }
    }, 50);
    return () => { cancelled = true; clearTimeout(t); if (url) URL.revokeObjectURL(url); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}
