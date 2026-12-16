// Size rows (Enter, Backspace, remove, labels, old single size), quantity as text with its unit, and the amount rule.
// The PDF is built with the app's own code and read back with pdf.js, so the printed text is checked as it appears.
//   cd frontend ; npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServer } from 'vite';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaults = createRequire(path.join(root, '..', 'backend', 'package.json'))('./src/defaults.js');
let vite; let pdf; let text; let types; let rows; let money;
before(async () => {
  vite = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false } });
  pdf = await vite.ssrLoadModule('/src/lib/pdf.ts');
  text = await vite.ssrLoadModule('/src/lib/pdfText.ts');
  types = await vite.ssrLoadModule('/src/lib/types.ts');
  rows = await vite.ssrLoadModule('/src/lib/sizeRows.ts');
  money = await vite.ssrLoadModule('/src/lib/money.ts');
});
after(async () => { await vite?.close(); });

test('size row labels: a) to z), then aa) ab) ...', () => {
  assert.deepEqual([0, 1, 25, 26, 27, 39, 51, 52].map(types.sizeLabel), ['a)', 'b)', 'z)', 'aa)', 'ab)', 'an)', 'az)', 'ba)']);
  assert.equal(types.MAX_SIZES, 40);
});

test('Enter adds the next row below and moves there; not on an empty row, not past 40 rows', () => {
  assert.deepEqual(rows.enterRow(['10X10'], 0), { rows: ['10X10', ''], focus: 1 });
  assert.deepEqual(rows.enterRow(['a', 'c'], 0), { rows: ['a', '', 'c'], focus: 1 }); // inserted below the row, not at the end
  assert.equal(rows.enterRow(['a', ''], 1), null); // empty last row: nothing
  assert.equal(rows.enterRow(['   '], 0), null); // only spaces counts as empty
  assert.deepEqual(rows.enterRow(['a', '', 'c'], 0), { rows: ['a', '', 'c'], focus: 1 }); // the row below is already empty: just go there
  const full = Array.from({ length: 40 }, (_, i) => `s${i}`);
  assert.equal(rows.enterRow(full, 39), null);
});

test('Backspace removes an empty row (not the first) and goes to the row above; the remove button keeps row a)', () => {
  assert.deepEqual(rows.backspaceRow(['a', ''], 1), { rows: ['a'], focus: 0 });
  assert.deepEqual(rows.backspaceRow(['a', '', 'c'], 1), { rows: ['a', 'c'], focus: 0 });
  assert.equal(rows.backspaceRow([''], 0), null); // the first row stays
  assert.equal(rows.backspaceRow(['a', 'b'], 1), null); // not empty: normal Backspace
  assert.deepEqual(rows.removeRow(['a', 'b', 'c'], 1), { rows: ['a', 'c'], focus: 0 });
  assert.deepEqual(rows.removeRow(['a', 'b'], 0), { rows: ['b'], focus: 0 });
  assert.deepEqual(rows.removeRow(['only'], 0), { rows: [''], focus: 0 }); // always at least row a)
});

test('an old quotation with one size string: row a) holds it as it is; empty rows are not saved', () => {
  const old = { materialName: 'MS Pipe', size: '10 X 10 (sq ft)', qty: '100', unit: 'sq ft', rate: '5', amount: '500.00' };
  const it = types.normalizeItem(old);
  assert.deepEqual(it.sizes, ['10 X 10 (sq ft)']); assert.equal('size' in it, false); assert.equal(it.unit, 'sq ft'); // the unit stays the quantity's unit
  assert.deepEqual(types.normalizeItem({ size: '' }).sizes, ['']);
  assert.deepEqual(types.normalizeItem({ sizes: [] }).sizes, ['']);
  assert.deepEqual(types.normalizeItem({ sizes: ['a', 'b'], size: 'ignored' }).sizes, ['a', 'b']);
  assert.deepEqual(types.filledSizes({ sizes: [' 10X10 ', '', '  ', '50x50'] }), ['10X10', '50x50']);
  assert.deepEqual(types.filledSizes({ size: ' 5x5 ' }), ['5x5']);
});

