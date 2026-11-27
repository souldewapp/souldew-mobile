// The app's home tabs: runs (Läufe), the ROM library (Bibliothek), settings (Mehr) – and the new-run sheet.
import { html, useState, useEffect, useMemo } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { useApp, useStore, useDoc, Sheet, Dialog, toast, gameName, SYS_LABEL, ago, loadDoc, forgetDoc } from '../lib/ui.mjs';
import { state, saveLibrary, saveRuns, saveSettings, romById, delKey } from '../lib/store.mjs';
import { call, platform } from '../lib/native.mjs';
import { runStats, levelCap, live, locationChoices, profileOf, RULE_PRESETS, encounter, progression } from '../lib/run.mjs';
import { NuzlockeRules, TypeHelpRule, LivesRule, BallsRule } from './rules.mjs';
import { NEW_RUN_RULES } from '/shared/rules.mjs';
import { gameById, catalog, genFromSystem } from '../lib/data.mjs';
import { identifyRom, matchCatalog } from '/shared/romid.mjs';
import { b64, bytes } from '../lib/native.mjs';
import { describePatch, applyPatch } from '/shared/patchers.mjs';
import { crc32 } from '/shared/checksum.mjs';
import { liveSupported } from '../lib/live.mjs';
import { nativeChrome, useChrome } from '../lib/chrome.mjs';
import { meIn, isSoulLink, newRunIdentity } from '../lib/soullink.mjs';
import { HostForm, JoinFlow } from './soullink.mjs';
import { AccountSection } from './account.mjs';
import { Cart } from './cart.mjs';
import { forgetRomSprites } from '../lib/romsprites.mjs';
import { AboutLinks, AccountPrivacyNote } from './about.mjs';
import { RandomizerSection, RandoProgress, useRando, useRomInfo } from './rando.mjs';
import { buildRandomized, registerRandomized, saveRunData, forgetRandomized } from '../lib/rando.mjs';
import { buildValues } from '/shared/randomizer-options.mjs';

/** A tab's native bars (iOS): large title, its buttons and the "continue" card above the tabs. */
export function useTabChrome(tab, title, actions = []) {
  const { runs } = useStore();
  const { startRun } = useApp();
  const last = [...runs].filter((r) => romById(r.romId)).sort((a, b) => (b.lastPlayed || b.createdAt || 0) - (a.lastPlayed || a.createdAt || 0))[0];
  useChrome({
    tab, title, large: true, actions,
    accessory: last ? { id: 'continue', title: last.name, subtitle: `${gameName(romById(last.romId))} · ${last.lastPlayed ? t('m.continue', 'Continue') : t('m.play', 'Play')}`, label: t('m.continue', 'Continue'), run: () => startRun(last.id) } : null,
  });
}

// ---- numbers of a run -------------------------------------------------------------------------------------------------------
export function runNumbers(doc, manifest) {
  if (!doc || !manifest) return null;
  const me = meIn(manifest);
  const st = runStats(doc, manifest, me);
  let open = st.open;
  if (!profileOf(manifest).curated) {
    const gen = genFromSystem(manifest.game) || 4;
    const choices = locationChoices(manifest, gen === 4 && /^IR/.test(manifest.game?.code || '') ? 5 : gen);
    const used = progression(doc, manifest).filter((a) => a.kind === 'area' && a.key !== 'starter' && encounter(doc, a.key, me)).length;
    open = Math.max(0, choices.length - used);
  }
  const cap = levelCap(doc, manifest, me);
  const l = live(doc, me);
  return { ...st, open, cap: cap.cap, boss: cap.boss, badges: l?.badges ?? 0, status: doc.get('run:status', null), at: l?.at || null };
}

function useLibraryLive() {
  const { library } = useStore();
  const [liveIds, setLive] = useState({});
  useEffect(() => {
    let alive = true;
    (async () => {
      const out = {};
      for (const r of library.roms) out[r.id] = await liveSupported(r).catch(() => false);
      if (alive) setLive(out);
    })();
    return () => (alive = false);
  }, [library.roms.length]);
  return liveIds;
}

// ---- Läufe -------------------------------------------------------------------------------------------------------------------
export function RunsView() {
  const { runs, settings } = useStore();
  const { navigate, openNewRun } = useApp();
  const sorted = [...runs].sort((a, b) => (b.lastPlayed || b.createdAt || 0) - (a.lastPlayed || a.createdAt || 0));
  const current = sorted[0];
  useTabChrome('runs', t('m.runs', 'Runs'), [{ id: 'new', sf: 'plus', label: t('m.newRun', 'New run'), prominent: true, run: () => openNewRun() }]);
  return html`<div class=${`screen ${nativeChrome ? 'native' : ''}`}>
    ${!nativeChrome && html`<div class="topbar">
      <div class="brand"><div class="brand-mark"><${Icon} name="mark" size=${20} stroke=${2} /></div><span class="brand-name">souldew</span></div>
      <button class="icon-btn" aria-label=${t('m.settings', 'Settings')} onClick=${() => navigate({ name: 'more' })}><${Icon} name="gear" /></button>
    </div>`}
    <div class="scroll" style="padding: 6px 14px 150px">
      ${!runs.length ? html`<${FirstRun} />` : html`<div class="col" style="gap: 14px">
        <h1 class="h1">${current.name}</h1>
        <${Hero} run=${current} trainer=${settings.trainer} />
        <div class="col" style="gap: 8px">
          <div class="section-head"><h2 class="h2">${t('m.allRuns', 'All runs')}</h2><span class="count">${t('m.runCount', '{n} in total', { n: runs.length })}</span></div>
          ${sorted.slice(1).map((r) => html`<${RunRow} key=${r.id} run=${r} />`)}
          ${sorted.length === 1 && html`<p class="dim" style="font-size: 12.5px; padding: 0 2px; margin: 0">${t('m.oneRun', 'Your other runs show up here.')}</p>`}
        </div>
      </div>`}
    </div>
    ${!nativeChrome && html`<button class="fab" onClick=${() => openNewRun()}><${Icon} name="plus" size=${18} stroke=${2.4} />${t('m.newRun', 'New run')}</button>`}
    <${BottomNav} active="runs" />
  </div>`;
}

