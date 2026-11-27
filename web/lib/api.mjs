// The desktop app talks to its local server (/api/…); on mobile there is none – this module answers the few calls the
// reused desktop modules make (web/lib/doc.mjs, data.mjs, the ROM test runner) from the app's own storage, and puts a
// shim in front of fetch() so `fetch('/api/…')` lands here too. Same exports as the desktop's api.mjs.
import { getJSON, setJSON, romById, runById, updateRun, saveSettings, state as store } from './store.mjs';
import { signRules } from './hostkey.mjs';
import { isHostKey } from '/shared/hostrules.mjs';
import { ALL_SLOTS } from '/shared/slots.mjs';
import { bytes, call, b64, platform } from './native.mjs';
import { romData, ROMDATA_VERSION } from './romdata.mjs';

class ApiError extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
}

const romDataCache = new Map();
/** The ROM's own data (lib/romdata.mjs), read once per ROM and kept in the store. */
export function romDataFor(romId) {
  if (romDataCache.has(romId)) return romDataCache.get(romId);
  const p = (async () => {
    const key = `romdata/${romId}.json`;
    const cached = await getJSON(key, null);
    if (cached?.v === ROMDATA_VERSION) return cached;
    const rom = romById(romId);
    if (!rom) return null;
    const ab = await bytes(`/_n/rom?id=${encodeURIComponent(romId)}`);
    if (!ab) return null;
    const t0 = performance.now();
    const res = await romData(new Uint8Array(ab), rom.crc);
    res.ms = Math.round(performance.now() - t0);
    await setJSON(key, res).catch(() => {});
    return res;
  })();
  romDataCache.set(romId, p);
  p.catch(() => romDataCache.delete(romId));
  return p;
}

async function route(method, url, body) {
  const u = new URL(url, location.origin);
  const p = u.pathname;
  let m;
  if ((m = /^\/api\/runs\/([\w-]+)\/doc$/.exec(p))) {
    if (method === 'GET') return getJSON(`runs/${m[1]}/doc.json`, null);
    if (method === 'PUT') {
      await setJSON(`runs/${m[1]}/doc.json`, body);
      return { ok: true };
    }
  }
  if ((m = /^\/api\/runs\/([\w-]+)\/data\/(p\d)$/.exec(p))) {
    // the randomizer's export for this player (lib/rando.mjs saveRunData) – types, evolutions, encounters
    const d = await getJSON(`runs/${m[1]}/data-${m[2]}.json`, null);
    if (!d) throw new ApiError(404, 'no randomizer data');
    return d;
  }
  if ((m = /^\/api\/runs\/([\w-]+)\/rules$/.exec(p)) && method === 'POST') {
    // the host's rules, signed with the run's key (lib/hostkey.mjs – the desktop's server/lib/hostkey.mjs signRules)
    const run = runById(m[1]);
    if (!run) throw new ApiError(404, 'no such run');
    const copy = { ...run };
    const rules = await signRules(copy, body?.rules || {}, { after: body?.after, mySlot: body?.me || run.me });
    await updateRun(run.id, { rules, ...(copy.hostKey ? { hostKey: copy.hostKey, host: copy.host } : {}) });
    return { rules, hostKey: copy.hostKey || null, host: copy.host || 'p1' };
  }
  if ((m = /^\/api\/runs\/([\w-]+)\/meta$/.exec(p)) && method === 'POST') {
    // what the desktop keeps in a run's manifest: the host key learnt from the host's announcement, the solo rules
    const run = runById(m[1]);
    if (!run) throw new ApiError(404, 'no such run');
    const patch = {};
    if (isHostKey(body?.hostKey) && !run.hostKey) Object.assign(patch, { hostKey: body.hostKey, host: ALL_SLOTS.includes(body.host) ? body.host : 'p1' });
    if (body?.rules && typeof body.rules === 'object') patch.rules = body.rules;
    if (Object.keys(patch).length) await updateRun(run.id, patch);
    return { ok: true };
  }
  if (p === '/api/catalog') return fetch('/shared/data/catalog.json').then((r) => r.json());
  if (p === '/api/rom/locations') {
    // the ROM test runner (test/page.mjs) passes the ROM's id as src
    const src = u.searchParams.get('src') || '';
    return romDataFor(src.replace(/^rom:/, ''));
  }
  if (p === '/api/status') return { config: configView() };
  if (p === '/api/config' && method === 'POST') {
    // what the desktop keeps in config.json for the synced modules: "Your handheld", favourites (lib/handheld, lib/favourites)
    const patch = {};
    for (const k of ['handheld', 'favourites']) if (body && k in body) patch[k] = body[k];
    if (Object.keys(patch).length) await saveSettings(patch);
    return { config: configView() };
  }
  // souldew+ (the desktop's server/lib/pluspack.mjs – on the phone ios/Sources/Plus.swift): the encrypted pack cache
  if (p.startsWith('/api/plus/')) return plusRoute(method, p, u, body);
  throw new ApiError(404, `${method} ${p}: not on mobile`);
}

