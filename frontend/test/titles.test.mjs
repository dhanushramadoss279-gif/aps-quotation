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

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let vite; let L; let F; let types;
before(async () => {
  vite = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false } });
  L = await vite.ssrLoadModule('/src/lib/labels.ts');
  F = await vite.ssrLoadModule('/src/pages/QuotationForm.tsx');
  types = await vite.ssrLoadModule('/src/lib/types.ts');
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
