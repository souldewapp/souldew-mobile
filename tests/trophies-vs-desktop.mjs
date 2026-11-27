// Trophies, phone vs desktop: the phone's runs and docs (its store folder) in the desktop's data layout in the desktop's data layout → the desktop server's own trophy code → the same summary
// usage: DESK=<souldew desktop checkout> node tests/trophies-vs-desktop.mjs <app store folder> <empty scratch folder>
// prints the same summary the in-app dump (achievements unlocked, progress, medals, dex, points) prints – compare both.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
const [ST, OUT] = process.argv.slice(2);
const runs = JSON.parse(readFileSync(`${ST}/runs.json`, 'utf8'));
const phone = JSON.parse(readFileSync(`${ST}/trophies.json`, 'utf8'));
const slots = {};
const hex = (s) => (/^[a-f0-9]{8}$/.test(s) ? s : [...s].reduce((h, c) => (Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0), 2166136261).toString(16).padStart(8, '0'));
for (const m of runs) {
  const id = hex(m.id);
  mkdirSync(`${OUT}/runs/${id}`, { recursive: true });
  const createdAt = typeof m.createdAt === 'number' ? new Date(m.createdAt).toISOString() : m.createdAt;
  writeFileSync(`${OUT}/runs/${id}/run.json`, JSON.stringify({ ...m, id, createdAt }));
  const doc = `${ST}/runs/${m.id}/doc.json`;
  if (existsSync(doc)) writeFileSync(`${OUT}/runs/${id}/doc.json`, readFileSync(doc));
  slots[id] = m.me || 'p1';
}
process.env.SLS_DATA_DIR = OUT;
const { syncTrophies } = await import(`${process.env.DESK}/server/lib/trophies.mjs`);
const { POINTS } = await import(`${process.env.DESK}/shared/trophies.mjs`);
const seen = Object.keys(phone.seen || {}).map(Number);
const tr = syncTrophies({ slots, seen, moments: (phone.moments || []).map((x) => ({ ...x, runId: x.runId ? hex(x.runId) : null })) });
const ok = tr.achievements.filter((a) => a.ok);
console.log(JSON.stringify({ ok: ok.map((a) => a.id).sort(), progress: tr.achievements.filter((a) => !a.ok && a.n > 0).map((a) => `${a.id}:${a.n}/${a.target}`).sort(), medals: tr.medals.map((m) => `${m.id}:${m.tier}:${m.value}`), caught: tr.totals.caught, seen: tr.totals.seen, points: ok.reduce((s, a) => s + POINTS[a.rarity], 0) }));
