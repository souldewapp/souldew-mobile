#!/usr/bin/env node
// Universal Pokemon Randomizer ZX for the phone, step 2: TeaVM (Gradle) → web/rando/upr.js + upr-res.bin.
//   node randomizer/prepare.mjs && node randomizer/build.mjs
// (teavm-fix.mjs first: teavm-core with the parenthesis fix, see there)
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const JAVA_HOME = process.env.JAVA_HOME || '/opt/homebrew/opt/openjdk@21';
execFileSync('node', [join(here, 'teavm-fix.mjs')], { stdio: 'inherit', env: { ...process.env, JAVA_HOME } });
execFileSync('gradle', ['-q', '--console=plain', 'generateJavaScript'], { cwd: here, stdio: 'inherit', env: { ...process.env, JAVA_HOME } });
const out = join(here, '..', 'web', 'rando');
mkdirSync(out, { recursive: true });
copyFileSync(join(here, 'build', 'gradle', 'generated', 'teavm', 'js', 'upr.js'), join(out, 'upr.js'));
copyFileSync(join(here, 'build', 'upr-res.bin'), join(out, 'upr-res.bin'));
console.log(`web/rando/upr.js ${(statSync(join(out, 'upr.js')).size / 1e6).toFixed(2)} MB, upr-res.bin ${(statSync(join(out, 'upr-res.bin')).size / 1e3).toFixed(0)} kB`);
