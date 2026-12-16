'use strict';
// Tests that need no database: validation, money maths, login gate, security headers, error handling.
// The empty MONGODB_URI stops dotenv from loading a real connection string from backend/.env into this test.
const ACCOUNTS = { ADMIN_USERNAME: 'boss', ADMIN_PASSWORD: 'admin-pass-123', USER_USERNAME: 'staff', USER_PASSWORD: 'user-pass-456' };
Object.assign(process.env, { ...ACCOUNTS, APP_PASSWORD: '', MONGODB_URI: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', GOOGLE_REFRESH_TOKEN: '', GOOGLE_ACCOUNT_EMAIL: '', GOOGLE_DRIVE_FOLDER_ID: '' });
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/server');
const V = require('../src/validate');
const Q = require('../src/quotations');
const R = require('../src/revisions');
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
const login = async (base, username = 'boss', password = 'admin-pass-123') => fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });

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

test('login: two accounts, role in the signed token, /api/me, 401 without or with a bad token, rate limit', async () => withServer(async (base) => {
  assert.equal((await fetch(base + '/api/health')).status, 200);
  for (const p of ['/api/quotations', '/api/materials', '/api/finishes', '/api/settings', '/api/me']) assert.equal((await fetch(base + p)).status, 401, p);
  assert.equal((await fetch(base + '/api/quotations', { method: 'POST' })).status, 401);
  // admin (username case and outer spaces ignored)
  const a = await login(base, ' BOSS ', 'admin-pass-123'); assert.equal(a.status, 200);
  const admin = await a.json(); assert.equal(admin.role, 'admin'); assert.equal(admin.username, 'boss'); assert.equal(admin.expiresIn, 43200); assert.equal(a.headers.get('set-cookie'), null);
  assert.match(admin.token, /^\d+\.admin\.[\w-]+\.[\w-]+$/);
  // normal user
  const user = await (await login(base, 'staff', 'user-pass-456')).json(); assert.equal(user.role, 'user'); assert.equal(user.username, 'staff');
  const me = (t) => fetch(base + '/api/me', { headers: { authorization: 'Bearer ' + t } });
  assert.deepEqual(await (await me(admin.token)).json(), { username: 'boss', role: 'admin' });
  assert.deepEqual(await (await me(user.token)).json(), { username: 'staff', role: 'user' });
  // tampered tokens: role changed to admin, username swapped, expiry moved, signature changed -> 401
  const [exp, role, uname, sig] = user.token.split('.');
  assert.equal(role, 'user');
  assert.equal((await me(`${exp}.admin.${uname}.${sig}`)).status, 401); // the role is signed
  assert.equal((await me(`${exp}.admin.${admin.token.split('.')[2]}.${sig}`)).status, 401);
  assert.equal((await me(`${Number(exp) + 999}.${role}.${uname}.${sig}`)).status, 401);
  assert.equal((await me(`${exp}.${role}.${uname}.AAAA`)).status, 401);
  assert.equal((await me(`${exp}.${role}.${uname}`)).status, 401);
  assert.equal((await me(`1.${role}.${uname}.${sig}`)).status, 401); // expired
  assert.equal((await fetch(base + '/api/me', { headers: { authorization: user.token } })).status, 401); // must be "Bearer <token>"
  // wrong password / wrong username / the other account's password / empty -> 401 with one generic message
  for (const [u, p] of [['boss', 'wrong'], ['staff', 'admin-pass-123'], ['boss', 'user-pass-456'], ['nobody', 'admin-pass-123'], ['', '']]) {
    const r = await login(base, u, p); assert.equal(r.status, 401, u + '/' + p); assert.equal((await r.json()).message, 'Wrong username or password.');
  }
  // 10 attempts per 15 minutes per IP (the 7 logins above count): 3 more are answered, then 429
  for (let i = 0; i < 3; i++) assert.equal((await login(base, 'boss', 'wrong' + i)).status, 401);
  assert.equal((await login(base)).status, 429);
}));

