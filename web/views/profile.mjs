// The souldew profile on the phone – desktop 3.0's design "A – Logbook" (web/views/profile.mjs, showcase.mjs) for one
// column: the banner on top with the avatar (and its frame) overhanging its lower edge, the name with its title plate
// and badges, the meta line, the status; the numbers (only when the player shares their runs); the showcase in the
// layout the player picked – 'case' (display case), 'lcd' (trainer card on the handheld's screen), 'shelf' (compact
// tiles) –; what they do now. Your own (from the account screen) and a friend's (route 'profile', id) look the same.
// Everything another player wrote is text, never HTML.
import { html, useState, useEffect, useMemo } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { useApp, Spr, toast } from '../lib/ui.mjs';
import { useChrome, nativeChrome } from '../lib/chrome.mjs';
import { speciesName, catalog as gameCatalog, pokeapi } from '../lib/data.mjs';
import { useTrophies } from '../lib/trophies.mjs';
import { achText, rarityLabel } from '../lib/trophytexts.mjs';
import { fromCatalogId } from '../lib/achievementids.mjs';
import { speciesInText, splitTrusted } from '../lib/trusted.mjs';
import { ACHIEVEMENTS } from '/shared/trophies.mjs';
import { shortGameName, DEFAULT_SHOWCASE_LAYOUT } from '/shared/social.mjs';
import { Banner, Frame } from '../lib/cosmetics/components.mjs';
import { useAccount, useCatalog, accentHex, profileOf, accountError, useSocial } from '../lib/account.mjs';
import { AchMedal } from './trophies.mjs';
import { Cart } from './cart.mjs';

const DEFS = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, a]));
const monthYear = (ms) => (ms ? new Date(ms).toLocaleDateString(document.documentElement.lang || undefined, { month: 'long', year: 'numeric' }) : '');

/** A showcase trophy (catalog id) → the achievement as the tiles draw it, the date only for your own. */
export function achOf(catalogId, earned = null) {
  const id = fromCatalogId(catalogId);
  const def = id && DEFS[id];
  if (!def) return null;
  const mine = earned?.find((a) => a.id === id);
  return { id, rarity: def.rarity, cat: def.cat, target: def.target || 1, hidden: false, ok: true, at: mine?.at ?? null };
}
/** A title (an earned trophy's catalog id) → its name. */
export const titleText = (catalogId) => {
  const a = catalogId ? fromCatalogId(catalogId) : null;
  return a ? achText(a).name : '';
};
/** The favourite game as the catalog knows it (its cover and cartridge), or just the title. */
export function gameOf(title) {
  if (!title) return null;
  const g = (gameCatalog()?.games || []).find((x) => !x.variantOf && ['gb', 'gbc', 'gba', 'nds'].includes(x.system) && shortGameName(x.title) === title);
  return { title, game: g || null };
}

/** The avatar box: the picture (or a quiet figure on the accent), the frame drawn round it, the presence dot on top. */
export function Avatar({ user, size = 40, presence = null, accent = null }) {
  const [broken, setBroken] = useState(false);
  const st = presence?.state;
  const dot = st ? (st === 'offline' ? 'off' : st === 'in_run' || st === 'playing' ? 'play' : 'on') : null;
  const src = user?.avatar && !broken ? user.avatar : null;
  return html`<span class="av-wrap" style=${accent ? `--acc:${accent}` : ''}><${Frame} id=${size >= 20 ? user?.frame || null : null} size=${size} class="av">
    ${src ? html`<img src=${src} alt="" width=${size} height=${size} loading="lazy" decoding="async" referrerpolicy="no-referrer" onError=${() => setBroken(true)} />`
      : html`<span class="av-blank" aria-hidden="true"><${Icon} name="user" size=${Math.round(size * 0.52)} /></span>`}
    ${dot && html`<span class=${`av-dot av-${dot}`} aria-hidden="true"></span>`}
  <//></span>`;
}

