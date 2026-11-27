// Shared World on the phone (desktop docs/MULTIPLAYER.md › 9): the partners walking in your game – their sprite from
// this phone's ROM, the name tag, the Pokémon following each player, the A menu (Trade / Battle / Wave / emotes /
// rock-paper-scissors), the "in a battle" sign – and your own position to them, so the desktop players see you too.
// The desktop's overlay (lib/worldoverlay.mjs, lib/worldds.mjs) and its play-view half (lib/sharedworld.mjs) run
// unchanged; this module is their host – what the desktop's player page gives them:
//  - the picture: while Shared World runs, the game's main screen (the DS: the top one) is drawn into a canvas of the
//    page with the partners right on top of it, from the same pull – the overlay draws for exactly the picture shown,
//    in the same frame of the page (the native layer under the web view could be a frame apart from it: partners
//    would wobble against the map while you walk). The other DS screen stays on the native layer.
//  - every frame's watched RAM bytes (the desktop's WATCH, core/sdhost.c sd_watch) with the picture they belong to;
//  - the RAM mirror (lib/emu.mjs), the buttons, pause/resume.
import { installWorld } from './worldoverlay.mjs';
import { SharedWorld, worldEnabled, followEnabled } from './sharedworld.mjs';
import { leadOf } from '/shared/worldicons.mjs';
import { call } from './native.mjs';
import { rpsFor } from './worldrps.mjs';
import * as emu from './emu.mjs';

let api = null; // window.__world (one per page)
let host = null;
const pic = { canvas: null, ctx: null, img: null, w: 0, h: 0, last: null, seq: 0, wseq: 0, raf: 0, busy: false, which: 'main', rows: 0, el: null, on: false, page: false, offAt: 0, onWorld: null };
// The picture goes into the page only while the overworld is on screen (partners, followers and bubbles are drawn only
// there): in battles, menus and on the title the native layer shows it again – the page then pulls only the few watched
// bytes (measured in the Simulator: the page's picture costs ~+8 points of a core in the app, ~+9 in WebContent).
const OFF_AFTER_MS = 700;

function screenEl() {
  return document.querySelector(`[data-screen="${pic.which}"]`);
}
function rectOf() {
  const el = screenEl();
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width ? r : null;
}

function placeCanvas() {
  const r = rectOf();
  if (!pic.canvas || !r) return;
  const s = pic.canvas.style;
  const v = [`${r.left}px`, `${r.top}px`, `${r.width}px`, `${r.height}px`];
  if (s.left !== v[0] || s.top !== v[1] || s.width !== v[2] || s.height !== v[3]) Object.assign(s, { left: v[0], top: v[1], width: v[2], height: v[3] });
  // (the screen's corners: the picture follows the element's)
  const rad = getComputedStyle(screenEl()).borderTopLeftRadius;
  if (s.borderRadius !== rad) s.borderRadius = rad;
}

/** One pull: every frame's watched bytes since the last one, then the newest picture into the canvas. */
async function pull() {
  if (pic.busy || !pic.on) return;
  pic.busy = true;
  try {
    const r = await fetch(`/_n/frame?seq=${pic.seq}&wseq=${pic.wseq}&rows=${pic.page ? pic.rows : -1}`, { cache: 'no-store' });
    const ab = r.ok ? await r.arrayBuffer() : null;
    if (!ab || ab.byteLength < 24) return;
    const v = new DataView(ab);
    pic.seq = Number(v.getBigUint64(0, true));
    pic.wseq = Number(v.getBigUint64(8, true));
    let o = 16;
    const n = v.getUint32(o, true);
    o += 4;
    let pictureAt = -1;
    const watched = [];
    for (let i = 0; i < n && o + 4 <= ab.byteLength; i++) {
      const len = v.getUint32(o, true);
      watched.push(new Uint8Array(ab, o + 4, len));
      o += 4 + ((len + 3) & ~3); // (padded to 4 bytes by the shell)
    }
    const has = v.getUint32(o, true);
    if (has) pictureAt = o + 4;
    // the picture first into the canvas, then the bytes of the frames up to it (the overlay draws on the last one)
    if (pictureAt >= 0) draw(ab, pictureAt);
    for (const b of watched) api?.onWatched(b);
  } catch {
    // the game stopped meanwhile
  } finally {
    pic.busy = false;
  }
}

