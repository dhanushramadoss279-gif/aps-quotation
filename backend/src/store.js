'use strict';
// MongoDB storage (Mongoose). Same functions and response shapes as the old file store, so routes and frontend are unchanged.
// Collections: quotations, materials, finishes, settings. Every _id is a string (UUID, or '1'.. for seeded rows).
// The connection is opened lazily by the first call that needs it, so validation errors are answered without a database.
const crypto = require('crypto');
const mongoose = require('mongoose');
const defaults = require('./defaults');

const { Schema } = mongoose;
const uuid = () => crypto.randomUUID();
const base = { versionKey: false };
const nameKey = (...parts) => parts.map((v) => String(v || '').trim().toLowerCase()).join('|');

const Material = mongoose.model('Material', new Schema({
  _id: { type: String, default: uuid }, name: String, grade: String, workTitle: String, unit: String, order: Number,
  key: { type: String, unique: true }, // name|grade|workTitle, lower-case: blocks duplicates even under concurrent requests
}, { ...base, collection: 'materials' }));

const Finish = mongoose.model('Finish', new Schema({
  _id: { type: String, default: uuid }, name: String, key: { type: String, unique: true },
}, { ...base, collection: 'finishes' }));

const Setting = mongoose.model('Setting', new Schema({ _id: String, company: Object, defaults: Object }, { ...base, collection: 'settings', minimize: false }));

// Quotations keep the exact shape the API validated (strict: false), with ISO-string timestamps as before.
const quotationSchema = new Schema({ _id: { type: String, default: uuid } }, { ...base, collection: 'quotations', strict: false, minimize: false });
quotationSchema.index({ createdAt: -1 });
quotationSchema.index({ refNumber: 1 });
quotationSchema.index({ 'customer.name': 1 });
const Quotation = mongoose.model('Quotation', quotationSchema);

const SETTINGS_ID = 'app';
const FINISHES = ['Powder coated', 'Mirror polish', 'Satin / brushed', 'Black matt paint', 'Galvanised'];
const dbError = (msg) => Object.assign(new Error(msg), { status: 503, expose: true });
const redact = (msg) => String(msg).replace(/mongodb(\+srv)?:\/\/\S+/gi, 'mongodb://<hidden>');
const isDup = (e) => e && (e.code === 11000 || e.code === 11001);
const isId = (id) => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
const strip = ({ key, ...rest }) => rest; // eslint-disable-line no-unused-vars

/** Adds the starter materials, finishes and settings when they are missing. Safe to run any number of times. */
async function seed() {
  const ignoreDup = (p) => p.catch((e) => { if (!isDup(e) && !(e.writeErrors || []).every(isDup)) throw e; });
  if (!(await Material.estimatedDocumentCount())) {
    await ignoreDup(Material.insertMany(defaults.MATERIALS.map((m, i) => ({ _id: String(i + 1), name: m.name, grade: '', workTitle: '', unit: m.unit, order: i, key: nameKey(m.name, '', '') })), { ordered: false }));
  }
  if (!(await Finish.estimatedDocumentCount())) {
    await ignoreDup(Finish.insertMany(FINISHES.map((name, i) => ({ _id: String(i + 1), name, key: nameKey(name) })), { ordered: false }));
  }
  await Setting.updateOne({ _id: SETTINGS_ID },
    { $setOnInsert: { company: defaults.company(), defaults: { notes: defaults.notes, specification: defaults.specification, gstPercent: defaults.gstPercent } } },
    { upsert: true });
}

