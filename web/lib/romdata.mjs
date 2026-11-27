// What the app reads from a ROM file once (place names, species, types, level caps, a Game Boy hack's moved RAM
// variables) – the desktop server's romData() (server/lib/romloc.mjs), here in the page: the same shared/live readers
// over the ROM's bytes. A DS ROM arrives without its big files (the shell's sd_nds_slim), the CRC32 comes from the
// shell (it saw the whole file). The result is kept per ROM, so a game is read only the first time it's started.
import { romLocations, gen3MapTable } from '/shared/live/romloc.mjs';
import { romSpecies, gen3ItemNames, gen3MoveNames, gen3MoveMap } from '/shared/live/romspecies.mjs';
import { romTypes } from '/shared/live/romtypes.mjs';
import { romCaps } from '/shared/live/romcaps.mjs';
import { gbWramShift } from '/shared/live/romwram.mjs';
import { findEntry } from '/shared/live/parse.mjs';
import { identifyRom } from '/shared/romid.mjs';

// bump when the result's shape changes (the desktop's romloc VERSION is 15)
export const ROMDATA_VERSION = 15;

let tables = null;
async function opts() {
  if (tables) return tables;
  const j = (f) => fetch(`/shared/data/${f}`).then((r) => r.json());
  const [catalog, gen3IndexRaw, api, gen3Charset, gen4, addresses, maps] = await Promise.all(
    ['catalog.json', 'gen3_index_to_dex.json', 'pokeapi.json', 'charset_gen3.json', 'gen4.json', 'addresses.json', 'maps.json'].map(j));
  const retail = new Set();
  for (const g of catalog.games || []) for (const c of g.crc32 || []) retail.add(String(c).toUpperCase());
  const gen3Index = [];
  for (const [k, v] of Object.entries(gen3IndexRaw.map || {})) gen3Index[Number(k)] = v;
  const baseTypes = (id, gen) => {
    const past = api.typesGen?.[id];
    const k = past ? Object.keys(past).map(Number).sort((a, b) => a - b).find((x) => x >= gen) : undefined;
    return k !== undefined ? past[k] : api.types?.[id] || [];
  };
  tables = {
    gen3Charset, gen4Chars: gen4.chars, retail, gen3Index, dexNames: api.names?.en || [],
    dexNamesOther: ['de', 'fr', 'es', 'it'].map((l) => api.names?.[l]).filter(Boolean), addresses, maps, baseTypes,
    moveNames: ['en', 'de', 'fr', 'es', 'it'].map((l) => api.moves?.[l]).filter(Boolean),
  };
  return tables;
}

function ownTables3(u8, o) {
  const items = gen3ItemNames(u8, o.gen3Charset);
  const mn = gen3MoveNames(u8, o.gen3Charset, o.moveNames.map((l) => l[1]).filter(Boolean));
  const m = mn ? gen3MoveMap(mn.names, o.moveNames) : null;
  return { items: items ? { names: items.names } : null, moves: m && m.moved >= 10 ? { map: m.map } : null };
}

function gbShift(u8, o) {
  const h = identifyRom(u8.subarray(0, 0x200));
  if (!h || (h.system !== 'gb' && h.system !== 'gbc')) return null;
  const entry = findEntry(o.addresses, { platform: h.system, code: h.code, title: h.title });
  return entry ? gbWramShift(u8, entry, o.maps.games?.[entry.id]) : null;
}

/** romData() of server/lib/romloc.mjs for `u8` (the ROM, a DS ROM slimmed) with its real CRC32 (hex, upper case). */
export async function romData(u8, crc) {
  const o = await opts();
  const vanilla = !!crc && o.retail.has(String(crc).toUpperCase());
  const safe = (f, d = null) => {
    try {
      return f();
    } catch (e) {
      console.warn('romdata', e);
      return d;
    }
  };
  const data = safe(() => romLocations(u8, o));
  if (data) data.vanilla = vanilla;
  const species = safe(() => romSpecies(u8, o));
  if (data && species?.engine === 'expanded') data.maps3 = safe(() => gen3MapTable(u8));
  const own = species?.engine === 'expanded' ? safe(() => ownTables3(u8, o), { items: null, moves: null }) : { items: null, moves: null };
  const types = safe(() => romTypes(u8, { gen3Charset: o.gen3Charset, speciesMap: species?.map ? species : null, vanillaIndex: o.gen3Index, baseTypes: o.baseTypes, moveMap: own.moves?.map || null }));
  const c = safe(() => romCaps(u8, { gen3Charset: o.gen3Charset, gen4Chars: o.gen4Chars }), {});
  const caps = c?.caps ? { caps: c.caps, leaders: c.leaders, final: c.final, badgeFlags: c.badgeFlags ?? null } : null;
  const h = identifyRom(u8.subarray(0, 0x200));
  const header = h?.system ? { system: h.system, code: h.code || '', title: h.title || '' } : null;
  return { v: ROMDATA_VERSION, data, species, wram: vanilla ? null : safe(() => gbShift(u8, o)), types, caps, capsWhy: caps ? null : c?.why || null, ...own, header, vanilla };
}
