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
/** All text of page 1, line by line. */
const pdfText = async (q) => (await text.linesFromPdf(pdfjs, new Uint8Array(pdf.buildQuotationPdf(q).output('arraybuffer')), 1)).map((l) => l.text).join('\n');

test('PDF: one size row prints as before, several as a) b) ..., the unit is next to the quantity, a typed amount is printed and totalled', async () => {
  const q = quotation([
    { sizes: ['10X10'], qty: '475', unit: 'kgs', rate: '160' },
    { sizes: ['10X10', '50x50', ''], qty: '2 sets', unit: 'Nos', rate: '100', amount: '1234.5' },
    { sizes: [''], qty: '', unit: 'Ls', rate: '20000' },
  ]);
  assert.deepEqual(q.items.map((i) => i.amount), ['76000.00', '1234.50', '20000.00']);
  assert.equal(q.grandTotal, '97234.50');
  const t = await pdfText(q);
  assert.match(t, /MS Pipe \(Size: 10X10\)/);
  assert.match(t, /MS Pipe \(Size: a\) 10X10, b\) 50x50\)/);
  assert.match(t, /475 kgs\s+160\s+76000\.00/);
  assert.match(t, /2 sets Nos\s+100\s+1234\.50/);
  assert.match(t, /Ls\s+20000\.00/);
  assert.match(t, /97,234\.50/);
});

test('PDF: an old quotation (single size string, numeric quantity) still prints its size as it was', async () => {
  const old = quotation([{ size: '10 X 10 (sq ft)', sizes: undefined, qty: '100', unit: 'sq ft', rate: '5', amount: '500.00' }]);
  assert.equal(old.items[0].amount, '500.00');
  const t = await pdfText(old);
  assert.match(t, /MS Pipe \(Size: 10 X 10 \(sq ft\)\)/);
  assert.match(t, /100 sq ft\s+5\s+500\.00/);
});