/** Supporter / souldew+ / Legend badges (API.md §8.0) – small, quiet. souldew+ and Legend show together. */
export function Badges({ badges = [] }) {
  if (!badges?.length) return null;
  const plus = badges.includes('plus');
  return html`<span class="pf-badges">
    ${plus && html`<span class="pf-badge plus"><${Icon} name="star" size=${11} stroke=${2.2} />souldew+</span>`}
    ${badges.includes('patron') && html`<span class="pf-badge patron"><${Icon} name="heart" size=${11} stroke=${2.2} />${t('acct.patron', 'Legend')}</span>`}
    ${!plus && badges.includes('supporter') && html`<span class="pf-badge sup"><${Icon} name="heart" size=${11} stroke=${2.2} />${t('acct.supporter', 'Supporter')}</span>`}
  </span>`;
}
export const TitlePlate = ({ text }) => (text ? html`<span class="pf-title"><${Icon} name="star" size=${10} stroke=${2.2} />${text}</span>` : null);

/** What a friend is doing, in one short line (the desktop's presenceText). */
export function presenceText(p) {
  if (!p || p.state === 'offline') return t('fr.offline', 'Offline');
  if (p.state === 'library') return t('fr.inLibrary', 'Online · in the library');
  if (p.state === 'playing') return p.game?.title ? t('fr.playing', 'Playing {game}', { game: p.game.title }) : t('fr.online', 'Online');
  if (p.state === 'in_run') {
    const mode = p.run?.mode === 'nuzlocke' ? t('runs.modeSolo', 'Solo Nuzlocke') : t('nav.soullink', 'SoulLink');
    return [p.game?.title, p.run?.name ? `${mode} · ${p.run.name}` : mode, p.location].filter(Boolean).join(' · ');
  }
  return t('fr.online', 'Online');
}

/** The masthead: banner, avatar overhanging it, name line, meta, status. `children`: the actions under it. */
export function Masthead({ prof, presence, accent, meta, children }) {
  return html`<header class="pf-m" style=${accent ? `--acc:${accent}` : ''}>
    <div class=${`pf-m-banner ${prof.banner ? '' : 'none'}`}><${Banner} id=${prof.banner || null} size="fill" shade /></div>
    <div class="pf-m-id">
      <span class="pf-m-av"><${Avatar} user=${prof} size=${80} presence=${presence} accent=${accent} /></span>
      <div class="pf-m-names">
        <h1 class="pf-m-name ellipsis">${prof.name}</h1>
        <div class="pf-m-plates"><${TitlePlate} text=${titleText(prof.title)} /><${Badges} badges=${prof.badges} /></div>
      </div>
    </div>
    ${meta && html`<div class="pf-m-meta">${meta}</div>`}
    ${prof.status && html`<p class="pf-m-status">“${prof.status}”</p>`}
    ${children}
  </header>`;
}

function Stat({ n, label, tone }) {
  return html`<div class=${`pf-stat ${tone || ''}`}><b>${n == null ? '–' : n.toLocaleString()}</b><span>${label}</span></div>`;
}
export function StatsStrip({ stats }) {
  const s = stats?.totals || {};
  return html`<div class="pf-stats">
    <${Stat} n=${s.runsStarted} label=${t('pf.runs', 'Runs')} />
    <${Stat} n=${s.runsCompleted} label=${t('pf.won', 'Won')} tone="ok" />
    <${Stat} n=${s.pokemonCaught} label=${t('pf.caught', 'Caught')} />
    <${Stat} n=${s.deaths} label=${t('pf.fallen', 'Fallen')} tone="bad" />
    <${Stat} n=${s.badgesEarned} label=${t('pf.badges', 'Badges')} />
    <${Stat} n=${s.playtimeMinutes == null ? null : Math.round(s.playtimeMinutes / 60)} label=${t('pf.hours', 'Hours')} />
  </div>`;
}

