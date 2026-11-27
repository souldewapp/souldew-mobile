// Edit your souldew profile on the phone (desktop 3.0's parts drawer, web/views/profileedit.mjs, for the thumb): the
// profile on top as friends will see it – every pick tries itself on at once –, below it the parts in the desktop's
// groups (Look: banner, frame, nameplate, accent · About: name & status, title · Showcase: layout, trophies, most
// trusted, favourite game · Privacy), each opening a sheet with its picker. One Save in the bar sends only what changed
// (lib/profiledraft.mjs, the desktop's draft logic unchanged); leaving with unsaved changes asks first.
// souldew+ items appear only when the account owns them (lib/plusgate.mjs: nothing to buy on the phone).
import { html, useState, useEffect, useMemo, useRef } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { useApp, Sheet, Dialog, toast, Spr } from '../lib/ui.mjs';
import { useChrome, nativeChrome } from '../lib/chrome.mjs';
import { speciesName, catalog as gameCatalog, pokeapi } from '../lib/data.mjs';
import { useTrophies } from '../lib/trophies.mjs';
import { achText, rarityLabel } from '../lib/trophytexts.mjs';
import { toCatalogId } from '../lib/achievementids.mjs';
import { draftFrom, savePatch, changedParts, placeTrophy, nextSlot, GROUPS } from '../lib/profiledraft.mjs';
import { cabinetList, searchSpecies } from '../lib/showcasepick.mjs';
import { SHOWCASE_LAYOUTS, shortGameName, STATUS_MAX, NAME_MAX, ACCENTS } from '/shared/social.mjs';
import { TRUSTED_NOTE_MAX, lineRoot } from '/shared/trustedlines.mjs';
import { useAccount, useCatalog, accentHex, updateMe, accountError, trustedChoices } from '../lib/account.mjs';
import { catalog as cosmetics } from '../lib/cosmetics/index.mjs';
import { Banner, Frame, Nameplate, useCosmetics } from '../lib/cosmetics/components.mjs';
import { showLocked, openPurchase } from '../lib/plusgate.mjs';
import { PlusMark } from '../lib/cosmetics/components.mjs';
import { state as store } from '../lib/store.mjs';
import { AchMedal } from './trophies.mjs';
import { Masthead, Showcase, titleText } from './profile.mjs';

const PART_NAME = () => ({
  banner: t('m.peBanner', 'Banner'), frame: t('m.peFrame', 'Avatar frame'), nameplate: t('m.peNameplate', 'Nameplate'), accent: t('m.peAccent', 'Accent colour'),
  name: t('m.peName', 'Name & status'), title: t('m.peTitle', 'Title'), layout: t('sc.layout', 'Showcase layout'), trophies: t('m.peTrophies', 'Trophies'),
  trusted: t('pf.trusted', 'Most trusted'), fav: t('pf.favorite', 'Favourite game'), privacy: t('acct.privacy', 'Privacy'),
});
const GROUP_NAME = () => ({ look: t('m.peLook', 'Look'), about: t('m.peAbout', 'About you'), showcase: t('pf.showcase', 'Showcase'), privacy: t('acct.privacy', 'Privacy') });
const layoutLabel = (id) => ({ case: t('sc.layoutCase', 'Display case'), lcd: t('sc.layoutLcd', 'Trainer card'), shelf: t('sc.layoutShelf', 'Shelf') }[id] || id);

/** The draft as a profile (the masthead / showcase preview reads the same shape as a saved one). */
function asProfile(me, d) {
  return {
    ...me, banner: d.banner, frame: d.frame, nameplate: d.nameplate, title: d.title, accent: d.accent, name: d.name.trim() || me.discord?.globalName || me.handle, status: d.status.trim() || null,
    showcaseLayout: d.layout,
    showcase: { trophies: d.trophies.filter(Boolean), trusted: d.trusted ? { ...d.trusted, note: d.note.trim() || null, teams: null, topLevel: null, fell: null } : null, trustedText: d.trusted ? null : d.legacy, favoriteGame: d.fav.trim() || null },
  };
}

