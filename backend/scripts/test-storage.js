#!/usr/bin/env node
'use strict';
// Live check of the Google Drive storage (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GOOGLE_ACCOUNT_EMAIL
// in backend/.env): checks the token belongs to GOOGLE_ACCOUNT_EMAIL, then uploads a small test file, reads it back, replaces it, reads again, deletes it and prints PASS or FAIL per step.
//   cd backend ; node scripts/test-storage.js
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const storage = require('../src/storage');

const name = `_storage-test-${crypto.randomUUID()}.txt`;
const A = Buffer.from('APS storage test - version 1\n');
const B = Buffer.from('APS storage test - version 2 (replaced)\n');
const results = [];
async function step(label, fn) {
  try { const v = await fn(); results.push(true); console.log(`PASS  ${label}`); return v; }
  catch (e) { results.push(false); console.log(`FAIL  ${label}  - ${e.message}`); return undefined; }
}
const readAll = async (id) => { const chunks = []; for await (const c of await storage.get(id)) chunks.push(c); return Buffer.concat(chunks); };
const same = (a, b, what) => { if (!a.equals(b)) throw new Error(`${what}: content differs`); };

(async () => {
  if (!storage.configured()) {
    console.log(`FAIL  configuration  - missing in backend/.env: ${storage.missing().join(', ')}`);
    process.exit(1);
  }
  const acc = await step('A. Google account check', async () => {
    const r = await storage.accountStatus();
    console.log(r.ok ? `      account matches GOOGLE_ACCOUNT_EMAIL (${r.actual})` : `      account does NOT match: token belongs to ${r.actual}, GOOGLE_ACCOUNT_EMAIL is ${r.expected}`);
    if (!r.ok) throw new Error('wrong Google account; Drive calls are refused. Run scripts/get-drive-token.js again with the right account.');
    return true;
  });
  if (!acc) { console.log('\nFAIL: Google account check failed; no other step was run.'); process.exit(1); }
  const folder = await step('0. find or create the Drive folder', () => storage.folderId());
  if (folder && !process.env.GOOGLE_DRIVE_FOLDER_ID) console.log(`      folder "${storage.FOLDER_NAME}" id: ${folder}  (optional: set GOOGLE_DRIVE_FOLDER_ID to this)`);
  let id;
  if (folder) {
    id = await step('1. upload test file', async () => storage.put(name, A, 'text/plain'));
    if (id) {
      await step('2. exists after upload', async () => { if (!(await storage.exists(id))) throw new Error('file not found after upload'); });
      await step('3. read back', async () => same(await readAll(id), A, 'read back'));
      await step('4. replace', async () => { if ((await storage.replace(id, B, 'text/plain')) !== id) throw new Error('file ID changed'); });
      await step('5. read after replace', async () => same(await readAll(id), B, 'after replace'));
      const removed = await step('6. delete', async () => { await storage.remove(id, { permanent: true }); return true; });
      await step('7. gone after delete', async () => { if (await storage.exists(id)) throw new Error('file still exists'); });
      if (!removed) console.log(`NOTE  the test file may still be in Drive; it is named ${name}`);
    }
  }
  const failed = results.filter((ok) => !ok).length;
  console.log(failed ? `\nFAIL: ${failed} step(s) failed.` : '\nPASS: all Google Drive steps passed.');
  process.exit(failed ? 1 : 0);
})();
