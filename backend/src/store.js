'use strict';
// MongoDB storage (Mongoose). Same functions and response shapes as the old file store, so routes and frontend are unchanged.
// Collections: quotations, materials, finishes, settings. Every _id is a string (UUID, or '1'.. for seeded rows).
// The connection is opened lazily by the first call that needs it, so validation errors are answered without a database.
const crypto = require('crypto');
const mongoose = require('mongoose');
const defaults = require('./defaults');
const R = require('./revisions');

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
// Drive fields: pdfFileId, jsonFileId, pdfStatus ("ok" | "pending"), pdfMessage, revisionOf (id of the edited quotation),
// baseNo (e.g. "400" for 400_2); each picture is { id, mime, imageFileId } once in Drive, { id, mime, dataUrl } until then.
// Old quotations may still hold pictures as plain data-URL strings; they are read as they are.
// The unique index on refNumber (the quotation number) is managed in ensureRefIndex(), not here.
const quotationSchema = new Schema({ _id: { type: String, default: uuid } }, { ...base, collection: 'quotations', strict: false, minimize: false });
quotationSchema.index({ createdAt: -1 });
quotationSchema.index({ 'customer.name': 1 });
const Quotation = mongoose.model('Quotation', quotationSchema);

const SETTINGS_ID = 'app';
const FINISHES = ['Powder coated', 'Mirror polish', 'Satin / brushed', 'Black matt paint', 'Galvanised'];
const dbError = (msg) => Object.assign(new Error(msg), { status: 503, expose: true });
const redact = (msg) => String(msg).replace(/mongodb(\+srv)?:\/\/\S+/gi, 'mongodb://<hidden>');
const isDup = (e) => e && (e.code === 11000 || e.code === 11001);
const conflict = (msg) => Object.assign(new Error(msg), { status: 409 });
const taken = (no) => conflict(`Quotation number ${no} already exists. Use another number.`);

let refUnique = false;
/**
 * Makes refNumber (the quotation number) unique. An older non-unique index of the same name is replaced.
 * If the database already holds duplicate numbers the unique index cannot be built: the server still starts,
 * keeps a normal index, checks numbers before saving, and logs which numbers are duplicated.
 */
async function ensureRefIndex() {
  const coll = Quotation.collection;
  const list = await coll.indexes().catch((e) => { if (e.codeName === 'NamespaceNotFound' || e.code === 26) return []; throw e; });
  const old = list.find((i) => i.name === 'refNumber_1');
  if (old && old.unique) { refUnique = true; return; }
  try {
    if (old) await coll.dropIndex('refNumber_1').catch((e) => { if (e.codeName !== 'IndexNotFound') throw e; });
    await coll.createIndex({ refNumber: 1 }, { unique: true, name: 'refNumber_1' });
    refUnique = true;
  } catch (e) {
    if (!isDup(e)) throw e;
    refUnique = false;
    const dups = await coll.aggregate([{ $group: { _id: '$refNumber', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }, { $limit: 20 }]).toArray();
    console.warn(`WARNING: some quotation numbers are used more than once (${dups.map((d) => d._id).join(', ')}). Rename or delete the duplicates and restart to enable the unique index.`);
    await coll.createIndex({ refNumber: 1 }, { name: 'refNumber_1' }).catch(() => {});
  }
}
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
    await ensureRefIndex();
    if (doSeed) await seed();
  })();
  ready.catch(() => { ready = null; mongoose.disconnect().catch(() => {}); }); // allow a retry on the next request
  return ready;
}
const db = () => connect();

async function nextRevisionNo(baseNo) {
  const rows = await Quotation.find({ refNumber: { $regex: R.familyRegex(baseNo) } }, { refNumber: 1 }).lean();
  return R.nextNumber(baseNo, rows.map((r) => r.refNumber));
}
async function insert(data) {
  // Without the unique index (old duplicates in the database) the number is at least checked first.
  if (!refUnique && (await Quotation.exists({ refNumber: data.refNumber }))) throw taken(data.refNumber);
  const now = new Date().toISOString();
  try { return (await Quotation.create({ pdfStatus: 'pending', ...data, _id: uuid(), createdAt: now, updatedAt: now })).toObject(); }
  catch (e) { if (isDup(e)) throw taken(data.refNumber); throw e; }
}

