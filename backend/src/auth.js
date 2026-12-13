'use strict';
// Simple password login gate. The password lives only in the APP_PASSWORD environment variable.
// POST /api/login with the right password returns a signed token "<expiry>.<HMAC-SHA256>".
// The frontend keeps it in sessionStorage and sends it as "Authorization: Bearer <token>".
// The signing key is derived from APP_PASSWORD, so changing the password signs every device out.
const crypto = require('crypto');

const TTL_S = 12 * 60 * 60; // a token is valid for 12 hours (and is dropped when the browser tab closes)
const password = () => process.env.APP_PASSWORD || '';
const key = () => crypto.createHash('sha256').update('aps-token-v1\0' + password()).digest();
const mac = (data) => crypto.createHmac('sha256', key()).update(data).digest('base64url');
const sha = (s) => crypto.createHash('sha256').update(String(s ?? '')).digest();
const sameBytes = (a, b) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function validToken(token) {
  if (!password()) return false;
  const [exp, sig, extra] = String(token || '').split('.');
  if (extra !== undefined || !/^\d+$/.test(exp || '') || !sig || Number(exp) < Date.now() / 1000) return false;
  return sameBytes(sig, mac(exp));
}
const bearer = (req) => { const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || '')); return m ? m[1] : ''; };
const notConfigured = () => Object.assign(new Error('Login is not configured (APP_PASSWORD is not set on the server).'), { status: 503, expose: true });

module.exports = {
  TTL_S,
  configured: () => !!password(),
  /** Constant-time comparison of SHA-256 hashes (no early exit, no length leak). */
  checkPassword: (input) => !!password() && sameBytes(sha(input), sha(password())),
  issueToken: () => { const exp = String(Math.floor(Date.now() / 1000) + TTL_S); return `${exp}.${mac(exp)}`; },
  validToken,
  notConfigured,
  /** Express middleware: 401 without a valid token. Fails closed (503) when APP_PASSWORD is not set. */
  require: (req, _res, next) => {
    if (!password()) return next(notConfigured());
    if (!validToken(bearer(req))) return next(Object.assign(new Error('Please log in.'), { status: 401 }));
    next();
  },
};
