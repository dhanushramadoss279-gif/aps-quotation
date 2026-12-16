'use strict';
// One-time fill of the search fields (subject + item titles) of quotations made in the app, from their Q-<no>.json
// copy in Google Drive (or, for records saved before that design, from the data still in MongoDB).
// Dry run by default: only counts what would change. With { apply: true } it sets the two fields; it never deletes
// anything and never touches added (uploaded) PDF/Word/PowerPoint/Excel quotations, which have no such data.
const storage = require('./storage');
const store = require('./store');
const { searchFields } = require('./quotations');

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Returns { checked, upToDate, changed, missingJson: [no], unreadable: [no], driveErrors: [{ no, reason }], uploadsSkipped, applied }.
 * `changed` counts records whose fields differ (dry run: would be changed). log(line) gets one line per problem.
 */
async function backfillSearchFields({ apply = false, batch = 200, log = () => {} } = {}) {
  const Q = store.models.Quotation;
  const r = { checked: 0, upToDate: 0, changed: 0, missingJson: [], unreadable: [], driveErrors: [], uploadsSkipped: 0, applied: !!apply };
  r.uploadsSkipped = await Q.countDocuments({ source: 'upload' });
  let last = '';
  for (;;) {
    const docs = await Q.find({ source: { $ne: 'upload' }, ...(last && { _id: { $gt: last } }) }, { refNumber: 1, subject: 1, itemTitles: 1, items: 1, jsonFileId: 1 })
      .sort({ _id: 1 }).limit(batch).lean();
    if (!docs.length) break;
    for (const doc of docs) {
      last = doc._id; r.checked++;
      const no = String(doc.refNumber);
      let src;
      if (Array.isArray(doc.items)) src = doc; // saved before the Drive design: the data is still here
      else if (!doc.jsonFileId) { r.missingJson.push(no); log(`missing   ${no}: no JSON copy in Google Drive`); continue; }
      else {
        try {
          const j = JSON.parse((await storage.getBuffer(doc.jsonFileId)).toString('utf8'));
          src = j && j.format === 'aps-quotation' && j.quotation;
          if (!src || typeof src !== 'object') throw new SyntaxError('not an APS quotation file');
        } catch (e) {
          if (storage.isNotFound(e)) { r.missingJson.push(no); log(`missing   ${no}: its JSON copy is not in Google Drive`); }
          else if (e instanceof SyntaxError) { r.unreadable.push(no); log(`unreadable ${no}: the JSON copy is damaged`); }
          else { r.driveErrors.push({ no, reason: String(e.message).slice(0, 200) }); log(`drive error ${no}: ${String(e.message).slice(0, 200)}`); } // cleaned by storage.js: no tokens
          continue;
        }
      }
      const f = searchFields(src);
      if (same(f.subject, doc.subject) && same(f.itemTitles, doc.itemTitles)) { r.upToDate++; continue; }
      r.changed++;
      if (apply) await Q.updateOne({ _id: doc._id }, { $set: { subject: f.subject, itemTitles: f.itemTitles } });
    }
  }
  return r;
}

module.exports = { backfillSearchFields };
