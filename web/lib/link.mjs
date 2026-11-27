// Trades, battles and the board score on the phone (desktop docs/MULTIPLAYER.md): the desktop's own link session
// (lib/linksession.mjs, copied unchanged) over the phone's link host – the desktop's native/link-host running in the
// app (core/sdlink.c, ios/Sources/LinkShell.swift). What the desktop's local server and its player page do for the
// session, this module does here:
//  - /api/link/* (check, resolve, pick, start, restore) and /api/native/cmd, answered from the app's own storage;
//  - window.__emu's link half (linkSnapshot, attachLink, resumeSolo, linkRead, linkSeatSaves, linkState) over the
//    play view's running game (lib/emu.mjs);
//  - the link host's messages (buttons for the partners, hashes, waits) into the session, as the desktop's player
//    page posts them.
// The same messages on the run's peer channel as the desktop's, so a phone links with a computer running souldew 3.0.1
// and with another phone. Every seat's game must be on every device (never sent – checked by SHA-1).
import { LinkSessions } from './linksession.mjs';
import { call, on, b64, inApp, platform } from './native.mjs';
import * as emu from './emu.mjs';
import { state, romById, runById, getJSON, setJSON } from './store.mjs';
import { inflate, sha1 } from './bytes.mjs';
import { sameLinkSystem, linkUnavailable, LINK_CMD, LINK_MSG } from '/shared/link.mjs';
import { recordResult } from './wager.mjs';
import { rules as getRules, slotsOf, live, logLinkTrade, logLinkBattle } from './run.mjs';
import { sessionsIn, outcomeOf } from './wager.mjs';

const meIn = (m) => (slotsOf(m).includes(m?.me) ? m.me : 'p1'); // (lib/soullink.mjs meIn)

// ---- what this phone can link -------------------------------------------------------------------------------------------
// Android: the link host isn't built into the app yet – the phone answers invites with the desktop's reason (lib/partners.mjs).
export const linkAvailable = () => inApp && platform === 'ios';
// The DS consoles of a session run melonDS's interpreter (the same on every device, no JIT on iOS): two of them need a
// fast phone. The shell says what this one is (device capability, measured during development); slower ones link GB/GBA only.
let caps = null;
export async function linkCaps() {
  if (caps) return caps;
  caps = (await call('link.caps').catch(() => null)) || { ds: false };
  return caps;
}

const MAX_STATE = 64 * 1024 * 1024; // (server/app.mjs MAX_STATE: a DS state is ~20 MB)
const sessions = new Map(); // runId → LinkSessions
const subs = new Set();
let shown = null; // the session the play view shows (its id), or null
let linking = null; // "Linking…" / "Back to your game…" over the picture: text or null

export const linkingText = () => linking;
function setLinking(text) {
  linking = text;
  subs.forEach((fn) => fn());
}
export const onLinkUi = (fn) => (subs.add(fn), () => subs.delete(fn));
export const sessionsFor = (runId) => sessions.get(runId) || null;

// ---- the link host's messages → the session (as the desktop's player page posts them) -------------------------------
const waiters = { seatState: [], seatSram: [], state: [], mem: [], sram: [] };
let current = null; // the LinkSessions whose host runs
on('link', (d) => {
  for (const m of d?.m || []) {
    if (m.t === LINK_MSG.EVENT) {
      let e = null;
      try {
        e = JSON.parse(m.j);
      } catch {
        continue;
      }
      if (e.event === 'hash' || e.event === 'wait' || e.event === 'stuck') current?._fromPlayer({ origin: location.origin, data: { type: `emu-link-${e.event}`, ...e } });
      else if (e.event === 'seatState' && !e.size) waiters.seatState.splice(0).forEach((f) => f(null));
      else if (e.event === 'ended' || e.event === 'error') for (const k of Object.keys(waiters)) waiters[k].splice(0).forEach((f) => f(null));
      continue;
    }
    if (m.t === LINK_MSG.LOG) continue;
    const bytes = b64.to(m.b || '');
    if (m.t === LINK_MSG.LINPUT) current?._fromPlayer({ origin: location.origin, data: { type: 'emu-link-input', bytes } });
    else if (m.t === LINK_MSG.SEATSTATE) waiters.seatState.shift()?.(bytes.length > 4 ? bytes.slice(4) : null);
    else if (m.t === LINK_MSG.SEATSRAM) waiters.seatSram.forEach((f) => f(bytes));
    else if (m.t === LINK_MSG.STATE) waiters.state.shift()?.(bytes.length ? bytes : null);
    else if (m.t === LINK_MSG.MEM) waiters.mem.forEach((f) => f(bytes));
    else if (m.t === LINK_MSG.SRAM) waiters.sram.splice(0).forEach((f) => f(bytes));
  }
});