function draw(ab, at) {
  const v = new DataView(ab);
  const w = v.getUint16(at, true);
  const h = v.getUint16(at + 2, true);
  if (!w || !h) return;
  if (w !== pic.w || h !== pic.h) {
    pic.w = w, pic.h = h;
    pic.canvas.width = w;
    pic.canvas.height = h;
    pic.img = pic.ctx.createImageData(w, h);
  }
  const src = new Uint32Array(ab, at + 4, w * h);
  const dst = new Uint32Array(pic.img.data.buffer);
  // BGRA (the shell's picture, iOS byte order) → RGBA
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    dst[i] = (c & 0xff00ff00) | ((c & 0xff) << 16) | ((c >>> 16) & 0xff);
  }
  pic.ctx.putImageData(pic.img, 0, 0);
  if (pic.page && pic.canvas.style.display !== 'block') {
    placeCanvas();
    pic.canvas.style.display = 'block';
    pic.onPicture?.(true);
  }
  // what host.picture() hands the overlay (the Game Boy games take their colours from your own sprite on it)
  pic.last = { w, h, fmt: 0, px: new Uint8Array(ab, at + 4, w * h * 4) };
  placeCanvas();
}

function loop() {
  pic.raf = requestAnimationFrame(loop);
  if (pic.page && pic.offAt && performance.now() - pic.offAt > OFF_AFTER_MS) pic.offAt = 0, pagePicture(false);
  pull();
}

/**
 * Shared World for this play view: `system`, `romId`; `onPicture(on)`: the play view takes the screen out of the
 * native layer (true) or gives it back (false). Returns the SharedWorld (its update() for players/actions/lead).
 */
export function startWorld({ system, romId, link, me, onAction, onSupported = () => {}, onNear = () => {}, onPicture = () => {} }) {
  pic.which = system === 'nds' ? 'top' : 'main';
  pic.rows = system === 'nds' ? 192 : 0;
  if (!host) {
    host = {
      system,
      romUrl: `/_n/rom?id=${encodeURIComponent(romId)}${system === 'nds' ? '&world=1' : ''}`,
      read: (a, n) => window.__emu.read(a, n),
      rect: () => rectOf(),
      screen: () => rectOf(),
      ready: () => emu.running() && !emu.linked(),
      watch(ranges) {
        if (!emu.running() || emu.linked()) return false;
        call('emu.watch', { ranges }).catch(() => {});
        return true;
      },
      watchedNow: () => null,
      paused: () => emu.paused(),
      pause: () => emu.pause(),
      resume: () => emu.resume(),
      post: (msg) => window.postMessage(msg, location.origin),
      picture: () => pic.last,
      depth: () => false,
    };
    api = installWorld(host);
  }
  if (!pic.canvas) {
    pic.canvas = document.createElement('canvas');
    pic.canvas.className = 'sw-pic';
    pic.ctx = pic.canvas.getContext('2d', { alpha: false });
    pic.ctx.imageSmoothingEnabled = false;
    document.body.append(pic.canvas);
  }
  const sw = new SharedWorld({
    sync: link, me, frame: () => ({ contentWindow: window }), rps: rpsFor(link), lead: null, follow: followEnabled(),
    onAction, onNear,
    onSupported: (ok, o) => {
      onSupported(ok, o);
      pic.onPicture = onPicture;
      setPicture(ok);
    },
  });
  return sw;
}

/** Pulling (watched bytes for the overlay) while Shared World runs for a supported game. */
function setPicture(on) {
  if (on === pic.on) return;
  pic.on = on;
  cancelAnimationFrame(pic.raf);
  if (pic.onWorld) removeEventListener('message', pic.onWorld);
  pic.onWorld = null;
  if (on) {
    // the overlay's own state, ~15 a second: on the overworld (not hidden) the picture moves into the page
    pic.onWorld = (e) => {
      if (e.source !== window || e.data?.type !== 'emu-world' || !e.data.st) return;
      const over = !e.data.st.hidden;
      if (over) pic.offAt = 0, pagePicture(true);
      else if (pic.page && !pic.offAt) pic.offAt = performance.now();
    };
    addEventListener('message', pic.onWorld);
    loop();
  } else pagePicture(false);
}
/** The main screen in the page (true) or on the native layer (false) – the play view re-lays the native screens. */
function pagePicture(on) {
  if (on === pic.page) return;
  pic.page = on;
  pic.seq = 0; // (the next pull brings the picture at once)
  clearTimeout(pic.hideTimer);
  if (on) return; // (shown with its first picture – draw() – then the native layer lets go of the screen)
  // back to the native layer first, the page's copy goes a moment later: never a frame without a picture
  pic.onPicture?.(false);
  pic.hideTimer = setTimeout(() => { if (!pic.page) pic.canvas.style.display = 'none'; }, 150);
}

export function stopWorld(sw) {
  sw?.stop();
  setPicture(false);
  call('emu.watch', { ranges: [] }).catch(() => {});
  api?.stop?.();
  // (the next play view – maybe another game – installs a fresh overlay for its own game)
  api = null;
  host = null;
  if (window.__world) delete window.__world;
}

/** The buttons as the game gets them (the overlay watches A in front of a partner). */
export const worldInput = (bits) => api?.input?.(bits);
/** The A menu is open: the pad drives it instead of the game. */
export const worldMenuOpen = () => !!api?.menuOpen?.();
export { leadOf, worldEnabled };
