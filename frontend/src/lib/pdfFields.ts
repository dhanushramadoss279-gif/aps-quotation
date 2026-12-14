// Reads the quotation number, company name and project name out of the text of a quotation PDF.
// Pure functions (no imports) so they can be tested without a browser. The PDF itself is read by pdfText.ts.
//
// Lines are rebuilt from the text positions: pieces on the same row form one line. A quotation has two columns
// next to each other ("To," / customer on the left, "Account Details" on the right), so a line keeps its pieces as
// separate segments wherever there is a wide horizontal gap; the value under a heading is taken from the segment in
// the heading's column.

/** One piece of text with its position in PDF points (y grows upwards, as in PDF files). */
export interface TextPiece { str: string; x: number; y: number; w: number; h: number }
export interface Segment { x: number; text: string }
export interface Line { page: number; y: number; segments: Segment[]; text: string }
export interface PdfFields { refNumber: string; companyName: string; projectName: string }

const ROW_TOLERANCE = 3; // points: pieces whose baselines differ by less than this are on the same row
const COLUMN_GAP = 24; // points: a wider gap between pieces starts a new segment (another column)
const COLUMN_SLACK = 40; // points: a value counts as "under" a heading when it starts this close to the heading's x

/** Rebuilds the lines of one page, top to bottom. */
export function buildLines(pieces: TextPiece[], page = 1): Line[] {
  const items = pieces.filter((p) => p.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: TextPiece[][] = [];
  for (const p of items) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - p.y) < ROW_TOLERANCE) row.push(p); else rows.push([p]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    const segments: Segment[] = []; let end = -Infinity;
    for (const p of row) {
      const gap = p.x - end; const cur = segments[segments.length - 1];
      if (!cur || gap > COLUMN_GAP) segments.push({ x: p.x, text: p.str });
      else cur.text += (gap > Math.max(1, p.h * 0.15) && !cur.text.endsWith(' ') && !p.str.startsWith(' ') ? ' ' : '') + p.str;
      end = Math.max(end, p.x + p.w);
    }
    for (const s of segments) s.text = s.text.replace(/\s+/g, ' ').trim();
    return { page, y: row[0].y, segments, text: segments.map((s) => s.text).join('  ') };
  });
}

const REF = /\bref\s*\.?\s*no\b\s*\.?\s*[:\-]?\s*([A-Za-z0-9_\-/.]+)/i;
const TO = /^to\s*,?$/i;
const PROJECT = /^project\s+address\s*:?$/i;

/** The text of the first non-empty segment below the heading, in the heading's column. */
function valueBelow(lines: Line[], test: RegExp): string {
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].segments.find((s) => test.test(s.text));
    if (!head) continue;
    for (let j = i + 1; j < lines.length && lines[j].page === lines[i].page; j++) {
      const seg = lines[j].segments.find((s) => s.text && Math.abs(s.x - head.x) <= COLUMN_SLACK);
      if (seg) return seg.text;
    }
    return '';
  }
  return '';
}

/** Applies the rules to the rebuilt lines. A field that is not found is ''. */
export function fieldsFromLines(lines: Line[]): PdfFields {
  let refNumber = '';
  for (const l of lines) { const m = REF.exec(l.text); if (m) { refNumber = m[1].replace(/[./-]+$/, ''); break; } }
  return { refNumber: refNumber.slice(0, 40), companyName: valueBelow(lines, TO).slice(0, 200), projectName: valueBelow(lines, PROJECT).slice(0, 200) };
}
