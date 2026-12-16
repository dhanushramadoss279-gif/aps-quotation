// Reads the text of a PDF chosen on this computer, in the browser only (the file is not sent anywhere for this),
// and suggests the quotation number, company and project with the rules in pdfFields.ts.
// pdf.js is loaded only when this runs; its worker is a file of this app's own build (no CDN).
import { buildLines, extrasFromLines, fieldsFromLines, type Line, type PdfExtras, type PdfFields, type TextPiece } from './pdfFields';

export const PDF_MAX = 10 * 1024 * 1024;
export const PDF_PAGES = 8; // pages read for the fields, subject and item titles
const BOLD = /bold|black|heavy|semibold|demi/i;
type PdfJs = typeof import('pdfjs-dist');

/**
 * The lines of the first pages (the header with Ref.No, To and PROJECT ADDRESS is on page 1; item titles can be on any).
 * With fonts, each piece also says whether its font is bold (the font's name, e.g. "Calibri,Bold"); for that pdf.js
 * parses the page in its worker, so a large file does not freeze the page.
 */
export async function linesFromPdf(pdfjs: PdfJs, data: Uint8Array, maxPages = 2, fonts = false): Promise<Line[]> {
  // Only the text is read: no fonts are drawn, so pdf.js warnings about missing font files are not shown.
  const task = pdfjs.getDocument({ data, disableFontFace: true, fontExtraProperties: fonts, stopAtErrors: false, verbosity: pdfjs.VerbosityLevel.ERRORS });
  try {
    const doc = await task.promise;
    const lines: Line[] = [];
    for (let p = 1; p <= Math.min(maxPages, doc.numPages); p++) {
      const page = await doc.getPage(p);
      if (fonts) await page.getOperatorList(); // loads the page's fonts with their names
      const content = await page.getTextContent();
      const bold = new Map<string, boolean>();
      const isBold = (name: string) => {
        if (!fonts) return false;
        if (!bold.has(name)) {
          let b = false;
          try { if (page.commonObjs.has(name)) { const f = page.commonObjs.get(name) as { name?: string; bold?: boolean; black?: boolean }; b = !!(f.bold || f.black || BOLD.test(f.name ?? '')); } } catch { /* unknown font: not bold */ }
          bold.set(name, b);
        }
        return bold.get(name)!;
      };
      const pieces: TextPiece[] = [];
      for (const it of content.items) {
        if (!('str' in it) || !it.str) continue;
        pieces.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height || Math.abs(it.transform[3]), bold: isBold(it.fontName) });
      }
      lines.push(...buildLines(pieces, p));
    }
    return lines;
  } finally { await task.destroy(); }
}

/** Suggestions from a chosen PDF. hasText is false for a scanned PDF (only pictures, no text). */
export async function readPdfFields(file: File): Promise<{ fields: PdfFields; extras: PdfExtras; hasText: boolean }> {
  if (file.size > PDF_MAX) throw new Error('The PDF is too large (max 10 MB).');
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const lines = await linesFromPdf(pdfjs, new Uint8Array(await file.arrayBuffer()), PDF_PAGES, true);
  return { fields: fieldsFromLines(lines), extras: extrasFromLines(lines), hasText: lines.some((l) => l.text.trim()) };
}
