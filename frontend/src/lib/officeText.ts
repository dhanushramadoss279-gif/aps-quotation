// Reads the text of a Word (.docx) or PowerPoint (.pptx) file in the browser (nothing is sent anywhere for this) and
// suggests the quotation number, company, project, subject and item titles with the same rules as for PDFs (pdfFields.ts).
// A .docx/.pptx is a ZIP of XML files: only the few XML parts with the text are unpacked (fflate), each at most 5 MB
// unpacked, and scanned with a small tag scanner (no DOM, nothing is loaded from outside, no scripts run).
// Old binary files (.doc, .ppt, .xls) and Excel files are not read: their fields stay empty for the user to type.
import { unzipSync, strFromU8 } from 'fflate';
import { buildLines, extrasFromLines, fieldsFromLines, type Line, type PdfExtras, type PdfFields, type TextPiece } from './pdfFields';

export const OFFICE_MAX = 10 * 1024 * 1024;
const PART_MAX = 5 * 1024 * 1024; // unpacked size of one XML part
const TOTAL_MAX = 20 * 1024 * 1024; // unpacked size of all parts read together
const COLUMN_STEP = 100; // x distance between table columns: wider than the column slack of pdfFields (40)

/** The wanted XML parts of a ZIP as text. Parts that are too large when unpacked are skipped. */
function readParts(data: Uint8Array, want: (name: string) => boolean): Map<string, string> {
  let total = 0;
  const files = unzipSync(data, { filter: (f) => {
    if (!want(f.name) || f.originalSize > PART_MAX || total + f.originalSize > TOTAL_MAX) return false;
    total += f.originalSize; return true;
  } });
  return new Map(Object.entries(files).map(([name, bytes]) => [name, strFromU8(bytes)]));
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (t: string) => t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return ENTITY[e.toLowerCase()] ?? m;
});
type Tok = { tag: string; close: boolean; self: boolean; attrs: string } | { text: string };
/** Tags and text of an XML document, in order (declarations and comments skipped). */
function* tokens(xml: string): Generator<Tok> {
  const re = /<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<!(?:[^>])*>|<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[1] !== undefined) yield { text: m[1] };
    else if (m[3]) yield { tag: m[3], close: m[2] === '/', self: m[5] === '/', attrs: m[4] };
    else if (m[6] !== undefined) yield { text: decode(m[6]) };
  }
}
const attr = (attrs: string, name: string) => { const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(attrs); return m ? m[1] : ''; };
const clean = (t: string) => t.replace(/\s+/g, ' ').trim();

// ---------- Word
/**
 * Lines of a Word XML part (document, header): a paragraph is a line; in a table, the k-th paragraph of every cell of
 * a row forms one line, each cell a segment in its own column, so "To," and the text below it stay in one column.
 * A manual line break inside a paragraph starts a new line.
 */
export function docxLines(xml: string, startY = 0): Line[] {
  const out: Line[] = []; let y = startY;
  type Para = { text: string; bold: boolean };
  const push = (segments: { x: number; text: string; bold?: boolean }[]) => {
    const segs = segments.map((s) => ({ x: s.x, text: clean(s.text), bold: !!s.bold })).filter((s) => s.text);
    if (segs.length) out.push({ page: 1, y: y--, segments: segs, text: segs.map((s) => s.text).join('  ') });
  };
  type Table = { rows: Para[][][] }; // rows -> cells -> paragraphs
  // A paragraph is bold when every run with text is bold (<w:b/> in the run's properties, not w:val="0"/"false").
  const tables: Table[] = []; const paras: Para[] = []; let inText = false; let skip = 0; let inPPr = 0; let runBold = false; let inRun = false;
  const cell = () => { const t = tables[tables.length - 1]; const row = t?.rows[t.rows.length - 1]; return row?.[row.length - 1]; };
  const emitParagraph = (para: Para) => {
    const parts = para.text.split('\n').map((text) => ({ text, bold: para.bold }));
    const c = cell();
    if (c) c.push(...parts); else for (const p of parts) push([{ x: 0, text: p.text, bold: p.bold }]);
  };
  const last = () => paras[paras.length - 1];
  for (const t of tokens(xml)) {
    if ('text' in t) {
      if (inText && !skip && paras.length) { const p = last(); if (t.text.trim()) p.bold = p.bold && runBold; p.text += t.text; }
      continue;
    }
    const { tag, close, self, attrs } = t;
    if (tag === 'mc:Fallback') { if (!self) skip += close ? -1 : 1; continue; } // the same content again, for old Word versions
    if (skip) continue;
    switch (tag) {
      case 'w:t': inText = !close && !self; break;
      case 'w:p': if (self) break; if (!close) paras.push({ text: '', bold: true }); else if (paras.length) { const p = paras.pop()!; emitParagraph({ text: p.text, bold: p.bold && !!p.text.trim() }); } break;
      case 'w:pPr': if (!self) inPPr += close ? -1 : 1; break; // the paragraph mark's own formatting: not the text's
      case 'w:r': if (!self) { inRun = !close; runBold = false; } break;
      case 'w:b': if (inRun && !inPPr && !close) runBold = !/\bw:val\s*=\s*"(0|false|off)"/i.test(attrs); break;
      case 'w:br': case 'w:cr': if (paras.length) last().text += '\n'; break;
      case 'w:tab': if (paras.length && !close) last().text += ' '; break;
      case 'w:tbl':
        if (self) break;
        if (!close) tables.push({ rows: [] });
        else {
          const tbl = tables.pop()!;
          const lines = tbl.rows.flatMap((row) => Array.from({ length: Math.max(0, ...row.map((c) => c.length)) }, (_, k) => row.map((c, ci) => ({ x: ci * COLUMN_STEP, text: c[k]?.text ?? '', bold: c[k]?.bold }))));
          const parent = cell();
          if (parent) parent.push(...lines.map((l) => ({ text: l.map((s) => s.text).join(' '), bold: false }))); // a table inside a table cell: its text goes into the cell
          else lines.forEach(push);
        }
        break;
      case 'w:tr': if (!close && !self && tables.length) tables[tables.length - 1].rows.push([]); break;
      case 'w:tc': { const t2 = tables[tables.length - 1]; if (!close && !self && t2?.rows.length) t2.rows[t2.rows.length - 1].push([]); break; }
    }
  }
  return out;
}

