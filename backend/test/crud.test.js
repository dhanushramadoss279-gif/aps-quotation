'use strict';
// End-to-end API tests against a real MongoDB. They run only when TEST_MONGODB_URI is set, e.g. a local
// mongod or a SEPARATE Atlas test database (the tests delete everything in that database). Otherwise they are skipped;
// api.test.js still covers everything that needs no database.
//   PowerShell:  $env:TEST_MONGODB_URI = "mongodb://127.0.0.1:27017/aps_test" ; npm test
const TEST_URI = process.env.TEST_MONGODB_URI || '';
Object.assign(process.env, { ADMIN_USERNAME: 'boss', ADMIN_PASSWORD: 'admin-pass-123', USER_USERNAME: 'staff', USER_PASSWORD: 'user-pass-456', MONGODB_URI: TEST_URI });
const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');
const store = require('../src/store');

const storage = require('../src/storage');
const Q = require('../src/quotations');

const skip = TEST_URI ? '' : 'TEST_MONGODB_URI is not set';

// In-memory stand-in for Google Drive (same functions as src/storage.js). drive.fail = true simulates an outage.
const { Readable } = require('stream');
const drive = { files: new Map(), fail: false, failFromPut: 0, puts: 0, n: 0, convertFails: false, convertTimesOut: false, leaveTemp: false, converts: [] };
const outage = () => Object.assign(new Error('Google Drive error (500): simulated outage'), { status: 502, expose: true, drive: true, driveStatus: 500 });
const gone = () => Object.assign(new Error('Google Drive error (404): File not found'), { status: 502, expose: true, drive: true, driveStatus: 404 });
const live = (id) => { if (drive.fail) throw outage(); const f = drive.files.get(id); if (!f || f.trashed) throw gone(); return f; };
Object.assign(storage, {
  configured: () => true,
  put: async (name, data, mimeType) => {
    drive.puts++;
    if (drive.fail || (drive.failFromPut && drive.puts >= drive.failFromPut)) throw outage();
    const id = 'fake-file-' + String(++drive.n).padStart(6, '0'); drive.files.set(id, { name, data: Buffer.from(data), mimeType, trashed: false }); return id;
  },
  replace: async (id, data, mimeType, name) => { const f = live(id); Object.assign(f, { data: Buffer.from(data), mimeType }, name ? { name } : {}); return id; },
  get: async (id) => Readable.from([live(id).data]),
  getBuffer: async (id) => live(id).data,
  remove: async (id, { permanent = false } = {}) => { if (drive.fail) throw outage(); if (permanent) drive.files.delete(id); else { const f = drive.files.get(id); if (f) f.trashed = true; } },
  exists: async (id) => { if (drive.fail) throw outage(); const f = drive.files.get(id); return !!f && !f.trashed; },
  // Same contract as storage.convertToPdf: a temporary Google copy is made, exported and always deleted again
  // (leaveTemp simulates a copy left behind by a crash, which delete must still find by its name).
  convertToPdf: async (tempName, data, mimeType, kind) => {
    if (drive.fail) throw outage();
    const tempId = 'fake-temp-' + String(++drive.n).padStart(6, '0');
    drive.files.set(tempId, { name: tempName, data: Buffer.from(data), mimeType: 'application/vnd.google-apps.' + kind, trashed: false });
    drive.converts.push({ tempName, mimeType, kind, bytes: Buffer.from(data) });
    try {
      if (drive.convertTimesOut) throw Object.assign(new Error('Google Drive took too long to convert the file.'), { status: 504, expose: true, drive: true, timedOut: true });
      if (drive.convertFails) throw Object.assign(new Error('Google Drive error (500): Export failed'), { status: 502, expose: true, drive: true, driveStatus: 500 });
      return Buffer.from('%PDF-1.7 preview of ' + tempName);
    } finally { if (!drive.leaveTemp) drive.files.delete(tempId); }
  },
  list: async (prefix) => { if (drive.fail) throw outage(); return [...drive.files].filter(([, f]) => !f.trashed && f.name.startsWith(prefix)).map(([id, f]) => ({ id, name: f.name, mimeType: f.mimeType })); },
});
const resetDrive = () => Object.assign(drive, { fail: false, failFromPut: 0, puts: 0, convertFails: false, convertTimesOut: false, leaveTemp: false, converts: [] });
/** Temporary converted copies still in Drive (there must never be one after a conversion). */
const tempsLeft = () => [...drive.files.values()].filter((f) => !f.trashed && f.name.endsWith('-preview-temp'));
/** Live (not trashed) Drive files whose name starts with Q-<no>. or Q-<no>- (the quotation's PDF, JSON and pictures). */
const liveFilesOf = (no) => [...drive.files.values()].filter((f) => !f.trashed && (f.name.startsWith(`Q-${no}.`) || f.name.startsWith(`Q-${no}-`)));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PNG_BYTES = Buffer.from(PNG.split(',')[1], 'base64');
const PDF = (t) => Buffer.from('%PDF-1.4\n% ' + t + '\n%%EOF');
let server; let base; let token; let userToken;
before(async () => {
  if (skip) return;
  await store.connect({ seed: false });
  await Promise.all(Object.values(store.models).map((M) => M.deleteMany({}))); // start from an empty test database
  await store.seed();
});
// a fresh app per test, so the write rate limit (40 per minute) does not add up across tests
beforeEach(async () => {
  if (skip) return;
  server = createApp().listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  const loginAs = async (username, password) => (await (await fetch(base + '/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) })).json()).token;
  token = await loginAs('boss', 'admin-pass-123'); userToken = await loginAs('staff', 'user-pass-456');
});
afterEach(() => { server?.close(); server = null; });
after(async () => { if (!skip) await store.close().catch(() => {}); });

const raw = (m, p, init = {}) => fetch(base + p, { method: m, ...init, headers: { authorization: 'Bearer ' + token, ...(init.headers || {}) } });
const putPdf = (id, buf) => { const fd = new FormData(); fd.append('pdf', new Blob([buf], { type: 'application/pdf' }), 'q.pdf'); return raw('PUT', `/quotations/${id}/pdf`, { body: fd }); };
const bytes = async (r) => Buffer.from(await r.arrayBuffer());
const j = (m, p, b) => fetch(base + p, { method: m, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
const body = (o = {}) => ({ refNumber: 'VA096', date: '2026-11-30', customer: { name: 'JAYANT', address: 'Blr', mobile: '9' }, gstPercent: '0', notes: 'n', items: [{ qty: '475', unit: 'kgs', rate: '160', materialName: 'MS Pipe' }, { qty: '', unit: 'Ls', rate: '20000' }], ...o });
/** "Add quotation" with any file: the name decides the type (the browser's MIME type is not used by the server). */
const addFile = (buf, name, f, tok = token, type = 'application/octet-stream') => { const fd = new FormData(); for (const [k, v] of Object.entries(f)) fd.append(k, v); if (buf) fd.append('file', new Blob([buf], { type }), name); return fetch(base + '/quotations/upload', { method: 'POST', headers: { authorization: 'Bearer ' + tok }, body: fd }); };
const addPdf = (pdf, f, tok = token) => addFile(pdf, 'old.pdf', f, tok, 'application/pdf');
// Smallest files the server accepts as Word / PowerPoint / Excel: the right header and the main part's name inside.
const ZIP_DOC = (part, t = '') => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(`....${part}....${t}`)]);
const OLE_DOC = (t = '') => Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from('....' + t)]);
const data = async (id) => (await j('GET', `/quotations/${id}/data`)).json();
// What a MongoDB record of a quotation may contain: only searchable data, state and Drive file IDs.
const RECORD_FIELDS = new Set(['_id', 'refNumber', 'date', 'customer', 'projectName', 'grandTotal', 'createdAt', 'updatedAt', 'source', 'revisionOf', 'baseNo', 'pdfStatus', 'pdfMessage', 'pdfSavedAt', 'pdfFileId', 'jsonFileId', 'pictures', 'pdfSize', 'fileType', 'fileExt', 'previewFileId', 'previewMessage', 'subject', 'itemTitles', 'seq', 'sortKey', 'refKey', '__v']);
const assertSlim = (rec) => { for (const k of Object.keys(rec)) assert.ok(RECORD_FIELDS.has(k), 'unexpected field in MongoDB: ' + k); assert.deepEqual(Object.keys(rec.customer), ['name']); };
const az = (names) => [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

test('seed, create, read, edit, search, delete, settings snapshot', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const mats = await (await j('GET', '/materials')).json(); assert.equal(mats.length, 16);
  assert.equal(mats.find((m) => m.name === 'Metal Sheet').unit, 'sq ft'); assert.equal(mats.find((m) => m.name === 'Transport charges').unit, 'Ls');
  assert.equal(mats[0].key, undefined);
  assert.equal((await (await j('GET', '/finishes')).json()).length, 5);
  const created = await (await j('POST', '/quotations', body())).json();
  assert.match(created._id, /^[0-9a-f-]{36}$/); assert.equal(created.grandTotal, '96000.00'); assert.equal(created.company.name, 'APS Fabrication'); assert.equal(created.__v, undefined);
  assert.equal(created.customer.mobile, '9'); assert.equal(created.source, 'app'); assert.equal(created.jsonFileId, undefined);
  // MongoDB keeps only the searchable record; the quotation itself is Q-VA096.json in Drive
  const rec = await store.get(created._id); assertSlim(rec);
  assert.equal(rec.items, undefined); assert.equal(rec.notes, undefined); assert.equal(rec.company, undefined); assert.equal(rec.grandTotal, '96000.00');
  assert.equal(drive.files.get(rec.jsonFileId).name, 'Q-VA096.json');
  const got = await data(created._id);
  assert.equal(got.refNumber, 'VA096'); assert.equal(got.items[0].amount, '76000.00'); assert.equal(got.customer.mobile, '9'); assert.equal(got.notes, 'n');
  const m = await (await j('GET', '/quotations/' + created._id)).json(); // the record alone (no Drive call)
  assert.equal(m.refNumber, 'VA096'); assert.equal(m.items, undefined); assert.equal(m.jsonFileId, undefined); assert.equal(m.pdfStatus, 'pending');
  let list = await (await j('GET', '/quotations')).json(); assert.equal(list.total, 1); assert.equal(list.rows[0].customer.name, 'JAYANT'); assert.equal(list.rows[0].items, undefined); assert.equal(list.nextCursor, null);
  assert.equal(list.rows[0].seq, undefined); assert.equal(list.rows[0].sortKey, undefined);
  assert.equal((await (await j('GET', '/quotations?q=jay')).json()).rows.length, 1);
  assert.equal((await (await j('GET', '/quotations?q=zzz')).json()).rows.length, 0);
  assert.equal((await (await j('GET', '/quotations?q=' + encodeURIComponent('.*('))).json()).rows.length, 0); // regex characters are literal
  // settings edit must not change the saved quotation
  const s = await (await j('GET', '/settings')).json(); assert.equal(s._id, undefined); s.company.accountNo = '111';
  assert.equal((await j('PUT', '/settings', s)).status, 200);
  assert.equal((await data(created._id)).company.accountNo, '32806512905');
  // edit = a NEW quotation VA096_1; the original stays exactly as it was
  const before1 = await data(created._id); const beforeRec = await store.get(created._id);
  const r1 = await j('PUT', '/quotations/' + created._id, body({ refNumber: 'IGNORED', items: [{ qty: '475', unit: 'kgs', rate: '170' }] }));
  assert.equal(r1.status, 201); const upd = await r1.json();
  assert.equal(upd.refNumber, 'VA096_1'); assert.notEqual(upd._id, created._id); assert.equal(upd.revisionOf, created._id); assert.equal(upd.baseNo, 'VA096');
  assert.equal(upd.grandTotal, '80750.00'); assert.equal(upd.company.accountNo, '111'); assert.equal(upd.items.length, 1);
  assert.deepEqual(await data(created._id), before1); assert.deepEqual(await store.get(created._id), beforeRec);
  // concurrent writes are all kept
  await Promise.all([1, 2, 3, 4, 5].map((i) => j('POST', '/quotations', body({ refNumber: 'C' + i }))));
  list = await (await j('GET', '/quotations?limit=100')).json(); assert.equal(list.total, 7); assert.equal(list.rows[list.rows.length - 1]._id, created._id); // newest first
  assert.ok(list.rows.every((r) => r.pdfStatus === 'pending'));
  // delete + errors
  assert.equal((await j('DELETE', '/quotations/' + created._id)).status, 200);
  assert.equal((await j('DELETE', '/quotations/' + created._id)).status, 404);
  assert.equal((await j('GET', '/quotations/' + created._id)).status, 404);
  assert.equal((await j('GET', `/quotations/${created._id}/data`)).status, 404);
  assert.equal((await j('PUT', '/quotations/nope', body())).status, 404);
  assert.equal((await j('PUT', '/quotations/' + created._id, body())).status, 404); // deleted: nothing to revise
  assert.equal((await j('POST', '/quotations', body({ refNumber: '' }))).status, 400);
  assert.equal((await (await j('GET', '/quotations')).json()).total, 6);
});

test('materials: add, duplicate (also concurrent), validation, sorted list, remove', async (t) => {
  if (skip) return t.skip(skip);
  const before = await (await j('GET', '/materials')).json();
  assert.deepEqual(before.map((m) => m.name), az(before.map((m) => m.name)));
  const r = await j('POST', '/materials', { name: 'Angle Bar', grade: 'IS 2062', workTitle: 'Gate frame', unit: 'kgs' });
  assert.equal(r.status, 201); const m = await r.json(); assert.ok(m._id); assert.equal(m.grade, 'IS 2062'); assert.equal(m.unit, 'kgs'); assert.equal(m.key, undefined);
  assert.equal((await j('POST', '/materials', { name: ' angle bar ', grade: 'is 2062', workTitle: 'gate frame' })).status, 409);
  const race = await Promise.all([1, 2, 3].map(() => j('POST', '/materials', { name: 'Race Rod' })));
  assert.deepEqual(race.map((x) => x.status).sort(), [201, 409, 409]);
  assert.equal((await j('POST', '/materials', { name: 'Angle Bar', grade: 'Other' })).status, 201);
  assert.equal((await j('POST', '/materials', { name: '' })).status, 400);
  assert.equal((await (await j('GET', '/materials')).json()).length, before.length + 3);
  assert.equal((await j('DELETE', '/materials/' + m._id)).status, 200);
  assert.equal((await j('DELETE', '/materials/' + m._id)).status, 404);
});

test('finishes: seeded, add, duplicate, validation, sorted list, remove', async (t) => {
  if (skip) return t.skip(skip);
  const list0 = await (await j('GET', '/finishes')).json();
  for (const n of ['Powder coated', 'Mirror polish', 'Satin / brushed', 'Black matt paint', 'Galvanised']) assert.ok(list0.some((f) => f.name === n), n);
  assert.deepEqual(list0.map((f) => f.name), az(list0.map((f) => f.name)));
  const r = await j('POST', '/finishes', { name: 'Anodised' });
  assert.equal(r.status, 201); const f = await r.json(); assert.equal(f.name, 'Anodised');
  assert.equal((await j('POST', '/finishes', { name: '  anodised ' })).status, 409);
  assert.equal((await j('POST', '/finishes', { name: '' })).status, 400);
  assert.equal((await j('POST', '/finishes', { name: 'x'.repeat(81) })).status, 400);
  const after1 = await (await j('GET', '/finishes')).json();
  assert.equal(after1.length, list0.length + 1); assert.equal(after1[0].name, 'Anodised');
  assert.equal((await j('DELETE', '/finishes/' + f._id)).status, 200);
  assert.equal((await j('DELETE', '/finishes/' + f._id)).status, 404);
});

test('revision numbering: 400 -> 400_1, 400_2; editing 400_1 gives the next free number; concurrent edits all get their own number', async (t) => {
  if (skip) return t.skip(skip);
  const q400 = await (await j('POST', '/quotations', body({ refNumber: '400' }))).json();
  const rev = async (id) => { const r = await j('PUT', '/quotations/' + id, body()); assert.equal(r.status, 201); return r.json(); };
  assert.deepEqual(await (await j('GET', `/quotations/${q400._id}/next-revision`)).json(), { baseNo: '400', refNumber: '400_1' });
  const a = await rev(q400._id); assert.equal(a.refNumber, '400_1');
  const b = await rev(q400._id); assert.equal(b.refNumber, '400_2');
  const c = await rev(a._id); assert.equal(c.refNumber, '400_3'); assert.equal(c.revisionOf, a._id); assert.equal(c.baseNo, '400');
  // only 500 and 500_1 exist: editing 500_1 gives 500_2
  const q500 = await (await j('POST', '/quotations', body({ refNumber: '500' }))).json();
  const d = await rev(q500._id); assert.equal(d.refNumber, '500_1');
  assert.equal((await (await j('GET', `/quotations/${d._id}/next-revision`)).json()).refNumber, '500_2');
  assert.equal((await rev(d._id)).refNumber, '500_2');
  // concurrent saves: the unique index refuses the loser, which retries with the next number
  const q600 = await (await j('POST', '/quotations', body({ refNumber: '600' }))).json();
  const many = await Promise.all([1, 2, 3, 4, 5].map(() => rev(q600._id)));
  assert.deepEqual(many.map((x) => x.refNumber).sort(), ['600_1', '600_2', '600_3', '600_4', '600_5']);
});

test('duplicate quotation number is rejected (also by the unique index, also concurrently)', async (t) => {
  if (skip) return t.skip(skip);
  assert.equal(store.refIndexUnique(), true);
  assert.equal((await j('POST', '/quotations', body({ refNumber: 'DUP1' }))).status, 201);
  const r = await j('POST', '/quotations', body({ refNumber: 'DUP1' })); assert.equal(r.status, 409); assert.match((await r.json()).message, /DUP1 already exists/);
  await assert.rejects(store.models.Quotation.create({ refNumber: 'DUP1' }), (e) => e.code === 11000);
  const race = await Promise.all([1, 2, 3].map(() => j('POST', '/quotations', body({ refNumber: 'DUP2' }))));
  assert.deepEqual(race.map((x) => x.status).sort(), [201, 409, 409]);
});

test('Drive: pictures and JSON on save, PDF after; revision has its own copies; original and its files untouched', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const res = await j('POST', '/quotations', body({ refNumber: '700', items: [{ qty: '1', unit: 'Nos', rate: '5', images: [PNG, PNG] }] }));
  assert.equal(res.status, 201); const q = await res.json();
  assert.equal(q.pdfStatus, 'pending'); assert.equal(q.items[0].images.length, 2);
  assert.deepEqual(Object.keys(q.items[0].images[0]).sort(), ['id', 'mime']); // no data URL, no Drive ID
  const stored = await store.get(q._id); assertSlim(stored);
  const picIds = stored.pictures.map((p) => p.fileId); assert.equal(picIds.length, 2);
  assert.ok(picIds.every((id) => drive.files.get(id).data.equals(PNG_BYTES)));
  assert.deepEqual(stored.pictures.map((p) => p.id), q.items[0].images.map((p) => p.id));
  const json = JSON.parse(drive.files.get(stored.jsonFileId).data.toString());
  assert.equal(json.quotation.refNumber, '700'); assert.equal(json.quotation.items[0].images[0].imageFileId, picIds[0]); assert.equal(json.quotation.pdfFileId, undefined);
  assert.doesNotMatch(JSON.stringify(json), /pass-\d|mongodb:|refresh/i);
  assert.ok(!JSON.stringify(json).includes(PNG.split(',')[1])); // the pictures are separate Drive files, not inside the JSON
  const img = await raw('GET', `/quotations/${q._id}/images/${q.items[0].images[0].id}`);
  assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png'); assert.ok((await bytes(img)).equals(PNG_BYTES));
  assert.equal((await raw('GET', `/quotations/${q._id}/images/nope`)).status, 404);
  assert.equal((await raw('GET', `/quotations/${q._id}/pdf`)).status, 404); // no PDF yet

  // PDF
  let r = await putPdf(q._id, PDF('700')); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { pdfStatus: 'ok', refNumber: '700' });
  const s1 = await store.get(q._id); assertSlim(s1);
  assert.equal(drive.files.get(s1.pdfFileId).name, 'Q-700.pdf'); assert.equal(s1.jsonFileId, stored.jsonFileId);
  const pdf = await raw('GET', `/quotations/${q._id}/pdf`); assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf'); assert.ok((await bytes(pdf)).equals(PDF('700')));
  assert.equal((await (await j('GET', '/quotations/' + q._id)).json()).pdfStatus, 'ok');
  r = await putPdf(q._id, PDF('changed')); assert.equal(r.status, 200); // a saved PDF is never replaced
  assert.ok(drive.files.get(s1.pdfFileId).data.equals(PDF('700')));
  const original = await data(q._id); const originalRec = await store.get(q._id);
  const snapshot = () => JSON.stringify([...drive.files].filter(([id]) => [s1.pdfFileId, s1.jsonFileId, ...picIds].includes(id)));
  const originalFiles = snapshot();

  // edit -> 700_1 with its own picture copies, PDF and JSON
  const shown = await Promise.all(q.items[0].images.map(async (p) => 'data:image/png;base64,' + (await bytes(await raw('GET', `/quotations/${q._id}/images/${p.id}`))).toString('base64')));
  const rv = await (await j('PUT', '/quotations/' + q._id, body({ items: [{ qty: '2', unit: 'Nos', rate: '5', images: shown }] }))).json();
  assert.equal(rv.refNumber, '700_1');
  const s2 = await store.get(rv._id);
  const revPics = s2.pictures.map((p) => p.fileId); assert.equal(revPics.length, 2);
  assert.ok(revPics.every((id) => !picIds.includes(id) && drive.files.has(id)));
  assert.notEqual(s2.pictures[0].id, stored.pictures[0].id);
  assert.equal(drive.files.get(s2.jsonFileId).name, 'Q-700_1.json');
  assert.equal((await putPdf(rv._id, PDF('700_1'))).status, 200);
  const s3 = await store.get(rv._id);
  assert.equal(drive.files.get(s3.pdfFileId).name, 'Q-700_1.pdf'); assert.notEqual(s3.pdfFileId, s1.pdfFileId);
  assert.deepEqual(await data(q._id), original); assert.deepEqual(await store.get(q._id), originalRec); // original quotation unchanged
  assert.equal(snapshot(), originalFiles); // and its Drive files

  // delete removes the record and every Drive file of that quotation (PDF, JSON, pictures), nothing of the original
  assert.equal((await j('DELETE', '/quotations/' + rv._id)).status, 200);
  assert.equal(await store.get(rv._id), null);
  assert.ok([s3.pdfFileId, s3.jsonFileId, ...revPics].every((id) => drive.files.get(id).trashed));
  assert.deepEqual(liveFilesOf('700_1'), []);
  assert.ok([s1.pdfFileId, s1.jsonFileId, ...picIds].every((id) => !drive.files.get(id).trashed));
  // a file already gone from Drive counts as deleted
  drive.files.delete(s1.pdfFileId);
  assert.equal((await j('DELETE', '/quotations/' + q._id)).status, 200);
  assert.equal(await store.get(q._id), null); assert.deepEqual(liveFilesOf('700'), []);
});

