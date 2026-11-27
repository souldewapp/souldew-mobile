// The play view's geometry: where the picture, the info card and every button sit – computed from the phone (its size,
// safe areas, orientation) and the system alone, never from what happens in the game. A battle, a toast, the team, the
// DS screens changing between focus and both: the buttons stay exactly where they are; only the picture area and the
// card between picture and buttons adapt. Pure functions (no DOM) – tests/layout-matrix.mjs checks them on every phone.

export const PIC = { gb: [160, 144], gbc: [160, 144], gba: [240, 160], nds: [256, 192] }; // (DS: one screen)

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const R = Math.round;

/**
 * Size factor for the buttons: 1 on a 393 × 852 phone (iPhone 15/16), smaller on narrow or short phones (SE 0.88,
 * mini 0.95), a little bigger on the Pro Max (1.08) – by width and by the height between the safe areas.
 */
export function scaleFor(vw, vh, ins) {
  return clamp(Math.min(vw / 393, (vh - ins.t - ins.b) / 759), 0.86, 1.08);
}

/**
 * Portrait. → { k, block: {y, h} (the controls' area, buttons relative to it), dpad, faces, pills, shoulders, swap,
 * team (DS: the team pill), picArea: {y, h} (from under the island to above the card / buttons), slot (GB/GBA: the card
 * between picture and buttons) }
 */
function portrait({ vw, vh, ins, sys }) {
  const k = scaleFor(vw, vh, ins);
  const W = vw - ins.l - ins.r;
  const x0 = ins.l;
  // the lowest button row ends above the home indicator (hidden while playing; the bottom edge defers the system
  // gesture, so a thumb on Start doesn't leave the game)
  const bottom = vh - Math.max(8, R(ins.b * 0.55));
  const ds = sys === 'nds';
  const out = { k, ds, faces: [], pills: [], shoulders: [] };
  if (!ds) {
    const D = R(166 * k);
    const m = R(20 * k);
    const pillH = 30;
    const pillsY = bottom - 4 - pillH;
    const dpadY = pillsY - R(14 * k) - D;
    out.dpad = { x: x0 + m, y: dpadY, s: D };
    // A high and outside, B low and inside – as on the Game Boy (cluster 162 × 166 at k = 1)
    const cw = R(162 * k);
    const cx = x0 + W - m - cw;
    const A = R(80 * k);
    const B = R(72 * k);
    out.faces.push({ k: 'b', x: cx + R(2 * k), y: dpadY + R(76 * k), s: B, font: R(22 * k) });
    out.faces.push({ k: 'a', x: cx + cw - R(2 * k) - A, y: dpadY + R(18 * k), s: A, font: R(24 * k) });
    const sw = 84, stw = 76, gap = 22;
    const sx = x0 + R((W - sw - stw - gap) / 2);
    out.pills.push({ k: 'select', x: sx, y: pillsY, w: sw, h: pillH, font: 11.5 });
    out.pills.push({ k: 'start', x: sx + sw + gap, y: pillsY, w: stw, h: pillH, font: 11.5 });
    let top = dpadY;
    if (sys === 'gba') {
      const shY = dpadY - R(14 * k) - 36;
      const shW = R(96 * k);
      out.shoulders.push({ k: 'l', x: x0 + 12, y: shY, w: shW, h: 36 });
      out.shoulders.push({ k: 'r', x: x0 + W - 12 - shW, y: shY, w: shW, h: 36 });
      top = shY;
    }
    const blockY = top - 8;
    out.block = { y: blockY, h: vh - blockY };
    // the picture as wide as the phone where the height allows it, the card keeps at least `minSlot` (a compact
    // battle panel) – decided once per phone, not per state
    const [pw, ph] = PIC[sys] || PIC.gba;
    const minSlot = 104;
    const avail = blockY - 8 - ins.t - minSlot - 8;
    const full = R((W * ph) / pw);
    const h = Math.min(full, Math.floor(avail));
    const w = h === full ? W : R((h * pw) / ph);
    out.pic = { x: x0 + R((W - w) / 2), y: ins.t, w, h, edge: w >= W - 1 };
    const slotY = ins.t + h + 8;
    out.slot = { x: x0 + 10, y: slotY, w: W - 20, h: blockY - slotY };
    return out;
  }
  // DS: one block for focus and both screens – L/R on top with the team between them, the D-pad and X/Y/A/B where the
  // thumbs rest, swap / Select / Start in the middle column
  const D = R(136 * k);
  const F = R(50 * k);
  const cl = R(F * 2.88); // the X/Y/A/B diamond
  const m = 12;
  const dpadY = bottom - 6 - D;
  out.dpad = { x: x0 + m, y: dpadY, s: D };
  const cx = x0 + W - m - cl;
  const cy = dpadY + R((D - cl) / 2);
  const off = cl - F;
  out.faces.push({ k: 'x', x: cx + R(off / 2), y: cy, s: F, font: R(17 * k) });
  out.faces.push({ k: 'y', x: cx, y: cy + R(off / 2), s: F, font: R(17 * k) });
  out.faces.push({ k: 'a', x: cx + off, y: cy + R(off / 2), s: F, font: R(17 * k) });
  out.faces.push({ k: 'b', x: cx + R(off / 2), y: cy + off, s: F, font: R(17 * k) });
  // the middle column between the D-pad and the diamond
  const midL = x0 + m + D;
  const midW = cx - midL;
  const pillW = Math.min(76, midW - 10);
  const pillX = midL + R((midW - pillW) / 2);
  const swapS = 40;
  out.swap = { x: midL + R((midW - swapS) / 2), y: dpadY + 2, s: swapS };
  out.pills.push({ k: 'select', x: pillX, y: dpadY + D - 28 - 12 - 28, w: pillW, h: 28, font: 10.5 });
  out.pills.push({ k: 'start', x: pillX, y: dpadY + D - 28, w: pillW, h: 28, font: 10.5 });
  const shY = dpadY - 12 - 36;
  const shW = R(84 * k);
  out.shoulders.push({ k: 'l', x: x0 + m, y: shY, w: shW, h: 36 });
  out.shoulders.push({ k: 'r', x: x0 + W - m - shW, y: shY, w: shW, h: 36 });
  const teamW = Math.min(132, W - 2 * (m + shW + 10));
  out.team = { x: x0 + R((W - teamW) / 2), y: shY, w: teamW, h: 36 };
  const blockY = shY - 8;
  out.block = { y: blockY, h: vh - blockY };
  out.picArea = { x: x0, y: ins.t, w: W, h: blockY - 8 - ins.t };
  return out;
}

