// Reads the quotation number, company name and project name out of the text of a quotation PDF.
// Pure functions (no imports) so they can be tested without a browser. The PDF itself is read by pdfText.ts.
//
// Lines are rebuilt from the text positions: pieces on the same row form one line. A quotation has two columns
// next to each other ("To," / customer on the left, "Account Details" on the right), so a line keeps its pieces as
// separate segments wherever there is a wide horizontal gap; the value under a heading is taken from the segment in
// the heading's column.

/** One piece of text with its position in PDF points (y grows upwards, as in PDF files). */
export interface TextPiece { str: string; x: number; y: number; w: number; h: number; bold?: boolean }
/** bold: every piece of the segment is in a bold font (false when the reader does not know the font). */
export interface Segment { x: number; text: string; bold?: boolean; parts?: { x: number; str: string; bold: boolean }[] }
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
      if (!cur || gap > COLUMN_GAP) segments.push({ x: p.x, text: p.str, bold: !!p.bold, parts: [{ x: p.x, str: p.str, bold: !!p.bold }] });
      else {
        cur.text += (gap > Math.max(1, p.h * 0.15) && !cur.text.endsWith(' ') && !p.str.startsWith(' ') ? ' ' : '') + p.str;
        cur.bold = !!cur.bold && !!p.bold; cur.parts?.push({ x: p.x, str: p.str, bold: !!p.bold });
      }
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

// ---------- Subject and topics (the item titles), for search

export interface PdfExtras { subject: string; topics: string[] }
export const TOPICS_MAX = 40;
const EXTRA_MAX = 200;
const one = (t: string) => t.replace(/\s+/g, ' ').trim();

// "SUBJECT: …", "Sub: …", "SUB.- …" (a punctuation mark after the word, so "Sub total" is not a subject).
const SUBJECT = /^(?:sub(?:ject)?\s*[:.\-–]+|subject\s+)\s*(\S.*)$/i;
const QUOTATION_FOR = /^quotation\s+for\s+\S/i;
const TABLE_HEAD = (l: Line) => l.segments.some((s) => /\bdescription\b/i.test(s.text)) && l.segments.some((s) => /^(qty|quantity)\b/i.test(s.text));

/** The subject line, without its "Subject:" label, as printed (case kept). Without a label: a "QUOTATION FOR …" line above the table. */
export function subjectFromLines(lines: Line[]): string {
  for (const l of lines) for (const s of l.segments) { const m = SUBJECT.exec(s.text); if (m) return one(m[1]).slice(0, EXTRA_MAX); }
  for (const l of lines) {
    if (TABLE_HEAD(l)) break;
    const s = l.segments.find((x) => QUOTATION_FOR.test(x.text)); if (s) return one(s.text).slice(0, EXTRA_MAX);
  }
  return '';
}

// Lines in the item rows that are never titles: the headings inside an item, table words, totals and terms.
const NOT_TITLE = /^(using\s+materials?|materials?|specifications?|notes?|note|size|description|sl\.?\s*no|qty|quantity|rate|amount|total|sub\s*total|grand\s+total|gst|cgst|sgst|igst|rupees|terms|payment|transport|as\s+per)\b/i;
const USING = /^using\s+materials?\b/i;
const TABLE_END = /^((sub\s*|grand\s+)?total\b|rupees\s+in\s+words|notes?\s*:|terms\s+and\s+conditions)/i;
const SERIAL = /^\d{1,2}\s*[.)]?$/;
const QTY_TAIL = /\s*[-–—]\s*\d+(\.\d+)?\s*(nos?|pcs|sets?|units?)\.?$/i;
const NEAR = 6; // points: a title on the serial number's row (cells are not always aligned to the same baseline)
const EDGE = 6; // points: a title starts at the left edge of the description column

/** A serial number printed close to the title ("1." + "GUTTER" in one segment) is split off into its own segment. */
function splitSerial(s: Segment, slX: number): Segment[] {
  const p = s.parts;
  if (!p || p.length < 2 || s.x > slX + 30) return [s];
  const n = p.findIndex((x) => !SERIAL.test(one(x.str)) && !/^[.)]$/.test(one(x.str)));
  if (n <= 0 || !SERIAL.test(one(p.slice(0, n).map((x) => x.str).join('')))) return [s];
  const rest = p.slice(n);
  return [{ x: s.x, text: one(p.slice(0, n).map((x) => x.str).join('')) }, { x: rest[0].x, text: one(rest.map((x) => x.str).join(' ')), bold: rest.every((x) => x.bold) }];
}

/** The text of a title as it is printed: label characters around it removed (no case change yet). */
const titleText = (t: string) => one(t.replace(QTY_TAIL, '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/[\s:;,.\-–—_]+$/, ''));
function looksLikeTitle(t: string): boolean {
  if (!t || !/\p{L}/u.test(t) || /\d/.test(t) || NOT_TITLE.test(t)) return false; // sizes and amounts ("25mm x 25 mm") are not titles
  const words = t.split(' ').length; return words <= 8 && t.length <= EXTRA_MAX;
}

/**
 * The item titles of the quotation table, in the order of the document, in capitals, without repeats (at most 40).
 * A title is a bold line at the left edge of the "Description" column, before the totals, that is either on the row of
 * an item's serial number ("1.") or directly followed (within two lines) by a "Using materials" heading. Sizes, sentences,
 * the headings inside an item and the totals and terms are left out. Nothing is found when the table header is missing
 * or the titles are not bold: the user types them.
 */
export function topicsFromLines(lines: Line[]): string[] {
  const head = lines.findIndex(TABLE_HEAD); if (head < 0) return [];
  const H = lines[head];
  const qtyX = H.segments.find((s) => /^(qty|quantity)\b/i.test(s.text))!.x;
  const slX = H.segments[0].x;
  const rows: { line: Line; desc: Segment | undefined; serial: boolean }[] = [];
  for (let i = head + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.segments.some((s) => TABLE_END.test(s.text) && s.x < qtyX)) break;
    if (TABLE_HEAD(l)) continue; // the header again on the next page
    const left = l.segments.filter((s) => s.x < qtyX - 10).flatMap((s) => splitSerial(s, slX));
    const serial = left.some((s) => SERIAL.test(s.text) && s.x <= slX + 30);
    rows.push({ line: l, serial, desc: left.find((s) => s.x > slX + 25 && !(SERIAL.test(s.text) && s.x <= slX + 30)) });
  }
  const first = rows.find((r) => r.desc); if (!first) return [];
  const edge = first.desc!.x;
  const out: string[] = [];
  rows.forEach((r, k) => {
    const d = r.desc; if (!d || !d.bold || Math.abs(d.x - edge) > EDGE) return;
    const t = titleText(d.text); if (!looksLikeTitle(t)) return;
    const onSerial = r.serial || [rows[k - 1], rows[k + 1]].some((o) => o && o.serial && o.line.page === r.line.page && Math.abs(o.line.y - r.line.y) <= NEAR);
    const next = rows.slice(k + 1, k + 3).filter((o) => o.line.page === r.line.page && o.desc).map((o) => o.desc!.text);
    if (!onSerial && !next.some((x) => USING.test(x))) return;
    const T = t.toUpperCase();
    if (!out.includes(T) && out.length < TOPICS_MAX) out.push(T);
  });
  return out;
}

/** Subject and topics from the rebuilt lines. */
export const extrasFromLines = (lines: Line[]): PdfExtras => ({ subject: subjectFromLines(lines), topics: topicsFromLines(lines) });
