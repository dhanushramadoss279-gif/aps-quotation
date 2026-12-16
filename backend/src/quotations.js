'use strict';
// Quotations in Google Drive. MongoDB holds only the record the list and search need (see store.js) and the Drive
// file IDs; the quotation itself is Q-<no>.json in Drive, next to Q-<no>.pdf and its pictures.
//
// Saving a quotation made in the app: the record is inserted first (this reserves the number; the unique index
// decides between two saves of the same number), then the pictures and Q-<no>.json go to Drive. If Drive fails,
// the uploaded files and the record are removed again and nothing is saved. The PDF is built in the browser and
// uploaded afterwards (savePdf); until then pdfStatus is "pending".
// An existing file added with "Add quotation" (addUploaded): a PDF, Word, PowerPoint or Excel file. The file (as
// Q-<no>.<its extension>, with its content type) and a small Q-<no>.json go to Drive first, then the record; if the
// record cannot be saved, the two Drive files are deleted again. The record keeps the file's Drive ID in pdfFileId
// (as for PDFs), its kind in fileType (pdf | word | ppt | excel) and its extension in fileExt.
// Word, PowerPoint and Excel files also get a PDF preview, Q-<no>-preview.pdf, made by Google Drive (see
// storage.convertToPdf); its ID is kept in previewFileId. Making it may fail or time out: the upload is still saved,
// previewMessage says why, and an admin can try again later (createPreview). Files added before previews existed
// simply have none until then.
const crypto = require('crypto');
const storage = require('./storage');
const store = require('./store');
const V = require('./validate');
const U = require('./uploads');

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const NOT_CONFIGURED = 'Google Drive is not configured on the server.';
const safe = (no) => String(no).replace(/[^\w.-]+/g, '-').slice(0, 80) || 'quotation';
const pdfName = (no) => `Q-${safe(no)}.pdf`;
const jsonName = (no) => `Q-${safe(no)}.json`;
/** Drive name of an added file: Q-<no>.<ext> (the extension of the file that was added). */
const uploadName = (no, ext) => `Q-${safe(no)}.${U.TYPES[ext] ? ext : 'pdf'}`;
/** The PDF preview of an added Word / PowerPoint / Excel file, and the temporary Google copy it is made from. */
const previewName = (no) => `Q-${safe(no)}-preview.pdf`;
const tempName = (no) => `Q-${safe(no)}-preview-temp`;
const PREVIEW_MISSING = 'Preview not available, download the original.';
/** Kind and extension of an added file; records saved before other kinds existed are PDFs. */
const fileKind = (doc) => { const ext = U.TYPES[doc.fileExt] ? doc.fileExt : 'pdf'; return { fileType: U.typeOf(ext), fileExt: ext }; };
/** true for an added Word, PowerPoint or Excel file (these get a PDF preview). */
const isOffice = (doc) => doc.source === 'upload' && fileKind(doc).fileType !== 'pdf';
/** For an added Office file: preview 'ok' (a PDF to show) or 'missing', with the reason. Nothing for other quotations. */
const previewInfo = (doc) => (isOffice(doc) ? { preview: doc.previewFileId ? 'ok' : 'missing', ...(!doc.previewFileId && { previewMessage: doc.previewMessage || PREVIEW_MISSING }) } : {});
const isDriveError = (e) => !!(e && (e.drive || e.notConfigured));
const httpErr = (status, message) => Object.assign(new Error(message), { status, expose: true });
const notConfigured = (what) => httpErr(503, `${NOT_CONFIGURED} ${what}`);
const nothingSaved = (e) => httpErr(e.status === 503 ? 503 : 502, `Could not save to Google Drive (${e.message}). Nothing was saved; try again.`);
/** Deletes files that were just uploaded for a save that did not complete (for good: they were never in use). */
const discard = (ids) => Promise.allSettled(ids.filter(Boolean).map((id) => storage.remove(id, { permanent: true })));

// ---------- what MongoDB keeps and what the API sends
/**
 * What search needs besides number, company and project: the subject line and every item's title (its work title,
 * in item order; an item without a title keeps its place as ""). Only these texts: no prices, descriptions or other
 * content. Trimmed and length-limited like the form (subject 200, title 200, at most 60 items).
 */
