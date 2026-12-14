'use strict';
// Tests that need no database: validation, money maths, login gate, security headers, error handling.
// The empty MONGODB_URI stops dotenv from loading a real connection string from backend/.env into this test.
Object.assign(process.env, { APP_PASSWORD: 'test-password-123', MONGODB_URI: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', GOOGLE_REFRESH_TOKEN: '', GOOGLE_DRIVE_FOLDER_ID: '' });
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

// ---------- revisions, pictures, PDF upload checks, Drive error hygiene (no database, no Drive)
const R = require('../src/revisions');
const Q = require('../src/quotations');
const storage = require('../src/storage');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

test('revision numbers: base without trailing _<digits>, highest + 1', () => {
  assert.equal(R.baseOf('400'), '400'); assert.equal(R.baseOf('400_1'), '400'); assert.equal(R.baseOf('400_12'), '400'); assert.equal(R.baseOf('VA096'), 'VA096');
  assert.equal(R.baseOf('A_B'), 'A_B'); // only digits count as a revision
  assert.equal(R.nextNumber('400', ['400']), '400_1');
  assert.equal(R.nextNumber('400', ['400', '400_1']), '400_2');
  assert.equal(R.nextNumber(R.baseOf('400_1'), ['400', '400_1']), '400_2'); // editing 400_1 -> next free for base 400
  assert.equal(R.nextNumber('400', ['400', '400_1', '400_7', '4000_9', '400_x', '1400_8']), '400_8');
  assert.ok(R.familyRegex('A.1').test('A.1_2')); assert.ok(!R.familyRegex('A.1').test('AX1_2')); // regex characters are literal
});

test('pictures: JPEG/PNG/WebP up to 2 MB, real content only', () => {
  assert.equal(V.picture(PNG, 'p').mime, 'image/png');
  assert.equal(V.picture('data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]).toString('base64'), 'p').mime, 'image/jpeg');
  assert.equal(V.picture('data:image/webp;base64,' + Buffer.from('RIFF\0\0\0\0WEBPVP8 ').toString('base64'), 'p').mime, 'image/webp');
  assert.throws(() => V.picture(PNG.replace('image/png', 'image/jpeg'), 'p'), /not a valid JPEG/); // label and bytes disagree
  assert.throws(() => V.picture('data:image/gif;base64,R0lGODlh', 'p'), /JPEG, PNG or WebP/);
  const big = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(2 * 1024 * 1024)]).toString('base64');
  assert.throws(() => V.picture(big, 'p'), /max 2 MB/);
  const q = V.quotation({ ...good(), items: [{ qty: '1', unit: 'Nos', rate: '1', images: [PNG] }] }, null);
  assert.match(q.items[0].images[0].id, /^[0-9a-f-]{36}$/); assert.equal(q.items[0].images[0].mime, 'image/png'); assert.equal(q.items[0].images[0].dataUrl, PNG);
});

test('API view hides Drive IDs and picture data; old data-URL pictures are still readable', () => {
  const doc = { _id: 'x', refNumber: '1', pdfFileId: 'p', jsonFileId: 'j', items: [{ images: [PNG, { id: 'a', mime: 'image/png', imageFileId: 'f' }, { id: 'b', mime: 'image/png', dataUrl: PNG }] }] };
  const v = Q.toApi(doc);
  assert.equal(v.pdfFileId, undefined); assert.equal(v.jsonFileId, undefined); assert.equal(v.pdfStatus, 'pending');
  assert.deepEqual(v.items[0].images, [{ id: 'L0-0', mime: 'image/png' }, { id: 'a', mime: 'image/png' }, { id: 'b', mime: 'image/png' }]);
  assert.deepEqual(Q.findPicture(doc, 'L0-0').bytes.subarray(1, 4).toString(), 'PNG');
  assert.equal(Q.findPicture(doc, 'a').fileId, 'f'); assert.equal(Q.findPicture(doc, 'zzz'), null);
  const j = Q.jsonFor({ ...doc, pdfStatus: 'ok' });
  assert.equal(j.quotation.pdfFileId, undefined); assert.equal(j.quotation.pdfStatus, undefined); assert.equal(j.quotation.items[0].images[1].imageFileId, 'f');
});

test('Drive errors never carry tokens; missing settings give a clear 503', async () => {
  const raw = Object.assign(new Error('invalid_grant'), { config: { headers: { Authorization: 'Bearer ya29.SECRET' } }, response: { status: 400, data: { error: 'invalid_grant', error_description: 'Bad Request' } } });
  const e = storage.cleanError(raw);
  assert.equal(e.config, undefined); assert.equal(e.response, undefined); assert.doesNotMatch(e.message, /ya29|SECRET/); assert.match(e.message, /get-drive-token/);
  assert.doesNotMatch(storage.cleanError(new Error('token ya29.abc.def leaked')).message, /ya29/);
  assert.equal(storage.configured(), false);
  await assert.rejects(storage.put('x', Buffer.from('x'), 'text/plain'), (er) => er.status === 503 && /GOOGLE_CLIENT_ID/.test(er.message) && /not configured/.test(er.message));
});

test('PDF upload: only application/pdf with a %PDF header, max 10 MB (checked before the database)', async () => withServer(async (base) => {
  const { token } = await (await login(base)).json();
  const id = '11111111-2222-3333-4444-555555555555';
  const up = (blob, field = 'pdf', path = id) => { const fd = new FormData(); if (blob) fd.append(field, blob, 'q.pdf'); return fetch(`${base}/api/quotations/${path}/pdf`, { method: 'PUT', headers: { authorization: 'Bearer ' + token }, body: fd }); };
  const msg = async (r) => (await r.json()).message;
  let r = await up(new Blob(['hello, not a pdf'], { type: 'application/pdf' })); assert.equal(r.status, 400); assert.match(await msg(r), /%PDF/);
  r = await up(new Blob(['%PDF-1.4 but text'], { type: 'text/plain' })); assert.equal(r.status, 400); assert.match(await msg(r), /application\/pdf/);
  r = await up(null); assert.equal(r.status, 400);
  r = await up(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'other'); assert.equal(r.status, 400);
  r = await up(new Blob([Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(10 * 1024 * 1024)])], { type: 'application/pdf' })); assert.equal(r.status, 413); assert.match(await msg(r), /10 MB/);
  r = await up(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'pdf', 'not-an-id'); assert.equal(r.status, 404);
  // a real-looking PDF passes the checks and only then needs the database (503 here, as there is none)
  r = await up(new Blob(['%PDF-1.4\n%%EOF'], { type: 'application/pdf' })); assert.equal(r.status, 503);
  assert.equal((await fetch(`${base}/api/quotations/${id}/pdf`, { method: 'PUT' })).status, 401); // behind the login
  for (const p of [`/api/quotations/${id}/pdf`, `/api/quotations/${id}/images/a`, `/api/quotations/${id}/next-revision`]) assert.equal((await fetch(base + p)).status, 401, p);
  assert.equal((await fetch(base + '/api/quotations/restore-from-drive', { method: 'POST' })).status, 401);
}));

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
