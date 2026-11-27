// The Pokémon's front sprites, decoded from the player's own ROM – souldew ships and downloads no Pokémon graphics.
// No browser in here (tests/romsprites.mjs runs it in Node against real ROMs); lib/romsprites.mjs turns the pixels
// into pictures and keeps them per ROM.
//
// Every game is read the way it reads itself, its tables found by their shape or by a known entry – never by
// per-revision addresses – so other languages, randomized ROMs and most hacks work the same:
// - Gen 1 (Red/Blue/Yellow): the base stats (found by Bulbasaur's) name each picture's size and pointer, the bank
//   comes from the internal index (pokered home/pics.asm UncompressMonSprite) and is checked against the picture's
//   own size byte; the pictures are in Gen 1's own compression (pokered home/uncompress.asm). Colours: the Super Game
//   Boy palette each Pokémon has in the ROM (MonsterPalettes → SuperPalettes).
// - Gen 2 (Gold/Silver/Crystal): PicPointers (found by its shape, checked by decoding), Gen 2's LZ, the Pokémon's own
//   two colours (PokemonPalettes) where the app knows that table.
// - Gen 3: gMonFrontPicTable and gMonPaletteTable (found by their entries: { LZ77 data, size/tag }), 64×64, 4bpp.
// - Gen 4: the pokegra archive (poketool/pokegra/[pl_]pokegra.narc, HeartGold/SoulSilver a/0/0/4): six files per
//   Pokémon, the male front picture (160×80, two frames, encrypted with the games' LCG – Diamond/Pearl from the end,
//   Platinum and HGSS from the start) and its palette.
// - Gen 5 (a/0/0/4): twenty files per Pokémon; the first is the still front picture, 96×96 in four OAM blocks
//   (64×64, 32×64, 64×32, 32×32), LZ11-compressed; the palette is the 19th.
// The result is { w, h, px } (RGBA, the canvas the game draws on: 56, 64, 80 or 96 pixels square) or null.

import { gbLz, cgbRgb } from '../shared/worldgb.mjs';

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const rgb5 = (c) => [(c & 31) * 255 / 31, ((c >> 5) & 31) * 255 / 31, ((c >> 10) & 31) * 255 / 31].map(Math.round);

// ---- pixels -------------------------------------------------------------------------------------------------------------
/** Colour numbers → RGBA. `bgFill`: colour 0 is clear only where it touches the edge (the Game Boy pictures are drawn
 *  on white – white inside a Pokémon stays white); otherwise colour 0 is clear everywhere (GBA, DS). */
function paint(idx, w, h, pal, bgFill = false) {
  const px = new Uint8ClampedArray(w * h * 4);
  const clear = new Uint8Array(w * h);
  if (bgFill) {
    const stack = [];
    for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
    while (stack.length) {
      const i = stack.pop();
      if (clear[i] || idx[i]) continue;
      clear[i] = 1;
      const x = i % w;
      if (x > 0) stack.push(i - 1);
      if (x < w - 1) stack.push(i + 1);
      if (i >= w) stack.push(i - w);
      if (i < w * (h - 1)) stack.push(i + w);
    }
  } else for (let i = 0; i < w * h; i++) clear[i] = idx[i] ? 0 : 1;
  let used = 0;
  for (let i = 0; i < w * h; i++) {
    if (clear[i]) continue;
    const c = pal[idx[i]] || [0, 0, 0];
    px[i * 4] = c[0];
    px[i * 4 + 1] = c[1];
    px[i * 4 + 2] = c[2];
    px[i * 4 + 3] = 255;
    if (idx[i]) used++;
  }
  return used >= 24 ? { w, h, px } : null; // (an empty or nearly empty picture: a placeholder says more)
}

/** 2bpp tiles in column-major order (w × h tiles) → colour numbers on a 7×7-tile canvas, placed as the games place
 *  them: bottom-aligned, horizontally centred. */
function gbCanvas(tiles, w, h, gen) {
  const S = 56;
  const idx = new Uint8Array(S * S);
  const ox = gen === 1 ? (8 - w) >> 1 : Math.ceil((7 - w) / 2);
  const oy = 7 - h;
  for (let tx = 0; tx < w; tx++) {
    for (let ty = 0; ty < h; ty++) {
      const t = (tx * h + ty) * 16;
      for (let y = 0; y < 8; y++) {
        const lo = tiles[t + y * 2];
        const hi = tiles[t + y * 2 + 1];
        for (let x = 0; x < 8; x++) idx[((oy + ty) * 8 + y) * S + (ox + tx) * 8 + x] = ((lo >> (7 - x)) & 1) | (((hi >> (7 - x)) & 1) << 1);
      }
    }
  }
  return idx;
}

