'use strict';
// Tests that need no database: validation, money maths, security headers, error handling.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');
const V = require('../src/validate');
const { lineAmount, totals } = require('../src/money');

const good = () => ({ refNumber: 'VA096', date: '2026-11-30', customer: { name: 'X', address: '', mobile: '' }, gstPercent: '0', notes: '', items: [{ qty: '475', unit: 'kgs', rate: '160' }, { qty: '', unit: 'Ls', rate: '20000' }] });

test('money is decimal-safe', () => {
  assert.equal(lineAmount('475', '160', 'kgs'), '76000.00');
  assert.equal(lineAmount('', '20000', 'Ls'), '20000.00');
  assert.equal(lineAmount('0.1', '0.2', 'x'), '0.02');
  assert.deepEqual(totals(['76000.00', '34500.00'], '18'), { subtotal: '110500.00', gstAmount: '19890.00', grandTotal: '130390.00' });
});
test('server recalculates amounts and ignores client totals', () => {
  const b = good(); b.items[0].amount = '1'; b.grandTotal = '1';
  const q = V.quotation(b, null);
  assert.equal(q.items[0].amount, '76000.00'); assert.equal(q.grandTotal, '96000.00');
});
test('validation rejects bad input', () => {
  const bad = (f) => { const b = good(); f(b); assert.throws(() => V.quotation(b, null), V.ValidationError); };
  bad((b) => { b.refNumber = ''; }); bad((b) => { b.items = []; }); bad((b) => { b.items[0].rate = 'abc'; }); bad((b) => { b.date = 'yesterday'; });
  bad((b) => { b.gstPercent = '150'; }); bad((b) => { b.items[0].images = ['http://evil/x.png']; }); bad((b) => { b.customer.name = ''; });
  bad((b) => { b.items[0].images = ['data:image/svg+xml;base64,AAAA']; });
});
test('HTTP: headers, 404s and validation errors without touching the database', async () => {
  const server = createApp().listen(0); const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const h = await fetch(base + '/api/health'); assert.equal(h.status, 200);
    assert.ok(h.headers.get('x-content-type-options')); assert.ok(h.headers.get('content-security-policy'));
    assert.equal((await fetch(base + '/api/quotations/not-an-id')).status, 404);
    assert.equal((await fetch(base + '/api/nope')).status, 404);
    const r = await fetch(base + '/api/quotations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ items: [] }) });
    assert.equal(r.status, 400); assert.match((await r.json()).message, /date|reference|item/i);
    assert.equal((await fetch(base + '/api/quotations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' })).status, 400);
  } finally { server.close(); }
});