module.exports = {
  models: { Material, Finish, Setting, Quotation },
  connect, seed, isDup, nameKey, ensureRefIndex, refIndexUnique: () => refUnique,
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

  getSettings: async () => {
    await db(); const s = await Setting.findById(SETTINGS_ID, { _id: 0 }).lean();
    // Settings saved before the GST number existed get the default; an empty value saved on purpose is kept.
    if (s && s.company && s.company.gstNo === undefined) s.company.gstNo = defaults.company().gstNo;
    return s;
  },
  saveSettings: async (s) => {
    await db();
    return Setting.findOneAndUpdate({ _id: SETTINGS_ID }, { $set: { company: s.company, defaults: s.defaults } }, { upsert: true, returnDocument: 'after', projection: { _id: 0 } }).lean();
  },

  total: async () => { await db(); return Quotation.estimatedDocumentCount(); },
  list: async (q, limit) => {
    await db();
    const filter = q ? { $or: ['refNumber', 'customer.name', 'projectName'].map((f) => ({ [f]: { $regex: esc(q), $options: 'i' } })) } : {};
    const rows = await Quotation.find(filter, { refNumber: 1, date: 1, 'customer.name': 1, projectName: 1, grandTotal: 1, createdAt: 1, updatedAt: 1, pdfStatus: 1, revisionOf: 1, baseNo: 1 }).sort({ createdAt: -1 }).limit(limit).lean();
    return rows;
  },
  get: async (id) => { if (!isId(id)) return null; await db(); return Quotation.findById(id).lean(); },
  /** Saves a new quotation. 409 when the number is already used. */
  create: async (data) => { await db(); return insert(data); },
  /**
   * Saves an edited copy of quotation sourceId as a NEW quotation numbered <base>_<n>; the source is never changed.
   * A concurrent save that takes the same number makes the unique index refuse it, and the next number is tried.
   */
  createRevision: async (sourceId, data) => {
    if (!isId(sourceId)) return null; await db();
    const src = await Quotation.findById(sourceId, { refNumber: 1, baseNo: 1 }).lean();
    if (!src) return null;
    const baseNo = R.baseOf(src.refNumber);
    for (let attempt = 0; attempt < 8; attempt++) {
      const refNumber = await nextRevisionNo(baseNo);
      try { return await insert({ ...data, refNumber, revisionOf: src._id, baseNo }); }
      catch (e) { if (e.status !== 409) throw e; }
    }
    throw conflict('Many revisions were saved at the same moment. Please save again.');
  },
  /** The number the next revision of this quotation will get (shown on the edit page; the final number is fixed on save). */
  nextRevision: async (id) => {
    if (!isId(id)) return null; await db();
    const src = await Quotation.findById(id, { refNumber: 1 }).lean();
    if (!src) return null;
    const baseNo = R.baseOf(src.refNumber);
    return { baseNo, refNumber: await nextRevisionNo(baseNo) };
  },
  /** Sets/unsets fields of a quotation (Drive file IDs, PDF status, picture entries). Returns the updated document. */
  patch: async (id, update, extraFilter = {}) => { await db(); return Quotation.findOneAndUpdate({ _id: id, ...extraFilter }, update, { returnDocument: 'after' }).lean(); },
  /** Inserts a quotation exactly as given (used by restore-from-drive). */
  insertRaw: async (doc) => { await db(); try { return (await Quotation.create(doc)).toObject(); } catch (e) { if (isDup(e)) throw taken(doc.refNumber); throw e; } },
  exists: async (filter) => { await db(); return !!(await Quotation.exists(filter)); },
  /** Every quotation that still has a picture stored in MongoDB (migration script). */
  withDbPictures: async () => { await db(); return Quotation.find({ $or: [{ 'items.images': { $type: 'string' } }, { 'items.images.dataUrl': { $exists: true } }] }, { _id: 1 }).lean(); },
  remove: async (id) => { if (!isId(id)) return false; await db(); return (await Quotation.deleteOne({ _id: id })).deletedCount === 1; },

  isId,
};
