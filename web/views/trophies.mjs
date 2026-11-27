// Erfolge: the achievements, the medal case and the Pokédex across every run – the desktop's trophies (rules:
// shared/trophies.mjs, texts: lib/trophytexts.mjs, pixel medals: lib/medals.mjs), laid out for a phone.
import { html, useState, useMemo } from '/vendor/htm-preact.mjs';
import { t, currentLang } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { Sheet, Spr } from '../lib/ui.mjs';
import { speciesName } from '../lib/data.mjs';
import { useTrophies } from '../lib/trophies.mjs';
import { Medal } from '../lib/medals.mjs';
import { achText, catLabel, rarityLabel, tierLabel, medalName, medalHow } from '../lib/trophytexts.mjs';
import { GENERATIONS, SUPPORTED_MAX, CATEGORIES, TIERS, POINTS, obtainable } from '/shared/trophies.mjs';
import { nativeChrome } from '../lib/chrome.mjs';
import { useTabChrome, BottomNav } from './home.mjs';

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'];
// an achievement's rarity shown as the metal of its little medal
const RARITY_METAL = { common: 'bronze', uncommon: 'silver', rare: 'gold', epic: 'platinum', legendary: 'master' };
const day = (at) => (at ? new Intl.DateTimeFormat(currentLang(), { dateStyle: 'medium' }).format(at) : '');
const pad = (id) => `#${String(id).padStart(3, '0')}`;

export function TrophiesView() {
  const tr = useTrophies();
  const [tab, setTab] = useState('ach');
  useTabChrome('trophies', t('m.trophies', 'Trophies'));
  const got = (tr?.achievements || []).filter((a) => a.ok);
  const points = got.reduce((s, a) => s + (POINTS[a.rarity] || 0), 0);
  const medalsEarned = (tr?.medals || []).filter((m) => m.tier >= 0).length;
  return html`<div class=${`screen ${nativeChrome ? 'native' : ''}`}>
    ${!nativeChrome && html`<div class="topbar" style="padding: 22px 20px 12px"><h1 class="h1">${t('m.trophies', 'Trophies')}</h1></div>`}
    <div class="scroll" style="padding: 4px 16px 24px">
      ${!tr ? html`<div class="empty"><span class="spin"></span><p>${t('trophy.loading', 'Counting your runs …')}</p></div>` : html`<div class="col" style="gap: 14px">
        <div class="tr-card">
          <div class="tr-score"><b class="pixel">${points.toLocaleString(currentLang())}</b><span>${t('trophy.statPoints', 'trophy points')}</span></div>
          <div class="tr-stats">
            <div class="stat"><b>${got.length}<small>/${tr.achievements.length}</small></b><span>${t('trophy.statAch', 'achievements')}</span></div>
            <div class="stat"><b>${medalsEarned}<small>/${tr.medals.length}</small></b><span>${t('trophy.statMedals', 'medals')}</span></div>
            <div class="stat"><b>${tr.totals.caught}</b><span>${t('m.trSpecies', 'species')}</span></div>
            <div class="stat"><b>${tr.totals.seen}</b><span>${t('trophy.statSeen', 'seen')}</span></div>
          </div>
        </div>
        <div class="seg" role="tablist">
          ${[['ach', t('trophy.tabAch', 'Achievements')], ['medals', t('trophy.tabMedals', 'Medals')], ['dex', t('trophy.tabDex', 'Pokédex')]].map(([k, l]) => html`<button key=${k} role="tab" aria-selected=${tab === k} class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${l}</button>`)}
        </div>
        ${tab === 'ach' && html`<${Achievements} tr=${tr} />`}
        ${tab === 'medals' && html`<${MedalCase} tr=${tr} />`}
        ${tab === 'dex' && html`<${Pokedex} tr=${tr} />`}
      </div>`}
    </div>
    <${BottomNav} active="trophies" />
  </div>`;
}