const u32 = (...w) => {
  const b = new Uint8Array(w.length * 4);
  const v = new DataView(b.buffer);
  w.forEach((x, i) => v.setUint32(i * 4, x >>> 0, true));
  return b;
};
function frame(type, payload = new Uint8Array(0)) {
  const b = new Uint8Array(8 + payload.length);
  const v = new DataView(b.buffer);
  v.setUint32(0, type, true);
  v.setUint32(4, payload.length, true);
  b.set(payload, 8);
  return b;
}
const hostCmd = (type, payload) => call('link.cmd', { data: b64.from(frame(type, payload)) }).catch(() => false);
const timeout = (ms, v = null) => new Promise((r) => setTimeout(() => r(v), ms));

// ---- seats' games: found only by SHA-1 (the desktop's server/lib/linkroms.mjs, from the phone's library) --------------
const sha1Cache = new Map();
async function romSha1(romId) {
  if (!romId) return null;
  if (!sha1Cache.has(romId)) sha1Cache.set(romId, call('rom.sha1', { id: romId }).catch(() => null));
  return sha1Cache.get(romId);
}
const picksKey = (runId) => `runs/${runId}/link-roms.json`;
async function resolveSeat(manifest, slot, sha, crc) {
  const me = meIn(manifest);
  if (!sha) return null;
  const own = manifest.romId;
  if ((await romSha1(own)) === sha) return { romId: own, how: slot === me ? 'own' : 'same' };
  const picks = (await getJSON(picksKey(manifest.id), {})) || {};
  if (picks[sha] && romById(picks[sha]) && (await romSha1(picks[sha])) === sha) return { romId: picks[sha], how: 'picked' };
  const sys = manifest.game?.system;
  const all = [...state.library.roms, ...state.randomized].filter((r) => sameLinkSystem(r.system, sys));
  // (a plain run announces the CRC as well: only that file is hashed; else every game of the system – cached by id)
  const cand = crc ? all.filter((r) => String(r.crc || '').toLowerCase() === String(crc).toLowerCase()) : all;
  for (const r of cand) if ((await romSha1(r.id)) === sha) return { romId: r.id, how: crc ? 'library' : 'found' };
  return null;
}

// ---- /api/link/* and /api/native/cmd -------------------------------------------------------------------------------------
const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
const fail = (code, status = 409, vars = undefined) => json({ code, ...(vars ? { vars } : {}) }, status);