const SEARCH_MAX = { subject: 200, title: 200, items: 60 };
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** A title as stored for search: spaces collapsed, UPPER CASE (old JSON copies may still have other cases). */
const titleText = (v, max) => text(typeof v === 'string' ? v.replace(/\s+/g, ' ') : v, max).toUpperCase();
function searchFields(q) {
  const items = Array.isArray(q && q.items) ? q.items.slice(0, SEARCH_MAX.items) : [];
  return { subject: text(q && q.subject, SEARCH_MAX.subject), itemTitles: items.map((it) => titleText(it && it.workTitle, SEARCH_MAX.title)) };
}
const INDEX = (q) => ({ refNumber: q.refNumber, date: q.date, customer: { name: q.customer.name }, projectName: q.projectName || '', grandTotal: q.grandTotal, ...searchFields(q) });
const META = ['_id', 'refNumber', 'date', 'createdAt', 'updatedAt', 'source', 'revisionOf', 'baseNo', 'pdfMessage', 'pdfSize', 'grandTotal', 'projectName'];
/** The record as the API shows it: no Drive file IDs. An added file also has fileType and fileExt. */
function meta(doc) {
  const out = Object.fromEntries(META.filter((k) => doc[k] !== undefined).map((k) => [k, doc[k]]));
  const upload = doc.source === 'upload';
  return { ...out, customer: { name: doc.customer?.name ?? '' }, source: upload ? 'upload' : 'app', pdfStatus: doc.pdfStatus === 'ok' ? 'ok' : 'pending', ...(upload && fileKind(doc)), ...previewInfo(doc), ...(upload && uploadTexts(doc)) };
}
const rowToApi = (r) => { const { fileExt, fileType, previewFileId, previewMessage, ...rest } = r; const upload = r.source === 'upload'; return { ...rest, source: upload ? 'upload' : 'app', pdfStatus: r.pdfStatus === 'ok' ? 'ok' : 'pending', ...(upload && fileKind(r)), ...(upload && isOffice(r) && { preview: previewFileId ? 'ok' : 'missing' }) }; };
/** An added file's subject and topics (typed in "Add quotation"), shown so the user can check them. */
const uploadTexts = (doc) => ({ subject: typeof doc.subject === 'string' ? doc.subject : '', topics: Array.isArray(doc.itemTitles) ? doc.itemTitles.filter(Boolean) : [] });
/** Pictures as the API shows them ({ id, mime }; the content comes from the image endpoint). */
const picRefs = (items) => (items || []).map((it) => ({ ...it, images: (it.images || []).map((p) => ({ id: String(p.id), mime: p.mime })) }));
const INTERNAL = ['pdfFileId', 'jsonFileId', 'previewFileId', 'itemTitles', 'pictures', 'seq', 'sortKey', 'refKey', 'pdfSavedAt', '__v'];
/** The full quotation q with the record's current state (number, PDF status, revision link); no Drive IDs. */
function withMeta(q, doc) {
  const out = { ...q, ...meta(doc), customer: q.customer || meta(doc).customer, items: picRefs(q.items) };
  for (const k of INTERNAL) delete out[k];
  return out;
}

// ---------- the JSON copy in Drive (quotation data only: no Drive IDs of the PDF, no settings secrets, no tokens)
const QUOTATION_FIELDS = ['_id', 'refNumber', 'baseNo', 'revisionOf', 'date', 'subject', 'customer', 'projectName', 'projectAddress', 'gstPercent', 'notes', 'company', 'subtotal', 'gstAmount', 'grandTotal', 'createdAt'];
function jsonFor(q) {
  const quotation = Object.fromEntries(QUOTATION_FIELDS.filter((k) => q[k] !== undefined).map((k) => [k, q[k]]));
  quotation.items = (q.items || []).map((it) => ({ ...it, images: (it.images || []).map((p) => ({ id: p.id, mime: p.mime, imageFileId: p.imageFileId })) }));
  return { format: 'aps-quotation', version: 1, quotation };
}
const uploadJson = (doc) => ({ format: 'aps-quotation', version: 1, kind: 'upload',
  quotation: { _id: doc._id, refNumber: doc.refNumber, customer: { name: doc.customer.name }, projectName: doc.projectName, date: doc.date, createdAt: doc.createdAt, pdfSize: doc.pdfSize, fileType: doc.fileType, fileExt: doc.fileExt, subject: doc.subject || '', topics: doc.itemTitles || [] } });
const toBuffer = (obj) => Buffer.from(JSON.stringify(obj, null, 2));

