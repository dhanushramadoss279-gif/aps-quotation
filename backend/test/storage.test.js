'use strict';
// Account lock of src/storage.js, tested with an in-memory fake Drive client placed under the real account check.
// No network: the OAuth client is built from dummy values and never used.
Object.assign(process.env, { GOOGLE_CLIENT_ID: 'dummy-client', GOOGLE_CLIENT_SECRET: 'dummy-secret', GOOGLE_REFRESH_TOKEN: 'dummy-refresh', GOOGLE_ACCOUNT_EMAIL: 'owner@example.com', GOOGLE_DRIVE_FOLDER_ID: '' });
const test = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../src/storage');

/** Fake Drive: `account` is who the token belongs to; `aboutFails` makes the next about.get calls fail like a network error. */
function fakeDrive() {
  const f = { account: 'owner@example.com', aboutFails: 0, aboutCalls: 0, fileCalls: 0, files: new Map(), n: 0, createDelay: 0, exportFails: false, exportBytes: null, exports: [] };
  const file = (id) => { const x = f.files.get(id); if (!x || x.trashed) throw Object.assign(new Error('File not found'), { response: { status: 404, data: { error: { message: 'File not found' } } } }); return x; };
  const read = async (s) => { const c = []; for await (const p of s) c.push(p); return Buffer.concat(c); };
  const counted = (fn) => async (...a) => { f.fileCalls++; return fn(...a); };
  f.client = {
    about: { get: async ({ fields }) => {
      f.aboutCalls++; assert.equal(fields, 'user(emailAddress)');
      if (f.aboutFails > 0) { f.aboutFails--; throw Object.assign(new Error('getaddrinfo ENOTFOUND www.googleapis.com'), { code: 'ENOTFOUND' }); }
      return { data: { user: { emailAddress: f.account } } };
    } },
    files: {
      create: counted(async ({ requestBody, media }) => { if (f.createDelay) await new Promise((r) => setTimeout(r, f.createDelay)); const id = 'id' + String(++f.n).padStart(10, '0'); f.files.set(id, { ...requestBody, data: media ? await read(media.body) : null, trashed: false }); return { data: { id } }; }),
      update: counted(async ({ fileId, requestBody, media }) => { const x = file(fileId); Object.assign(x, requestBody || {}); if (media) x.data = await read(media.body); return { data: { id: fileId } }; }),
      get: counted(async ({ fileId, alt }, opts) => { const x = file(fileId); if (alt !== 'media') return { data: { id: fileId, trashed: x.trashed } }; return { data: opts?.responseType === 'stream' ? require('stream').Readable.from([x.data]) : x.data }; }),
      export: counted(async ({ fileId, mimeType }) => {
        const x = file(fileId); f.exports.push({ name: x.name, from: x.mimeType, to: mimeType });
        if (f.exportFails) throw Object.assign(new Error('Request failed'), { response: { status: 500, data: { error: { message: 'Export failed' } } } });
        return { data: f.exportBytes || Buffer.from('%PDF-1.7 export of ' + x.name) };
      }),
      delete: counted(async ({ fileId }) => { file(fileId); f.files.delete(fileId); return { data: {} }; }),
      list: counted(async ({ q }) => ({ data: { files: [...f.files].filter(([, x]) => !x.trashed && (q.includes("in parents") ? (x.parents || []).length : x.mimeType === 'application/vnd.google-apps.folder')).map(([id, x]) => ({ id, name: x.name, mimeType: x.mimeType })) } })),
    },
  };
  storage.setClientFactory(() => f.client);
  return f;
}
const readAll = async (s) => { const c = []; for await (const p of s) c.push(p); return Buffer.concat(c); };
const withEmail = async (email, fn) => { const saved = process.env.GOOGLE_ACCOUNT_EMAIL; process.env.GOOGLE_ACCOUNT_EMAIL = email; try { await fn(); } finally { process.env.GOOGLE_ACCOUNT_EMAIL = saved; storage.setClientFactory(null); } };

