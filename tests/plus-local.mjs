#!/usr/bin/env node
// A local souldew accounts service WITH souldew+ for the phone's parity tests – never the production one. Like
// tests/accounts-local.mjs (a copy of souldew-accounts in a scratch folder, fresh keys made for this run only, local D1,
// the dev-only fake Discord, `wrangler dev` on 127.0.0.1:8788), plus what souldew+ needs:
//   · a throwaway pack signing key (PACK_PUBLIC_KEY) and entitlement key; the souldew+ test pack built from the design
//     sources by the desktop's own scripts/plus-dev-pack.mjs and signed by the OWNER's tool (souldew-accounts
//     tools/pack-build.mjs) with the throwaway key, put into local R2 and registered through the admin API;
//   · a throwaway ADMIN_KEY (this run only, written to <scratch>/admin.key, mode 600, never printed) for the tier map,
//     the catalog (tools/catalog-seed.mjs from the desktop app) and the grants the tests give (tests/plus-admin.mjs).
// The PUBLIC halves of the two keys go to <scratch>/plus.json – the simulator app trusts them only in a simulator build
// talking to 127.0.0.1 (ios/Sources/Plus.swift).
//
//   ACC=<accounts service checkout> DESK=<souldew desktop checkout> DESIGN=<design/plus> node tests/plus-local.mjs <scratch>
//   → prints "READY http://127.0.0.1:8788"; runs until stopped (SIGTERM / Ctrl-C).
//
// Apple (API.md §15) is the service's REAL code (ACC = the feat/apple worktree; APPLE_BUNDLE_ID and the product map come
// from its wrangler.toml). Real Apple-signed data can't be made locally – the service checks identity tokens against
// Apple's keys and App Store data against Apple's root certificate – so every Apple request goes to the real Worker
// FIRST (that proves the app's request shape and the error path: a stand-in token → 401 invalid_identity_token – or 502
// apple_unavailable where Apple's public keys can't be fetched from this machine –, a stand-in transaction → 400 invalid_signed_data) and is recorded (GET /_test/apple → the real answers). Only with the
// stand-in switched on (APPLE_STUB=1 at start, or POST /_test/apple { "stub": true|false }) does this process, in front
// of the Worker (which then runs on :8790 behind :8788 – PUBLIC_URL stays :8788), then do what the real code would:
//   POST /auth/apple – reads the stand-in token's claims (iss, aud, exp, SHA-256 of the raw nonce, like the service),
//        makes the session through the fake Discord, then turns that account into an Apple-only one in the local D1
//        (discord_id = the service's no-Discord placeholder, apple_sub, a trainerNNNN handle) – so Me has
//        `discord: null`, `apple: {linked:true}` exactly as for a real Apple account, and linking Discord afterwards runs
//        the service's real link flow.
//   POST /v1/me/apple – links the stand-in Apple id (apple_in_use when another account has it) → Me.
//   POST /iap/apple/transactions – reads the stand-in transaction (product, bundle, expiry, appAccountToken = this
//        account's, ios/Sources/PlusStore.swift accountToken) and gives souldew+ with an admin grant until its expiry;
//        answers { entitlement, subscription } like §15.4.
// DELETE /v1/me/apple, POST /v1/me/discord-link and the Discord link flow are never emulated.
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readdirSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createServer, request as httpRequest } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { browse } from './accounts-browser.mjs';
import { homedir } from 'node:os';

const ACC = resolve(process.env.ACC || join(homedir(), 'souldew-accounts'));
const DESK = resolve(process.env.DESK || join(homedir(), 'souldew'));
const DESIGN = resolve(process.env.DESIGN || join(homedir(), 'souldew-design', 'plus'));
const scratch = resolve(process.argv[2] || join(process.cwd(), 'build', 'plus-local'));
const PORT = 8788;
const PUBLIC = `http://127.0.0.1:${PORT}`;
const VERSION = '1.0.0';
for (const [what, p] of [['accounts service', join(ACC, 'src', 'index.ts')], ['desktop checkout', join(DESK, 'scripts', 'plus-dev-pack.mjs')], ['design sources', DESIGN]]) {
  if (!existsSync(p)) {
    console.error(`no ${what}: ${p}`);
    process.exit(2);
  }
}
rmSync(scratch, { recursive: true, force: true });
const app = join(scratch, 'service');
mkdirSync(app, { recursive: true });
for (const f of ['src', 'migrations', 'package.json', 'tsconfig.json', 'wrangler.toml']) cpSync(join(ACC, f), join(app, f), { recursive: true });
symlinkSync(join(ACC, 'node_modules'), join(app, 'node_modules'));