/** teams · top level · fell – nothing when the owner doesn't share them. */
function TrustedStats({ tr }) {
  if (!tr || tr.teams == null) return null;
  return html`<div class="sc-tstats">
    <span><b>${tr.teams}</b>${t('sc.teams', 'team|teams', { count: tr.teams })}</span>
    <span><b>${tr.topLevel}</b>${t('sc.topLv', 'top Lv')}</span>
    <span class=${tr.fell ? 'bad' : 'ok'}>${tr.fell ? html`<b>${tr.fell}</b>${t('sc.fell', 'fell')}` : t('sc.neverFell', 'never fell')}</span>
  </div>`;
}
const lineName = (tr) => t('pf.lineOf', '{name} line', { name: speciesName(tr.species) });

/** The old free-text "most trusted": the Pokémon it names (or a quiet ball) and the words. */
function LegacyTrusted({ text }) {
  const id = useMemo(() => speciesInText(text, pokeapi()?.names), [text]);
  const { head, rest } = splitTrusted(text);
  return html`<div class="sc-legacy">
    <span class=${`sc-stand ${id ? '' : 'blank'}`}>${id ? html`<${Spr} species=${id} gen=${5} size=${64} plain />` : html`<${Icon} name="ball" size=${22} />`}</span>
    <div class="col grow" style="gap: 2px; min-width: 0">${head && html`<b>${head}</b>`}<span class="prose" style="margin: 0">${rest}</span></div>
  </div>`;
}

function useParts(prof) {
  const tr = useTrophies();
  const sc = prof.showcase || {};
  return {
    trophies: (sc.trophies || []).map((id) => achOf(id, tr?.achievements)).filter(Boolean),
    trusted: sc.trusted || null, legacy: sc.trusted ? null : sc.trustedText || null, fav: gameOf(sc.favoriteGame),
  };
}
export const showcaseEmpty = (prof) => {
  const sc = prof?.showcase || {};
  return !(sc.trophies || []).length && !sc.trusted && !sc.trustedText && !sc.favoriteGame;
};

function Head({ title, onEdit }) {
  return html`<div class="pf-head"><h2>${title}</h2><span class="pf-rule"></span>
    ${onEdit && html`<button class="pf-head-btn" data-profile="arrange" onClick=${onEdit}>${t('sc.arrange', 'Arrange')}</button>`}</div>`;
}

function FavRow({ fav }) {
  if (!fav) return null;
  return html`<div class="sc-favrow">${fav.game ? html`<span class="sc-favcart"><${Cart} game=${fav.game} size="mini" /></span>` : html`<span class="sc-favblank"><${Icon} name="play" size=${16} /></span>`}
    <div class="col" style="gap: 1px; min-width: 0"><b class="ellipsis">${fav.title}</b><small>${t('pf.favorite', 'Favourite game')}</small></div></div>`;
}

function TrophyTile({ a, cls }) {
  const tx = achText(a.id, a.target);
  return html`<div class=${`${cls} r-${a.rarity}`}><span class="sc-medal"><${AchMedal} a=${a} size=${cls === 'sc-ped' ? 40 : 30} /></span><b>${tx.name}</b>
    <span class=${`rarity r-${a.rarity}`}>${rarityLabel(a.rarity)}</span></div>`;
}

