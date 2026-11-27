// Trophies on the phone: the Pokédex, achievements and medals across every run – the desktop's rules
// (shared/trophies.mjs, unchanged) fed the way the desktop's server feeds them (server/lib/trophies.mjs), only from
// the app's own store instead of the data folder. Same digests, same achievements, same medals, same points.
// The page-side API is the desktop's web/lib/trophies.mjs: useTrophies, syncTrophies / syncSoon, watchRun,
// onTrophyUnlock.
import { useState, useEffect } from '/vendor/htm-preact.mjs';
import { getJSON, setJSON, state as store } from './store.mjs';
import { pokeapi, catalog, gen4data } from './data.mjs';
import { levelCap } from './run.mjs';
import { setEarnedTrophies } from './cosmetics/state.mjs';
import { slotsOf } from '/shared/slots.mjs';
import { PROGRESSION } from '/shared/routes.mjs';
import { digestRun, buildDex, dexTotals, context, evaluate, medals, migrate, cleanMoment, momentKey, MAX_MOMENTS, MAX_SPECIES, SCHEMA } from '/shared/trophies.mjs';

const KEY = 'trophies.json';
// Bump when the digest reads a run differently (the desktop's DIGEST_VERSION is 2: same reading here).
const DIGEST_VERSION = 2;

const typesOf = (id) => pokeapi()?.types?.[id] || [];
function isDefaultName(id, nick) {
  const names = pokeapi()?.names;
  if (!names || !nick || !id) return null;
  const norm = (x) => String(x).normalize('NFC').toUpperCase().replace(/\s+/g, '');
  return Object.values(names).some((byId) => byId?.[id] && norm(byId[id]) === norm(nick));
}
function curatedAreaName(key) {
  const a = PROGRESSION.find((x) => x.key === key);
  if (!a) return '';
  const met = a.met?.[0];
  return (met !== undefined && gen4data()?.locations?.[met]) || a.name || '';
}
function genOf(m) {
  const games = catalog()?.games || [];
  const hackIds = [m.game?.hackId, m.patch?.hackId].filter(Boolean);
  const hack = (catalog()?.hacks || []).find((h) => hackIds.includes(h.id) || h.id === m.game?.id);
  const game = [m.game?.id, m.base?.gameId, hack?.baseGameId].filter(Boolean).map((id) => games.find((g) => g.id === id)).find(Boolean);
  return game?.generation || null;
}
/** The player on this phone in a run (a SoulLink joined here: the slot picked when joining). */
export const mySlotIn = (m) => (slotsOf(m).includes(m?.me) ? m.me : 'p1');

// the docs that are open right now are newer than the store (they save 600 ms after a change)
let openDocs = () => ({});
export function setDocSource(fn) {
  openDocs = fn;
}

async function refreshRuns(st) {
  const present = new Set();
  const open = openDocs();
  for (const m of store.runs) {
    present.add(m.id);
    const slot = mySlotIn(m);
    const entries = open[m.id]?.entries || (await getJSON(`runs/${m.id}/doc.json`, null)) || {};
    let newest = 0;
    let n = 0;
    for (const e of Object.values(entries)) {
      n++;
      if (e?.t > newest) newest = e.t;
    }
    const sig = `v${DIGEST_VERSION}:${n}:${newest}:${slot}:${m.name || ''}:${m.mode || ''}`;
    const prev = st.runs[m.id];
    if (prev?.sig === sig && prev.digest && !prev.archived) continue;
    const createdAt = typeof m.createdAt === 'number' ? new Date(m.createdAt).toISOString() : m.createdAt;
    st.runs[m.id] = { sig, digest: digestRun({ ...m, createdAt }, entries, slot, { areaName: curatedAreaName, gen: genOf(m) }) };
  }
  // a deleted run stays in the trophies (its catches really happened)
  for (const [id, r] of Object.entries(st.runs)) if (!present.has(id) && !r.archived) st.runs[id] = { ...r, archived: true };
}

let state = null;
let lastDigests = [];
/** Every run's digest as of the last sync (shared/trophies.mjs digestRun) – the profile's "most trusted" lines and its
 *  run numbers are read from them, as the desktop's server/lib/accounts/stats.mjs does from its own. */
export const runDigests = () => lastDigests;
let inflight = null;
const subs = new Set();
const freshSubs = new Set();
const pending = { seen: new Set(), moments: [] };
let timer = 0;
let lastSync = 0;
const MIN_GAP = 5000;