/** 4bpp tiles, row-major, `tw` tiles per row → colour numbers (w × h pixels). */
function tiles4(data, o, w, h) {
  const idx = new Uint8Array(w * h);
  const tw = w >> 3;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = ((y >> 3) * tw + (x >> 3)) * 64 + (y & 7) * 8 + (x & 7);
      const b = data[o + (p >> 1)];
      idx[y * w + x] = p & 1 ? b >> 4 : b & 15;
    }
  }
  return idx;
}

/** BGR555 palette of `n` colours at `o`. */
const pal555 = (b, o, n = 16) => Array.from({ length: n }, (_, i) => rgb5(u16(b, o + i * 2)));

// ---- LZ (GBA BIOS 0x10, DS 0x11) ------------------------------------------------------------------------------------
/** Decompresses LZ77 (type 0x10) or LZ11 (0x11) at `o`; at most `max` bytes. null when it isn't one. */
export function lzDecompress(b, o = 0, max = Infinity) {
  if (!b || o + 4 > b.length) return null;
  const type = b[o];
  if (type !== 0x10 && type !== 0x11) return null;
  let size = b[o + 1] | (b[o + 2] << 8) | (b[o + 3] << 16);
  let i = o + 4;
  if (!size && type === 0x11) {
    size = u32(b, i);
    i += 4;
  }
  if (!size || size > 0x200000) return null;
  size = Math.min(size, max);
  const out = new Uint8Array(size);
  let n = 0;
  while (n < size) {
    if (i >= b.length) return null;
    const flags = b[i++];
    for (let bit = 7; bit >= 0 && n < size; bit--) {
      if (!(flags & (1 << bit))) {
        if (i >= b.length) return null;
        out[n++] = b[i++];
        continue;
      }
      if (i + 1 >= b.length) return null;
      let len;
      let disp;
      if (type === 0x10) {
        len = (b[i] >> 4) + 3;
        disp = (((b[i] & 15) << 8) | b[i + 1]) + 1;
        i += 2;
      } else {
        const ind = b[i] >> 4;
        if (ind === 0) {
          len = (((b[i] & 15) << 4) | (b[i + 1] >> 4)) + 0x11;
          disp = (((b[i + 1] & 15) << 8) | b[i + 2]) + 1;
          i += 3;
        } else if (ind === 1) {
          len = (((b[i] & 15) << 12) | (b[i + 1] << 4) | (b[i + 2] >> 4)) + 0x111;
          disp = (((b[i + 2] & 15) << 8) | b[i + 3]) + 1;
          i += 4;
        } else {
          len = ind + 1;
          disp = (((b[i] & 15) << 8) | b[i + 1]) + 1;
          i += 2;
        }
      }
      if (disp > n) return null;
      for (let k = 0; k < len && n < size; k++, n++) out[n] = out[n - disp];
    }
  }
  return out;
}

// ---- Gen 1 ---------------------------------------------------------------------------------------------------------------
// pokered home/uncompress.asm, as tools/gfx (pic.py) describes it
const DIFF = [
  [0x0, 0x1, 0x3, 0x2, 0x7, 0x6, 0x4, 0x5, 0xf, 0xe, 0xc, 0xd, 0x8, 0x9, 0xb, 0xa],
  [0xf, 0xe, 0xc, 0xd, 0x8, 0x9, 0xb, 0xa, 0x0, 0x1, 0x3, 0x2, 0x7, 0x6, 0x4, 0x5],
];

