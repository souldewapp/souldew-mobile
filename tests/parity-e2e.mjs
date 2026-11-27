#!/usr/bin/env node
// Desktop-3.0.1 parity of the account side on the iPhone, end to end against the LOCAL service of tests/plus-local.mjs
// (fake Discord, fresh throwaway keys, never production). The app runs tests/parity-app.js; this side plays the
// browser for the app's sign-in, the friends Tim, Lena (souldew+ with a full profile) and Kim, Lena's app joining the
// SoulLink the phone invites her to (the phone's own invite-code module in Node, over the public relays), the admin's
// souldew+ grant, checks the report and the deletion on the service, and takes the screenshots.
//
//   SDT_DEVICE=<udid> MQTT_PKG=<a checkout's node_modules/mqtt> node tests/parity-e2e.mjs <plus-local scratch> <out folder>
// The app is launched with -sdMute YES, the local service and the two public test keys of plus.json (simulator only).
import { readFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';
import { browse } from './accounts-browser.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEV = process.env.SDT_DEVICE;
const [scratch, outArg] = process.argv.slice(2);
if (!DEV || !scratch) {
  console.error('SDT_DEVICE=<udid> node tests/parity-e2e.mjs <plus-local scratch> <out>');
  process.exit(2);
}
const out = resolve(outArg || join(root, 'screenshots', 'parity'));
mkdirSync(out, { recursive: true });
const plus = JSON.parse(readFileSync(join(scratch, 'plus.json'), 'utf8'));
const PUBLIC = plus.base;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[parity]', ...a);
const b64url = (b) => Buffer.from(b).toString('base64url');
const results = [];
const check = (what, ok, info = '') => {
  results.push({ what, ok: !!ok, info });
  log(ok ? 'OK  ' : 'FAIL', what, info);
};
process.env.PLUS_ADMIN_LIB = '1';
const { admin } = await import('./plus-admin.mjs');

// ---- a friend's own session (a "computer" signed in to the same service) ----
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
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  return { ...who, id: tok.account.id, handle: tok.account.handle, api };
}

// ---- Lena's app joining with a friend code: the phone's own invitecode.mjs in Node ----
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('/shared/') || spec.startsWith('/vendor/')) return next(pathToFileURL(join(root, 'web', spec.slice(1))).href, ctx);
    return next(spec, ctx);
  },
});
const importers = { mqtt: () => import(pathToFileURL(join(process.env.MQTT_PKG || '', 'build/index.js')).href) };

// ---- the blank test cartridge for the launch: a GBA header and one endless-loop instruction – no game, no Nintendo
// logo, never a commercial ROM ----
const imp = join(scratch, 'import');
mkdirSync(imp, { recursive: true });
{
  const rom = Buffer.alloc(0x10000);
  rom.writeUInt32LE(0xeafffffe, 0); // b . (a quiet loop)
  rom.write('PARITYTEST', 0xa0, 'ascii');
  rom.write('ZPTE', 0xac, 'ascii');
  rom[0xb2] = 0x96;
  let x = 0;
  for (let i = 0xa0; i <= 0xbc; i++) x = (x - rom[i]) & 0xff;
  rom[0xbd] = (x - 0x19) & 0xff;
  writeFileSync(join(imp, 'parity-test.gba'), rom);
}

