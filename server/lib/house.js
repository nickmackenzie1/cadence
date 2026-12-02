'use strict';
/* Desk in the House (the Hub repo, docs/ROOMS.md). When Cloudflare Access and the Hub are configured, a request that
   carries Cloudflare's signed token for someone the Hub has given a key to Desk is signed in without the password.
   It only ever adds a way in: no token, a bad token, a "no" from the Hub, or the Hub being away with no remembered
   answer all fall back to the normal password sign-in, so the LAN address and scripts work exactly as before.
   Desk holds personal lists, so the Hub being away never opens it to anyone on Cloudflare's word alone. */
const crypto = require('crypto');

const env = process.env;
function team(v) {
  v = String(v || '').trim().replace(/\/+$/, '');
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  return 'https://' + (v.includes('.') ? v : `${v}.cloudflareaccess.com`);
}
const TEAM = team(env.CF_ACCESS_TEAM_DOMAIN);
const AUDS = String(env.CF_ACCESS_AUD || '').split(',').map(s => s.trim()).filter(Boolean);
const CERTS = env.CF_ACCESS_CERTS_URL || (TEAM ? `${TEAM}/cdn-cgi/access/certs` : '');
const HUB_URL = String(env.HUB_URL || '').trim().replace(/\/+$/, '');
const HUB_KEY = String(env.HUB_KEY || '').trim();
const on = () => !!(TEAM && AUDS.length && HUB_URL && HUB_KEY);

// ---- Cloudflare's signature ----
// Plain fetch for these two on purpose: both addresses come from .env (set by the owner, never by a page or a feed),
// and the Hub sits on the NAS itself, which safeFetch would rightly refuse.
let keys = new Map(), fetchedAt = 0, lastTry = 0;
const b64 = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
async function loadKeys(force) {
  const now = Date.now();
  if (!force && keys.size && now - fetchedAt < 3600e3) return;
  if (now - lastTry < (keys.size ? 60e3 : 5e3)) return;
  lastTry = now;
  const r = await fetch(CERTS, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`Cloudflare keys: HTTP ${r.status}`);
  const next = new Map();
  for (const k of (await r.json()).keys || []) { try { if (k.kid) next.set(k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })); } catch {} }
  if (next.size) { keys = next; fetchedAt = now; }
}
async function verify(token) {
  if (!token || typeof token !== 'string' || token.length > 8192) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let h, p;
  try { h = JSON.parse(b64(parts[0])); p = JSON.parse(b64(parts[1])); } catch { return null; }
  if (!h || h.alg !== 'RS256' || !h.kid || !p) return null;
  await loadKeys(false).catch(() => {});
  let key = keys.get(h.kid);
  if (!key) { await loadKeys(true).catch(() => {}); key = keys.get(h.kid); }
  if (!key || !crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, b64(parts[2]))) return null;
  const now = Date.now() / 1000;
  const aud = Array.isArray(p.aud) ? p.aud : [p.aud];
  if (!aud.some(a => AUDS.includes(a)) || p.iss !== TEAM) return null;
  if (typeof p.exp !== 'number' || p.exp < now - 30 || (typeof p.nbf === 'number' && p.nbf > now + 30)) return null;
  return p.email ? String(p.email).trim().toLowerCase() : null;
}
function cookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

// ---- the Hub ----
const remembered = new Map();   // email -> { allowed, name, at }
const FRESH = 5 * 60e3, REMEMBER = 12 * 3600e3;
const hub = (p, init = {}) => fetch(HUB_URL + p, { ...init, headers: { Authorization: `Bearer ${HUB_KEY}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(4000) });
async function hasKey(email) {
  const known = remembered.get(email);
  if (known && Date.now() - known.at < FRESH) return known;
  try {
    const r = await hub(`/api/app/member?email=${encodeURIComponent(email)}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const a = { allowed: !!j.allowed, name: (j.member && j.member.name) || '', at: Date.now() };
    remembered.set(email, a);
    if (remembered.size > 200) remembered.delete(remembered.keys().next().value);
    return a;
  } catch {
    return known && Date.now() - known.at < REMEMBER ? known : null;   // away and nothing remembered: password as usual
  }
}

/** Sets req.house = { email, name } when Cloudflare and the Hub both say yes; otherwise leaves the request alone. */
async function check(req) {
  if (!on()) return;
  const email = await verify(req.headers['cf-access-jwt-assertion'] || cookie(req, 'CF_Authorization'));
  if (!email) return;
  const a = await hasKey(email);
  if (a && a.allowed) req.house = { email, name: a.name };
}

/** Tell the Hub Desk is up, and which version, at start and every few minutes. */
function startHello() {
  if (!on()) return;
  let version = 'dev';
  try { version = require('../../package.json').version; } catch {}
  const hello = () => hub('/api/app/hello', { method: 'POST', body: JSON.stringify({ version }) })
    .then(r => { if (!r.ok) console.warn(`The Hub didn't accept Desk's hello (HTTP ${r.status}): check HUB_KEY.`); })
    .catch(() => {});
  setTimeout(hello, 2000).unref();
  setInterval(hello, 5 * 60e3).unref();
  console.log('The House is on: Cloudflare sign-in plus a key from the Hub opens Desk without the password.');
}

module.exports = { check, startHello, on };