test('only the admin can delete quotations; materials and finishes are open to both roles (checked before any database work)', async () => withServer(async (base) => {
  const tok = async (u, p) => (await (await login(base, u, p)).json()).token;
  const admin = await tok('boss', 'admin-pass-123'); const user = await tok('staff', 'user-pass-456');
  const id = '11111111-2222-3333-4444-555555555555';
  const del = (p, t) => fetch(base + p, { method: 'DELETE', headers: t ? { authorization: 'Bearer ' + t } : {} });
  // a quotation (made in the app, a revision or an added PDF: all the same route) and any other DELETE route
  for (const p of [`/api/quotations/${id}`, '/api/quotations/not-an-id', '/api/anything-new/1', '/api/materials/1/extra']) {
    const r = await del(p, user); assert.equal(r.status, 403, p); assert.match((await r.json()).message, /Only the admin can delete quotations/);
  }
  // materials and finishes: the normal user passes the role check too (the missing test database answers 503)
  for (const p of ['/api/materials/1', '/api/finishes/1', '/api/materials/1/']) { assert.equal((await del(p, user)).status, 503, p); assert.equal((await del(p, admin)).status, 503, p); }
  for (const p of [`/api/quotations/${id}`, '/api/materials/1', '/api/finishes/1', '/api/anything-new/1']) assert.equal((await del(p)).status, 401, p); // no token
  assert.equal((await del(`/api/quotations/${id}`, admin)).status, 503); // the admin passes the role check
  // a normal user may still read and write (validation answers, not 403)
  assert.equal((await fetch(base + '/api/quotations', { method: 'POST', headers: { authorization: 'Bearer ' + user, 'content-type': 'application/json' }, body: '{}' })).status, 400);
}));

test('login refuses everything when an account variable is missing, or both usernames are the same', async () => {
  const saved = { ...ACCOUNTS };
  const tryAll = async (expectMsg) => withServer(async (base) => {
    const r = await login(base); assert.equal(r.status, 503); assert.match((await r.json()).message, expectMsg);
    assert.equal((await fetch(base + '/api/quotations', { headers: { authorization: 'Bearer 9999999999.admin.Ym9zcw.x' } })).status, 503);
    assert.equal((await fetch(base + '/api/me', { headers: { authorization: 'Bearer x' } })).status, 503);
  });
  try {
    for (const k of Object.keys(ACCOUNTS)) {
      Object.assign(process.env, saved); process.env[k] = '';
      await tryAll(new RegExp(`not configured.*${k}`));
      process.env[k] = '   '; await tryAll(new RegExp(k)); // spaces only count as missing
    }
    Object.assign(process.env, saved); process.env.USER_USERNAME = ' Boss ';
    await tryAll(/must be different/);
  } finally { Object.assign(process.env, saved); }
});

test('auth unit: constant-time check returns the right role; tokens carry no password', () => {
  const auth = require('../src/auth');
  assert.deepEqual(auth.checkLogin('boss', 'admin-pass-123'), { username: 'boss', role: 'admin' });
  assert.deepEqual(auth.checkLogin('STAFF', 'user-pass-456'), { username: 'staff', role: 'user' });
  assert.equal(auth.checkLogin('boss', 'admin-pass-123 '), null); // passwords are exact
  assert.equal(auth.checkLogin(undefined, undefined), null);
  const t = auth.issueToken({ username: 'staff', role: 'user' });
  assert.doesNotMatch(t + Buffer.from(t.split('.')[2], 'base64url').toString(), /pass/);
  assert.deepEqual(auth.readToken(t), { username: 'staff', role: 'user' });
  assert.equal(auth.readToken(auth.issueToken({ username: 'staff', role: 'admin' })), null); // a role must belong to its username
  process.env.USER_PASSWORD = 'changed'; try { assert.equal(auth.readToken(t), null); } finally { process.env.USER_PASSWORD = ACCOUNTS.USER_PASSWORD; } // changing a value signs everyone out
});

