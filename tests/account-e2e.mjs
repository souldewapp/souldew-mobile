#!/usr/bin/env node
// The souldew account on the iPhone, end to end against a LOCAL accounts service (tests/accounts-local.mjs – fake
// Discord, fresh keys, never production). The app runs tests/account-app.js; this side plays the browser for the
// app's sign-in (start page → fake Discord → the service's confirmation → the app's own loopback on 127.0.0.1), two
// friends (Tim sends a request and an invite into a SoulLink, Lena gets one from the app and plays Emerald) and a
// Buy Me a Coffee one-time support (signed with this run's webhook secret), and takes the screenshots.
//
//   SDT_DEVICE=<simulator udid> node tests/account-e2e.mjs <scratch of accounts-local> <out folder>
// The app is launched with -sdMute YES -sdAccountsBase http://127.0.0.1:8788 -sdAccountsNoBrowser YES.
import { readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEV = process.env.SDT_DEVICE;
const [scratch, outArg] = process.argv.slice(2);
if (!DEV || !scratch) {
  console.error('SDT_DEVICE=<udid> node tests/account-e2e.mjs <accounts-local scratch> <out>');
  process.exit(2);
}
const out = resolve(outArg || join(root, 'screenshots', 'account'));
mkdirSync(out, { recursive: true });
const PUBLIC = 'http://127.0.0.1:8788';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[e2e]', ...a);
const b64url = (b) => Buffer.from(b).toString('base64url');

import { browse } from './accounts-browser.mjs';

// ---- a friend's own session (a "computer" that signs in with the same service) ----
async function user(who) {
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const redirect = 'http://127.0.0.1:59999/auth/done';
  const state = b64url(randomBytes(18));
  const start = `${PUBLIC}/auth/discord/start?${new URLSearchParams({ code_challenge: challenge, code_challenge_method: 'S256', state, redirect_uri: redirect })}`;
  const back = new URL(await browse(start, who));
  const tok = await fetch(`${PUBLIC}/auth/token`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'login_code', code: back.searchParams.get('code'), code_verifier: verifier, redirect_uri: redirect, device_name: 'souldew on a Mac', platform: 'mac' }) }).then((x) => x.json());
  if (!tok.access_token) throw new Error(`token for ${who.username}: ${JSON.stringify(tok)}`);
  const api = async (method, path, body) => {
    const r = await fetch(PUBLIC + path, { method, headers: { authorization: `Bearer ${tok.access_token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, body: j };
  };
  return { ...who, id: tok.account.id, handle: tok.account.handle, api };
}

// ---- the app ----
const container = execFileSync('xcrun', ['simctl', 'get_app_container', DEV, 'app.souldew.mobile', 'data'], { encoding: 'utf8' }).trim();
const testLog = join(container, 'Documents', 'test', 'test.log');
rmSync(join(container, 'Documents', 'test'), { recursive: true, force: true });
const script = join(root, 'tests', 'account-app.js');
execFileSync('xcrun', ['simctl', 'launch', '--terminate-running-process', DEV, 'app.souldew.mobile', '-sdMute', 'YES', '-sdTest', script,
  '-sdAccountsBase', PUBLIC, '-sdAccountsNoBrowser', 'YES']);
const lines = () => (existsSync(testLog) ? readFileSync(testLog, 'utf8').split('\n').map((l) => l.replace(/^\S+ /, '')) : []);
const shots = new Set();
const waitLine = async (re, ms = 120000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    for (const l of lines()) {
      const m = /SHOT (\S+)/.exec(l);
      if (m && !shots.has(m[1])) {
        shots.add(m[1]);
        execFileSync('xcrun', ['simctl', 'io', DEV, 'screenshot', join(out, `${m[1]}.png`)], { stdio: 'ignore' });
      }
      if (/FAILED/.test(l)) throw new Error(l);
      const hit = re.exec(l);
      if (hit) return hit;
    }
    await sleep(300);
  }
  throw new Error(`timeout waiting for ${re}`);
};

try {
  // the friends exist before the app signs in (Lena is found by her handle)
  const tim = await user({ id: '100000000000000002', username: 'tim_test', name: 'Tim' });
  const lena = await user({ id: '100000000000000003', username: 'lena_test', name: 'Lena' });
  log('friends', tim.handle, lena.handle);
  // a one-time support for the app's player – linked later from the app by its email
  const secret = readFileSync(join(scratch, 'bmc.secret'), 'utf8').trim();
  const hook = JSON.stringify({ type: 'donation.created', live_mode: true, created: Math.floor(Date.now() / 1000), event_id: `evt_${randomBytes(6).toString('hex')}`, data: { supporter_email: 'sam.supporter@example.com', supporter_name: 'Sam' } });
  const wh = await fetch(`${PUBLIC}/webhooks/bmc`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-signature-sha256': createHmac('sha256', secret).update(hook).digest('hex') }, body: hook }).then((r) => r.json());
  log('bmc webhook', wh);

  // the app's sign-in: its start URL (the shell's loopback is listening) → our browser → the loopback
  const start = (await waitLine(/ACCOUNT START (\S+)/))[1];
  const back = await browse(start, { id: '100000000000000001', username: 'sam_test', name: 'Sam' });
  const page = await fetch(back).then((r) => r.text());
  log('loopback answered:', /<h1>([^<]+)/.exec(page)?.[1]);
  const meLine = (await waitLine(/ME (\{.*\})/))[1];
  const me = JSON.parse(meLine);
  log('app signed in as', me.handle, me.code);
  // a second visit with an old state is refused (the loopback took its code once)
  const again = await fetch(back).then((r) => r.status, () => 0);
  log('loopback again →', again);

  // Tim asks to be friends
  log('tim → request', (await tim.api('POST', '/v1/friends/requests', { handle: me.handle })).status);
  await waitLine(/friend tim ok/);
  // Lena: the app asked her – she accepts and plays Emerald
  await waitLine(/request to lena sent/);
  for (let i = 0; i < 40; i++) {
    const inc = await lena.api('GET', '/v1/friends/requests?box=incoming');
    const r = inc.body.items?.find((x) => x.from?.handle === me.handle);
    if (r) {
      log('lena accepts', (await lena.api('POST', `/v1/friends/requests/${r.id}/accept`)).status);
      break;
    }
    await sleep(500);
  }
  log('lena presence', (await lena.api('PUT', '/v1/presence', { state: 'in_run', game: { title: 'Pokémon Emerald', system: 'gba' }, run: { name: 'Emerald with Kim', mode: 'soullink' } })).status);
  await waitLine(/friend lena online/);
  // what Tim sees of the phone's player (its heartbeat)
  const seen = await tim.api('GET', '/v1/presence/friends');
  log('tim sees the phone as', JSON.stringify(seen.body.items?.find((p) => p.user_id === me.id)));
  // Tim invites the phone into a SoulLink (a friend code of his app's code session)
  const code = `F${b64url(randomBytes(17)).slice(0, 22)}`;
  log('tim → invite', (await tim.api('POST', '/v1/invites', { to: [me.id], run: { name: 'Emerald with Tim', game: 'Pokémon Emerald', mode: 'soullink', system: 'gba' }, invite_code: code, ttl_minutes: 15 })).status);
  await waitLine(/join flow waiting/);
  await waitLine(/tier/);
  await waitLine(/state after (\{.*\})/);
  await waitLine(/DONE/, 60000);
  // the session the phone signed out of is gone on the service too
  const sessionsSam = (await tim.api('GET', `/v1/users/by-handle/${me.handle}`)).status;
  log('phone profile (as friend) after sign-out →', sessionsSam);
  log('OK – screenshots in', out);
} catch (e) {
  console.error('[e2e] FAILED', e.message);
  console.error(lines().slice(-30).join('\n'));
  process.exit(1);
}