// ---- achievements ------------------------------------------------------------------------------------------------------
export function AchMedal({ a, size = 40 }) {
  return html`<${Medal} kind=${a.cat} tier=${a.ok ? RARITY_METAL[a.rarity] : null} size=${size} shine=${a.ok} />`;
}

function AchRow({ a }) {
  const secret = a.hidden && !a.ok;
  const { name, desc } = achText(a.id, a.target);
  const pct = Math.round((a.n / a.target) * 100);
  return html`<div class=${`ach-row ${a.ok ? 'got' : ''} r-${a.rarity}`}>
    <div class="ach-medal">${secret ? html`<span class="ach-secret">?</span>` : html`<${AchMedal} a=${a} />`}</div>
    <div class="grow col" style="gap: 3px; min-width: 0">
      <span class="ach-name">${secret ? t('trophy.secret', 'Secret achievement') : name}</span>
      <span class="ach-desc">${secret ? t('trophy.secretText', 'Keep playing – you’ll know it when it happens.') : desc}</span>
      <div class="row" style="gap: 8px; margin-top: 2px">
        <span class=${`rarity r-${a.rarity}`}>${rarityLabel(a.rarity)}</span>
        <span class="dim" style="font-size: 11.5px">${t('trophy.points', '{n} pts', { n: POINTS[a.rarity] })}</span>
        <span class="grow"></span>
        ${a.ok ? html`<span class="ach-date"><${Icon} name="check" size=${13} stroke=${2.4} />${day(a.at)}</span>`
          : a.target > 1 && !secret ? html`<span class="ach-prog"><i><i style=${`width:${pct}%`}></i></i>${a.n}/${a.target}</span>` : null}
      </div>
    </div>
  </div>`;
}

function Achievements({ tr }) {
  const [cat, setCat] = useState('all');
  const list = tr.achievements;
  const recent = list.filter((a) => a.ok).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 6);
  const order = (a) => (a.ok ? 0 : a.target > 1 && a.n > 0 ? 1 : a.hidden ? 3 : 2);
  const shown = list.filter((a) => cat === 'all' || a.cat === cat).sort((a, b) => order(a) - order(b) || (a.ok && b.ok ? (b.at || 0) - (a.at || 0) : b.n / b.target - a.n / a.target));
  return html`<div class="col" style="gap: 12px">
    ${recent.length > 0 && cat === 'all' && html`<div class="col" style="gap: 8px">
      <div class="set-label" style="margin: 0">${t('trophy.recent', 'Recently unlocked')}</div>
      <div class="ach-recent">${recent.map((a) => html`<div key=${a.id} class="ach-mini"><${AchMedal} a=${a} size=${34} /><b class="ellipsis">${achText(a.id, a.target).name}</b><span>${day(a.at)}</span></div>`)}</div>
    </div>`}
    <div class="chips">
      <button class=${`chip ${cat === 'all' ? 'on' : ''}`} onClick=${() => setCat('all')}>${t('trophy.all', 'All')} ${list.filter((a) => a.ok).length}/${list.length}</button>
      ${CATEGORIES.map((c) => {
        const l = list.filter((a) => a.cat === c);
        return html`<button key=${c} class=${`chip ${cat === c ? 'on' : ''}`} onClick=${() => setCat(cat === c ? 'all' : c)}>${catLabel(c)} ${l.filter((a) => a.ok).length}/${l.length}</button>`;
      })}
    </div>
    <div class="col" style="gap: 8px">${shown.map((a) => html`<${AchRow} key=${a.id} a=${a} />`)}</div>
  </div>`;
}

