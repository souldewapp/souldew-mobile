// SoulLink on the phone: the same runs, rooms and invite codes as souldew desktop 2.5.0. The live link is the
// desktop's lib/sync.mjs (WebRTC via Trystero + the public MQTT relays) and lib/invitecode.mjs (6-digit codes),
// unchanged; this module adds what the desktop's server does for them – the run identity (id, room, secret), the run
// pack an invite carries (server/lib/build.mjs runPack / checkPack) and the import of a received pack – plus the one
// live link of the run that is open on this phone.
import { useState, useEffect } from '/vendor/htm-preact.mjs';
import { SyncLink, PARTNER_TTL } from './sync.mjs';
import { CodeHost, suggestSlot } from './invitecode.mjs';
import { slotsOf, runMode, players as getPlayers, othersOf } from './run.mjs';
import { state, saveRuns } from './store.mjs';
import { loadDoc, toast } from './ui.mjs';
import { attachPartners } from './partners.mjs';
import { attachLinkSessions, detachLinkSessions, linkAvailable } from './link.mjs';
import { t } from './i18n.mjs';
import { baseRomsFor } from '/shared/restart.mjs';
import { PACK_FORMAT, packFormatOf, packFormatState, packMinVersion, needsTmsFollow } from '/shared/runpack.mjs';
import { cleanShiny } from '/shared/shiny.mjs';
import { isHostKey } from '/shared/hostrules.mjs';

export { PARTNER_TTL, PACK_FORMAT };
const ALL = ['p1', 'p2', 'p3', 'p4'];

