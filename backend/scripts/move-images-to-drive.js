#!/usr/bin/env node
'use strict';
// Moves pictures that are still stored inside MongoDB (old data-URL pictures, or new ones whose Drive upload failed)
// to Google Drive. For each picture: upload, confirm the file exists in Drive, and only then replace the data URL in
// MongoDB with the Drive file ID. Nothing is deleted before the upload is confirmed.
// Resumable: stop it at any time and run it again; pictures already moved are skipped.
//
//   cd backend
//   node scripts/move-images-to-drive.js --dry-run     (only counts, changes nothing)
//   node scripts/move-images-to-drive.js
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const store = require('../src/store');
const storage = require('../src/storage');
const Q = require('../src/quotations');

const dryRun = process.argv.includes('--dry-run');

(async () => {
  if (!dryRun && !storage.configured()) {
    console.error(`Google Drive is not configured (missing in backend/.env: ${storage.missing().join(', ')}).`);
    process.exit(1);
  }
  await store.connect({ seed: false });
  const ids = (await store.withDbPictures()).map((r) => r._id);
  console.log(`${ids.length} quotation(s) have pictures stored in MongoDB.${dryRun ? ' (dry run: nothing is changed)' : ''}`);
  let moved = 0; let failed = 0; let waiting = 0;
  for (const id of ids) {
    const doc = await store.get(id);
    if (!doc) continue;
    const r = await Q.uploadPictures(doc, { legacy: true, confirm: true, dryRun });
    if (dryRun) { waiting += r.pending || 0; console.log(`  ${doc.refNumber}: ${r.pending || 0} picture(s) to move`); continue; }
    moved += r.moved; failed += r.failed;
    // The JSON copy in Drive lists the pictures, so refresh it when one exists.
    if (r.moved && r.doc.jsonFileId) await Q.writeJson(r.doc).catch((e) => console.log(`  ${doc.refNumber}: JSON copy not refreshed (${e.message})`));
    console.log(`  ${doc.refNumber}: ${r.moved} moved${r.failed ? `, ${r.failed} failed (${r.warning})` : ''}`);
  }
  console.log(dryRun ? `\nDry run: ${waiting} picture(s) would be moved.` : `\nDone: ${moved} picture(s) moved, ${failed} failed.${failed ? ' Run again to retry the failed ones.' : ''}`);
  await store.close();
  process.exit(failed ? 1 : 0);
})().catch(async (e) => {
  console.error('Stopped: ' + e.message + ' (pictures already moved stay moved; run again to continue)');
  await store.close().catch(() => {});
  process.exit(1);
});