/** DS portrait screens in the picture area: focus (the upper one big, the other with what is left) or both equal. */
export function dsScreens(area, { both }) {
  const gap = 6;
  const fitW = (h) => Math.min(area.w, R((h * 4) / 3));
  if (both) {
    const h0 = Math.floor((area.h - gap) / 2);
    const w = fitW(h0);
    const h = Math.min(h0, R((w * 3) / 4));
    const y0 = area.y + Math.max(0, R((area.h - gap - 2 * h) / 2));
    const x = area.x + R((area.w - w) / 2);
    return [{ x, y: y0, w, h }, { x, y: y0 + h + gap, w, h }];
  }
  const bigW = area.w;
  const bigH = Math.min(R((bigW * 3) / 4), Math.floor((area.h - gap) * 0.62));
  const bw = Math.min(bigW, R((bigH * 4) / 3));
  const restH = area.h - bigH - gap;
  const sh = Math.min(restH, bigH);
  const sw = fitW(sh);
  const shh = R((sw * 3) / 4);
  return [
    { x: area.x + R((area.w - bw) / 2), y: area.y, w: bw, h: bigH },
    { x: area.x + R((area.w - sw) / 2), y: area.y + bigH + gap, w: sw, h: shh },
  ];
}

/**
 * Landscape (every system): the picture in the middle, the D-pad column left, the buttons column right, the floating
 * fast-forward / menu buttons on top of the columns, a bar under the picture (team, or the battle in one line).
 */
