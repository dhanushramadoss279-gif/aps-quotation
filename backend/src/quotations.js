'use strict';
// Google Drive side of quotations: pictures, the PDF and the JSON copy, deletion and restore.
// MongoDB is always written first. A Drive problem never fails a quotation save: the picture stays in MongoDB
// (as a data URL) and pdfStatus stays "pending" with a message, so the upload can be retried.
const crypto = require('crypto');
const storage = require('./storage');
const store = require('./store');
const V = require('./validate');

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const NOT_CONFIGURED = 'Google Drive is not configured on the server.';
const safe = (no) => String(no).replace(/[^\w.-]+/g, '-').slice(0, 80) || 'quotation';
const pdfName = (no) => `Q-${safe(no)}.pdf`;
const jsonName = (no) => `Q-${safe(no)}.json`;
const isDriveError = (e) => !!(e && (e.drive || e.notConfigured));
const mimeOf = (dataUrl) => (/^data:(image\/(?:png|jpeg|webp));/.exec(dataUrl) || [])[1] || 'image/jpeg';
const httpErr = (status, message) => Object.assign(new Error(message), { status, expose: true });

/** One picture in a common shape. Old quotations store a plain data-URL string; it gets a stable id from its position. */
function norm(p, i, k) {
  if (typeof p === 'string') return { id: `L${i}-${k}`, mime: mimeOf(p), dataUrl: p, legacy: true };
  return { id: String(p.id), mime: p.mime || 'image/jpeg', imageFileId: p.imageFileId, dataUrl: p.dataUrl };
}
const eachPicture = (doc, fn) => (doc.items || []).forEach((it, i) => (it.images || []).forEach((p, k) => fn(norm(p, i, k), i, k, p)));

/** What the API sends to the browser: no Drive file IDs and no picture data (pictures come from the image endpoint). */
function toApi(doc) {
  if (!doc) return doc;
  const { pdfFileId, jsonFileId, ...rest } = doc; // eslint-disable-line no-unused-vars
  const out = { ...rest, pdfStatus: doc.pdfStatus === 'ok' ? 'ok' : 'pending' };
  if (Array.isArray(doc.items)) out.items = doc.items.map((it, i) => ({ ...it, images: (it.images || []).map((p, k) => { const n = norm(p, i, k); return { id: n.id, mime: n.mime }; }) }));
  return out;
}
const rowToApi = (r) => ({ ...r, pdfStatus: r.pdfStatus === 'ok' ? 'ok' : 'pending' });

/**
 * Uploads the pictures still held in MongoDB to Drive and replaces each with { id, mime, imageFileId }.
 * Each entry is swapped only if it is still the same picture, so nothing is lost when two runs overlap.
 * legacy: also move old data-URL strings. confirm: check the file exists in Drive before removing the data URL.
 */
async function uploadPictures(doc, { legacy = false, confirm = false, dryRun = false } = {}) {
  const todo = [];
  eachPicture(doc, (n, i, k, raw) => { if (n.dataUrl && !n.imageFileId && (legacy || !n.legacy)) todo.push({ n, i, k, raw }); });
  if (!todo.length) return { doc, moved: 0, failed: 0, warning: '' };
  if (dryRun) return { doc, moved: 0, failed: 0, pending: todo.length, warning: '' };
  if (!storage.configured()) return { doc, moved: 0, failed: todo.length, warning: `${NOT_CONFIGURED} ${todo.length} picture(s) stay in the database for now.` };
  let cur = doc; let moved = 0; let failed = 0; let last = null;
  for (const { n, i, k, raw } of todo) {
    let fileId = null;
    try {
      const { bytes, mime } = V.picture(n.dataUrl, 'Picture');
      fileId = await storage.put(`Q-${safe(doc.refNumber)}-item${i + 1}-${k + 1}.${EXT[mime]}`, bytes, mime);
      if (confirm && !(await storage.exists(fileId))) throw httpErr(502, 'upload could not be confirmed');
      const path = `items.${i}.images.${k}`;
      const same = typeof raw === 'string' ? { [path]: raw } : { [`${path}.id`]: n.id, [`${path}.dataUrl`]: { $exists: true } };
      const entry = { id: n.legacy ? crypto.randomUUID() : n.id, mime, imageFileId: fileId };
      const updated = await store.patch(doc._id, { $set: { [path]: entry } }, same);
      if (!updated) { await storage.remove(fileId, { permanent: true }).catch(() => {}); continue; } // changed meanwhile: keep the database copy
      cur = updated; moved++;
    } catch (e) {
      failed++; last = e;
      if (fileId) await storage.remove(fileId, { permanent: true }).catch(() => {});
      if (!isDriveError(e) && !(e instanceof V.ValidationError)) throw e;
    }
  }
  const warning = failed ? `${failed} picture(s) could not be stored in Google Drive and stay in the database for now (${last.message})` : '';
  return { doc: cur, moved, failed, warning };
}