async function route(path, init) {
  const u = new URL(path, location.origin);
  const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : init?.body;
  const runId = u.searchParams.get('runId') || body?.runId;
  const manifest = runById(runId);
  if (u.pathname === '/api/native/cmd') {
    const bytes = body instanceof Uint8Array ? body : new Uint8Array(body || []);
    // (only what a page may send a link session – server/lib/native.mjs checkLinkCommands; READ only from lib/link.mjs)
    await call('link.cmd', { data: b64.from(bytes) }).catch(() => false);
    return new Response(new ArrayBuffer(0));
  }
  if (u.pathname.startsWith('/api/runs/') && u.pathname.includes('/save/')) {
    // our battery save as it is on disk (the play view flushed it when the game stood still for the link)
    const m = /^\/api\/runs\/([\w-]+)\/save\/(p[1-4])$/.exec(u.pathname);
    const r = m && runById(m[1]);
    if (!r) return new Response('', { status: 404 });
    const res = await fetch(`/_n/file?p=${encodeURIComponent(`saves/run-${r.id}.sav`)}`, { cache: 'no-store' }).catch(() => null);
    return res?.ok ? new Response(await res.arrayBuffer()) : new Response('', { status: 404 });
  }
  if (!manifest) return fail('runNotFound', 404);
  const me = meIn(manifest);
  const system = manifest.game?.system || null;
  if (u.pathname === '/api/link/check') {
    const rom = romById(manifest.romId);
    const slots = {};
    for (const s of slotsOf(manifest)) slots[s] = { rom: false, sha1: null, crc: null };
    slots[me] = { rom: !!rom, sha1: rom ? await romSha1(rom.id) : null, crc: rom?.crc || null };
    const dsOk = system !== 'nds' || (await linkCaps()).ds;
    const info = await call('emu.info').catch(() => null);
    const model = system === 'gbc' ? 'cgb' : system === 'gb' ? (info?.running && info.model) || (state.settings.gbLook === 'gbc' ? 'cgb' : 'dmg') : null;
    return json({ tool: linkAvailable(), system, supported: !linkUnavailable(manifest.game) && dsOk, game: manifest.game?.id || null, slots, randomized: !!(manifest.randomizer || manifest.patch), model });
  }
  if (u.pathname === '/api/link/resolve') {
    const seats = {};
    const missing = [];
    for (const [slot, v] of Object.entries(body?.seats || {})) {
      const r = await resolveSeat(manifest, slot, v?.sha1, v?.crc);
      seats[slot] = { ok: !!r, how: r?.how || null };
      if (!r) missing.push({ slot, canBuild: false }); // (a partner's randomized game isn't built on the phone: picked from the library)
    }
    return json({ seats, missing });
  }
  if (u.pathname === '/api/link/pick') {
    const rom = romById(body?.romId);
    if (!rom) return fail('noFile', 404);
    if ((await romSha1(rom.id)) !== body?.sha1) return fail('linkPickDiffers', 409, { slot: body?.slot });
    const picks = (await getJSON(picksKey(manifest.id), {})) || {};
    picks[body.sha1] = rom.id;
    await setJSON(picksKey(manifest.id), picks);
    return json({ ok: true });
  }
  if (u.pathname === '/api/link/build') return fail('linkBuildNoRom');
  if (u.pathname === '/api/link/start') {
    if (!linkAvailable()) return fail('linkMissing');
    if (linkUnavailable(manifest.game)) return fail(linkUnavailable(manifest.game) === 'hack' ? 'linkHack' : 'linkSystem', 400);
    const seats = [];
    for (const s of body.seats || []) {
      const r = await resolveSeat(manifest, s.slot, s.sha1, s.crc);
      if (!r) return fail('linkRomMissing', 409, { slot: s.slot });
      let state = null;
      if (s.state) {
        try {
          state = await inflate(b64.to(s.state));
        } catch {
          return fail('linkStateDiffers', 409, { slot: s.slot });
        }
        if (state.length > MAX_STATE || (await sha1(state)) !== String(s.stateSha1 || '').toLowerCase()) return fail('linkStateDiffers', 409, { slot: s.slot });
      }
      let save = s.slot !== me && s.save ? b64.to(s.save) : null;
      if (save && s.saveSha1 && (await sha1(save)) !== String(s.saveSha1).toLowerCase()) return fail('linkSaveDiffers', 409, { slot: s.slot });
      const model = system === 'gb' || system === 'gbc' ? (s.model === 'cgb' || s.model === 'dmg' ? s.model : system === 'gbc' ? 'cgb' : 'dmg') : null;
      seats.push({ romId: r.romId, save: save ? b64.from(save) : null, state: state ? b64.from(state) : null, model });
    }
    const local = (body.seats || []).findIndex((s) => s.slot === body.local);
    let session = null;
    if (body.state) {
      try {
        session = b64.from(await inflate(b64.to(body.state)));
      } catch {
        return fail('linkStateDiffers');
      }
    }
    try {
      // (tests only, as the desktop's SLS_LINK_TEST_RTC: its e2e host runs every link host on one fixed clock)
      const rtc = Number(window.__sdLinkTestRtc) || body.rtc;
      const r = await call('link.start', { system, key: `run-${manifest.id}`, local, delay: body.delay, rtc, seats, session });
      current = sessions.get(manifest.id) || null;
      return json({ id: r.id, system, local, seats: seats.length });
    } catch (e) {
      return json({ code: 'linkStart', error: e.message }, 409);
    }
  }
  if (u.pathname === '/api/link/restore') {
    const r = await call('link.restore', { key: `run-${manifest.id}` }).catch(() => null);
    return r?.ok ? json(r) : fail('noNativeSession', 404);
  }
  return fail('notFound', 404);
}

