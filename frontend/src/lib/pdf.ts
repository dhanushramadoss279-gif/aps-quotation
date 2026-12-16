import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { amountInWords, inr, isLumpSum, itemAmount, totals } from './money';
import { sizeLabel, type Item, type Quotation } from './types';
// Watermark: greyscale copy of the APS logo file (backend/assets/aps-logo.png, colour removed, nothing redrawn), inlined as a data URL.
import WATERMARK from '../assets/aps-logo-watermark.png?inline';

/**
 * Builds the APS Fabrication quotation PDF (A4) from a saved quotation.
 * Layout follows the three supplied reference PDFs (VA091, VA096, JA520):
 * centred logo, rule, Ref/Date, To + Account Details, SUBJECT, yellow table, GRAND TOTAL, words, Notes, signature,
 * "Page X of N PTO" labels on every page.
 * Header (logo, GST NO, rule) on the first page only; company address/email/contact footer on the last page only;
 * a light APS-logo watermark behind the content of every page.
 */
const PW = 595.28, PH = 841.89, ML = 40, MR = 40, TW = PW - ML - MR;
const COLS = [40, 255, 66, 66, TW - 40 - 255 - 66 - 66];
const YELLOW: [number, number, number] = [255, 217, 102];
const BLACK: [number, number, number] = [0, 0, 0];
// Page 1 keeps the header; later pages have no header and start higher. Content may use the page down to CONTENT_BOTTOM,
// except on the last page, where the company footer starts at FOOTER_TOP.
const BODY_TOP = 40, CONTENT_BOTTOM = PH - 44, FOOTER_TOP = PH - 82;
const DEFAULT_GST_NO = '29ANDPA0238J1ZA';
const WM_W = PW * 0.65, WM_OPACITY = 0.08; // watermark: 65% of the page width, 8% opacity
const PAD = 8, DESC_W = COLS[1] - 2 * PAD;
const FS = 8.5, LH = 11.5;
// Table head and foot row heights (their minimum heights are one point less), and the height of the short rows a tall
// item is cut into so it can continue on the next page.
const HEAD_H = 26, FOOT_H = 23, SPLIT_H = 110;

type Block = { h: number; draw: (doc: jsPDF, x: number, y: number) => void };

const ddmmyyyy = (iso: string) => { const [y, m, d] = (iso || '').slice(0, 10).split('-'); return y && m && d ? `${d}/${m}/${y}` : iso; };
const lines = (doc: jsPDF, text: string, w: number) => (text ? doc.splitTextToSize(text, w) as string[] : []);
// Qty column: the quantity with its unit ("475 kgs", "2 sets Nos"); a lump-sum item shows "Ls".
const formatQty = (it: Item) => (isLumpSum(it.unit) ? 'Ls' : [it.qty, it.unit].map((x) => (x ?? '').trim()).filter(Boolean).join(' '));
/**
 * The size lines of an item, stacked under its material line: the rows a) b) c) ... in the order typed (empty rows
 * left out). A quotation saved before the rows existed has one `size` text: printed as it is, without a label.
 */
export function sizeEntries(it: Pick<Item, 'sizes' | 'size'>): { label: string; text: string }[] {
  if (Array.isArray(it.sizes)) return it.sizes.map((v) => String(v ?? '').trim()).filter(Boolean).map((text, i) => ({ label: sizeLabel(i), text }));
  const old = typeof it.size === 'string' ? it.size.trim() : '';
  return old ? [{ label: '', text: old }] : [];
}

function underlined(doc: jsPDF, text: string, x: number, y: number) {
  doc.text(text, x, y); const w = doc.getTextWidth(text); doc.setLineWidth(0.6); doc.line(x, y + 1.6, x + w, y + 1.6);
}
function bullet(style: Item['listStyle'], i: number) { return style === 'number' ? `${i + 1}.` : style === 'alpha' ? `${String.fromCharCode(97 + (i % 26))})` : ''; }

