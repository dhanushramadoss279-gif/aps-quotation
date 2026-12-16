'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const multer = require('multer');
const store = require('./store');
const auth = require('./auth');
const V = require('./validate');
const Q = require('./quotations');
const storage = require('./storage');
const U = require('./uploads');

const err = (status, message) => Object.assign(new Error(message), { status });
const notFound = () => err(404, 'Quotation not found.');
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const getSettings = () => store.getSettings();

// PDF upload: kept in memory, one file in the field "pdf", at most 10 MB, must be application/pdf starting with %PDF-.
const PDF_MAX = 10 * 1024 * 1024;
const pdfUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: PDF_MAX, files: 1, fields: 5, parts: 6, fieldSize: 2048 },
  fileFilter: (_req, file, cb) => cb(file.mimetype === 'application/pdf' ? null : err(400, 'Only a PDF file (application/pdf) can be uploaded.'), file.mimetype === 'application/pdf') }).single('pdf');
const receivePdf = (req, res, next) => pdfUpload(req, res, (e) => {
  if (!e) return next();
  if (e.code === 'LIMIT_FILE_SIZE') return next(err(413, 'The PDF is too large (max 10 MB).'));
  if (e instanceof multer.MulterError) return next(err(400, 'Upload one PDF in the field "pdf" (and at most the three text fields).'));
  next(e);
});
// "Add quotation" file: one file in the field "file", at most 10 MB: PDF, Word, PowerPoint or Excel. Only the name's
// extension is looked at here (never the browser's MIME type); the content is checked against it by uploads.detect.
// Text fields: number, company, project, subject and the topics (a JSON list of up to 40 titles, hence 32 KB).
const docUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: U.UPLOAD_MAX, files: 1, fields: 5, parts: 6, fieldSize: 32 * 1024 },
  fileFilter: (_req, file, cb) => { try { U.checkName(file.originalname); cb(null, true); } catch (e) { cb(e, false); } } }).single('file');
const receiveDoc = (req, res, next) => docUpload(req, res, (e) => {
  if (!e) return next();
  if (e.code === 'LIMIT_FILE_SIZE') return next(err(413, 'The file is too large (max 10 MB).'));
  if (e instanceof multer.MulterError) return next(err(400, 'Upload one file in the field "file" (and at most the five text fields).'));
  next(e);
});
/** The file from receiveDoc: present, and its content matches its extension. { buffer, ext, type, mime } */
const docFile = (req) => {
  if (!req.file) throw err(400, 'Upload one file in the field "file".');
  return { buffer: req.file.buffer, ...U.detect(req.file.originalname, req.file.buffer) };
};
/** The uploaded PDF from receivePdf, checked: present and really a PDF. */
const pdfFile = (req) => {
  if (!req.file) throw err(400, 'Upload one PDF in the field "pdf".');
  if (!isPdf(req.file.buffer)) throw err(400, 'This is not a PDF file (it does not start with %PDF).');
  return req.file.buffer;
};
const isPdf = (buf) => Buffer.isBuffer(buf) && buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';
const idParam = (req) => { const id = String(req.params.id); if (!store.isId(id)) throw notFound(); return id; };
/** Sends a Drive file to the browser; a Drive failure answers 502/503 with a clear message instead of a broken download. */
async function sendDriveFile(res, fileId, headers) {
  const stream = await storage.get(fileId);
  res.set(headers);
  stream.on('error', (e) => { console.error('Google Drive download stopped: ' + String(e && e.message).slice(0, 200)); res.destroy(); });
  stream.pipe(res);
}

