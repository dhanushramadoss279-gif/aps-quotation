'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const store = require('./store');
const auth = require('./auth');
const V = require('./validate');

const err = (status, message) => Object.assign(new Error(message), { status });
const notFound = () => err(404, 'Quotation not found.');
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const getSettings = () => store.getSettings();

function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:', 'blob:'], styleSrc: ["'self'", "'unsafe-inline'"], frameSrc: ["'self'", 'blob:'], objectSrc: ["'self'", 'blob:'], frameAncestors: ["'self'"], connectSrc: ["'self'"] } } }));
  const origins = (process.env.CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  app.use(cors({ origin: origins.length ? origins : false })); // same-origin by default; list dev origins in CORS_ORIGIN
  app.use(express.json({ limit: '6mb' }));
  app.use('/api', rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: true, legacyHeaders: false }));
  const writeLimit = rateLimit({ windowMs: 60_000, limit: 40, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many changes; please wait a minute.' } });
  // Brute-force guard: at most 10 login attempts per 15 minutes per IP.
  const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many login attempts. Please wait 15 minutes and try again.' } });

  // ---------- public
  app.get('/api/health', (_q, res) => res.json({ ok: true }));
  app.post('/api/login', loginLimit, (req, res, next) => {
    if (!auth.configured()) return next(auth.notConfigured());
    if (!auth.checkPassword((req.body ?? {}).password)) return next(err(401, 'Wrong password.'));
    res.json({ token: auth.issueToken(), expiresIn: auth.TTL_S });
  });

  // ---------- everything below needs "Authorization: Bearer <token>"
  app.use('/api', auth.require);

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

  app.get('/api/quotations', wrap(async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const q = String(req.query.q ?? '').trim().slice(0, 60);
    const [total, rows] = await Promise.all([store.total(), store.list(q, limit)]);
    res.json({ total, rows });
  }));
  app.get('/api/quotations/:id', wrap(async (req, res) => {
    const doc = await store.get(req.params.id);
    if (!doc) throw notFound();
    res.json(doc);
  }));
  app.post('/api/quotations', writeLimit, wrap(async (req, res) => {
    const data = V.quotation(req.body, null); // validate first (no DB needed)
    data.company = (await getSettings()).company;
    res.status(201).json(await store.create(data));
  }));
  app.put('/api/quotations/:id', writeLimit, wrap(async (req, res) => {
    const data = V.quotation(req.body, null);
    if (!store.isId(req.params.id)) throw notFound();
    data.company = (await getSettings()).company;
    const doc = await store.update(req.params.id, data);
    if (!doc) throw notFound();
    res.json(doc);
  }));
  app.delete('/api/quotations/:id', writeLimit, wrap(async (req, res) => {
    if (!(await store.remove(req.params.id))) throw notFound();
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
  if (!auth.configured()) console.warn('WARNING: APP_PASSWORD is not set - every API call will be refused until it is set.');
  try { await store.connect(); } catch (e) { console.error('Cannot start: ' + e.message); process.exit(1); }
  const port = parseInt(process.env.PORT || '4000', 10);
  createApp().listen(port, () => console.log(`APS Quotation Generator running on http://localhost:${port}  (MongoDB connected)`));
}
if (require.main === module) main();
// Vercel loads this file and uses the exported Express app; locally `node src/server.js` listens on a port.
const app = createApp();
module.exports = app;
module.exports.createApp = createApp;