/** Turns one quotation item into drawable blocks (lines, headings, images) so long items can split across pages. */
function describe(doc: jsPDF, it: Item): Block[] {
  const out: Block[] = [];
  const text = (t: string, o: { bold?: boolean; ul?: boolean; indent?: number; size?: number; gap?: number } = {}) => {
    const size = o.size ?? FS; doc.setFont('helvetica', o.bold ? 'bold' : 'normal'); doc.setFontSize(size);
    const indent = o.indent ?? 0;
    for (const ln of lines(doc, t, DESC_W - indent))
      out.push({ h: size * 1.35, draw: (d, x, y) => { d.setFont('helvetica', o.bold ? 'bold' : 'normal'); d.setFontSize(size); d.setTextColor(0); if (o.ul) underlined(d, ln, x + indent, y + size); else d.text(ln, x + indent, y + size); } });
  };
  const gap = (h: number) => out.push({ h, draw: () => {} });

  if (it.workTitle.trim()) { text(it.workTitle.trim().toUpperCase(), { bold: true, ul: true, size: 9 }); gap(5); } // titles are always in capitals

  const attrs = [['Grade', it.grade], ['Thickness', it.thickness], ['Finish', it.finish]].filter(([, v]) => (v ?? '').trim()).map(([k, v]) => `${k}: ${v.trim()}`);
  const matLine = it.materialName.trim() ? it.materialName.trim() + (attrs.length ? ` (${attrs.join(', ')})` : '') : attrs.join(', ');
  const sizes = sizeEntries(it);
  // The first entry is the material line with its sizes stacked below it; then one entry per description line.
  const entries = [{ text: matLine, sizes }, ...it.description.split('\n').map((l) => ({ text: l.trim(), sizes: [] as typeof sizes }))].filter((e) => e.text || e.sizes.length);
  if (entries.length) {
    if (it.materialsHeading) { text('Using Materials:', { bold: true, ul: true }); gap(3); }
    // A group of lines kept together (one block, never split across pages): each line has its pieces of text at
    // their x positions; the bullet, if any, goes on the first line.
    const LINE = FS * 1.4;
    const group = (b: string, rows: [string, number][][]) => out.push({ h: rows.length * LINE, draw: (d, x, y) => {
      d.setFont('helvetica', 'normal'); d.setFontSize(FS); d.setTextColor(0);
      if (b) d.text(b, x + 6, y + FS);
      rows.forEach((pieces, k) => { for (const [t, px] of pieces) d.text(t, x + px, y + FS + k * LINE); });
    } });
    entries.forEach((e, i) => {
      let b = bullet(it.listStyle, i); // drawn once, on the first line of the entry
      const take = () => { const v = b; b = ''; return v; };
      const tx = 6 + (b ? 16 : 0); // where the text starts (after the bullet)
      doc.setFont('helvetica', 'normal'); doc.setFontSize(FS);
      for (const ln of lines(doc, e.text, DESC_W - tx)) group(take(), [[[ln, tx]]]);
      if (!e.sizes.length) return;
      // "Size:" and then the rows one under the other (a) 10X10 / b) 50x50 ...), each on its own line(s). The labels
      // share one column and the texts start in the next; a long row wraps under its own text, clear of the label.
      const head = 'Size:'; const headW = doc.getTextWidth(head + ' ');
      const labW = Math.max(0, ...e.sizes.map((r) => (r.label ? doc.getTextWidth(r.label + ' ') : 0)));
      e.sizes.forEach((r, ri) => {
        const textX = tx + headW + labW;
        // one size row = one block: its wrapped lines stay together on one page
        group(take(), lines(doc, r.text, DESC_W - textX).map((ln, k) => {
          const pieces: [string, number][] = [];
          if (ri === 0 && k === 0) pieces.push([head, tx]);
          if (k === 0 && r.label) pieces.push([r.label, tx + headW]);
          pieces.push([ln, textX]);
          return pieces;
        }));
      });
    });
  }

  if (it.images.length) {
    gap(4);
    const props = it.images.map((src) => { try { return doc.getImageProperties(src); } catch { return null; } });
    const ok = it.images.map((src, i) => ({ src, p: props[i] })).filter((o) => o.p) as { src: string; p: { width: number; height: number } }[];
    if (ok.length) {
      let H = 100; const GAPX = 6;
      const total = (h: number) => ok.reduce((t, o) => t + (o.p.width / o.p.height) * h, 0) + GAPX * (ok.length - 1);
      if (total(H) > DESC_W) H = (H * (DESC_W - GAPX * (ok.length - 1))) / total(H) * 1 || H;
      if (total(H) > DESC_W) H = H * (DESC_W / total(H));
      out.push({ h: H + 4, draw: (d, x, y) => { let cx = x; for (const o of ok) { const w = (o.p.width / o.p.height) * H; try { d.addImage(o.src, cx, y, w, H, undefined, 'FAST'); } catch { /* skip bad image */ } cx += w + GAPX; } } });
    }
    gap(2);
  }

  if (it.specification.trim()) {
    gap(5); if (it.specHeading) text('Specification:', { bold: true, ul: true }); text(it.specification.trim());
  }
  return out;
}