/** A Gen 1 picture at ROM offset `off` → { w, h (tiles), tiles (2bpp, column-major) } or null. */
export function gen1Pic(rom, off) {
  let pos = off * 8;
  const end = rom.length * 8;
  let bad = false;
  const bit = () => {
    if (pos >= end) {
      bad = true;
      return 0;
    }
    const b = (rom[pos >> 3] >> (7 - (pos & 7))) & 1;
    pos++;
    return b;
  };
  const int = (n) => {
    let v = 0;
    for (let k = 0; k < n; k++) v = (v << 1) | bit();
    return v;
  };
  const w = int(4);
  const h = int(4);
  if (!w || !h || w > 7 || h > 7) return null;
  const sx = w * 8;
  const size = sx * h; // bytes per bit plane
  const fill = () => {
    const total = size * 4;
    const ram = new Uint8Array(total);
    let n = 0;
    let mode = bit();
    while (n < total && !bad) {
      if (!mode) {
        let i = 0;
        while (bit()) if (++i > 15 || bad) return null;
        const run = (2 << i) - 1 + int(i + 1);
        if (n + run > total) return null;
        n += run; // (zeros)
        mode = 1;
      } else {
        for (;;) {
          const g = int(2);
          if (!g || bad) break;
          ram[n++] = g;
          if (n >= total) break;
        }
        mode = 0;
      }
    }
    if (bad) return null;
    // de-interlace the bit pairs, then pack four to a byte
    const bytes = new Uint8Array(size);
    let k = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < sx; x++) {
        let i = 4 * y * sx + x;
        let v = 0;
        for (let j = 0; j < 4; j++, i += sx) v = (v << 2) | ram[i];
        bytes[k++] = v;
      }
    }
    return bytes;
  };
  const decode = (ram) => {
    for (let x = 0; x < sx; x++) {
      let b = 0;
      for (let y = 0; y < h; y++) {
        const i = y * sx + x;
        const a = DIFF[b][(ram[i] >> 4) & 15];
        b = a & 1;
        const c = DIFF[b][ram[i] & 15];
        b = c & 1;
        ram[i] = (a << 4) | c;
      }
    }
  };
  const r1 = bit();
  const r2 = r1 ^ 1;
  const rams = [null, null];
  rams[r1] = fill();
  if (!rams[r1]) return null;
  let mode = bit();
  if (mode) mode += bit();
  rams[r2] = fill();
  if (!rams[r2]) return null;
  if (mode === 0) {
    decode(rams[0]);
    decode(rams[1]);
  } else if (mode === 1) {
    decode(rams[r1]);
    for (let i = 0; i < size; i++) rams[r2][i] ^= rams[r1][i];
  } else {
    decode(rams[r2]);
    decode(rams[r1]);
    for (let i = 0; i < size; i++) rams[r2][i] ^= rams[r1][i];
  }
  // the two planes, interleaved: column-major 2bpp tiles, as the game copies them to VRAM
  const tiles = new Uint8Array(size * 2);
  for (let i = 0; i < size; i++) {
    tiles[i * 2] = rams[0][i];
    tiles[i * 2 + 1] = rams[1][i];
  }
  return { w, h, tiles };
}

/** Gen 1's (or Gen 2's) base stats: Bulbasaur's entry, then Ivysaur and Venusaur by Dex number. → offset or -1. */
function gbBaseStats(rom, size) {
  const sig = [1, 45, 49, 49, 45, 65];
  for (let o = 0; o + size * 151 < rom.length; o++) {
    if (rom[o] !== 1 || rom[o + 1] !== 45 || !sig.every((v, k) => rom[o + k] === v)) continue;
    if (rom[o + size] === 2 && rom[o + 2 * size] === 3 && rom[o + 3 * size] === 4) return o;
  }
  return -1;
}

/** Super Game Boy colours: SuperPalettes (by PAL_ROUTE and PAL_PALLET) and MonsterPalettes (by its first ten). */
function gen1Palettes(rom) {
  const ROUTE = [0xbf, 0x7f, 0x95, 0x2f, 0x54, 0x7f, 0x43, 0x08];
  const MONS = [0x10, 0x16, 0x16, 0x16, 0x12, 0x12, 0x12, 0x13, 0x13, 0x13];
  let sup = -1;
  let mons = -1;
  for (let o = 0; o + 160 < rom.length && (sup < 0 || mons < 0); o++) {
    if (sup < 0 && rom[o] === 0xbf && ROUTE.every((v, k) => rom[o + k] === v)) sup = o;
    if (mons < 0 && rom[o] === 0x10 && MONS.every((v, k) => rom[o + k] === v)) mons = o;
  }
  if (sup < 0 || mons < 0) return null;
  return (dex) => {
    const p = rom[mons + dex];
    if (p == null || p > 0x40) return null;
    return Array.from({ length: 4 }, (_, i) => rgb5(u16(rom, sup + p * 8 + i * 2)));
  };
}

const GREYS = [[255, 255, 255], [168, 168, 168], [96, 96, 96], [16, 16, 16]];