function landscape({ vw, vh, ins, sys }) {
  const ds = sys === 'nds';
  const usable = vw - ins.l - ins.r;
  const cw = ds ? clamp(R(usable * 0.165), 120, 150) : clamp(R(usable * 0.2), 128, 176);
  const lx = ins.l;
  const rx = vw - ins.r - cw;
  const bottom = vh - Math.max(8, ins.b);
  const out = { ds, cw, faces: [], pills: [], shoulders: [] };
  const D = Math.min(cw - 14, R(vh * (ds ? 0.3 : 0.36)));
  const pillH = 28;
  const pillsY = bottom - pillH;
  const cyMid = R(vh * 0.56);
  const dpadY = Math.min(cyMid - R(D / 2), pillsY - 10 - D);
  out.dpad = { x: lx + R((cw - D) / 2), y: dpadY, s: D };
  const floatY = 10;
  out.floats = { ff: { x: lx + R((cw - 36) / 2), y: floatY }, menu: { x: rx + R((cw - 36) / 2), y: floatY } };
  const shY = floatY + 36 + 10;
  const shW = cw - 24;
  if (sys === 'gba' || ds) {
    out.shoulders.push({ k: 'l', x: lx + 12, y: shY, w: shW, h: 34 });
    out.shoulders.push({ k: 'r', x: rx + 12, y: shY, w: shW, h: 34 });
  }
  const pw = 84;
  out.pills.push({ k: 'select', x: lx + R((cw - pw) / 2), y: pillsY, w: pw, h: pillH, font: 10.5 });
  out.pills.push({ k: 'start', x: rx + R((cw - pw) / 2), y: pillsY, w: pw, h: pillH, font: 10.5 });
  const cyFaces = dpadY + R(D / 2);
  if (ds) {
    // (a tighter diamond than in portrait: 44 pt buttons in the narrow column, still a few points apart)
    const cl = Math.max(113, Math.min(cw - 6, D + 16));
    const F = Math.floor(cl / 2.55);
    const off = cl - F;
    const cx = rx + R((cw - cl) / 2);
    const cy = cyFaces - R(cl / 2);
    out.faces.push({ k: 'x', x: cx + R(off / 2), y: cy, s: F, font: 15 });
    out.faces.push({ k: 'y', x: cx, y: cy + R(off / 2), s: F, font: 15 });
    out.faces.push({ k: 'a', x: cx + off, y: cy + R(off / 2), s: F, font: 15 });
    out.faces.push({ k: 'b', x: cx + R(off / 2), y: cy + off, s: F, font: 15 });
  } else {
    // A high and outside, B low and inside
    const A = R(D * 0.5);
    const B = R(D * 0.45);
    const cl = Math.min(cw - 10, R(D * 1.02));
    const cx = rx + R((cw - cl) / 2);
    out.faces.push({ k: 'b', x: cx, y: cyFaces - R(D * 0.5) + R(D * 0.46), s: B, font: R(B * 0.3) });
    out.faces.push({ k: 'a', x: cx + cl - A, y: cyFaces - R(D * 0.5) + R(D * 0.1), s: A, font: R(A * 0.3) });
  }
  // the middle: the picture over the bar
  const mx = lx + cw;
  const mw = rx - mx;
  const barH = 46;
  const barY = bottom - barH;
  out.bar = { x: mx + 6, y: barY, w: mw - 12, h: barH };
  const areaY = 8;
  const areaH = barY - 8 - areaY;
  if (ds) {
    const gap = 8;
    const w = Math.min(Math.floor((mw - 12 - gap) / 2), R((areaH * 4) / 3));
    const h = R((w * 3) / 4);
    const x = mx + R((mw - 2 * w - gap) / 2);
    const y = areaY + R((areaH - h) / 2);
    out.screens = [{ x, y, w, h }, { x: x + w + gap, y, w, h }];
  } else {
    const [pw2, ph2] = PIC[sys] || PIC.gba;
    let w = mw - 12;
    let h = R((w * ph2) / pw2);
    if (h > areaH) {
      h = areaH;
      w = R((h * pw2) / ph2);
    }
    out.pic = { x: mx + R((mw - w) / 2), y: areaY + R((areaH - h) / 2), w, h };
  }
  return out;
}

/** The whole layout for a phone: `{ vw, vh, ins: {t, r, b, l}, sys, land }`. */
export function gameLayout(o) {
  return o.land ? { land: true, ...landscape(o) } : { land: false, ...portrait(o) };
}

/** The two floating buttons in portrait: beside the Dynamic Island / notch (iOS hides the status bar), else over the
 * picture's top corners. */
export function floatsPortrait({ vw, ins, ears }) {
  const y = ears ? Math.max(6, R(ins.t / 2 - 18)) : ins.t + 8;
  const side = ears ? 18 : 8;
  return { ff: { x: ins.l + side, y }, menu: { x: vw - ins.r - side - 36, y } };
}