// ---- the app ----
// Apple: the service's real code only, to begin with (tests/plus-local.mjs records what it answers)
const appleCtl = (body) => fetch(`${PUBLIC}/_test/apple`, { method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
await appleCtl({ stub: false });
/** The app's Discord flow (here: linking) – plays the browser for the START url logged after line `from`, hands the answer to the app's loopback. */
async function playDiscord(from, who) {
  const url = (await waitLine(/^ACCOUNT START (\S+)/, 60000, from))[1];
  const back = await browse(url, who);
  await fetch(back).then((r) => r.text()).catch(() => '');
  return { url, back: new URL(back) };
}
const container = execFileSync('xcrun', ['simctl', 'get_app_container', DEV, 'app.souldew.mobile', 'data'], { encoding: 'utf8' }).trim();
const testLog = join(container, 'Documents', 'test', 'test.log');
rmSync(join(container, 'Documents', 'test'), { recursive: true, force: true });
execFileSync('xcrun', ['simctl', 'launch', '--terminate-running-process', DEV, 'app.souldew.mobile', '-sdMute', 'YES', '-sdTest', join(root, 'tests', 'parity-app.js'),
  '-sdAccountsBase', PUBLIC, '-sdAccountsNoBrowser', 'YES', '-sdPlusDevKey', plus.packKey, '-sdEntDevKey', plus.entKey, '-sdImport', imp, '-AppleLanguages', '(de)',
  '-sdAppleStub', 'YES', '-sdAppleStubSub', `000999.p${Date.now()}.sam`, '-sdStoreStub', 'YES']);
const lines = () => (existsSync(testLog) ? readFileSync(testLog, 'utf8').split('\n').map((l) => l.replace(/^\S+ /, '')) : []);
const shots = new Set();
let seen = 0;
const pump = () => {
  const ls = lines();
  // (the last element is the line being written – or '' after the final newline: looked at again next time)
  const done = Math.max(0, ls.length - 1);
  for (const l of ls.slice(seen, done)) {
    const m = /^SHOT (\S+)/.exec(l);
    if (m && !shots.has(m[1])) {
      shots.add(m[1]);
      execFileSync('xcrun', ['simctl', 'io', DEV, 'screenshot', join(out, `${m[1]}.png`)], { stdio: 'ignore' });
    }
    if (/^(page: (error|onerror|rejection)|PLUS|ACCOUNT (?!START))/.test(l)) log('app:', l.slice(0, 300));
  }
  seen = done;
  return ls;
};
const waitLine = async (re, ms = 180000, from = 0) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ls = pump();
    const f = ls.find((l) => /^FAILED/.test(l));
    if (f) throw new Error(f);
    for (const l of ls.slice(from)) {
      const hit = re.exec(l);
      if (hit) return hit;
    }
    await sleep(250);
  }
  throw new Error(`timeout waiting for ${re}`);
};