/**
 * Gen 1 sprites of `rom`: { gen: 1, max: 151, sprite(dex) } or null. `toDex`: the internal index → Dex number
 * (shared/data/gen1_index_to_dex.json map).
 */
export function gen1Sprites(rom, toDex) {
  const base = gbBaseStats(rom, 28);
  if (base < 0) return null;
  const internal = [];
  for (const [k, v] of Object.entries(toDex || {})) if (v) internal[v] = Number(k);
  // Mew's base stats are apart (MewBaseStats): Dex 151, 100 in every stat
  let mew = -1;
  for (let m = 0; m + 28 < rom.length; m++) if (rom[m] === 151 && [1, 2, 3, 4, 5].every((k) => rom[m + k] === 100)) { mew = m; break; }
  const colours = gen1Palettes(rom);
  const banks = rom.length >> 14;
  // pokered's bank by internal index; a game that moved them (Yellow) is found by the picture's own size byte
  const bankOf = (i) => (i === 0x15 ? 1 : i === 0xb6 ? 0x0b : i < 0x1f ? 0x09 : i < 0x4a ? 0x0a : i < 0x74 ? 0x0b : i < 0x99 ? 0x0c : 0x0d);
  const moved = new Map(); // the usual bank → the one that worked
  const at = (bank, ptr) => (bank > 0 && bank < banks && ptr >= 0x4000 && ptr < 0x8000 ? bank * 0x4000 + ptr - 0x4000 : -1);
  const pic = (size, bank, ptr) => {
    const o = at(bank, ptr);
    if (o < 0 || rom[o] !== size) return null;
    const p = gen1Pic(rom, o);
    return p && ((p.w << 4) | p.h) === size ? p : null;
  };
  return {
    gen: 1,
    max: 151,
    sprite(dex) {
      if (!(dex >= 1 && dex <= 151)) return null;
      const e = dex === 151 && mew >= 0 ? mew : base + (dex - 1) * 28;
      if (rom[e] !== dex) return null;
      const size = rom[e + 10];
      const ptr = u16(rom, e + 11);
      const usual = bankOf(internal[dex] || 0);
      let p = pic(size, moved.get(usual) ?? usual, ptr);
      if (!p) {
        for (let b = 1; b < Math.min(banks, 0x40) && !p; b++) {
          p = pic(size, b, ptr);
          if (p) moved.set(usual, b);
        }
      }
      if (!p) return null;
      return paint(gbCanvas(p.tiles, p.w, p.h, 1), 56, 56, colours?.(dex) || GREYS, true);
    },
  };
}

// ---- Gen 2 ---------------------------------------------------------------------------------------------------------------
/**
 * Gen 2 sprites: { gen: 2, max: 251, sprite(dex) } or null. `palettes`: the ROM offset of PokemonPalettes when the app
 * knows it (shared/data/addresses.json › world.rom.pokemonPalettes), else the pictures come in grey.
 */
export function gen2Sprites(rom, palettes = 0) {
  const base = gbBaseStats(rom, 32);
  if (base < 0) return null;
  const banks = rom.length >> 14;
  const at = (bank, ptr) => (bank > 0 && bank < banks && ptr >= 0x4000 && ptr < 0x8000 ? bank * 0x4000 + ptr - 0x4000 : -1);
  // Crystal stores the pictures' banks $36 lower (pokecrystal engine/gfx/load_pics.asm FixPicBank)
  const decode = (dex, table, fix) => {
    const e = table + (dex - 1) * 6;
    const size = rom[base + (dex - 1) * 32 + 0x11];
    const w = size >> 4;
    const h = size & 15;
    if (!w || w > 7 || w !== h) return null;
    const o = at(rom[e] + fix, u16(rom, e + 1));
    if (o < 0) return null;
    const d = gbLz(rom, o, w * h * 16);
    return d && d.length >= w * h * 16 ? { w, h, tiles: d } : null;
  };
  // PicPointers: 251 × { front bank, pointer, back bank, pointer }, found by its shape and checked by decoding
  let table = -1;
  let fix = 0;
  const shape = (o) => {
    for (let i = 0; i < 251; i++) {
      if (i === 200) continue; // (Unown's entry is a dummy – its pictures are in UnownPicPointers)
      const e = o + i * 6;
      const p1 = u16(rom, e + 1);
      const p2 = u16(rom, e + 4);
      if (!rom[e] || !rom[e + 3] || p1 < 0x4000 || p1 >= 0x8000 || p2 < 0x4000 || p2 >= 0x8000) return false;
    }
    return true;
  };
  for (let o = 0; o + 251 * 6 < rom.length && table < 0; o++) {
    const p = u16(rom, o + 1);
    if (p < 0x4000 || p >= 0x8000 || !rom[o] || !shape(o)) continue;
    for (const f of [0, 0x36]) {
      if ([1, 4, 7, 25, 152].every((dex) => decode(dex, o, f))) {
        table = o;
        fix = f;
        break;
      }
    }
  }
  if (table < 0) return null;
  const pals = palettes > 0 && palettes + 252 * 8 <= rom.length ? palettes : 0;
  return {
    gen: 2,
    max: 251,
    sprite(dex) {
      if (!(dex >= 1 && dex <= 251) || dex === 201) return null; // (Unown: one picture per letter, in a table of its own)
      const p = decode(dex, table, fix);
      if (!p) return null;
      const o = pals + dex * 8;
      const pal = pals ? [[255, 255, 255], cgbRgb(u16(rom, o)), cgbRgb(u16(rom, o + 2)), [0, 0, 0]] : GREYS;
      return paint(gbCanvas(p.tiles, p.w, p.h, 2), 56, 56, pal, true);
    },
  };
}

