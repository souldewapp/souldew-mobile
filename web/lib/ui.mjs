// Small shared UI pieces: the app context, run documents, sprites, HP colours, sheets and toasts.
import { html, useState, useEffect, useContext, createContext, useRef } from '/vendor/htm-preact.mjs';
import { RunDoc } from './doc.mjs';
import { RunData, speciesName, gameById } from './data.mjs';
import { state, subscribe } from './store.mjs';
import { initRules, setupHostRules } from './hostrules.mjs';
import { settleLives, revealHeld, slotsOf, HELD_PREFIX } from './run.mjs';
import { call } from './native.mjs';
import { t } from './i18n.mjs';
import { spriteNow, spriteFor, preferSpriteRom } from './romsprites.mjs';
import { useModal } from './chrome.mjs';

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

/** Re-renders when the library, runs or settings change. */
export function useStore() {
  const [, set] = useState(0);
  useEffect(() => subscribe(() => set((n) => n + 1)), []);
  return state;
}

// ---- run documents: loaded once per run, shared by every view -----------------------------------------------------------
const docs = new Map();
const loaded = {};
export function loadDoc(runId) {
  if (!docs.has(runId)) docs.set(runId, new RunDoc(runId).load().then((d) => {
    loaded[runId] = d;
    try {
      setupRun(d, runId);
    } catch (e) {
      console.warn('run setup', e);
    }
    return d;
  }));
  return docs.get(runId);
}

/**
 * What the desktop's app.mjs does once a run's document is open (souldew 3.0): the rules the run was made with, the
 * host's signed rules of a SoulLink (lib/hostrules.mjs – the guard that drops anybody else's change, and on the host's
 * phone the signature), the lives rule settled for deaths that came over the link (a partner on an older version, two
 * deaths made offline), and partners' deaths held for their game to show that their app never revealed (it closed).
 */
function setupRun(doc, runId) {
  const manifest = () => state.runs.find((r) => r.id === runId) || null;
  const m = manifest();
  if (!m) return;
  const me = slotsOf(m).includes(m.me) ? m.me : 'p1';
  initRules(doc, m);
  setupHostRules(doc, m, { me, reload: () => {} });
  queueMicrotask(() => settleLives(doc, manifest() || m));
  doc.subscribe((keys) => {
    if (keys.some((k) => k.startsWith('pair:') || k.startsWith('extra:'))) queueMicrotask(() => settleLives(doc, manifest() || m));
  });
  const sweep = () => {
    const cur = manifest() || m;
    for (const s of slotsOf(cur)) {
      if (s === me || !Object.keys(doc.scan(`${HELD_PREFIX}${s}:`)).length) continue;
      revealHeld(doc, cur, s, { olderThan: 120000 });
    }
  };
  setInterval(sweep, 30000);
}
export function forgetDoc(runId) {
  docs.delete(runId);
  delete loaded[runId];
}
/** The run documents loaded so far (trophies read these – newer than the store for a moment after a change). */
export const loadedDocs = () => loaded;
/** The run's document (null while it loads); re-renders on every change in it. */
export function useDoc(runId) {
  const [doc, setDoc] = useState(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!runId) return undefined;
    let off = null;
    let alive = true;
    loadDoc(runId).then((d) => {
      if (!alive) return;
      setDoc(d);
      off = d.subscribe(() => tick((n) => n + 1));
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [runId]);
  return doc;
}
const rds = new Map();
/** The run's game data (generation, types, families – web/lib/data.mjs RunData). */
export function useRunData(manifest) {
  const [rd, setRd] = useState(null);
  preferSpriteRom(manifest?.romId); // (the run's own game draws its Pokémon)
  useEffect(() => {
    if (!manifest) return;
    if (!rds.has(manifest.id)) rds.set(manifest.id, new RunData().load(manifest));
    rds.get(manifest.id).then(setRd);
  }, [manifest?.id]);
  return rd;
}

// ---- sprites: from the player's own ROMs (lib/romsprites.mjs) – the app ships and downloads no Pokémon pictures ----------
export const short = (species) => (speciesName(species) || '???').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 3).toUpperCase();

/**
 * Where a sprite's visible pixels sit in its (padded) square: their centre as a fraction of the picture – the games'
 * sprites stand on the bottom of their canvas and lean to one side, so the square's middle isn't the Pokémon's.
 */
const spriteCentres = new Map();
function spriteCentre(img) {
  const key = img.currentSrc || img.src;
  if (spriteCentres.has(key)) return spriteCentres.get(key);
  let out = null;
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, w, h).data;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] < 16) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (x1 >= 0) out = { cx: (x0 + x1 + 1) / 2 / w, cy: (y0 + y1 + 1) / 2 / h };
  } catch {
    // (a picture the canvas may not read: drawn as it is)
  }
  spriteCentres.set(key, out);
  return out;
}

