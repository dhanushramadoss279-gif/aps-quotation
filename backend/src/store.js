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

// MongoDB keeps only what the list and the search need, plus the Google Drive file IDs. The quotation itself
// (items, notes, company details), its PDF and its pictures live in Google Drive (Q-<no>.json, Q-<no>.pdf, pictures).
//   refNumber, customer.name (the company), projectName, date, createdAt, updatedAt, grandTotal (app quotations),
//   source ("app" | "upload"), revisionOf + baseNo (revisions), pdfStatus ("ok" | "pending"), pdfMessage,
//   pdfFileId, jsonFileId, pictures [{ id, mime, fileId }], pdfSize (uploaded files), fileType + fileExt (uploaded files:
//   pdf | word | ppt | excel and the extension; none = an uploaded PDF), previewFileId + previewMessage (the PDF
//   preview of an added Word/PowerPoint/Excel file, or why it is missing),
//   subject + itemTitles (app quotations: the subject line and each item's title, only for search),
//   seq (creation order, tie-break), sortKey (natural number order), refKey (lower-case number, for prefix search).
// Quotations saved before this design may still hold their full data (items, notes, ...); they are read as they are.
// The unique index on refNumber (the quotation number) is managed in ensureRefIndex(), not here.
const quotationSchema = new Schema({ _id: { type: String, default: uuid } }, { ...base, collection: 'quotations', strict: false, minimize: false });
quotationSchema.index({ createdAt: -1, seq: -1 }, { name: 'newest_first' }); // normal list
quotationSchema.index({ sortKey: 1, createdAt: 1, seq: 1 }, { name: 'natural_number' }); // search results
quotationSchema.index({ refKey: 1 }, { name: 'number_prefix' }); // search by the start of the quotation number
quotationSchema.index({ 'customer.name': 1 });
quotationSchema.index({ projectName: 1 });
quotationSchema.index({ seq: 1 }, { unique: true, partialFilterExpression: { seq: { $exists: true } }, name: 'seq_unique' });
const Quotation = mongoose.model('Quotation', quotationSchema);
// Counter for seq: one atomic increment per new quotation.
const Counter = mongoose.model('Counter', new Schema({ _id: String, n: Number }, { ...base, collection: 'counters' }));
const nextSeq = async () => (await Counter.findOneAndUpdate({ _id: 'quotations' }, { $inc: { n: 1 } }, { upsert: true, returnDocument: 'after' }).lean()).n;
/** The derived fields every quotation record carries: sort and search keys and its place in the creation order. */
const withKeys = async (doc) => ({ ...doc, sortKey: R.naturalKey(doc.refNumber), refKey: String(doc.refNumber).trim().toLowerCase(), seq: await nextSeq() });

/**
 * Gives records saved before these fields existed their keys and a place in the creation order (oldest first).
 * Only adds fields; nothing is removed or changed.
 */
async function addMissingKeys() {
  const todo = await Quotation.find({ $or: [{ seq: { $exists: false } }, { sortKey: { $exists: false } }, { refKey: { $exists: false } }, { source: { $exists: false } }] },
    { refNumber: 1, seq: 1, items: 1 }).sort({ createdAt: 1, _id: 1 }).lean();
  for (const d of todo) {
    const set = { sortKey: R.naturalKey(d.refNumber), refKey: String(d.refNumber).trim().toLowerCase(), source: 'app' };
    if (d.seq === undefined) set.seq = await nextSeq();
    await Quotation.updateOne({ _id: d._id }, { $set: set });
  }
}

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
    await Promise.all([Material, Finish, Setting, Quotation, Counter].map((M) => M.init()));
    await ensureRefIndex();
    await addMissingKeys();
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
  try { return (await Quotation.create(await withKeys({ pdfStatus: 'pending', source: 'app', ...data, _id: uuid(), createdAt: now, updatedAt: now }))).toObject(); }
  catch (e) { if (isDup(e)) throw taken(data.refNumber); throw e; }
}

// ---------- list: newest first, or (with a search term) natural number order; paged with a cursor
const LIST_FIELDS = { refNumber: 1, date: 1, 'customer.name': 1, projectName: 1, grandTotal: 1, createdAt: 1, pdfStatus: 1, revisionOf: 1, baseNo: 1, source: 1, fileType: 1, fileExt: 1, previewFileId: 1, subject: 1, itemTitles: 1, seq: 1, sortKey: 1 };
const ORDER = {
  newest: [['createdAt', -1], ['seq', -1]],
  number: [['sortKey', 1], ['createdAt', 1], ['seq', 1]],
};
const encodeCursor = (mode, row) => Buffer.from(JSON.stringify({ m: mode, v: ORDER[mode].map(([f]) => row[f] ?? null) })).toString('base64url');
function decodeCursor(mode, cursor) {
  if (!cursor) return null;
  try {
    const c = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    // a cursor of the other order (for example the search was cleared) starts again at the first page
    if (c.m !== mode || !Array.isArray(c.v) || c.v.length !== ORDER[mode].length || !c.v.every((x) => typeof x === 'string' || typeof x === 'number')) return null;
    return c.v;
  } catch { return null; }
}
/** Rows after the cursor in the given order: (a < x) or (a = x and b < y) or ... */
function afterCursor(mode, v) {
  return { $or: ORDER[mode].map(([field, dir], i) => ({ ...Object.fromEntries(ORDER[mode].slice(0, i).map(([f], k) => [f, v[k]])), [field]: { [dir < 0 ? '$lt' : '$gt']: v[i] } })) };
}
/**
 * The search: the quotation number STARTS with the term (so "1" finds 1, 1_1, 10, 11 but not 2_1); company, project,
 * the subject line or any item title CONTAIN it (case ignored). The term is escaped: it is always plain text.
 * Only these short fields are read, so a full scan of 6000+ records stays fast; the number part uses its index.
 */