// ---------- revisions, pictures, PDF upload checks, Drive error hygiene (no database, no Drive)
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
  assert.match(q.items[0].images[0].id, /^[0-9a-f-]{36}$/); assert.equal(q.items[0].images[0].mime, 'image/png');
  assert.ok(q.items[0].images[0].bytes.equals(Buffer.from(PNG.split(',')[1], 'base64'))); assert.equal(q.items[0].images[0].dataUrl, undefined); // bytes for Drive, no data URL kept
});

test('API view of a record hides Drive IDs; pictures and files are found by id', () => {
  const doc = { _id: 'x', refNumber: '1', customer: { name: 'C' }, pdfFileId: 'p', jsonFileId: 'j', seq: 3, sortKey: '011', refKey: '1', pictures: [{ id: 'a', mime: 'image/png', fileId: 'f' }] };
  const v = Q.meta(doc);
  for (const k of ['pdfFileId', 'jsonFileId', 'pictures', 'seq', 'sortKey', 'refKey']) assert.equal(v[k], undefined, k);
  assert.equal(v.pdfStatus, 'pending'); assert.equal(v.source, 'app'); assert.deepEqual(v.customer, { name: 'C' });
  assert.equal(Q.findPicture(doc, 'a').fileId, 'f'); assert.equal(Q.findPicture(doc, 'zzz'), null);
  // a record saved before this design keeps its Drive pictures inside the items; they are found too
  const old = { _id: 'y', items: [{ images: [{ id: 'b', mime: 'image/jpeg', imageFileId: 'g' }] }], pdfFileId: 'p2' };
  assert.equal(Q.findPicture(old, 'b').fileId, 'g'); assert.deepEqual(Q.fileIds(old), ['p2', 'g']);
  assert.deepEqual(Q.fileIds(doc), ['p', 'j', 'f']);
  const j = Q.jsonFor({ ...doc, items: [{ qty: '1', images: [{ id: 'a', mime: 'image/png', imageFileId: 'f' }] }], pdfStatus: 'ok' });
  assert.equal(j.quotation.pdfFileId, undefined); assert.equal(j.quotation.jsonFileId, undefined); assert.equal(j.quotation.pdfStatus, undefined); assert.equal(j.quotation.seq, undefined);
  assert.equal(j.quotation.items[0].images[0].imageFileId, 'f');
});

test('natural number order: 1, 1_1, 2, 3, 10, 11 and 400, 400_1, 400_2, 400_10 (original before its revisions)', () => {
  const order = (l) => [...l].sort((a, b) => (R.naturalKey(a) < R.naturalKey(b) ? -1 : R.naturalKey(a) > R.naturalKey(b) ? 1 : 0));
  assert.deepEqual(order(['11', '10', '3', '2', '1_1', '1', '2_1']), ['1', '1_1', '2', '2_1', '3', '10', '11']);
  assert.deepEqual(order(['400_10', '400_2', '400', '400_1']), ['400', '400_1', '400_2', '400_10']);
  assert.deepEqual(order(['VA100', 'va96', 'VA096_1', 'AR101']), ['AR101', 'va96', 'VA096_1', 'VA100']); // case ignored, leading zeros ignored
  assert.ok(R.naturalKey('99999999999999') > R.naturalKey('100')); // long numbers too
});

test('Add quotation fields: trimmed, required, limited', () => {
  assert.deepEqual(Q.uploadFields({ refNumber: '  AR101 ', companyName: ' Soundarya decorators ', projectName: 'Mumbai project ' }), { refNumber: 'AR101', companyName: 'Soundarya decorators', projectName: 'Mumbai project', subject: '', topics: [] });
  // subject as typed (one line); topics in capitals, trimmed and collapsed, empty rows dropped
  assert.deepEqual(Q.uploadFields({ refNumber: 'A1', companyName: 'C', projectName: 'P', subject: ' Roof Work ', topics: JSON.stringify([' gutter ', '', 'down  pipe']) }),
    { refNumber: 'A1', companyName: 'C', projectName: 'P', subject: 'Roof Work', topics: ['GUTTER', 'DOWN PIPE'] });
  assert.deepEqual(Q.uploadFields({ refNumber: 'A1', companyName: 'C', projectName: 'P', topics: ['x'] }).topics, ['X']);
  for (const b of [{ companyName: 'a', projectName: 'b' }, { refNumber: ' ', companyName: 'a', projectName: 'b' }, { refNumber: '1', projectName: 'b' }, { refNumber: '1', companyName: 'a' }, { refNumber: ['1'], companyName: 'a', projectName: 'b' }]) {
    assert.throws(() => Q.uploadFields(b), V.ValidationError, JSON.stringify(b));
  }
  assert.throws(() => Q.uploadFields({ refNumber: 'x'.repeat(41), companyName: 'a', projectName: 'b' }), /too long/);
  assert.throws(() => Q.uploadFields({ refNumber: '1', companyName: 'a'.repeat(201), projectName: 'b' }), /too long/);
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
  assert.equal((await fetch(base + `/api/quotations/${id}/data`)).status, 401);
}));