function FirstRun() {
  const { openNewRun, navigate } = useApp();
  const { library } = useStore();
  return html`<div class="empty" style="margin-top: 40px">
    <div class="em-icon"><${Icon} name="ball" size=${34} stroke=${1.6} /></div>
    <h2>${t('m.welcome', 'Your first Nuzlocke')}</h2>
    <p>${t('m.welcomeText', 'Add a Pokémon game you own, start a run – souldew reads your team live from the game: catches, deaths and level caps are tracked by themselves.')}</p>
    <div class="col" style="gap: 8px; width: 100%; max-width: 300px; margin-top: 6px">
      ${library.roms.length ? html`<button class="btn-primary" onClick=${() => openNewRun()}>${t('m.startRun', 'Start a run')}</button>`
        : html`<button class="btn-primary" onClick=${() => navigate({ name: 'library', pick: true })}>${t('m.addRom', 'Add ROM')}</button>`}
    </div>
  </div>`;
}

function Hero({ run, trainer }) {
  const doc = useDoc(run.id);
  const { startRun, navigate } = useApp();
  const link = isSoulLink(run);
  const me = meIn(run);
  const mates = link ? Object.entries(run.players || {}).filter(([s]) => s !== me).map(([s, p]) => doc?.get(`player:${s}`)?.name || p.name) : [];
  const n = runNumbers(doc, run);
  const rom = romById(run.romId);
  const failed = n?.status?.state === 'failed';
  const won = n?.status?.state === 'won';
  const bits = [gameName(rom) || run.game?.title, run.lastPlayed ? ago(run.lastPlayed) : t('m.notStarted', 'not started yet'),
    n ? t('m.badges', '{n} badges|{n} badges', { n: n.badges, count: n.badges }) : null, n?.cap ? t('m.cap', 'Cap {n}', { n: n.cap }) : null].filter(Boolean);
  return html`<div class=${`hero ${failed ? 'failed' : won ? 'won' : ''} ${link ? 'link' : ''}`}>
    <div class="row" style="gap: 12px; align-items: flex-end">
    <div class="hero-cart"><${Cart} rom=${rom} game=${rom ? null : gameById(run.game?.id)} size="mini" missing=${!rom} /></div>
    <div class="col grow" style="gap: 2px; min-width: 0">
      <span class="hero-who">${link ? doc?.get(`player:${me}`)?.name || run.players?.[me]?.name : trainer || run.players?.p1?.name || t('m.you', 'You')} <small>${t('m.youTag', '(you)')}</small>${link && html` <small class="hero-mates">· SoulLink ${t('m.slWith', 'with {names}', { names: mates.join(', ') })}</small>`}</span>
      <span class="hero-sub">${bits.join(' · ')}</span>
    </div>
    </div>
    <div class="stats5">
      <div class="stat"><b>${n?.caught ?? '–'}</b><span>${t('m.caught', 'caught')}</span></div>
      <div class="stat"><b>${n?.missed ?? '–'}</b><span>${t('m.missed', 'missed')}</span></div>
      <div class="stat"><b class="c-warn">${n?.open ?? '–'}</b><span>${t('m.open', 'open')}</span></div>
      <div class="stat"><b class="c-ok">${n?.alive ?? '–'}</b><span>${t('m.alive', 'alive')}</span></div>
      <div class="stat"><b class="c-bad">${n?.dead ?? '–'}</b><span>${t('m.dead', 'dead')}</span></div>
    </div>
    ${failed && html`<div class="check bad"><${Icon} name="skull" size=${16} /><span class="grow">${t('m.failedNote', 'This Nuzlocke has failed – you can still play on.')}</span></div>`}
    <div class="row" style="gap: 8px">
      <button class="btn-go" onClick=${() => startRun(run.id)} disabled=${!rom}>
        <${Icon} name="pad" />${rom ? (run.lastPlayed ? t('m.continue', 'Continue') : t('m.play', 'Play')) : t('m.romMissing', 'ROM missing')}
      </button>
      ${link && html`<button class="btn-go link-btn" aria-label=${t('m.slOverview', 'SoulLink overview')} onClick=${() => navigate({ name: 'run', runId: run.id })}><${Icon} name="users" /></button>`}
    </div>
  </div>`;
}