test('Drive outage: nothing is saved and nothing is left behind; PDF upload stays pending and can be retried; delete refuses while Drive is down', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive(); drive.fail = true;
  let res = await j('POST', '/quotations', body({ refNumber: '800', items: [{ qty: '1', unit: 'Nos', rate: '5', images: [PNG] }] }));
  assert.equal(res.status, 502); assert.match((await res.json()).message, /Nothing was saved/);
  assert.equal(await store.exists({ refNumber: '800' }), false);
  // Drive fails half-way (after 2 pictures, at the JSON): the 2 pictures are deleted again, no record remains, the number is free
  resetDrive(); drive.failFromPut = 3;
  res = await j('POST', '/quotations', body({ refNumber: '800', items: [{ qty: '1', unit: 'Nos', rate: '5', images: [PNG, PNG] }] }));
  assert.equal(res.status, 502); assert.equal(await store.exists({ refNumber: '800' }), false);
  assert.deepEqual([...drive.files.values()].filter((f) => f.name.startsWith('Q-800')), []);
  // same for an edit: the original stays, no revision record, no files
  resetDrive();
  const q = await (await j('POST', '/quotations', body({ refNumber: '800', items: [{ qty: '1', unit: 'Nos', rate: '5', images: [PNG] }] }))).json();
  drive.failFromPut = drive.puts + 1;
  res = await j('PUT', '/quotations/' + q._id, body()); assert.equal(res.status, 502);
  assert.equal(await store.exists({ refNumber: '800_1' }), false); assert.deepEqual(liveFilesOf('800_1'), []);
  // the PDF upload fails: the quotation stays saved, PDF pending with a message; retry works
  resetDrive(); drive.fail = true;
  let r = await putPdf(q._id, PDF('800')); assert.equal(r.status, 503);
  const b503 = await r.json(); assert.equal(b503.pdfStatus, 'pending'); assert.match(b503.message, /quotation is saved/);
  const g = await (await j('GET', '/quotations/' + q._id)).json(); assert.equal(g.pdfStatus, 'pending'); assert.match(g.pdfMessage, /could not be stored/);
  assert.equal((await j('GET', `/quotations/${q._id}/data`)).status, 502); // the data is in Drive
  drive.fail = false; r = await putPdf(q._id, PDF('800')); assert.equal(r.status, 200);
  // delete is refused while the files cannot be removed (else a restore would bring it back)
  drive.fail = true;
  r = await j('DELETE', '/quotations/' + q._id); assert.equal(r.status, 502); assert.match((await r.json()).message, /was not deleted/);
  assert.ok(await store.get(q._id)); drive.fail = false;
  assert.ok(Q.fileIds(await store.get(q._id)).every((id) => !drive.files.get(id).trashed));
  assert.equal((await j('DELETE', '/quotations/' + q._id)).status, 200);
  assert.deepEqual(liveFilesOf('800'), []);
});