const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
function b64url(u8) {
  let s = '';
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A new run's id, room and secret – the desktop's newRunIdentity (8 hex digits, "glurak-evoli-1a2b", 12 random bytes). */
export function newRunIdentity() {
  const words = ['glurak', 'evoli', 'ho-oh', 'lugia', 'suicune', 'togepi', 'marill', 'raikou', 'entei', 'mew', 'nebulak', 'dragoran', 'pichu', 'snubbull', 'heiteira', 'larvitar'];
  const pick = () => words[crypto.getRandomValues(new Uint8Array(1))[0] % words.length];
  return { id: hex(4), room: `${pick()}-${pick()}-${hex(2)}`, secret: b64url(crypto.getRandomValues(new Uint8Array(12))) };
}

export const isSoulLink = (m) => runMode(m) === 'soullink';
/** This phone's player in a run. */
export const meIn = (m) => (slotsOf(m).includes(m?.me) ? m.me : 'p1');

/** What an invite carries – the desktop's runPack(): everything the others need, no game data. */
export function runPack(m) {
  return {
    // (a run with a rule older apps wouldn't keep – "nothing counts before the first Poké Balls" – travels in a format
    // they refuse, with the version that reads it: shared/runpack.mjs)
    ...packFormatOf(m),
    id: m.id,
    name: m.name,
    room: m.room,
    secret: m.secret,
    createdAt: typeof m.createdAt === 'number' ? new Date(m.createdAt).toISOString() : m.createdAt,
    ...(m.mode ? { mode: m.mode } : {}),
    players: m.players,
    base: m.base ? { crc: m.base.crc, name: m.base.name } : null,
    patch: m.patch ? { name: m.patch.name, sha1: m.patch.sha1 || null, resultCrc: m.patch.resultCrc } : null,
    randomizer: m.randomizer || { enabled: false, values: {}, seeds: {} },
    // the checksums of the built games: a computer that joins compares its own build with them (build.mjs runPack)
    outputs: Object.fromEntries(Object.entries(m.outputs || {}).filter(([, v]) => v?.sha1).map(([k, v]) => [k, { sha1: v.sha1 }])),
    rules: m.rules || null,
    game: m.game || null,
    // who sets the rules, and the key their signature is checked with (shared/hostrules.mjs – older apps ignore both)
    ...(m.hostKey ? { host: m.host || 'p1', hostKey: m.hostKey } : {}),
    ...(m.shiny ? { shiny: m.shiny } : {}),
  };
}

/** The desktop's checkPack(): a pack from somebody else, checked field by field. Throws { code } when broken. */
export function checkPack(pack) {
  const bad = (what) => Object.assign(new Error(`pack: ${what}`), { code: 'packBroken', what });
  const fmt = packFormatState(pack);
  if (fmt === 'newer') throw Object.assign(new Error('newer run pack'), { code: 'packNewer', minVersion: packMinVersion(pack) });
  if (fmt !== 'ok') throw Object.assign(new Error('not a run pack'), { code: 'packInvalid' });
  // what the phone can't build or play yet – said instead of building a game that isn't the run's
  if (pack.mode === 'together') throw Object.assign(new Error('play together'), { code: 'packTogether' });
  if (cleanShiny(pack.shiny)) throw Object.assign(new Error('shiny rate'), { code: 'packShiny' });
  if (needsTmsFollow(pack)) throw Object.assign(new Error('tm compatibility'), { code: 'packTms' });
  if (typeof pack.id !== 'string' || !/^[a-f0-9]{8}$/.test(pack.id)) throw bad('id');
  const text = (v, min, max) => typeof v === 'string' && v.length >= min && v.length <= max && !/[\x00-\x1f\x7f]/.test(v);
  if (!text(pack.room, 3, 128)) throw bad('room');
  if (!text(pack.secret, 8, 256)) throw bad('secret');
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  for (const k of ['base', 'patch', 'randomizer', 'rules', 'game', 'outputs']) if (pack[k] != null && !isObj(pack[k])) throw bad(k);
  if (pack.mode != null && !['soullink', 'nuzlocke'].includes(pack.mode)) throw bad('mode');
  const players = {};
  let gap = false;
  for (const s of pack.mode === 'nuzlocke' ? ['p1'] : ALL) {
    const p = pack.players?.[s];
    if (p == null) {
      gap = true;
      continue;
    }
    if (gap || !isObj(p) || (p.name != null && typeof p.name !== 'string')) throw bad('players');
    players[s] = { name: String(p.name || s.toUpperCase()).replace(/[\x00-\x1f\x7f]/g, '').slice(0, 24) };
  }
  return {
    id: pack.id, room: pack.room, secret: pack.secret, name: String(pack.name || '').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 80),
    createdAt: pack.createdAt || new Date().toISOString(), players, mode: pack.mode || 'soullink',
    base: pack.base || null, patch: pack.patch || null, randomizer: pack.randomizer || null, rules: pack.rules || null, game: pack.game || null,
    expectedOutputs: pack.outputs && isObj(pack.outputs) ? pack.outputs : null,
    // the host and the key of their rules (shared/hostrules.mjs) – a pack without them: an older host
    ...(pack.mode !== 'nuzlocke' && isHostKey(pack.hostKey) ? { hostKey: pack.hostKey, host: ALL.includes(pack.host) && players[pack.host] ? pack.host : 'p1' } : {}),
  };
}

/** The seed of `slot` in a run's randomizer block – the desktop's seedsFor(): with a shared seed everybody gets P1's. */
export function seedFor(randomizer, slot) {
  const seeds = randomizer?.seeds || {};
  return randomizer?.sharedSeed ? seeds.p1 ?? Object.values(seeds).find((x) => x != null) : seeds[slot];
}

/**
 * Which library ROM plays a pack: the patched result when the run uses a ROM hack (its CRC32), else the base game.
 * A randomized run builds its game from that ROM (randomize: true).
 * → { rom, need: null, randomize } or { rom: null, need: 'patch' | 'base', crc, name }
 */