test('Add quotation upload: PDF, Word, PowerPoint and Excel by extension AND header; macro files, wrong headers, other types and >10 MB refused (checked before the database)', async () => withServer(async (base) => {
  const { token: userTok } = await (await login(base, 'staff', 'user-pass-456')).json(); // a normal user may add
  const fields = { refNumber: 'AR101', companyName: 'Soundarya decorators', projectName: 'Mumbai project' };
  const add = (buf, name = 'q.pdf', f = fields, tok = userTok, type = 'application/octet-stream') => { const fd = new FormData(); for (const [k, v] of Object.entries(f)) fd.append(k, v); if (buf) fd.append('file', new Blob([buf], { type }), name); return fetch(`${base}/api/quotations/upload`, { method: 'POST', headers: tok ? { authorization: 'Bearer ' + tok } : {}, body: fd }); };
  const msg = async (r) => (await r.json()).message;
  const PK = Buffer.from([0x50, 0x4b, 0x03, 0x04]); const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const zip = (part, extra = '') => Buffer.concat([PK, Buffer.from(`..${part}..${extra}`)]);
  const pdf = (extra = '') => Buffer.from('%PDF-1.4\n' + extra + '%%EOF');
  // accepted (whatever MIME type the browser sends): only now the (missing) database is needed -> 503
  const good = [['q.pdf', pdf()], ['q.docx', zip('word/document.xml')], ['q.DOC', Buffer.concat([OLE, Buffer.from('x')])], ['q.pptx', zip('ppt/presentation.xml')],
    ['q.ppt', Buffer.concat([OLE, Buffer.from('x')])], ['q.xlsx', zip('xl/workbook.xml')], ['q.xls', Buffer.concat([OLE, Buffer.from('x')])]];
  for (const [name, buf] of good) { const r = await add(buf, name, fields, userTok, 'text/plain'); assert.equal(r.status, 503, name); }
  // macro files: refused by name, and a renamed macro file by its macro part
  for (const name of ['q.docm', 'q.pptm', 'q.xlsm', 'q.XLSM']) { const r = await add(zip('word/document.xml'), name); assert.equal(r.status, 400, name); assert.match(await msg(r), /macros/); }
  let r = await add(zip('word/document.xml', 'word/vbaProject.bin'), 'q.docx'); assert.equal(r.status, 400); assert.match(await msg(r), /macros/);
  r = await add(Buffer.concat([OLE, Buffer.from('_VBA_PROJECT_CUR', 'utf16le')]), 'q.xls'); assert.equal(r.status, 400); assert.match(await msg(r), /macros/);
  // wrong header for the extension (also a PDF renamed .docx, a .docx renamed .xlsx, a ZIP that is no Office file)
  for (const [name, buf] of [['q.pdf', Buffer.from('<html>not a pdf')], ['q.docx', pdf()], ['q.xlsx', zip('word/document.xml')], ['q.pptx', zip('other.txt')], ['q.doc', zip('word/document.xml')], ['q.xls', pdf()]]) {
    r = await add(buf, name); assert.equal(r.status, 400, name); assert.match(await msg(r), /%PDF|does not match/, name);
  }
  // other types and names without an extension
  for (const name of ['q.txt', 'q.html', 'q.exe', 'q.zip', 'q.rtf', 'q.odt', 'q', 'q.pdf.exe']) { r = await add(pdf(), name); assert.equal(r.status, 400, name); assert.match(await msg(r), /Only PDF, Word/, name); }
  // too large (any type)
  for (const name of ['q.pdf', 'q.docx']) { r = await add(Buffer.concat([name.endsWith('pdf') ? pdf() : zip('word/document.xml'), Buffer.alloc(10 * 1024 * 1024)]), name); assert.equal(r.status, 413, name); assert.match(await msg(r), /10 MB/); }
  r = await add(Buffer.alloc(0), 'q.docx'); assert.equal(r.status, 400);
  r = await add(null); assert.equal(r.status, 400);
  for (const k of Object.keys(fields)) { r = await add(pdf(), 'q.pdf', { ...fields, [k]: '   ' }); assert.equal(r.status, 400, k); assert.match(await msg(r), /required/); }
  r = await add(pdf(), 'q.pdf', { ...fields, refNumber: 'x'.repeat(41) }); assert.equal(r.status, 400); assert.match(await msg(r), /too long/);
  r = await add(pdf(), 'q.pdf', { ...fields, refNumber: 'x'.repeat(3000) }); assert.equal(r.status, 400); // over the multipart field limit
  assert.equal((await add(pdf(), 'q.pdf', fields, '')).status, 401); // behind the login
  for (const p of ['/api/quotations/11111111-2222-3333-4444-555555555555/file']) assert.equal((await fetch(base + p)).status, 401, p);
}));