test('amount: a plain-number quantity is calculated as before; Ls = rate; text quantity = typed amount', () => {
  const a = (it) => money.itemAmount({ qty: '', unit: '', rate: '', amount: '', ...it });
  assert.equal(a({ qty: '475', unit: 'kgs', rate: '160', amount: '1' }), '76000.00'); // a stale amount is ignored
  assert.equal(a({ qty: '0.1', rate: '0.2' }), '0.02');
  assert.equal(a({ qty: '', rate: '160' }), '0.00');
  assert.equal(a({ qty: '2 sets', unit: 'Ls', rate: '20000' }), '20000.00');
  assert.equal(a({ qty: '2 sets', unit: 'Nos', rate: '100', amount: '1234.5' }), '1234.50');
  assert.equal(a({ qty: '2 sets', amount: '99.' }), '99.00'); // still being typed
  assert.equal(a({ qty: 'As per drawing', amount: '' }), '0.00');
  assert.equal(a({ qty: '2 sets', amount: 'abc' }), '0.00');
  assert.equal(money.isManualAmount({ qty: '2 sets', unit: 'Nos' }), true);
  assert.equal(money.isManualAmount({ qty: '12.5', unit: 'Nos' }), false);
  assert.equal(money.isManualAmount({ qty: '2 sets', unit: 'ls' }), false);
  assert.deepEqual(money.totals(['76000.00', '1234.50'], '18'), { subtotal: '77234.50', gst: '13902.21', grand: '91136.71' });
});

const quotation = (items, o = {}) => pdf.recompute({
  refNumber: 'SZ1', date: '2026-12-16', subject: 'QUOTATION FOR FABRICATION WORK', customer: { name: 'Test Co', address: '', mobile: '' }, projectName: '', projectAddress: '',
  items: items.map((it) => ({ ...types.blankItem(), materialName: 'MS Pipe', ...it })), gstPercent: '0', notes: '', company: defaults.company(), subtotal: '0', gstAmount: '0', grandTotal: '0', ...o,
});
/** The text lines of every page as pdf.js reads them back (y in points from the bottom, x from the left). */
const pdfLines = async (q) => text.linesFromPdf(pdfjs, new Uint8Array(pdf.buildQuotationPdf(q).output('arraybuffer')), 20);
const pdfText = async (q) => (await pdfLines(q)).map((l) => l.text).join('\n');
/** The segment that starts with s (and its line). */
const seg = (lines, s) => { for (const l of lines) for (const g of l.segments) if (g.text.startsWith(s)) return { ...g, line: l }; return null; };

test('PDF: size rows are stacked one per line under the material line (1, 3 and 10 rows), labels in one column, texts in the next', async () => {
  for (const n of [1, 3, 10]) {
    const sizes = Array.from({ length: n }, (_, i) => `${(i + 1) * 10}X${(i + 1) * 5}`);
    const lines = await pdfLines(quotation([{ sizes, qty: '475', unit: 'kgs', rate: '160' }]));
    const t = lines.map((l) => l.text).join('\n');
    assert.doesNotMatch(t, /Size: [^\n]*,/, 'not side by side'); // the old inline "a) 10X10, b) 50x50"
    const rowsSeen = sizes.map((v, i) => seg(lines, `${types.sizeLabel(i)} ${v}`) ?? seg(lines, `Size: ${types.sizeLabel(i)} ${v}`));
    rowsSeen.forEach((r, i) => assert.ok(r, `row ${types.sizeLabel(i)} ${sizes[i]} on its own line (n=${n})`));
    const ys = rowsSeen.map((r) => r.line.y);
    for (let i = 1; i < ys.length; i++) assert.ok(ys[i] < ys[i - 1] - 8, `row ${i + 1} below row ${i}`); // one line each, in order
    assert.match(t, /^1\. MS Pipe$/m); // the size is no longer inside the material line
    // Qty/Rate/Amount stay on the item's first line, in their columns
    const qty = seg(lines, '475 kgs'); assert.ok(qty && qty.x > 330, 'qty in its column');
  }
});

