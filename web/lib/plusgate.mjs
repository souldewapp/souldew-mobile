// souldew+ on the iPhone – what the App Store allows (guidelines 2.5.2 and 3.1.1), in one place:
//
//  · No downloaded code (2.5.2). The souldew+ pack is verified as a whole (its signature covers every file), but on the
//    phone only its DATA is ever used: skin stylesheets, banner recipes (data for the app's own banner engine),
//    handheld wraps and the sticker atlas (pictures), material values of the launch looks. What would run as code is
//    dropped the moment the pack is in memory and never reaches a worker or a shader: the frame recipes (frames.mjs, an
//    executable module) and every fragment-code string of the launch looks (Holo label, holo / glitter finishes). All
//    code that draws a look – the banner and frame engines, the 3D launch scene, three.js – ships inside the app.
//    To offer the code-based souldew+ looks on iOS, they would have to be compiled into the app and unlocked the same way.
//  · Bought only as an Apple in-app purchase (3.1.1; views/plus.mjs, ios/Sources/Store.swift): no other way to buy is
//    named – no Buy Me a Coffee, no link out, no server trial button, no "link your payer email". Locked items show a
//    quiet souldew+ mark and open the purchase screen.
//  · Unlocking is generic: everything follows the verified entitlement token (ios/Sources/Plus.swift), whatever its
//    source (the App Store transaction the service checked, or a membership from the computer).
import { onChange, content } from './cosmetics/state.mjs';
import { setPlusHandler } from './cosmetics/plus.mjs';
import { setWorkerFactory } from './cosmetics/sandbox.mjs';

import { platform } from './native.mjs';

let purchase = null;
/** Where "get souldew+" leads: the in-app purchase screen (app.mjs sets it). */
export function setPurchaseHandler(fn) {
  purchase = typeof fn === 'function' ? fn : null;
}
export const openPurchase = (info = {}) => purchase?.(info);
/** Are souldew+ items listed that the account doesn't own? Only where they can be bought (the iPhone app). */
export const showLocked = () => platform === 'ios' && !!purchase;

function stripCode() {
  if (content.framesModule) content.framesModule = null;
  if (content.frameIds?.size) content.frameIds = new Set();
  const looks = content.handheld?.looks;
  if (looks) {
    // Holo label and the holo / glitter finishes are drawn by fragment code from the pack: not on the phone
    const { holo: _h, finishes: _f, ...rest } = looks;
    const clean = JSON.parse(JSON.stringify(rest, (k, v) => (k === 'glsl' ? undefined : v)));
    content.handheld = { ...content.handheld, looks: { ...clean, finishes: {} } };
  }
}

/**
 * The frame engine's worker on the phone. The desktop runs it in a sandboxed iframe because a pack's frame recipes are
 * code; here no pack code ever reaches it (stripCode), it runs only the app's own engine and free frames – so it is an
 * ordinary module worker of the page (WebKit doesn't start a data: worker inside an opaque-origin frame). Same messages
 * as the desktop's SandboxedWorker: the page keeps its canvases, the worker sends pictures back as ImageData.
 */
class AppWorker {
  constructor(source, name) {
    this.onmessage = null;
    this.onerror = null;
    this.listeners = { message: new Set(), error: new Set() };
    this.canvases = new Map();
    this.seq = 0;
    this.url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    this.w = new Worker(this.url, { type: 'module', name });
    this.w.onmessage = (e) => {
      const d = e.data;
      if (d && d.op === '__souldew_canvas') this.paint(d);
      else this.emit('message', { data: d });
    };
    this.w.onerror = (e) => {
      e.preventDefault?.();
      this.emit('error', { message: String(e.message || 'worker error') });
    };
  }
  emit(type, ev) {
    try {
      (type === 'message' ? this.onmessage : this.onerror)?.(ev);
      for (const l of this.listeners[type]) l(ev);
    } catch (e) {
      console.error('souldew worker listener failed', e);
    }
  }
  paint(d) {
    const it = this.canvases.get(d.id);
    if (!it) return;
    const w = Math.max(1, Math.min(4096, d.w | 0));
    const h = Math.max(1, Math.min(4096, d.h | 0));
    if (it.c.width !== w) it.c.width = w;
    if (it.c.height !== h) it.c.height = h;
    if (d.clear) it.ctx.clearRect(0, 0, w, h);
    else if (d.img instanceof ImageData) it.ctx.putImageData(d.img, d.x | 0, d.y | 0);
  }
  postMessage(m, transfer = []) {
    if (m && typeof OffscreenCanvas !== 'undefined' && m.canvas instanceof OffscreenCanvas) {
      const id = ++this.seq;
      this.canvases.set(id, { c: m.canvas, ctx: m.canvas.getContext('2d') });
      transfer = transfer.filter((t) => t !== m.canvas);
      m = { ...m, canvas: { __souldewCanvas: id } };
    }
    this.w.postMessage(m, transfer);
  }
  addEventListener(type, fn) {
    this.listeners[type]?.add(fn);
  }
  removeEventListener(type, fn) {
    this.listeners[type]?.delete(fn);
  }
  terminate() {
    this.w.terminate();
    this.canvases.clear();
    URL.revokeObjectURL(this.url);
  }
}

// The code filter is the FIRST listener of the pack's changes: this module is imported first by app.mjs, before any
// module that listens (the frame runtime remounts on a change – it must find the frame recipes already gone).
onChange(stripCode);

let installed = false;
/** Once at boot, before anything renders a look. */
export function installPlusGate() {
  if (installed) return;
  installed = true;
  stripCode();
  setWorkerFactory((source, name) => {
    // (the app's own source is exactly: the canvas stand-ins, the host, the free content, the call – anything more is pack code)
    if (source.split('\n').length > 4) throw new Error('pack code never runs on the phone');
    return new AppWorker(source, name);
  });
  // "Get souldew+" / "Keep … with souldew+" from a synced desktop module: nothing opens on the phone
  setPlusHandler((info) => openPurchase(info));
}