test('restore-from-drive rebuilds missing quotations (made in the app and added PDFs) from the JSON copies', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const q = await (await j('POST', '/quotations', body({ refNumber: '900', items: [{ qty: '3', unit: 'Nos', rate: '7', images: [PNG] }] }))).json();
  assert.equal((await putPdf(q._id, PDF('900'))).status, 200);
  const up = await (await addPdf(PDF('R1'), { refNumber: 'R-UP1', companyName: 'Restore Co', projectName: 'Restore project' })).json();
  const before = await store.get(q._id); const beforeUp = await store.get(up._id);
  await store.models.Quotation.deleteMany({ _id: { $in: [q._id, up._id] } }); // lost in MongoDB
  const r = await (await j('POST', '/quotations/restore-from-drive')).json();
  assert.deepEqual(r.restored.sort(), ['900', 'R-UP1']); assert.equal(r.failed.length, 0);
  const after = await store.get(q._id); assertSlim(after);
  for (const k of ['refNumber', 'grandTotal', 'createdAt', 'pdfFileId', 'jsonFileId', 'pdfStatus', 'pictures', 'customer', 'source']) assert.deepEqual(after[k], before[k], k);
  const afterUp = await store.get(up._id);
  for (const k of ['refNumber', 'customer', 'projectName', 'createdAt', 'pdfFileId', 'jsonFileId', 'pdfStatus', 'source', 'pdfSize']) assert.deepEqual(afterUp[k], beforeUp[k], k);
  assert.equal((await raw('GET', `/quotations/${q._id}/pdf`)).status, 200);
  assert.ok((await bytes(await raw('GET', `/quotations/${up._id}/pdf`))).equals(PDF('R1')));
  assert.equal((await data(q._id)).items[0].qty, '3');
  assert.deepEqual((await (await j('POST', '/quotations/restore-from-drive')).json()).restored, []); // running again restores nothing
  // a broken or foreign JSON file is reported, not imported
  await storage.put('Q-broken.json', Buffer.from('{"format":"aps-quotation","quotation":{"_id":"x"}}'), 'application/json');
  const r2 = await (await j('POST', '/quotations/restore-from-drive')).json();
  assert.equal(r2.failed.length, 1); assert.equal(r2.failed[0].file, 'Q-broken.json');
});

