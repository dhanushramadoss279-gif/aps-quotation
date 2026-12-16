// Item title at the top of each item card with a live heading ("Item 1: GUTTER"), and the "Matched" line of search
// results. The item card is rendered with the app's own component.
//   cd frontend ; npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServer } from 'vite';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { createRequire } from 'node:module';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let vite; let L; let F; let types; let rows; let TR; let AQ; let pdf; let text;
const defaults = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'backend', 'package.json'))('./src/defaults.js');
before(async () => {
  vite = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false } });
  L = await vite.ssrLoadModule('/src/lib/labels.ts');
  F = await vite.ssrLoadModule('/src/pages/QuotationForm.tsx');
  types = await vite.ssrLoadModule('/src/lib/types.ts');
  rows = await vite.ssrLoadModule('/src/lib/sizeRows.ts');
  TR = await vite.ssrLoadModule('/src/components/TopicRows.tsx');
  AQ = await vite.ssrLoadModule('/src/components/AddQuotation.tsx');
  pdf = await vite.ssrLoadModule('/src/lib/pdf.ts');
  text = await vite.ssrLoadModule('/src/lib/pdfText.ts');
});
after(async () => { await vite?.close(); });

const card = (item, n = 1) => render(h(MemoryRouter, null, h(F.ItemCard, { it: { ...types.blankItem(), ...item }, n, materials: [], finishes: [], defaultSpec: '', canRemove: false,
  onChange: () => {}, onRemove: () => {}, onAddMaterial: () => {}, onAddFinish: () => {} })));
const heading = (html) => /<h3[^>]*>([^<]*)<\/h3>/.exec(html)?.[1];

test('item heading shows the title live; without a title just "Item N"', () => {
  assert.equal(L.itemHeading(1, 'GUTTER'), 'Item 1: GUTTER');
  assert.equal(L.itemHeading(2, '  Railing  '), 'Item 2: Railing');
  assert.equal(L.itemHeading(3, ''), 'Item 3'); assert.equal(L.itemHeading(3, '   '), 'Item 3'); assert.equal(L.itemHeading(4), 'Item 4');
  assert.equal(heading(card({ workTitle: 'GUTTER' })), 'Item 1: GUTTER');
  assert.equal(heading(card({ workTitle: '' }, 2)), 'Item 2');
});