test('size rows, quantity text and the amount rule (validation)', () => {
  const item = (it) => V.quotation({ ...good(), items: [{ rate: '0', ...it }] }, null).items[0];
  // rows: trimmed, empty rows dropped, at most 40, one line each, max 120 characters; an old single size becomes row a) unchanged
  assert.deepEqual(item({ sizes: [' 10X10 ', '', '50x50', ' '] }).sizes, ['10X10', '50x50']);
  assert.deepEqual(item({ size: '10 X 10 (sq ft)' }).sizes, ['10 X 10 (sq ft)']); assert.equal(item({ size: 'x' }).size, undefined);
  assert.deepEqual(item({}).sizes, []); assert.equal(item({ sizes: Array(40).fill('a') }).sizes.length, 40);
  for (const bad of [{ sizes: Array(41).fill('a') }, { sizes: 'a' }, { sizes: ['a\nb'] }, { sizes: ['x'.repeat(121)] }, { sizes: [{ a: 1 }] }]) assert.throws(() => item(bad), V.ValidationError, JSON.stringify(bad).slice(0, 40));
  // quantity: plain text, trimmed, max 40, one line
  assert.equal(item({ qty: ' 2 sets ' }).qty, '2 sets');
  for (const bad of [{ qty: 'x'.repeat(41) }, { qty: 'a\tb' }, { unit: 'x'.repeat(21) }]) assert.throws(() => item(bad), V.ValidationError);
  // a plain number is calculated exactly as before (a sent amount is ignored); Ls = rate
  assert.equal(item({ qty: '475', unit: 'kgs', rate: '160', amount: '1' }).amount, '76000.00');
  assert.equal(item({ qty: '2 sets', unit: 'Ls', rate: '2000', amount: '5' }).amount, '2000.00');
  // text: the typed amount is used (2 decimals; empty = 0.00), and the totals add it up
  assert.equal(item({ qty: '2 sets', unit: 'Nos', rate: '100', amount: '1234.5' }).amount, '1234.50');
  assert.equal(item({ qty: 'As per drawing', amount: '' }).amount, '0.00');
  for (const amount of ['abc', '1.234', '-5', '1e5']) assert.throws(() => item({ qty: '2 sets', amount }), V.ValidationError, amount);
  const q = V.quotation({ ...good(), gstPercent: '18', items: [{ qty: '10', unit: 'kgs', rate: '100' }, { qty: '1 lot', amount: '500.25' }] }, null);
  assert.deepEqual([q.subtotal, q.gstAmount, q.grandTotal], ['1500.25', '270.05', '1770.30']);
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
