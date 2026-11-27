// What the app keeps: the ROM library, the runs (their manifests), the runs' randomized games and the settings – JSON in the shell's data folder
// (store.get/set: one file per key). Run documents (the tracker data) are kept by RunDoc through lib/api.mjs.
import { call } from './native.mjs';

export async function getJSON(key, fallback = null) {
  try {
    const s = await call('store.get', { key });
    return s ? JSON.parse(s) : fallback;
  } catch {
    return fallback;
  }
}
export const setJSON = (key, value) => call('store.set', { key, value: JSON.stringify(value) });
export const delKey = (key) => call('store.del', { key });

// ---- a tiny observable state ------------------------------------------------------------------------------------------
const listeners = new Set();
export const state = { library: { roms: [] }, randomized: [], runs: [], settings: {}, ready: false };
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const changed = () => listeners.forEach((fn) => fn(state));

export const DEFAULT_SETTINGS = { trainer: '', sound: true, volume: 0.8, haptics: true, lang: null, buttonOpacity: 1, turbo: 2 };

export async function loadAll() {
  const [library, runs, settings, randomized] = await Promise.all([getJSON('library.json', { roms: [] }), getJSON('runs.json', []), getJSON('settings.json', {}), getJSON('randomized.json', [])]);
  state.library = library?.roms ? library : { roms: [] };
  state.randomized = Array.isArray(randomized) ? randomized : [];
  state.runs = Array.isArray(runs) ? runs : [];
  state.settings = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  state.ready = true;
  changed();
}

export async function saveLibrary(library) {
  state.library = library;
  changed();
  await setJSON('library.json', library);
}
export async function saveRuns(runs) {
  state.runs = runs;
  changed();
  await setJSON('runs.json', runs);
}
export async function saveSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  changed();
  await setJSON('settings.json', state.settings);
}
/** The randomized games of runs (lib/rando.mjs): ROMs the app plays that the library doesn't list. */
export async function saveRandomized(list) {
  state.randomized = list;
  changed();
  await setJSON('randomized.json', list);
}
export const romById = (id) => state.library.roms.find((r) => r.id === id) || state.randomized.find((r) => r.id === id) || null;
export const runById = (id) => state.runs.find((r) => r.id === id) || null;
export async function updateRun(id, patch) {
  const runs = state.runs.map((r) => (r.id === id ? { ...r, ...patch } : r));
  await saveRuns(runs);
  return runs.find((r) => r.id === id);
}