test('the title field is at the top of the card (right under the heading), optional, with the GUTTER example', () => {
  const html = card({ workTitle: 'GUTTER', materialName: 'MS Pipe' });
  const at = (s) => html.indexOf(s);
  assert.ok(at('Title (optional)') > at('</h3>'), 'under the heading');
  for (const later of ['Material name', 'Grade', 'Thickness', 'Description']) assert.ok(at('Title (optional)') < at(later), `before ${later}`);
  assert.match(html, /placeholder="e.g. GUTTER"/); assert.match(html, /value="GUTTER"/);
  assert.doesNotMatch(html, /Work title \(optional/); // the old field lower down is gone (only one title field)
  assert.equal(html.split('placeholder="e.g. GUTTER"').length - 1, 1);
  assert.doesNotMatch(html.slice(at('Title (optional)') - 200, at('Title (optional)') + 300), /required/);
});

test('"Matched" line of a search result', () => {
  assert.equal(L.matchedText({ kind: 'title', item: 2, title: 'GUTTER' }), 'Matched: Item 2 - GUTTER');
  assert.equal(L.matchedText({ kind: 'subject' }), 'Matched: Subject');
  assert.equal(L.matchedText(undefined), ''); assert.equal(L.matchedText(null), '');
});

test('titles become UPPER CASE while typing (spaces collapsed, cursor kept); trimmed on save', () => {
  assert.equal(L.typeTitle('gutter'), 'GUTTER');
  assert.equal(L.typeTitle('down  pipe'), 'DOWN PIPE'); assert.equal(L.typeTitle('a\tb\nc'), 'A B C'); // a paste with tabs or line breaks
  assert.equal(L.typeTitle('gutter '), 'GUTTER '); // a space can still be typed between words
  assert.equal(L.typeTitle('straße'), 'STRASSE');
  assert.equal(L.cleanTitle('  down   pipe  '), 'DOWN PIPE'); assert.equal(L.cleanTitle('   '), '');
  // cursor: typing "x" in the middle of "gutter" (after "gu") stays after the new letter
  assert.equal(L.caretAfter('guxtter', 3), 3);
  assert.equal(L.caretAfter('down   pipe', 7), 5); // collapsed spaces move the cursor back with the text
  assert.equal(L.caretAfter('straße', 6), 7); // ß becomes SS: one place further
  assert.equal(L.caretAfter('abc', null), null);
});

test('the item card shows a title in capitals as typed; the PDF prints titles in capitals; the subject is printed as typed', async () => {
  assert.match(card({ workTitle: 'GUTTER' }), /value="GUTTER"/);
  const q = pdf.recompute({ refNumber: 'UC1', date: '2026-12-16', subject: 'Quotation for Roof Work', customer: { name: 'Test Co', address: '', mobile: '' }, projectName: '', projectAddress: '',
    items: [{ ...types.blankItem(), materialName: 'MS Pipe', workTitle: 'gutter and down pipe', qty: '1', unit: 'Nos', rate: '10' }], gstPercent: '0', notes: '', company: defaults.company(), subtotal: '0', gstAmount: '0', grandTotal: '0' });
  const lines = (await text.linesFromPdf(pdfjs, new Uint8Array(pdf.buildQuotationPdf(q).output('arraybuffer')), 3)).map((l) => l.text).join('\n');
  assert.match(lines, /GUTTER AND DOWN PIPE/); assert.doesNotMatch(lines, /gutter and down pipe/);
  assert.match(lines, /Quotation for Roof Work/); // not forced to capitals
});

test('topic rows: 1) 2) 3) labels, Enter adds the next row, Backspace on an empty row removes it, at most 40', () => {
  assert.deepEqual([0, 1, 9, 39].map(L.topicLabel), ['1)', '2)', '10)', '40)']);
  assert.deepEqual(rows.enterRow(['GUTTER'], 0), { rows: ['GUTTER', ''], focus: 1 });
  assert.equal(rows.enterRow(['GUTTER', ''], 1), null); // an empty row: no new one
  assert.deepEqual(rows.backspaceRow(['GUTTER', ''], 1), { rows: ['GUTTER'], focus: 0 });
  assert.equal(rows.backspaceRow([''], 0), null); // the first row stays
  assert.deepEqual(rows.removeRow(['A', 'B', 'C'], 1), { rows: ['A', 'C'], focus: 0 });
  assert.equal(rows.enterRow(Array.from({ length: 40 }, (_, i) => 'T' + i), 39), null);
  assert.equal(TR.MAX_TOPICS, 40);
  const html = render(h(TR.default, { rows: ['GUTTER', 'DOWN PIPE', ''], onChange: () => {} }));
  assert.match(html, /1\)/); assert.match(html, /2\)/); assert.match(html, /3\)/);
  assert.match(html, /aria-label="Topic 1\)"/); assert.match(html, /value="DOWN PIPE"/); assert.match(html, /aria-label="Remove topic 3\)"/);
  assert.match(html, /autoCapitalize="characters"|autocapitalize="characters"/); assert.match(html, /Press Enter for the next topic \(3\/40\)/);
  assert.doesNotMatch(render(h(TR.default, { rows: [''], onChange: () => {} })), /Remove topic/); // one row: nothing to remove
});

test('Add quotation shows Subject and Topics below number, company and project, empty (never filled from the file)', () => {
  const html = render(h(MemoryRouter, null, h(AQ.default, { onClose: () => {}, onSaved: () => {} })));
  const at = (x) => html.indexOf(x);
  for (const k of ['Quotation number', 'Company name', 'Project name']) assert.ok(at(k) >= 0 && at(k) < at('Subject (optional)'), k);
  assert.ok(at('Subject (optional)') < at('Topics (optional)'));
  assert.match(html, /aria-label="Topic 1\)"/);
  const subjectInput = html.slice(at('Subject (optional)'), at('Topics (optional)')); assert.match(subjectInput, /value=""/);
});
