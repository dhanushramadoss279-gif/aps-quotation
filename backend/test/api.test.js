'use strict';
// Tests that need no database: validation, money maths, login gate, security headers, error handling.
// The empty MONGODB_URI stops dotenv from loading a real connection string from backend/.env into this test.
Object.assign(process.env, { APP_PASSWORD: 'test-password-123', MONGODB_URI: '' });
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
async function withServer(fn) {
  const server = createApp().listen(0); const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.close(); }
}
const login = async (base, password = 'test-password-123') => fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });

test('HTTP: headers, 404s and validation errors without touching the database', async () => withServer(async (base) => {
  const h = await fetch(base + '/api/health'); assert.equal(h.status, 200);
  assert.ok(h.headers.get('x-content-type-options')); assert.ok(h.headers.get('content-security-policy'));
  const { token } = await (await login(base)).json();
  const H = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  assert.equal((await fetch(base + '/api/quotations/not-an-id', { headers: H })).status, 404);
  assert.equal((await fetch(base + '/api/nope', { headers: H })).status, 404);
  const r = await fetch(base + '/api/quotations', { method: 'POST', headers: H, body: JSON.stringify({ items: [] }) });
  assert.equal(r.status, 400); assert.match((await r.json()).message, /date|reference|item/i);
  assert.equal((await fetch(base + '/api/quotations', { method: 'POST', headers: H, body: '{bad' })).status, 400);
  // without a database the data routes answer 503 with a clear message (no hang, no crash, no secrets)
  const d = await fetch(base + '/api/materials', { headers: H }); assert.equal(d.status, 503);
  assert.match((await d.json()).message, /MONGODB_URI is not set/);
}));

test('login gate: password -> signed token, 401 without it, rate limit', async () => withServer(async (base) => {
  assert.equal((await fetch(base + '/api/health')).status, 200);
  for (const p of ['/api/quotations', '/api/materials', '/api/finishes', '/api/settings']) assert.equal((await fetch(base + p)).status, 401, p);
  assert.equal((await fetch(base + '/api/quotations', { method: 'POST' })).status, 401);
  const ok = await login(base); assert.equal(ok.status, 200);
  const { token, expiresIn } = await ok.json();
  assert.match(token, /^\d+\.[\w-]+$/); assert.equal(expiresIn, 43200); assert.equal(ok.headers.get('set-cookie'), null);
  const get = (t) => fetch(base + '/api/quotations/not-an-id', { headers: { authorization: 'Bearer ' + t } });
  assert.equal((await get(token)).status, 404); // passed the gate
  // tampered, forged or expired tokens are refused
  const [exp, sig] = token.split('.');
  assert.equal((await get(`${Number(exp) + 999}.${sig}`)).status, 401);
  assert.equal((await get(`${exp}.AAAA`)).status, 401);
  assert.equal((await get('1.' + sig)).status, 401);
  assert.equal((await fetch(base + '/api/quotations/x', { headers: { authorization: token } })).status, 401); // must be "Bearer <token>"
  assert.equal((await login(base, '')).status, 401);
  // 10 attempts per 15 minutes per IP (the 2 logins above count): 8 more are answered, then 429
  for (let i = 0; i < 8; i++) assert.equal((await login(base, 'wrong' + i)).status, 401);
  assert.equal((await login(base)).status, 429);
}));

test('login refuses everything when APP_PASSWORD is not set', async () => {
  const saved = process.env.APP_PASSWORD; process.env.APP_PASSWORD = '';
  try {
    await withServer(async (base) => {
      assert.equal((await login(base, '')).status, 503);
      assert.equal((await fetch(base + '/api/quotations', { headers: { authorization: 'Bearer 9999999999.x' } })).status, 503);
    });
  } finally { process.env.APP_PASSWORD = saved; }
});

test('public /privacy page: served by the SPA fallback without login (needs a frontend build)', async (t) => {
  const dist = require('path').join(__dirname, '..', '..', 'frontend', 'dist', 'index.html');
  if (!require('fs').existsSync(dist)) return t.skip('frontend/dist not built');
  await withServer(async (base) => {
    for (const p of ['/privacy', '/privacy/']) {
      const r = await fetch(base + p); assert.equal(r.status, 200, p);
      assert.match(r.headers.get('content-type'), /text\/html/); assert.match(await r.text(), /<div id="root">/);
    }
    assert.equal((await fetch(base + '/api/privacy')).status, 401); // the API itself stays behind the login
  });
});