export function ProfileEditView({ part = null }) {
  const acc = useAccount();
  const cat = useCatalog();
  const { navigate } = useApp();
  const me = acc.me;
  const initial = useMemo(() => (me ? draftFrom(me) : null), [me?.id]);
  const [d, setD] = useState(initial);
  const [open, setOpen] = useState(part === 'showcase' ? 'trophies' : null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (initial && !d) setD(initial); }, [initial]);
  const changed = d && initial ? changedParts(initial, d) : [];
  const leave = () => (changed.length ? setAsking(true) : navigate({ name: 'account' }));
  const save = async () => {
    const p = savePatch(initial, d);
    if (!p) return navigate({ name: 'account' });
    setBusy(true);
    try {
      await updateMe(p);
      toast(t('pf.saved', 'Profile saved'));
      navigate({ name: 'account' });
    } catch (e) {
      toast(`${t('pf.saveFailed', 'Couldn’t save the profile')}: ${accountError(e)}`, { bad: true, ms: 4500 });
      setBusy(false);
    }
  };
  useChrome({ tab: 'more', title: t('pf.edit', 'Edit profile'), back: true,
    actions: [{ id: 'save', text: true, prominent: true, label: busy ? '…' : t('m.save', 'Save'), run: () => !busy && save() }] });
  const live = useRef(leave);
  live.current = leave;
  useEffect(() => {
    const h = (e) => {
      e.preventDefault?.();
      live.current();
    };
    window.addEventListener('sd-back', h);
    return () => window.removeEventListener('sd-back', h);
  }, []);
  if (!me || !d) return html`<div class="screen"><div class="pf-loading"><span class="spin"></span></div></div>`;
  const prof = asProfile(me, d);
  const set = (patch) => setD((x) => ({ ...x, ...patch }));
  const value = (id) => {
    if (id === 'banner') return d.banner ? cosmetics().banners.find((b) => b.id === d.banner)?.name || d.banner : t('cos.none', 'None');
    if (id === 'frame') return d.frame ? cosmetics().frames.find((b) => b.id === d.frame)?.name || d.frame : t('cos.none', 'None');
    if (id === 'nameplate') return d.nameplate ? cosmetics().nameplates.find((b) => b.id === d.nameplate)?.name || d.nameplate : t('cos.none', 'None');
    if (id === 'accent') return null;
    if (id === 'name') return [d.name || me.discord?.globalName || '', d.status].filter(Boolean).join(' · ');
    if (id === 'title') return titleText(d.title) || t('pf.noTitle', 'No title');
    if (id === 'layout') return layoutLabel(d.layout);
    if (id === 'trophies') return t('m.peTrophiesN', '{n} of 3', { n: d.trophies.filter(Boolean).length });
    if (id === 'trusted') return d.trusted ? t('pf.lineOf', '{name} line', { name: speciesName(d.trusted.species) }) : d.legacy || t('pf.noTrusted', 'Not picked yet.');
    if (id === 'fav') return d.fav || t('cos.none', 'None');
    if (id === 'privacy') return { link: t('acct.visLink', 'Anyone with my handle'), friends: t('acct.visFriends', 'My friends'), nobody: t('acct.visNobody', 'Only me') }[d.vis];
    return '';
  };
  const names = PART_NAME();
  return html`<div class=${`screen ${nativeChrome ? 'native' : ''}`}>
    ${!nativeChrome && html`<div class="topbar"><button class="icon-btn plain" onClick=${leave}><${Icon} name="back" /></button><h1 class="h2 grow">${t('pf.edit', 'Edit profile')}</h1>
      <button class="acc-mini on" disabled=${busy} onClick=${save}>${t('m.save', 'Save')}</button></div>`}
    <div class="scroll pf-scroll">
      <div class="col" style="gap: 16px" data-editor="1">
        <${Masthead} prof=${prof} accent=${accentHex(cat, d.accent)} meta=${`@${me.handle}`} />
        <${Showcase} prof=${prof} />
        ${GROUPS.map(([g, ids]) => html`<div class="col" style="gap: 6px" key=${g}><div class="set-label">${GROUP_NAME()[g]}</div>
          ${ids.map((id) => html`<button key=${id} class="set-row" data-part=${id} onClick=${() => setOpen(id)}>
            <span class="grow" style="min-width: 0"><b>${names[id]}</b>${value(id) && html`<small class="ellipsis">${value(id)}</small>`}</span>
            ${id === 'accent' && html`<span class="pe-swatch" style=${`background:${accentHex(cat, d.accent) || '#5f8a4e'}`}></span>`}
            ${changed.includes(id) && html`<span class="pe-dot" title=${t('m.peChanged', 'Changed')}></span>`}
            <${Icon} name="next" size=${18} color="var(--ink-3)" /></button>`)}</div>`)}
        <small class="dim" style="padding: 0 4px">${changed.length ? t('m.peUnsaved', '1 change not saved yet|{count} changes not saved yet', { count: changed.length }) : t('m.peHint', 'Every pick shows above at once. Save sends it to your profile.')}</small>
      </div>
    </div>
    ${open && html`<${PartSheet} id=${open} d=${d} me=${me} set=${set} cat=${cat} onClose=${() => setOpen(null)} />`}
    ${asking && html`<${Dialog} onClose=${() => setAsking(false)}>
      <div class="sheet-title">${t('m.peDiscard', 'Discard your changes?')}</div>
      <p>${t('m.peDiscardText', 'Your profile stays as it was saved.')}</p>
      <div class="row"><button class="btn-secondary" onClick=${() => setAsking(false)}>${t('m.peKeepEditing', 'Keep editing')}</button>
        <button class="btn-secondary btn-danger" onClick=${() => navigate({ name: 'account' })}>${t('m.peDiscardYes', 'Discard')}</button></div>
    <//>`}
  </div>`;
}

/** The items of a kind this account may pick: owned ones (and the saved one, so it shows). */
function pickable(kind, current) {
  return cosmetics()[kind].filter((x) => x.owned || x.id === current);
}
/** souldew+ items of this kind the account doesn't have yet – one quiet row to the purchase screen (not a wall of locked cards). */
const lockedCount = (kind) => (showLocked() ? cosmetics()[kind].filter((x) => x.plus && !x.owned).length : 0);

function PartSheet({ id, d, me, set, cat, onClose }) {
  useCosmetics();
  const title = PART_NAME()[id];
  if (id === 'banner' || id === 'nameplate' || id === 'frame') {
    const kind = { banner: 'banners', nameplate: 'nameplates', frame: 'frames' }[id];
    const list = pickable(kind, d[id]);
    return html`<${Sheet} onClose=${onClose} title=${title}>
      <div class=${`pe-grid ${kind} scroll`} data-picker=${kind}>
        <button class=${`pe-pick none ${!d[id] ? 'on' : ''}`} onClick=${() => set({ [id]: null })}><span class="pe-art"></span><b>${t('cos.none', 'None')}</b></button>
        ${list.map((x) => html`<button key=${x.id} class=${`pe-pick ${d[id] === x.id ? 'on' : ''} ${x.owned ? '' : 'locked'}`} data-item=${x.id} onClick=${() => x.owned && set({ [id]: x.id })}>
          <span class="pe-art">${kind === 'banners' ? html`<${Banner} id=${x.id} size="card" intro=${false} animate=${d[id] === x.id ? 'always' : 'never'} />`
            : kind === 'frames' ? html`<${Frame} id=${x.id} size=${48} intro=${false} animate=${d[id] === x.id ? 'always' : 'never'}><span class="pe-av"></span><//>`
              : html`<${Nameplate} id=${x.id} animate=${d[id] === x.id ? 'always' : 'never'} class="pe-plate"><span class="pe-av small"></span><b>${d.name || me.name}</b><//>`}</span>
          <b class="ellipsis">${x.name}</b>${x.rarity && x.rarity !== 'free' && html`<small class=${`rarity r-${x.rarity}`}>${t(`cos.rarity.${x.rarity}`, x.rarity)}</small>`}</button>`)}
      </div>
      ${lockedCount(kind) > 0 && html`<button class="pe-more" data-plus-more=${kind} onClick=${() => { onClose(); openPurchase({ reason: id }); }}><${PlusMark} />
        <span class="grow">${t('m.peMorePlus', '{n} more with souldew+', { n: lockedCount(kind) })}</span><${Icon} name="next" size=${16} /></button>`}
      <button class="btn-primary" onClick=${onClose}>${t('m.done', 'Done')}</button>
    <//>`;
  }
  if (id === 'accent') {
    const list = cat?.accents?.length ? cat.accents : ACCENTS;
    return html`<${Sheet} onClose=${onClose} title=${title}>
      <div class="pe-accents" data-picker="accent">${list.map((a) => html`<button key=${a.key} class=${`pe-acc ${d.accent === a.key ? 'on' : ''}`} style=${`--c:${a.hex}`} aria-label=${a.key} onClick=${() => set({ accent: a.key })}><span></span></button>`)}</div>
      <small class="dim">${t('m.peAccentHint', 'The colour of your avatar’s ring and your profile’s highlights.')}</small>
      <button class="btn-primary" onClick=${onClose}>${t('m.done', 'Done')}</button>
    <//>`;
  }
  if (id === 'name') {
    return html`<${Sheet} onClose=${onClose} title=${title}>
      <div class="field"><label>${t('pf.displayName', 'Display name')}</label>
        <input class="input" maxLength=${NAME_MAX} value=${d.name} placeholder=${me.discord?.globalName || me.handle} onInput=${(e) => set({ name: e.target.value })} />
        <small class="dim">${me.methods?.discord === false ? t('m.pfNameHintHandle', 'Empty: your handle ({name}).', { name: me.handle }) : t('pf.displayNameHint', 'Empty: your Discord name ({name}).', { name: me.discord?.globalName || me.discord?.username || '' })}</small></div>
      <div class="field"><label>${t('pf.status', 'Status line')}</label>
        <input class="input" data-field="status" maxLength=${STATUS_MAX} value=${d.status} placeholder=${t('pf.statusPh', 'e.g. grinding Victory Road')} onInput=${(e) => set({ status: e.target.value })} /></div>
      <small class="dim">${t('acctErr.text', 'That text isn’t allowed – links, mentions and some words are filtered.').replace(/^.*?–\s*/, '')}</small>
      <button class="btn-primary" onClick=${onClose}>${t('m.done', 'Done')}</button>
    <//>`;
  }
  if (id === 'title' || id === 'trophies') return html`<${TrophyPick} id=${id} d=${d} set=${set} title=${title} onClose=${onClose} />`;
  if (id === 'layout') {
    return html`<${Sheet} onClose=${onClose} title=${title}>
      <div class="col" style="gap: 8px" data-picker="layout">${SHOWCASE_LAYOUTS.map((l) => html`<button key=${l} class=${`acc-run ${d.layout === l ? 'on' : ''}`} data-layout-pick=${l} onClick=${() => set({ layout: l })}>
        <span class=${`pe-lay ${l}`} aria-hidden="true"><i></i><i></i><i></i></span><span class="grow col" style="gap: 1px"><b>${layoutLabel(l)}</b>
        <small>${{ case: t('m.peLayCase', 'A glass case: trophies on plinths, your most trusted on its stand, your favourite cartridge'), lcd: t('m.peLayLcd', 'Your most trusted on the handheld’s screen, trophies as pins'), shelf: t('m.peLayShelf', 'Compact: three trophy tiles and your most trusted') }[l]}</small></span></button>`)}</div>
      <button class="btn-primary" onClick=${onClose}>${t('m.done', 'Done')}</button>
    <//>`;
  }
  if (id === 'trusted') return html`<${TrustedPick} d=${d} set=${set} title=${title} onClose=${onClose} />`;
  if (id === 'fav') {
    const played = new Map();
    for (const r of store.runs) {
      const g = (gameCatalog()?.games || []).find((x) => x.id === r.game?.id);
      if (g) played.set(shortGameName(g.title), (played.get(shortGameName(g.title)) || 0) + 1);
    }
    const all = [...new Set((gameCatalog()?.games || []).filter((g) => !g.variantOf && ['gb', 'gbc', 'gba', 'nds'].includes(g.system)).map((g) => shortGameName(g.title)))];
    const list = [...[...played.entries()].sort((a, b) => b[1] - a[1]).map(([x]) => x), ...all.filter((x) => !played.has(x)).sort((a, b) => a.localeCompare(b))];
    return html`<${Sheet} onClose=${onClose} title=${title}>
      <div class="col scroll" style="gap: 6px; max-height: 56vh" data-picker="fav">
        <button class=${`acc-run ${!d.fav ? 'on' : ''}`} onClick=${() => set({ fav: '' })}><span class="acc-radio"></span><span class="grow">${t('cos.none', 'None')}</span></button>
        ${list.map((x) => html`<button key=${x} class=${`acc-run ${d.fav === x ? 'on' : ''}`} onClick=${() => set({ fav: x })}><span class="acc-radio"></span><span class="grow">${x}</span>${played.has(x) && html`<small class="dim">${t('pf.runs', 'Runs')}: ${played.get(x)}</small>`}</button>`)}
      </div>
      <button class="btn-primary" onClick=${onClose}>${t('m.done', 'Done')}</button>
    <//>`;
  }
  // privacy: who sees the profile, the runs' numbers
  return html`<${Sheet} onClose=${onClose} title=${title}>
    <div class="field"><label>${t('acct.profileVis', 'Who can see my profile')}</label>
      <div class="seg wrap">${[['link', t('acct.visLink', 'Anyone with my handle')], ['friends', t('acct.visFriends', 'My friends')], ['nobody', t('acct.visNobody', 'Only me')]].map(([v, l]) => html`<button key=${v} class=${d.vis === v ? 'on' : ''} onClick=${() => set({ vis: v })}>${l}</button>`)}</div></div>
    <button class="set-row" data-field="runs" onClick=${() => set({ runs: !d.runs })}><span class="grow"><b>${t('acct.showRuns', 'Show my runs on my profile')}</b><small>${t('acct.showRunsHint', 'Uploads summary numbers only – runs, wins, catches, deaths, badges, play time and your last five runs. Turning it off deletes them.')}</small></span><span class=${`toggle ${d.runs ? 'on' : ''}`}></span></button>
    <button class="btn-primary" onClick=${onClose}>${t('m.done', 'Done')}</button>
  <//>`;
}