const searchFilter = (q) => {
  const has = { $regex: esc(q), $options: 'i' };
  return { $or: [{ refKey: { $regex: '^' + esc(q.toLowerCase()) } }, { 'customer.name': has }, { projectName: has }, { subject: has }, { itemTitles: has }] };
};
/**
 * Why a search result was found, when it is not visible in the row itself: { kind: 'title', item, title } for an
 * item title, { kind: 'subject' } for the subject line; nothing when the number, company or project matches.
 */
function matchedBy(row, q) {
  const t = q.toLowerCase(); const has = (v) => typeof v === 'string' && v.toLowerCase().includes(t);
  if (String(row.refKey ?? row.refNumber ?? '').toLowerCase().startsWith(t) || has(row.customer?.name) || has(row.projectName)) return undefined;
  const i = (row.itemTitles || []).findIndex(has);
  if (i >= 0) return { kind: 'title', item: i + 1, title: row.itemTitles[i] };
  return has(row.subject) ? { kind: 'subject' } : undefined;
}

module.exports = {
  models: { Material, Finish, Setting, Quotation, Counter },
  connect, seed, isDup, nameKey, ensureRefIndex, addMissingKeys: async () => { await db(); return addMissingKeys(); }, refIndexUnique: () => refUnique,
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
  /**
   * One page of the list. Without q: newest first (createdAt, then creation order). With q: natural number order
   * (1, 1_1, 2, 10; an original before its revisions), then createdAt. nextCursor is null on the last page.
   * The order is total (seq is unique), so paging never repeats or skips a row, also when new quotations are added.
   */
  list: async ({ q = '', limit = 50, cursor = '' } = {}) => {
    await db();
    const mode = q ? 'number' : 'newest';
    const parts = [q ? searchFilter(q) : null, (() => { const v = decodeCursor(mode, cursor); return v ? afterCursor(mode, v) : null; })()].filter(Boolean);
    const rows = await Quotation.find(parts.length ? { $and: parts } : {}, LIST_FIELDS).sort(Object.fromEntries(ORDER[mode])).limit(limit + 1).lean();
    const more = rows.length > limit; const page = rows.slice(0, limit);
    const nextCursor = more ? encodeCursor(mode, page[page.length - 1]) : null;
    // subject and item titles are only for search: sent as "matched" (what was found), not as such
    // An added file also shows its topics (typed in "Add quotation") so they can be checked in the list.
    return { rows: page.map(({ seq, sortKey, subject, itemTitles, ...r }) => {
      const m = q ? matchedBy({ ...r, subject, itemTitles }, q) : undefined;
      const topics = r.source === 'upload' && Array.isArray(itemTitles) ? itemTitles.filter(Boolean) : null;
      return { ...r, ...(topics && topics.length && { topics }), ...(m && { matched: m }) };
    }), nextCursor }; // eslint-disable-line no-unused-vars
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
    const src = await Quotation.findById(sourceId, { refNumber: 1, baseNo: 1, source: 1 }).lean();
    if (!src) return null;
    if (src.source === 'upload') throw Object.assign(new Error('An uploaded file cannot be edited.'), { status: 400 });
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
    const src = await Quotation.findById(id, { refNumber: 1, source: 1 }).lean();
    if (!src) return null;
    if (src.source === 'upload') throw Object.assign(new Error('An uploaded file cannot be edited.'), { status: 400 });
    const baseNo = R.baseOf(src.refNumber);
    return { baseNo, refNumber: await nextRevisionNo(baseNo) };
  },
  /** Sets/unsets fields of a quotation (Drive file IDs, PDF status, picture entries). Returns the updated document. */
  patch: async (id, update, extraFilter = {}) => { await db(); return Quotation.findOneAndUpdate({ _id: id, ...extraFilter }, update, { returnDocument: 'after' }).lean(); },
  /** Inserts a quotation exactly as given (used by restore-from-drive). */
  insertRaw: async (doc) => { await db(); try { return (await Quotation.create(await withKeys(doc))).toObject(); } catch (e) { if (isDup(e)) throw taken(doc.refNumber); throw e; } },
  exists: async (filter) => { await db(); return !!(await Quotation.exists(filter)); },
  remove: async (id) => { if (!isId(id)) return false; await db(); return (await Quotation.deleteOne({ _id: id })).deletedCount === 1; },

  isId,
};