/** The JSON copy kept next to the PDF: quotation data only (no Drive IDs, no settings secrets, no tokens). */
function jsonFor(doc) {
  const items = (doc.items || []).map((it, i) => ({ ...it, images: (it.images || []).map((p, k) => { const n = norm(p, i, k); return n.imageFileId ? { id: n.id, mime: n.mime, imageFileId: n.imageFileId } : { id: n.id, mime: n.mime, dataUrl: n.dataUrl }; }) }));
  const pick = ['_id', 'refNumber', 'baseNo', 'revisionOf', 'date', 'subject', 'customer', 'projectName', 'projectAddress', 'gstPercent', 'notes', 'company', 'subtotal', 'gstAmount', 'grandTotal', 'createdAt', 'updatedAt'];
  const quotation = Object.fromEntries(pick.filter((k) => doc[k] !== undefined).map((k) => [k, doc[k]]));
  return { format: 'aps-quotation', version: 1, quotation: { ...quotation, items } };
}

/** Replaces a Drive file, or uploads a new one when it is gone (for example deleted by hand in Drive). */
async function replaceOrPut(fileId, name, data, mime) {
  if (fileId) {
    try { return await storage.replace(fileId, data, mime, name); }
    catch (e) { if (!storage.isNotFound(e)) throw e; }
  }
  return storage.put(name, data, mime);
}

/** Writes Q-<no>.json for the quotation (create or replace) and stores its ID. */
async function writeJson(doc) {
  const jsonFileId = await replaceOrPut(doc.jsonFileId, jsonName(doc.refNumber), Buffer.from(JSON.stringify(jsonFor(doc), null, 2)), 'application/json');
  return store.patch(doc._id, { $set: { jsonFileId } });
}

/**
 * Stores the generated PDF and the JSON copy in Drive (create or replace) and sets pdfStatus "ok".
 * On a Drive problem pdfStatus is "pending" with a clear message; database errors are thrown.
 */
async function savePdf(id, pdf) {
  let doc = await store.get(id);
  if (!doc) throw httpErr(404, 'Quotation not found.');
  // Saved quotations never change, so a PDF already in Drive is kept (a repeated upload, e.g. after a lost answer, is a no-op).
  if (doc.pdfStatus === 'ok' && doc.pdfFileId) return { ok: true, doc, unchanged: true };
  try {
    if (!storage.configured()) throw Object.assign(new Error(NOT_CONFIGURED), { notConfigured: true });
    doc = (await uploadPictures(doc)).doc; // retry pictures that are still waiting, so the JSON can point to Drive
    const pdfFileId = await replaceOrPut(doc.pdfFileId, pdfName(doc.refNumber), pdf, 'application/pdf');
    doc = await store.patch(id, { $set: { pdfFileId } }); // kept at once, so a retry replaces instead of duplicating
    doc = await writeJson(doc);
    doc = await store.patch(id, { $set: { pdfStatus: 'ok', pdfSavedAt: new Date().toISOString() }, $unset: { pdfMessage: 1 } });
    return { ok: true, doc };
  } catch (e) {
    if (!isDriveError(e)) throw e;
    const message = e.notConfigured ? `${NOT_CONFIGURED} The quotation is saved; the PDF upload is pending.` : `The quotation is saved, but the PDF could not be stored in Google Drive (${e.message}). Try again.`;
    doc = await store.patch(id, { $set: { pdfStatus: 'pending', pdfMessage: message } });
    return { ok: false, message, doc };
  }
}