/** The showcase in the player's layout (friends see the same). `onEdit`: your own – "Arrange" opens the editor. */
export function Showcase({ prof, own = false, onEdit = null }) {
  const { trophies, trusted, legacy, fav } = useParts(prof);
  const layout = prof.showcaseLayout || DEFAULT_SHOWCASE_LAYOUT;
  if (showcaseEmpty(prof)) {
    if (!own) return null;
    return html`<section class="pf-section"><${Head} title=${t('pf.showcase', 'Showcase')} onEdit=${onEdit} />
      <p class="pf-quiet">${t('m.scEmptyOwn', 'Nothing in your showcase yet – Arrange puts up to three trophies, your most trusted Pokémon and your favourite game here.')}</p></section>`;
  }
  if (layout === 'lcd') {
    return html`<section class="pf-section sc-lcd-sec" data-layout="lcd"><${Head} title=${t('sc.layoutLcd', 'Trainer card')} onEdit=${onEdit} />
      ${trusted ? html`<div class="sc-lcd">
        <div class="sc-lcd-screen"><${Spr} species=${trusted.species} gen=${5} size=${96} plain /></div>
        <div class="sc-lcd-info"><b class="px">${speciesName(trusted.species).toUpperCase()}</b>
          ${trusted.teams != null && html`<dl><dt>${t('sc.teamsShort', 'Teams')}</dt><dd>${trusted.teams}</dd><dt>${t('sc.topLv', 'top Lv')}</dt><dd>${trusted.topLevel}</dd><dt>${t('sc.fell', 'fell')}</dt><dd>${trusted.fell}</dd></dl>`}
          ${trusted.note && html`<span class="sc-lcd-note">“${trusted.note}”</span>`}</div>
      </div>` : legacy && html`<${LegacyTrusted} text=${legacy} />`}
      ${trophies.length > 0 && html`<div class="sc-pins">${trophies.map((a) => html`<${TrophyTile} key=${a.id} a=${a} cls="sc-pin" />`)}</div>`}
      <${FavRow} fav=${fav} />
    </section>`;
  }
  if (layout === 'shelf') {
    return html`<section class="pf-section" data-layout="shelf"><${Head} title=${t('pf.showcase', 'Showcase')} onEdit=${onEdit} />
      ${trophies.length > 0 && html`<div class="sc-tiles">${trophies.map((a) => html`<${TrophyTile} key=${a.id} a=${a} cls="sc-tile" />`)}</div>`}
      ${trusted ? html`<div class="sc-tcard"><span class="sc-stand"><${Spr} species=${trusted.species} gen=${5} size=${72} plain /></span>
        <div class="col grow" style="gap: 3px; min-width: 0"><small class="pf-tag">${t('pf.trusted', 'Most trusted')}</small><b>${lineName(trusted)}</b><${TrustedStats} tr=${trusted} />
          ${trusted.note && html`<span class="sc-note">“${trusted.note}”</span>`}</div></div>` : legacy && html`<${LegacyTrusted} text=${legacy} />`}
      <${FavRow} fav=${fav} />
    </section>`;
  }
  // 'case' – the display case
  return html`<section class="pf-section" data-layout="case"><${Head} title=${t('pf.showcase', 'Showcase')} onEdit=${onEdit} />
    <div class="sc-case">
      ${trophies.length > 0 && html`<div class="sc-case-row" style=${`--n:${trophies.length}`}>${trophies.map((a) => html`<${TrophyTile} key=${a.id} a=${a} cls="sc-ped" />`)}</div>`}
      ${trusted ? html`<div class="sc-case-mon"><span class="sc-light" aria-hidden="true"></span><span class="sc-case-sprite"><${Spr} species=${trusted.species} gen=${5} size=${112} plain /></span>
        <div class="col grow" style="gap: 4px; min-width: 0"><small class="pf-tag">${t('pf.trusted', 'Most trusted')}</small><b class="sc-case-name">${lineName(trusted)}</b><${TrustedStats} tr=${trusted} />
          ${trusted.note && html`<span class="sc-note">“${trusted.note}”</span>`}</div></div>`
        : legacy && html`<div class="sc-case-mon"><${LegacyTrusted} text=${legacy} /></div>`}
      ${fav && html`<div class="sc-case-fav">${fav.game ? html`<span class="sc-favcart big"><${Cart} game=${fav.game} size="mini" /></span>` : html`<span class="sc-favblank"><${Icon} name="play" size=${18} /></span>`}
        <div class="col" style="gap: 2px; min-width: 0"><small class="pf-tag">${t('pf.favorite', 'Favourite game')}</small><b>${fav.title}</b></div></div>`}
    </div>
  </section>`;
}