test('a quotation saved before this design (full data in MongoDB) still opens, gets its keys, and is deleted with its files', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const now = new Date().toISOString(); const id = '00000000-0000-4000-8000-000000000001';
  const pic = await storage.put('Q-OLD1-item1-1.png', PNG_BYTES, 'image/png');
  await store.models.Quotation.collection.insertOne({ _id: id, ...body({ refNumber: 'OLD1' }), items: [{ qty: '1', unit: 'Nos', rate: '1', amount: '1.00', images: [{ id: 'p1', mime: 'image/png', imageFileId: pic }] }], company: null, grandTotal: '1.00', createdAt: now, updatedAt: now });
  const g = await data(id);
  assert.equal(g.pdfStatus, 'pending'); assert.equal(g.customer.name, 'JAYANT'); assert.deepEqual(g.items[0].images, [{ id: 'p1', mime: 'image/png' }]);
  assert.ok((await bytes(await raw('GET', `/quotations/${id}/images/p1`))).equals(PNG_BYTES));
  await store.addMissingKeys(); // runs at every server start; only adds fields
  const rec = await store.get(id);
  assert.equal(rec.refKey, 'old1'); assert.equal(rec.source, 'app'); assert.ok(Number.isInteger(rec.seq)); assert.equal(rec.items.length, 1); // its data is untouched
  assert.ok((await (await j('GET', '/quotations?q=old')).json()).rows.some((x) => x._id === id));
  assert.equal((await putPdf(id, PDF('OLD1'))).status, 200); // its PDF upload also writes its JSON copy to Drive
  const withPdf = await store.get(id); assert.equal(drive.files.get(withPdf.jsonFileId).name, 'Q-OLD1.json');
  assert.equal((await j('DELETE', '/quotations/' + id)).status, 200);
  assert.equal(await store.get(id), null); assert.deepEqual(liveFilesOf('OLD1'), []);
});

test('roles: a normal user can create, revise, restore and manage materials and finishes, but gets 403 on every quotation delete; the admin can delete', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const u = (m, p, b) => fetch(base + p, { method: m, headers: { authorization: 'Bearer ' + userToken, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  const q = await (await u('POST', '/quotations', body({ refNumber: 'ROLE1', items: [{ qty: '1', unit: 'Nos', rate: '5', images: [PNG] }] }))).json();
  assert.ok(q._id);
  assert.equal((await putPdf(q._id, PDF('ROLE1'))).status, 200);
  const rev = await u('PUT', '/quotations/' + q._id, body()); assert.equal(rev.status, 201); // user may make revisions
  const mat = await (await u('POST', '/materials', { name: 'Role Rod' })).json(); assert.ok(mat._id); // and add materials
  const fin = await (await u('POST', '/finishes', { name: 'Role Finish' })).json(); assert.ok(fin._id); // and finishes
  assert.equal((await u('POST', '/quotations/restore-from-drive')).status, 200); // and restore from Drive
  // the normal user may remove materials and finishes, with the usual answers for duplicates, bad input and missing ones
  assert.equal((await u('POST', '/materials', { name: ' role rod ' })).status, 409);
  assert.equal((await u('POST', '/materials', { name: '' })).status, 400);
  assert.equal((await u('POST', '/finishes', { name: 'role finish' })).status, 409);
  assert.equal((await u('POST', '/finishes', { name: 'x'.repeat(81) })).status, 400);
  assert.equal((await u('DELETE', '/materials/' + mat._id)).status, 200); assert.equal((await u('DELETE', '/materials/' + mat._id)).status, 404);
  assert.equal((await u('DELETE', '/finishes/' + fin._id)).status, 200); assert.equal((await u('DELETE', '/finishes/' + fin._id)).status, 404);
  assert.ok(!(await (await u('GET', '/materials')).json()).some((m) => m._id === mat._id));
  assert.ok(!(await (await u('GET', '/finishes')).json()).some((f) => f._id === fin._id));
  // ... but no quotation: one made in the app, its revision, an added PDF
  const revQ = await rev.json();
  const up = await (await addPdf(PDF('ROLE-UP'), { refNumber: 'ROLE-UP', companyName: 'Role Co', projectName: 'Role project' }, userToken)).json();
  const all = [q._id, revQ._id, up._id]; const files = (await Promise.all(all.map((id) => store.get(id)))).flatMap(Q.fileIds);
  for (const id of all) { const r = await u('DELETE', '/quotations/' + id); assert.equal(r.status, 403, id); assert.match((await r.json()).message, /Only the admin can delete quotations/); }
  for (const id of all) assert.ok(await store.get(id)); // still there
  assert.ok(files.every((id) => !drive.files.get(id).trashed)); // their Drive files untouched
  // no token: 401 on all of them
  for (const p of ['/quotations/' + q._id, '/materials/x', '/finishes/x']) assert.equal((await fetch(base + p, { method: 'DELETE' })).status, 401, p);
  // the admin can do all of it
  const m2 = await (await j('POST', '/materials', { name: 'Admin Rod' })).json(); const f2 = await (await j('POST', '/finishes', { name: 'Admin Finish' })).json();
  assert.equal((await j('DELETE', '/materials/' + m2._id)).status, 200); assert.equal((await j('DELETE', '/finishes/' + f2._id)).status, 200);
  for (const id of all) assert.equal((await j('DELETE', '/quotations/' + id)).status, 200, id);
  for (const id of all) assert.equal(await store.get(id), null);
  assert.ok(files.every((id) => drive.files.get(id).trashed));
});

test('Add quotation (existing PDF): saved to Drive with its JSON, listed, searchable, opened, not editable; duplicates refused', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const f = { refNumber: 'AR101', companyName: 'Soundarya decorators', projectName: 'Mumbai project' };
  const r = await addPdf(PDF('AR101'), { refNumber: '  AR101 ', companyName: ' Soundarya decorators', projectName: 'Mumbai project ' }, userToken); // any logged-in user may add
  assert.equal(r.status, 201); const up = await r.json();
  assert.equal(up.refNumber, 'AR101'); assert.equal(up.customer.name, 'Soundarya decorators'); assert.equal(up.projectName, 'Mumbai project');
  assert.equal(up.source, 'upload'); assert.equal(up.pdfStatus, 'ok'); assert.equal(up.grandTotal, undefined); assert.equal(up.pdfFileId, undefined);
  assert.equal(up.date, new Date().toISOString().slice(0, 10)); assert.equal(up.pdfSize, PDF('AR101').length);
  const rec = await store.get(up._id); assertSlim(rec);
  assert.equal(drive.files.get(rec.pdfFileId).name, 'Q-AR101.pdf'); assert.ok(drive.files.get(rec.pdfFileId).data.equals(PDF('AR101')));
  const json = JSON.parse(drive.files.get(rec.jsonFileId).data.toString());
  assert.equal(json.kind, 'upload'); assert.equal(json.quotation.refNumber, 'AR101'); assert.equal(json.quotation.customer.name, 'Soundarya decorators');
  // listed (newest first) and found by number, company and project like the other quotations
  const top = (await (await j('GET', '/quotations')).json()).rows[0];
  assert.equal(top._id, up._id); assert.equal(top.source, 'upload'); assert.equal(top.grandTotal, undefined);
  for (const q of ['ar1', 'soundarya', 'MUMBAI']) assert.ok((await (await j('GET', '/quotations?q=' + q)).json()).rows.some((x) => x._id === up._id), q);
  // Open PDF streams it from Drive
  const pdf = await raw('GET', `/quotations/${up._id}/pdf`); assert.equal(pdf.status, 200); assert.ok((await bytes(pdf)).equals(PDF('AR101')));
  // no edit, no data, no PDF replacement
  for (const [m, p] of [['PUT', `/quotations/${up._id}`], ['GET', `/quotations/${up._id}/data`], ['GET', `/quotations/${up._id}/next-revision`]]) {
    const x = await j(m, p, m === 'PUT' ? body() : undefined); assert.equal(x.status, 400, p); assert.match((await x.json()).message, /uploaded (PDF|file)/);
  }
  assert.equal((await putPdf(up._id, PDF('other'))).status, 400);
  // quotation numbers are unique across all quotations: an added PDF, an app quotation and a revision number
  let d = await addPdf(PDF('x'), f); assert.equal(d.status, 409); assert.match((await d.json()).message, /AR101 already exists/);
  assert.equal((await j('POST', '/quotations', body({ refNumber: 'AR101' }))).status, 409);
  const app = await (await j('POST', '/quotations', body({ refNumber: 'AP1' }))).json();
  await j('PUT', '/quotations/' + app._id, body()); // AP1_1
  for (const no of ['AP1', 'AP1_1']) { d = await addPdf(PDF('x'), { ...f, refNumber: no }); assert.equal(d.status, 409, no); }
  assert.equal(drive.files.size, [...drive.files.values()].filter((x) => !x.name.startsWith('Q-AP1.pdf')).length); // no stray uploads for refused numbers
  assert.deepEqual([...drive.files.values()].filter((x) => x.name === 'Q-AP1.pdf' || x.name === 'Q-AP1_1.pdf'), []);
  // a normal user cannot delete it; the admin can, and its PDF and JSON go to the Drive trash
  assert.equal((await fetch(base + '/quotations/' + up._id, { method: 'DELETE', headers: { authorization: 'Bearer ' + userToken } })).status, 403);
  assert.equal((await j('DELETE', '/quotations/' + up._id)).status, 200);
  assert.equal(await store.get(up._id), null); assert.deepEqual(liveFilesOf('AR101'), []);
  assert.equal((await addPdf(PDF('again'), f)).status, 201); // the number is free again
});

test('Add quotation: Drive failure saves nothing; a database failure after the upload deletes the uploaded files again', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const f = { refNumber: 'FAIL1', companyName: 'Fail Co', projectName: 'Fail project' };
  drive.fail = true;
  let r = await addPdf(PDF('F'), f); assert.equal(r.status, 502); assert.match((await r.json()).message, /Nothing was saved/);
  resetDrive(); drive.failFromPut = 2; // the PDF goes up, its JSON copy fails: the PDF is deleted again
  r = await addPdf(PDF('F'), f); assert.equal(r.status, 502);
  assert.equal(await store.exists({ refNumber: 'FAIL1' }), false); assert.deepEqual([...drive.files.values()].filter((x) => x.name.startsWith('Q-FAIL1')), []);
  // the database refuses the record after both uploads: both files are deleted again
  resetDrive();
  const insertRaw = store.insertRaw;
  store.insertRaw = async () => { throw new Error('simulated database failure'); };
  try { r = await addPdf(PDF('F'), f); } finally { store.insertRaw = insertRaw; }
  assert.equal(r.status, 500); assert.doesNotMatch((await r.json()).message, /simulated/); // internal details stay in the log
  assert.equal(await store.exists({ refNumber: 'FAIL1' }), false); assert.deepEqual([...drive.files.values()].filter((x) => x.name.startsWith('Q-FAIL1')), []);
  // two saves of the same number at the same moment: one wins, the other's files are deleted again
  const race = await Promise.all([1, 2].map(() => addPdf(PDF('F'), f)));
  assert.deepEqual(race.map((x) => x.status).sort(), [201, 409]);
  assert.equal([...drive.files.values()].filter((x) => x.name === 'Q-FAIL1.pdf' && !x.trashed).length, 1);
});

