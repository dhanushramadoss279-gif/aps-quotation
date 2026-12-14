'use strict';
// Google Drive storage for quotation PDFs, JSON copies and pictures. OAuth2 with the owner's own Google account and
// the narrow scope drive.file (the app sees only files it created itself).
// Settings come only from environment variables and are never logged or sent to the browser:
//   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, optional GOOGLE_DRIVE_FOLDER_ID
// Without GOOGLE_DRIVE_FOLDER_ID a folder "APS Quotations" is found (or created once) and used.
// Only the Drive part of googleapis is loaded: the full package is ~240 MB and slow to start.
const { Readable } = require('stream');
const { drive: makeDrive, auth } = require('googleapis/build/src/apis/drive');

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER_NAME = 'APS Quotations';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const REQUIRED = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN'];
const env = (k) => String(process.env[k] || '').trim();
const missing = () => REQUIRED.filter((k) => !env(k));
const configured = () => missing().length === 0;

let client = null; let clientKey = ''; let folderPromise = null;
function drive() {
  const m = missing();
  if (m.length) throw Object.assign(new Error(`Google Drive is not configured (missing ${m.join(', ')}).`), { status: 503, expose: true, notConfigured: true });
  const key = REQUIRED.map(env).join('\0'); // rebuild if the settings change (tests, restarts)
  if (!client || key !== clientKey) {
    const oauth = new auth.OAuth2(env('GOOGLE_CLIENT_ID'), env('GOOGLE_CLIENT_SECRET'));
    oauth.setCredentials({ refresh_token: env('GOOGLE_REFRESH_TOKEN') });
    client = makeDrive({ version: 'v3', auth: oauth, timeout: 30_000 }); clientKey = key; folderPromise = null;
  }
  return client;
}

/**
 * Turns a googleapis error into a short, safe Error. The raw error carries the request config (with the
 * Authorization header and access token), so it must never be logged or rethrown as is.
 */
function clean(e) {
  if (e && e.drive) return e;
  const status = Number(e?.response?.status || e?.status || 0);
  const apiMsg = e?.response?.data?.error?.message || e?.response?.data?.error_description || e?.response?.data?.error;
  let text = typeof apiMsg === 'string' ? apiMsg : (e?.message || 'unknown error');
  if (/invalid_grant/i.test(text) || /invalid_grant/i.test(String(e?.message))) text = 'Google refused the refresh token (invalid_grant). Create a new one with scripts/get-drive-token.js.';
  else if (/invalid_client/i.test(text)) text = 'Google refused the client ID or secret (invalid_client).';
  text = text.replace(/ya29\.[\w.-]+/g, '<hidden>').replace(/1\/\/[\w.-]+/g, '<hidden>').slice(0, 300);
  return Object.assign(new Error(`Google Drive error${status ? ` (${status})` : ''}: ${text}`), { status: 502, expose: true, drive: true, driveStatus: status });
}
const call = async (fn) => { try { return await fn(drive()); } catch (e) { throw clean(e); } };
const isNotFound = (e) => e && e.driveStatus === 404;
const q = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const body = (data) => (Buffer.isBuffer(data) || data instanceof Uint8Array ? Readable.from([Buffer.from(data)]) : data);

/** The Drive folder all files go into: GOOGLE_DRIVE_FOLDER_ID, or "APS Quotations" (found or created once). */
function folderId() {
  if (env('GOOGLE_DRIVE_FOLDER_ID')) return Promise.resolve(env('GOOGLE_DRIVE_FOLDER_ID'));
  drive();
  if (!folderPromise) {
    folderPromise = call(async (d) => {
      const found = await d.files.list({ q: `name = '${q(FOLDER_NAME)}' and mimeType = '${FOLDER_MIME}' and trashed = false`, fields: 'files(id)', orderBy: 'createdTime', pageSize: 1, spaces: 'drive' });
      if (found.data.files?.length) return found.data.files[0].id;
      return (await d.files.create({ requestBody: { name: FOLDER_NAME, mimeType: FOLDER_MIME }, fields: 'id' })).data.id;
    });
    folderPromise.catch(() => { folderPromise = null; });
  }
  return folderPromise;
}

/** Uploads a new file and returns its Drive file ID. */
async function put(name, data, mimeType) {
  const parent = await folderId();
  return call(async (d) => (await d.files.create({ requestBody: { name, parents: [parent] }, media: { mimeType, body: body(data) }, fields: 'id' })).data.id);
}
/** Replaces the content (and optionally the name) of an existing file; the file ID stays the same. */
async function replace(fileId, data, mimeType, name) {
  return call(async (d) => (await d.files.update({ fileId, requestBody: name ? { name } : {}, media: { mimeType, body: body(data) }, fields: 'id' })).data.id);
}
/** Readable stream of the file content. */
async function get(fileId) {
  return call(async (d) => (await d.files.get({ fileId, alt: 'media' }, { responseType: 'stream' })).data);
}
/** Whole file content as a Buffer (small files: JSON, pictures). */
async function getBuffer(fileId) {
  return call(async (d) => Buffer.from((await d.files.get({ fileId, alt: 'media' }, { responseType: 'arraybuffer' })).data));
}
/** Moves the file to the Drive trash (recoverable for 30 days), or deletes it for good with { permanent: true }. A missing file counts as removed. */
async function remove(fileId, { permanent = false } = {}) {
  try { await call((d) => (permanent ? d.files.delete({ fileId }) : d.files.update({ fileId, requestBody: { trashed: true }, fields: 'id' }))); }
  catch (e) { if (!isNotFound(e)) throw e; }
}
/** true when the file exists and is not in the trash. */
async function exists(fileId) {
  try { return !(await call(async (d) => (await d.files.get({ fileId, fields: 'id,trashed' })).data)).trashed; }
  catch (e) { if (isNotFound(e)) return false; throw e; }
}
/** Files in the folder whose name starts with the prefix (not trashed): [{ id, name, mimeType, size }]. */
async function list(prefix = '') {
  const parent = await folderId(); const out = []; let pageToken;
  do {
    const res = await call((d) => d.files.list({ q: `'${q(parent)}' in parents and trashed = false${prefix ? ` and name contains '${q(prefix)}'` : ''}`, fields: 'nextPageToken, files(id,name,mimeType,size)', pageSize: 1000, pageToken, spaces: 'drive' }));
    for (const f of res.data.files || []) if (f.name.startsWith(prefix)) out.push(f);
    pageToken = res.data.nextPageToken;
  } while (pageToken);
  return out;
}

module.exports = { SCOPE, FOLDER_NAME, configured, missing, folderId, put, replace, get, getBuffer, remove, exists, list, isNotFound, cleanError: clean };
