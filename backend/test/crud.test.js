'use strict';
// End-to-end API tests against a real MongoDB. They run only when TEST_MONGODB_URI is set, e.g. a local
// mongod or a SEPARATE Atlas test database (the tests delete everything in that database). Otherwise they are skipped;
// api.test.js still covers everything that needs no database.
//   PowerShell:  $env:TEST_MONGODB_URI = "mongodb://127.0.0.1:27017/aps_test" ; npm test
const TEST_URI = process.env.TEST_MONGODB_URI || '';
Object.assign(process.env, { APP_PASSWORD: 'test-password-123', MONGODB_URI: TEST_URI });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');
const store = require('../src/store');

const skip = TEST_URI ? '' : 'TEST_MONGODB_URI is not set';
let server; let base; let token;
before(async () => {
  if (skip) return;
  await store.connect({ seed: false });
  await Promise.all(Object.values(store.models).map((M) => M.deleteMany({}))); // start from an empty test database
  await store.seed();
  server = createApp().listen(0); base = `http://127.0.0.1:${server.address().port}/api`;
  token = (await (await fetch(base + '/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'test-password-123' }) })).json()).token;
});
after(async () => { server?.close(); if (!skip) await store.close().catch(() => {}); });

const j = (m, p, b) => fetch(base + p, { method: m, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
const body = (o = {}) => ({ refNumber: 'VA096', date: '2026-11-30', customer: { name: 'JAYANT', address: 'Blr', mobile: '9' }, gstPercent: '0', notes: 'n', items: [{ qty: '475', unit: 'kgs', rate: '160', materialName: 'MS Pipe' }, { qty: '', unit: 'Ls', rate: '20000' }], ...o });
const az = (names) => [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

test('seed, create, read, edit, search, delete, settings snapshot', async (t) => {
  if (skip) return t.skip(skip);
  const mats = await (await j('GET', '/materials')).json(); assert.equal(mats.length, 16);
  assert.equal(mats.find((m) => m.name === 'Metal Sheet').unit, 'sq ft'); assert.equal(mats.find((m) => m.name === 'Transport charges').unit, 'Ls');
  assert.equal(mats[0].key, undefined);
  assert.equal((await (await j('GET', '/finishes')).json()).length, 5);
  const created = await (await j('POST', '/quotations', body())).json();
  assert.match(created._id, /^[0-9a-f-]{36}$/); assert.equal(created.grandTotal, '96000.00'); assert.equal(created.company.name, 'APS Fabrication'); assert.equal(created.__v, undefined);
  const got = await (await j('GET', '/quotations/' + created._id)).json();
  assert.equal(got.refNumber, 'VA096'); assert.equal(got.items[0].amount, '76000.00'); assert.equal(got.customer.mobile, '9');
  let list = await (await j('GET', '/quotations')).json(); assert.equal(list.total, 1); assert.equal(list.rows[0].customer.name, 'JAYANT'); assert.equal(list.rows[0].items, undefined);
  assert.equal((await (await j('GET', '/quotations?q=jay')).json()).rows.length, 1);
  assert.equal((await (await j('GET', '/quotations?q=zzz')).json()).rows.length, 0);
  assert.equal((await (await j('GET', '/quotations?q=' + encodeURIComponent('.*('))).json()).rows.length, 0); // regex characters are literal
  // settings edit must not change the saved quotation
  const s = await (await j('GET', '/settings')).json(); assert.equal(s._id, undefined); s.company.accountNo = '111';
  assert.equal((await j('PUT', '/settings', s)).status, 200);
  assert.equal((await (await j('GET', '/quotations/' + created._id)).json()).company.accountNo, '32806512905');
  // edit
  const upd = await (await j('PUT', '/quotations/' + created._id, body({ items: [{ qty: '475', unit: 'kgs', rate: '170' }] }))).json();
  assert.equal(upd.grandTotal, '80750.00'); assert.equal(upd.createdAt, created.createdAt); assert.equal(upd.company.accountNo, '111'); assert.equal(upd.items.length, 1);
  // concurrent writes are all kept
  await Promise.all([1, 2, 3, 4, 5].map((i) => j('POST', '/quotations', body({ refNumber: 'C' + i }))));
  list = await (await j('GET', '/quotations?limit=100')).json(); assert.equal(list.total, 6); assert.equal(list.rows[list.rows.length - 1]._id, created._id); // newest first
  // delete + errors
  assert.equal((await j('DELETE', '/quotations/' + created._id)).status, 200);
  assert.equal((await j('DELETE', '/quotations/' + created._id)).status, 404);
  assert.equal((await j('GET', '/quotations/' + created._id)).status, 404);
  assert.equal((await j('PUT', '/quotations/nope', body())).status, 404);
  assert.equal((await j('POST', '/quotations', body({ refNumber: '' }))).status, 400);
  assert.equal((await (await j('GET', '/quotations')).json()).total, 5);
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