/** `center`: the visible Pokémon in the middle of the box (same scale for every sprite – only moved, never zoomed). */
export function Spr({ species, gen, size = 38, dead = false, plain = false, ring = false, cls = '', center = false }) {
  const [failed, setFailed] = useState(false);
  const [shift, setShift] = useState(null);
  const id = species && species < 10000 ? species : 0;
  const known = id ? spriteNow(id, gen) : null;
  const [found, setFound] = useState(null);
  const src = known !== undefined ? known : found?.id === id ? found.url : null;
  useEffect(() => {
    if (!id || known !== undefined) return;
    let live = true;
    spriteFor(id, gen).then((url) => live && setFound({ id, url }));
    return () => {
      live = false;
    };
  }, [id, gen, known]);
  useEffect(() => {
    setFailed(false);
    setShift(null);
  }, [src]);
  const img = useRef(null);
  const measure = (el) => {
    if (!center || !el?.complete || !el.naturalWidth) return;
    const c = spriteCentre(el);
    setShift(c ? `transform: translate(${((0.5 - c.cx) * 100).toFixed(2)}%, ${((0.5 - c.cy) * 100).toFixed(2)}%)` : 'transform: none');
  };
  // (a picture from the cache can be complete before the load listener is there)
  useEffect(() => measure(img.current), [src, failed]);
  const onLoad = (e) => measure(e.currentTarget);
  return html`<div class=${`spr ${dead ? 'dead' : ''} ${plain ? 'plain' : ''} ${ring ? 'ring' : ''} ${cls}`} style=${`width:${size}px;height:${size}px;font-size:${size > 40 ? 10 : 9.5}px`}>
    ${src && !failed ? html`<img ref=${img} src=${src} alt="" draggable="false" style=${shift || (center ? 'visibility:hidden' : '')} onLoad=${onLoad} onError=${() => setFailed(true)} />` : species && (known === null || found?.id === id) ? short(species) : ''}
  </div>`;
}

export const hpPct = (hp, max) => (max > 0 ? Math.max(0, Math.min(100, Math.round((hp / max) * 100))) : 0);
export const hpColor = (p) => (p > 50 ? 'var(--hp-ok)' : p > 20 ? 'var(--hp-mid)' : 'var(--cir)');
export const hpColorLcd = (p) => (p > 50 ? 'var(--tri)' : p > 20 ? 'var(--warn)' : 'var(--cir)');

/** Short status label of a mon's status byte (sleep, poison …) in the current language, '' when fine. */
export function statusLabel(s) {
  if (!s) return '';
  if (s & 0x07) return t('m.st.slp', 'SLP');
  if (s & 0x80) return t('m.st.tox', 'TOX');
  if (s & 0x08) return t('m.st.psn', 'PSN');
  if (s & 0x10) return t('m.st.brn', 'BRN');
  if (s & 0x20) return t('m.st.frz', 'FRZ');
  if (s & 0x40) return t('m.st.par', 'PAR');
  return '';
}

export const SYS_LABEL = { gb: 'GB', gbc: 'GBC', gba: 'GBA', nds: 'DS' };
const DE_SHORT = { Rote: 'Rot', Blaue: 'Blau', Gelbe: 'Gelb', Goldene: 'Gold', Silberne: 'Silber', Schwarze: 'Schwarz', Weiße: 'Weiß' };
/** The game's short name as the design shows it: "Smaragd", "Platin", "Schwarz 2" – "Emerald", "Black 2". */
export function gameName(rom) {
  if (rom?.label) return rom.label;
  const g = rom?.gameId ? gameById(rom.gameId) : null;
  if (!g) return rom?.title || rom?.name || '';
  const de = document.documentElement.lang === 'de' && g.titleDe;
  let s = (de ? g.titleDe : g.title).replace(/^Pokémon\s+/i, '');
  s = s.replace(/[-\s](Edition|Version)\b/i, '').replace(/^(\S+)\s+Version\b/i, '$1').trim();
  if (de) s = s.replace(/^(\S+)/, (m) => DE_SHORT[m] || m);
  return s.replace(/\s+/g, ' ');
}

// ---- sheets & dialogs ----------------------------------------------------------------------------------------------------
export function Sheet({ onClose, children, title }) {
  useModal();
  return html`<div class="scrim" onClick=${onClose}></div>
    <div class="sheet" role="dialog" aria-modal="true">
      <div class="grabber"></div>
      ${title && html`<div class="sheet-title">${title}</div>`}
      ${children}
    </div>`;
}
export function Dialog({ onClose, children }) {
  useModal();
  return html`<div class="scrim" onClick=${onClose}></div><div class="dialog" role="alertdialog" aria-modal="true">${children}</div>`;
}

export function haptic(kind = 'light') {
  if (state.settings.haptics === false) return;
  call('haptic', { kind }).catch(() => {});
}

/** A toast that goes away by itself. */
let toastFn = null;
export function toast(text, { bad = false, ms = 2600 } = {}) {
  toastFn?.({ text, bad, ms, id: Math.random() });
}
export function Toasts() {
  const [cur, setCur] = useState(null);
  const timer = useRef(null);
  useEffect(() => {
    toastFn = (x) => {
      setCur(x);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCur(null), x.ms);
    };
    return () => (toastFn = null);
  }, []);
  if (!cur) return null;
  return html`<div class=${`toast ${cur.bad ? 'bad' : ''}`} role="status" onClick=${() => setCur(null)}>${cur.text}</div>`;
}

export function ago(ts) {
  if (!ts) return '';
  const lang = document.documentElement.lang || 'en';
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto', style: 'short' });
  const s = Math.round((ts - Date.now()) / 1000);
  if (Math.abs(s) < 60) return t('m.justNow', 'just now');
  const m = Math.round(s / 60);
  if (Math.abs(m) < 60) return rtf.format(m, 'minute');
  const h = Math.round(m / 60);
  if (Math.abs(h) < 24) return rtf.format(h, 'hour');
  return rtf.format(Math.round(h / 24), 'day');
}