// ---------- save a quotation made in the app (new or a revision)
/**
 * data: a validated quotation (pictures as { id, mime, bytes }). revisionOf: id of the quotation being edited.
 * Returns the full quotation as the API shows it. Throws 502/503 (nothing saved) when Drive fails.
 */
async function saveQuotation(data, { revisionOf } = {}) {
  if (!storage.configured()) throw notConfigured('The quotation was not saved.');
  const index = INDEX(data);
  const doc = revisionOf ? await store.createRevision(revisionOf, index) : await store.create(index);
  if (!doc) return null;
  const uploaded = [];
  try {
    const items = [];
    for (const [i, it] of data.items.entries()) {
      const images = [];
      for (const [k, p] of it.images.entries()) {
        const fileId = await storage.put(`Q-${safe(doc.refNumber)}-item${i + 1}-${k + 1}.${EXT[p.mime]}`, p.bytes, p.mime);
        uploaded.push(fileId); images.push({ id: p.id, mime: p.mime, imageFileId: fileId });
      }
      items.push({ ...it, images });
    }
    const full = { ...data, items, _id: doc._id, refNumber: doc.refNumber, createdAt: doc.createdAt, ...(doc.revisionOf && { revisionOf: doc.revisionOf, baseNo: doc.baseNo }) };
    const jsonFileId = await storage.put(jsonName(doc.refNumber), toBuffer(jsonFor(full)), 'application/json'); uploaded.push(jsonFileId);
    const pictures = items.flatMap((it) => it.images.map((p) => ({ id: p.id, mime: p.mime, fileId: p.imageFileId })));
    const saved = await store.patch(doc._id, { $set: { jsonFileId, pictures } });
    if (!saved) throw httpErr(409, 'The quotation was removed while it was being saved.');
    return withMeta(full, saved);
  } catch (e) {
    await discard(uploaded);
    await store.remove(doc._id).catch(() => {});
    throw isDriveError(e) ? nothingSaved(e) : e;
  }
}

/** The full quotation for the edit form and a PDF built in the browser: from Q-<no>.json in Drive. */
async function loadQuotation(doc) {
  if (doc.source === 'upload') throw httpErr(400, `This is an uploaded ${U.NAMES[fileKind(doc).fileType]} file; it has no quotation data to edit.`);
  if (Array.isArray(doc.items)) return withMeta(doc, doc); // saved before this design: data still in MongoDB
  if (!doc.jsonFileId) throw httpErr(404, 'The data of this quotation is not in Google Drive.');
  let j;
  try { j = JSON.parse((await storage.getBuffer(doc.jsonFileId)).toString('utf8')); }
  catch (e) {
    if (storage.isNotFound(e)) throw httpErr(404, 'The JSON copy of this quotation is missing in Google Drive.');
    if (e instanceof SyntaxError) throw httpErr(502, 'The JSON copy of this quotation in Google Drive is damaged.');
    throw e;
  }
  const q = j && j.quotation;
  if (!q || typeof q !== 'object') throw httpErr(502, 'The JSON copy of this quotation in Google Drive is damaged.');
  return withMeta(q, doc);
}

/**
 * Stores the PDF built in the browser in Drive and sets pdfStatus "ok". On a Drive problem pdfStatus stays "pending"
 * with a clear message (the quotation itself is saved). Quotations saved before this design also get their JSON copy.
 */
async function savePdf(id, pdf) {
  let doc = await store.get(id);
  if (!doc) throw httpErr(404, 'Quotation not found.');
  if (doc.source === 'upload') throw httpErr(400, 'An uploaded file cannot be replaced.');
  // Saved quotations never change, so a PDF already in Drive is kept (a repeated upload, e.g. after a lost answer, is a no-op).
  if (doc.pdfStatus === 'ok' && doc.pdfFileId) return { ok: true, doc, unchanged: true };
  try {
    if (!storage.configured()) throw Object.assign(new Error(NOT_CONFIGURED), { notConfigured: true });
    const pdfFileId = await replaceOrPut(doc.pdfFileId, pdfName(doc.refNumber), pdf, 'application/pdf');
    doc = await store.patch(id, { $set: { pdfFileId } }); // kept at once, so a retry replaces instead of duplicating
    if (!doc.jsonFileId && Array.isArray(doc.items)) doc = await store.patch(id, { $set: { jsonFileId: await storage.put(jsonName(doc.refNumber), toBuffer(jsonFor(doc)), 'application/json') } });
    doc = await store.patch(id, { $set: { pdfStatus: 'ok', pdfSavedAt: new Date().toISOString() }, $unset: { pdfMessage: 1 } });
    return { ok: true, doc };
  } catch (e) {
    if (!isDriveError(e)) throw e;
    const message = e.notConfigured ? `${NOT_CONFIGURED} The quotation is saved; the PDF upload is pending.` : `The quotation is saved, but the PDF could not be stored in Google Drive (${e.message}). Try again.`;
    doc = await store.patch(id, { $set: { pdfStatus: 'pending', pdfMessage: message } });
    return { ok: false, message, doc };
  }
}
/** Replaces a Drive file, or uploads a new one when it is gone (for example deleted by hand in Drive). */
async function replaceOrPut(fileId, name, data, mime) {
  if (fileId) {
    try { return await storage.replace(fileId, data, mime, name); }
    catch (e) { if (!storage.isNotFound(e)) throw e; }
  }
  return storage.put(name, data, mime);
}