const fetchImpl = (path, init) => (String(path).startsWith('/api/link/') || String(path).startsWith('/api/native/') || /^\/api\/runs\/[\w-]+\/save\//.test(String(path)) ? route(path, init) : fetch(path, init));

// ---- window.__emu's link half over the play view's game ------------------------------------------------------------------
function emuFor(runId) {
  return {
    /** The running game stops at a frame boundary, its battery save goes to disk, and its state comes back. */
    async linkSnapshot() {
      if (!emu.running() || emu.linked()) return null;
      setLinking('linking');
      emu.pause();
      await emu.flushSave();
      const d = await call('emu.stateData').catch(() => null);
      if (!d) {
        setLinking(null);
        emu.resume();
        return null;
      }
      const info = await call('emu.info').catch(() => null);
      return { state: b64.to(d), model: info?.model || null };
    },
    async linkSnapshotCancel() {
      setLinking(null);
      if (emu.running() && !emu.linked()) emu.resume();
      return true;
    },
    /** The link host runs (started from this game's snapshot): the play view shows it from now on. */
    attachLink(id) {
      shown = id;
      emu.attachLink();
      setLinking(null);
      return true;
    },
    linkRead(seat, addr, len) {
      if (!emu.linked() || !(len > 0) || len > 4096) return Promise.resolve(null);
      return new Promise((res) => {
        const done = (b) => {
          if (!b || b.length < 8) return;
          const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
          if (v.getUint32(0, true) !== seat || v.getUint32(4, true) !== addr >>> 0) return;
          waiters.mem.splice(waiters.mem.indexOf(done) >>> 0, 1);
          res(b.slice(8));
        };
        waiters.mem.push(done);
        hostCmd(LINK_CMD.READ, u32(seat, addr, len));
        setTimeout(() => {
          const i = waiters.mem.indexOf(done);
          if (i >= 0) waiters.mem.splice(i, 1), res(null);
        }, 3000);
      });
    },
    linkSeatSaves(n) {
      if (!emu.linked()) return Promise.resolve(null);
      return new Promise((res) => {
        const out = {};
        const got = (b) => {
          if (!b || b.length < 4) return;
          out[new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0, true)] = b.slice(4);
          if (Object.keys(out).length >= n) finish();
        };
        const finish = () => {
          const i = waiters.seatSram.indexOf(got);
          if (i >= 0) waiters.seatSram.splice(i, 1);
          res(Object.keys(out).length ? out : null);
        };
        waiters.seatSram.push(got);
        hostCmd(LINK_CMD.FLUSH);
        setTimeout(finish, 3000);
      });
    },
    linkState() {
      if (!emu.linked()) return Promise.resolve(null);
      return Promise.race([new Promise((res) => (waiters.state.push(res), hostCmd(LINK_CMD.SAVE))), timeout(10000)]);
    },
    /**
     * The session is over: this console goes on alone – from the state the link host leaves it in (with the session's
     * last battery save, already on disk), or ({ state, save }: out of step) from the game as it was before the link.
     */
    async resumeSolo(from = null) {
      if (!emu.linked()) return false;
      setLinking('unlinking');
      let state = from?.state || null;
      if (!from) {
        // (FLUSH: this seat's battery save as SRAM when it has one – written into the run by the shell – and every
        // seat's as SEATSRAM, always: the first of them says the save is through)
        const sram = new Promise((res) => {
          waiters.sram.push(res);
          const seat = (b) => {
            if (b?.length >= 4 && new DataView(b.buffer, b.byteOffset, 4).getUint32(0, true) === current?.state?.local) {
              waiters.seatSram.splice(waiters.seatSram.indexOf(seat) >>> 0, 1);
              setTimeout(() => res(b), 30); // (an SRAM right behind it lands first)
            }
          };
          waiters.seatSram.push(seat);
        });
        hostCmd(LINK_CMD.FLUSH);
        await Promise.race([sram, timeout(3000)]);
        state = await Promise.race([new Promise((res) => (waiters.seatState.push(res), hostCmd(LINK_CMD.SEATSTATE, u32(300)))), timeout(8000)]);
      }
      await call('link.stop').catch(() => {});
      current = null;
      shown = null;
      const ok = state ? await emu.resumeFromLink(state) : false;
      if (!ok) await emu.resumeFromLink(null); // (no state: the game starts again from its battery save)
      setLinking(null);
      return ok;
    },
  };
}