// ---- Gen 3 ---------------------------------------------------------------------------------------------------------------
const GBA = 0x08000000;
const inRom = (rom, p, n = 1) => p >= GBA && p - GBA + n <= rom.length;

/**
 * Gen 3 sprites: { gen: 3, max: 386, sprite(dex) } or null. `toDex`: the internal species index → Dex number
 * (shared/data/gen3_index_to_dex.json map).
 */
export function gen3Sprites(rom, toDex) {
  if (!rom || rom.length < 0x400000) return null;
  const lzAt = (p, size) => inRom(rom, p, 4) && rom[p - GBA] === 0x10 && (u32(rom, p - GBA) >>> 8) >= size;
  // gMonFrontPicTable: { pic, 0x800, species } – gMonPaletteTable: { palette, species, 0 }; both from species 1 on
  let pics = -1;
  let pals = -1;
  const picsAt = (o) => [1, 2, 3, 4, 5, 6, 7, 8].every((i) => u16(rom, o + i * 8 + 4) === 0x800 && u16(rom, o + i * 8 + 6) === i && lzAt(u32(rom, o + i * 8), 0x800));
  const palsAt = (o) => [1, 2, 3, 4, 5, 6, 7, 8].every((i) => u16(rom, o + i * 8 + 4) === i && u16(rom, o + i * 8 + 6) === 0 && lzAt(u32(rom, o + i * 8), 0x20));
  for (let o = 0; o + 0x100 < rom.length && (pics < 0 || pals < 0); o += 4) {
    if (rom[o + 11] !== 0x08 && rom[o + 15] !== 0x08) continue;
    if (pics < 0 && u16(rom, o + 12) === 0x800 && u16(rom, o + 14) === 1 && picsAt(o)) pics = o;
    else if (pals < 0 && u16(rom, o + 12) === 1 && u16(rom, o + 14) === 0 && palsAt(o)) pals = o;
  }
  if (pics < 0 || pals < 0) return null;
  const internal = [];
  for (const [k, v] of Object.entries(toDex || {})) if (v && !internal[v]) internal[v] = Number(k);
  return {
    gen: 3,
    max: 386,
    sprite(dex) {
      const i = internal[dex];
      if (!(dex >= 1 && dex <= 386) || !i) return null;
      const pic = lzDecompress(rom, u32(rom, pics + i * 8) - GBA, 0x800);
      const pal = lzDecompress(rom, u32(rom, pals + i * 8) - GBA, 0x20);
      if (!pic || pic.length < 0x800 || !pal || pal.length < 0x20) return null;
      return paint(tiles4(pic, 0, 64, 64), 64, 64, pal555(pal, 0));
    },
  };
}

// ---- DS ------------------------------------------------------------------------------------------------------------------
/**
 * A DS ROM's file system over `read(offset, length) → Promise<Uint8Array>` – only the parts asked for are read.
 * → { code, file(path) → { start, end } | null }.
 */
