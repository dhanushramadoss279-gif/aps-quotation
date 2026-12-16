// Back button target, what browser Back/Forward does with an open dialog or unsaved changes, and which pages show Back.
// The full flows (All Quotations -> View -> Edit -> Back -> Forward, prompts) are checked in a real browser as well.
//   cd frontend ; npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServer } from 'vite';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let vite; let N;
before(async () => {
  vite = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  N = await vite.ssrLoadModule('/src/lib/navLogic.ts');
});
after(async () => { await vite?.close(); });

test('Back: the previous page of the app, or the fallback when there is none (opened by a link, first page after a load)', () => {
  assert.deepEqual(N.backTarget(3, '/quotations'), { back: true });
  assert.deepEqual(N.backTarget(1, '/quotations'), { back: true });
  for (const idx of [0, undefined, null, '2', -1, NaN]) assert.deepEqual(N.backTarget(idx, '/quotations'), { to: '/quotations' }, String(idx));
  assert.deepEqual(N.backTarget(0, '/'), { to: '/' }); // Privacy without history: the home / login page
});

test('Back from view, edit and settings goes back one page; a page opened directly falls back to All Quotations', () => {
  // A tiny model of the tab history as the router numbers it (idx 0 = first page of the app in this tab).
  const tab = (paths) => ({ entries: paths, idx: paths.length - 1 });
  const press = (h, fallback = '/quotations') => { const t = N.backTarget(h.idx, fallback); if ('back' in t) h.idx--; else h.entries[h.idx] = t.to; return h.entries[h.idx]; };
  assert.equal(press(tab(['/quotations', '/q/1'])), '/quotations');
  assert.equal(press(tab(['/quotations', '/q/1', '/edit/1'])), '/q/1');
  assert.equal(press(tab(['/', '/settings'])), '/');
  const direct = tab(['/q/1']); assert.equal(press(direct), '/quotations'); assert.equal(direct.entries.length, 1); // replaced, nothing added
  assert.equal(press(tab(['/privacy']), '/'), '/');
});

test('browser Back/Forward with a dialog or dropdown open closes it and stays on the page', () => {
  assert.equal(N.blockReason({ action: 'POP', popupOpen: true, samePage: false, unsaved: false }), 'popup');
  assert.equal(N.blockReason({ action: 'POP', popupOpen: true, samePage: true, unsaved: true }), 'popup'); // the dialog first, then the form
  // opened on the first page of a load, the popup has its own same-page entry: Back takes it (and closes the popup)
  assert.equal(N.blockReason({ action: 'POP', popupOpen: true, samePage: true, fromMarker: true, unsaved: true }), null);
  assert.equal(N.blockReason({ action: 'POP', popupOpen: true, samePage: false, fromMarker: true, unsaved: false }), 'popup');
  // links and buttons inside a dialog still navigate (e.g. after deleting)
  assert.equal(N.blockReason({ action: 'PUSH', popupOpen: true, samePage: false, unsaved: false }), null);
  assert.equal(N.blockReason({ action: 'REPLACE', popupOpen: true, samePage: false, unsaved: false }), null);
});

test('unsaved changes: leaving asks (Back button, links, browser Back); nothing changed or saved = no question', () => {
  for (const action of ['POP', 'PUSH', 'REPLACE']) {
    assert.equal(N.blockReason({ action, popupOpen: false, samePage: false, unsaved: true }), 'unsaved', action);
    assert.equal(N.blockReason({ action, popupOpen: false, samePage: false, unsaved: false }), null, action);
  }
  assert.equal(N.blockReason({ action: 'PUSH', popupOpen: false, samePage: true, unsaved: true }), null); // same page (e.g. a search change)
  const loaded = { refNumber: 'A1', items: [{ qty: '1' }] }; const initial = JSON.stringify(loaded);
  assert.equal(N.changedSince(initial, { ...loaded }), false);
  assert.equal(N.changedSince(initial, { ...loaded, refNumber: 'A2' }), true);
  assert.equal(N.changedSince(initial, { refNumber: 'A1', items: [{ qty: '2' }] }), true);
  assert.equal(N.changedSince(null, loaded), false); // still loading
  assert.equal(N.LEAVE_QUESTION, 'You have unsaved changes. Leave this page?');
});

test('Back button on inner pages only', () => {
  for (const p of ['/', '/quotations', '/quotations/']) assert.equal(N.hasBackButton(p), false, p);
  for (const p of ['/new', '/edit/abc', '/q/abc', '/settings', '/nope']) assert.equal(N.hasBackButton(p), true, p);
});