// ---------- an existing file added with "Add quotation"
/**
 * Text from the form: number, company and project (trimmed, required, limited); subject (optional, one line, as typed)
 * and topics (optional, at most 40, UPPER CASE, empty rows dropped). Subject and topics are only for search.
 */
function uploadFields(b = {}) {
  const field = (v, max, label) => V.str(typeof v === 'string' ? v.trim() : '', max, label, { required: true });
  return { refNumber: field(b.refNumber, 40, 'Quotation number'), companyName: field(b.companyName, 200, 'Company name'), projectName: field(b.projectName, 200, 'Project name'),
    subject: V.line(b.subject, SEARCH_MAX.subject, 'Subject'), topics: V.topics(b.topics) };
}
/**
 * Stores the added file and its JSON copy in Drive, then the record. Nothing is left behind when a step fails.
 * file: { buffer, ext, type, mime } from uploads.detect (already checked).
 */
async function addUploaded(fields, file) {
  if (await store.exists({ refNumber: fields.refNumber })) throw httpErr(409, `Quotation number ${fields.refNumber} already exists. Use another number.`);
  if (!storage.configured()) throw notConfigured('The file was not saved.');
  const now = new Date().toISOString();
  const doc = { _id: crypto.randomUUID(), refNumber: fields.refNumber, customer: { name: fields.companyName }, projectName: fields.projectName, date: now.slice(0, 10),
    createdAt: now, updatedAt: now, source: 'upload', pdfSize: file.buffer.length, pdfStatus: 'ok', fileType: file.type, fileExt: file.ext,
    subject: fields.subject || '', itemTitles: fields.topics || [] };
  const uploaded = [];
  try {
    uploaded.push(doc.pdfFileId = await storage.put(uploadName(doc.refNumber, file.ext), file.buffer, file.mime));
    uploaded.push(doc.jsonFileId = await storage.put(jsonName(doc.refNumber), toBuffer(uploadJson(doc)), 'application/json'));
  } catch (e) { await discard(uploaded); throw isDriveError(e) ? nothingSaved(e) : e; }
  let saved;
  try { saved = await store.insertRaw(doc); }
  catch (e) { await discard(uploaded); throw e; } // e.g. the same number saved a moment ago: 409
  // The upload is saved now. The preview comes last: if it fails, the original stays and the user is told.
  if (isOffice(saved)) saved = (await makePreview(saved, file.buffer)).doc;
  return meta(saved);
}

// ---------- the PDF preview of an added Word, PowerPoint or Excel file
const previewBusy = new Set(); // quotations whose preview is being made in this process
/**
 * Makes Q-<no>-preview.pdf from the original (buffer, or read from Drive) and keeps its ID in the record.
 * Never throws for a Drive problem: then the record gets previewMessage and { ok: false } is returned.
 */