export async function dsFiles(read) {
  const h = await read(0, 0x200);
  if (!h || h.length < 0x200) return null;
  const code = String.fromCharCode(...h.subarray(12, 16));
  const fntOff = u32(h, 0x40);
  const fntSize = u32(h, 0x44);
  const fatOff = u32(h, 0x48);
  const fatSize = u32(h, 0x4c);
  if (fntSize < 8 || fntSize > 0x200000 || fatSize > 0x200000) return null;
  const [fnt, fat] = await Promise.all([read(fntOff, fntSize), read(fatOff, fatSize)]);
  if (!fnt || !fat || fnt.length < fntSize || fat.length < fatSize) return null;
  const paths = new Map();
  const walk = (dir, prefix, depth) => {
    const entry = (dir & 0xfff) * 8;
    if (depth > 16 || entry + 8 > fnt.length) return;
    let p = u32(fnt, entry);
    let id = u16(fnt, entry + 4);
    while (p < fnt.length) {
      const len = fnt[p++];
      if (!len) break;
      const n = len & 0x7f;
      const name = String.fromCharCode(...fnt.subarray(p, p + n));
      p += n;
      if (len & 0x80) {
        walk(u16(fnt, p), `${prefix}${name}/`, depth + 1);
        p += 2;
      } else paths.set(prefix + name, id++);
    }
  };
  walk(0xf000, '', 0);
  return {
    code,
    file(path) {
      const id = paths.get(path);
      if (id == null || id * 8 + 8 > fat.length) return null;
      return { start: u32(fat, id * 8), end: u32(fat, id * 8 + 4) };
    },
  };
}

/** A NARC inside the ROM, read lazily: → { count, member(i) → Promise<Uint8Array | null> } or null. */
export async function dsNarc(read, f) {
  if (!f || f.end - f.start < 0x20) return null;
  const head = await read(f.start, 0x1c);
  if (!head || u32(head, 0) !== 0x4352414e || u32(head, 0x10) !== 0x46415442) return null; // 'NARC', 'BTAF'
  const fatSize = u32(head, 0x14);
  const count = u32(head, 0x18);
  if (count > 0x10000 || fatSize !== 12 + count * 8) return null;
  const at = f.start + 0x10;
  const [fatb, fntbHead] = await Promise.all([read(at + 12, count * 8), read(at + fatSize, 8)]);
  if (!fatb || !fntbHead || u32(fntbHead, 0) !== 0x464e5442) return null; // 'BTNF'
  const img = at + fatSize + u32(fntbHead, 4) + 8; // past 'GMIF' and its size
  return {
    count,
    async member(i) {
      if (i < 0 || i >= count) return null;
      const s = u32(fatb, i * 8);
      const e = u32(fatb, i * 8 + 4);
      if (e <= s || e - s > 0x100000 || img + e > f.end) return null;
      return read(img + s, e - s);
    },
  };
}

/** The pixel data of an NCGR ('RGCN'): { w, h (pixels), data, o } or null. */
function ncgr(b) {
  if (!b || b.length < 0x30 || u32(b, 0) !== 0x4e434752 || u32(b, 0x10) !== 0x43484152) return null;
  const h = u16(b, 0x18) * 8;
  const w = u16(b, 0x1a) * 8;
  const o = 0x18 + u32(b, 0x2c);
  if (u32(b, 0x1c) !== 3 || o + (w * h) / 2 > b.length) return null; // (4bpp only)
  return { w, h, data: b, o };
}
/** The first 16 colours of an NCLR ('RLCN'). */
function nclr(b) {
  if (!b || b.length < 0x48 || u32(b, 0) !== 0x4e434c52) return null;
  return pal555(b, 0x28);
}

/** Gen 4's sprite encryption (the games' LCG over the halfwords; Diamond/Pearl from the end, the rest from the start). */
function decrypt4(b, o, n, fromEnd) {
  const out = new Uint8Array(n);
  out.set(b.subarray(o, o + n));
  const words = n >> 1;
  let seed = fromEnd ? u16(out, (words - 1) * 2) : u16(out, 0);
  for (let k = 0; k < words; k++) {
    const i = (fromEnd ? words - 1 - k : k) * 2;
    const v = u16(out, i) ^ (seed & 0xffff);
    out[i] = v & 0xff;
    out[i + 1] = v >> 8;
    seed = (Math.imul(seed, 0x41c64e6d) + 0x6073) >>> 0;
  }
  return out;
}

