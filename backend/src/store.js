'use strict';
// Simple file storage (no database). Everything lives in one JSON file: backend/data/db.json
// Writes are queued one at a time and saved atomically (temp file + rename), so a crash cannot corrupt the file.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const defaults = require('./defaults');

// On Vercel only /tmp is writable (temporary, not shared between instances) - use a real database there.
const FILE = process.env.DATA_FILE || (process.env.VERCEL ? path.join(require('os').tmpdir(), 'aps-db.json') : path.join(__dirname, '..', 'data', 'db.json'));
let db = null;
const FINISHES = ['Powder coated', 'Mirror polish', 'Satin / brushed', 'Black matt paint', 'Galvanised'];
const seedFinishes = () => FINISHES.map((name, i) => ({ _id: String(i + 1), name }));
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
let queue = Promise.resolve();

function fresh() {
  return {
    materials: defaults.MATERIALS.map((m, i) => ({ _id: String(i + 1), name: m.name, grade: '', workTitle: '', unit: m.unit, order: i })),
    finishes: seedFinishes(),
    settings: { company: defaults.company(), defaults: { notes: defaults.notes, specification: defaults.specification, gstPercent: defaults.gstPercent } },
    quotations: [],
  };
}
function load() {
  if (db) return db;
  if (fs.existsSync(FILE)) {
    try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); }
    catch (e) { throw new Error('Could not read ' + FILE + ' (' + e.message + '). Fix or delete that file.'); }
    db.quotations ||= []; db.materials ||= fresh().materials; db.finishes ||= seedFinishes(); db.settings ||= fresh().settings;
  } else { db = fresh(); save(); }
  return db;
}
function save() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, FILE);
}
// Run a change one at a time; the mutator edits the loaded data, then it is saved.
function mutate(fn) {
  const run = queue.then(() => { const r = fn(load()); save(); return r; });
  queue = run.catch(() => {});
  return run;
}
const isId = (id) => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id);
const clone = (x) => JSON.parse(JSON.stringify(x));

module.exports = {
  FILE,
  init: () => { load(); },
  materials: () => clone(load().materials).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
  addMaterial: (m) => mutate((d) => {
    const key = (x) => [x.name, x.grade, x.workTitle].map((v) => String(v || '').trim().toLowerCase()).join('|');
    if (d.materials.some((x) => key(x) === key(m))) return null;
    if (d.materials.length >= 500) throw Object.assign(new Error('Material list is full (500). Remove some first.'), { status: 400 });
    const doc = { _id: crypto.randomUUID(), name: m.name, grade: m.grade, workTitle: m.workTitle, unit: m.unit || '', order: d.materials.length };
    d.materials.push(doc); return clone(doc);
  }),
  removeMaterial: (id) => mutate((d) => {
    const i = d.materials.findIndex((x) => x._id === id);
    if (i < 0) return false;
    d.materials.splice(i, 1); return true;
  }),
  finishes: () => clone(load().finishes).sort(byName),
  addFinish: (name) => mutate((d) => {
    const key = String(name || '').trim().toLowerCase();
    if (d.finishes.some((x) => x.name.trim().toLowerCase() === key)) return null;
    if (d.finishes.length >= 200) throw Object.assign(new Error('Finish list is full (200). Remove some first.'), { status: 400 });
    const doc = { _id: crypto.randomUUID(), name: String(name).trim() };
    d.finishes.push(doc); return clone(doc);
  }),
  removeFinish: (id) => mutate((d) => {
    const i = d.finishes.findIndex((x) => x._id === id);
    if (i < 0) return false;
    d.finishes.splice(i, 1); return true;
  }),
  getSettings: () => clone(load().settings),
  saveSettings: (s) => mutate((d) => { d.settings = s; return clone(d.settings); }),
  total: () => load().quotations.length,
  list: (q, limit) => {
    const needle = q.toLowerCase();
    const rows = load().quotations
      .filter((x) => !needle || [x.refNumber, x.customer?.name, x.projectName].some((v) => String(v || '').toLowerCase().includes(needle)))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, limit)
      .map((x) => ({ _id: x._id, refNumber: x.refNumber, date: x.date, customer: { name: x.customer?.name }, projectName: x.projectName, grandTotal: x.grandTotal, createdAt: x.createdAt, updatedAt: x.updatedAt }));
    return rows;
  },
  get: (id) => { const x = isId(id) && load().quotations.find((r) => r._id === id); return x ? clone(x) : null; },
  create: (data) => mutate((d) => {
    const now = new Date().toISOString();
    const doc = { ...data, _id: crypto.randomUUID(), createdAt: now, updatedAt: now };
    d.quotations.push(doc); return clone(doc);
  }),
  update: (id, data) => mutate((d) => {
    const i = isId(id) ? d.quotations.findIndex((r) => r._id === id) : -1;
    if (i < 0) return null;
    const old = d.quotations[i];
    d.quotations[i] = { ...data, _id: old._id, createdAt: old.createdAt, updatedAt: new Date().toISOString() };
    return clone(d.quotations[i]);
  }),
  remove: (id) => mutate((d) => {
    const i = isId(id) ? d.quotations.findIndex((r) => r._id === id) : -1;
    if (i < 0) return false;
    d.quotations.splice(i, 1); return true;
  }),
};