test('list order: newest first without a search, natural number order with one; stable cursor paging; clearing the search', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  await store.models.Quotation.deleteMany({});
  const ids = {};
  for (const no of ['1', '2', '3', '10', '11']) ids[no] = (await (await j('POST', '/quotations', body({ refNumber: no, customer: { name: 'Cust ' + 'ABCDE'['12310'.indexOf(no[0])], address: '', mobile: '' } }))).json())._id;
  ids['1_1'] = (await (await j('PUT', '/quotations/' + ids['1'], body())).json())._id; // revisions are new quotations
  ids['2_1'] = (await (await j('PUT', '/quotations/' + ids['2'], body())).json())._id;
  const nos = async (qs) => (await (await j('GET', '/quotations?' + qs)).json()).rows.map((r) => r.refNumber);
  // normal list: the quotation saved last is on top; revisions appear at the top as the newest
  assert.deepEqual(await nos(''), ['2_1', '1_1', '11', '10', '3', '2', '1']);
  const top = (await (await j('GET', '/quotations')).json()).rows[0]; assert.equal(top.revisionOf, ids['2']); assert.equal(top.baseNo, '2');
  // search: ascending natural number order; "1" finds numbers that start with 1 (not 2_1)
  assert.deepEqual(await nos('q=1'), ['1', '1_1', '10', '11']);
  assert.deepEqual(await nos('q=2'), ['2', '2_1']);
  assert.deepEqual(await nos('q=cust'), ['1', '2', '3', '10', '11']); // by company too, in number order (the revisions were saved for JAYANT)
  assert.deepEqual(await nos('q=jayant'), ['1_1', '2_1']);
  // the same creation time: the creation order decides (no random order)
  await store.models.Quotation.updateMany({}, { $set: { createdAt: '2026-01-01T00:00:00.000Z' } });
  assert.deepEqual(await nos(''), ['2_1', '1_1', '11', '10', '3', '2', '1']);
  // paging: every page continues where the last ended, also when a quotation is added between two pages
  const walk = async (q, limit, between) => {
    const seen = []; let cursor = ''; let n = 0;
    do {
      const page = await (await j('GET', `/quotations?limit=${limit}&q=${encodeURIComponent(q)}${cursor ? '&cursor=' + cursor : ''}`)).json();
      seen.push(...page.rows.map((r) => r.refNumber)); cursor = page.nextCursor || '';
      if (n++ === 0 && between) await between();
    } while (cursor);
    return seen;
  };
  assert.deepEqual(await walk('', 2), ['2_1', '1_1', '11', '10', '3', '2', '1']);
  assert.deepEqual(await walk('', 3, () => j('POST', '/quotations', body({ refNumber: '12' }))), ['2_1', '1_1', '11', '10', '3', '2', '1']); // 12 is newer: on a new first page, no repeat, no gap
  assert.deepEqual(await walk('1', 1), ['1', '1_1', '10', '11', '12']);
  assert.deepEqual(await walk('1', 2, () => j('POST', '/quotations', body({ refNumber: '1000' }))), ['1', '1_1', '10', '11', '12', '1000']);
  // clearing the search: a search cursor is not used for the normal list, which starts again newest first
  const sp = await (await j('GET', '/quotations?limit=2&q=1')).json(); assert.ok(sp.nextCursor);
  assert.deepEqual((await (await j('GET', '/quotations?limit=3&cursor=' + sp.nextCursor)).json()).rows.map((r) => r.refNumber), ['1000', '12', '2_1']);
  assert.equal((await j('GET', '/quotations?cursor=not-a-cursor')).status, 200); // a broken cursor starts at the first page
  // the indexes behind both orders and the search
  const names = (await store.models.Quotation.collection.indexes()).map((i) => i.name);
  for (const n of ['newest_first', 'natural_number', 'number_prefix', 'refNumber_1', 'customer.name_1', 'projectName_1', 'seq_unique']) assert.ok(names.includes(n), n);
});

test('size rows and text quantity: saved trimmed without empty rows; a typed amount counts in the total; an old single size still saves', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const items = [
    { materialName: 'MS Pipe', sizes: [' 10X10 ', '', '50x50', '  '], qty: '475', unit: 'kgs', rate: '160', amount: '1' }, // calculated: the 1 is ignored
    { materialName: 'Gate', sizes: ['As per drawing'], qty: '2 sets', unit: 'Nos', rate: '0', amount: '12500.5' }, // typed
    { materialName: 'Old', size: '10 X 10 (sq ft)', qty: '', unit: 'Ls', rate: '2000' }, // saved before the size rows
  ];
  const r = await j('POST', '/quotations', body({ refNumber: 'SZ1', items }));
  assert.equal(r.status, 201); const q = await r.json();
  assert.deepEqual(q.items.map((i) => i.sizes), [['10X10', '50x50'], ['As per drawing'], ['10 X 10 (sq ft)']]);
  assert.deepEqual(q.items.map((i) => i.amount), ['76000.00', '12500.50', '2000.00']);
  assert.equal(q.grandTotal, '90500.50');
  assert.equal((await (await j('GET', '/quotations?q=SZ1')).json()).rows[0].grandTotal, '90500.50');
  const d = await data(q._id); assert.equal(d.items[1].qty, '2 sets'); assert.equal(d.items[1].unit, 'Nos'); assert.equal(d.items[0].size, undefined);
  // refused: an amount that is not a number, 41 rows, a row with a line break
  for (const bad of [{ qty: 'x', amount: 'lots' }, { sizes: Array(41).fill('a') }, { sizes: ['a\nb'] }]) {
    const x = await j('POST', '/quotations', body({ refNumber: 'SZ-BAD', items: [{ materialName: 'X', rate: '1', ...bad }] }));
    assert.equal(x.status, 400, JSON.stringify(bad));
  }
});

