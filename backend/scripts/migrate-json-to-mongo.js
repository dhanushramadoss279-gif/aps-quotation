#!/usr/bin/env node
'use strict';
// Copies the old file storage (backend/data/db.json) into MongoDB. Safe to run again: anything already in MongoDB
// (same _id, or a material/finish with the same name) is skipped, never overwritten.
// Company settings are only copied when MongoDB has none yet; add --overwrite-settings to replace them with the file's.
//
//   cd backend
//   node scripts/migrate-json-to-mongo.js                  (reads data/db.json)
//   node scripts/migrate-json-to-mongo.js path\to\db.json --overwrite-settings
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const store = require('../src/store');

const args = process.argv.slice(2);
const overwriteSettings = args.includes('--overwrite-settings');
const file = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(__dirname, '..', 'data', 'db.json'));

async function insertSkippingDuplicates(Model, docs) {
  if (!docs.length) return { added: 0, skipped: 0 };
  try {
    const res = await Model.insertMany(docs, { ordered: false, rawResult: true });
    return { added: res.insertedCount ?? docs.length, skipped: 0 };
  } catch (e) {
    const errs = e.writeErrors || [];
    if (!errs.length || !errs.every((w) => store.isDup(w.err || w))) throw e;
    const added = e.insertedDocs?.length ?? e.result?.insertedCount ?? (docs.length - errs.length);
    return { added, skipped: docs.length - added };
  }
}

async function main() {
  if (!fs.existsSync(file)) { console.log(`Nothing to migrate: ${file} does not exist.`); return; }
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`Could not read ${file}: ${e.message}`); }
  await store.connect({ seed: false }); // seed afterwards, so the file's own materials/finishes come first
  const { Material, Finish, Setting, Quotation } = store.models;
  const k = store.nameKey;

  const quotations = (data.quotations || []).filter((q) => q && q._id).map((q) => ({ ...q, _id: String(q._id) }));
  const materials = (data.materials || []).filter((m) => m && m.name).map((m, i) => ({
    _id: String(m._id ?? i + 1), name: m.name, grade: m.grade || '', workTitle: m.workTitle || '', unit: m.unit || '', order: m.order ?? i, key: k(m.name, m.grade, m.workTitle),
  }));
  const finishes = (data.finishes || []).filter((f) => f && f.name).map((f, i) => ({ _id: String(f._id ?? i + 1), name: f.name, key: k(f.name) }));

  const rq = await insertSkippingDuplicates(Quotation, quotations);
  const rm = await insertSkippingDuplicates(Material, materials);
  const rf = await insertSkippingDuplicates(Finish, finishes);

  let settings = 'not in file';
  if (data.settings && data.settings.company) {
    const exists = await Setting.exists({ _id: 'app' });
    if (!exists || overwriteSettings) {
      await Setting.replaceOne({ _id: 'app' }, { _id: 'app', company: data.settings.company, defaults: data.settings.defaults || {} }, { upsert: true });
      settings = exists ? 'replaced (--overwrite-settings)' : 'copied';
    } else settings = 'kept the ones already in MongoDB (use --overwrite-settings to replace)';
  }
  await store.seed(); // fills only what is still empty

  console.log(`Migrated from ${file}`);
  console.log(`  quotations: ${rq.added} added, ${rq.skipped} already there`);
  console.log(`  materials:  ${rm.added} added, ${rm.skipped} already there`);
  console.log(`  finishes:   ${rf.added} added, ${rf.skipped} already there`);
  console.log(`  settings:   ${settings}`);
}

main()
  .catch((e) => { console.error('Migration failed: ' + e.message); process.exitCode = 1; })
  .finally(() => store.close().catch(() => {}));