/** What they do now (presence). */
export function NowCard({ presence, ownVis = null }) {
  const p = presence;
  const live = p && (p.state === 'in_run' || p.state === 'playing');
  return html`<section class="pf-section"><div class="pf-head"><h2>${t('pf.now', 'Now')}</h2><span class="pf-rule"></span>
      ${ownVis && html`<span class="pf-tag">${ownVis === 'friends' ? t('pf.visibleFriends', 'Visible to friends') : t('pf.hiddenNow', 'Hidden from friends')}</span>`}</div>
    ${live ? html`<div class="pf-now"><span class="pf-led" aria-hidden="true"></span><span class="pf-now-live">${t('fr.live', 'LIVE')}</span>
      <span class="grow col" style="min-width: 0"><b class="ellipsis">${[p.game?.title, p.run?.name].filter(Boolean).join(' · ')}</b>${p.location && html`<small>${p.location}</small>`}</span></div>`
      : html`<p class="pf-quiet">${presenceText(p)}</p>`}
  </section>`;
}

/** A friend's profile (route { name: 'profile', id }): masthead, numbers, showcase, now – and "Invite to a run". */
export function FriendProfileView({ id, onInvite, onMore }) {
  const acc = useAccount();
  const cat = useCatalog();
  const { navigate } = useApp();
  const [prof, setProf] = useState(null);
  const [err, setErr] = useState(null);
  const social = useSocial(!!acc.signedIn, 30000);
  const back = () => navigate({ name: 'account' });
  useChrome({ tab: 'more', title: prof?.name || t('nav.friends', 'Friends'), back: true,
    actions: prof && onMore ? [{ id: 'person', sf: 'ellipsis.circle', label: t('fr.more', 'More'), run: () => onMore(prof) }] : [] });
  useEffect(() => {
    const h = (e) => {
      e.preventDefault?.();
      back();
    };
    window.addEventListener('sd-back', h);
    return () => window.removeEventListener('sd-back', h);
  }, []);
  useEffect(() => {
    setProf(null);
    setErr(null);
    profileOf(id).then(setProf, setErr);
  }, [id]);
  const friend = social.data?.friends?.find((f) => f.user.id === id);
  const accent = prof ? accentHex(cat, prof.accent) : null;
  const meta = prof ? [`@${prof.handle}`, prof.memberSince && t('pf.since', 'on souldew since {date}', { date: monthYear(prof.memberSince) }),
    friend?.since && t('fr.since', 'friends since {date}', { date: monthYear(friend.since) })].filter(Boolean).join(' · ') : '';
  return html`<div class=${`screen ${nativeChrome ? 'native' : ''}`}>
    ${!nativeChrome && html`<div class="topbar"><button class="icon-btn plain" onClick=${back}><${Icon} name="back" /></button><h1 class="h2 grow">${prof?.name || ''}</h1>
      ${prof && onMore && html`<button class="icon-btn plain" onClick=${() => onMore(prof)}><${Icon} name="dots" /></button>`}</div>`}
    <div class="scroll pf-scroll">
      ${err ? html`<div class="pf-gone"><${Icon} name="user" size=${40} /><b>${t('pf.notVisible', 'This profile isn’t visible')}</b>
          <p class="prose">${err.code === 'not_found' ? t('pf.notVisibleText', 'It may be private, or the player isn’t on souldew any more.') : accountError(err)}</p></div>`
        : !prof ? html`<div class="pf-loading"><span class="spin"></span></div>`
          : html`<div class="col" style="gap: 18px" data-profile=${prof.handle}>
          <${Masthead} prof=${prof} presence=${friend?.presence} accent=${accent} meta=${meta}>
            ${prof.relationship === 'friend' && onInvite && html`<button class="btn-primary pf-invite" data-profile="invite" onClick=${() => onInvite(prof)}><${Icon} name="link" size=${18} />${t('fr.inviteTo', 'Invite to a run')}</button>`}
          <//>
          ${prof.stats ? html`<${StatsStrip} stats=${prof.stats} />` : html`<div class="pf-private"><${Icon} name="lock" size=${13} />${t('pf.privateOther', '{name} keeps their runs private.', { name: prof.name })}</div>`}
          <${Showcase} prof=${prof} />
          <${NowCard} presence=${friend?.presence} />
        </div>`}
    </div>
  </div>`;
}

/** Copies a text and says so. */
export function copyText(text) {
  if (!text) return;
  navigator.clipboard?.writeText(text).then(() => toast(t('m.copied', 'Copied')), () => {});
}