test('right account: every operation works and the account is checked only once', async () => {
  const f = fakeDrive();
  const id = await storage.put('a.txt', Buffer.from('one'), 'text/plain');
  assert.equal(await storage.replace(id, Buffer.from('two'), 'text/plain'), id);
  assert.equal((await readAll(await storage.get(id))).toString(), 'two');
  assert.equal((await storage.getBuffer(id)).toString(), 'two');
  assert.equal(await storage.exists(id), true);
  assert.deepEqual((await storage.list('a')).map((x) => x.name), ['a.txt']);
  await storage.remove(id); assert.equal(await storage.exists(id), false);
  assert.equal(f.aboutCalls, 1); // cached after the first successful check
  assert.deepEqual(await storage.accountStatus(), { ok: true, expected: 'ow***@example.com', actual: 'ow***@example.com' });
  storage.setClientFactory(null);
});

test('wrong account: put, replace, get, remove, list (and the rest) are refused; nothing reaches Drive', async () => {
  const f = fakeDrive();
  const id = await storage.put('keep.txt', Buffer.from('original'), 'text/plain'); // stored while the right account was used
  storage.setClientFactory(() => f.client); f.account = 'intruder@other.org'; const before = f.fileCalls;
  const refused = (e) => e.wrongAccount === true && e.status === 503 && /locked to ow\*\*\*@example\.com/.test(e.message) && /belongs to in\*\*\*@other\.org/.test(e.message) && !/intruder|owner@/.test(e.message);
  await assert.rejects(storage.put('x.txt', Buffer.from('x'), 'text/plain'), refused);
  await assert.rejects(storage.replace(id, Buffer.from('changed'), 'text/plain'), refused);
  await assert.rejects(storage.get(id), refused);
  await assert.rejects(storage.getBuffer(id), refused);
  await assert.rejects(storage.remove(id), refused);
  await assert.rejects(storage.remove(id, { permanent: true }), refused);
  await assert.rejects(storage.exists(id), refused);
  await assert.rejects(storage.list(''), refused);
  await assert.rejects(storage.folderId(), refused);
  assert.equal(f.fileCalls, before); // not a single file request was sent
  assert.equal(f.files.get(id).data.toString(), 'original'); assert.equal(f.files.get(id).trashed, false); // nothing changed or deleted
  assert.equal(f.files.size, 2); // only the folder and the earlier file: nothing uploaded
  assert.equal(f.aboutCalls, 2); // the mismatch is remembered, not asked again for each call
  const st = await storage.accountStatus(); assert.equal(st.ok, false); assert.equal(st.actual, 'in***@other.org'); assert.equal(st.expected, 'ow***@example.com');
  storage.setClientFactory(null);
});

test('missing GOOGLE_ACCOUNT_EMAIL means Drive is not configured', async () => withEmail('', async () => {
  const f = fakeDrive();
  assert.equal(storage.configured(), false); assert.deepEqual(storage.missing(), ['GOOGLE_ACCOUNT_EMAIL']);
  await assert.rejects(storage.put('x', Buffer.from('x'), 'text/plain'), (e) => e.notConfigured === true && /GOOGLE_ACCOUNT_EMAIL/.test(e.message));
  await withEmail('   ', async () => { assert.equal(storage.configured(), false); });
  assert.equal(f.aboutCalls + f.fileCalls, 0);
}));

