'use strict';
// Username + password login for two accounts, both from environment variables only:
//   ADMIN_USERNAME, ADMIN_PASSWORD  -> role "admin" (may also delete)
//   USER_USERNAME,  USER_PASSWORD   -> role "user"  (everything except deleting)
// POST /api/login with the right username and password returns a signed token
//   "<expiry>.<role>.<username base64url>.<HMAC-SHA256 of the first three parts>"
// The role is inside the signed part, so changing it breaks the signature. The frontend keeps the token in
// sessionStorage and sends it as "Authorization: Bearer <token>". The signing key is derived from all four values,
// so changing any of them signs every device out. Passwords and tokens are never logged.
const crypto = require('crypto');

const TTL_S = 12 * 60 * 60; // a token is valid for 12 hours (and is dropped when the browser tab closes)
const KEYS = ['ADMIN_USERNAME', 'ADMIN_PASSWORD', 'USER_USERNAME', 'USER_PASSWORD'];
const ROLES = ['admin', 'user'];
const env = (k) => String(process.env[k] || '');
const userKey = (u) => String(u ?? '').trim().toLowerCase(); // usernames: case and outer spaces ignored
const missing = () => KEYS.filter((k) => !env(k).trim());
const sameNames = () => !missing().length && userKey(env('ADMIN_USERNAME')) === userKey(env('USER_USERNAME'));
const configured = () => !missing().length && !sameNames();

const key = () => crypto.createHash('sha256').update('aps-token-v2\0' + KEYS.map(env).join('\0')).digest();
const mac = (data) => crypto.createHmac('sha256', key()).update(data).digest('base64url');
const sha = (s) => crypto.createHash('sha256').update(String(s ?? '')).digest();
const sameBytes = (a, b) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64url');
const unb64 = (s) => Buffer.from(s, 'base64url').toString('utf8');

function accounts() {
  return [
    { role: 'admin', username: env('ADMIN_USERNAME').trim(), password: env('ADMIN_PASSWORD') },
    { role: 'user', username: env('USER_USERNAME').trim(), password: env('USER_PASSWORD') },
  ];
}

/**
 * Returns { username, role } for correct credentials, else null. Both accounts are always compared (hashes, constant
 * time, no early exit), so the answer time does not reveal which part was wrong.
 */
function checkLogin(username, password) {
  if (!configured()) return null;
  const u = sha(userKey(username)); const p = sha(password);
  let found = null;
  for (const a of accounts()) {
    const okUser = crypto.timingSafeEqual(u, sha(userKey(a.username)));
    const okPass = crypto.timingSafeEqual(p, sha(a.password));
    if (okUser & okPass && !found) found = { username: a.username, role: a.role };
  }
  return found;
}

function issueToken({ username, role }) {
  const exp = String(Math.floor(Date.now() / 1000) + TTL_S);
  const body = `${exp}.${role}.${b64(username)}`;
  return `${body}.${mac(body)}`;
}

/** { username, role } for a valid, unexpired, untampered token of a still-existing account; otherwise null. */
function readToken(token) {
  if (!configured()) return null;
  const parts = String(token || '').split('.');
  if (parts.length !== 4) return null;
  const [exp, role, user, sig] = parts;
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000 || !ROLES.includes(role) || !/^[\w-]+$/.test(user) || !sig) return null;
  if (!sameBytes(sig, mac(`${exp}.${role}.${user}`))) return null;
  const username = unb64(user);
  const acc = accounts().find((a) => a.role === role);
  if (!acc || userKey(acc.username) !== userKey(username)) return null; // the role must belong to that username
  return { username: acc.username, role };
}

const bearer = (req) => { const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || '')); return m ? m[1] : ''; };
function notConfigured() {
  const m = missing();
  const text = m.length ? `Login is not configured (missing on the server: ${m.join(', ')}).`
    : 'Login is not configured: ADMIN_USERNAME and USER_USERNAME must be different.';
  return Object.assign(new Error(text), { status: 503, expose: true });
}

module.exports = {
  TTL_S, KEYS,
  configured, missing,
  checkLogin, issueToken, readToken,
  validToken: (t) => !!readToken(t),
  notConfigured,
  /** Express middleware: 401 without a valid token; sets req.auth = { username, role }. Fails closed (503) when not configured. */
  require: (req, _res, next) => {
    if (!configured()) return next(notConfigured());
    const who = readToken(bearer(req));
    if (!who) return next(Object.assign(new Error('Please log in.'), { status: 401 }));
    req.auth = who;
    next();
  },
  /** Express middleware for every route that deletes data or Drive files: only the admin. */
  requireAdmin: (req, _res, next) => {
    if (req.auth?.role === 'admin') return next();
    next(Object.assign(new Error('Only the admin can delete quotations. You are logged in as a normal user; ask the admin to delete this.'), { status: 403, expose: true }));
  },
};
