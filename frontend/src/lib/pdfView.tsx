import { useEffect, useMemo, useState } from 'react';
import { buildQuotationPdf, recompute } from './pdf';
import type { Quotation } from './types';

export function makePdf(q: Quotation) { return buildQuotationPdf(recompute(q)); }
export const pdfFileName = (q: Quotation) => `${q.refNumber.replace(/[^A-Za-z0-9._-]+/g, '-') || 'quotation'}.pdf`;
export function downloadPdf(q: Quotation) { makePdf(q).save(pdfFileName(q)); }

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