test('case and spaces in the email are ignored', async () => {
  for (const [setting, account] of [[' Owner@Example.COM ', 'owner@example.com'], ['owner @ example.com', 'OWNER@EXAMPLE.COM'], ['owner@example.com', ' Owner@Example.com ']]) {
    await withEmail(setting, async () => {
      const f = fakeDrive(); f.account = account;
      assert.ok(await storage.put('ok.txt', Buffer.from('ok'), 'text/plain'), `${setting} vs ${account}`);
    });
  }
  await withEmail('owner@example.com', async () => { const f = fakeDrive(); f.account = 'owner@example.co'; await assert.rejects(storage.put('x', Buffer.from('x'), 'text/plain'), (e) => e.wrongAccount); });
  assert.equal(storage.normEmail(' A b@C.d '), 'ab@c.d');
  assert.equal(storage.maskEmail('Someone@Gmail.com'), 'so***@gmail.com'); assert.equal(storage.maskEmail('a@x.io'), 'a***@x.io'); assert.equal(storage.maskEmail(''), '(none)');
});

test('a failed network check is retried on the next call, never cached; no secret in the error', async () => {
  const f = fakeDrive(); f.aboutFails = 1;
  await assert.rejects(storage.put('x', Buffer.from('x'), 'text/plain'), (e) => e.drive && !e.wrongAccount && /ENOTFOUND/.test(e.message) && !/dummy-(secret|refresh)/.test(e.message));
  assert.equal(f.fileCalls, 0);
  assert.ok(await storage.put('x', Buffer.from('x'), 'text/plain')); // checked again and now passes
  assert.equal(f.aboutCalls, 2);
  storage.setClientFactory(null);
});

// ---------- PDF preview of Word / PowerPoint / Excel through a temporary Google copy
const DOCX = Buffer.from('PK\x03\x04 word/document.xml', 'latin1');
const temps = (f) => [...f.files.values()].filter((x) => x.name === 'Q-T1-preview-temp');

test('convertToPdf: converts through a temporary Google copy, returns the PDF and deletes the copy', async () => {
  const f = fakeDrive();
  for (const [kind, target] of [['word', 'document'], ['ppt', 'presentation'], ['excel', 'spreadsheet']]) {
    const pdf = await storage.convertToPdf('Q-T1-preview-temp', DOCX, 'application/octet-stream', kind);
    assert.match(pdf.toString('latin1'), /^%PDF-1\.7 export of Q-T1-preview-temp/);
    assert.deepEqual(f.exports.at(-1), { name: 'Q-T1-preview-temp', from: 'application/vnd.google-apps.' + target, to: 'application/pdf' });
    assert.equal(temps(f).length, 0, 'the temporary copy is deleted');
  }
  assert.equal(f.files.size, 1); // only the folder is left
  await assert.rejects(storage.convertToPdf('x', DOCX, 'application/pdf', 'pdf'), /cannot be converted/);
  storage.setClientFactory(null);
});

test('convertToPdf: a failed export still deletes the temporary copy; no secret in the error', async () => {
  const f = fakeDrive(); f.exportFails = true;
  await assert.rejects(storage.convertToPdf('Q-T1-preview-temp', DOCX, 'application/octet-stream', 'word'), (e) => e.drive && /Export failed/.test(e.message) && !/dummy-(secret|refresh)/.test(e.message));
  assert.equal(temps(f).length, 0);
  f.exportFails = false; f.exportBytes = Buffer.from('<html>not a pdf</html>'); // Drive answered, but not with a PDF
  await assert.rejects(storage.convertToPdf('Q-T1-preview-temp', DOCX, 'application/octet-stream', 'word'), /did not return a PDF/);
  assert.equal(temps(f).length, 0);
  storage.setClientFactory(null);
});

test('convertToPdf: gives up after the time limit, and the copy is deleted once its upload finishes', async () => {
  const f = fakeDrive(); await storage.folderId(); f.createDelay = 120;
  await assert.rejects(storage.convertToPdf('Q-T1-preview-temp', DOCX, 'application/octet-stream', 'word', { timeoutMs: 30 }), (e) => e.timedOut === true && e.status === 504);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(temps(f).length, 0, 'the late copy was removed');
  assert.equal(storage.CONVERT_TIMEOUT_MS, 60_000);
  storage.setClientFactory(null);
});
