// The Pokémon pictures the app shows (lib/ui.mjs Spr), taken from the player's own ROMs – nothing is downloaded and
// the app ships no Pokémon graphics. lib/spritedec.mjs decodes them; this keeps them per ROM (memory, and the store
// for the next start: romsprites/<rom id>.json) and picks the ROM: the open run's game first, then the other games in
// the library that have the Pokémon (a partner's Pokémon from a later generation comes from a later game, if there is
// one). A Pokémon none of the player's games has: no picture – the caller shows its placeholder.
import { romSprites } from './spritedec.mjs';
import { bytes } from './native.mjs';
import { state, romById, getJSON, setJSON, delKey } from './store.mjs';
import { gameById } from './data.mjs';
import { findEntry } from '/shared/live/parse.mjs';
import { romOffset } from '/shared/worldgb.mjs';

const VERSION = 2; // (2: the margin around Game Boy and GBA pictures)
const MAX = [0, 151, 251, 386, 493, 649];

const caches = new Map(); // rom id → { s: { [dex]: data URL | 0 }, ready: Promise, timer }
const sources = new Map(); // rom id → { p: Promise<source | null>, idle }
const pending = new Map(); // `${rom}:${dex}` → Promise<url | null>
let preferred = null;

/** The ROM of the run on screen: its pictures come first. */
export function preferSpriteRom(romId) {
  if (romId) preferred = romId;
}

/** The generation of a library ROM, from the catalog (a hack: its base game's), else from its system. */
function romGen(rom) {
  const g = gameById(rom.gameId) || gameById(rom.baseId);
  if (g?.generation) return g.generation;
  if (rom.system === 'nds') return /^IR/.test(rom.code || '') ? 5 : 4;
  return { gb: 1, gbc: 2, gba: 3 }[rom.system] || 0;
}

/** The ROMs to take `dex` from, best first. */
function candidates(dex, gen) {
  const all = [...(state.library?.roms || []), ...(state.randomized || [])];
  const seen = new Set();
  const out = [];
  const add = (r) => {
    if (!r || seen.has(r.id)) return;
    seen.add(r.id);
    const g = romGen(r);
    if (g && dex <= MAX[g]) out.push({ id: r.id, g });
  };
  add(preferred && romById(preferred));
  const rest = all.filter((r) => r.id !== preferred).map((r) => ({ r, g: romGen(r) })).filter((x) => x.g);
  rest.sort((a, b) => Math.abs(a.g - gen) - Math.abs(b.g - gen) || b.g - a.g);
  for (const { r } of rest) add(r);
  return out;
}

function cacheOf(id) {
  let c = caches.get(id);
  if (!c) {
    c = { s: {}, timer: 0 };
    c.ready = getJSON(`romsprites/${id}.json`, null).then((j) => {
      if (j?.v === VERSION && j.s) c.s = { ...j.s, ...c.s };
    });
    caches.set(id, c);
  }
  return c;
}
const loaded = new Set();
function save(id, c) {
  clearTimeout(c.timer);
  c.timer = setTimeout(() => {
    setJSON(`romsprites/${id}.json`, { v: VERSION, s: c.s }).catch(() => {});
  }, 1500);
}

/** The decoder of a ROM (the bytes are let go after a minute without use; the pictures stay cached). */
function sourceOf(id) {
  let s = sources.get(id);
  if (!s) {
    const rom = romById(id);
    s = { p: rom ? open(rom).catch((e) => (console.warn('romsprites', e), null)) : Promise.resolve(null), idle: 0 };
    sources.set(id, s);
  }
  clearTimeout(s.idle);
  s.idle = setTimeout(() => sources.delete(id), 60000);
  return s.p;
}

let tables = null;
const json = (f) => fetch(`/shared/data/${f}`).then((r) => r.json());
async function open(rom) {
  const id = encodeURIComponent(rom.id);
  if (rom.system === 'nds') {
    const read = async (off, len) => new Uint8Array(await bytes(`/_n/romrange?id=${id}&off=${off}&len=${len}`));
    return romSprites({ system: 'nds', read });
  }
  tables ||= Promise.all([json('gen1_index_to_dex.json'), json('gen3_index_to_dex.json')]).then(([g1, g3]) => ({ gen1: g1.map, gen3: g3.map }));
  const [t, buf] = await Promise.all([tables, bytes(`/_n/rom?id=${id}`)]);
  let palettes2 = 0;
  if (rom.system === 'gb' || rom.system === 'gbc') {
    const entry = findEntry(await json('addresses.json'), { platform: rom.system, code: rom.code, title: rom.title });
    palettes2 = Math.max(0, romOffset(entry?.world?.rom?.pokemonPalettes ?? -1));
  }
  return romSprites({ system: rom.system, rom: new Uint8Array(buf), tables: t, palettes2 });
}

// The sprite boxes (lib/ui.mjs Spr, styles.css .spr img) draw a picture at 130 %, cutting the margin the DS games leave
// around their Pokémon. The Game Boy and GBA pictures fill their canvas to the edge: they get that margin here, so
// nothing of them is cut (56 → 72, 64 → 80; the Pokémon stays where the game puts it, standing on the bottom).
const PAD = { 56: 72, 64: 80 };
function toUrl(p) {
  const size = PAD[p.w] && p.w === p.h ? PAD[p.w] : p.w;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  c.getContext('2d').putImageData(new ImageData(p.px, p.w, p.h), (size - p.w) >> 1, (size - p.h) >> 1);
  return c.toDataURL('image/png');
}

/** The picture of `dex` from the ROM `id`: a data URL, or null when that game has none. */
function fromRom(id, dex) {
  const key = `${id}:${dex}`;
  if (pending.has(key)) return pending.get(key);
  const p = (async () => {
    const c = cacheOf(id);
    await c.ready;
    loaded.add(id);
    if (dex in c.s) return c.s[dex] || null;
    const src = await sourceOf(id);
    if (!src) return null; // (the game can't be read now – not remembered, the next start tries again)
    let url = 0;
    try {
      const px = dex <= src.max ? await src.sprite(dex) : null;
      if (px) url = toUrl(px);
    } catch (e) {
      console.warn('romsprites', dex, e);
      return null;
    }
    c.s[dex] = url;
    save(id, c);
    return url || null;
  })().finally(() => pending.delete(key));
  pending.set(key, p);
  return p;
}

/**
 * The picture of `dex` if it is known right now: a data URL, null (none of the games has one), or undefined (not
 * looked at yet – ask `spriteFor`).
 */
export function spriteNow(dex, gen = 4) {
  if (!(dex >= 1 && dex <= MAX[5])) return null;
  for (const { id } of candidates(dex, gen)) {
    if (!loaded.has(id)) return undefined;
    const v = caches.get(id)?.s[dex];
    if (v === undefined) return undefined;
    if (v) return v;
  }
  return null;
}

/** The picture of `dex` from the best of the player's games that has it, or null. */
export async function spriteFor(dex, gen = 4) {
  if (!(dex >= 1 && dex <= MAX[5])) return null;
  for (const { id } of candidates(dex, gen)) {
    const url = await fromRom(id, dex);
    if (url) return url;
  }
  return null;
}

/** A ROM left the library: its pictures go too. */
export function forgetRomSprites(romId) {
  const c = caches.get(romId);
  if (c) clearTimeout(c.timer);
  caches.delete(romId);
  sources.delete(romId);
  loaded.delete(romId);
  if (preferred === romId) preferred = null;
  delKey(`romsprites/${romId}.json`).catch(() => {});
}