async function compute({ seen = [], moments = [] }) {
  const loaded = await getJSON(KEY, null);
  const first = !loaded;
  const st = migrate(loaded || { schema: SCHEMA, createdAt: Date.now() });
  const before = first ? '' : JSON.stringify(st);
  const now = Date.now();
  for (const id of seen.slice(0, 200)) {
    const n = Number(id);
    if (Number.isInteger(n) && n >= 1 && n <= MAX_SPECIES && !st.seen[n]) st.seen[n] = now;
  }
  const keys = new Set(st.moments.map(momentKey));
  for (const raw of moments.slice(0, 50)) {
    const m = cleanMoment(raw);
    if (m && !keys.has(momentKey(m))) {
      keys.add(momentKey(m));
      st.moments.push(m);
    }
  }
  st.moments = st.moments.slice(-MAX_MOMENTS);
  await refreshRuns(st);
  const digests = Object.values(st.runs).map((r) => r.digest).filter(Boolean);
  lastDigests = digests;
  const dex = buildDex(digests, st.seen);
  const totals = dexTotals(dex);
  const states = evaluate(context(digests, st.moments, { dex, typesOf, isDefaultName }));
  const fresh = [];
  for (const s of states) {
    if (!s.ok || st.unlocked[s.id]) continue;
    st.unlocked[s.id] = { at: first ? s.at || now : now };
    fresh.push(s.id);
  }
  if (first) st.backfilledAt = now;
  if (JSON.stringify(st) !== before) await setJSON(KEY, st).catch(() => {});
  const achievements = states.map((s) => ({ ...s, ...(st.unlocked[s.id] ? { ok: true, at: st.unlocked[s.id].at, n: s.target } : {}) }));
  return {
    schema: st.schema,
    achievements,
    medals: medals(achievements, totals),
    dex,
    totals,
    runs: Object.entries(st.runs).map(([id, r]) => ({ id, name: r.digest?.name || id, mode: r.digest?.mode, gen: r.digest?.gen, archived: !!r.archived })),
    fresh: first ? [] : fresh,
    backfilled: first ? fresh : [],
  };
}

const notify = () => {
  subs.forEach((fn) => fn(state));
  // the earned cosmetics (a trophy's banner, the earned stickers) are owned with their trophy (lib/cosmetics)
  setEarnedTrophies(earnedTrophies());
};
/** The trophies earned on this phone (a Set of ids), or null until they are known – as the desktop's web/lib/trophies.mjs. */
export const earnedTrophies = () => (state ? new Set((state.achievements || []).filter((a) => a.ok).map((a) => a.id)) : null);

/** Bring the trophies up to date; fresh unlocks go to the toast listeners. */
export function syncTrophies() {
  clearTimeout(timer);
  timer = 0;
  if (inflight) return inflight.then(() => syncTrophies());
  const body = { seen: [...pending.seen], moments: pending.moments };
  pending.seen = new Set();
  pending.moments = [];
  lastSync = Date.now();
  inflight = compute(body).then((res) => {
    state = res;
    notify();
    if (res.fresh.length || res.backfilled.length) freshSubs.forEach((fn) => fn({ fresh: res.fresh, backfilled: res.backfilled, state: res }));
    return res;
  }).catch((e) => {
    console.warn('trophies', e);
    body.seen.forEach((s) => pending.seen.add(s));
    pending.moments.push(...body.moments);
    return state;
  }).finally(() => {
    inflight = null;
  });
  return inflight;
}

export function syncSoon(delay = 2500) {
  if (timer) return;
  timer = setTimeout(syncTrophies, Math.max(delay, MIN_GAP - (Date.now() - lastSync)));
}

export function onTrophyUnlock(fn) {
  freshSubs.add(fn);
  return () => freshSubs.delete(fn);
}

export function useTrophies() {
  const [s, setS] = useState(state);
  useEffect(() => {
    subs.add(setS);
    if (!state) syncTrophies();
    else setS(state);
    return () => subs.delete(setS);
  }, []);
  return s;
}

/** Live moments of this phone's player in the open run (the desktop's watchRun, unchanged in what it notices). */
export function watchRun(doc, manifest, me, types) {
  const said = new Set();
  const moment = (m) => {
    const key = `${m.type}:${m.species || m.n || m.ptype || ''}`;
    if (said.has(key)) return;
    said.add(key);
    pending.moments.push({ ...m, runId: manifest.id, at: Date.now() });
  };
  const liveNow = () => doc.get(`live:${me}`, null);
  const best = (l) => Math.max(Number(l?.badges) || 0, Number(l?.badgesBest) || 0);
  const top = (l) => Math.max(0, ...(l?.party || []).filter((m) => !m.egg).map((m) => m.level || 0));
  const capNow = () => {
    try {
      return levelCap(doc, manifest, me).cap || null;
    } catch {
      return null;
    }
  };
  let prev = liveNow() ? { badges: best(liveNow()), top: top(liveNow()), cap: capNow() } : null;
  let lastFight = null;
  const onLive = () => {
    const l = liveNow();
    if (!l) return;
    const mons = (l.party || []).filter((m) => !m.egg && m.species);
    if (l.source === 'live') {
      for (const m of mons) if (m.hp === 1 && m.maxHp > 1) moment({ type: 'hp1', species: m.species });
      if (mons.length >= 6 && types) {
        const shared = mons.map((m) => types(m.species) || []).reduce((a, b) => a.filter((x) => b.includes(x)));
        if (shared.length) moment({ type: 'monotype', ptype: shared[0] });
      }
    }
    const b = best(l);
    if (prev && b === prev.badges + 1) moment({ type: 'badge', n: b, top: prev.top || null, cap: prev.cap || null });
    prev = { badges: b, top: top(l), cap: capNow() };
  };
  return doc.subscribe((keys) => {
    let changed = false;
    for (const k of keys) {
      if (k === `live:${me}`) onLive();
      else if (k === `where:${me}`) {
        const f = doc.get(k, null)?.fight;
        if (f?.species && f.species !== lastFight) {
          lastFight = f.species;
          pending.seen.add(f.species);
        }
      }
      if (k.startsWith('enc:') || k.startsWith('pair:') || k.startsWith('feed:') || k === 'run:status' || k === `live:${me}`) changed = true;
    }
    if (changed || pending.moments.length) syncSoon();
  });
}
