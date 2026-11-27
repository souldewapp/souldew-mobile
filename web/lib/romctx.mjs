// The running ROM's own data and the "where am I" reader – the non-UI half of the desktop's web/views/location.mjs:
// loadRomLocations() (here from the ROM data the page reads itself, lib/romdata.mjs), readHere(), nextHere() and the
// romXxxNow() accessors the live loop uses.
import { currentLang } from './i18n.mjs';
import { gen4data, setRomSpecies, setRomTypes } from './data.mjs';
import { readLocation, locationLabel, sameLocation, placeName } from '/shared/live/location.mjs';
import { setRomPlaces } from './run.mjs';
import { romDataFor } from './api.mjs';

let MAPS = null;
let LOC = null;
const load = () => {
  const j = (f) => fetch(`/shared/data/${f}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  load.p ||= Promise.all([j('maps.json'), j('locations_gen2_crystal.json'), j('locations_gen3.json'), j('locations_gen6.json'), j('locations_gen7.json')]).then(([maps, loc2, loc3, loc6, loc7]) => {
    MAPS = maps;
    LOC = { loc2, loc3, loc6, loc7 };
  });
  return load.p;
};
export const loadMaps = load;

const ROMLOC = { src: null, data: null, species: null, wram: null, own: null, pending: false, p: null };

/** Starts reading the ROM `romId`'s own data (cached per ROM); resolves when it's there. */
export function loadRomLocations(romId) {
  if (!romId || ROMLOC.src === romId) return ROMLOC.p || Promise.resolve();
  Object.assign(ROMLOC, { src: romId, data: null, species: null, wram: null, own: null, pending: true });
  setRomPlaces(null);
  setRomSpecies(null);
  setRomTypes(null);
  const p = romDataFor(romId)
    .catch((e) => {
      console.warn('rom data', e);
      return null;
    })
    .then((j) => {
      if (ROMLOC.src !== romId) return;
      Object.assign(ROMLOC, {
        data: j?.data || null, species: j?.species || null, wram: j?.wram || null, pending: false,
        own: { items: j?.items || null, moves: j?.moves || null, types: j?.types || null, caps: j?.caps || null, capsWhy: j?.capsWhy || null, header: j?.header || null, vanilla: j ? j.vanilla !== false : null },
      });
      setRomPlaces(ROMLOC.data);
      setRomSpecies(ROMLOC.species);
      setRomTypes(j?.types || null);
    });
  ROMLOC.p = p;
  return p;
}

export function resetRomData() {
  Object.assign(ROMLOC, { src: null, data: null, species: null, wram: null, own: null, pending: false, p: null });
  setRomTypes(null);
  setRomSpecies(null);
}

export const romSpeciesNow = () => ROMLOC.species;
export const romOwnNow = () => ROMLOC.own;
export const romDataNow = () => (ROMLOC.own ? { ...ROMLOC.own, data: ROMLOC.data, species: ROMLOC.species } : null);
export const romWramNow = () => ROMLOC.wram;
export const romMaps3Now = () => ROMLOC.data?.maps3 || null;
export const romDataReady = () => !ROMLOC.pending;

/** { gen, id, name } of where the player is, or null (cheap: a few bytes). */
export function readHere(entry, read, state = null) {
  if (!MAPS) {
    load();
    return null;
  }
  const rom = ROMLOC.data;
  const r = readLocation(MAPS, entry, read, { rom, state });
  if (!r) return null;
  const lang = currentLang();
  const table = locationLabel(r.gen, r.id, { maps: MAPS, ...LOC, gen4: gen4data() }, lang === 'de' ? 'de' : 'en');
  const name = placeName(r, { rom, table, lang });
  return name ? { gen: r.gen, id: r.id, name } : null;
}

export const nextHere = (prev, next) => (sameLocation(prev, next) && prev?.name === next?.name ? prev : next);
