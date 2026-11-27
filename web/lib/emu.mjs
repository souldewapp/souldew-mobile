// The running game, as the page sees it: the same window.__emu the desktop's players offer (web/lib/nativeplayer.mjs)
// – read/write the game's RAM synchronously from a mirror, buttons, the stylus, speed, save states, frame steps – over
// the app shell's emulator (core/sdhost.c). The mirror is filled from /_n/ram: what changed since the last pull, copied
// between two frames by the emulation thread, never torn.
import { call, input, bytes, b64, inApp } from './native.mjs';

// libretro joypad bits (the desktop's BIT table)
export const BIT = { b: 0, y: 1, select: 2, start: 3, up: 4, down: 5, left: 6, right: 7, a: 8, x: 9, l: 10, r: 11 };

const st = { system: null, key: null, info: null, ram: [], ramReady: false, ready: false, paused: false, speed: 1, frame: 0, fps: 0, hostSpeed: 0, ended: true, sramSeq: 0, linked: false, args: null };
const inp = { ui: 0, pad: 0, test: 0, px: 0, py: 0, touch: false };
let sent = '';

// Shared World's A menu and rock-paper-scissors picker (lib/world.mjs): while one is open the pad drives it – the
// overlay takes keys (arrows, Enter, Escape), so the buttons become those; the game stands paused meanwhile
const MENU_KEYS = [[BIT.up, 'ArrowUp'], [BIT.down, 'ArrowDown'], [BIT.left, 'ArrowLeft'], [BIT.right, 'ArrowRight'], [BIT.a, 'Enter'], [BIT.b, 'Escape']];
let menuHeld = 0;
function sendInput() {
  const buttons = inp.ui | inp.pad | inp.test;
  const w = window.__world;
  if (w?.menuOpen?.()) {
    const down = buttons & ~menuHeld;
    menuHeld = buttons;
    for (const [bit, key] of MENU_KEYS) if (down & (1 << bit)) window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    return;
  }
  menuHeld = buttons;
  const sig = `${buttons},${inp.px},${inp.py},${inp.touch}`;
  if (sig === sent) return;
  sent = sig;
  input(buttons, inp.px, inp.py, inp.touch);
  w?.input?.(buttons); // (the overlay sees A pressed in front of a partner)
}

function applyRam(ab) {
  if (!ab || ab.byteLength < 4) return;
  const p = new Uint8Array(ab);
  const v = new DataView(ab);
  const n = v.getUint32(0, true);
  let o = 4;
  for (let i = 0; i < n && o + 8 <= p.length; i++) {
    const addr = v.getUint32(o, true);
    const len = v.getUint32(o + 4, true);
    o += 8;
    if (o + len > p.length) break;
    const r = st.ram.find((x) => addr >= x.addr && addr + len <= x.addr + x.b.length);
    if (r) r.b.set(p.subarray(o, o + len), addr - r.addr);
    o += len;
  }
  if (st.ram.length) st.ramReady = true;
}

let syncing = null;
/** Pulls what changed in the game's RAM into the mirror (all of it with `full`). */
export function syncRam(full = false) {
  if (st.ended) return Promise.resolve();
  if (syncing && !full) return syncing;
  const p = bytes(`/_n/ram${full ? '?full=1' : ''}`).then(applyRam).catch(() => {}).finally(() => {
    if (syncing === p) syncing = null;
  });
  syncing = p;
  return p;
}

const region = (addr, len) => st.ram.find((r) => addr >= r.addr && addr + len <= r.addr + r.b.length);
function read(addr, len) {
  if (!st.ramReady || !(len > 0)) return null;
  const r = region(addr, len);
  return r ? r.b.slice(addr - r.addr, addr - r.addr + len) : null;
}
function write(addr, data) {
  if (!st.ramReady || !ArrayBuffer.isView(data) || !data.length || data.length > 65536) return false;
  const r = region(addr, data.length);
  if (!r) return false;
  const b = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  r.b.set(b, addr - r.addr);
  call('emu.write', { addr: addr >>> 0, data: b64.from(b) }).catch(() => {});
  return true;
}

