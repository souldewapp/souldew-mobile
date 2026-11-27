// A game's picture for the library and the run cards. The app ships no box art (no Nintendo or Pokémon artwork in the
// app – App Store guideline 5.2.1, Google Play's IP policy alike): a DS game shows its own banner icon from the
// player's ROM (every DS ROM has one: 32×32, 16 colours, at the offset the header names – hacks and other regions keep
// or bring their own), anything else the plain cartridge with the game's name (views/cart.mjs).
import { bytes } from './native.mjs';

/** The bundled box art of a library ROM – there is none (kept for the callers: the cartridge, the launch stage). */
export function catalogCover() {
  return null;
}

// ---- the DS banner ---------------------------------------------------------------------------------------------------------
const banners = new Map(); // rom id → Promise<{ icon, title } | null>
const LANGS = { ja: 0, en: 1, fr: 2, de: 3, it: 4, es: 5 };

/** Decodes the banner of a DS ROM: icon (4bpp, 4×4 tiles of 8×8, palette BGR555, colour 0 clear) and title. */
export function decodeBanner(b, lang = 'en') {
  if (!b || b.length < 0x840) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const version = v.getUint16(0, true);
  if (![1, 2, 3, 0x103].includes(version)) return null;
  const pal = [];
  for (let i = 0; i < 16; i++) {
    const c = v.getUint16(0x220 + i * 2, true);
    pal.push([(c & 31) * 255 / 31, ((c >> 5) & 31) * 255 / 31, ((c >> 10) & 31) * 255 / 31].map(Math.round));
  }
  const px = new Uint8ClampedArray(32 * 32 * 4);
  let used = 0;
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const tile = (y >> 3) * 4 + (x >> 3);
      const p = (y & 7) * 8 + (x & 7);
      const byte = b[0x20 + tile * 32 + (p >> 1)];
      const idx = p & 1 ? byte >> 4 : byte & 15;
      if (!idx) continue;
      used++;
      const o = (y * 32 + x) * 4;
      px[o] = pal[idx][0], px[o + 1] = pal[idx][1], px[o + 2] = pal[idx][2], px[o + 3] = 255;
    }
  }
  if (used < 16) return null; // an empty icon (homebrew, a wiped banner)
  const title = (k) => {
    let s = '';
    for (let i = 0; i < 128; i++) {
      const c = v.getUint16(0x240 + k * 0x100 + i * 2, true);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  };
  const name = title(LANGS[lang] ?? 1) || title(1);
  return { pixels: px, title: name.split('\n').filter(Boolean) };
}

/** The banner of a DS ROM in the library as { icon: data URL (32×32), title: [lines] }, or null. Cached per ROM. */
export function ndsBanner(romId, lang = document.documentElement.lang || 'en') {
  const key = `${romId}:${lang}`;
  if (!banners.has(key)) {
    banners.set(key, (async () => {
      const hdr = new Uint8Array(await bytes(`/_n/romrange?id=${encodeURIComponent(romId)}&off=0&len=512`));
      const off = hdr.length >= 0x6c ? new DataView(hdr.buffer).getUint32(0x68, true) : 0;
      if (!off) return null;
      const b = new Uint8Array(await bytes(`/_n/romrange?id=${encodeURIComponent(romId)}&off=${off}&len=${0x840}`));
      const d = decodeBanner(b, lang);
      if (!d) return null;
      const c = document.createElement('canvas');
      c.width = c.height = 32;
      c.getContext('2d').putImageData(new ImageData(d.pixels, 32, 32), 0, 0);
      return { icon: c.toDataURL('image/png'), title: d.title };
    })().catch(() => null));
  }
  return banners.get(key);
}