// ---- one per run connection (lib/soullink.mjs connect) --------------------------------------------------------------------
/** The run's link sessions over its SyncLink `sync` (the desktop's board does the same in web/app.mjs). */
export function attachLinkSessions(sync, { doc, manifest, onChange = () => {} } = {}) {
  if (!sync || !manifest) return null;
  sessions.get(manifest.id)?.stop?.();
  const me = meIn(manifest);
  const ls = new LinkSessions({
    sync, runId: manifest.id, me, fetchImpl,
    emu: () => emuFor(manifest.id),
    // this player's game of this run runs in the play view right now – the link starts from it (no restart)
    ownGame: () => emu.running() && !emu.linked() && emu.key() === `run-${manifest.id}`,
    rules: () => getRules(doc, manifest),
    onResult: (entry) => recordResult(doc, me, entry),
    onChange: (st) => {
      onChange(st);
      subs.forEach((fn) => fn());
    },
    // the teams the session shows first and last – the trade's log entry (the desktop's board does the same)
    openSession: () => {
      ls.partyFirst = live(doc, me)?.party || null;
      subs.forEach((fn) => fn());
    },
    closeSession: (st) => {
      if (st.kind === 'trade' && st.ended?.reason !== 'linkDesync') {
        const partner = (st.seats || []).find((s) => s !== me);
        // (a moment later: the live reader of the game going on alone has read the team by then)
        setTimeout(() => {
          try {
            logLinkTrade(doc, manifest, me, partner, ls.partyFirst, live(doc, me)?.party || null);
          } catch (e) {
            console.warn('trade log', e);
          }
        }, 2500);
      }
      subs.forEach((fn) => fn());
    },
  });
  sessions.set(manifest.id, ls);
  // link battles every player agreed on: into the log (every device writes the same entry, keyed by the session)
  const logBattles = () => {
    for (const [sid, entries] of Object.entries(sessionsIn(doc))) {
      if (doc.get(`feed:lb-${sid}`)) continue;
      try {
        logLinkBattle(doc, manifest, sid, outcomeOf(entries));
      } catch (e) {
        console.warn('link battle log', e);
      }
    }
  };
  logBattles();
  ls.offLog = doc.subscribe?.((keys) => keys.some((k) => k.startsWith('lb:')) && logBattles()) || null;
  return ls;
}
export function detachLinkSessions(runId) {
  const ls = sessions.get(runId);
  if (!ls) return;
  // (a session that runs keeps going while the page changes – leaving the run's page doesn't end the link)
  if (['running', 'preparing', 'need', 'rejoining'].includes(ls.state.phase)) return;
  ls.offLog?.();
  ls.stop?.();
  sessions.delete(runId);
}
export const linkShown = () => shown;