function RunRow({ run }) {
  const doc = useDoc(run.id);
  const { startRun } = useApp();
  const n = runNumbers(doc, run);
  const rom = romById(run.romId);
  const st = n?.status?.state;
  const { navigate } = useApp();
  const link = isSoulLink(run);
  const sub = st === 'won' ? [t('m.won', 'Won'), t('m.deadN', '{n} dead', { n: n.dead })]
    : st === 'failed' ? [t('m.failed', 'Failed'), t('m.deadN', '{n} dead', { n: n.dead })]
      : [link ? 'SoulLink' : t('m.solo', 'Solo'), SYS_LABEL[rom?.system] || '', n ? t('m.badges', '{n} badges|{n} badges', { n: n.badges, count: n.badges }) : ''];
  const cart = html`<div class="runrow-cart"><${Cart} rom=${rom} game=${rom ? null : gameById(run.game?.id)} size="mini" missing=${!rom} /></div>`;
  if (link) {
    return html`<button class=${`runrow link ${st || ''}`} onClick=${() => navigate({ name: 'run', runId: run.id })}>
      ${cart}
      <div class="grow col" style="gap: 2px">
        <span class="runrow-title ellipsis">${run.name}</span>
        <span class="runrow-sub ellipsis">${[gameName(rom), ...sub].filter(Boolean).join(' · ')}</span>
      </div>
      <span class="badge link"><${Icon} name="link" size=${13} />${Object.keys(run.players || {}).length}</span>
      <${Icon} name="next" size=${18} color="var(--ink-3)" />
    </button>`;
  }
  return html`<div class=${`runrow ${st || ''}`}>
    ${cart}
    <div class="grow col" style="gap: 2px">
      <span class="runrow-title ellipsis">${run.name}</span>
      <span class="runrow-sub ellipsis">${[gameName(rom), ...sub].filter(Boolean).join(' · ')}</span>
    </div>
    ${st === 'won' ? html`<${Icon} name="trophy" color="var(--warn)" />`
      : st === 'failed' ? html`<span class="badge dead"><${Icon} name="skull" size=${13} />${t('m.over', 'over')}</span>`
        : html`<button class="btn-go small" disabled=${!rom} onClick=${() => startRun(run.id)}>${t('m.play', 'Play')}</button>`}
  </div>`;
}

export function BottomNav({ active }) {
  const { navigate } = useApp();
  if (nativeChrome) return null;
  const items = [['runs', 'runs', t('m.runs', 'Runs')], ['library', 'books', t('m.library', 'Library')], ['trophies', 'trophy', t('m.trophies', 'Trophies')], ['more', 'dots', t('m.more', 'More')]];
  return html`<nav class="bottomnav" style="--tabs: 4" aria-label=${t('m.nav', 'Main navigation')}>
    ${items.map(([k, ico, label]) => html`<button key=${k} class=${`navitem ${active === k ? 'on' : ''}`} onClick=${() => navigate({ name: k })} aria-current=${active === k ? 'page' : undefined}>
      <span class="pill"><${Icon} name=${ico} size=${22} /></span>${label}</button>`)}
  </nav>`;
}

// ---- Bibliothek ----------------------------------------------------------------------------------------------------------------
export async function pickRoms() {
  return registerRoms(await call('rom.pick'));
}

/** Files the shell copied into the library (rom.pick / rom.pending) → library entries. */
export async function registerRoms(files) {
  if (!files?.length) return [];
  const lib = { roms: [...state.library.roms] };
  const added = [];
  for (const f of files) {
    if (f.error) {
      toast(f.error, { bad: true });
      continue;
    }
    const head = b64.to(f.head);
    const h = identifyRom(head, f.ext);
    if (!h || h.system === '3ds') {
      toast(t('m.notRom', '{name} is not a GB, GBC, GBA or DS game', { name: f.name }), { bad: true });
      call('rom.delete', { id: f.id }).catch(() => {});
      continue;
    }
    const m = matchCatalog({ ...h, crc: f.crc }, catalog());
    const entry = { ...(f.label ? { label: f.label, hackId: f.hackId || null, baseId: f.baseId || null } : {}), id: f.id, name: f.name, ext: f.ext, size: f.size, crc: f.crc, system: h.system, title: h.title, code: h.code, gameId: m?.game?.id || null, exact: !!m?.exact, addedAt: Date.now() };
    const i = lib.roms.findIndex((r) => r.id === entry.id);
    if (i >= 0) lib.roms[i] = { ...lib.roms[i], ...entry, addedAt: lib.roms[i].addedAt };
    else lib.roms.push(entry);
    added.push(entry);
  }
  await saveLibrary(lib);
  if (added.length) toast(t('m.added', '{n} game added|{n} games added', { n: added.length, count: added.length }));
  return added;
}

