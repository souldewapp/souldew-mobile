#!/usr/bin/env node
// Copies the parts of souldew desktop the mobile app runs unchanged into web/: the live RAM readers and data tables
// (shared/), the run logic (web/lib/run.mjs, doc.mjs, data.mjs, i18n), the translations, the fonts, Preact + htm and
// the ROM test plans. Tracking on mobile then behaves exactly like on the desktop – same code, same tables.
//
//   node scripts/sync-desktop.mjs [<souldew desktop checkout>]   (default: $SOULDEW_DESKTOP or ../souldew)
//
// Files the mobile app replaces (web/lib/api.mjs: the local "server") are never overwritten.
import { cpSync, mkdirSync, readdirSync, existsSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = resolve(process.argv[2] || process.env.SOULDEW_DESKTOP || join(root, '..', 'souldew'));
if (!existsSync(join(src, 'shared', 'live', 'parse.mjs'))) {
  console.error(`not a souldew desktop checkout: ${src}`);
  process.exit(2);
}
const web = join(root, 'web');
const copy = (from, to) => {
  mkdirSync(dirname(join(web, to)), { recursive: true });
  cpSync(join(src, from), join(web, to), { recursive: true });
};
// npm packages (mqtt, htm): a checkout without node_modules (a bare `git worktree add` of a release tag) keeps our
// vendored copies – but only while the desktop's lockfile pins the same version we copied last time
const lockVersion = (name) => JSON.parse(readFileSync(join(src, 'package-lock.json'), 'utf8')).packages?.[`node_modules/${name}`]?.version;
const VENDORED = { mqtt: '5.16.1', htm: '3.1.1' };
const copyPackage = (name, from, to) => {
  if (existsSync(join(src, from))) return copy(from, to);
  if (lockVersion(name) !== VENDORED[name]) {
    console.error(`${from} missing and the desktop wants ${name} ${lockVersion(name)} (ours: ${VENDORED[name]}) – run npm ci in ${src}`);
    process.exit(2);
  }
  console.log(`(${name} ${VENDORED[name]}: no node_modules in the checkout, keeping web/${to})`);
};

rmSync(join(web, 'shared'), { recursive: true, force: true });
copy('shared', 'shared');
for (const f of ['run.mjs', 'doc.mjs', 'data.mjs']) copy(`web/lib/${f}`, `lib/${f}`);
// (errors.mjs and the test runner need the desktop's fast-player support – a checkout without it keeps ours)
if (readFileSync(join(src, 'web', 'lib', 'errors.mjs'), 'utf8').includes('nativeMissing')) copy('web/lib/errors.mjs', 'lib/errors.mjs');
// (3.0: errors.mjs names the computer – "Search my Mac / PC"; platform.mjs reads it from the browser on a phone)
if (existsSync(join(src, 'web', 'lib', 'platform.mjs'))) copy('web/lib/platform.mjs', 'lib/platform.mjs');
// SoulLink: the desktop's sync (WebRTC via Trystero + MQTT relays) and invite codes, unchanged – the iPhone joins the
// same rooms as the desktop app; trophies: the medal art and the texts (the rules are shared/trophies.mjs)
for (const f of ['sync.mjs', 'invitecode.mjs', 'trophytexts.mjs']) copy(`web/lib/${f}`, `lib/${f}`);
// 2.8–3.0, the play view's helpers without UI: deaths shown when the game shows them (reveal.mjs), the "got away?"
// question queue (missed.mjs), the host's signed rules of a SoulLink (hostrules.mjs – its server half, signing with
// the run's key, is lib/api.mjs's /api/runs/:id/rules on the phone), the link-battle score (wager.mjs headToHead)
// (+ rock-paper-scissors: its commit–reveal hub on the run's peer channel and the hands' pixel art)
for (const f of ['reveal.mjs', 'missed.mjs', 'hostrules.mjs', 'wager.mjs', 'worldrps.mjs', 'worldart.mjs']) if (existsSync(join(src, 'web', 'lib', f))) copy(`web/lib/${f}`, `lib/${f}`);
// 3.0 multiplayer (docs/MULTIPLAYER.md), its page half unchanged: link sessions (trades, battles, the result read from
// every seat, wagers paid into the game) – the phone answers their /api/link calls and runs their link host itself
// (lib/link.mjs, core/sdlink.c); Shared World (partners walking in your game: the overlay, its sprites from the ROM, the
// DS field) – drawn over the phone's game picture (lib/world.mjs)
for (const f of ['linksession.mjs', 'linkresult.mjs', 'wagerpay.mjs', 'bytes.mjs', 'diag.mjs', 'sharedworld.mjs', 'worldoverlay.mjs', 'worldds.mjs', 'worldui.mjs', 'togetheroverlay.mjs', 'togetherart.mjs']) copy(`web/lib/${f}`, `lib/${f}`);
// medals.mjs: ours carries the centring fix (emblems sat one pixel right and down of the medal's middle in desktop
// 2.5.0) – copied again once the desktop has it
if (/const CX = 11;/.test(readFileSync(join(src, 'web', 'lib', 'medals.mjs'), 'utf8'))) copy('web/lib/medals.mjs', 'lib/medals.mjs');
// 3.0 community + souldew+ on the phone: the cosmetics layer (skins, banners, nameplates, frames, the pack client and its
// format – lib/cosmetics/, the engines are app code, the premium content only ever comes in the signed pack), "Your
// handheld" and the 3D launch (lib/handheld/, three.js, the free sticker atlas), the profile's pure helpers (most
// trusted, the showcase pickers, the editor's draft, trophy catalog ids) and the service answers' cleaner (the desktop's
// server/lib/accounts/clean.mjs – pure, its shared/ imports pointed at /shared/). The phone's own halves: lib/account.mjs
// (what the desktop's local server does, through the shell), lib/api.mjs /api/plus/* (ios/Sources/Plus.swift).
if (existsSync(join(src, 'web', 'lib', 'cosmetics', 'index.mjs'))) {
  for (const d of ['cosmetics', 'handheld']) {
    rmSync(join(web, 'lib', d), { recursive: true, force: true });
    copy(`web/lib/${d}`, `lib/${d}`);
  }
  rmSync(join(web, 'lib', 'cosmetics', 'README.md'), { force: true });
  rmSync(join(web, 'vendor', 'three'), { recursive: true, force: true });
  copy('web/vendor/three', 'vendor/three');
  rmSync(join(web, 'assets', 'handheld'), { recursive: true, force: true });
  copy('web/assets/handheld', 'assets/handheld');
  copy('web/cosmetics-sandbox.html', 'cosmetics-sandbox.html');
  for (const f of ['cosmetics.css', 'handheld.css']) copy(`web/${f}`, `desk/${f}`);
  for (const f of ['trusted.mjs', 'showcasepick.mjs', 'profiledraft.mjs', 'achievementids.mjs', 'favourites.mjs']) copy(`web/lib/${f}`, `lib/${f}`);
  mkdirSync(join(web, 'lib', 'acct'), { recursive: true });
  writeFileSync(join(web, 'lib', 'acct', 'clean.mjs'), readFileSync(join(src, 'server', 'lib', 'accounts', 'clean.mjs'), 'utf8').replaceAll("'../../../shared/", "'/shared/"));
  // the launch stage, unchanged but for its one desktop import (the library's covers – ./launchcover.mjs on the phone)
  writeFileSync(join(web, 'views', 'launchstage.mjs'), readFileSync(join(src, 'web', 'views', 'launchstage.mjs'), 'utf8').replace("from './library.mjs'", "from './launchcover.mjs'"));
}
mkdirSync(join(web, 'vendor'), { recursive: true });
copy('web/vendor/trystero-nostr.min.js', 'vendor/trystero-nostr.min.js');
copyPackage('mqtt', 'node_modules/mqtt/dist/mqtt.esm.js', 'vendor/mqtt.esm.js');
for (const f of readdirSync(join(src, 'web', 'i18n'))) copy(`web/i18n/${f}`, `i18n/${f}`);
mkdirSync(join(web, 'fonts'), { recursive: true });
for (const f of readdirSync(join(src, 'web', 'assets', 'fonts')).filter((x) => /\.(woff2|ttf|txt)$/.test(x))) copy(`web/assets/fonts/${f}`, `fonts/${f}`);
copyPackage('htm', 'node_modules/htm/preact/standalone.module.js', 'vendor/htm-preact.mjs');
// ROM test plans (scripts/rom-matrix): the in-app test runner plays a game to its first catch with them
rmSync(join(web, 'test', 'plans'), { recursive: true, force: true });
copy('scripts/rom-matrix/plans', 'test/plans');
const page = readFileSync(join(src, 'scripts', 'rom-matrix', 'page.mjs'), 'utf8');
if (page.includes('const NATIVE')) writeFileSync(join(web, 'test', 'page.mjs'), page);
const plans = readFileSync(join(src, 'scripts', 'rom-matrix', 'plans.mjs'), 'utf8');
// (the Red plan lives in plans.mjs itself – exported as JSON for the browser)
const red = /const RED = (\{[\s\S]*?\n\});/.exec(plans)[1];
const gen1Pos = /const gen1Pos = '([^']+)'/.exec(plans)[1];
writeFileSync(join(web, 'test', 'plans', 'red.json'), JSON.stringify(new Function('gen1Pos', `return (${red});`)(gen1Pos), null, 1));
// covers: none. The desktop's box art (libretro-thumbnails: Nintendo and Pokémon artwork) stays out of the apps – the
// library and the run cards show the cartridge, a DS game its own banner from the player's ROM (lib/covers.mjs)
rmSync(join(web, 'covers'), { recursive: true, force: true });
// the link host (trades, battles, raids – docs/MULTIPLAYER.md): its C sources unchanged into core/link/native/, built
// into the app in-process (core/link/: the desktop's stdio IPC replaced by calls, core/sdlink.c) – every peer must run
// the same code for the consoles to stay identical
{
  const nat = join(root, 'core', 'link', 'native');
  rmSync(nat, { recursive: true, force: true });
  for (const d of ['link-host', 'common']) {
    mkdirSync(join(nat, d), { recursive: true });
    for (const f of readdirSync(join(src, 'native', d)).filter((x) => /\.(c|cpp|h)$/.test(x))) cpSync(join(src, 'native', d, f), join(nat, d, f));
  }
  mkdirSync(join(nat, 'ctr-host'), { recursive: true });
  cpSync(join(src, 'native', 'ctr-host', 'ffsound.h'), join(nat, 'ctr-host', 'ffsound.h'));
}
const head = (cmd) => {
  try {
    // (a worktree's .git is a file – ask git; a tag when the commit has one)
    return execFileSync('git', ['-C', src, 'describe', '--tags', '--always', '--long'], { encoding: 'utf8' }).trim();
  } catch {
    try {
      return readFileSync(join(src, '.git', 'HEAD'), 'utf8').trim();
    } catch {
      return cmd;
    }
  }
};
writeFileSync(join(web, 'shared', 'SYNCED.txt'), `souldew desktop ${JSON.parse(readFileSync(join(src, 'package.json'), 'utf8')).version} (${head('?')})\n`);
console.log(`synced from ${src}`);
