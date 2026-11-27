#!/usr/bin/env node
// Determinism check: the phone's randomizer (web/rando/upr.js, TeaVM) against the desktop's PokeRandoZX.jar +
// SoulLinkBridge on the JVM – same ROM, same settings (the desktop's presets via shared/randomizer-options.mjs),
// same seed → the SHA-1 of the output ROM must be identical.
//
//   DESK=<souldew desktop 2.6.0 checkout> JAVA=<java> node randomizer/test/compare.mjs <rom> <presetId|file.properties> <seed>[,<seed>…]
//
// Prints one JSON line per seed: {rom, preset, seed, phone, desktop, same, msPhone, msDesktop, warnings}.
// Output ROMs go to a temporary folder next to the ROM's copy only while comparing and are deleted again.
import { readFileSync, writeFileSync, openSync, readSync, closeSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const DESK = process.env.DESK;
const JAVA = process.env.JAVA || 'java';
const [romArg, presetArg, seedsArg] = process.argv.slice(2);
if (!romArg || !presetArg || !seedsArg) {
  console.error('usage: compare.mjs <rom> <presetId|file.properties> <seed[,seed…]>');
  process.exit(2);
}
const rom = resolve(romArg);
const ext = extname(rom).slice(1).toLowerCase();

const upr = await import(join(root, 'web', 'rando', 'upr.js'));
upr.loadResources(new Int8Array(readFileSync(join(root, 'web', 'rando', 'upr-res.bin'))));
if (!process.env.JAVA_BLZ) upr.setBlz((await import(join(root, 'web', 'rando', 'blz.js'))).blzEncode);

const fd = openSync(rom, 'r');
const size = statSync(rom).size;
const src = {
  size,
  read(pos, len) {
    const b = Buffer.alloc(len);
    readSync(fd, b, 0, len, pos);
    return new Int8Array(b.buffer, b.byteOffset, len);
  },
};

const info = JSON.parse(upr.info(src, ext));
if (info.error) throw new Error(info.error);
let props;
if (presetArg.endsWith('.properties')) props = readFileSync(presetArg, 'utf8');
else {
  const { PRESETS, buildValues, toProperties } = await import(join(DESK, 'shared', 'randomizer-options.mjs'));
  const p = PRESETS.find((x) => x.id === presetArg);
  if (!p) throw new Error(`no preset ${presetArg}`);
  props = toProperties(buildValues(p.values, info.generation));
}

/** The phone's output plan applied onto the original → the file's SHA-1 (what the shell does natively). */
function compose(out) {
  const buf = Buffer.alloc(out.size);
  for (const s of out.segments) {
    if (s.data) Buffer.from(s.data.buffer, s.data.byteOffset, s.data.length).copy(buf, s.dst);
    else readSync(fd, buf, s.dst, s.len, s.src);
  }
  return buf;
}

const tmp = mkdtempSync(join(tmpdir(), 'sd-rnd-'));
try {
  const propsFile = join(tmp, 's.properties');
  writeFileSync(propsFile, props);
  for (const seed of seedsArg.split(',')) {
    let t = Date.now();
    const r = JSON.parse(upr.randomize(src, ext, props, seed, null));
    const msPhone = Date.now() - t;
    let phone = null;
    if (!r.error) phone = createHash('sha1').update(compose(upr.takeOutput())).digest('hex');
    let desktop = null;
    let msDesktop = null;
    if (DESK) {
      const out = join(tmp, `d.${ext}`);
      t = Date.now();
      const so = execFileSync(JAVA, ['-Xmx1g', '-Djava.awt.headless=true', '-Dfile.encoding=UTF-8', '-cp', `${DESK}/tools/upr/PokeRandoZX.jar:${DESK}/tools/upr-bridge`,
        'SoulLinkBridge', 'randomize', rom, out, propsFile, seed, join(tmp, 'd.log'), join(tmp, 'd.json')], { cwd: `${DESK}/tools/upr`, maxBuffer: 1 << 26 }).toString();
      msDesktop = Date.now() - t;
      if (/^@@DONE/m.test(so)) desktop = createHash('sha1').update(readFileSync(out)).digest('hex');
      rmSync(out, { force: true });
    }
    console.log(JSON.stringify({ rom: basename(rom), preset: basename(presetArg), seed, phone, desktop, same: !!phone && phone === desktop, msPhone, msDesktop,
      check: r.check, warnings: r.warnings, error: r.error, io: r.io }));
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
  closeSync(fd);
}