export function LibraryView({ pick }) {
  const { library, runs } = useStore();
  const { openNewRun } = useApp();
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(null);
  const liveIds = useLibraryLive();
  const add = async () => {
    setBusy(true);
    try {
      await pickRoms();
    } catch (e) {
      toast(e.message, { bad: true });
    }
    setBusy(false);
  };
  useEffect(() => {
    if (pick) add();
  }, []);
  const roms = library.roms.filter((r) => filter === 'all' || (filter === 'gb' ? r.system === 'gb' || r.system === 'gbc' : filter === 'hacks' ? !r.exact : r.system === filter));
  const count = (f) => library.roms.filter((r) => (f === 'gb' ? r.system === 'gb' || r.system === 'gbc' : f === 'hacks' ? !r.exact : r.system === f)).length;
  const filters = [['all', t('m.allN', 'All {n}', { n: library.roms.length })], ['gb', 'GB'], ['gba', 'GBA'], ['nds', 'DS'], ['hacks', t('m.hacks', 'Hacks')]].filter(([k]) => k === 'all' || count(k));
  useTabChrome('library', t('m.library', 'Library'), [{ id: 'add', sf: 'plus', label: t('m.addRom', 'Add ROM'), run: add }]);
  return html`<div class=${`screen ${nativeChrome ? 'native' : ''}`}>
    ${!nativeChrome && html`<div class="topbar" style="padding: 22px 20px 12px">
      <h1 class="h1">${t('m.library', 'Library')}</h1>
      <button class="btn-ghost" onClick=${add} disabled=${busy}>${busy ? html`<span class="spin" style="width:18px;height:18px"></span>` : html`<${Icon} name="plus" size=${18} stroke=${2} />`}${t('m.addRom', 'Add ROM')}</button>
    </div>`}
    <div class="scroll" style="padding: 0 16px 24px">
      <div class="col" style="gap: 14px">
        ${!library.roms.length ? html`<div class="empty">
          <div class="em-icon"><${Icon} name="books" size=${32} /></div>
          <h2>${t('m.noRoms', 'No games yet')}</h2>
          <p>${t('m.noRomsText', 'Pick your own ROM files (.gb, .gbc, .gba, .nds) – from Files, iCloud or a USB stick. souldew copies them into the app; nothing is downloaded.')}</p>
          <button class="btn-primary" style="max-width: 260px" onClick=${add}>${t('m.addRom', 'Add ROM')}</button>
        </div>` : html`
        <${PatchCard} />
        ${filters.length > 2 && html`<div class="chips">${filters.map(([k, label]) => html`<button key=${k} class=${`chip ${filter === k ? 'on' : ''}`} onClick=${() => setFilter(k)}>${label}</button>`)}</div>`}
        <div class="grid2">
          ${roms.map((r) => {
            const g = r.gameId ? gameById(r.gameId) : null;
            const n = runs.filter((x) => x.romId === r.id || x.base?.romId === r.id).length;
            const lang = { E: 'English', D: 'Deutsch', F: 'Français', S: 'Español', I: 'Italiano', J: '日本語' }[(r.code || '')[3]] || '';
            const sub = [r.exact ? lang || (g?.region || '') : t('m.modified', 'Modified ROM'), n ? t('m.runsN', '{n} run|{n} runs', { n, count: n }) : ''].filter(Boolean).join(' · ');
            return html`<button key=${r.id} class="gametile" onClick=${() => setMenu(r)}>
              <div class="gametile-art carts" style=${`--tile-glow: ${(g?.color || '#4b4a63')}55`}>
                ${liveIds[r.id] && html`<span class="livebadge">LIVE</span>`}
                <${Cart} rom=${r} />
              </div>
              <div class="gametile-body"><span class="gametile-name ellipsis">${gameName(r)}</span><span class="gametile-sub ellipsis">${sub}</span></div>
            </button>`;
          })}
        </div>
        <p class="dim" style="font-size: 12px; text-align: center; margin: 4px 0 0">${t('m.liveNote', 'LIVE: souldew reads team, place and battles from this game.')}</p>`}
      </div>
    </div>
    ${menu && html`<${RomSheet} rom=${menu} live=${liveIds[menu.id]} onClose=${() => setMenu(null)} onNewRun=${() => { setMenu(null); openNewRun(menu.id); }} />`}
    <${BottomNav} active="library" />
  </div>`;
}

function RomSheet({ rom, live: liveOk, onClose, onNewRun }) {
  const { runs } = useStore();
  const [confirm, setConfirm] = useState(false);
  const g = rom.gameId ? gameById(rom.gameId) : null;
  const used = runs.filter((r) => r.romId === rom.id || r.base?.romId === rom.id);
  const remove = async () => {
    await call('rom.delete', { id: rom.id }).catch(() => {});
    await delKey(`romdata/${rom.id}.json`).catch(() => {});
    forgetRomSprites(rom.id);
    await saveLibrary({ roms: state.library.roms.filter((r) => r.id !== rom.id) });
    onClose();
  };
  return html`<${Sheet} onClose=${onClose} title=${gameName(rom)}>
    <div class="col" style="gap: 6px">
      <div class="check"><${Icon} name="check" size=${16} color="var(--tri)" stroke=${2.4} /><span class="grow">${g ? (rom.exact ? t('m.retail', 'Recognized: {name}', { name: g.title }) : t('m.basedOn', 'Based on {name}', { name: g.title })) : t('m.unknownGame', 'Unknown game: {name}', { name: rom.title })}</span><span class="mono">${rom.crc}</span></div>
      <div class=${`check ${liveOk ? '' : 'bad'}`}><${Icon} name=${liveOk ? 'check' : 'info'} size=${16} color=${liveOk ? 'var(--tri)' : 'currentColor'} stroke=${2.2} /><span class="grow">${liveOk ? t('m.liveOk', 'Live tracking supported') : t('m.liveNo', 'No live tracking for this game – it plays, the tracker stays manual')}</span></div>
    </div>
    <button class="btn-primary" onClick=${onNewRun}>${t('m.newRunWith', 'New run with this game')}</button>
    ${confirm ? html`<div class="col" style="gap: 8px">
      <p class="prose" style="margin: 0">${used.length ? t('m.removeUsed', 'Removes the ROM file. {n} run(s) use it – their tracker data stays, but they can’t be played until you add the ROM again.', { n: used.length }) : t('m.removeText', 'Removes the ROM file from the app.')}</p>
      <button class="btn-secondary btn-danger" onClick=${remove}><${Icon} name="trash" size=${18} />${t('m.removeConfirm', 'Remove')}</button>
    </div>` : html`<button class="btn-secondary" onClick=${() => setConfirm(true)}><${Icon} name="trash" size=${18} />${t('m.removeRom', 'Remove from library')}</button>`}
  <//>`;
}

