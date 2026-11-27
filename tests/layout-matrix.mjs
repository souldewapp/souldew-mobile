// The play view's geometry on every phone (web/views/layout.mjs, no app needed): node tests/layout-matrix.mjs
// For each phone × system × orientation: every button inside the screen and clear of the system's corners, no two
// buttons overlapping (the face buttons as circles), hit areas of at least 44 pt, nothing over the picture or the card,
// the card big enough for the compact battle panel – and the buttons the same whatever the DS screens do.
import { gameLayout, dsScreens, floatsPortrait } from '../web/views/layout.mjs';

// safe areas as iOS 26 reports them while playing (status bar hidden): portrait / landscape
const PHONES = {
  'iPhone SE (3rd gen)': { w: 375, h: 667, p: { t: 0, r: 0, b: 0, l: 0 }, q: { t: 0, r: 0, b: 0, l: 0 } },
  'iPhone 13 mini': { w: 375, h: 812, p: { t: 50, r: 0, b: 34, l: 0 }, q: { t: 0, r: 50, b: 21, l: 50 } },
  'iPhone 15 Pro / 16': { w: 393, h: 852, p: { t: 59, r: 0, b: 34, l: 0 }, q: { t: 0, r: 59, b: 21, l: 59 } },
  'iPhone 17 Pro Max': { w: 440, h: 956, p: { t: 62, r: 0, b: 34, l: 0 }, q: { t: 0, r: 62, b: 21, l: 62 } },
  'Android 412 × 915': { w: 412, h: 915, p: { t: 32, r: 0, b: 24, l: 0 }, q: { t: 0, r: 32, b: 24, l: 0 } },
};
const SYS = ['gb', 'gbc', 'gba', 'nds'];
const MIN_HIT = 44;
const SLOP = 8; // .ctl-small / .ctl-sh hit area reaches 8 pt above and below (styles.css)

const rect = (c) => ({ x: c.x, y: c.y, w: c.w ?? c.s, h: c.h ?? c.s });
const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
const circle = (a, b) => Math.hypot(a.x + a.s / 2 - b.x - b.s / 2, a.y + a.s / 2 - b.y - b.s / 2) < (a.s + b.s) / 2 - 0.5;

let fails = 0;
const rows = [];
for (const [name, P] of Object.entries(PHONES)) {
  for (const land of [false, true]) {
    const vw = land ? P.h : P.w, vh = land ? P.w : P.h, ins = land ? P.q : P.p;
    for (const sys of SYS) {
      const L = gameLayout({ vw, vh, ins, sys, land });
      const by = land ? 0 : L.block.y;
      const abs = (c) => ({ ...rect(c), y: rect(c).y });
      const ctl = [
        ['dpad', abs(L.dpad), false],
        ...L.faces.map((f) => [f.k, { ...abs(f), s: f.s }, true]),
        ...L.pills.map((p) => [p.k, abs(p), false]),
        ...L.shoulders.map((p) => [p.k, abs(p), false]),
        ...(L.swap ? [['swap', abs(L.swap), false]] : []),
        ...(L.team ? [['team', abs(L.team), false]] : []),
      ];
      const floats = land ? L.floats : floatsPortrait({ vw, ins, ears: ins.t >= 40 });
      ctl.push(['ff', { ...floats.ff, w: 36, h: 36 }, false], ['menu', { ...floats.menu, w: 36, h: 36 }, false]);
      const bad = [];
      for (const [k, r] of ctl) {
        if (r.x < ins.l - 0.5 || r.x + r.w > vw - ins.r + 0.5 || r.y < 0 || r.y + r.h > vh - (land ? 0 : Math.min(ins.b, 8))) bad.push(`${k} outside the safe area`);
        const hit = Math.min(r.w, r.h) + (['select', 'start', 'l', 'r', 'team'].includes(k) ? 2 * SLOP : k === 'ff' || k === 'menu' ? 12 : k === 'swap' ? 8 : 0);
        if (hit < MIN_HIT) bad.push(`${k} hit ${hit} pt`);
        if (!land && !['ff', 'menu'].includes(k) && r.y < by - 0.5) bad.push(`${k} above its block`);
      }
      for (let i = 0; i < ctl.length; i++) for (let j = i + 1; j < ctl.length; j++) {
        const [ka, a, ca] = ctl[i], [kb, b, cb] = ctl[j];
        if (ca && cb ? circle(a, b) : overlap(a, b)) bad.push(`${ka}/${kb} overlap`);
      }
      // the picture(s) and the card stay clear of the buttons
      const pics = land ? (L.screens || [L.pic]) : sys === 'nds' ? [...dsScreens(L.picArea, { both: false }), ...dsScreens(L.picArea, { both: true })] : [L.pic];
      for (const p of pics) {
        if (p.x < -0.5 || p.x + p.w > vw + 0.5 || p.y < 0 || p.y + p.h > vh) bad.push('picture outside the screen');
        for (const [k, r] of ctl) if (!['ff', 'menu'].includes(k) && overlap(p, r)) bad.push(`picture under ${k}`);
      }
      if (!land && L.slot) {
        if (L.slot.h < 104) bad.push(`card only ${L.slot.h} pt`);
        for (const [k, r] of ctl) if (!['ff', 'menu'].includes(k) && overlap(L.slot, r)) bad.push(`card under ${k}`);
      }
      if (land) for (const [k, r] of ctl) if (overlap(L.bar, r)) bad.push(`bar under ${k}`);
      const picTxt = pics.slice(0, sys === 'nds' && !land ? 4 : 2).map((p) => `${p.w}×${p.h}`).join(' ');
      rows.push(`${bad.length ? 'FAIL' : 'ok  '} ${name.padEnd(20)} ${land ? 'land' : 'port'} ${sys.padEnd(4)} k=${L.k != null ? L.k.toFixed(2) : " -  "} dpad ${L.dpad.s} pic ${picTxt}${!land && L.slot ? ` card ${L.slot.h}` : ''}${bad.length ? `  ← ${[...new Set(bad)].join(', ')}` : ''}`);
      if (bad.length) fails++;
    }
  }
}
console.log(rows.join('\n'));
console.log(fails ? `\n${fails} layouts with problems` : '\nall layouts ok');
process.exit(fails ? 1 : 0);