function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], styleSrc: ["'self'", "'unsafe-inline'"], frameSrc: ["'self'", 'blob:'], objectSrc: ["'self'", 'blob:'], frameAncestors: ["'self'"], connectSrc: ["'self'"] } } }));
  const origins = (process.env.CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  app.use(cors({ origin: origins.length ? origins : false })); // same-origin by default; list dev origins in CORS_ORIGIN
  app.use(express.json({ limit: '20mb' })); // up to 60 items x 3 pictures; pictures are checked one by one (max 2 MB)
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: true, legacyHeaders: false }));
  const writeLimit = rateLimit({ windowMs: 60_000, limit: 40, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many changes; please wait a minute.' } });
  // Brute-force guard: at most 10 login attempts per 15 minutes per IP.
  const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many login attempts. Please wait 15 minutes and try again.' } });

  // ---------- public
  app.get('/api/health', (_q, res) => res.json({ ok: true }));
  app.post('/api/login', loginLimit, (req, res, next) => {
    if (!auth.configured()) return next(auth.notConfigured());
    const b = req.body ?? {};
    const who = auth.checkLogin(typeof b.username === 'string' ? b.username : '', typeof b.password === 'string' ? b.password : '');
    if (!who) return next(err(401, 'Wrong username or password.'));
    res.json({ token: auth.issueToken(who), expiresIn: auth.TTL_S, username: who.username, role: who.role });
  });

  // ---------- everything below needs "Authorization: Bearer <token>"
  app.use('/api', auth.require);
  app.get('/api/me', (req, res) => res.json({ username: req.auth.username, role: req.auth.role }));
  // Deleting a quotation (made in the app, a revision or an added PDF) with its Drive files needs the admin role
  // (403 for a normal user). Both roles may add and remove materials and finishes.
  const adminOnly = auth.requireAdmin;
  const OPEN_TO_BOTH = /^\/(materials|finishes)\/[^/]+\/?$/; // DELETE routes the normal user may use too
  // Safety net: any other DELETE request under /api, including ones added later, needs the admin role.
  app.use('/api', (req, res, next) => (req.method === 'DELETE' && !OPEN_TO_BOTH.test(req.path) ? adminOnly(req, res, next) : next()));

  app.get('/api/materials', wrap(async (_q, res) => res.json(await store.materials())));
  app.post('/api/materials', writeLimit, wrap(async (req, res) => {
    const b = req.body ?? {};
    const m = { name: V.str(b.name, 120, 'Material name', { required: true }).trim(), grade: V.str(b.grade, 80, 'Grade').trim(), workTitle: V.str(b.workTitle, 200, 'Work title').trim(), unit: V.str(b.unit, 20, 'Unit').trim() };
    const doc = await store.addMaterial(m);
    if (!doc) throw err(409, 'This material is already in the list.');
    res.status(201).json(doc);
  }));
  app.delete('/api/materials/:id', writeLimit, wrap(async (req, res) => {
    if (!(await store.removeMaterial(String(req.params.id)))) throw err(404, 'Material not found.');
    res.json({ ok: true });
  }));

  app.get('/api/finishes', wrap(async (_q, res) => res.json(await store.finishes())));
  app.post('/api/finishes', writeLimit, wrap(async (req, res) => {
    const name = V.str((req.body ?? {}).name, 80, 'Finish name', { required: true }).trim();
    const doc = await store.addFinish(name);
    if (!doc) throw err(409, 'This finish is already in the list.');
    res.status(201).json(doc);
  }));
  app.delete('/api/finishes/:id', writeLimit, wrap(async (req, res) => {
    if (!(await store.removeFinish(String(req.params.id)))) throw err(404, 'Finish not found.');
    res.json({ ok: true });
  }));

  app.get('/api/settings', wrap(async (_q, res) => res.json(await getSettings())));
  app.put('/api/settings', writeLimit, wrap(async (req, res) => {
    const b = req.body ?? {};
    const company = V.company(b.company);
    const d = b.defaults ?? {};
    const defaultsDoc = { notes: V.str(d.notes, 4000, 'Default notes'), specification: V.str(d.specification, 1000, 'Default specification'), gstPercent: V.str(d.gstPercent ?? '0', 6, 'GST %') };
    if (!/^\d+(\.\d+)?$/.test(defaultsDoc.gstPercent) || Number(defaultsDoc.gstPercent) > 100) throw new V.ValidationError('Default GST % must be between 0 and 100.');
    res.json(await store.saveSettings({ company, defaults: defaultsDoc }));
  }));

  // Without q: newest first. With q (number, company or project): natural number order. Next page: ?cursor=<nextCursor>.
  app.get('/api/quotations', wrap(async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const q = String(req.query.q ?? '').trim().slice(0, 60);
    const cursor = String(req.query.cursor ?? '').slice(0, 500);
    const [total, page] = await Promise.all([store.total(), store.list({ q, limit, cursor })]);
    res.json({ total, rows: page.rows.map(Q.rowToApi), nextCursor: page.nextCursor });
  }));
  // "Add quotation": an existing PDF, Word, PowerPoint or Excel file with its number, company and project.
  // Any logged-in user may add one.
  app.post('/api/quotations/upload', writeLimit, receiveDoc, wrap(async (req, res) => {
    const file = docFile(req);
    res.status(201).json(await Q.addUploaded(Q.uploadFields(req.body), file));
  }));
  // Rebuilds quotations that are missing in MongoDB from the Q-*.json copies in Google Drive.
  app.post('/api/quotations/restore-from-drive', writeLimit, wrap(async (_req, res) => res.json(await Q.restoreFromDrive())));
  // The record (number, company, project, PDF status, revision link): from MongoDB only.
  app.get('/api/quotations/:id', wrap(async (req, res) => {
    const doc = await store.get(req.params.id);
    if (!doc) throw notFound();
    res.json(Q.meta(doc));
  }));
  // The whole quotation (items, notes, ...) for the edit form and a PDF built in the browser: from Q-<no>.json in Drive.
  app.get('/api/quotations/:id/data', wrap(async (req, res) => {
    const doc = await store.get(idParam(req));
    if (!doc) throw notFound();
    res.json(await Q.loadQuotation(doc));
  }));
  app.get('/api/quotations/:id/next-revision', wrap(async (req, res) => {
    const next = await store.nextRevision(req.params.id);
    if (!next) throw notFound();
    res.json(next);
  }));
  // New quotation: the record in MongoDB, the pictures and Q-<no>.json in Drive. If Drive fails, nothing is saved.
  app.post('/api/quotations', writeLimit, wrap(async (req, res) => {
    const data = V.quotation(req.body, null); // validate first (no DB needed)
    data.company = (await getSettings()).company;
    res.status(201).json(await Q.saveQuotation(data));
  }));
  // Editing never changes a saved quotation: it saves a NEW quotation <base>_<n> with its own pictures, PDF and JSON.
  app.put('/api/quotations/:id', writeLimit, wrap(async (req, res) => {
    const id = idParam(req);
    const data = V.quotation({ ...(req.body ?? {}), refNumber: 'revision' }, null); // the number is given by the server
    data.company = (await getSettings()).company;
    const created = await Q.saveQuotation(data, { revisionOf: id });
    if (!created) throw notFound();
    res.status(201).json(created);
  }));
  // The PDF generated in the browser, stored in Drive with the JSON copy next to it.
  app.put('/api/quotations/:id/pdf', writeLimit, wrap(async (req, _res, next) => { idParam(req); next(); }), receivePdf, wrap(async (req, res) => {
    const r = await Q.savePdf(req.params.id, pdfFile(req));
    if (!r.ok) return res.status(503).json({ message: r.message, pdfStatus: 'pending' });
    res.json({ pdfStatus: 'ok', refNumber: r.doc.refNumber });
  }));
  app.get('/api/quotations/:id/pdf', wrap(async (req, res) => {
    const doc = await store.get(idParam(req));
    if (!doc) throw notFound();
    if (!doc.pdfFileId || doc.pdfStatus !== 'ok') throw err(404, 'The PDF of this quotation is not in Google Drive yet.');
    // An added Word / PowerPoint / Excel file is shown through its PDF preview (made by Google Drive), never itself.
    if (Q.isOffice(doc)) {
      if (!doc.previewFileId) throw err(404, Q.PREVIEW_MISSING);
      try {
        return await sendDriveFile(res, doc.previewFileId, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${Q.previewName(doc.refNumber)}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
      } catch (e) {
        if (storage.isNotFound(e)) { // removed by hand in Drive: offer "Create preview" again
          await store.patch(doc._id, { $unset: { previewFileId: 1 }, $set: { previewMessage: `${Q.PREVIEW_MISSING} (The preview was missing in Google Drive.)` } }, { previewFileId: doc.previewFileId });
          throw err(404, Q.PREVIEW_MISSING);
        }
        throw e;
      }
    }
    try {
      await sendDriveFile(res, doc.pdfFileId, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${Q.pdfName(doc.refNumber)}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    } catch (e) {
      if (storage.isNotFound(e)) { // removed by hand in Drive: let the app upload it again
        await store.patch(doc._id, { $set: { pdfStatus: 'pending', pdfMessage: 'The PDF was missing in Google Drive. Upload it again.' } });
        throw err(404, 'The PDF is missing in Google Drive. Open the quotation and upload it again.');
      }
      throw e;
    }
  }));
  // An added file (any type) as a download: never shown inline, the browser must not guess its type.
  app.get('/api/quotations/:id/file', wrap(async (req, res) => {
    const doc = await store.get(idParam(req));
    if (!doc) throw notFound();
    if (doc.source !== 'upload' || !doc.pdfFileId) throw err(404, 'This quotation has no added file.');
    const { fileExt } = Q.fileKind(doc);
    try {
      await sendDriveFile(res, doc.pdfFileId, { 'Content-Type': U.mimeOf(fileExt), 'Content-Disposition': `attachment; filename="${Q.uploadName(doc.refNumber, fileExt)}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
    } catch (e) {
      if (storage.isNotFound(e)) throw err(404, 'The file is missing in Google Drive.');
      throw e;
    }
  }));
  // "Create preview" (admin): makes the PDF preview of an added Word/PowerPoint/Excel file that has none.
  // 200 with preview "ok", or 502 with the reason (the original stays as it is).
  app.post('/api/quotations/:id/preview', adminOnly, writeLimit, wrap(async (req, res) => {
    const r = await Q.createPreview(idParam(req));
    if (!r.ok) return res.status(502).json({ message: r.message || Q.PREVIEW_MISSING, ...Q.meta(r.doc) });
    res.json(Q.meta(r.doc));
  }));
  app.get('/api/quotations/:id/images/:imageId', wrap(async (req, res) => {
    const doc = await store.get(idParam(req));
    const pic = doc && Q.findPicture(doc, String(req.params.imageId));
    if (!pic) throw err(404, 'Picture not found.');
    await sendDriveFile(res, pic.fileId, { 'Content-Type': pic.mime, 'Cache-Control': 'private, max-age=86400' }); // a picture id never changes content
  }));
  // Deletes every Drive file of the quotation first (PDF, JSON copy, pictures; to the Drive trash), then its record.
  // If Drive cannot be reached nothing is deleted. Other revisions are separate quotations and stay.
  app.delete('/api/quotations/:id', adminOnly, writeLimit, wrap(async (req, res) => {
    const doc = await store.get(idParam(req));
    if (!doc) throw notFound();
    await Q.removeFiles(doc);
    if (!(await store.remove(doc._id))) throw notFound();
    res.json({ ok: true });
  }));
  app.use('/api', (_q, _r, next) => next(err(404, 'Not found.')));

  const dist = path.join(__dirname, '..', '..', 'frontend', 'dist');
  if (fs.existsSync(dist)) { app.use(express.static(dist)); app.get(/^(?!\/api).*/, (_q, res) => res.sendFile(path.join(dist, 'index.html'))); }

  app.use((e, _req, res, _next) => {
    const status = e.status || e.statusCode || (e.type === 'entity.too.large' ? 413 : 500);
    if (status >= 500 && !e.expose) console.error(e);
    const message = status >= 500 ? (e.expose ? e.message : 'Server error. Please try again.')
      : e.type === 'entity.too.large' ? 'Request too large (reduce image sizes).' : e.message;
    res.status(status).json({ message });
  });
  return app;
}

async function main() {
  if (!auth.configured()) console.warn('WARNING: ' + auth.notConfigured().message + ' Every API call will be refused until it is fixed.');
  try { await store.connect(); } catch (e) { console.error('Cannot start: ' + e.message); process.exit(1); }
  const port = parseInt(process.env.PORT || '4000', 10);
  createApp().listen(port, () => console.log(`APS Quotation Generator running on http://localhost:${port}  (MongoDB connected)`));
}
if (require.main === module) main();
// Vercel loads this file and uses the exported Express app; locally `node src/server.js` listens on a port.
const app = createApp();
module.exports = app;
module.exports.createApp = createApp;