/** The settings the synced desktop modules read as their config (/api/status › config). */
const configView = () => {
  const s = store.settings || {};
  return { handheld: s.handheld || null, favourites: s.favourites || null, launchAnimation: s.launchAnimation, launchPace: s.launchPace, launchClear: s.launchClear, skin: s.skin || null };
};

async function plusRoute(method, p, u, body) {
  if (platform !== 'ios') throw new ApiError(404, 'souldew+ is on the iPhone app only so far');
  if (p === '/api/plus/pack/meta' && method === 'GET') return call('plus.meta');
  if (p === '/api/plus/pack/meta' && method === 'POST') return call('plus.touch', body || {});
  if (p === '/api/plus/pack/fetch' && method === 'POST') return call('plus.fetch', body || {}).catch((e) => Promise.reject(Object.assign(new ApiError(e.message === 'plusSignature' ? 400 : 502, e.message), { code: e.message })));
  if (p === '/api/plus/pack' && method === 'DELETE') return call('plus.wipe');
  if (p === '/api/plus/pack/file' && method === 'GET') {
    const ab = await bytes(`/_n/plus/file?path=${encodeURIComponent(u.searchParams.get('path') || '')}`);
    if (!ab) throw new ApiError(404, 'No such souldew+ file');
    return new Uint8Array(ab);
  }
  if (p === '/api/plus/fetch' && method === 'POST') return b64.to((await call('plus.fetchOne', { url: body?.url || '' })).b64);
  if (p === '/api/plus/dev/key') return call('plus.devKey').catch(() => Promise.reject(new ApiError(404, 'No dev key')));
  // the public preview pictures of souldew+ items aren't shown on the phone (nothing to buy here)
  if (p === '/api/plus/previews') throw new ApiError(404, 'no previews on the phone');
  throw new ApiError(404, `${method} ${p}: not on mobile`);
}

export const api = {
  get: (url) => route('GET', url),
  post: (url, body = {}) => route('POST', url, body),
  put: (url, body) => route('PUT', url, body),
  del: (url) => route('DELETE', url),
};

export function events() {
  return () => {};
}

// fetch('/api/…') from the reused modules → route()
const realFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input?.url || '';
  if (url.startsWith('/api/') || url.startsWith(`${location.origin}/api/`)) {
    try {
      const body = init.body ? JSON.parse(init.body) : undefined;
      const v = await route((init.method || 'GET').toUpperCase(), url, body);
      // bytes (a souldew+ envelope) as bytes, everything else as JSON
      if (v instanceof Uint8Array) return new Response(v, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
      return new Response(JSON.stringify(v ?? null), { status: 200, headers: { 'content-type': 'application/json' } });
    } catch (e) {
      return new Response(JSON.stringify({ error: e.message, ...(e.code ? { code: e.code } : {}) }), { status: e.status || 500, headers: { 'content-type': 'application/json' } });
    }
  }
  return realFetch(input, init);
};

export { call };
