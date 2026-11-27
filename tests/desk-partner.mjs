// A souldew 3.0 partner for the phone, made of the desktop's own modules (no Electron, no desktop data, no port of the
// running app): its SyncLink and RunDoc with the host-rules guard, its TogetherHub (who is on an older app, partners'
// battles) and its rock-paper-scissors hub – joined into the phone's SoulLink over the public relays (no WebRTC in
// Node, so everything takes the relay path the desktop also uses when no direct link is up).
//
//   MQTT_PKG=<…/node_modules/mqtt> node tests/desk-partner.mjs <desktop checkout> '<json from tests/partners30.js: {room, secret, id, hostKey, rules}>'
//
// It checks: the phone's signed rules pass the desktop's guard; the phone's status arrives (not "an older souldew"),
// with its battle; a trade invite comes back refused with the reason 'linkMissing'; a rock-paper-scissors game against
// the phone ends with a result; an unsigned rules change from this partner is dropped by the phone (it reports it).
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const [deskArg, json] = process.argv.slice(2);
const DESK = pathToFileURL(resolve(deskArg)).href.replace(/\/?$/, '/');
const MOBILE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '/vendor/htm-preact.mjs') return next(pathToFileURL(join(MOBILE, 'web/vendor/htm-preact.mjs')).href, ctx);
    return spec.startsWith('/shared/') ? next(DESK + spec.slice(1), ctx) : next(spec, ctx);
  },
});
const { SyncLink } = await import(`${DESK}web/lib/sync.mjs`);
const { RunDoc } = await import(`${DESK}web/lib/doc.mjs`);
const { hostGuard, hostOutranks } = await import(`${DESK}web/lib/hostrules.mjs`);
const { attachTogether } = await import(`${DESK}web/lib/together.mjs`);
const { attachRps } = await import(`${DESK}web/lib/worldrps.mjs`);
const R = await import(`${DESK}web/lib/run.mjs`);

const cfg = JSON.parse(json);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await f()) return true; await sleep(250); } return false; };
let ok = true;
const check = (name, cond, info = '') => { if (!cond) ok = false; console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`, info); };

const manifest = { id: cfg.id, mode: 'soullink', imported: true, me: 'p2', host: 'p1', hostKey: cfg.hostKey, players: { p1: { name: 'Lena' }, p2: { name: 'Tim' } }, game: cfg.game, rules: cfg.rules };
const doc = Object.assign(new RunDoc(cfg.id), { by: 'desk-partner', _persistSoon() {} });
doc.hostKey = cfg.hostKey;
doc.guard = hostGuard(doc, cfg.id);
doc.outranks = hostOutranks(doc);
const link = new SyncLink({
  room: cfg.room, secret: cfg.secret, slot: 'p2', name: 'Tim', slots: ['p1', 'p2'], doc,
  // (Node needs the mqtt package's Node build – MQTT_PKG: a desktop checkout's node_modules/mqtt, only read)
  importers: { mqtt: () => import(pathToFileURL(join(process.env.MQTT_PKG || join(resolve(deskArg), 'node_modules/mqtt'), 'build/index.js')).href), trystero: async () => ({ joinRoom: () => ({ makeAction: () => ({ send() {}, onMessage: null }), leave() {}, getPeers: () => ({}) }) }) },
});
await link.start();
check('relay connected', await until(() => link.status.relay === 'connected', 30000), link.status.relay);
check('phone online', await until(() => link.status.partners?.p1, 60000));
// the phone's signed rules: through the desktop's guard at their exact timestamp
check('signed rules from the phone taken', await until(() => doc.entries.rules?.v?.sig && doc.entries.rules.t === doc.entries.rules.v.rev, 30000), doc.entries.rules?.t);
const tg = attachTogether(link, { doc, manifest });
tg.setLocal({ battle: null, here: { gen: 1, id: 12, name: 'Route 1' } });
check('phone sends a 3.0 status (not "an older souldew")', await until(() => tg.spoke.has('p1'), 30000));
check('phone status has no gift/ping/watch caps', !tg.can('p1', 'gift') && !tg.can('p1', 'watch'));
check('phone battle shows on its card', await until(() => tg.battleOf('p1')?.enemy?.species, 30000), tg.battleOf('p1'));
// a trade invite (as linksession.mjs sends it): the phone refuses with the reason
let refused = null;
link.onLink((m) => { if (m.t === 'refuse' && m.sid === 'sid-test-1') refused = m.reason; });
link.sendLink({ t: 'invite', sid: 'sid-test-1', kind: 'trade', seats: ['p2', 'p1'], sha1: { p2: null }, crc: { p2: null }, system: cfg.game?.system, caps: ['wager1'] }, ['p1'], { relayToo: true });
check('trade invite refused with linkMissing', await until(() => refused, 30000) && refused === 'linkMissing', refused);
// "I'm linked with p3" isn't possible in a 2-player run – (the phone's card text is checked in the 3-player screenshot)
// rock-paper-scissors: Tim challenges the phone; the phone's test picks a hand
const rps = attachRps(link, { doc, manifest });
let result = null;
rps.hub.on((e) => { if (e.type === 'end') result = e.game.end; });
const g = rps.hub.challenge('p1', 1);
check('rps challenge sent', g && !g.error, g?.error);
await sleep(1500);
rps.hub.pick(g.id, 0); // rock
check('rps game ended with a result', await until(() => result, 40000), result);
// a rules change from this partner (unsigned): the phone must drop it – it logs what it holds
doc.set('rules', { ...doc.get('rules'), lives: 7, sig: undefined, rev: undefined });
await sleep(6000);
console.log(ok ? 'DESK DONE' : 'DESK FAILED');
link.stop();
tg.stop?.();
rps.stop?.();
setTimeout(() => process.exit(ok ? 0 : 1), 500);