test('Add quotation with Word, PowerPoint and Excel files: right name and content type in Drive, file type in the record, PDF preview, download, delete and restore', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const f = (no) => ({ refNumber: no, companyName: 'Office Co', projectName: 'Office project' });
  const cases = [
    ['W1', 'quote.docx', ZIP_DOC('word/document.xml', 'W1'), 'word', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['W2', 'quote.doc', OLE_DOC('W2'), 'word', 'application/msword'],
    ['P1', 'slides.pptx', ZIP_DOC('ppt/presentation.xml'), 'ppt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    ['P2', 'slides.ppt', OLE_DOC(), 'ppt', 'application/vnd.ms-powerpoint'],
    ['X1', 'sheet.xlsx', ZIP_DOC('xl/workbook.xml'), 'excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['X2', 'sheet.xls', OLE_DOC(), 'excel', 'application/vnd.ms-excel'],
  ];
  const ids = {};
  for (const [no, name, buf, type, mime] of cases) {
    const r = await addFile(buf, name, f(no), userToken); assert.equal(r.status, 201, name);
    const up = await r.json(); ids[no] = up._id; const ext = name.split('.').pop();
    assert.equal(up.fileType, type); assert.equal(up.fileExt, ext); assert.equal(up.source, 'upload');
    const rec = await store.get(up._id); assertSlim(rec); assert.equal(rec.fileType, type); assert.equal(rec.fileExt, ext);
    const file = drive.files.get(rec.pdfFileId); assert.equal(file.name, `Q-${no}.${ext}`); assert.equal(file.mimeType, mime); assert.ok(file.data.equals(buf));
    const json = JSON.parse(drive.files.get(rec.jsonFileId).data.toString()); assert.equal(json.quotation.fileExt, ext);
    // download: attachment, never sniffed, its own content type and name; no inline PDF, no data, no edit
    const dl = await raw('GET', `/quotations/${up._id}/file`);
    assert.equal(dl.status, 200); assert.equal(dl.headers.get('content-type'), mime);
    assert.equal(dl.headers.get('content-disposition'), `attachment; filename="Q-${no}.${ext}"`); assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
    assert.ok((await bytes(dl)).equals(buf));
    // open: the preview made from this very file, inline, never sniffed
    assert.equal(up.preview, 'ok'); assert.equal(drive.converts.at(-1).kind, type); assert.ok(drive.converts.at(-1).bytes.equals(buf));
    assert.equal(drive.files.get(rec.previewFileId).name, `Q-${no}-preview.pdf`);
    const open = await raw('GET', `/quotations/${up._id}/pdf`);
    assert.equal(open.status, 200); assert.equal(open.headers.get('content-type'), 'application/pdf'); assert.equal(open.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(open.headers.get('content-disposition'), `inline; filename="Q-${no}-preview.pdf"`);
    assert.equal((await bytes(open)).toString(), `%PDF-1.7 preview of Q-${no}-preview-temp`);
    assert.equal((await j('GET', `/quotations/${up._id}/data`)).status, 400);
    assert.equal((await j('PUT', `/quotations/${up._id}`, body())).status, 400);
  }
  const listed = (await (await j('GET', '/quotations?q=Office')).json()).rows;
  assert.deepEqual(Object.fromEntries(listed.map((r) => [r.refNumber, r.fileType])), { P1: 'ppt', P2: 'ppt', W1: 'word', W2: 'word', X1: 'excel', X2: 'excel' });
  // an added PDF downloads too, and still opens inline
  const pdfUp = await (await addPdf(PDF('PD1'), f('PD1'))).json(); assert.equal(pdfUp.fileType, 'pdf');
  assert.match((await raw('GET', `/quotations/${pdfUp._id}/file`)).headers.get('content-disposition'), /^attachment; filename="Q-PD1\.pdf"$/);
  assert.match((await raw('GET', `/quotations/${pdfUp._id}/pdf`)).headers.get('content-disposition'), /^inline/);
  // an app quotation has no added file
  const app = await (await j('POST', '/quotations', body({ refNumber: 'APP-F' }))).json();
  assert.equal((await raw('GET', `/quotations/${app._id}/file`)).status, 404);
  // numbers stay unique across kinds
  assert.equal((await addFile(ZIP_DOC('xl/workbook.xml'), 'a.xlsx', f('W1'))).status, 409);
  // restore: rebuilt with its kind and its file
  await store.models.Quotation.deleteMany({ _id: ids.W1 });
  const rs = await (await j('POST', '/quotations/restore-from-drive')).json();
  assert.ok(rs.restored.includes('W1')); const back = await store.get(ids.W1); assert.equal(back.fileType, 'word'); assert.equal(back.fileExt, 'docx');
  assert.equal(drive.files.get(back.previewFileId).name, 'Q-W1-preview.pdf'); assert.equal((await raw('GET', `/quotations/${ids.W1}/pdf`)).status, 200);
  assert.equal((await raw('GET', `/quotations/${ids.W1}/file`)).status, 200);
  // the normal user cannot delete; the admin deletes the file and the record
  assert.equal((await fetch(base + '/quotations/' + ids.X1, { method: 'DELETE', headers: { authorization: 'Bearer ' + userToken } })).status, 403);
  for (const no of Object.keys(ids)) { assert.equal((await j('DELETE', '/quotations/' + ids[no])).status, 200, no); assert.equal(await store.get(ids[no]), null); assert.deepEqual(liveFilesOf(no), [], no); }
  assert.deepEqual(tempsLeft(), []);
});

test('Office preview: a failed or timed-out conversion keeps the original; Create preview (admin) retries; delete removes original, preview, JSON and a left-over temp copy', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const f = (no) => ({ refNumber: no, companyName: 'Prev Co', projectName: 'Preview project' });
  const DOCX = ZIP_DOC('word/document.xml', 'PV1');
  // conversion fails: the upload is still saved, the original is downloadable, no temp copy, preview "missing"
  drive.convertFails = true;
  let r = await addFile(DOCX, 'q.docx', f('PV1'), userToken); assert.equal(r.status, 201);
  const up = await r.json();
  assert.equal(up.preview, 'missing'); assert.equal(up.previewMessage, 'Preview not available, download the original.');
  let rec = await store.get(up._id); assertSlim(rec); assert.equal(rec.previewFileId, undefined); assert.ok(drive.files.get(rec.pdfFileId).data.equals(DOCX));
  assert.deepEqual(tempsLeft(), []); assert.deepEqual(liveFilesOf('PV1').map((x) => x.name).sort(), ['Q-PV1.docx', 'Q-PV1.json']);
  const open = await raw('GET', `/quotations/${up._id}/pdf`); assert.equal(open.status, 404); assert.match((await open.json()).message, /Preview not available, download the original/);
  const dl = await raw('GET', `/quotations/${up._id}/file`); assert.equal(dl.status, 200); assert.match(dl.headers.get('content-disposition'), /^attachment; filename="Q-PV1\.docx"$/); assert.ok((await bytes(dl)).equals(DOCX));
  assert.equal((await (await j('GET', '/quotations?q=PV1')).json()).rows[0].preview, 'missing');
  // a time-out is the same: saved, no preview, told why
  drive.convertFails = false; drive.convertTimesOut = true;
  const slow = await (await addFile(ZIP_DOC('ppt/presentation.xml'), 's.pptx', f('PV2'))).json();
  assert.equal(slow.preview, 'missing'); assert.match(slow.previewMessage, /took too long/); assert.ok(await store.get(slow._id)); assert.deepEqual(tempsLeft(), []);
  drive.convertTimesOut = false;
  // retry: admin only; makes the preview from the original in Drive
  assert.equal((await fetch(`${base}/quotations/${up._id}/preview`, { method: 'POST', headers: { authorization: 'Bearer ' + userToken } })).status, 403);
  drive.convertFails = true;
  r = await j('POST', `/quotations/${up._id}/preview`); assert.equal(r.status, 502); assert.equal((await r.json()).preview, 'missing');
  drive.convertFails = false;
  r = await j('POST', `/quotations/${up._id}/preview`); assert.equal(r.status, 200); assert.equal((await r.json()).preview, 'ok');
  assert.ok(drive.converts.at(-1).bytes.equals(DOCX)); // converted from the stored original
  rec = await store.get(up._id); assert.equal(rec.previewMessage, undefined); const previewId = rec.previewFileId;
  r = await j('POST', `/quotations/${up._id}/preview`); assert.equal(r.status, 200); assert.equal((await store.get(up._id)).previewFileId, previewId); // nothing made twice
  const shown = await raw('GET', `/quotations/${up._id}/pdf`); assert.equal(shown.status, 200); assert.match(shown.headers.get('content-disposition'), /^inline/);
  assert.equal((await (await j('GET', '/quotations?q=PV1')).json()).rows[0].preview, 'ok');
  // only added Office files have a preview to make
  const pdfUp = await (await addPdf(PDF('PV3'), f('PV3'))).json(); assert.equal(pdfUp.preview, undefined);
  assert.equal((await j('POST', `/quotations/${pdfUp._id}/preview`)).status, 400);
  const app = await (await j('POST', '/quotations', body({ refNumber: 'PV-APP' }))).json(); assert.equal(app.preview, undefined);
  assert.equal((await j('POST', `/quotations/${app._id}/preview`)).status, 400);
  // a preview removed by hand in Drive: Open says so and Create preview is offered again
  drive.files.get(previewId).trashed = true;
  assert.equal((await raw('GET', `/quotations/${up._id}/pdf`)).status, 404); assert.equal((await store.get(up._id)).previewFileId, undefined);
  assert.equal((await j('POST', `/quotations/${up._id}/preview`)).status, 200);
  // an old upload (from before previews): no preview, retry works
  const oldId = (await (await addFile(OLE_DOC('PV4'), 'old.xls', f('PV4'))).json())._id;
  await store.patch(oldId, { $unset: { previewFileId: 1 } }); assert.equal((await (await j('GET', '/quotations/' + oldId)).json()).preview, 'missing');
  assert.equal((await j('POST', `/quotations/${oldId}/preview`)).status, 200);
  // delete: original, preview, JSON and a temp copy left behind are all removed; Drive down = nothing deleted
  drive.leaveTemp = true; drive.convertFails = true;
  const orphan = await (await addFile(ZIP_DOC('xl/workbook.xml'), 'o.xlsx', f('PV5'))).json();
  drive.leaveTemp = false; drive.convertFails = false;
  assert.deepEqual(liveFilesOf('PV5').map((x) => x.name).sort(), ['Q-PV5-preview-temp', 'Q-PV5.json', 'Q-PV5.xlsx']);
  drive.fail = true;
  assert.equal((await j('DELETE', '/quotations/' + up._id)).status, 502); assert.ok(await store.get(up._id)); assert.equal(liveFilesOf('PV1').length, 3);
  drive.fail = false;
  for (const [no, id] of [['PV1', up._id], ['PV2', slow._id], ['PV4', oldId], ['PV5', orphan._id]]) {
    assert.equal((await j('DELETE', '/quotations/' + id)).status, 200, no); assert.equal(await store.get(id), null); assert.deepEqual(liveFilesOf(no), [], no);
  }
  assert.deepEqual(tempsLeft(), []);
});

test('search by item title and subject: partial, case-insensitive, natural number order, "matched"; MongoDB keeps only the texts; a revision has its own', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const it = (workTitle, o = {}) => ({ qty: '1', unit: 'Nos', rate: '100', materialName: 'MS Pipe', workTitle, description: 'secret detail ' + workTitle, ...o });
  const mk = async (no, items, o = {}) => { const r = await j('POST', '/quotations', body({ refNumber: no, customer: { name: 'Search Co', address: '', mobile: '' }, projectName: 'Plain', items, ...o })); assert.equal(r.status, 201, no); return r.json(); };
  const t10 = await mk('ST10', [it(''), it('  GUTTER  ')], { subject: 'Quotation for roof work' });
  await mk('ST2', [it('Gutter cleaning')]);
  await mk('ST1', [it('')]);
  // MongoDB: the subject and the titles in item order (an item without a title keeps its place), trimmed; no prices or descriptions
  const rec = await store.get(t10._id); assertSlim(rec);
  assert.deepEqual(rec.itemTitles, ['', 'GUTTER']); assert.equal(rec.subject, 'Quotation for roof work');
  assert.equal(rec.items, undefined); assert.ok(!JSON.stringify(rec).includes('secret detail'));
  const search = async (q) => (await (await j('GET', '/quotations?q=' + encodeURIComponent(q))).json()).rows.filter((r) => r.refNumber.startsWith('ST'));
  // partial and case-insensitive; results in natural number order (ST2 before ST10)
  for (const q of ['gut', 'GUT', 'gUtTeR']) {
    const rows = await search(q);
    assert.deepEqual(rows.map((r) => r.refNumber), ['ST2', 'ST10'], q);
    assert.deepEqual(rows.map((r) => r.matched), [{ kind: 'title', item: 1, title: 'GUTTER CLEANING' }, { kind: 'title', item: 2, title: 'GUTTER' }], q);
    assert.equal(rows[0].itemTitles, undefined); assert.equal(rows[0].subject, undefined); // only "matched" is sent
  }
  let rows = await search('ROOF'); assert.deepEqual(rows.map((r) => [r.refNumber, r.matched]), [['ST10', { kind: 'subject' }]]);
  // a match on the number, company or project needs no "matched" line
  rows = await search('st1'); assert.deepEqual(rows.map((r) => r.refNumber), ['ST1', 'ST10']); assert.ok(rows.every((r) => r.matched === undefined));
  rows = await search('search co'); assert.deepEqual(rows.map((r) => r.refNumber), ['ST1', 'ST2', 'ST10']); assert.ok(rows.every((r) => r.matched === undefined));
  // the default subject is searchable too
  rows = await search('for fabrication'); assert.deepEqual(rows.map((r) => [r.refNumber, r.matched?.kind]), [['ST1', 'subject'], ['ST2', 'subject']]);
  // plain text, never a pattern
  for (const q of ['gut.*', '(gut', '[a-z]+', '\\']) { const r = await j('GET', '/quotations?q=' + encodeURIComponent(q)); assert.equal(r.status, 200, q); assert.equal((await r.json()).rows.length, 0, q); }
  // no search: newest first, no "matched"
  const plain = (await (await j('GET', '/quotations?limit=3')).json()).rows; assert.equal(plain[0].refNumber, 'ST1'); assert.ok(plain.every((r) => r.matched === undefined && r.itemTitles === undefined));
  // a revision gets its own titles and subject; the original keeps its own
  const rev = await (await j('PUT', '/quotations/' + t10._id, body({ items: [it('DOWNPIPE')], subject: 'Revised subject' }))).json();
  assert.equal(rev.refNumber, 'ST10_1');
  assert.deepEqual((await store.get(rev._id)).itemTitles, ['DOWNPIPE']); assert.equal((await store.get(rev._id)).subject, 'Revised subject');
  assert.deepEqual((await store.get(t10._id)).itemTitles, ['', 'GUTTER']);
  assert.deepEqual((await search('downpipe')).map((r) => r.refNumber), ['ST10_1']);
  assert.deepEqual((await search('gutter')).map((r) => r.refNumber), ['ST2', 'ST10']);
  // too long titles / subject are refused like before
  assert.equal((await j('POST', '/quotations', body({ refNumber: 'ST-LONG', items: [it('x'.repeat(201))] }))).status, 400);
  assert.equal((await j('POST', '/quotations', body({ refNumber: 'ST-LONG', subject: 'x'.repeat(201) }))).status, 400);
});

test('backfill of the search fields: dry run counts only; --apply fills them from the JSON in Drive; missing/damaged JSON and uploads are left alone', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const { backfillSearchFields } = require('../src/backfill');
  const now = new Date().toISOString();
  const jsonOf = (no, subject, titles) => Buffer.from(JSON.stringify({ format: 'aps-quotation', version: 1, quotation: { refNumber: no, subject, items: titles.map((w) => ({ workTitle: w, rate: '999', description: 'not for MongoDB' })) } }));
  const old = async (no, jsonFileId, extra = {}) => store.insertRaw({ _id: require('crypto').randomUUID(), refNumber: no, date: '2026-01-01', customer: { name: 'Old Co' }, projectName: '', grandTotal: '1.00', createdAt: now, updatedAt: now, source: 'app', pdfStatus: 'pending', ...(jsonFileId && { jsonFileId }), ...extra });
  const a = await old('BF1', await storage.put('Q-BF1.json', jsonOf('BF1', 'QUOTATION FOR FABRICATION WORK', ['GUTTER', ' Railing '])));
  const b = await old('BF2', 'fake-file-gone');
  const c = await old('BF3', await storage.put('Q-BF3.json', Buffer.from('{ damaged'), 'application/json'));
  const legacy = await old('BF4', null, { items: [{ workTitle: 'Old gate', rate: '5' }], subject: 'Legacy subject' }); // data still in MongoDB
  const up = await store.insertRaw({ _id: require('crypto').randomUUID(), refNumber: 'BF5', date: '2026-01-01', customer: { name: 'Old Co' }, projectName: 'P', createdAt: now, updatedAt: now, source: 'upload', pdfStatus: 'ok', fileType: 'word', fileExt: 'docx' });
  const before = await store.models.Quotation.find({}).lean();
  // dry run: counts and reports, changes nothing
  const lines = []; const dry = await backfillSearchFields({ log: (l) => lines.push(l) });
  assert.equal(dry.applied, false); assert.ok(dry.changed >= 2, 'BF1 and BF4 would change');
  assert.ok(dry.missingJson.includes('BF2')); assert.ok(dry.unreadable.includes('BF3')); assert.ok(!dry.missingJson.includes('BF5') && !dry.unreadable.includes('BF5'));
  assert.ok(dry.uploadsSkipped >= 1); assert.ok(lines.some((l) => /BF2/.test(l)) && lines.some((l) => /BF3/.test(l)));
  assert.deepEqual(await store.models.Quotation.find({}).lean(), before, 'a dry run changes nothing');
  assert.equal((await store.get(a._id)).itemTitles, undefined);
  // apply: fills the two fields, nothing else changes, nothing is deleted
  const done = await backfillSearchFields({ apply: true });
  assert.equal(done.applied, true); assert.equal(done.changed, dry.changed);
  const A = await store.get(a._id); assert.deepEqual(A.itemTitles, ['GUTTER', 'RAILING']); // old titles are stored in capitals too assert.equal(A.subject, 'QUOTATION FOR FABRICATION WORK');
  assert.equal(A.items, undefined); assert.ok(!JSON.stringify(A).includes('not for MongoDB')); assert.equal(A.grandTotal, '1.00');
  assert.deepEqual((await store.get(legacy._id)).itemTitles, ['OLD GATE']); assert.equal((await store.get(legacy._id)).subject, 'Legacy subject');
  assert.equal((await store.get(b._id)).itemTitles, undefined); assert.equal((await store.get(c._id)).itemTitles, undefined);
  assert.equal((await store.get(up._id)).itemTitles, undefined); assert.equal((await store.get(up._id)).subject, undefined);
  assert.equal(await store.models.Quotation.countDocuments(), before.length);
  assert.ok(drive.files.get(a.jsonFileId) && !drive.files.get(a.jsonFileId).trashed); // Drive untouched
  // now found by title; a second run has nothing left to do
  const found = (await (await j('GET', '/quotations?q=railing')).json()).rows; assert.deepEqual(found.map((r) => [r.refNumber, r.matched]), [['BF1', { kind: 'title', item: 2, title: 'RAILING' }]]);
  assert.equal((await backfillSearchFields()).changed, 0);
  // Drive down: reported per quotation, nothing changed
  await store.models.Quotation.updateOne({ _id: a._id }, { $unset: { itemTitles: 1, subject: 1 } });
  drive.fail = true; const down = await backfillSearchFields({ apply: true }); drive.fail = false;
  assert.ok(down.driveErrors.some((x) => x.no === 'BF1' && /simulated outage/.test(x.reason))); assert.equal((await store.get(a._id)).itemTitles, undefined);
  for (const d of [a, b, c, legacy, up]) await store.remove(d._id);
});