// ---- medal case ------------------------------------------------------------------------------------------------------------
function MedalSlot({ m, big, onOpen }) {
  const tier = m.tier >= 0 ? TIERS[m.tier] : null;
  const next = m.steps.find((s, i) => i > m.tier && s > m.value);
  const label = html`<b class="ellipsis">${medalName(m)}</b>
    <span class=${`medal-tier ${tier ? `t-${tier}` : ''}`}>${tier ? tierLabel(tier) : big ? t('medal.none', 'not earned yet') : `${m.value}/${next ?? m.total}`}</span>`;
  return html`<button class=${`medal-slot ${big ? 'big' : ''} ${tier ? 'got' : ''}`} onClick=${() => onOpen(m)} aria-label=${`${medalName(m)} – ${tier ? tierLabel(tier) : t('medal.none', 'not earned yet')}`}>
    <${Medal} kind=${m.kind === 'category' ? m.cat : m.kind} gen=${m.gen} tier=${tier} size=${big ? 84 : 58} />
    ${big ? html`<div class="col grow" style="gap: 4px; align-items: flex-start; min-width: 0">${label}
      <span class="dim" style="font-size: 12px; text-align: left">${next !== undefined ? t('medal.next', '{n}/{of} → {tier}', { n: m.value, of: next, tier: tierLabel(TIERS[m.steps.indexOf(next)]) }) : t('medal.maxed', 'Top tier')}</span></div>` : label}
  </button>`;
}

