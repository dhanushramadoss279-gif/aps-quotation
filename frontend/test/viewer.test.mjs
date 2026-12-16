// The in-app PDF viewer: its states (loading, error, ready), the page indicator, zoom and page-fit width, and a real
// quotation PDF opened with pdf.js the way the viewer does (pages and their sizes).
//   cd frontend ; npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServer } from 'vite';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createElement as h } from 'react';
import { renderToStaticMarkup as render } from 'react-dom/server';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaults = createRequire(path.join(root, '..', 'backend', 'package.json'))('./src/defaults.js');
let vite; let L; let V; let pdf; let types;
before(async () => {
  vite = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false } });
  L = await vite.ssrLoadModule('/src/lib/viewerLogic.ts');
  V = await vite.ssrLoadModule('/src/lib/PdfViewer.tsx');
  pdf = await vite.ssrLoadModule('/src/lib/pdf.ts');
  types = await vite.ssrLoadModule('/src/lib/types.ts');
});
after(async () => { await vite?.close(); });

test('viewer state: an error wins, then the loaded document, else loading', () => {
  assert.deepEqual(L.viewerState({}), { kind: 'loading' });
  assert.deepEqual(L.viewerState({ pages: 0 }), { kind: 'loading' });
  assert.deepEqual(L.viewerState({ pages: 3 }), { kind: 'ready', pages: 3 });
  assert.deepEqual(L.viewerState({ pages: 3, error: 'Quotation not found.' }), { kind: 'error', message: 'Quotation not found.' });
  assert.equal(L.errorText('Invalid PDF structure'), 'The PDF could not be shown: Invalid PDF structure');
  assert.equal(L.errorText(), 'The PDF could not be shown.');
});

test('loading shows a spinner, an error a clear message (role alert); ready shows nothing of these', () => {
  const loading = render(h(V.ViewerStatus, { state: { kind: 'loading' } }));
  assert.match(loading, /role="status"/); assert.match(loading, /Loading PDF/); assert.match(loading, /animate-spin/);
  const err = render(h(V.ViewerStatus, { state: { kind: 'error', message: 'The PDF could not be loaded: Google Drive error (404)' } }));
  assert.match(err, /role="alert"/); assert.match(err, /The PDF could not be loaded: Google Drive error \(404\)/);
  assert.equal(render(h(V.ViewerStatus, { state: { kind: 'ready', pages: 2 } })), '');
});

test('page indicator and zoom buttons', () => {
  const bar = (o) => render(h(V.PdfToolbar, { page: 1, pages: 5, zoom: 1, onZoom: () => {}, ...o }));
  assert.match(bar({ page: 2 }), /Page 2 of 5/);
  assert.match(bar({}), /aria-label="Zoom in"/); assert.match(bar({}), /aria-label="Zoom out"/); assert.match(bar({}), /100%/);
  assert.match(bar({ zoom: 0.5 }), /aria-label="Zoom out" disabled=""/); // smallest zoom: no further out
  assert.match(bar({ zoom: 3 }), /aria-label="Zoom in" disabled=""/);
  assert.match(bar({ zoom: 1 }), /aria-label="Fit page width" title="Fit page width" disabled=""/);
  assert.equal(L.pageLabel(2, 5), 'Page 2 of 5'); assert.equal(L.pageLabel(9, 5), 'Page 5 of 5'); assert.equal(L.pageLabel(0, 5), 'Page 1 of 5'); assert.equal(L.pageLabel(1, 0), '');
  // the page taking the most room counts; none visible keeps the last one
  assert.equal(L.currentPage([[1, 40], [2, 500], [3, 0]], 1), 2);
  assert.equal(L.currentPage([[1, 0], [2, 0]], 2), 2);
});

test('zoom steps and page-fit width (phone and desktop)', () => {
  assert.equal(L.stepZoom(1, 1), 1.25); assert.equal(L.stepZoom(1, -1), 0.75); assert.equal(L.stepZoom(3, 1), 3); assert.equal(L.stepZoom(0.5, -1), 0.5);
  assert.equal(L.stepZoom(1.1, 1), 1.25); assert.equal(L.stepZoom(1.1, -1), 1); // after a pinch: the next step
  assert.equal(L.clampZoom(9), 3); assert.equal(L.clampZoom(0.1), 0.5); assert.equal(L.clampZoom(NaN), 1);
  const a4 = 595.28;
  assert.ok(Math.abs(L.fitScale(390, a4, 1) * a4 - (390 - 24)) < 0.01); // a phone: the page fills the width
  assert.ok(Math.abs(L.fitScale(1100, a4, 1) * a4 - 1076) < 0.01);
  assert.ok(Math.abs(L.fitScale(390, a4, 2) - 2 * L.fitScale(390, a4, 1)) < 1e-9);
  assert.equal(L.fitScale(0, a4, 1), 1); // not measured yet
  assert.equal(L.zoomLabel(1.25), '125%');
});

test('a generated quotation opens in pdf.js like in the viewer: every page, A4 size, white page fits a phone', async () => {
  const sizes = Array.from({ length: 40 }, (_, i) => `Stringer part ${i + 1}: 150 x 75 x 5 mm channel, cut and welded to the landing plate as per drawing`);
  const q = pdf.recompute({ refNumber: 'VW1', date: '2026-12-16', subject: 'QUOTATION FOR FABRICATION WORK', customer: { name: 'Viewer Co', address: '', mobile: '' }, projectName: '', projectAddress: '',
    items: [{ ...types.blankItem(), materialName: 'Staircase', sizes, qty: '1', unit: 'Nos', rate: '1000' }], gstPercent: '0', notes: '', company: defaults.company(), subtotal: '0', gstAmount: '0', grandTotal: '0' });
  const data = new Uint8Array(pdf.buildQuotationPdf(q).output('arraybuffer'));
  const task = pdfjs.getDocument({ data, verbosity: 0 }); const doc = await task.promise;
  assert.ok(doc.numPages >= 2, 'several pages');
  for (let i = 1; i <= doc.numPages; i++) {
    const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
    assert.ok(Math.abs(vp.width - 595.28) < 1 && Math.abs(vp.height - 841.89) < 1, `page ${i} is A4`);
    const phone = (await doc.getPage(i)).getViewport({ scale: L.fitScale(390, vp.width, 1) });
    assert.ok(phone.width <= 366.01, `page ${i} fits a 390 px phone`);
  }
  assert.equal(L.pageLabel(doc.numPages, doc.numPages), `Page ${doc.numPages} of ${doc.numPages}`);
  await task.destroy(); // pdf.js 6: the loading task is destroyed, as in the viewer
  // a damaged file is refused by pdf.js: the viewer shows its error text
  await assert.rejects(pdfjs.getDocument({ data: new Uint8Array(Buffer.from('not a pdf')), verbosity: 0 }).promise, (e) => !!L.errorText(e.message));
});