const { generateEd25519, generateSecret } = await import(pathToFileURL(join(ACC, 'tools', 'keygen.mjs')).href);
const packKey = generateEd25519();
const entKey = generateEd25519();
const admin = generateSecret();
const keys = join(scratch, 'keys');
mkdirSync(keys, { recursive: true });
writeFileSync(join(keys, 'pack-signing.jwk'), JSON.stringify(packKey.jwk), { mode: 0o600 });
const vars = {
  PUBLIC_URL: PUBLIC, DEV_FAKE_DISCORD: '1', DISCORD_CLIENT_ID: 'fake-client-id', DISCORD_CLIENT_SECRET: `fake-${generateSecret()}`,
  SESSION_SIGNING_KEY: JSON.stringify(generateEd25519().jwk), ENTITLEMENT_SIGNING_KEY: JSON.stringify(entKey.jwk), PACK_PUBLIC_KEY: packKey.publicKey,
  PACK_MASTER_KEY: generateSecret(), EMAIL_HASH_KEY: generateSecret(), BMC_WEBHOOK_SECRET: generateSecret(), ADMIN_KEY: admin, BOT_LINK_SECRET: generateSecret(),
};
writeFileSync(join(scratch, 'dev.env'), Object.entries(vars).map(([k, v]) => `${k}='${v}'`).join('\n') + '\n', { mode: 0o600 });
writeFileSync(join(scratch, 'admin.key'), admin, { mode: 0o600 });
writeFileSync(join(scratch, 'plus.json'), JSON.stringify({ base: PUBLIC, packKey: packKey.publicKey, entKey: entKey.publicKey }, null, 1));

