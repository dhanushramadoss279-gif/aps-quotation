#!/usr/bin/env node
'use strict';
// One-time helper: signs in with YOUR Google account and prints a refresh token for Google Drive (scope drive.file).
// The token is printed only in this terminal, once, at the very end. It is never written to any file and never shown
// in the browser. The client secret and the authorization code are never printed.
//
//   1. Stop the APS server first (this script listens on port 4000).
//   2. Put GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_ACCOUNT_EMAIL (the one Google account allowed) in backend/.env
//   3. cd backend ; node scripts/get-drive-token.js
//   4. Open the printed link, allow access, then copy the token from this terminal into backend/.env as GOOGLE_REFRESH_TOKEN
//
// The OAuth client (Google Cloud Console > APIs & Services > Credentials) must be of type "Web application" with the
// authorised redirect URI  http://localhost:4000/oauth2callback
//
// The callback is served on both 127.0.0.1 and ::1, so http://localhost:4000 works whichever one the browser uses.
// Wrong or stray requests are answered and ignored; the script keeps waiting until the real callback or 5 minutes.
// Account lock: after sign-in Drive is asked which account was used. If it is not GOOGLE_ACCOUNT_EMAIL, the refresh
// token is NOT printed (it is revoked at Google instead) and you are told to run the script again with the right account.
const http = require('http');
const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const { auth, drive: makeDrive } = require('googleapis/build/src/apis/drive');
const { SCOPE, normEmail, maskEmail, accountEmailOf } = require('../src/storage');

const PORT = 4000;
const HOSTS = ['127.0.0.1', '::1'];
const REDIRECT = `http://localhost:${PORT}/oauth2callback`;
const TIMEOUT_MS = 5 * 60 * 1000;
const id = String(process.env.GOOGLE_CLIENT_ID || '').trim();
const secret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
const allowed = normEmail(process.env.GOOGLE_ACCOUNT_EMAIL);

// ---------- every way the script can end prints its reason
let reason = 'the script ended unexpectedly';
process.on('exit', (code) => console.log(`\n[get-drive-token] ended (exit code ${code}): ${reason}`));
const end = (code, why) => { reason = why; process.exit(code); };
/** Removes anything secret from a message before it is printed. */
const secrets = [];
const scrub = (s) => {
  let t = String(s ?? '');
  for (const v of secrets) if (v && v.length >= 4) t = t.split(v).join('<hidden>');
  return t.replace(/ya29\.[\w.-]+/g, '<hidden>').replace(/1\/\/[\w.-]+/g, '<hidden>').replace(/GOCSPX-[\w-]+/g, '<hidden>').replace(/([?&](code|access_token|refresh_token|client_secret)=)[^&\s]+/g, '$1<hidden>').slice(0, 300);
};
process.on('SIGINT', () => end(130, 'cancelled with Ctrl+C'));
process.on('SIGTERM', () => end(143, 'stopped by another process (SIGTERM)'));
process.on('uncaughtException', (e) => end(1, 'unexpected error: ' + scrub(e && e.message)));
process.on('unhandledRejection', (e) => end(1, 'unexpected error: ' + scrub(e && e.message)));

if (!id || !secret) end(1, 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in backend/.env first.');
if (!allowed) end(1, 'GOOGLE_ACCOUNT_EMAIL must be set in backend/.env first (the one Google account that may store the quotations).');
secrets.push(secret);

const oauth = new auth.OAuth2(id, secret, REDIRECT);
const state = crypto.randomBytes(16).toString('hex'); // protects the callback against forged requests
const url = oauth.generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: [SCOPE], state, include_granted_scopes: false });

const page = (title, text) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:sans-serif;max-width:40em;margin:3em auto"><h2>${title}</h2><p>${text}</p></body>`;
const send = (res, code, title, text) => res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page(title, text));
const servers = [];
let busy = false; let done = false;

/** Answers the browser, then ends the script after the answer is sent. */
function finish(res, httpCode, title, text, exitCode, why, after) {
  done = true;
  res.on('finish', () => { if (after) after(); for (const s of servers) s.close(); setTimeout(() => end(exitCode, why), 50); });
  send(res, httpCode, title, text);
}