test('item titles are always UPPER CASE (trimmed, spaces collapsed, no control characters); the subject is kept as typed', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const it = (workTitle) => ({ qty: '1', unit: 'Nos', rate: '100', materialName: 'MS Pipe', workTitle });
  const r = await j('POST', '/quotations', body({ refNumber: 'UC1', subject: 'Quotation for Roof Work', items: [it('  gutter   and\tdown pipe  '), it('Ständer straße'), it('')] }));
  assert.equal(r.status, 201); const q = await r.json();
  assert.deepEqual(q.items.map((x) => x.workTitle), ['GUTTER AND DOWN PIPE', 'STÄNDER STRASSE', '']);
  assert.equal(q.subject, 'Quotation for Roof Work'); // not forced to capitals
  const rec = await store.get(q._id); assert.deepEqual(rec.itemTitles, ['GUTTER AND DOWN PIPE', 'STÄNDER STRASSE', '']); assert.equal(rec.subject, 'Quotation for Roof Work');
  const stored = JSON.parse(drive.files.get(rec.jsonFileId).data.toString()).quotation; assert.equal(stored.items[0].workTitle, 'GUTTER AND DOWN PIPE');
  assert.equal((await data(q._id)).items[1].workTitle, 'STÄNDER STRASSE');
  // search stays case-insensitive
  const rows = (await (await j('GET', '/quotations?q=down%20pipe')).json()).rows; assert.deepEqual(rows.map((x) => [x.refNumber, x.matched]), [['UC1', { kind: 'title', item: 1, title: 'GUTTER AND DOWN PIPE' }]]);
  assert.equal((await (await j('GET', '/quotations?q=roof%20WORK')).json()).rows.find((x) => x.refNumber === 'UC1').matched.kind, 'subject');
  // control characters are refused; tabs and line breaks are only spaces
  for (const bad of ['A\u0000B', 'A\u0007B', 'A\u001bB']) assert.equal((await j('POST', '/quotations', body({ refNumber: 'UC-BAD', items: [it(bad)] }))).status, 400, JSON.stringify(bad));
  assert.equal((await j('POST', '/quotations', body({ refNumber: 'UC-BAD', items: [it(['x'])] }))).status, 400);
  // a revision stores its titles in capitals too
  const rev = await (await j('PUT', '/quotations/' + q._id, body({ items: [it('railing')] }))).json(); assert.deepEqual((await store.get(rev._id)).itemTitles, ['RAILING']);
});