let ready = null;
/** Connects once (cached; also across warm serverless calls), builds indexes and seeds. */
function connect({ seed: doSeed = true } = {}) {
  if (ready) return ready;
  const uri = process.env.MONGODB_URI;
  if (!uri) return Promise.reject(dbError('Database is not configured: MONGODB_URI is not set. Add it to backend/.env (see backend/.env.example) or to the Render environment.'));
  ready = (async () => {
    try { await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 }); }
    catch (e) {
      // Details go to the server log only, with any connection string removed. The API answer stays generic.
      console.error('MongoDB connection failed: ' + redact(e.message));
      throw dbError('Could not connect to the database. Check MONGODB_URI and the Atlas Network Access list (details are in the server log).');
    }
    await Promise.all([Material, Finish, Setting, Quotation].map((M) => M.init()));
    if (doSeed) await seed();
  })();
  ready.catch(() => { ready = null; mongoose.disconnect().catch(() => {}); }); // allow a retry on the next request
  return ready;
}
const db = () => connect();

module.exports = {
  models: { Material, Finish, Setting, Quotation },
  connect, seed, isDup, nameKey,
  init: () => connect(),
  close: async () => { ready = null; await mongoose.disconnect(); },

  materials: async () => { await db(); return (await Material.find({}, { key: 0 }).lean()).sort(byName); },
  addMaterial: async (m) => {
    await db();
    if ((await Material.estimatedDocumentCount()) >= 500) throw Object.assign(new Error('Material list is full (500). Remove some first.'), { status: 400 });
    try {
      const doc = await Material.create({ name: m.name, grade: m.grade, workTitle: m.workTitle, unit: m.unit || '', order: Date.now(), key: nameKey(m.name, m.grade, m.workTitle) });
      return strip(doc.toObject());
    } catch (e) { if (isDup(e)) return null; throw e; }
  },
  removeMaterial: async (id) => { await db(); return (await Material.deleteOne({ _id: String(id) })).deletedCount === 1; },

  finishes: async () => { await db(); return (await Finish.find({}, { key: 0 }).lean()).sort(byName); },
  addFinish: async (name) => {
    await db();
    if ((await Finish.estimatedDocumentCount()) >= 200) throw Object.assign(new Error('Finish list is full (200). Remove some first.'), { status: 400 });
    try { return strip((await Finish.create({ name: String(name).trim(), key: nameKey(name) })).toObject()); }
    catch (e) { if (isDup(e)) return null; throw e; }
  },
  removeFinish: async (id) => { await db(); return (await Finish.deleteOne({ _id: String(id) })).deletedCount === 1; },

  getSettings: async () => { await db(); const s = await Setting.findById(SETTINGS_ID, { _id: 0 }).lean(); return s; },
  saveSettings: async (s) => {
    await db();
    return Setting.findOneAndUpdate({ _id: SETTINGS_ID }, { $set: { company: s.company, defaults: s.defaults } }, { upsert: true, returnDocument: 'after', projection: { _id: 0 } }).lean();
  },

  total: async () => { await db(); return Quotation.estimatedDocumentCount(); },
  list: async (q, limit) => {
    await db();
    const filter = q ? { $or: ['refNumber', 'customer.name', 'projectName'].map((f) => ({ [f]: { $regex: esc(q), $options: 'i' } })) } : {};
    const rows = await Quotation.find(filter, { refNumber: 1, date: 1, 'customer.name': 1, projectName: 1, grandTotal: 1, createdAt: 1, updatedAt: 1 }).sort({ createdAt: -1 }).limit(limit).lean();
    return rows;
  },
  get: async (id) => { if (!isId(id)) return null; await db(); return Quotation.findById(id).lean(); },
  create: async (data) => {
    await db();
    const now = new Date().toISOString();
    const doc = await Quotation.create({ ...data, _id: uuid(), createdAt: now, updatedAt: now });
    return doc.toObject();
  },
  update: async (id, data) => {
    if (!isId(id)) return null; await db();
    const old = await Quotation.findById(id, { createdAt: 1 }).lean();
    if (!old) return null;
    return Quotation.findOneAndReplace({ _id: id }, { ...data, _id: id, createdAt: old.createdAt, updatedAt: new Date().toISOString() }, { returnDocument: 'after' }).lean();
  },
  remove: async (id) => { if (!isId(id)) return false; await db(); return (await Quotation.deleteOne({ _id: id })).deletedCount === 1; },

  isId,
};