// ---- Patch anwenden (ROM hacks: IPS, UPS, BPS, xdelta – the desktop's shared/patchers.mjs) ----
function PatchCard() {
  const { library } = useStore();
  const [p, setP] = useState(null);
  const [busy, setBusy] = useState('');
  const [liveOk, setLiveOk] = useState(null);
  const pick = async () => {
    try {
      const files = await call('patch.pick');
      const f = files?.[0];
      if (!f) return;
      if (f.error) return toast(f.error, { bad: true });
      const u8 = new Uint8Array(await bytes(`/_n/file?p=${encodeURIComponent(f.path)}`));
      const info = describePatch(u8);
      if (!info.format) return toast(t('m.notPatch', '{name} is not a patch (.ips, .ups, .bps, .xdelta)', { name: f.name }), { bad: true });
      const crcOf = (r) => parseInt(r.crc, 16) >>> 0;
      const base = info.sourceCrc != null ? library.roms.find((r) => crcOf(r) === info.sourceCrc >>> 0) || null : null;
      const hack = (catalog().hacks || []).find((h) => [].concat(h.crc32 || [], h.targetCrc || []).map((c) => String(c).toUpperCase()).includes((info.targetCrc >>> 0).toString(16).toUpperCase().padStart(8, '0')));
      setP({ ...f, u8, info, base, pickBase: !base && info.sourceCrc == null, hack, label: hack?.name || f.name.replace(/\.\w+$/, '') });
      setLiveOk(base ? await liveSupported(base).catch(() => false) : null);
    } catch (e) {
      toast(e.message, { bad: true });
    }
  };
  const apply = async () => {
    const base = p.base;
    if (!base) return;
    try {
      setBusy(t('m.patching', 'Patching…'));
      const src = new Uint8Array(await bytes(`/_n/rom?id=${encodeURIComponent(base.id)}&full=1`));
      const out = applyPatch(src, p.u8);
      if (p.info.targetCrc != null && (crc32(out) >>> 0) !== (p.info.targetCrc >>> 0)) throw new Error(t('m.patchCrc', 'The result doesn’t match the patch’s checksum'));
      setBusy(t('m.saving', 'Saving…'));
      await call('rom.writeBegin');
      for (let o = 0; o < out.length; o += 1 << 21) await call('rom.writeChunk', { data: b64.from(out.subarray(o, o + (1 << 21))) });
      const res = await call('rom.writeEnd', { name: `${p.label}.${base.ext}` });
      await registerRoms([{ ...res, label: p.label, hackId: p.hack?.id || null, baseId: base.id }]);
      setP(null);
    } catch (e) {
      toast(e.message, { bad: true });
    }
    setBusy('');
  };
  if (!p) {
    return html`<button class="card accent" style="flex-direction: row; align-items: center; text-align: left" onClick=${pick}>
      <div class="card-icon"><${Icon} name="patch" /></div>
      <div class="grow col" style="line-height: 1.3"><span class="pixel" style="font-size: 16px">${t('m.applyPatch', 'Apply a patch')}</span><span style="font-size: 12.5px; color: var(--ink-2)">${t('m.applyPatchSub', 'ROM hacks as .ips, .ups, .bps or .xdelta')}</span></div>
      <${Icon} name="next" size=${18} color="var(--ink-2)" />
    </button>`;
  }
  const g = p.base?.gameId ? gameById(p.base.gameId) : null;
  return html`<div class="card accent">
    <div class="row" style="gap: 10px">
      <div class="card-icon"><${Icon} name="patch" /></div>
      <div class="grow col" style="line-height: 1.3; min-width: 0"><span class="pixel ellipsis" style="font-size: 16px">${t('m.applyPatch', 'Apply a patch')}</span><span class="ellipsis" style="font-size: 12.5px; color: var(--ink-2)">${p.label} · .${p.info.format}</span></div>
      <button class="icon-btn plain" aria-label=${t('m.cancel', 'Cancel')} onClick=${() => setP(null)}><${Icon} name="x" size=${18} /></button>
    </div>
    <div class="col" style="gap: 6px">
      ${p.base ? html`<div class="check"><${Icon} name="check" size=${16} color="var(--tri)" stroke=${2.4} /><span class="grow">${t('m.baseFound', 'Base found: {name}', { name: g ? g.title : gameName(p.base) })}</span><span class="mono">${p.base.crc}</span></div>`
        : html`<div class="check bad"><${Icon} name="info" size=${16} /><span class="grow">${p.info.sourceCrc != null ? t('m.baseMissing', 'Base ROM missing – add the ROM with checksum {crc} first', { crc: (p.info.sourceCrc >>> 0).toString(16).toUpperCase().padStart(8, '0') }) : t('m.pickBase', 'Which game is it for?')}</span></div>`}
      ${p.pickBase && html`<div class="menu-list">${library.roms.map((r) => html`<button key=${r.id} class=${`opt ${p.base?.id === r.id ? 'on' : ''}`} onClick=${async () => { setP({ ...p, base: r }); setLiveOk(await liveSupported(r).catch(() => false)); }}><span class="radio"></span><span class="grow">${gameName(r)}</span></button>`)}</div>`}
      ${p.base && liveOk !== null && html`<div class=${`check ${liveOk ? '' : 'bad'}`}><${Icon} name=${liveOk ? 'check' : 'info'} size=${16} color=${liveOk ? 'var(--tri)' : 'currentColor'} stroke=${2.2} /><span class="grow">${liveOk ? t('m.liveOk', 'Live tracking supported') : t('m.liveMaybe', 'Live tracking: shown once the game runs')}</span></div>`}
    </div>
    <button class="btn-primary" disabled=${!p.base || !!busy} onClick=${apply}>${busy || t('m.patchGo', 'Patch and add to the library')}</button>
  </div>`;
}

