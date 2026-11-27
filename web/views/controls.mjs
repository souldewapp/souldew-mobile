// The on-screen buttons. One touch handler for the whole pad: every finger is hit-tested on each move, so a thumb can
// roll from B to A or around the D-pad (diagonals included) like on a real handheld. Bits are libretro's (lib/emu.mjs).
import { html, useEffect, useRef } from '/vendor/htm-preact.mjs';
import { BIT, setButtons } from '../lib/emu.mjs';
import { haptic } from '../lib/ui.mjs';
import { Tri } from '../lib/icons.mjs';

const bit = (n) => 1 << BIT[n];

/** Hit test at (x, y): the buttons under the finger (D-pad by angle from its centre, with diagonals). */
function hit(x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el) return 0;
  const pad = el.closest('[data-dpad]');
  if (pad) {
    const r = pad.getBoundingClientRect();
    const dx = x - (r.left + r.width / 2);
    const dy = y - (r.top + r.height / 2);
    if (Math.hypot(dx, dy) < r.width * 0.12) return 0;
    const a = (Math.atan2(dy, dx) * 180) / Math.PI; // 0 = right, 90 = down
    let m = 0;
    if (a > -67.5 && a < 67.5) m |= bit('right');
    if (a > 22.5 && a < 157.5) m |= bit('down');
    if (a > 112.5 || a < -112.5) m |= bit('left');
    if (a > -157.5 && a < -22.5) m |= bit('up');
    return m;
  }
  const b = el.closest('[data-btn]');
  return b ? b.dataset.btn.split(' ').reduce((m, n) => m | bit(n), 0) : 0;
}

/**
 * The multi-touch pad: listens on the whole document (not on one container – the play view swaps its containers when
 * it turns to landscape and back, and listeners on the old ones died with them: no button worked after a rotation)
 * and hit-tests every finger against whatever buttons are on screen right now. `key` (the layout) resets the fingers.
 */
export function usePad(ref, { enabled = true, key = '' } = {}) {
  const fingers = useRef(new Map());
  const last = useRef(0);
  useEffect(() => {
    if (!enabled) return undefined;
    const el = document;
    const update = () => {
      let m = 0;
      for (const p of fingers.current.values()) m |= hit(p.x, p.y);
      if (m !== last.current) {
        if (m & ~last.current) haptic();
        last.current = m;
        setButtons(m);
        // pressed look (the buttons on screen now)
        el.querySelectorAll('[data-btn]').forEach((b) => b.classList.toggle('down', !!(b.dataset.btn.split(' ').reduce((a, n) => a | bit(n), 0) & m)));
        el.querySelectorAll('[data-dpad] > i[data-dir]').forEach((i) => i.classList.toggle('down', !!(bit(i.dataset.dir) & m)));
      }
    };
    const down = (e) => {
      if (!e.target.closest?.('[data-btn],[data-dpad]')) return;
      e.preventDefault();
      for (const t of e.changedTouches) fingers.current.set(t.identifier, { x: t.clientX, y: t.clientY });
      update();
    };
    const move = (e) => {
      let any = false;
      for (const t of e.changedTouches) {
        if (!fingers.current.has(t.identifier)) continue;
        fingers.current.set(t.identifier, { x: t.clientX, y: t.clientY });
        any = true;
      }
      if (any) {
        e.preventDefault();
        update();
      }
    };
    const up = (e) => {
      for (const t of e.changedTouches) fingers.current.delete(t.identifier);
      update();
    };
    // mouse (desktop browser while designing; the iOS simulator's pointer sends touches anyway)
    let mouse = false;
    const mdown = (e) => {
      if (!e.target.closest?.('[data-btn],[data-dpad]')) return;
      mouse = true;
      fingers.current.set('m', { x: e.clientX, y: e.clientY });
      update();
    };
    const mmove = (e) => {
      if (!mouse) return;
      fingers.current.set('m', { x: e.clientX, y: e.clientY });
      update();
    };
    const mup = () => {
      if (!mouse) return;
      mouse = false;
      fingers.current.delete('m');
      update();
    };
    el.addEventListener('touchstart', down, { passive: false });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
    el.addEventListener('mousedown', mdown);
    window.addEventListener('mousemove', mmove);
    window.addEventListener('mouseup', mup);
    // a finger still down when the layout changes (the device turns): its button is gone – nothing stays held
    fingers.current.clear();
    if (last.current) {
      last.current = 0;
      setButtons(0);
    }
    return () => {
      el.removeEventListener('touchstart', down);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', up);
      el.removeEventListener('mousedown', mdown);
      window.removeEventListener('mousemove', mmove);
      window.removeEventListener('mouseup', mup);
      fingers.current.clear();
      last.current = 0;
      setButtons(0);
    };
  }, [enabled, key]);
}

export const Dpad = ({ size = 150, style = '', arrows = true, r = 10 }) => html`<div class="dpad" data-dpad role="group" aria-label="D-pad" style=${`width:${size}px;height:${size}px;${style}`}>
  <i class="u" data-dir="up" style=${`border-radius:${r}px ${r}px 0 0`}>${arrows && html`<${Tri} dir="u" />`}</i>
  <i class="l" data-dir="left" style=${`border-radius:${r}px 0 0 ${r}px`}>${arrows && html`<${Tri} dir="l" />`}</i>
  <i class="c"></i>
  <i class="r" data-dir="right" style=${`border-radius:0 ${r}px ${r}px 0`}>${arrows && html`<${Tri} dir="r" />`}</i>
  <i class="d" data-dir="down" style=${`border-radius:0 0 ${r}px ${r}px`}>${arrows && html`<${Tri} dir="d" />`}</i>
</div>`;

export const Face = ({ k, size, x, y, font = 20, right = false, bottom = false }) => html`<button class=${`ctl ctl-face ctl-${k}`} data-btn=${k} aria-label=${k.toUpperCase()}
  style=${`width:${size}px;height:${size}px;font-size:${font}px;${right ? 'right' : 'left'}:${x}px;${bottom ? 'bottom' : 'top'}:${y}px`}>${k.toUpperCase()}</button>`;