// the pack: the desktop's dev-pack script writes the unsigned source folder, the owner's tool signs it
const node = (args, cwd) => execFileSync(process.execPath, args, { cwd, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
node([join(DESK, 'scripts', 'plus-dev-pack.mjs'), '--design', DESIGN, '--source', join(scratch, 'pack-src')], DESK);
node([join(ACC, 'tools', 'pack-build.mjs'), join(scratch, 'pack-src'), '--id', 'souldew-plus', '--version', VERSION, '--kind', 'mixed', '--title', 'souldew+', '--key', join(keys, 'pack-signing.jwk'), '--out', join(scratch, 'dist')], ACC);
node([join(ACC, 'tools', 'catalog-seed.mjs'), '--app', DESK, '--out', join(scratch, 'seed')], ACC);

const wrangler = join(app, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const state = join(scratch, 'state');
node([wrangler, 'd1', 'migrations', 'apply', 'souldew-accounts', '--local', '--persist-to', state], app);
const list = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? list(join(dir, d.name), base) : [join(dir, d.name).slice(base.length + 1)]));
const dist = join(scratch, 'dist', 'souldew-plus', VERSION);
for (const rel of list(join(dist, 'files'))) node([wrangler, 'r2', 'object', 'put', `souldew-packs/packs/souldew-plus/${VERSION}/files/${rel}`, '--file', join(dist, 'files', rel), '--local', '--persist-to', state], app);
for (const f of ['manifest.json', 'manifest.sig']) node([wrangler, 'r2', 'object', 'put', `souldew-packs/packs/souldew-plus/${VERSION}/${f}`, '--file', join(dist, f), '--local', '--persist-to', state], app);

const WORKER = 8790;
const wr = spawn(process.execPath, [wrangler, 'dev', '--port', String(WORKER), '--ip', '127.0.0.1', '--env-file', join(scratch, 'dev.env'), '--persist-to', state,
  '--infer-origin-from-routes=false', '--show-interactive-dev-session=false', '--log-level', 'warn'], { cwd: app, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, stdio: ['ignore', 'inherit', 'inherit'] });
const stop = () => {
  try { wr.kill('SIGTERM'); } catch { /* gone */ }
  try { proxy?.close(); } catch { /* gone */ }
  setTimeout(() => process.exit(0), 500);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
wr.on('exit', (c) => process.exit(c ?? 1));
// ---- the stubs in front of the Worker ----
const b64url = (b) => Buffer.from(b).toString('base64url');
const claimsOf = (jws) => {
  try {
    return JSON.parse(Buffer.from(String(jws).split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
};
const worker = (method, path, { headers = {}, body } = {}) => fetch(`http://127.0.0.1:${WORKER}${path}`, { method, headers: { host: `127.0.0.1:${PORT}`, ...headers }, body });
const send = (res, status, obj) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
};
const fail = (res, status, code) => send(res, status, { error: { code, message: code } });
/** ios/Sources/Store.swift accountToken: SHA-256 of "souldew-account:<id>", 16 bytes, version / variant bits set */
export function accountToken(id) {
  const b = createHash('sha256').update(`souldew-account:${id}`).digest().subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const PRODUCTS = { 'app.souldew.plus.monthly': 30, 'app.souldew.plus.yearly': 365 };
let stub = process.env.APPLE_STUB === '1';
const realAnswers = []; // what the real Worker said to each Apple request
/** The local D1 (only ids and stand-in subs this process made – checked, never free text). */
const SAFE = /^[A-Za-z0-9._:-]{1,80}$/;
function d1(sql, ...vals) {
  if (!vals.every((v) => SAFE.test(String(v)))) throw new Error('unsafe value');
  let i = 0;
  const cmd = sql.replace(/\?/g, () => `'${vals[i++]}'`);
  const out = execFileSync(process.execPath, [wrangler, 'd1', 'execute', 'souldew-accounts', '--local', '--persist-to', state, '--json', '--command', cmd], { cwd: app, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
  return JSON.parse(out)[0]?.results || [];
}
/** The request to the real Worker first; recorded. → { status, body } */
async function real(method, path, raw, headers) {
  const r = await worker(method, path, { headers: { 'content-type': 'application/json', ...(headers.authorization ? { authorization: headers.authorization } : {}) }, body: raw });
  const body = await r.json().catch(() => ({}));
  const keys = Object.keys(JSON.parse(raw.toString('utf8') || '{}')).sort().join(',');
  realAnswers.push({ path, method, status: r.status, code: body?.error?.code || null, keys, at: Date.now() });
  console.log(`REAL ${method} ${path} → ${r.status} ${body?.error?.code || ''} (fields ${keys})`);
  return { status: r.status, body };
}
function standInApple(body) {
  const c = claimsOf(body.identityToken);
  if (!c || c.iss !== 'https://appleid.apple.com' || c.aud !== 'app.souldew.mobile' || !(c.exp * 1000 > Date.now()) || !SAFE.test(String(c.sub))) return null;
  if (createHash('sha256').update(String(body.nonce)).digest('hex') !== c.nonce) return null;
  return c;
}
async function appleSignIn(body, _auth, res) {
  const c = standInApple(body);
  if (!c) return fail(res, 401, 'invalid_identity_token');
  const word = (/\.([a-z]{2,12})$/.exec(c.sub || '') || [])[1] || 'apple';
  const id = `7${BigInt(`0x${createHash('sha256').update(String(c.sub)).digest('hex').slice(0, 14)}`).toString().padStart(17, '0').slice(0, 17)}`;
  const verifier = b64url(randomBytes(48));
  const redirect = 'http://127.0.0.1:59997/auth/done';
  const start = `${PUBLIC}/auth/discord/start?${new URLSearchParams({ code_challenge: b64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', state: b64url(randomBytes(18)), redirect_uri: redirect })}`;
  const back = new URL(await browse(start, { id, username: `${word}_apple`, name: word[0].toUpperCase() + word.slice(1) }));
  const r = await worker('POST', '/auth/token', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant_type: 'login_code', code: back.searchParams.get('code'), code_verifier: verifier, redirect_uri: redirect, device_name: body.device_name || 'souldew on iPhone', platform: body.platform || 'ios' }) });
  const tok = await r.json();
  if (r.status !== 200) return send(res, r.status, tok);
  // an Apple-only account, as POST /auth/apple makes it (src/routes/apple.ts createAppleAccount)
  const handle = `trainer${String(1000 + (parseInt(createHash('sha256').update(c.sub).digest('hex').slice(0, 6), 16) % 9000))}`;
  d1("UPDATE accounts SET discord_id = 'apple:' || id, discord_username = '', discord_global_name = NULL, discord_avatar = NULL, apple_sub = ?, handle = ? WHERE id = ?", c.sub, handle, tok.account.id);
  const me = await worker('GET', '/v1/me', { headers: { authorization: `Bearer ${tok.access_token}` } });
  send(res, 200, { ...tok, account: await me.json() });
}
async function appleLink(body, auth, res) {
  const c = standInApple(body);
  if (!c) return fail(res, 401, 'invalid_identity_token');
  const me = await worker('GET', '/v1/me', { headers: { authorization: auth || '' } });
  if (!me.ok) return send(res, me.status, await me.json().catch(() => ({})));
  const account = await me.json();
  const holder = d1('SELECT id FROM accounts WHERE apple_sub = ?', c.sub)[0];
  if (holder && holder.id !== account.id) return fail(res, 409, 'apple_in_use');
  if (account.apple) return fail(res, 409, 'apple_already_linked');
  d1('UPDATE accounts SET apple_sub = ? WHERE id = ? AND apple_sub IS NULL', c.sub, account.id);
  const after = await worker('GET', '/v1/me', { headers: { authorization: auth } });
  send(res, 200, await after.json());
}
async function appleTransaction(body, auth, res) {
  const me = await worker('GET', '/v1/me', { headers: { authorization: auth || '' } });
  if (!me.ok) return send(res, me.status, await me.json().catch(() => ({})));
  const account = await me.json();
  const t = claimsOf(body.signedTransaction);
  if (!t || t.bundleId !== 'app.souldew.mobile' || !(t.expiresDate > Date.now())) return fail(res, 400, 'invalid_signed_data');
  if (!PRODUCTS[t.productId]) return fail(res, 422, 'unknown_product');
  if (t.appAccountToken && t.appAccountToken.toLowerCase() !== accountToken(account.id)) return fail(res, 409, 'apple_purchase_in_use');
  const days = Math.max(1, Math.ceil((t.expiresDate - Date.now()) / 86400000));
  const g = await worker('POST', '/v1/admin/grants', { headers: { 'content-type': 'application/json', 'X-Admin-Key': admin }, body: JSON.stringify({ user_id: account.id, tier: 'plus', days, reason: `app store stand-in ${t.productId}` }) });
  if (!g.ok) return fail(res, 500, 'internal');
  const after = await (await worker('GET', '/v1/me', { headers: { authorization: auth } })).json();
  const exp = new Date(t.expiresDate).toISOString();
  send(res, 200, { entitlement: after.entitlement, subscription: { original_transaction_id: String(t.originalTransactionId), product_id: t.productId, tier: 'plus', status: 'active', environment: 'Sandbox', expires_at: exp, grace_until: null, auto_renew: null } });
}
const APPLE = { '/auth/apple': appleSignIn, '/v1/me/apple': appleLink, '/iap/apple/transactions': appleTransaction };
const proxy = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const raw = Buffer.concat(chunks);
    try {
      if (req.url === '/_test/apple') {
        if (req.method === 'POST') stub = JSON.parse(raw.toString('utf8') || '{}').stub === true;
        return send(res, 200, { stub, real: realAnswers });
      }
      if (req.method === 'POST' && APPLE[req.url]) {
        let body = null;
        try { body = JSON.parse(raw.toString('utf8') || 'null'); } catch { return fail(res, 400, 'invalid_json'); }
        const r = await real('POST', req.url, raw, req.headers);
        // the stand-in only where the real code refused the stand-in Apple data itself (shape, auth, limits stay real)
        // (apple_unavailable: the Worker couldn't fetch Apple's public keys from here – it never got as far as the signature)
        const refusedData = (r.status === 401 && r.body?.error?.code === 'invalid_identity_token') || (r.status === 502 && r.body?.error?.code === 'apple_unavailable')
          || (r.status === 400 && r.body?.error?.code === 'invalid_signed_data');
        if (!stub || !refusedData) return send(res, r.status, r.body);
        return await APPLE[req.url](body, req.url === '/auth/apple' ? null : req.headers.authorization, res).catch((e) => { console.error('stand-in', e); fail(res, 500, 'internal'); });
      }
      const up = httpRequest({ host: '127.0.0.1', port: WORKER, method: req.method, path: req.url, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });
      up.on('error', () => fail(res, 502, 'internal'));
      up.end(raw);
    } catch (e) {
      console.error('stub', e);
      fail(res, 500, 'internal');
    }
  });
});
proxy.listen(PORT, '127.0.0.1');

let up = false;
for (let i = 0; i < 180 && !up; i++) {
  up = await fetch(`${PUBLIC}/health`).then((r) => r.ok, () => false);
  if (!up) await new Promise((r) => setTimeout(r, 500));
}
const adm = async (method, path, body) => {
  const r = await fetch(PUBLIC + path, { method, headers: { 'content-type': 'application/json', 'X-Admin-Key': admin }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
};
await adm('PUT', '/v1/admin/tier-map', { map: { 'lvl-supporter': 'supporter', 'lvl-plus': 'plus', 'lvl-patron': 'patron' }, default: 'supporter', one_time: 'supporter' });
await adm('PUT', '/v1/admin/cosmetics', JSON.parse(readFileSync(join(scratch, 'seed', 'admin-cosmetics.json'), 'utf8')));
await adm('PUT', '/v1/admin/packs/souldew-plus', { version: VERSION, title: 'souldew+', kind: 'mixed', required_tier: 'plus', published: true });
console.log(`READY ${PUBLIC}`);