export function romForPack(p, roms) {
  const r = romForPackPlain(p, roms);
  return { ...r, randomize: !!p.randomizer?.enabled };
}
function romForPackPlain(p, roms) {
  if (p.patch?.resultCrc) {
    const crc = String(p.patch.resultCrc).toUpperCase();
    const rom = roms.find((r) => String(r.crc).toUpperCase() === crc);
    return rom ? { rom, need: null } : { rom: null, need: 'patch', crc, name: p.patch.name };
  }
  const rom = baseRomsFor(p, roms)[0] || null;
  return rom ? { rom, need: null } : { rom: null, need: 'base', crc: String(p.base?.crc || '').toUpperCase(), name: p.base?.name };
}

/** A received pack → a run on this phone (as the desktop's /api/runs/import + "build my game"). */
export async function importPack(pack, { slot, name, rom, built = null }) {
  const p = checkPack(pack);
  const existing = state.runs.find((r) => r.id === p.id);
  if (existing && !existing.imported) throw Object.assign(new Error('own run'), { code: 'runIsLocal' });
  const players = name && p.players[slot] ? { ...p.players, [slot]: { name } } : p.players;
  const manifest = {
    ...(existing || {}), ...p, players, me: slot, romId: rom.id, imported: true, createdAt: Date.parse(p.createdAt) || Date.now(),
    game: p.game || { id: rom.gameId, system: rom.system, code: rom.code, title: rom.title },
  };
  if (built) {
    // a randomized run: this phone's game is the one it just built (lib/rando.mjs), checked against the host's
    const expected = p.expectedOutputs?.[slot]?.sha1 || null;
    manifest.romId = built.romId;
    manifest.base = { ...(p.base || {}), romId: rom.id };
    manifest.randomizer = { ...p.randomizer, settingsString: built.settingsString };
    manifest.outputs = { ...(existing?.outputs || {}), [slot]: { sha1: built.sha1, builtAt: new Date().toISOString(), expectedSha1: expected, ...(expected ? { matchesFriend: expected === built.sha1 } : {}) } };
    manifest.warnings = built.warnings || [];
  }
  await saveRuns([...state.runs.filter((r) => r.id !== p.id), manifest]);
  const doc = await loadDoc(manifest.id);
  // our name for this seat, as the newest write – the link hands it to everyone (the desktop's join does the same)
  if (name) doc.set(`player:${slot}`, { ...(doc.get(`player:${slot}`) || {}), name });
  return manifest;
}

// ---- the live link of the open SoulLink --------------------------------------------------------------------------------------
let link = null;
let linkRun = null;
let status = null;
const statusSubs = new Set();
const msgSubs = new Set();
const setStatus = (s) => {
  status = s;
  statusSubs.forEach((fn) => fn(s));
};

/** Connects this phone to the run's room (the doc syncs both ways from then on). Idempotent per run. */
export async function connect(manifest) {
  if (!isSoulLink(manifest)) return null;
  if (link && linkRun === manifest.id) return link;
  disconnect();
  const doc = await loadDoc(manifest.id);
  const me = meIn(manifest);
  const names = getPlayers(doc, manifest);
  const l = new SyncLink({
    room: manifest.room, secret: manifest.secret, slot: me, slots: slotsOf(manifest), name: names[me]?.name || me.toUpperCase(), doc,
    onStatus: (s) => link === l && setStatus({ ...s }),
    onMessage: (msg) => msgSubs.forEach((fn) => fn(msg)),
  });
  link = l;
  linkRun = manifest.id;
  setStatus(l.status);
  await l.start();
  // what a phone does among souldew 3.0 partners: its status, their battles, rock-paper-scissors (lib/partners.mjs) – and
  // trades and battles over the link (lib/link.mjs: the desktop's link session, the link host in the app); where the
  // app can't link yet (Android), an invite is answered at once with the reason
  attachPartners(l, { doc, manifest, onInvite: ({ from, kind }) => toast(kind === 'battle'
    ? t('m.linkInviteBattle', '{name} wanted a link battle – trades and battles run between souldew on the computers; the phone can’t link yet.', { name: names[from]?.name || from.toUpperCase() })
    : t('m.linkInviteTrade', '{name} wanted to trade – trades and battles run between souldew on the computers; the phone can’t link yet.', { name: names[from]?.name || from.toUpperCase() }), { ms: 7000 }) });
  if (linkAvailable()) attachLinkSessions(l, { doc, manifest });
  return l;
}

