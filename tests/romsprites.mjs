// The sprite decoder (web/lib/spritedec.mjs) against real ROMs, without the app: every species of each game decoded,
// counted and drawn on a contact sheet to look at.
//   node tests/romsprites.mjs <out folder> <rom> [<rom> …]      (a DS ROM may also come on stdin: - )
// ROMs are only read. Nothing is written but the sheets (<out>/<rom name>.png).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { romSprites } from '../web/lib/spritedec.mjs';
import { identifyRom } from '../web/shared/romid.mjs';
import { findEntry } from '../web/shared/live/parse.mjs';
import { romOffset } from '../web/shared/worldgb.mjs';

const root = new URL('../web/shared/data/', import.meta.url);
const json = (f) => JSON.parse(fs.readFileSync(new URL(f, root), 'utf8'));
const tables = { gen1: json('gen1_index_to_dex.json').map, gen3: json('gen3_index_to_dex.json').map };
const addresses = json('addresses.json');

const crcT = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc = (b) => {
  let c = -1;
  for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  const chunk = (t, d) => {
    const td = Buffer.concat([Buffer.from(t), d]);
    const out = Buffer.alloc(td.length + 8);
    out.writeUInt32BE(d.length, 0);
    td.copy(out, 4);
    out.writeUInt32BE(crc(td), td.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function sheet(file, sprites, cols = 25, cell = 100) {
  const rows = Math.ceil(sprites.length / cols);
  const W = cols * cell;
  const H = rows * cell;
  const out = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) out.set([58, 62, 70, 255], i * 4);
  sprites.forEach((s, i) => {
    const cx = (i % cols) * cell;
    const cy = Math.floor(i / cols) * cell;
    if (!s) { // a missing sprite: a red cross
      for (let k = 30; k < 70; k++) out.set([200, 60, 60, 255], ((cy + k) * W + cx + k) * 4), out.set([200, 60, 60, 255], ((cy + k) * W + cx + 99 - k) * 4);
      return;
    }
    const ox = cx + ((cell - s.w) >> 1);
    const oy = cy + ((cell - s.h) >> 1);
    for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      const si = (y * s.w + x) * 4;
      if (s.px[si + 3]) out.set([s.px[si], s.px[si + 1], s.px[si + 2], 255], ((oy + y) * W + ox + x) * 4);
    }
  });
  fs.writeFileSync(file, png(W, H, out));
}

const [outDir, ...roms] = process.argv.slice(2);
if (!outDir || !roms.length) {
  console.error('node tests/romsprites.mjs <out folder> <rom> [<rom> …]');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });
let failed = false;
for (const file of roms) {
  let rom;
  if (file === '-') {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    rom = new Uint8Array(Buffer.concat(chunks));
  } else rom = new Uint8Array(fs.readFileSync(file));
  const h = identifyRom(rom.subarray(0, 0x200), path.extname(file));
  const entry = h && findEntry(addresses, { platform: h.system, code: h.code, title: h.title });
  const palettes2 = romOffset(entry?.world?.rom?.pokemonPalettes ?? -1);
  const t0 = performance.now();
  const read = async (off, len) => rom.subarray(off, off + len);
  const src = await romSprites({ system: h?.system === 'gbc' ? 'gbc' : h?.system, rom, read, tables, palettes2 });
  const tFind = performance.now() - t0;
  if (!src) {
    console.log(`${path.basename(file)}: no sprites found`);
    failed = true;
    continue;
  }
  const out = [];
  let ok = 0;
  const t1 = performance.now();
  for (let dex = 1; dex <= src.max; dex++) {
    const s = await src.sprite(dex);
    out.push(s);
    if (s) ok++;
  }
  const name = path.basename(file === '-' ? 'stdin' : file).replace(/\.[a-z]+$/i, '');
  sheet(path.join(outDir, `${name}.png`), out);
  const missing = out.map((s, i) => (s ? 0 : i + 1)).filter(Boolean);
  console.log(`${name}: Gen ${src.gen}, ${ok}/${src.max} sprites (tables ${tFind.toFixed(0)} ms, all sprites ${(performance.now() - t1).toFixed(0)} ms)${missing.length ? `, none for #${missing.slice(0, 20).join(", #")}${missing.length > 20 ? ` … (${missing.length})` : ""}` : ''}`);
  // (Unown has a picture per letter in a table of its own: no sprite for it is expected)
  if (missing.some((d) => d !== 201)) failed = true;
}
process.exit(failed ? 1 : 0);