async function handle(req, res) {
  const u = new URL(req.url, REDIRECT);
  if (u.pathname !== '/oauth2callback') return send(res, 404, 'Not found', 'This address is only used for the Google sign-in callback.');
  if (done) return send(res, 410, 'Already finished', 'The sign-in is already finished. Look at the terminal.');
  if (u.searchParams.get('state') !== state) {
    console.log('Ignored a callback request with a wrong or missing "state" (not from this sign-in link). Still waiting...');
    return send(res, 400, 'Wrong request', 'This link does not belong to the running script. Use the link printed in the terminal. The script keeps waiting.');
  }
  if (u.searchParams.get('error')) {
    const err = scrub(u.searchParams.get('error'));
    return finish(res, 400, 'Not allowed', 'Access was not granted. You can close this tab.', 1, `Google returned "${err}" (access was not granted). Run the script again and allow access.`);
  }
  const code = u.searchParams.get('code') || '';
  if (!code) {
    console.log('Ignored a callback request without an authorization code. Still waiting...');
    return send(res, 400, 'No code', 'This request has no authorization code. Use the link printed in the terminal. The script keeps waiting.');
  }
  if (busy) return send(res, 409, 'Busy', 'A sign-in is already being completed. Look at the terminal.');
  busy = true; secrets.push(code);
  try {
    const { tokens } = await oauth.getToken(code);
    if (tokens.access_token) secrets.push(tokens.access_token);
    if (!tokens.refresh_token) {
      return finish(res, 500, 'No refresh token', 'Google did not send a refresh token. See the terminal.', 1,
        'Google did not return a refresh token. Remove this app under https://myaccount.google.com/permissions and run the script again.');
    }
    secrets.push(tokens.refresh_token);
    // Which account was used? Only the allowed one gets its token printed.
    oauth.setCredentials(tokens);
    let used = '';
    try { used = await accountEmailOf(makeDrive({ version: 'v3', auth: oauth, timeout: 30_000 })); }
    catch (e) {
      await oauth.revokeToken(tokens.refresh_token).catch(() => {});
      return finish(res, 500, 'Check failed', 'The signed-in account could not be checked. See the terminal.', 1,
        `the signed-in Google account could not be checked (${scrub(e?.response?.data?.error?.message || e?.message)}), so no token was printed. Run the script again.`);
    }
    if (normEmail(used) !== allowed) {
      await oauth.revokeToken(tokens.refresh_token).catch(() => {}); // the wrong account's access is withdrawn at once
      console.log(`\nWRONG GOOGLE ACCOUNT: you signed in as ${maskEmail(used)}, but GOOGLE_ACCOUNT_EMAIL is ${maskEmail(allowed)}.`);
      console.log('No refresh token was printed, and the access just granted was revoked.');
      return finish(res, 403, 'Wrong Google account', 'This is not the Google account allowed for APS Quotation. No token was issued. Look at the terminal.', 1,
        `wrong Google account (${maskEmail(used)} instead of ${maskEmail(allowed)}). Run the script again and choose the right account on the Google sign-in page.`);
    }
    console.log(`Signed-in account matches GOOGLE_ACCOUNT_EMAIL (${maskEmail(used)}).`);
    const scopeOk = String(tokens.scope || '').split(' ').includes(SCOPE);
    return finish(res, 200, 'Done', 'Access granted. The refresh token is shown in the terminal window. You can close this tab.', 0,
      'success: the refresh token is printed above.', () => {
        if (!scopeOk) console.warn('\nWARNING: the drive.file permission was not granted (tick the Google Drive box on the consent screen).');
        console.log('\nSuccess. Put this line in backend/.env (and in the hosting environment variables). Do not share it or commit it:\n');
        console.log('GOOGLE_REFRESH_TOKEN=' + tokens.refresh_token);
      });
  } catch (e) {
    busy = false;
    const why = scrub(e?.response?.data?.error_description || e?.response?.data?.error || e?.message || e);
    console.log(`The code could not be exchanged for a token (${why}). Open the sign-in link again; the script keeps waiting.`);
    return send(res, 500, 'Failed', 'The token exchange failed. Open the sign-in link from the terminal again. The script keeps waiting.');
  }
}

/** Starts one listener; resolves true when listening, false when that address family is not available. */
function listen(host) {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => handle(req, res).catch((e) => { console.log('Request failed: ' + scrub(e && e.message)); if (!res.headersSent) send(res, 500, 'Error', 'Unexpected error. See the terminal.'); }));
    s.once('error', (e) => {
      if (e.code === 'EADDRINUSE') end(1, `port ${PORT} is already in use on ${host}. Stop the APS server (or whatever uses port ${PORT}: netstat -ano | findstr :${PORT}) and run this again.`);
      if (e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT') return resolve(false); // e.g. IPv6 switched off
      end(1, `could not listen on ${host}:${PORT} (${e.code || e.message}).`);
    });
    s.listen(PORT, host, () => { servers.push(s); s.on('error', (e) => console.log(`Listener ${host} error: ${scrub(e.message)}`)); resolve(true); });
  });
}

(async () => {
  const ok = [];
  for (const h of HOSTS) if (await listen(h)) ok.push(h);
  if (!ok.length) end(1, `could not listen on port ${PORT} at all.`);
  setTimeout(() => end(1, 'timed out: no sign-in callback arrived within 5 minutes. Run the script again and open the link soon after.'), TIMEOUT_MS);
  console.log(`Listening on ${ok.map((h) => (h.includes(':') ? `[${h}]` : h) + ':' + PORT).join(' and ')} (http://localhost:${PORT} and http://127.0.0.1:${PORT}).`);
  console.log('Open this link in your browser and sign in with the Google account that should store the quotations:\n');
  console.log(url + '\n');
  console.log(`Waiting up to 5 minutes for Google to redirect to ${REDIRECT} ... (Ctrl+C to cancel)`);
})();