/** Finds a picture of a quotation: { mime, fileId } (in Drive) or { mime, bytes } (still in MongoDB). */
function findPicture(doc, imageId) {
  let found = null;
  eachPicture(doc, (n) => { if (!found && n.id === imageId) found = n; });
  if (!found) return null;
  if (found.imageFileId) return { mime: found.mime, fileId: found.imageFileId, dataUrl: found.dataUrl };
  try { const { bytes, mime } = V.picture(found.dataUrl, 'Picture'); return { mime, bytes }; } catch { return null; }
}

/** Every Drive file of a quotation. */
function fileIds(doc) {
  const ids = [doc.pdfFileId, doc.jsonFileId];
  eachPicture(doc, (n) => ids.push(n.imageFileId));
  return ids.filter(Boolean);
}
/** Moves the quotation's Drive files to the Drive trash. Throws if any of them could not be removed. */
async function removeFiles(doc) {
  const ids = fileIds(doc);
  if (!ids.length) return;
  if (!storage.configured()) throw httpErr(503, `${NOT_CONFIGURED} Its files there cannot be deleted, so the quotation was not deleted.`);
  const results = await Promise.allSettled(ids.map((fid) => storage.remove(fid)));
  const bad = results.find((r) => r.status === 'rejected');
  if (bad) throw httpErr(502, `Could not delete the quotation's files in Google Drive (${bad.reason.message}). The quotation was not deleted; try again.`);
}

// ---------- restore from the JSON copies
const DRIVE_ID = /^[\w-]{10,200}$/;
function restoredPicture(p, label) {
  if (!p || typeof p !== 'object') throw new V.ValidationError(`${label} is invalid.`);
  const id = /^[\w-]{1,64}$/.test(String(p.id)) ? String(p.id) : crypto.randomUUID();
  if (p.imageFileId && DRIVE_ID.test(String(p.imageFileId)) && V.PICTURE_MIMES.includes(p.mime)) return { id, mime: p.mime, imageFileId: String(p.imageFileId) };
  return { id, mime: V.picture(p.dataUrl, label).mime, dataUrl: p.dataUrl };
}
/** Validates a JSON copy like a new quotation, keeping its id, number, dates and revision link. */
function fromJson(j) {
  const src = j && j.format === 'aps-quotation' && j.quotation;
  if (!src || typeof src !== 'object' || !store.isId(src._id)) throw new V.ValidationError('not an APS quotation file');
  const items = Array.isArray(src.items) ? src.items : [];
  const data = V.quotation({ ...src, items: items.map((it) => ({ ...it, images: [] })) }, null);
  data.items.forEach((it, i) => { it.images = (items[i].images || []).slice(0, 3).map((p, k) => restoredPicture(p, `Item ${i + 1} picture ${k + 1}`)); });
  data.company = src.company ? V.company(src.company) : null;
  const iso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : new Date().toISOString());
  const doc = { ...data, _id: src._id, createdAt: iso(src.createdAt), updatedAt: iso(src.updatedAt || src.createdAt) };
  if (store.isId(src.revisionOf)) doc.revisionOf = src.revisionOf;
  if (src.baseNo) doc.baseNo = V.str(src.baseNo, 60, 'Base number');
  return doc;
}
/** Re-creates quotations that are missing in MongoDB from the Q-*.json files in the Drive folder. */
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
      const pdf = byName.get(pdfName(doc.refNumber));
      await store.insertRaw({ ...doc, jsonFileId: f.id, ...(pdf ? { pdfFileId: pdf.id, pdfStatus: 'ok' } : { pdfStatus: 'pending', pdfMessage: 'Restored from Google Drive without a PDF.' }) });
      result.restored.push(doc.refNumber);
    } catch (e) {
      if (e.status === 409) { result.skipped++; continue; }
      if (!isDriveError(e) && !(e instanceof V.ValidationError) && !(e instanceof SyntaxError)) throw e;
      result.failed.push({ file: f.name, reason: e.message });
    }
  }
  return result;
}

module.exports = { toApi, rowToApi, uploadPictures, savePdf, writeJson, findPicture, removeFiles, fileIds, restoreFromDrive, fromJson, jsonFor, pdfName, jsonName, NOT_CONFIGURED };