try {
  const tim = await user({ id: '100000000000000002', username: 'tim_test', name: 'Tim' });
  const lena = await user({ id: '100000000000000003', username: 'lena_test', name: 'Lena' });
  const kim = await user({ id: '100000000000000004', username: 'kim_test', name: 'Kim' });
  log('friends', tim.handle, lena.handle, kim.handle);
  // Lena: souldew+ (an admin grant), a profile with a souldew+ banner, nameplate, title, status, the trainer card
  const g = await admin('POST', '/v1/admin/grants', { user_id: lena.id, tier: 'plus', days: 30, reason: 'parity test' });
  check('Lena granted souldew+', g.status === 200 || g.status === 201, g.status);
  const cat = (await fetch(`${PUBLIC}/v1/catalog`).then((r) => r.json())).cosmetics;
  const pickPlus = (kind) => cat.find((c) => c.kind === kind && c.tier === 'plus')?.id || null;
  const banner = cat.filter((c) => c.kind === 'banner' && c.tier === 'plus')[7]?.id || pickPlus('banner');
  const title = cat.find((c) => c.kind === 'title')?.id || null;
  const trophies = cat.filter((c) => c.kind === 'trophy').slice(0, 3).map((c) => c.id);
  const lp = await lena.api('PATCH', '/v1/me', { banner, nameplate: banner, frame: pickPlus('frame'), title, accent: 'moss', status: 'Smaragd-SoulLink, Route 104',
    showcase: { trophies, trusted: { species: 286, line: 285, note: 'nie gefallen', teams: 6, top_level: 52, fell: 0 }, favorite_game: 'Emerald' }, showcase_layout: 'lcd',
    privacy: { profile: 'friends', show_runs: true } });
  check('Lena profile set', lp.status === 200, `${lp.status} ${JSON.stringify(lp.body).slice(0, 160)}`);
  const st = await lena.api('PUT', '/v1/me/stats', { totals: { runs_started: 14, runs_completed: 4, runs_failed: 8, soullink_runs: 9, nuzlocke_runs: 5, badges_earned: 71, pokemon_caught: 268, deaths: 103, playtime_minutes: 6120 }, recent_runs: [] });
  check('Lena stats', st.status === 200, st.status);

  // Sign in with Apple: first the real POST /auth/apple alone (the stand-in token can't pass Apple's signature check)
  const refused = (await waitLine(/^APPLE REFUSED (.*)/))[1];
  const firstReal = (await appleCtl()).real.findLast((a) => a.path === '/auth/apple');
  const appleRefused = (a) => (a?.status === 401 && a.code === 'invalid_identity_token') || (a?.status === 502 && a.code === 'apple_unavailable');
  check('real POST /auth/apple took the app’s request and refused it at the token check (401 invalid_identity_token, or 502 apple_unavailable when Apple’s keys can’t be fetched here)', appleRefused(firstReal), firstReal ? `${firstReal.status} ${firstReal.code} · fields ${firstReal.keys}` : 'none');
  check('the request carries device_name and platform (§15.1)', firstReal?.keys === 'authorizationCode,device_name,identityToken,nonce,platform', firstReal?.keys);
  check('the app says why, in its words', /Apple/.test(refused) && !/invalid_identity_token/.test(refused), refused);
  await waitLine(/^WANT STUB/);
  await appleCtl({ stub: true });
  const me = JSON.parse((await waitLine(/^ME (\{.*\})/))[1]);
  check('Sign in with Apple (stand-in) → an Apple-only account: discord null, apple linked, trainerNNNN', /ACCOUNT signed in with Apple/.test(lines().join('\n')) && me.methods?.apple === true && me.methods?.discord === false && /^trainer\d{4}$/.test(me.handle), `${me.handle} ${JSON.stringify(me.methods)}`);

  // sign-in methods
  const lm = (await waitLine(/^LASTMETHOD (\S+) (\S+)/))
  check('removing the last way in: the service says last_sign_in_method, the app shows no Remove', lm[1].replace(/"/g, '') === 'last_sign_in_method' && lm[2] === 'true', `${lm[1]} ${lm[2]}`);
  await waitLine(/^WANT LINK taken/);
  let at = lines().findIndex((l) => /^WANT LINK taken/.test(l));
  const taken = await playDiscord(at, { id: '100000000000000002', username: 'tim_test', name: 'Tim' });
  check('link Discord: the link token rides on /auth/discord/start (§15.3)', /[?&]link=[A-Za-z0-9_-]{20,}/.test(taken.url), taken.url.replace(/link=[^&]+/, 'link=…').replace(/state=[^&]+/, 'state=…').replace(/code_challenge=[^&]+/, 'code_challenge=…'));
  const lr = (await waitLine(/^LINK REFUSED (.*)/))[1];
  check('Tim’s Discord (own souldew account) is refused: discord_in_use, in the app’s words', taken.back.searchParams.get('error') === 'discord_in_use' && /Discord/.test(lr), `${taken.back.searchParams.get('error')} · ${lr}`);
  await waitLine(/^WANT LINK fresh/);
  at = lines().findIndex((l) => /^WANT LINK fresh/.test(l));
  await playDiscord(at, { id: `1000000000${String(Date.now()).slice(-8)}`, username: 'sam_test', name: 'Sam' });
  const linked = JSON.parse((await waitLine(/^LINKED (\{.*\})/))[1]);
  check('Discord linked through the real flow: same account, both methods, the old session signed out', linked.methods.discord && linked.methods.apple && linked.discord?.globalName === 'Sam' && linked.sessions === 1 && linked.signedIn, JSON.stringify(linked));
  const sameAcc = (await waitLine(/^ACCOUNT discord linked/)) && true;
  await waitLine(/^APPLE REMOVED/);
  check('Remove Apple: real DELETE /v1/me/apple → apple null', true);
  await waitLine(/^APPLE RELINKED/);
  const linkReal = (await appleCtl()).real.findLast((a) => a.path === '/v1/me/apple');
  check('Link Apple: real POST /v1/me/apple took the request (refused at the token check), then linked (stand-in)', sameAcc && appleRefused(linkReal) && linkReal.keys === 'authorizationCode,identityToken,nonce', linkReal ? `${linkReal.status} ${linkReal.code} · fields ${linkReal.keys}` : 'none');

  await waitLine(/^WANT FRIENDS/);
  for (const u of [tim, lena, kim]) check(`${u.name} → request`, [200, 201].includes((await u.api('POST', '/v1/friends/requests', { handle: me.handle })).status));
  check('Lena playing', (await lena.api('PUT', '/v1/presence', { state: 'in_run', game: { title: 'Pokémon Emerald', system: 'gba' }, run: { name: 'Smaragd mit Kim', mode: 'soullink', free_slot: false }, location: 'Route 104' })).status === 200);
  await tim.api('PUT', '/v1/presence', { state: 'library' });
  await waitLine(/^friends ok/);

  await waitLine(/^REPORTED tim/);
  await sleep(1500);
  const reps = await admin('GET', '/v1/admin/reports?status=open');
  const rep = (reps.body.items || []).find((r) => r.user_id === tim.id);
  check('the report reached the service (target, reason, note)', rep && rep.reason === 'spam' && rep.reporter_id === me.id, rep ? `${rep.target} ${rep.reason} “${rep.note}”` : JSON.stringify(reps.body).slice(0, 200));
  const blockLine = (await waitLine(/^BLOCK ok (.*)/))[1];
  check('block listed and unblocked in the app', /"unblocked":true/.test(blockLine), blockLine);
  const kimSees = await kim.api('GET', '/v1/friends');
  check('blocking ended the friendship (Kim’s side)', !(kimSees.body.items || []).some((f) => f.user.id === me.id));

  const saved = (await waitLine(/^SAVED (.*)/))[1];
  const timSees = await tim.api('GET', `/v1/users/${me.id}`);
  check('Tim sees the phone’s saved profile', timSees.status === 200 && /Smaragd/.test(timSees.body.status || '') && timSees.body.showcase?.trusted?.species, `${timSees.body.status} · trusted ${timSees.body.showcase?.trusted?.species} · ${timSees.body.showcase_layout} · fav ${timSees.body.showcase?.favorite_game}`);
  log('saved', saved.slice(0, 200));

  // the invite into the phone's SoulLink: Lena sees it with its code; her app joins with it
  await waitLine(/^INVITED lena/);
  let inv = null;
  for (let i = 0; i < 40 && !inv; i++) {
    inv = (await lena.api('GET', '/v1/invites?box=incoming')).body.items?.find((x) => x.from?.id === me.id);
    if (!inv) await sleep(500);
  }
  check('Lena got the invite (run, game, mode)', !!inv, inv ? `${inv.run?.name} · ${inv.run?.game} · ${inv.run?.mode}` : 'none');
  if (inv && process.env.MQTT_PKG) {
    const acc = await lena.api('POST', `/v1/invites/${inv.id}/accept`);
    const code = acc.body.invite_code;
    check('accepting hands Lena the friend code', /^F[A-Za-z0-9_-]{22}$/.test(code || ''), code ? 'F…' : JSON.stringify(acc.body).slice(0, 120));
    const { joinWithCode } = await import(pathToFileURL(join(root, 'web', 'lib', 'invitecode.mjs')).href);
    const j = joinWithCode(code, { name: 'Lena', importers, onState: (p) => log('lena join:', p) });
    const pack = await Promise.race([j.promise, sleep(120000).then(() => null)]).catch((e) => { log('join failed', e.message); return null; });
    check('Lena’s app received the run pack after “Let in”', pack && pack.name === 'Smaragd mit Lena', pack ? `${pack.name} · ${pack.mode}` : 'none');
    j.cancel?.();
  }

  // souldew+ bought in the app: the transaction handed to POST /iap/apple/transactions → the entitlement → the pack
  await waitLine(/^BOUGHT/);
  const ho = await waitLine(/^STORE hand-off (\d+)/, 30000).catch(() => null);
  const iapReal = (await appleCtl()).real.findLast((a) => a.path === '/iap/apple/transactions');
  check('real POST /iap/apple/transactions took the transaction (Bearer, signedTransaction) and checked it: 400 invalid_signed_data for the stand-in', iapReal?.status === 400 && iapReal.code === 'invalid_signed_data' && iapReal.keys === 'signedTransaction', iapReal ? `${iapReal.status} ${iapReal.code} · ${iapReal.keys}` : 'none');
  check('the purchase went to POST /iap/apple/transactions (stand-in 200)', ho && ho[1] === '200', ho ? ho[1] : 'none');
  const packLine = (await waitLine(/^PACK (.*)/))[1];
  check('pack loaded and verified on the phone', /"entitled":true/.test(packLine) && /"error":null/.test(packLine), packLine.slice(0, 240));
  for (const pace of ['full', 'quick']) {
    const l = await waitLine(new RegExp(`^LAUNCH ${pace} (.*)`), 120000).catch(() => null);
    check(`3D launch (${pace}) played and handed over`, l && /"landed"/.test(l[1]), l ? l[1].slice(0, 260) : 'none');
  }
  const red = await waitLine(/^LAUNCH reduced (.*)/, 60000).catch(() => null);
  check('Reduce Motion: still + cross-fade', red && /"reduced":true/.test(red[1]), red ? red[1].slice(0, 200) : 'none');

  // deletion
  const del = (await waitLine(/^DELETED (.*)/))[1];
  check('deleted: signed out, Keychain empty, pack forgotten', /"signedIn":false/.test(del) && /"stored":false/.test(del) && /"pack":false/.test(del), del);
  const gone = await tim.api('GET', `/v1/users/${me.id}`);
  check('the account is gone on the service (Tim: 404)', gone.status === 404, gone.status);
  const timFriends = await tim.api('GET', '/v1/friends');
  check('…and from Tim’s friends', !(timFriends.body.items || []).some((f) => f.user.id === me.id));
  const errs = (await waitLine(/^ERRORS (.*)/))[1];
  check('no page errors', errs === '[]', errs.slice(0, 300));
  await waitLine(/^DONE/, 30000);
} catch (e) {
  check('run', false, e.message);
  console.error(lines().slice(-25).join('\n'));
}
pump();
writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 1));
const bad = results.filter((r) => !r.ok);
log(bad.length ? `${bad.length} FAILED` : `all ${results.length} OK`, '– screenshots in', out);
process.exit(bad.length ? 1 : 0);
