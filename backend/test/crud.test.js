'use strict';
// Real end-to-end API test against the file storage (temporary data file).
const os = require('os'); const path = require('path'); const fs = require('fs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aps-'));
process.env.DATA_FILE = path.join(tmp, 'db.json');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');

const body = (o = {}) => ({ refNumber: 'VA096', date: '2026-11-30', customer: { name: 'JAYANT', address: 'Blr', mobile: '9' }, gstPercent: '0', notes: 'n', items: [{ qty: '475', unit: 'kgs', rate: '160', materialName: 'MS Pipe' }, { qty: '', unit: 'Ls', rate: '20000' }], ...o });

test('create, read, edit, search, delete, persistence, settings snapshot', async () => {
  const server = createApp().listen(0); const base = `http://127.0.0.1:${server.address().port}/api`;
  const j = (m, p, b) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  try {
    const mats = await (await j('GET', '/materials')).json(); assert.equal(mats.length, 16);
    assert.equal(mats.find((m) => m.name === 'Metal Sheet').unit, 'sq ft'); assert.equal(mats.find((m) => m.name === 'Transport charges').unit, 'Ls');
    const created = await (await j('POST', '/quotations', body())).json();
    assert.ok(created._id); assert.equal(created.grandTotal, '96000.00'); assert.equal(created.company.name, 'APS Fabrication');
    assert.equal((await (await j('GET', '/quotations/' + created._id)).json()).refNumber, 'VA096');
    let list = await (await j('GET', '/quotations')).json(); assert.equal(list.total, 1); assert.equal(list.rows[0].customer.name, 'JAYANT');
    assert.equal((await (await j('GET', '/quotations?q=jay')).json()).rows.length, 1);
    assert.equal((await (await j('GET', '/quotations?q=zzz')).json()).rows.length, 0);
    // settings edit must not change the saved quotation
    const s = await (await j('GET', '/settings')).json(); s.company.accountNo = '111';
    assert.equal((await j('PUT', '/settings', s)).status, 200);
    assert.equal((await (await j('GET', '/quotations/' + created._id)).json()).company.accountNo, '32806512905');
    // edit
    const e = body({ items: [{ qty: '475', unit: 'kgs', rate: '170' }] });
    const upd = await (await j('PUT', '/quotations/' + created._id, e)).json();
    assert.equal(upd.grandTotal, '80750.00'); assert.equal(upd.createdAt, created.createdAt); assert.equal(upd.company.accountNo, '111');
    // data survives in the file
    assert.equal(JSON.parse(fs.readFileSync(process.env.DATA_FILE, 'utf8')).quotations.length, 1);
    // concurrent writes are all kept
    await Promise.all([1, 2, 3, 4, 5].map((i) => j('POST', '/quotations', body({ refNumber: 'C' + i }))));
    assert.equal((await (await j('GET', '/quotations?limit=100')).json()).total, 6);
    // delete + errors
    assert.equal((await j('DELETE', '/quotations/' + created._id)).status, 200);
    assert.equal((await j('DELETE', '/quotations/' + created._id)).status, 404);
    assert.equal((await j('GET', '/quotations/' + created._id)).status, 404);
    assert.equal((await j('PUT', '/quotations/nope', body())).status, 404);
    assert.equal((await j('POST', '/quotations', body({ refNumber: '' }))).status, 400);
    assert.equal((await (await j('GET', '/quotations')).json()).total, 5);
  } finally { server.close(); }
});

test('materials: add, duplicate, validation, sorted list, remove', async () => {
  const server = createApp().listen(0); const base = `http://127.0.0.1:${server.address().port}/api`;
  const j = (m, p, b) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  try {
    const before = await (await j('GET', '/materials')).json();
    const names = before.map((m) => m.name); assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
    const r = await j('POST', '/materials', { name: 'Angle Bar', grade: 'IS 2062', workTitle: 'Gate frame', unit: 'kgs' });
    assert.equal(r.status, 201); const m = await r.json(); assert.ok(m._id); assert.equal(m.grade, 'IS 2062'); assert.equal(m.unit, 'kgs');
    assert.equal((await j('POST', '/materials', { name: ' angle bar ', grade: 'is 2062', workTitle: 'gate frame' })).status, 409);
    assert.equal((await j('POST', '/materials', { name: 'Angle Bar', grade: 'Other' })).status, 201);
    assert.equal((await j('POST', '/materials', { name: '' })).status, 400);
    assert.equal((await (await j('GET', '/materials')).json()).length, before.length + 2);
    assert.equal((await j('DELETE', '/materials/' + m._id)).status, 200);
    assert.equal((await j('DELETE', '/materials/' + m._id)).status, 404);
    assert.equal((await (await j('GET', '/materials')).json()).length, before.length + 1);
  } finally { server.close(); }
});

test('finishes: seeded, add, duplicate, validation, sorted list, remove', async () => {
  const server = createApp().listen(0); const base = `http://127.0.0.1:${server.address().port}/api`;
  const j = (m, p, b) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  try {
    const before = await (await j('GET', '/finishes')).json();
    for (const n of ['Powder coated', 'Mirror polish', 'Satin / brushed', 'Black matt paint', 'Galvanised']) assert.ok(before.some((f) => f.name === n), n);
    const names = (l) => l.map((f) => f.name);
    assert.deepEqual(names(before), [...names(before)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
    const r = await j('POST', '/finishes', { name: 'Anodised' });
    assert.equal(r.status, 201); const f = await r.json(); assert.ok(f._id); assert.equal(f.name, 'Anodised');
    assert.equal((await j('POST', '/finishes', { name: '  anodised ' })).status, 409);
    assert.equal((await j('POST', '/finishes', { name: '' })).status, 400);
    assert.equal((await j('POST', '/finishes', { name: 'x'.repeat(81) })).status, 400);
    const after = await (await j('GET', '/finishes')).json();
    assert.equal(after.length, before.length + 1); assert.equal(after[0].name, 'Anodised');
    assert.deepEqual(names(after), [...names(after)].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
    assert.equal((await j('DELETE', '/finishes/' + f._id)).status, 200);
    assert.equal((await j('DELETE', '/finishes/' + f._id)).status, 404);
    assert.equal((await (await j('GET', '/finishes')).json()).length, before.length);
  } finally { server.close(); }
});
