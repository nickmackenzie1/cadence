// Desk in the House: a fake Cloudflare signs tokens and a fake Hub answers; the real Desk checks both.
// It only adds a way in: without both, the password sign-in works exactly as before.
import { test, expect } from '@playwright/test';
import { createServer } from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const freePort = () => new Promise(r => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const TEAM = 'https://test-house.cloudflareaccess.com', AUD = 'desk-aud';
const real = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function sign(email, extra = {}, key = real.privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', kid: 'k1' }), body = b64({ aud: [AUD], iss: TEAM, exp: now + 600, email, ...extra });
  return `${head}.${body}.${crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url')}`;
}

let server, dataDir, certs, hub, B, hubUp = true;
const hellos = [];
test.beforeAll(async () => {
  certs = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ keys: [{ ...real.publicKey.export({ format: 'jwk' }), kid: 'k1' }] })); });
  hub = http.createServer((q, r) => {
    if (!hubUp) return q.socket.destroy();
    if (q.headers.authorization !== 'Bearer hub-key') { r.writeHead(401); return r.end(); }
    const u = new URL(q.url, 'http://h');
    if (u.pathname === '/api/app/hello') { let b = ''; q.on('data', c => b += c); q.on('end', () => { hellos.push(b); r.end('{}'); }); return; }
    const e = u.searchParams.get('email');
    r.writeHead(200, { 'Content-Type': 'application/json' });
    r.end(JSON.stringify({ member: e ? { email: e, name: e === 'dad@example.com' ? 'Dad' : 'Mom' } : null, allowed: e === 'dad@example.com' }));
  });
  await new Promise(r => certs.listen(0, '127.0.0.1', r));
  await new Promise(r => hub.listen(0, '127.0.0.1', r));
  const PORT = await freePort();
  B = `http://localhost:${PORT}`;
  dataDir = mkdtempSync(join(tmpdir(), 'desk-house-'));
  server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, APP_USERNAME: 'nick', APP_PASSWORD: 'pw',
    CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: AUD, CF_ACCESS_CERTS_URL: `http://127.0.0.1:${certs.address().port}/certs`,
    HUB_URL: `http://127.0.0.1:${hub.address().port}`, HUB_KEY: 'hub-key' }, stdio: 'ignore' });
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`${B}/api/whoami`)).ok) return; } catch {} await new Promise(r => setTimeout(r, 100)); }
  throw new Error('server did not start');
});
test.afterAll(() => { server && server.kill(); certs && certs.close(); hub && hub.close(); rmSync(dataDir, { recursive: true, force: true }); });

const state = (headers = {}) => fetch(`${B}/api/state`, { headers });
const cf = (email, extra, key) => ({ 'cf-access-jwt-assertion': sign(email, extra, key) });

test('Cloudflare plus a key from the Hub signs you in without the password', async () => {
  expect((await state(cf('dad@example.com'))).status).toBe(200);
  const me = await (await fetch(`${B}/api/whoami`, { headers: cf('dad@example.com') })).json();
  expect(me.signedIn).toBe(true);
  const cookie = { cookie: `CF_Authorization=${sign('dad@example.com')}` };
  expect((await state(cookie)).status).toBe(200);
});

test('anything less falls back to the password, as before', async () => {
  expect((await state()).status).toBe(401);
  expect((await state(cf('mom@example.com'))).status).toBe(401);   // family, but no key to Desk
  expect((await state(cf('dad@example.com', {}, stranger.privateKey))).status).toBe(401);
  expect((await state(cf('dad@example.com', { aud: ['other-app'] }))).status).toBe(401);
  expect((await state(cf('dad@example.com', { exp: 1 }))).status).toBe(401);
  expect((await state(cf('dad@example.com', { iss: 'https://evil.cloudflareaccess.com' }))).status).toBe(401);
  expect((await state({ authorization: 'Basic ' + Buffer.from('nick:pw').toString('base64') })).status).toBe(200);
});

test('Desk tells the Hub its version', async () => {
  await expect.poll(() => hellos.join(' '), { timeout: 8000 }).toMatch(/"version":"\d+\.\d+\.\d+"/);
});

test('Hub away: a remembered yes still works, an unknown person needs the password', async () => {
  expect((await state(cf('dad@example.com'))).status).toBe(200);   // remembered from above
  hubUp = false;
  expect((await state(cf('dad@example.com'))).status).toBe(200);
  expect((await state(cf('someone-new@example.com'))).status).toBe(401);
  hubUp = true;
});