// ---- Neuer Lauf ------------------------------------------------------------------------------------------------------------------
export function NewRunSheet({ romId, onClose, mode: startMode = null }) {
  const { library, settings } = useStore();
  const { startRun, navigate } = useApp();
  const [mode, setMode] = useState(startMode);
  const [rom, setRom] = useState(romId ? romById(romId) : library.roms.length === 1 ? library.roms[0] : null);
  const [trainer, setTrainer] = useState(settings.trainer || '');
  const [nzRules, setNzRules] = useState(() => ({ ...RULE_PRESETS.classic, ...NEW_RUN_RULES }));
  const [typeHelp, setTypeHelp] = useState(true);
  const [name, setName] = useState('');
  const defName = () => (trainer ? t('m.runNameOf', '{name}’s Nuzlocke', { name: trainer }) : `${gameName(rom)} Nuzlocke`);
  const [rando, setRando] = useRando();
  const { info: rInfo } = useRomInfo(mode === 'solo' ? rom : null);
  const [building, setBuilding] = useState(null);
  const [err, setErr] = useState(null);
  const create = async () => {
    const { id } = newRunIdentity(); // 8 hex digits, like the desktop's runs
    const attempt = state.runs.filter((r) => r.romId === rom.id || r.base?.romId === rom.id).length + 1;
    const manifest = {
      id, name: (name || defName()).trim(), mode: 'nuzlocke', romId: rom.id, createdAt: Date.now(), attempt,
      game: { id: rom.gameId, system: rom.system, code: rom.code, title: rom.title }, players: { p1: { name: trainer || t('m.you', 'You') } },
    };
    if (rando.enabled && rInfo?.generation) {
      // the randomized game first (lib/rando.mjs): the run plays it instead of the library ROM
      setErr(null);
      setBuilding({ phase: 'load' });
      try {
        const values = buildValues(rando.values, rInfo.generation);
        const seed = rando.seeds.p1;
        const built = await buildRandomized({ rom, values, seed, outId: `rnd-${id}-p1`, onProgress: setBuilding });
        await registerRandomized(rom, built, id);
        await saveRunData(id, 'p1', built.data, built.log);
        Object.assign(manifest, {
          romId: built.romId,
          base: { crc: rom.crc, name: rom.name, gameId: rom.gameId, romId: rom.id },
          randomizer: { enabled: true, tool: 'UPR ZX 4.6.1 + SoulLinkBridge', values, seeds: { p1: String(seed) }, sharedSeed: false, settingsString: built.settingsString },
          outputs: { p1: { sha1: built.sha1, builtAt: new Date().toISOString() } },
          warnings: built.warnings,
        });
      } catch (e) {
        setBuilding(null);
        setErr(t('m.rndFailed', 'The randomizer stopped: {msg}', { msg: e.message }));
        return;
      }
    }
    if (trainer && trainer !== settings.trainer) saveSettings({ trainer });
    await saveRuns([...state.runs, manifest]);
    const doc = await loadDoc(id);
    // the rules as set in the sheet (a preset or your own), stored like the desktop's wizard does
    const r = { ...nzRules, typeHelp };
    if (r.preset !== 'custom') delete r.preset;
    doc.set('rules', r);
    onClose();
    startRun(id);
  };
  if (!mode) {
    const Card = ({ k, icon, title, text, tone }) => html`<button class=${`modecard ${tone}`} onClick=${() => setMode(k)}>
      <span class="modecard-ico"><${Icon} name=${icon} size=${22} /></span>
      <span class="grow col" style="gap: 2px"><b>${title}</b><small>${text}</small></span><${Icon} name="next" size=${18} color="var(--ink-3)" /></button>`;
    return html`<${Sheet} onClose=${onClose} title=${t('m.newRun', 'New run')}>
      <div class="col" style="gap: 8px">
        <${Card} k="solo" icon="ball" tone="solo" title=${t('m.modeSolo', 'Solo Nuzlocke')} text=${t('m.modeSoloText', 'Just you and your rules – souldew tracks catches, deaths and caps')} />
        <${Card} k="host" icon="link" tone="link" title=${t('m.modeHost', 'Host a SoulLink')} text=${t('m.modeHostText', '2–4 players, catches linked per route – invite the others with a code')} />
        <${Card} k="join" icon="users" tone="join" title=${t('m.modeJoin', 'Join with a code')} text=${t('m.modeJoinText', 'A friend created a SoulLink on a phone or computer')} />
      </div>
    <//>`;
  }
  if (mode === 'join') {
    return html`<${Sheet} onClose=${onClose} title=${t('m.modeJoin', 'Join with a code')}><${JoinFlow} onDone=${onClose} /><//>`;
  }
  if (!rom) {
    return html`<${Sheet} onClose=${onClose} title=${t('m.pickGame', 'Which game?')}>
      <div class="menu-list scroll" style="max-height: 50vh">
        ${library.roms.map((r) => html`<button key=${r.id} class="menu-item" onClick=${() => setRom(r)}>
          <span class="sysbadge" style=${`background:${gameById(r.gameId)?.color || '#4b4a63'}`}>${SYS_LABEL[r.system]}</span>
          <span class="grow">${gameName(r)}</span><${Icon} name="next" size=${18} /></button>`)}
      </div>
      <button class="btn-secondary" onClick=${() => { onClose(); navigate({ name: 'library', pick: true }); }}><${Icon} name="plus" size=${18} />${t('m.addRom', 'Add ROM')}</button>
    <//>`;
  }
  if (mode === 'host') {
    return html`<${Sheet} onClose=${onClose} title=${t('m.newLinkFor', 'New SoulLink · {game}', { game: gameName(rom) })}><div class="scroll" style="max-height: 72vh; margin: 0 -16px; padding: 0 16px"><${HostForm} rom=${rom} onDone=${onClose} /></div><//>`;
  }
  if (building) {
    return html`<${Sheet} onClose=${() => {}} title=${t('m.newRunFor', 'New Nuzlocke · {game}', { game: gameName(rom) })}>
      <${RandoProgress} p=${building} gen=${rInfo?.generation} />
    <//>`;
  }
  return html`<${Sheet} onClose=${onClose} title=${t('m.newRunFor', 'New Nuzlocke · {game}', { game: gameName(rom) })}>
    <div class="scroll col" style="max-height: 72vh; margin: 0 -16px; padding: 0 16px; gap: 14px">
    <div class="field"><label>${t('m.trainer', 'Your name')}</label>
      <input class="input" value=${trainer} maxLength="16" placeholder=${t('m.trainerPh', 'e.g. Kim')} onInput=${(e) => setTrainer(e.target.value)} /></div>
    <div class="field"><label>${t('m.runName', 'Name of the run')}</label>
      <input class="input" value=${name} maxLength="40" placeholder=${defName()} onInput=${(e) => setName(e.target.value)} /></div>
    <div class="field"><label>${t('m.rules', 'Rules')}</label>
      <${NuzlockeRules} wizard value=${nzRules} onChange=${(patch) => setNzRules((v) => ({ ...v, ...patch }))} />
      <${BallsRule} value=${nzRules.startAtBalls} onChange=${(v) => setNzRules((r) => ({ ...r, startAtBalls: v }))} />
      <${LivesRule} value=${nzRules.lives} pool=${nzRules.livesPool} onChange=${(patch) => setNzRules((r) => ({ ...r, ...patch }))} />
      <${TypeHelpRule} value=${typeHelp} solo onChange=${setTypeHelp} />
      <small class="dim" style="font-size: 12px">${t('m.rulesHintLater', 'You can change them later in the game’s menu (Rules).')}</small>
    </div>
    <${RandomizerSection} rom=${rom} st=${rando} setSt=${setRando} solo=${true} />
    ${err && html`<div class="check bad"><${Icon} name="info" size=${16} /><span class="grow">${err}</span></div>`}
    <button class="btn-primary" onClick=${create}><${Icon} name="pad" />${rando.enabled && rInfo?.generation ? t('m.rndStart', 'Randomize and start') : t('m.startRun', 'Start a run')}</button>
    </div>
  <//>`;
}