test('PDF: a long size row wraps inside the Description column, indented under its own text', async () => {
  const long = 'Main frame 100 x 50 x 3 mm rectangular hollow section with 4 nos base plates of 150 x 150 x 10 mm and anchor fasteners as per drawing';
  const lines = await pdfLines(quotation([{ sizes: ['10X10', long, '50x50'], qty: '2 sets', unit: 'Nos', rate: '0', amount: '45000' }]));
  const a = seg(lines, 'Size: a) 10X10'); const c = seg(lines, 'c) 50x50'); const b = lines.find((l) => l.text.includes('b) Main frame'));
  assert.ok(a && b && c, 'all three rows printed');
  const bi = lines.indexOf(b); const wrapped = lines.slice(bi + 1, lines.indexOf(c.line));
  assert.ok(wrapped.length >= 1, 'the long row wraps');
  const labelX = c.x; assert.ok(Math.abs(b.segments[0].x - labelX) < 1, 'labels b) and c) in one column');
  // the wrapped lines start where the row text starts (past the label), all at the same x
  for (const w of wrapped) { assert.ok(w.segments[0].x > labelX + 5, 'wrapped line indented past the label'); assert.ok(Math.abs(w.segments[0].x - wrapped[0].segments[0].x) < 1); }
  for (const l of [b, ...wrapped]) for (const g of l.segments) if (!/^2 sets|^45000/.test(g.text)) assert.ok(g.x + g.text.length * 2 < 340, 'stays inside the Description column: ' + g.text);
  assert.ok(seg(lines, '2 sets Nos') && seg(lines, '45000.00'), 'qty and amount where they belong');
});

test('PDF: an item taller than a page continues on the next page: every row once, nothing below the page body or in the footer', async () => {
  const sizes = Array.from({ length: 40 }, (_, i) => `Stringer part ${i + 1}: 150 x 75 x 5 mm channel, cut and welded to the landing plate as per drawing`);
  const q = quotation([{ materialName: 'Staircase', sizes, qty: '1 set', unit: 'Nos', rate: '0', amount: '185000' }, { materialName: 'Handrail', sizes: ['50 NB pipe'], qty: '60', unit: 'rft', rate: '650' }]);
  const lines = await pdfLines(q);
  const pages = new Set(lines.map((l) => l.page)); assert.ok(pages.size >= 2, 'more than one page');
  sizes.forEach((v, i) => {
    const hits = lines.filter((l) => l.text.includes(`Stringer part ${i + 1}:`));
    assert.equal(hits.length, 1, `row ${i + 1} printed exactly once`);
  });
  const rowPages = sizes.map((_, i) => lines.find((l) => l.text.includes(`Stringer part ${i + 1}:`)).page);
  assert.ok(rowPages[0] < rowPages[39], 'the rows continue on a later page');
  // the body ends 44 pt above the page bottom; only the page label ("Page x of N") and the last page's footer are lower
  for (const l of lines) if (/Stringer|welded|Handrail|Size:/.test(l.text)) assert.ok(l.y > 50, `"${l.text.slice(0, 30)}" is above the page bottom (y=${l.y.toFixed(1)})`);
  // a row and its wrapped line stay on the same page
  for (let i = 0; i < 40; i++) { const l = lines.find((x) => x.text.includes(`Stringer part ${i + 1}:`)); const next = lines[lines.indexOf(l) + 1]; assert.equal(next.page, l.page, `row ${i + 1} not split`); assert.match(next.text, /welded/); }
  assert.match(lines.map((l) => l.text).join('\n'), /GRAND TOTAL/);
});

test('PDF: an old quotation (single size string, numeric quantity) prints its size as it is, on its own line', async () => {
  const old = quotation([{ size: '10 X 10 (sq ft)', sizes: undefined, qty: '100', unit: 'sq ft', rate: '5', amount: '500.00' }]);
  assert.equal(old.items[0].amount, '500.00');
  const t = await pdfText(old);
  assert.match(t, /^Size: 10 X 10 \(sq ft\)$/m);
  assert.match(t, /100 sq ft\s+5\s+500\.00/);
});

test('PDF: Qty with unit, Ls and typed amounts are printed and totalled', async () => {
  const q = quotation([
    { sizes: ['10X10'], qty: '475', unit: 'kgs', rate: '160' },
    { sizes: ['10X10', '50x50', ''], qty: '2 sets', unit: 'Nos', rate: '100', amount: '1234.5' },
    { sizes: [''], qty: '', unit: 'Ls', rate: '20000' },
  ]);
  assert.deepEqual(q.items.map((i) => i.amount), ['76000.00', '1234.50', '20000.00']);
  assert.equal(q.grandTotal, '97234.50');
  const t = await pdfText(q);
  assert.match(t, /475 kgs\s+160\s+76000\.00/);
  assert.match(t, /2 sets Nos\s+100\s+1234\.50/);
  assert.match(t, /Ls\s+20000\.00/);
  assert.match(t, /97,234\.50/);
});
