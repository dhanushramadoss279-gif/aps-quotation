#!/usr/bin/env node
'use strict';
// One-time: fills the search fields (subject line + item titles) of quotations made in the app before these fields
// existed, so All Quotations can find them by item title and subject. Reads each quotation's Q-<no>.json in Google Drive.
//   cd backend
//   node scripts/backfill-search-fields.js            dry run: only counts and reports, changes nothing
//   node scripts/backfill-search-fields.js --apply    sets the two fields in MongoDB
// Never deletes anything. Skips added (uploaded) PDF/Word/PowerPoint/Excel quotations. Prints no secrets: only counts,
// quotation numbers and short, cleaned error messages. Settings come from backend/.env (MONGODB_URI, GOOGLE_*).
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const store = require('../src/store');
const storage = require('../src/storage');
const { backfillSearchFields } = require('../src/backfill');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const unknown = args.filter((a) => a !== '--apply');
if (unknown.length) { console.log(`Unknown option ${unknown[0]}. Use no option (dry run) or --apply.`); process.exit(2); }

(async () => {
  if (!storage.configured()) { console.log(`Google Drive is not configured (missing in backend/.env: ${storage.missing().join(', ')}).`); process.exit(1); }
  try { await store.connect({ seed: false }); } catch (e) { console.log(e.message); process.exit(1); }
  console.log(apply ? 'APPLY: the search fields are written to MongoDB.' : 'DRY RUN: nothing is changed. Run again with --apply to write the fields.');
  let r;
  try { r = await backfillSearchFields({ apply, log: (line) => console.log('  ' + line) }); }
  catch (e) { console.log('Stopped: ' + String(e.message).slice(0, 300)); await store.close().catch(() => {}); process.exit(1); }
  console.log('');
  console.log(`Quotations made in the app checked: ${r.checked}`);
  console.log(`Already up to date:                 ${r.upToDate}`);
  console.log(`${apply ? 'Updated:                           ' : 'Would be updated:                  '} ${r.changed}`);
  console.log(`JSON copy missing in Drive:         ${r.missingJson.length}`);
  console.log(`JSON copy unreadable:               ${r.unreadable.length}`);
  console.log(`Google Drive errors (not changed):  ${r.driveErrors.length}`);
  console.log(`Added files skipped (uploads):      ${r.uploadsSkipped}`);
  if (!apply && r.changed) console.log('\nTo write these changes: node scripts/backfill-search-fields.js --apply');
  await store.close().catch(() => {});
  process.exit(r.driveErrors.length ? 1 : 0);
})();
