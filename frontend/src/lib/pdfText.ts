// Reads the text of a PDF chosen on this computer, in the browser only (the file is not sent anywhere for this),
// and suggests the quotation number, company and project with the rules in pdfFields.ts.
// pdf.js is loaded only when this runs; its worker is a file of this app's own build (no CDN).
import { buildLines, fieldsFromLines, type Line, type PdfFields, type TextPiece } from './pdfFields';

export const PDF_MAX = 10 * 1024 * 1024;
type PdfJs = typeof import('pdfjs-dist');

/** The lines of the first pages (the header with Ref.No, To and PROJECT ADDRESS is on page 1). */
export async function linesFromPdf(pdfjs: PdfJs, data: Uint8Array, maxPages = 2): Promise<Line[]> {
  // Only the text is read: no fonts are drawn, so pdf.js warnings about missing font files are not shown.
  const task = pdfjs.getDocument({ data, disableFontFace: true, stopAtErrors: false, verbosity: pdfjs.VerbosityLevel.ERRORS });
  try {
    const doc = await task.promise;
    const lines: Line[] = [];
    for (let p = 1; p <= Math.min(maxPages, doc.numPages); p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      const pieces: TextPiece[] = [];
      for (const it of content.items) {
        if (!('str' in it) || !it.str) continue;
        pieces.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height || Math.abs(it.transform[3]) });
      }
      lines.push(...buildLines(pieces, p));
    }
    return lines;
  } finally { await task.destroy(); }
}

/** Suggestions from a chosen PDF. hasText is false for a scanned PDF (only pictures, no text). */
export async function readPdfFields(file: File): Promise<{ fields: PdfFields; hasText: boolean }> {
  if (file.size > PDF_MAX) throw new Error('The PDF is too large (max 10 MB).');
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const lines = await linesFromPdf(pdfjs, new Uint8Array(await file.arrayBuffer()));
  return { fields: fieldsFromLines(lines), hasText: lines.some((l) => l.text.trim()) };
}
