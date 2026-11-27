#!/usr/bin/env node
// TeaVM 0.16.0's JavaScript printer leaves out the parentheses around the right operand of + and * when that operand
// has the same precedence: Java `t * (n / 10.0)` is printed as `t * n / 10.0`, `a + (b - c)` as `a + b - c`. For
// integers TeaVM wraps every operation in `(… | 0)`, so only double arithmetic is hit – but there the result can
// differ in the last bit (found by randomizer/test/compare.mjs: UPR's trainer moveset weights came out as 3.6 instead
// of 3.5999999999999996 and a Gen 3 ROM differed from the desktop's).
//
// This script builds teavm-core 0.16.0-sd1 = the official jar with StatementRenderer recompiled from the official
// source with that one switch fixed (the right operand of + and * gets the next precedence, like - and /), into a
// local Maven folder (randomizer/build/teavm-repo) that build.gradle.kts substitutes for teavm-core.
//   node randomizer/teavm-fix.mjs     (run by randomizer/build.mjs)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const V = '0.16.0';
const FIX = `${V}-sd1`;
const JAVA_HOME = process.env.JAVA_HOME || '/opt/homebrew/opt/openjdk@21';
const dl = join(here, '_upr', 'teavm');
const base = `https://repo1.maven.org/maven2/org/teavm/teavm-core/${V}/teavm-core-${V}`;
const SHA = {
  // SHA-1 as published next to each file on Maven Central
  jar: '4159a3ed65be0d50af151b488ae721179c306f76',
  'sources.jar': '8fa5f6d817e49cb55808ac36f5d34b276fdff673',
};
mkdirSync(dl, { recursive: true });
const get = (suffix) => {
  const f = join(dl, `teavm-core-${V}${suffix === 'jar' ? '.jar' : suffix === 'pom' ? '.pom' : '-' + suffix}`);
  if (!existsSync(f)) execFileSync('curl', ['-sfL', '-o', f, `${base}${suffix === 'jar' ? '.jar' : suffix === 'pom' ? '.pom' : '-' + suffix}`]);
  if (SHA[suffix]) {
    const s = createHash('sha1').update(readFileSync(f)).digest('hex');
    if (s !== SHA[suffix]) throw new Error(`teavm-core ${suffix}: SHA-1 ${s}, expected ${SHA[suffix]}`);
  }
  return f;
};
const jar = get('jar');
// the published jars use TeaVM's relocated copy of hppc (org.teavm.hppc)
const hppc = join(dl, `teavm-relocated-libs-hppc-${V}.jar`);
if (!existsSync(hppc)) execFileSync('curl', ['-sfL', '-o', hppc, `https://repo1.maven.org/maven2/org/teavm/teavm-relocated-libs-hppc/${V}/teavm-relocated-libs-hppc-${V}.jar`]);
if (createHash('sha1').update(readFileSync(hppc)).digest('hex') !== 'd7b3043e84b9202a5f252df6322271a30de3a5a3') throw new Error('teavm-relocated-libs-hppc: SHA-1 mismatch');
const sources = get('sources.jar');
const pom = get('pom');

const work = join(here, 'build', 'teavm-fix');
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'src'), { recursive: true });
const rel = 'org/teavm/backend/javascript/rendering/StatementRenderer.java';
execFileSync('unzip', ['-q', '-o', sources, rel, '-d', join(work, 'src')]);
const file = join(work, 'src', rel);
let s = readFileSync(file, 'utf8');
const from = `        a.run();

        writer.ws().append(infixText).ws();

        switch (operation) {
            case ADD:
            case MULTIPLY:
            case AND:`;
const to = `        a.run();

        writer.ws().append(infixText).ws();

        // souldew fix: + and * are not associative for doubles – a right operand of the same precedence keeps its
        // parentheses (was: same precedence as the left operand)
        switch (operation) {
            case AND:`;
if (s.split(from).length !== 2) throw new Error('StatementRenderer: patch location not found (other TeaVM version?)');
s = s.replace(from, to).replace(/com\.carrotsearch\.hppc/g, 'org.teavm.hppc');
writeFileSync(file, s);

mkdirSync(join(work, 'classes'), { recursive: true });
execFileSync(join(JAVA_HOME, 'bin', 'javac'), ['-nowarn', '--release', '11', '-cp', `${jar}:${hppc}`, '-d', join(work, 'classes'), file], { stdio: 'inherit' });
const outDir = join(here, 'build', 'teavm-repo', 'org', 'teavm', 'teavm-core', FIX);
mkdirSync(outDir, { recursive: true });
const outJar = join(outDir, `teavm-core-${FIX}.jar`);
copyFileSync(jar, outJar);
const classes = readdirSync(join(work, 'classes', 'org/teavm/backend/javascript/rendering')).map((c) => `org/teavm/backend/javascript/rendering/${c}`);
execFileSync(join(JAVA_HOME, 'bin', 'jar'), ['uf', outJar, ...classes], { cwd: join(work, 'classes') });
writeFileSync(join(outDir, `teavm-core-${FIX}.pom`), readFileSync(pom, 'utf8').replace(`<version>${V}</version>`, `<version>${FIX}</version>`));
console.log(`teavm-core ${FIX}: ${classes.length} classes replaced → randomizer/build/teavm-repo`);