/** Packs blocks into table rows so that no single row is taller than a page. */
function pack(blocks: Block[], max: number): Block[][] {
  const rows: Block[][] = [[]]; let h = 0;
  for (const b of blocks) { if (h + b.h > max && rows[rows.length - 1].length) { rows.push([]); h = 0; } rows[rows.length - 1].push(b); h += b.h; }
  return rows;
}

/**
 * Builds the PDF. The blocks after the table (words, notes, signature) must not run into the footer of the last page:
 * if one does, the layout is made again with a page break before that block, until nothing overlaps.
 */
export function buildQuotationPdf(q: Quotation): jsPDF {
  const breaks = new Set<number>();
  for (let pass = 0; pass < 25; pass++) {
    const r = render(q, breaks);
    if (r.overflow === null || breaks.has(r.overflow)) return r.doc;
    breaks.add(r.overflow);
  }
  return render(q, breaks).doc;
}

function render(q: Quotation, breaks: Set<number>): { doc: jsPDF; overflow: number | null } {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const co = q.company;
  // ---------- watermark first on every page (behind everything); the image is embedded once (alias) and reused
  let wm: { w: number; h: number } | null = null;
  try { const p = doc.getImageProperties(WATERMARK); wm = { w: WM_W, h: (WM_W * p.height) / p.width }; } catch { wm = null; }
  const watermark = () => {
    if (!wm) return;
    doc.saveGraphicsState();
    doc.setGState(new (doc as any).GState({ opacity: WM_OPACITY, 'stroke-opacity': WM_OPACITY }));
    doc.addImage(WATERMARK, 'PNG', (PW - wm.w) / 2, (PH - wm.h) / 2, wm.w, wm.h, 'aps-watermark', 'FAST');
    doc.restoreGraphicsState();
  };
  watermark();
  (doc as any).internal.events.subscribe('addPage', watermark);
  doc.setProperties({ title: `Quotation ${q.refNumber}`, author: co.name });
  const logoBox = () => {
    if (!co.logo) return;
    try {
      const p = doc.getImageProperties(co.logo); const boxW = 112, boxH = 70;
      const s = Math.min(boxW / p.width, boxH / p.height); const w = p.width * s, h = p.height * s;
      doc.addImage(co.logo, (PW - w) / 2, 16, w, h, undefined, 'FAST');
    } catch { /* ignore a broken logo */ }
  };

  // ---------- first page header (logo, GST NO at the left just above the rule, rule)
  logoBox();
  const gstNo = (co.gstNo ?? DEFAULT_GST_NO).trim();
  if (gstNo) doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(0).text(`GST NO : ${gstNo}`, ML + 4, 88);
  doc.setDrawColor(0); doc.setLineWidth(0.9); doc.line(ML + 4, 94, PW - MR - 14, 94);
  let y = 112;
  doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(0);
  doc.text(`Ref.No: ${q.refNumber}`, ML + 12, y);
  doc.setFont('helvetica', 'normal').text(`Date: ${ddmmyyyy(q.date)}`, 422, y);

  const leftX = ML + 12; let ly = y + 16;
  doc.setFont('helvetica', 'bold').setFontSize(9).text('To,', leftX, ly); ly += 13;
  doc.setFontSize(9.5);
  for (const ln of lines(doc, q.customer.name, 340)) { doc.text(ln, leftX, ly); ly += 12.5; }
  doc.setFontSize(9);
  for (const ln of lines(doc, q.customer.address, 340)) { doc.text(ln, leftX, ly); ly += 12.5; }
  if (q.customer.mobile.trim()) { doc.text(`Mobile: ${q.customer.mobile.trim()}`, leftX, ly); ly += 12.5; }

  // account details (right)
  let ay = y + 28; const ax = 422;
  doc.setFont('times', 'bold').setFontSize(9.5); underlined(doc, 'Account Details', ax + 6, ay); ay += 15;
  doc.setFont('helvetica', 'normal').setFontSize(8.3);
  const acc = [co.bankName && `Name:- ${co.bankName}`, co.accountNo && `Account No: -${co.accountNo}`, co.ifsc && `IFSC Code:- ${co.ifsc}`, co.branch && `Branch: - ${co.branch}`].filter(Boolean) as string[];
  for (const l of acc) { doc.text(l, ax, ay); ay += 13; }

  let hy = Math.max(ly, ay) + 4;
  if (q.projectAddress.trim() || q.projectName.trim()) {
    hy += 6; doc.setFont('helvetica', 'bold').setFontSize(9); underlined(doc, 'PROJECT ADDRESS', leftX, hy); hy += 13;
    if (q.projectName.trim()) for (const ln of lines(doc, q.projectName.trim(), 340)) { doc.text(ln, leftX, hy); hy += 12.5; }
    for (const ln of lines(doc, q.projectAddress, 340)) { doc.text(ln, leftX, hy); hy += 12.5; }
  }
  hy += 14;
  doc.setFont('times', 'bold').setFontSize(9.5);
  const subj = ' ' + (q.subject || 'QUOTATION FOR FABRICATION WORK'); const lab = 'SUBJECT:';
  const sw = doc.getTextWidth(lab) + doc.getTextWidth(subj); const sx = Math.max(ML, (PW - sw) / 2);
  underlined(doc, lab, sx, hy); doc.text(subj, sx + doc.getTextWidth(lab), hy);
  const tableStart = hy + 16;

  // ---------- table
  // Each body row: the description blocks it draws and its top padding (where the first block starts).
  const rowsBlocks = new Map<number, { blocks: Block[]; top: number }>();
  const body: any[] = [];
  const cellBase = { halign: 'center' as const, valign: 'top' as const, font: 'helvetica', fontStyle: 'bold' as const, fontSize: 9, textColor: 0, cellPadding: { top: PAD, bottom: PAD, left: 2, right: 2 } };
  const gstOn = Number(q.gstPercent || 0) > 0;
  // The tallest row the table can place on a page without cutting it: autotable counts the page minus the margins, the
  // head row and the foot rows (GRAND TOTAL, and SUBTOTAL + GST when GST is on). A few points are kept spare.
  const maxRow = CONTENT_BOTTOM - BODY_TOP - HEAD_H - (gstOn ? 3 : 1) * FOOT_H - 4;
  const height = (bl: Block[]) => bl.reduce((t, b) => t + b.h, 0);
  q.items.forEach((it, i) => {
    const blocks = describe(doc, it);
    // An item that fits on a page is one row, moved whole to the next page when it does not fit (as always).
    // A taller item (many size rows, long descriptions) is cut into short rows with no padding between them, so it
    // looks the same and simply continues on the next page; the table never has to cut a row itself.
    const chunks = height(blocks) + 2 * PAD <= maxRow ? [blocks] : pack(blocks, SPLIT_H);
    const ls = isLumpSum(it.unit);
    chunks.forEach((chunk, k) => {
      const first = k === 0, last = k === chunks.length - 1;
      const pad = { top: first ? PAD : 0, bottom: last ? PAD : 0, left: 2, right: 2 };
      const st = { ...cellBase, cellPadding: pad };
      rowsBlocks.set(body.length, { blocks: chunk, top: pad.top });
      body.push([
        { content: first ? `${i + 1}.` : '', styles: st },
        { content: '', styles: { ...st, minCellHeight: height(chunk) + pad.top + pad.bottom } },
        { content: first ? formatQty(it) : '', styles: st },
        { content: first && !ls ? it.rate : '', styles: st },
        { content: first ? it.amount : '', styles: st },
      ]);
    });
  });
  // filler so short quotations still look like the printed form
  const usedH = q.items.length * 2 * PAD + [...rowsBlocks.values()].reduce((t, r) => t + height(r.blocks), 0);
  body.push([{ content: '', styles: { minCellHeight: Math.max(24, 330 - usedH) } }, '', '', '', '']);

  const foot: any[] = [];
  const totalStyle = { halign: 'center' as const, valign: 'middle' as const, fontStyle: 'bold' as const, font: 'helvetica', fontSize: 9.5, fillColor: false as const, textColor: 0, lineWidth: 0.7, lineColor: BLACK, minCellHeight: FOOT_H - 1 };
  if (gstOn) {
    foot.push([{ content: 'SUBTOTAL', colSpan: 4, styles: totalStyle }, { content: inr(q.subtotal), styles: totalStyle }]);
    foot.push([{ content: `GST @ ${Number(q.gstPercent)}%`, colSpan: 4, styles: totalStyle }, { content: inr(q.gstAmount), styles: totalStyle }]);
  }
  foot.push([{ content: 'GRAND TOTAL', colSpan: 4, styles: totalStyle }, { content: inr(q.grandTotal), styles: totalStyle }]);

  const bottoms = new Map<number, number>();
  autoTable(doc, {
    startY: tableStart, margin: { left: ML, right: MR, top: BODY_TOP, bottom: PH - CONTENT_BOTTOM }, tableWidth: TW,
    head: [['Sl. No', 'Description of the works', 'Qty', 'Rate', 'Amount']],
    body, foot, showHead: 'firstPage', showFoot: 'lastPage',
    theme: 'plain', rowPageBreak: 'avoid',
    styles: { font: 'helvetica', fontSize: 9, textColor: 0, lineColor: BLACK, lineWidth: 0, overflow: 'linebreak' },
    headStyles: { fillColor: YELLOW, textColor: 0, fontStyle: 'bold', fontSize: 10, halign: 'center', valign: 'middle', lineWidth: 0.7, lineColor: BLACK, minCellHeight: HEAD_H - 1 },
    columnStyles: { 0: { cellWidth: COLS[0] }, 1: { cellWidth: COLS[1] }, 2: { cellWidth: COLS[2] }, 3: { cellWidth: COLS[3] }, 4: { cellWidth: COLS[4] } },
    didParseCell: (d) => { if (d.section === 'body') d.cell.styles.lineWidth = { left: 0.7, right: 0.7, top: 0, bottom: 0 } as any; },
    didDrawCell: (d) => {
      if (d.section === 'body') { const pg = (doc as any).getCurrentPageInfo().pageNumber; bottoms.set(pg, Math.max(bottoms.get(pg) ?? 0, d.cell.y + d.cell.height)); }
      if (d.section !== 'body' || d.column.index !== 1) return;
      const r = rowsBlocks.get(d.row.index); if (!r) return;
      let yy = d.cell.y + r.top; for (const b of r.blocks) { b.draw(doc, d.cell.x + PAD, yy); yy += b.h; }
    },
  });

  // close the table at the bottom of every page that carries body rows (rows have no horizontal rules)
  // (autotable draws the foot's own borders, which close the table on its last page)
  const lastTable = (doc as any).lastAutoTable;
  const lastPage = doc.getNumberOfPages();
  bottoms.forEach((by, pg) => { doc.setPage(pg); doc.setDrawColor(0).setLineWidth(0.7).line(ML, by, ML + TW, by); });
  doc.setPage(lastPage);
  let cursor: number = lastTable.finalY;

  // Blocks after the table. Each block gets a number; a number in `breaks` starts a new page first.
  const placed: { k: number; page: number; bottom: number }[] = []; let k = 0;
  const block = (need: number, draw: () => void) => {
    const id = k++;
    if (breaks.has(id) || cursor + need > CONTENT_BOTTOM) { doc.addPage(); cursor = BODY_TOP; }
    draw();
    placed.push({ k: id, page: doc.getNumberOfPages(), bottom: cursor });
  };

  // ---------- words, notes, signature
  doc.setFont('helvetica', 'bold').setFontSize(9.5);
  const words = lines(doc, `Rupees in words: ${amountInWords(q.grandTotal)}`, TW);
  block(Math.max(30, 14 + words.length * 12.5), () => {
    doc.setFont('helvetica', 'bold').setFontSize(9.5).setTextColor(0);
    cursor += 14;
    for (const ln of words) { doc.text(ln, ML + 2, cursor); cursor += 12.5; }
  });

  const noteLines = q.notes.split('\n').map((l) => l.trim()).filter(Boolean);
  if (noteLines.length) {
    block(46, () => { cursor += 12; doc.setFont('helvetica', 'bold').setFontSize(8.5).setTextColor(0); underlined(doc, 'Notes:', ML + 2, cursor); cursor += 14; });
    let n = 0;
    for (const raw of noteLines) {
      const isBullet = /^[•\-*]\s*/.test(raw); const t = raw.replace(/^[•\-*]\s*/, '');
      doc.setFont('helvetica', 'normal').setFontSize(8.5);
      const ls = lines(doc, t, 400 - (isBullet ? 14 : 0));
      if (!isBullet) n++;
      const num = n;
      block(ls.length * 11.5 + 2, () => {
        doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(0);
        if (!isBullet) doc.text(`${num}.`, ML + 16, cursor);
        else doc.text('•', ML + 34, cursor);
        for (const l of ls) { doc.text(l, ML + (isBullet ? 46 : 36), cursor); cursor += 11.5; }
        cursor += 2;
      });
    }
  }
  block(co.showSignature && co.signature ? 90 : 50, () => {
    cursor += 20;
    doc.setFont('helvetica', 'bold').setFontSize(8.5).setTextColor(0).text('Yours faithfully', 440, cursor);
    if (co.showSignature && co.signature) { try { doc.addImage(co.signature, 'PNG', 438, cursor + 4, 78, 39, undefined, 'FAST'); } catch { /* ignore */ } cursor += 48; }
  });

  // ---------- company footer on the last page only; page label on every page
  const N = doc.getNumberOfPages();
  // A block on the last page that reaches into the footer area: the caller makes the layout again with a break before it.
  const overflow = placed.find((b) => b.page === N && b.bottom > FOOTER_TOP)?.k ?? null;
  for (let p = 1; p <= N; p++) {
    doc.setPage(p);
    if (p === N) {
      doc.setFont('helvetica', 'bold').setFontSize(7.5).setTextColor(0);
      let fy = PH - 66;
      for (const ln of lines(doc, co.address, 470)) { doc.text(ln, PW / 2, fy, { align: 'center' }); fy += 9.5; }
      if (co.email) { doc.setTextColor(5, 80, 190); const w = doc.getTextWidth(co.email); doc.textWithLink(co.email, (PW - w) / 2, fy, { url: `mailto:${co.email}` }); doc.setLineWidth(0.5).setDrawColor(5, 80, 190).line((PW - w) / 2, fy + 1.3, (PW + w) / 2, fy + 1.3); doc.setTextColor(0); fy += 9.5; }
      for (const ln of lines(doc, co.contactLine, 470)) { doc.text(ln, PW / 2, fy, { align: 'center' }); fy += 9.5; }
    }
    doc.setTextColor(0).setFontSize(7.5).setFont('helvetica', p === N ? 'normal' : 'bold').text(p < N ? `Page ${p} of ${N} PTO` : `Page ${p} of ${N}....`, PW - MR - 2, PH - 24, { align: 'right' });
  }
  return { doc, overflow };
}

/** Amounts and totals from the items (a typed amount is kept when the quantity is not a plain number); old items are normalised. */
export const recompute = (q: Quotation): Quotation => {
  const items = q.items.map((it) => ({ ...it, amount: itemAmount(it) })); // sizes stay as saved: an old single size prints as it is
  const t = totals(items.map((i) => i.amount), q.gstPercent || '0');
  return { ...q, items, subtotal: t.subtotal, gstAmount: t.gst, grandTotal: t.grand };
};