test('Add quotation with subject and topics: saved in MongoDB and in the JSON (topics in capitals), shown, found by search with "matched", restored; the file is unchanged', async (t) => {
  if (skip) return t.skip(skip);
  resetDrive();
  const f = (no, o = {}) => ({ refNumber: no, companyName: 'Topic Co', projectName: 'Topic project', ...o });
  const DOCX = ZIP_DOC('word/document.xml', 'TP1');
  let r = await addFile(DOCX, 'q.docx', f('TP1', { subject: 'Roof work for Block A', topics: JSON.stringify(['gutter', '  down   pipe ', '', 'Ridge cap']) }), userToken);
  assert.equal(r.status, 201); const up = await r.json();
  assert.equal(up.subject, 'Roof work for Block A'); assert.deepEqual(up.topics, ['GUTTER', 'DOWN PIPE', 'RIDGE CAP']);
  const rec = await store.get(up._id); assertSlim(rec);
  assert.deepEqual(rec.itemTitles, ['GUTTER', 'DOWN PIPE', 'RIDGE CAP']); assert.equal(rec.subject, 'Roof work for Block A');
  assert.ok(drive.files.get(rec.pdfFileId).data.equals(DOCX)); // the file itself is unchanged
  const json = JSON.parse(drive.files.get(rec.jsonFileId).data.toString()).quotation;
  assert.equal(json.subject, 'Roof work for Block A'); assert.deepEqual(json.topics, ['GUTTER', 'DOWN PIPE', 'RIDGE CAP']);
  const m = await (await j('GET', '/quotations/' + up._id)).json(); assert.deepEqual(m.topics, ['GUTTER', 'DOWN PIPE', 'RIDGE CAP']); assert.equal(m.subject, 'Roof work for Block A');
  // a PDF with topics too; one without any (older clients send none)
  await addPdf(PDF('TP2'), f('TP2', { topics: JSON.stringify(['Gutter guard']) }));
  const plain = await (await addPdf(PDF('TP10'), f('TP10'))).json(); assert.deepEqual(plain.topics, []); assert.equal(plain.subject, '');
  // search: partial, lower case, natural number order, "matched" for topics and subject; topics shown in the list
  const search = async (q) => (await (await j('GET', '/quotations?q=' + encodeURIComponent(q))).json()).rows.filter((x) => x.refNumber.startsWith('TP'));
  let rows = await search('gutt');
  assert.deepEqual(rows.map((x) => [x.refNumber, x.matched]), [['TP1', { kind: 'title', item: 1, title: 'GUTTER' }], ['TP2', { kind: 'title', item: 1, title: 'GUTTER GUARD' }]]);
  assert.deepEqual(rows[0].topics, ['GUTTER', 'DOWN PIPE', 'RIDGE CAP']); assert.equal(rows[0].itemTitles, undefined);
  rows = await search('pipe'); assert.deepEqual(rows.map((x) => [x.refNumber, x.matched]), [['TP1', { kind: 'title', item: 2, title: 'DOWN PIPE' }]]);
  rows = await search('block a'); assert.deepEqual(rows.map((x) => [x.refNumber, x.matched]), [['TP1', { kind: 'subject' }]]);
  rows = await search('topic co'); assert.deepEqual(rows.map((x) => x.refNumber), ['TP1', 'TP2', 'TP10']); assert.ok(rows.every((x) => !x.matched));
  // validation: too many topics, control characters, not a list, too long subject; nothing saved
  const many = JSON.stringify(Array.from({ length: 41 }, (_, i) => 'T' + i));
  for (const [o, why] of [[{ topics: many }, /At most 40 topics/], [{ topics: JSON.stringify(['ok', 'bad\u0000']) }, /Topic 2/], [{ topics: '{not json' }, /Topics must be a list/], [{ topics: JSON.stringify('x') }, /Topics must be a list/], [{ subject: 's'.repeat(201) }, /Subject is too long/], [{ subject: 'two\nlines' }, /Subject must be one line/]]) {
    const res = await addFile(ZIP_DOC('word/document.xml'), 'x.docx', f('TP-BAD', o)); assert.equal(res.status, 400, JSON.stringify(o)); assert.match((await res.json()).message, why);
  }
  assert.equal(await store.exists({ refNumber: 'TP-BAD' }), false); assert.deepEqual(liveFilesOf('TP-BAD'), []);
  assert.equal((await addFile(ZIP_DOC('word/document.xml'), 'x.docx', f('TP-40', { topics: JSON.stringify(Array.from({ length: 40 }, (_, i) => 'T' + i)) }))).status, 201);
  // restore from Drive brings the topics and subject back
  await store.models.Quotation.deleteMany({ _id: up._id });
  const rs = await (await j('POST', '/quotations/restore-from-drive')).json(); assert.ok(rs.restored.includes('TP1'));
  const back = await store.get(up._id); assert.deepEqual(back.itemTitles, ['GUTTER', 'DOWN PIPE', 'RIDGE CAP']); assert.equal(back.subject, 'Roof work for Block A');
});