/** Title (one earned trophy's name) or the showcase trophies (up to three, in the order picked). */
function TrophyPick({ id, d, set, title, onClose }) {
  const tr = useTrophies();
  const earned = (tr?.achievements || []).filter((a) => a.ok);
  const list = cabinetList(earned, {}, (a) => achText(a.id, a.target).name);
  const picks = d.trophies.filter(Boolean);
  const toggle = (cid) => {
    if (picks.includes(cid)) return set({ trophies: d.trophies.map((x) => (x === cid ? null : x)) });
    const empty = d.trophies.findIndex((x) => !x);
    if (empty < 0) return toast(t('m.peTrophiesFull', 'Three are up – take one out first.'));
    set({ trophies: placeTrophy(d.trophies, empty, cid) });
  };
  return html`<${Sheet} onClose=${onClose} title=${title}>
    ${id === 'trophies' && html`<small class="dim">${t('m.peTrophiesHint', 'Up to three of the trophies you earned on this phone.')} ${t('m.peTrophiesN', '{n} of 3', { n: picks.length })}</small>`}
    <div class="col scroll" style="gap: 6px; max-height: 56vh" data-picker=${id}>
      ${id === 'title' && html`<button class=${`acc-run ${!d.title ? 'on' : ''}`} onClick=${() => set({ title: null })}><span class="acc-radio"></span><span class="grow">${t('pf.noTitle', 'No title')}</span></button>`}
      ${!list.length && html`<p class="pf-quiet">${id === 'title' ? t('pf.titleNone', 'Earn trophies to unlock titles.') : t('pf.noTrophies', 'Trophies you earn can go here.')}</p>`}
      ${list.map((a) => {
        const cid = toCatalogId(a.id);
        const on = id === 'title' ? d.title === cid : picks.includes(cid);
        const tx = achText(a.id, a.target);
        return html`<button key=${a.id} class=${`pe-ach ${on ? 'on' : ''}`} data-ach=${cid} onClick=${() => (id === 'title' ? set({ title: cid }) : toggle(cid))}>
          <${AchMedal} a=${a} size=${34} /><span class="grow col" style="gap: 1px; min-width: 0"><b class="ellipsis">${tx.name}</b><small class="ellipsis">${tx.desc}</small></span>
          <span class=${`rarity r-${a.rarity}`}>${rarityLabel(a.rarity)}</span>${on && html`<${Icon} name="check" size=${18} stroke=${2.4} color="var(--ok-ink)" />`}</button>`;
      })}
    </div>
    <button class="btn-primary" onClick=${onClose}>${t('m.done', 'Done')}</button>
  <//>`;
}