async function makePreview(doc, buffer) {
  const { fileType, fileExt } = fileKind(doc);
  let previewId = null;
  try {
    const original = buffer || await storage.getBuffer(doc.pdfFileId);
    const pdf = await storage.convertToPdf(tempName(doc.refNumber), original, U.mimeOf(fileExt), fileType);
    previewId = await storage.put(previewName(doc.refNumber), pdf, 'application/pdf');
    // Only if no other preview was saved meanwhile (a second click, another server): else ours is not needed.
    const saved = await store.patch(doc._id, { $set: { previewFileId: previewId }, $unset: { previewMessage: 1 } }, { previewFileId: { $exists: false } });
    if (!saved) { await discard([previewId]); const now = await store.get(doc._id); return { ok: !!now?.previewFileId, doc: now || doc }; }
    return { ok: true, doc: saved };
  } catch (e) {
    if (previewId) await discard([previewId]);
    // Never thrown: the original is saved whatever happens here. Only a cleaned message is logged (no tokens).
    const why = isDriveError(e) || e.timedOut || e.expose ? String(e.message).slice(0, 200) : 'unexpected error';
    console.error(`No preview for quotation ${String(doc.refNumber).slice(0, 40)}: ${why}`);
    const message = e.timedOut ? `${PREVIEW_MISSING} (Google Drive took too long to convert it.)` : storage.isNotFound(e) ? `${PREVIEW_MISSING} (The original file is missing in Google Drive.)` : PREVIEW_MISSING;
    const saved = await store.patch(doc._id, { $set: { previewMessage: message } }, { previewFileId: { $exists: false } }).catch(() => null);
    return { ok: false, message, doc: saved || doc };
  }
}
/** "Create preview" for one added Word/PowerPoint/Excel file that has none (for example added before previews existed). */
async function createPreview(id) {
  const doc = await store.get(id);
  if (!doc) throw httpErr(404, 'Quotation not found.');
  if (!isOffice(doc)) throw httpErr(400, 'Only an added Word, PowerPoint or Excel file has a preview.');
  if (doc.previewFileId) return { ok: true, doc };
  if (!doc.pdfFileId) throw httpErr(404, 'The original file is not in Google Drive.');
  if (!storage.configured()) throw notConfigured('The preview was not made.');
  if (previewBusy.has(doc._id)) throw httpErr(409, 'The preview is already being made. Please wait.');
  previewBusy.add(doc._id);
  try { return await makePreview(doc); } finally { previewBusy.delete(doc._id); }
}

// ---------- pictures and deletion
/** Every picture of a record: { id, mime, fileId } (also the Drive pictures of quotations saved before this design). */
function pictures(doc) {
  const out = (doc.pictures || []).map((p) => ({ id: String(p.id), mime: p.mime, fileId: p.fileId }));
  for (const it of doc.items || []) for (const p of it.images || []) if (p && p.imageFileId) out.push({ id: String(p.id), mime: p.mime, fileId: p.imageFileId });
  return out;
}
const findPicture = (doc, imageId) => pictures(doc).find((p) => p.id === imageId && p.fileId) || null;
/** Every Drive file of a quotation: PDF (or the added file), its preview, JSON copy, pictures. */
const fileIds = (doc) => [doc.pdfFileId, doc.previewFileId, doc.jsonFileId, ...pictures(doc).map((p) => p.fileId)].filter(Boolean);
/**
 * Moves all of them to the Drive trash ("not found" counts as removed). For an added Office file, a preview or a
 * temporary converted copy left behind by an interrupted conversion is found by its name and removed too.
 * Throws, deleting nothing more, if Drive cannot be reached.
 */
async function removeFiles(doc) {
  const ids = fileIds(doc);
  if (!ids.length && !isOffice(doc)) return;
  if (!storage.configured()) throw httpErr(503, `${NOT_CONFIGURED} Its files there cannot be deleted, so the quotation was not deleted.`);
  if (isOffice(doc)) {
    const names = new Set([previewName(doc.refNumber), tempName(doc.refNumber)]);
    let found;
    try { found = await storage.list(`Q-${safe(doc.refNumber)}-preview`); }
    catch (e) { throw httpErr(502, `Could not delete the quotation's files in Google Drive (${e.message}). The quotation was not deleted; try again.`); }
    for (const f of found) if (names.has(f.name) && !ids.includes(f.id)) ids.push(f.id);
  }
  const results = await Promise.allSettled(ids.map((fid) => storage.remove(fid)));
  const bad = results.find((r) => r.status === 'rejected');
  if (bad) throw httpErr(502, `Could not delete the quotation's files in Google Drive (${bad.reason.message}). The quotation was not deleted; try again.`);
}

