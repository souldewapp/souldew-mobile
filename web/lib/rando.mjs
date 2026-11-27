// The randomizer on the phone: Universal Pokemon Randomizer ZX 4.6.1 + the desktop's bridge, compiled to JavaScript
// (web/rando/, built by randomizer/), in a Web Worker. Same settings (shared/randomizer-options.mjs), same seed →
// byte for byte the ROM the desktop builds (randomizer/test/compare.mjs), so phones and computers play one
// randomized SoulLink together and compare checksums like desktops do.
import { call, inApp } from './native.mjs';
import { getJSON, setJSON, state, saveRandomized } from './store.mjs';
import { toProperties } from '/shared/randomizer-options.mjs';
import { forgetRomSprites } from './romsprites.mjs';

let worker = null;
let nextId = 1;
const jobs = new Map();
let available = null;

/** Can this app build randomized games? (iOS shell with the rando.* calls; not the browser stand-in, not Android yet) */
export async function randoAvailable() {
  if (available === null) available = inApp && !!(await call('info').catch(() => null))?.rando;
  return available;
}

function getWorker() {
  if (!worker) {
    worker = new Worker('/rando/worker.js', { type: 'module' });
    worker.onmessage = (e) => {
      const m = e.data || {};
      const j = jobs.get(m.id);
      if (!j) return;
      if (m.phase) return j.onPhase?.(m.phase, m.ms);
      jobs.delete(m.id);
      if (m.ok) j.res(m);
      else j.rej(Object.assign(new Error(m.error || 'randomizer failed'), { result: m.result }));
    };
    worker.onerror = (e) => {
      for (const j of jobs.values()) j.rej(new Error(e.message || 'randomizer worker failed'));
      jobs.clear();
      worker = null;
    };
  }
  return worker;
}

function job(msg, onPhase) {
  return new Promise((res, rej) => {
    const id = nextId++;
    jobs.set(id, { res, rej, onPhase });
    getWorker().postMessage({ ...msg, id });
  }).finally(() => {
    // a DS game leaves a few hundred MB of Java heap in the worker: end it after a build (the next one starts fresh)
    if (msg.cmd === 'randomize' && !jobs.size && worker) {
      worker.terminate();
      worker = null;
    }
  });
}

const infoCache = new Map();
/**
 * What UPR says about a ROM (the bridge's `info`): { generation, pokemonCount, miscTweaks, staticsSupported, … } –
 * or { unsupported: true, error } for a game it can't randomize. Kept per ROM.
 */
export function inspectRom(rom) {
  if (!rom) return Promise.resolve(null);
  if (infoCache.has(rom.id)) return infoCache.get(rom.id);
  const p = (async () => {
    const key = `rando/info-${rom.id}.json`;
    const cached = await getJSON(key, null);
    if (cached?.v === 1) return cached.info;
    let info;
    try {
      info = (await job({ cmd: 'info', romId: rom.id, ext: rom.ext, size: rom.size })).info;
    } catch (e) {
      info = { unsupported: true, error: e.message };
    }
    await setJSON(key, { v: 1, info }).catch(() => {});
    return info;
  })();
  infoCache.set(rom.id, p);
  p.catch(() => infoCache.delete(rom.id));
  return p;
}

const b64 = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
};

/**
 * Builds one player's randomized game from `rom` (a library ROM – for a hack the patched one) with the run's
 * randomizer values (already buildValues'd, as stored in the run) and a seed.
 *   outId: rnd-<run>-<slot>; keep: false → only its checksum (the file is deleted again – the other players' games
 *   for the invite, as the desktop's "build for all of us")
 *   onProgress({ phase: 'load'|'randomize'|'export'|'write'|'check', ms, done, total })
 * → { romId, sha1, crc, size, settingsString, warnings, data, log, ms }
 */
export async function buildRandomized({ rom, values, seed, outId, keep = true, onProgress = () => {} }) {
  const t0 = Date.now();
  const settings = toProperties(values || {});
  onProgress({ phase: 'load', ms: 0 });
  const m = await job({ cmd: 'randomize', romId: rom.id, ext: rom.ext, size: rom.size, settings, seed: String(seed) }, (phase, ms) => onProgress({ phase, ms }));
  const { result, output } = m;
  // the new ROM: the shell builds it from the original and the changed parts (Randomizer.swift)
  const total = output.segments.reduce((n, s) => n + (s.data ? s.data.length : 0), 0);
  let done = 0;
  onProgress({ phase: 'write', ms: Date.now() - t0, done, total });
  await call('rando.begin', { base: rom.id, out: outId, ext: rom.ext, size: output.size });
  try {
    const CHUNK = 1 << 21;
    let ops = [];
    let bytes = 0;
    const flush = async () => {
      if (!ops.length) return;
      await call('rando.write', { ops });
      ops = [];
      bytes = 0;
      onProgress({ phase: 'write', ms: Date.now() - t0, done, total });
    };
    for (const s of output.segments) {
      if (!s.data) {
        ops.push({ dst: s.dst, src: s.src, len: s.len });
        continue;
      }
      for (let o = 0; o < s.data.length; o += CHUNK) {
        const part = s.data.subarray(o, Math.min(s.data.length, o + CHUNK));
        ops.push({ dst: s.dst + o, data: b64(part) });
        bytes += part.length;
        done += part.length;
        if (bytes >= CHUNK) await flush();
      }
    }
    await flush();
  } catch (e) {
    await call('rando.abort').catch(() => {});
    throw e;
  }
  onProgress({ phase: 'check', ms: Date.now() - t0 });
  const fin = await call('rando.end');
  if (!keep) await call('rom.delete', { id: outId }).catch(() => {});
  return { romId: outId, sha1: fin.sha1, crc: fin.crc, size: fin.size, settingsString: result.settingsString, warnings: result.warnings || [],
    data: result.data, log: result.log, check: result.check, ms: Date.now() - t0, msRandomize: result.ms };
}

/** The randomizer's export (types, evolutions, encounters) for the tracker: /api/runs/<id>/data/<slot> (lib/api.mjs). */
export const saveRunData = (runId, slot, data, log) => Promise.all([
  setJSON(`runs/${runId}/data-${slot}.json`, data),
  log ? setJSON(`runs/${runId}/log-${slot}.json`, { log }) : null,
]);

/** A randomized game as a ROM the app plays (not shown in the library): what romById() finds for the run. */
export async function registerRandomized(base, built, runId) {
  const entry = {
    id: built.romId, name: `${base.name.replace(/\.\w+$/, '')} (randomized)`, ext: base.ext, size: built.size, crc: built.crc, sha1: built.sha1,
    system: base.system, title: base.title, code: base.code, gameId: base.gameId, exact: !!base.exact,
    ...(base.label ? { label: base.label, hackId: base.hackId || null } : {}),
    randomized: true, baseId: base.id, runId, addedAt: Date.now(),
  };
  await saveRandomized([...state.randomized.filter((r) => r.id !== entry.id), entry]);
  return entry;
}

/** A run's randomized games go with it. */
export async function forgetRandomized(runId) {
  const mine = state.randomized.filter((r) => r.runId === runId);
  for (const r of mine) {
    await call('rom.delete', { id: r.id }).catch(() => {});
    forgetRomSprites(r.id);
  }
  if (mine.length) await saveRandomized(state.randomized.filter((r) => r.runId !== runId));
}

/** Typical time to randomize per generation on a phone (s) – for the progress bar only. */
export const EXPECTED_S = { 1: 3, 2: 3, 3: 8, 4: 8, 5: 20 };