function MedalCase({ tr }) {
  const [open, setOpen] = useState(null);
  const ms = tr.medals.map((m) => (m.kind === 'dex' ? { ...m, ...GENERATIONS.find((g) => g.gen === m.gen) } : m));
  const champ = ms.find((m) => m.kind === 'champion');
  return html`<div class="col" style="gap: 12px">
    <div class="case">
      ${champ && html`<${MedalSlot} m=${champ} big onOpen=${setOpen} />`}
      <div class="set-label" style="margin: 6px 0 0">${t('medal.trophyRow', 'Trophy medals')}</div>
      <div class="medal-grid">${ms.filter((m) => m.kind === 'category').map((m) => html`<${MedalSlot} key=${m.id} m=${m} onOpen=${setOpen} />`)}</div>
      <div class="set-label" style="margin: 6px 0 0">${t('medal.dexRow', 'Pokédex medals')}</div>
      <div class="medal-grid">${ms.filter((m) => m.kind === 'dex').map((m) => html`<${MedalSlot} key=${m.id} m=${m} onOpen=${setOpen} />`)}</div>
    </div>
    ${open && html`<${Sheet} onClose=${() => setOpen(null)} title=${medalName(open)}>
      <p class="prose" style="margin: 0">${medalHow(open)}</p>
      <div class="col" style="gap: 6px">${TIERS.map((tier, i) => html`<div key=${tier} class=${`tier-row ${i <= open.tier ? 'got' : ''}`}>
        <${Medal} kind=${open.kind === 'category' ? open.cat : open.kind} gen=${open.gen} tier=${i <= open.tier ? tier : null} size=${34} shine=${false} />
        <b class="grow">${tierLabel(tier)}</b><span class="mono">${Math.min(open.value, open.steps[i])}/${open.steps[i]}</span>
        ${i <= open.tier && html`<${Icon} name="check" size=${16} color="var(--tri)" stroke=${2.4} />`}
      </div>`)}</div>
    <//>`}
  </div>`;
}

// ---- Pokédex ------------------------------------------------------------------------------------------------------------------
function Pokedex({ tr }) {
  const per = Object.fromEntries(tr.totals.perGen.map((g) => [g.gen, g]));
  const firstGen = GENERATIONS.find((g) => per[g.gen]?.caught > 0)?.gen || 1;
  const [gen, setGen] = useState(firstGen);
  const [show, setShow] = useState('all');
  const [pick, setPick] = useState(null);
  const g = GENERATIONS[gen - 1];
  const ids = useMemo(() => {
    const out = [];
    for (let id = g.from; id <= g.to; id++) {
      const e = tr.dex[id];
      if (show === 'caught' && !e?.caught) continue;
      if (show === 'missing' && e?.caught) continue;
      out.push(id);
    }
    return out;
  }, [gen, show, tr]);
  const supported = GENERATIONS.filter((x) => x.to <= SUPPORTED_MAX);
  return html`<div class="col" style="gap: 12px">
    <div class="gen-row">${supported.map((x) => {
      const p = per[x.gen];
      return html`<button key=${x.gen} class=${`gen-chip ${gen === x.gen ? 'on' : ''}`} onClick=${() => setGen(x.gen)}>
        <b>${ROMAN[x.gen]}</b><span>${p.caught}/${p.total}</span><i class="gen-bar"><i style=${`width:${Math.round((p.caught / p.total) * 100)}%`}></i></i></button>`;
    })}</div>
    <div class="row" style="justify-content: space-between">
      <span class="pixel" style="font-size: 17px">${g.region}</span>
      <div class="seg small" style="width: 210px">${[['all', t('dex.fAll', 'All')], ['caught', t('dex.fCaught', 'Caught')], ['missing', t('dex.fMissing', 'Missing')]].map(([k, l]) => html`<button key=${k} class=${show === k ? 'on' : ''} onClick=${() => setShow(k)}>${l}</button>`)}</div>
    </div>
    <div class="dex-grid">${ids.map((id) => {
      const e = tr.dex[id];
      const st = !obtainable(id) ? 'locked' : e?.caught ? 'caught' : e && e.seenAt !== null ? 'seen' : 'unknown';
      return html`<button key=${id} class=${`dex-cell ${st}`} onClick=${() => setPick(id)} aria-label=${`${pad(id)} ${speciesName(id)}`}>
        <span class="dex-no">${pad(id)}</span>
        ${st === 'unknown' ? html`<span class="dex-q">?</span>` : html`<${Spr} species=${id} gen=${gen} size=${58} plain center cls="dex-spr" />`}
        ${e?.shiny > 0 && html`<span class="dex-star">★</span>`}
      </button>`;
    })}</div>
    ${pick && html`<${DexSheet} id=${pick} e=${tr.dex[pick]} gen=${gen} onClose=${() => setPick(null)} />`}
  </div>`;
}

function DexSheet({ id, e, gen, onClose }) {
  const st = e?.caught ? 'caught' : e && e.seenAt !== null ? 'seen' : 'unknown';
  return html`<${Sheet} onClose=${onClose} title=${`${pad(id)} ${st === 'unknown' ? '???' : speciesName(id)}`}>
    <div class="row" style="gap: 14px">
      <div class=${`dex-cell ${st}`} style="width: 86px; height: 86px">${st === 'unknown' ? html`<span class="dex-q">?</span>` : html`<${Spr} species=${id} gen=${gen} size=${76} plain center cls="dex-spr" />`}</div>
      <div class="col grow" style="gap: 4px">
        <b>${{ caught: t('dex.caught', 'caught'), seen: t('dex.seen', 'seen'), unknown: t('dex.unknown', 'not seen yet') }[st]}</b>
        ${e?.caught > 0 && html`<span class="dim">${t('m.dexTimes', 'caught {n}× · {d} died', { n: e.caught, d: e.died || 0 })}</span>`}
        ${e?.first && html`<span class="dim">${t('m.dexFirst', 'first: {run}{area}', { run: e.first.runName || '', area: e.first.areaName ? ` · ${e.first.areaName}` : '' })}</span>`}
      </div>
    </div>
    ${e?.history?.length > 0 && html`<div class="menu-list">${e.history.slice(0, 8).map((h, i) => html`<div key=${i} class="menu-item" style="min-height: 44px">
      <span class="grow">${h.nickname || speciesName(h.as || id)}<small>${[h.runName, h.areaName, h.level ? `Lv ${h.level}` : ''].filter(Boolean).join(' · ')}</small></span>
      ${h.dead ? html`<${Icon} name="skull" size=${16} color="var(--cir)" />` : h.shiny ? html`<span class="dex-star" style="position: static">★</span>` : null}
    </div>`)}</div>`}
  <//>`;
}