// ---------- restore from the JSON copies
const DRIVE_ID = /^[\w-]{10,200}$/;
const iso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : new Date().toISOString());
/** The record of a quotation made in the app, rebuilt from its JSON copy (validated like a new quotation). */
function fromJson(j) {
  const src = j && j.format === 'aps-quotation' && j.quotation;
  if (!src || typeof src !== 'object' || !store.isId(src._id)) throw new V.ValidationError('not an APS quotation file');
  if (j.kind === 'upload') {
    const f = uploadFields({ refNumber: src.refNumber, companyName: src.customer?.name, projectName: src.projectName, subject: src.subject, topics: src.topics });
    const createdAt = iso(src.createdAt);
    const ext = src.fileExt === undefined ? 'pdf' : String(src.fileExt);
    if (!U.TYPES[ext]) throw new V.ValidationError(`file type .${ext.slice(0, 10)} is not allowed`);
    return { _id: src._id, refNumber: f.refNumber, customer: { name: f.companyName }, projectName: f.projectName, date: /^\d{4}-\d{2}-\d{2}$/.test(src.date) ? src.date : createdAt.slice(0, 10),
      createdAt, updatedAt: createdAt, source: 'upload', fileType: U.typeOf(ext), fileExt: ext, subject: f.subject, itemTitles: f.topics, ...(Number.isFinite(src.pdfSize) && { pdfSize: src.pdfSize }) };
  }
  const items = Array.isArray(src.items) ? src.items : [];
  const data = V.quotation({ ...src, items: items.map((it) => ({ ...it, images: [] })) }, null);
  const pics = [];
  items.forEach((it, i) => (it.images || []).slice(0, 3).forEach((p, k) => {
    if (!p || !DRIVE_ID.test(String(p.imageFileId)) || !V.PICTURE_MIMES.includes(p.mime)) throw new V.ValidationError(`item ${i + 1} picture ${k + 1} is not in Google Drive`);
    pics.push({ id: /^[\w-]{1,64}$/.test(String(p.id)) ? String(p.id) : crypto.randomUUID(), mime: p.mime, fileId: String(p.imageFileId) });
  }));
  const createdAt = iso(src.createdAt);
  const doc = { ...INDEX(data), _id: src._id, createdAt, updatedAt: createdAt, source: 'app', pictures: pics };
  if (store.isId(src.revisionOf)) doc.revisionOf = src.revisionOf;
  if (src.baseNo) doc.baseNo = V.str(src.baseNo, 60, 'Base number');
  return doc;
}
/** Re-creates records that are missing in MongoDB from the Q-*.json files in the Drive folder. */
async function restoreFromDrive() {
  if (!storage.configured()) throw httpErr(503, NOT_CONFIGURED);
  const files = await storage.list('Q-');
  const byName = new Map(files.map((f) => [f.name, f]));
  const result = { found: 0, restored: [], skipped: 0, failed: [] };
  for (const f of files.filter((x) => x.name.endsWith('.json'))) {
    result.found++;
    try {
      const doc = fromJson(JSON.parse((await storage.getBuffer(f.id)).toString('utf8')));
      if (await store.exists({ $or: [{ _id: doc._id }, { refNumber: doc.refNumber }] })) { result.skipped++; continue; }
      const fileName = doc.source === 'upload' ? uploadName(doc.refNumber, doc.fileExt) : pdfName(doc.refNumber);
      const pdf = byName.get(fileName);
      if (doc.source === 'upload' && !pdf) throw new V.ValidationError(`its file ${fileName} is not in the Drive folder`);
      const preview = isOffice(doc) && byName.get(previewName(doc.refNumber));
      await store.insertRaw({ ...doc, jsonFileId: f.id, ...(preview && { previewFileId: preview.id }), ...(pdf ? { pdfFileId: pdf.id, pdfStatus: 'ok' } : { pdfStatus: 'pending', pdfMessage: 'Restored from Google Drive without a PDF.' }) });
      result.restored.push(doc.refNumber);
    } catch (e) {
      if (e.status === 409) { result.skipped++; continue; }
      if (!isDriveError(e) && !(e instanceof V.ValidationError) && !(e instanceof SyntaxError)) throw e;
      result.failed.push({ file: f.name, reason: e.message });
    }
  }
  return result;
}

module.exports = { searchFields, SEARCH_MAX, meta, rowToApi, saveQuotation, loadQuotation, savePdf, uploadFields, addUploaded, createPreview, isOffice, previewName, tempName, PREVIEW_MISSING, findPicture, fileIds, removeFiles, restoreFromDrive, fromJson, jsonFor, pdfName, jsonName, uploadName, fileKind, NOT_CONFIGURED };