export function disconnect() {
  if (!link) return;
  if (linkRun) detachLinkSessions(linkRun);
  const l = link;
  link = null;
  linkRun = null;
  l.stop();
  setStatus(null);
}

export const linkedRun = () => linkRun;
export const currentLink = () => link;
export const onLinkMessage = (fn) => (msgSubs.add(fn), () => msgSubs.delete(fn));

/** The link's status ({ p2p, relay, partners: { slot: { seen, via, p2p } } … }) for the given run, null otherwise. */
export function useLink(runId) {
  const [s, setS] = useState(linkRun === runId ? status : null);
  useEffect(() => {
    const fn = (x) => setS(linkRun === runId ? x : null);
    statusSubs.add(fn);
    fn(status);
    // presence ages out without an event: re-render now and then
    const id = setInterval(() => setS((x) => (x ? { ...x } : x)), 5000);
    return () => {
      statusSubs.delete(fn);
      clearInterval(id);
    };
  }, [runId]);
  return s;
}

/** Players of the run who are online right now (heard within PARTNER_TTL or a direct link). */
export function onlineSlots(manifest, s) {
  const others = othersOf(meIn(manifest), manifest);
  return new Set(Object.entries(s?.partners || {}).filter(([slot, p]) => others.includes(slot) && (p.p2p || Date.now() - p.seen < PARTNER_TTL)).map(([slot]) => slot));
}

// the app went to the background / came back: leave the room cleanly (the others see us offline right away)
let resumeRun = null;
export function pauseLink() {
  if (!link) return;
  resumeRun = linkRun;
  disconnect();
}
export function resumeLink() {
  const m = resumeRun && state.runs.find((r) => r.id === resumeRun);
  resumeRun = null;
  if (m) connect(m);
}

// ---- inviting with a code (host) ------------------------------------------------------------------------------------------------
const sessions = new Map(); // run id → { host, state, subs }
const handedOut = new Map();

/** Slots that have somebody, as far as this phone knows (the desktop's takenSlots). */
export function takenSlots(manifest, doc, s = status) {
  const me = meIn(manifest);
  const taken = new Set([me, ...(handedOut.get(manifest.id) || [])]);
  for (const slot of slotsOf(manifest)) if (s?.partners?.[slot] || doc?.get?.(`live:${slot}`) || doc?.get?.(`party:${slot}`)) taken.add(slot);
  for (const key of Object.keys(doc?.scan?.('enc:') || {})) taken.add(key.split(':').at(-1));
  return slotsOf(manifest).filter((x) => taken.has(x));
}

/** Starts (or returns) the code invite of a run this phone hosts. */
export function hostSession(manifest, doc) {
  const old = sessions.get(manifest.id);
  if (old && !['done', 'expired', 'locked', 'conflict', 'cancelled', 'error'].includes(old.state?.phase)) return old;
  const sess = { subs: new Set(), state: null };
  const pack = runPack(manifest);
  sess.host = new CodeHost({
    pack,
    seat: (name) => {
      const taken = takenSlots(manifest, doc);
      return { slot: suggestSlot(pack.players, taken, name, [...onlineSlots(manifest, status), meIn(manifest)]), taken };
    },
    onState: (st) => {
      sess.state = st;
      if (st.phase === 'sending' && st.seat?.slot) {
        if (!handedOut.has(manifest.id)) handedOut.set(manifest.id, new Set());
        handedOut.get(manifest.id).add(st.seat.slot);
      }
      sess.subs.forEach((fn) => fn(st));
    },
  });
  sess.state = sess.host.state;
  sessions.set(manifest.id, sess);
  sess.host.start();
  return sess;
}
export function endHostSession(runId) {
  sessions.get(runId)?.host.cancel();
  sessions.delete(runId);
}