/**
 * A write the cheats can check (the desktop's fast player writeChecked + fresh): the bytes go into the mirror and to the
 * core, which takes them between two frames; resolves to whether the shell queued them.
 */
export function writeChecked(addr, data) {
  if (!st.ramReady || !ArrayBuffer.isView(data) || !data.length || data.length > 65536) return Promise.resolve(false);
  const r = region(addr, data.length);
  if (!r) return Promise.resolve(false);
  const b = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  r.b.set(b, addr - r.addr);
  return call('emu.write', { addr: addr >>> 0, data: b64.from(b) }).then((ok) => ok === true, () => false);
}
/** The core's whole RAM into the mirror, a couple of frames after a write – the read-back then sees what the game holds. */
export async function fresh() {
  if (st.ended) return false;
  if (st.paused) await call('emu.step', { n: 2 }).catch(() => null);
  else await new Promise((r) => setTimeout(r, 80));
  await syncRam(true);
  return true;
}

let statTimer = null;
const listeners = new Set();
export const onStats = (fn) => (listeners.add(fn), () => listeners.delete(fn));

/** Starts `romId` on its system's core; `key` names its battery save and save states. */
export async function start({ romId, system, key, paused = false, gbLook = 'dmg' }) {
  if (!inApp) throw new Error('The emulator runs in the app');
  const info = await call('emu.start', { romId, system, key, paused, gbLook });
  Object.assign(st, { system, key, info, ready: true, ended: false, paused, speed: 1, frame: 0, ramReady: false, sramSeq: 0, linked: false, args: { romId, system, key, gbLook } });
  st.ram = (info?.ram || []).filter((r) => r.ok && r.len > 0).map((r) => ({ addr: r.addr >>> 0, b: new Uint8Array(r.len) }));
  sent = '';
  inp.ui = inp.pad = inp.test = 0;
  inp.touch = false;
  await syncRam(true);
  clearInterval(statTimer);
  statTimer = setInterval(async () => {
    if (st.ended) return;
    const s = await call('emu.stats').catch(() => null);
    if (!s) return;
    st.fps = s.fps;
    st.hostSpeed = s.speed;
    st.frame = s.frame;
    st.sramSeq = s.sramSeq;
    listeners.forEach((fn) => fn({ ...s }));
  }, 1000);
  window.__emu.ready = true;
  return info;
}

export async function stop() {
  if (st.ended) return;
  st.ended = true;
  st.ready = false;
  window.__emu.ready = false;
  clearInterval(statTimer);
  await call('emu.stop').catch(() => {});
}

export const running = () => !st.ended;
export const key = () => st.key;
/** A link session shows its local seat (lib/link.mjs): picture, sound, RAM and buttons are the link host's. */
export const linked = () => st.linked;

/**
 * Into a link session (the desktop's attachLink): the RAM mirror keeps what it has – the link host's first RAM message
 * brings all of it – and the held buttons go to the link host from now on. Speed, pause, save states and cheats wait
 * for the session's end (the partners' copies of this console would differ).
 */
export function attachLink() {
  st.linked = true;
  st.paused = false;
  sent = '';
  sendInput();
  call('emu.speed', { value: 0 }).catch(() => {}); // (the game under the session stands still – the shell keeps the picture going)
  listeners.forEach((fn) => fn({ linked: true }));
}

/**
 * Out of a link session (the desktop's resumeSolo → its fast player started again): the game starts again from its
 * battery save – the session's last one, already on disk – and then from `state`, the console as the session left it.
 * Without a state it simply boots from the save. Same page, same picture (the shell keeps the last one until then).
 */
export async function resumeFromLink(state) {
  const a = st.args;
  st.linked = false;
  if (!a) return false;
  try {
    await start({ ...a, paused: true });
    let ok = !state;
    if (state) ok = (await call('emu.stateLoadData', { data: b64.from(state) }).catch(() => false)) === true;
    await syncRam(true);
    resume();
    listeners.forEach((fn) => fn({ linked: false }));
    return ok;
  } catch {
    return false;
  }
}
export const system = () => st.system;
export const info = () => st.info;