/** Most trusted: your regulars from this phone's runs, or any Pokémon by name, and a short note. */
function TrustedPick({ d, set, title, onClose }) {
  const regulars = useMemo(() => trustedChoices().slice(0, 12), []);
  const [q, setQ] = useState('');
  const found = q.trim().length >= 2 ? searchSpecies(q, (id) => speciesName(id)) : [];
  const pick = (species, line = lineRoot(species, pokeapi()?.evolvesFrom || [])) => set({ trusted: { species, line }, legacy: null });
  return html`<${Sheet} onClose=${onClose} title=${title}>
    <div class="col scroll" style="gap: 10px; max-height: 64vh" data-picker="trusted">
      ${regulars.length > 0 && html`<div class="set-label">${t('m.peRegulars', 'Your regulars')}</div>
        <div class="pe-mons">${regulars.map((l) => html`<button key=${l.line} class=${`pe-mon ${d.trusted?.line === l.line ? 'on' : ''}`} data-line=${l.line} onClick=${() => pick(l.species, l.line)}>
          <${Spr} species=${l.species} gen=${5} size=${56} plain /><b class="ellipsis">${speciesName(l.species)}</b><small>${t('sc.teams', 'team|teams', { count: l.teams })}: ${l.teams}</small></button>`)}</div>`}
      <div class="field"><label>${t('m.peAnyMon', 'Any other Pokémon')}</label>
        <input class="input" data-field="mon" value=${q} placeholder=${t('m.peMonPh', 'Name, e.g. Breloom')} onInput=${(e) => setQ(e.target.value)} /></div>
      ${found.length > 0 && html`<div class="pe-mons">${found.map((id) => html`<button key=${id} class=${`pe-mon ${d.trusted?.species === id ? 'on' : ''}`} data-mon=${id} onClick=${() => pick(id)}>
        <${Spr} species=${id} gen=${5} size=${56} plain /><b class="ellipsis">${speciesName(id)}</b></button>`)}</div>`}
      ${d.trusted && html`<div class="field"><label>${t('m.peNote', 'A note (optional)')}</label>
        <input class="input" data-field="note" maxLength=${TRUSTED_NOTE_MAX} value=${d.note} placeholder=${t('m.peNotePh', 'e.g. carried us through the E4')} onInput=${(e) => set({ note: e.target.value })} /></div>`}
      ${(d.trusted || d.legacy) && html`<button class="btn-secondary" onClick=${() => set({ trusted: null, legacy: null, note: '' })}>${t('m.peTrustedClear', 'Take it off the profile')}</button>`}
    </div>
    <button class="btn-primary" onClick=${onClose}>${t('m.done', 'Done')}</button>
  <//>`;
}