/** Lines of a .docx: headers first (the number may be there), then the document. */
export function linesFromDocx(data: Uint8Array): Line[] {
  const parts = readParts(data, (n) => n === 'word/document.xml' || /^word\/header\d*\.xml$/.test(n));
  const headers = [...parts.keys()].filter((n) => n.startsWith('word/header')).sort();
  const lines: Line[] = [];
  for (const name of [...headers, 'word/document.xml']) { const xml = parts.get(name); if (xml) lines.push(...docxLines(xml, -lines.length)); }
  return lines;
}

// ---------- PowerPoint
const EMU_PER_PT = 12700; const LINE_PT = 14;
const CELL_W = 70; // a table cell's text is never wider than its column here, so neighbouring cells stay separate segments
/**
 * Text pieces of one slide with their positions: every paragraph of a text box at the box's position, one line below the
 * other; table cells side by side. buildLines then forms the lines and columns as for a PDF.
 */
export function slidePieces(xml: string): TextPiece[] {
  const pieces: TextPiece[] = [];
  type Shape = { x: number; y: number; hasOff: boolean; line: number; row: number; col: number; rowMax: number; cellLine: number; inTable: boolean };
  // A paragraph is bold when every run with text is bold (b="1" on the run's a:rPr).
  const shapes: Shape[] = []; let para: string | null = null; let inText = false; let paraBold = true; let runBold = false;
  const add = (text: string, bold: boolean) => {
    const sh = shapes[shapes.length - 1]; if (!sh) return;
    for (const part of text.split('\n')) {
      const str = clean(part);
      const line = sh.inTable ? sh.row + sh.cellLine++ : sh.line++;
      if (str) pieces.push({ str, x: (sh.x / EMU_PER_PT) + (sh.inTable ? sh.col * COLUMN_STEP : 0), y: -(sh.y / EMU_PER_PT + line * LINE_PT), w: sh.inTable ? Math.min(str.length * 4, CELL_W) : str.length * 4, h: 12, bold });
    }
    if (sh.inTable) sh.rowMax = Math.max(sh.rowMax, sh.cellLine);
  };
  for (const t of tokens(xml)) {
    if ('text' in t) { if (inText && para !== null) { if (t.text.trim()) paraBold = paraBold && runBold; para += t.text; } continue; }
    const { tag, close, self, attrs } = t;
    const sh = shapes[shapes.length - 1];
    switch (tag) {
      case 'p:sp': case 'p:graphicFrame':
        if (self) break;
        if (!close) shapes.push({ x: 0, y: 0, hasOff: false, line: 0, row: 0, col: -1, rowMax: 0, cellLine: 0, inTable: false }); else shapes.pop();
        break;
      case 'a:off': if (sh && !sh.hasOff) { sh.x = Number(attr(attrs, 'x')) || 0; sh.y = Number(attr(attrs, 'y')) || 0; sh.hasOff = true; } break;
      case 'a:tbl': if (sh && !self) sh.inTable = !close; break;
      case 'a:tr': if (sh && !self) { if (!close) { sh.col = -1; sh.rowMax = 0; } else sh.row += Math.max(1, sh.rowMax); } break;
      case 'a:tc': if (sh && !close && !self) { sh.col++; sh.cellLine = 0; } break;
      case 'a:t': inText = !close && !self; break;
      case 'a:r': if (!self && !close) runBold = false; break;
      case 'a:rPr': if (!close) runBold = /\bb\s*=\s*"(1|true)"/.test(attrs); break;
      case 'a:p': if (self) break; if (!close) { para = ''; paraBold = true; } else { if (para !== null) add(para, paraBold && !!para.trim()); para = null; } break;
      case 'a:br': if (para !== null) para += '\n'; break;
    }
  }
  return pieces;
}

/** Lines of the first slides of a .pptx (the number, customer and project are at the start; item titles may follow). */
export function linesFromPptx(data: Uint8Array, maxSlides = 8): Line[] {
  const parts = readParts(data, (n) => { const m = /^ppt\/slides\/slide(\d+)\.xml$/.exec(n); return !!m && Number(m[1]) <= maxSlides; });
  const slides = [...parts.keys()].sort((a, b) => Number(/\d+/.exec(a.slice(16))![0]) - Number(/\d+/.exec(b.slice(16))![0]));
  return slides.flatMap((name, i) => buildLines(slidePieces(parts.get(name)!), i + 1));
}

export type OfficeKind = 'docx' | 'pptx';
/** Suggestions from a chosen .docx or .pptx. hasText is false when no text was found. */
export function fieldsFromOffice(kind: OfficeKind, data: Uint8Array): { fields: PdfFields; extras: PdfExtras; hasText: boolean } {
  const lines = kind === 'docx' ? linesFromDocx(data) : linesFromPptx(data);
  return { fields: fieldsFromLines(lines), extras: extrasFromLines(lines), hasText: lines.some((l) => l.text.trim()) };
}
export async function readOfficeFields(file: File, kind: OfficeKind) {
  if (file.size > OFFICE_MAX) throw new Error('The file is too large (max 10 MB).');
  return fieldsFromOffice(kind, new Uint8Array(await file.arrayBuffer()));
}