// ---- Mehr --------------------------------------------------------------------------------------------------------------------------
export function MoreView() {
  const { settings, runs } = useStore();
  const { setLanguage, navigate } = useApp();
  const [info, setInfo] = useState(null);
  const [delRun, setDelRun] = useState(null);
  useEffect(() => {
    call('info').then(setInfo).catch(() => {});
  }, []);
  const Toggle = ({ k }) => html`<span class=${`toggle ${settings[k] !== false ? 'on' : ''}`}></span>`;
  useTabChrome('more', t('m.more', 'More'));
  return html`<div class=${`screen ${nativeChrome ? 'native' : ''}`}>
    ${!nativeChrome && html`<div class="topbar" style="padding: 22px 20px 12px"><h1 class="h1">${t('m.more', 'More')}</h1></div>`}
    <div class="scroll" style="padding: 0 16px 24px">
      <div class="set-group">
        <${AccountSection} />
        <${AccountPrivacyNote} />
        <div class="set-label">${t('m.playing', 'Playing')}</div>
        <button class="set-row" onClick=${() => saveSettings({ sound: settings.sound === false })}><span class="grow"><b>${t('m.sound', 'Sound')}</b><small>${t('m.soundText', 'The game’s sound')}</small></span><${Toggle} k="sound" /></button>
        <div class="set-row"><span class="grow"><b>${t('m.volume', 'Volume')}</b></span>
          <input class="range" type="range" min="0" max="1" step="0.05" value=${settings.volume ?? 0.8} onInput=${(e) => saveSettings({ volume: Number(e.target.value) })} /></div>
        <button class="set-row" onClick=${() => saveSettings({ haptics: settings.haptics === false })}><span class="grow"><b>${t('m.haptics', 'Vibration')}</b><small>${t('m.hapticsText', 'A short tick on every button press')}</small></span><${Toggle} k="haptics" /></button>
        <div class="set-row"><span class="grow"><b>${t('m.turbo', 'Fast-forward')}</b><small>${t('m.turboText', 'Speed of the fast-forward button')}</small></span>
          <div class="seg" style="width: 170px">${[2, 3, 4].map((x) => html`<button key=${x} class=${settings.turbo === x ? 'on' : ''} onClick=${() => saveSettings({ turbo: x })}>${x}×</button>`)}</div></div>
        <div class="set-row col" style="align-items: stretch; gap: 10px"><span class="grow"><b>${t('play.turboAudio', 'Turbo audio')}</b><small>${t('play.turboAudioHint', 'What you hear while fast-forwarding. “Music continues” loops the music recorded at normal speed – sound effects stay silent.')}</small></span>
          <div class="seg wrap">${[['music', t('play.turboAudioMusic', 'Music continues')], ['original', t('play.turboAudioOriginal', 'Sped-up original')], ['mute', t('play.turboAudioMute', 'Mute')]].map(([id, label]) => html`<button key=${id} class=${(settings.turboAudio || 'music') === id ? 'on' : ''} onClick=${() => saveSettings({ turboAudio: id })}>${label}</button>`)}</div></div>
        <div class="set-row col" style="align-items: stretch; gap: 10px"><span class="grow"><b>${t('set.gbLook', 'Game Boy look')}</b><small>${t('m.gbLookHint', 'Red, Blue, Yellow and the other Game Boy games: on the original Game Boy with its green screen, or in the colours a Game Boy Color gives them. Gold, Silver and Crystal are always in colour. Applies to the next game you start.')}</small></span>
          <div class="seg wrap">${[['dmg', t('set.gbLookOriginal', 'Original Game Boy')], ['gbc', t('set.gbLookColor', 'Game Boy Color colours')]].map(([id, label]) => html`<button key=${id} data-gblook=${id} class=${(settings.gbLook === 'gbc' ? 'gbc' : 'dmg') === id ? 'on' : ''} onClick=${() => saveSettings({ gbLook: id })}>${label}</button>`)}</div></div>
        <div class="set-row col" style="align-items: stretch; gap: 10px"><span class="grow"><b>${t('m.dsLayout', 'DS screens (portrait)')}</b><small>${t('m.dsLayoutText', 'Focus: the top screen big, the touch screen small below it – tap it to swap. In battles both screens show by themselves (Platinum, HeartGold/SoulSilver, Pearl, Black/White and Black 2/White 2).')}</small></span>
          <div class="seg">${[['focus', t('m.dsFocus', 'Focus')], ['both', t('m.dsBoth', 'Both screens')]].map(([id, label]) => html`<button key=${id} class=${(settings.dsLayout || 'focus') === id ? 'on' : ''} onClick=${() => saveSettings({ dsLayout: id })}>${label}</button>`)}</div></div>
        <div class="set-row"><span class="grow"><b>${t('m.btnOpacity', 'Touch buttons')}</b><small>${t('m.btnOpacityText', 'Hidden by themselves while a controller is connected')}</small></span>
          <input class="range" type="range" min="0.3" max="1" step="0.05" value=${settings.buttonOpacity ?? 1} onInput=${(e) => saveSettings({ buttonOpacity: Number(e.target.value) })} /></div>

        <button class="set-row" onClick=${() => navigate({ name: 'welcome' })}><span class="grow"><b>${t('m.onbAgain', 'The introduction')}</b><small>${t('m.onbAgainText', 'souldew, Nuzlocke vs SoulLink and the key rules in six screens')}</small></span><${Icon} name="next" size=${18} color="var(--ink-3)" /></button>

        <div class="set-label">${t('m.language', 'Language')}</div>
        <div class="seg">${[['de', 'Deutsch'], ['en', 'English'], ['fr', 'Français'], ['es', 'Español'], ['it', 'Italiano']].map(([id, label]) => html`<button key=${id} class=${document.documentElement.lang === id ? 'on' : ''} style="font-family: var(--f-body); font-size: 12.5px" onClick=${() => setLanguage(id)}>${label}</button>`)}</div>

        ${runs.length > 0 && html`<div class="set-label">${t('m.runs', 'Runs')}</div>
        ${runs.map((r) => html`<button key=${r.id} class="set-row" onClick=${() => setDelRun(r)}><span class="grow"><b>${r.name}</b><small>${gameName(romById(r.romId)) || r.game?.title}</small></span><${Icon} name="trash" size=${18} color="var(--ink-3)" /></button>`)}`}

        <div class="set-label">${t('m.about', 'About souldew')}</div>
        <div class="set-row" style="align-items: flex-start; flex-direction: column; gap: 6px; padding: 14px">
          <b>souldew ${info?.version || ''} · ${platform === 'ios' ? 'iOS' : platform === 'android' ? 'Android' : 'Web'}</b>
          <p class="prose" style="margin: 0">${t('m.aboutText3', 'Free and open source (GPLv3). The emulators are melonDS DS, mGBA and {gb}, the tracking is souldew’s own – the same as on the computer. No ads, no analytics. Your ROMs and saves stay on this device; in a SoulLink only the run’s tracker data goes to your partners, end-to-end encrypted. The souldew account is optional.', { gb: platform === 'android' ? 'Gambatte' : 'SameBoy' })}</p>
          <p class="prose" style="margin: 0">${t('m.aboutRoms', 'souldew doesn’t come with games. Play only ROMs of games you own.')}</p>
          <p class="prose" style="margin: 0">${t('m.aboutNotAffiliated', 'souldew is an independent fan project, not affiliated with or endorsed by Nintendo, Game Freak or The Pokémon Company. All trademarks belong to their owners.')}</p>
          ${info?.cores && html`<p class="prose" style="margin: 0; font-family: var(--f-mono); font-size: 11.5px">${info.cores}</p>`}
        </div>
        <${AboutLinks} />
      </div>
    </div>
    ${delRun && html`<${Dialog} onClose=${() => setDelRun(null)}>
      <div class="sheet-title">${t('m.deleteRun', 'Delete “{name}”?', { name: delRun.name })}</div>
      <p>${t('m.deleteRunText', 'The tracker data, the in-game save and the save states of this run are deleted. The ROM stays in the library.')}</p>
      <div class="row"><button class="btn-secondary" onClick=${() => setDelRun(null)}>${t('m.cancel', 'Cancel')}</button>
        <button class="btn-secondary btn-danger" onClick=${async () => {
          await call('run.delete', { key: `run-${delRun.id}` }).catch(() => {});
          await delKey(`runs/${delRun.id}/doc.json`).catch(() => {});
          for (const sl of ['p1', 'p2', 'p3', 'p4']) for (const k of [`data-${sl}`, `log-${sl}`]) await delKey(`runs/${delRun.id}/${k}.json`).catch(() => {});
          await forgetRandomized(delRun.id);
          try { localStorage.removeItem(`sl-doc-${delRun.id}`); } catch { /* none */ }
          forgetDoc(delRun.id);
          await saveRuns(state.runs.filter((r) => r.id !== delRun.id));
          setDelRun(null);
        }}>${t('m.delete', 'Delete')}</button></div>
    <//>`}
    <${BottomNav} active="more" />
  </div>`;
}
