#!/usr/bin/env node
// Which of the app's texts have no translation? Collects every t('key', 'English') in web/ (the mobile views and
// libs, not the synced desktop modules' own keys that the desktop dictionaries carry) and checks each language:
// the desktop dictionary (web/i18n/<lang>.json) or the app's own (web/i18n/mobile-<lang>.json).
//   node tests/i18n-audit.mjs [--json <file>]   → missing keys per language (exit 1 if any)
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const files = ['app.mjs', ...readdirSync(join(web, 'views')).map((f) => `views/${f}`), ...readdirSync(join(web, 'lib')).map((f) => `lib/${f}`)].filter((f) => f.endsWith('.mjs'));
const keys = new Map();
const re = /\bt\(\s*'([\w-]+\.[\w.-]+)'\s*,\s*'((?:[^'\\]|\\.)*)'/g;
for (const f of files) {
  const s = readFileSync(join(web, f), 'utf8');
  for (const m of s.matchAll(re)) if (!keys.has(m[1])) keys.set(m[1], { en: m[2].replace(/\\'/g, "'"), file: f });
}
const dict = (f) => {
  try {
    return JSON.parse(readFileSync(join(web, 'i18n', f), 'utf8'));
  } catch {
    return {};
  }
};
const out = {};
let missing = 0;
for (const lang of ['de', 'fr', 'es', 'it']) {
  const d = { ...dict(`${lang}.json`), ...dict(`mobile-${lang}.json`) };
  out[lang] = [...keys].filter(([k]) => !(k in d)).map(([k, v]) => ({ key: k, en: v.en, file: v.file }));
  missing += out[lang].length;
}
const j = process.argv.indexOf('--json');
if (j > 0) writeFileSync(process.argv[j + 1], JSON.stringify(out, null, 1));
for (const [lang, list] of Object.entries(out)) console.log(`${lang}: ${list.length} missing${list.length ? ' – ' + list.slice(0, 12).map((x) => x.key).join(', ') + (list.length > 12 ? ' …' : '') : ''}`);
console.log(`${keys.size} keys in the app`);
process.exit(missing ? 1 : 0);