/** The on-screen buttons (a bit mask of BIT). */
export function setButtons(bits) {
  inp.ui = bits >>> 0;
  sendInput();
}
/** A connected controller (Gamepad API). */
export function setPad(bits) {
  inp.pad = bits >>> 0;
  sendInput();
}
/** The stylus on the DS touch screen: x, y over the bottom screen (0…1). */
export function touchBottom(x, y, down) {
  // the core's pointer covers both screens on top of each other: the bottom screen is the lower half
  inp.px = Math.round(Math.min(1, Math.max(0, x)) * 0xfffe - 0x7fff);
  inp.py = Math.round((0.5 + Math.min(1, Math.max(0, y)) * 0.5) * 0xfffe - 0x7fff);
  inp.touch = !!down;
  sendInput();
}

export function setSpeed(ratio) {
  if (st.linked) return; // (in a link session every console runs at the session's pace)
  st.speed = ratio === Infinity ? Infinity : Math.max(1, Number(ratio) || 1);
  if (!st.paused) call('emu.speed', { value: st.speed === Infinity ? 1000 : st.speed }).catch(() => {});
}
export function pause() {
  if (st.linked) return; // (the partners' games would stand still too – leave the link instead)
  st.paused = true;
  call('emu.speed', { value: 0 }).catch(() => {});
}
export function resume() {
  if (st.linked) return;
  st.paused = false;
  call('emu.speed', { value: st.speed === Infinity ? 1000 : st.speed }).catch(() => {});
}
export const speed = () => st.speed;
export const paused = () => st.paused;
export const stats = () => ({ fps: st.fps, speed: st.hostSpeed, frame: st.frame });

export const saveState = (slot) => (st.linked ? Promise.resolve({ ok: false, error: 'linked' }) : call('emu.stateSave', { key: st.key, slot }));
export const loadState = (slot) => (st.linked ? Promise.resolve({ ok: false, error: 'linked' }) : call('emu.stateLoad', { key: st.key, slot })).then(async (r) => {
  await syncRam(true);
  return r;
});
export const listStates = (key = st.key) => call('emu.stateList', { key });
export const flushSave = () => call('emu.flush').catch(() => {});
export const reset = () => call('emu.reset');
/** Where the game is drawn: [{ src: [x, y, w, h] in picture pixels, dst: [x, y, w, h] in CSS pixels }]. */
export const layout = (screens, extra = {}) => call('emu.layout', { screens, ...extra }).catch(() => {});

// ---- window.__emu: what the desktop's play view and the ROM test runner (test/page.mjs) use --------------------------------
window.__emu = {
  ready: false,
  native: true,
  system: () => st.system,
  locateRam: () => (st.ramReady ? { base: 0, size: st.ram.reduce((n, r) => n + r.b.length, 0) } : null),
  ramInfo: () => ({ base: st.ramReady ? 0 : -1, size: st.ram.reduce((n, r) => n + r.b.length, 0), tried: 0, system: st.system }),
  read,
  write,
  paused: () => st.paused,
  pause,
  resume,
  setSpeed,
  speed: () => st.speed,
  frames: () => st.frame,
  restart: () => reset(),
  hold(names = []) {
    inp.test = names.reduce((m, n) => (String(n).toLowerCase() in BIT ? m | (1 << BIT[String(n).toLowerCase()]) : m), 0);
    sendInput();
  },
  touch(x, y, down = true) {
    inp.px = Math.round(x * 0xfffe - 0x7fff);
    inp.py = Math.round(y * 0xfffe - 0x7fff);
    inp.touch = down;
    sendInput();
  },
  async step(n) {
    if (st.ended) return null;
    st.paused = true;
    const r = await call('emu.step', { n: Math.max(1, Math.min(100000, n | 0)) }).catch(() => null);
    if (!r) return null;
    st.frame = r.frame;
    await syncRam();
    return r.frame;
  },
  flush: () => Promise.resolve(),
  getState: () => Promise.resolve(null), // (states stay in the shell: saveState/loadState by slot)
  loadState: () => Promise.resolve(false),
  async screenshot() {
    const r = await call('emu.screenshot').catch(() => null);
    return r?.png ? b64.to(r.png) : null;
  },
  getSave: () => null,
  bootSave: () => 'loaded',
  setVolume: (v) => call('emu.volume', { value: v }).catch(() => {}),
};