/**
 * DS sprites over `read`: { gen: 4 | 5, max, sprite(dex) → Promise } or null. Platinum, Diamond/Pearl, HeartGold/
 * SoulSilver, Black/White and Black 2/White 2 (and hacks of them that keep the archive).
 */
export async function dsSprites(read) {
  const fs = await dsFiles(read);
  if (!fs) return null;
  const g = fs.code.slice(0, 3);
  const gen5 = /^IR[ABDE]/.test(g);
  const hgss = /^IP[KG]/.test(g);
  const dp = /^A[DP]A/.test(g);
  const path = gen5 || hgss ? 'a/0/0/4' : fs.file('poketool/pokegra/pl_pokegra.narc') ? 'poketool/pokegra/pl_pokegra.narc' : 'poketool/pokegra/pokegra.narc';
  const narc = await dsNarc(read, fs.file(path));
  if (!narc) return null;
  const max = gen5 ? 649 : 493;
  const per = gen5 ? 20 : 6;
  if (narc.count < max * per) return null;
  const member = async (i) => {
    const b = await narc.member(i);
    return b && b.length && (b[0] === 0x10 || b[0] === 0x11) ? lzDecompress(b) : b;
  };
  if (gen5) {
    // the still picture: four OAM blocks, one after the other in the tiles
    const BLOCKS = [[0, 0, 64, 64], [64, 0, 32, 64], [0, 64, 64, 32], [64, 64, 32, 32]];
    return {
      gen: 5,
      max,
      async sprite(dex) {
        if (!(dex >= 1 && dex <= max)) return null;
        const [pic, palb] = await Promise.all([member(dex * per), member(dex * per + 18)]);
        const c = ncgr(pic);
        const pal = nclr(palb);
        if (!c || !pal || c.w * c.h < 96 * 96) return null;
        const idx = new Uint8Array(96 * 96);
        let tile = 0;
        for (const [bx, by, bw, bh] of BLOCKS) {
          const b = tiles4(c.data, c.o + tile * 32, bw, bh);
          for (let y = 0; y < bh; y++) idx.set(b.subarray(y * bw, y * bw + bw), (by + y) * 96 + bx);
          tile += (bw * bh) / 64;
        }
        return paint(idx, 96, 96, pal);
      },
    };
  }
  return {
    gen: 4,
    max,
    async sprite(dex) {
      if (!(dex >= 1 && dex <= max)) return null;
      // male front (3), else female front (2); the palette (4)
      let pic = await member(dex * per + 3);
      if (!pic || pic.length < 0x30) pic = await member(dex * per + 2);
      const pal = nclr(await member(dex * per + 4));
      const c = ncgr(pic);
      if (!c || !pal || c.w < 80 || c.h < 80) return null;
      const n = (c.w * c.h) >> 1;
      // which way the game encrypted it: the picture's corner is clear (colour 0) – try the game's way first
      let best = null;
      for (const fromEnd of dp ? [true, false] : [false, true]) {
        const d = decrypt4(c.data, c.o, n, fromEnd);
        let clear = 0;
        for (let x = 0; x < 40; x++) if (!d[x]) clear++;
        if (!best || clear > best.clear) best = { d, clear };
        if (clear >= 38) break;
      }
      const idx = new Uint8Array(80 * 80);
      for (let y = 0; y < 80; y++) {
        for (let x = 0; x < 80; x++) {
          const p = y * c.w + x;
          const v = best.d[p >> 1];
          idx[y * 80 + x] = p & 1 ? v >> 4 : v & 15;
        }
      }
      return paint(idx, 80, 80, pal);
    },
  };
}

/**
 * The sprites of a ROM: `system` 'gb' | 'gbc' | 'gba' | 'nds'; `rom` the whole file (Game Boy, GBA) or `read` for a
 * DS ROM; `tables` { gen1, gen3 } index maps and `palettes2` (Gen 2's PokemonPalettes offset, if known).
 * → { gen, max, sprite(dex) → pixels | Promise<pixels> } or null.
 */
export async function romSprites({ system, rom, read, tables = {}, palettes2 = 0 }) {
  if (system === 'nds') return read ? dsSprites(read) : null;
  if (!rom) return null;
  if (system === 'gba') return gen3Sprites(rom, tables.gen3);
  // a Game Boy game: Gen 1's base stats are 28 bytes, Gen 2's 32
  return gen1Sprites(rom, tables.gen1) || gen2Sprites(rom, palettes2);
}
