// The live battle panel: who's fighting on both sides (read from RAM), their types, how hard your types hit the
// opponent and what that means for your team – the desktop's battle helper (session-info.mjs BattlePanel), compact.
import { html, useRef, useState, useLayoutEffect } from '/vendor/htm-preact.mjs';
import { t, currentLang } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { speciesName, typeLabel, baseTypes, pokeapi } from '../lib/data.mjs';
import { catchRow, chanceText, holdFoeStatus, statusKind } from '/shared/catchrate.mjs';
import { effectiveness } from '/shared/typechart.mjs';
import { short, hpPct, hpColorLcd } from '../lib/ui.mjs';
import { typeHelpOn } from '../lib/run.mjs';

const TYPE_COL = {
  normal: ['#a9a59b33', '#d6d2c8'], fire: ['#e58a5a33', '#f2b08c'], water: ['#7f9ddb33', '#aac0ee'], grass: ['#6fb39b33', '#9ed3bf'],
  electric: ['#e1c25a33', '#efd98a'], ice: ['#8fd3dc33', '#b6e6ec'], fighting: ['#dc726833', '#ef9a90'], poison: ['#b07fc933', '#d3abe3'],
  ground: ['#c9a46a33', '#e2c595'], flying: ['#9fb3e633', '#c3d0f0'], psychic: ['#e07fa833', '#f0a9c8'], bug: ['#a3b85a33', '#c8d68a'],
  rock: ['#b5a16f33', '#d6c595'], ghost: ['#8a7fc933', '#b3abe3'], dragon: ['#7f6fdc33', '#ada3f0'], dark: ['#7a6e6633', '#b3a89f'],
  steel: ['#9aa7b333', '#c3ccd4'], fairy: ['#e3a6d233', '#f0c6e3'],
};
export const TypeChip = ({ type }) => {
  const c = TYPE_COL[type] || ['#a9a59b33', '#d6d2c8'];
  return html`<span class="type" style=${`background:${c[0]};color:${c[1]}`}>${typeLabel(type)}</span>`;
};

const mult = (x) => (x === 0 ? '×0' : x === 0.25 ? '×¼' : x === 0.5 ? '×½' : `×${x}`);

/** Types of a species in this run (the ROM's own when it has some, rd.types), `gen` for the official fallback. */
export const typesOf = (rd, species, gen) => (rd ? rd.types(species, 'p1') : baseTypes(species, gen)) || [];

const BALL_ITEMS = { poke: 'poke-ball', great: 'great-ball', ultra: 'ultra-ball', safari: 'safari-ball', net: 'net-ball', nest: 'nest-ball', beast: 'beast-ball' };
/** A ball by the games' own name in the app's language (PokeAPI's item names – the desktop's ballName). */
function ballName(ball) {
  const names = pokeapi()?.items?.names;
  const key = BALL_ITEMS[ball];
  return names?.[currentLang()]?.[key] || names?.en?.[key] || key;
}
const STATUS = () => ({ slp: t('party.slp', 'SLP'), psn: t('party.psn', 'PSN'), tox: t('party.tox', 'TOX'), brn: t('party.brn', 'BRN'), frz: t('party.frz', 'FRZ'), par: t('party.par', 'PAR') });

/**
 * The chance to catch the wild opponent with one ball (shared/catchrate.mjs – desktop 2.8.0), per the game's own
 * formula: Poké, Great and Ultra Ball and the one situational ball that helps. Not where no ball can be thrown (a
 * tutorial, the Safari Zone of Gen 2–4). Without a status from the reader (Gen 5) it counts none. → { row, statusRead }
 * or null. (On the phone it takes the place of the type tip in wild battles – the panel must not grow into the buttons.)
 */
function catchOf({ foe, types, gen, game, balls, hold }) {
  hold.current = holdFoeStatus(hold.current, `${foe.species}:${foe.level}:${foe.maxHp}`, foe.status);
  if (balls === 'none' || !foe.catchRate) return null;
  const { read: statusRead, status } = hold.current;
  const row = catchRow({ gen, rate: foe.catchRate, hp: foe.hp, maxHp: foe.maxHp, level: foe.level, status, species: foe.species }, { game: game || '', types, safari: balls === 'safari' });
  return row ? { row, statusRead } : null;
}

function CatchRow({ c }) {
  const cls = (p) => (p >= 0.5 ? 'good' : p < 0.1 ? 'bad' : '');
  return html`<div class="catchrow" role="group" aria-label=${t('battle.catch', 'Catch chance')}>
    <span class="catch-lbl">${t('battle.catch', 'Catch chance')}${!c.statusRead ? html`<small>${t('battle.catchNoStatus', 'status not read')}</small>` : ''}</span>
    ${c.row.map(({ ball, p }) => html`<span key=${ball} class=${`catch-chip ${cls(p)}`}><span class="s ellipsis">${ballName(ball)}</span><b>${chanceText(p)}</b></span>`)}
  </div>`;
}

/**
 * `maxH`: the card's fixed height between the picture and the buttons – the panel never grows into them; it drops what
 * doesn't fit (the team's matchups first, then it goes compact: one line per side, one line of advice). `line`: the
 * whole battle in one row (the bar under the picture in landscape).
 */
export function BattlePanel({ battle, party, rd, gen, doc, manifest, game, maxH = 0, line = false }) {
  const hold = useRef(null);
  const box = useRef(null);
  const foe = battle?.enemy;
  // density 0 full · 1 without matchups · 2 compact – measured, per opponent and card height (any language, any text size)
  const fitKey = `${foe?.species}:${foe?.level}:${maxH}:${battle?.kind}`;
  const [fit, setFit] = useState({ key: fitKey, d: 0 });
  const dens = fit.key === fitKey ? fit.d : 0;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !maxH || line) return;
    if (el.scrollHeight > maxH + 0.5 && dens < 2) setFit({ key: fitKey, d: dens + 1 });
  });
  if (!foe) return null;
  const foeSt = statusKind(foe.status);
  const foeTypesNow = (foe.types && foe.types.length ? foe.types : typesOf(rd, foe.species, gen)).map((x) => String(x).toLowerCase());
  const caught = battle.kind === 'wild' ? catchOf({ foe, types: foeTypesNow, gen, game, balls: battle.balls, hold }) : null;
  const help = typeHelpOn(doc, manifest);
  const foeTypes = (foe.types && foe.types.length ? foe.types : typesOf(rd, foe.species, gen)).map((x) => String(x).toLowerCase());
  const mine = party?.[battle.active?.index ?? 0] || party?.[0];
  const mineTypes = mine ? typesOf(rd, mine.species, gen) : [];
  const known = !rd || rd.matchupsKnown !== false;
  // which attacking types hit the opponent hard
  const strong = known ? [...new Set(['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', ...(gen >= 6 || rd?.fairy ? ['fairy'] : [])])]
    .filter((a) => !(gen <= 1 && (a === 'dark' || a === 'steel')))
    .map((a) => [a, effectiveness(a, foeTypes, gen)]).filter(([, m]) => m >= 2).sort((a, b) => b[1] - a[1]) : [];
  const team = (party || []).filter((m) => !m.isEgg).slice(0, 6);
  const best = (m) => Math.max(0, ...typesOf(rd, m.species, gen).map((tp) => effectiveness(String(tp).toLowerCase(), foeTypes, gen)));
  const fp = hpPct(foe.hp, foe.maxHp);
  const mp = mine ? hpPct(mine.hp, mine.maxHp) : 0;
  const catchEl = caught && html`<${CatchRow} c=${caught} />`;
  const tipText = help && known && (strong.length ? t('m.tipStrong', '{types} moves hit {name} super effectively.', { types: strong.slice(0, 3).map(([a, m]) => `${typeLabel(a)}${m >= 4 ? ' (×4)' : ''}`).join(', '), name: speciesName(foe.species) })
    : t('m.tipNone', 'No type hits {name} super effectively – go for strong moves.', { name: speciesName(foe.species) }));
  if (line) {
    return html`<div class="battle-line">
      <span class="vs-who">${battle.kind === 'wild' ? t('m.wild', 'Wild') : t('m.foe', 'Opponent')}</span>
      <span class="vs-name ellipsis">${speciesName(foe.species)} <small>Lv ${foe.level ?? '?'}</small></span>
      <span class="types">${foeTypes.map((x) => html`<${TypeChip} key=${x} type=${x} />`)}</span>
      <span class="hp6" style="width: 56px; flex-shrink: 0"><i style=${`width:${fp}%;background:${hpColorLcd(fp)}`}></i></span>
      ${caught ? html`<span class="bl-catch">${caught.row.map(({ ball, p }) => html`<span key=${ball} class=${`catch-chip ${p >= 0.5 ? 'good' : p < 0.1 ? 'bad' : ''}`}><span class="s ellipsis">${ballName(ball)}</span><b>${chanceText(p)}</b></span>`)}</span>`
        : strong.length > 0 && help && known && html`<span class="bl-strong">${strong.slice(0, 2).map(([a]) => html`<${TypeChip} key=${a} type=${a} />`)}<small>×2</small></span>`}
    </div>`;
  }
  const compact = dens >= 2;
  return html`<div ref=${box} class=${`battle ${compact ? 'compact' : ''}`}>
    <div class="vs">
      <div class="vs-card">
        <span class="vs-who">${battle.kind === 'wild' ? t('m.wild', 'Wild') : t('m.foe', 'Opponent')}</span>
        <span class="vs-name ellipsis">${speciesName(foe.species)} <small>Lv ${foe.level ?? '?'}</small>${foeSt && html` <span class=${`st-pill ${foeSt}`}>${STATUS()[foeSt]}</span>`}</span>
        <div class="types">${foeTypes.map((x) => html`<${TypeChip} key=${x} type=${x} />`)}</div>
        ${foe.maxHp > 0 ? html`<div class="hp6"><i style=${`width:${fp}%;background:${hpColorLcd(fp)}`}></i></div>` : html`<div class="hp6"></div>`}
      </div>
      <div class="vs-card">
        <span class="vs-who">${t('m.youShort', 'You')}</span>
        ${mine ? html`<span class="vs-name ellipsis">${mine.nickname || speciesName(mine.species)} <small>Lv ${mine.level ?? '?'}</small></span>
        <div class="types">${mineTypes.map((x) => html`<${TypeChip} key=${x} type=${String(x).toLowerCase()} />`)}</div>
        <div class="hp6"><i style=${`width:${mp}%;background:${hpColorLcd(mp)}`}></i></div>` : html`<span class="vs-name">–</span>`}
      </div>
    </div>
    ${catchEl || (tipText && html`<div class="tip"><${Icon} name="info" size=${compact ? 15 : 18} color="#aac0ee" style="margin-top:1px; flex-shrink: 0" /><span class=${compact ? 'ellipsis' : ''}>${tipText}</span></div>`)}
    ${dens === 0 && help && known && team.length > 0 && html`<div class="col" style="gap: 6px">
      <span style="font-size: 12px; color: var(--ink-2)">${t('m.teamVs', 'Your team against {name}', { name: speciesName(foe.species) })}</span>
      <div class="matchups">${team.map((m, i) => {
        const b = best(m);
        return html`<div key=${i} class=${`matchup ${b >= 2 ? 'good' : b < 1 ? 'bad' : ''}`}><span class="s">${short(m.species)}</span><span class="m">${mult(b)}</span></div>`;
      })}</div>
    </div>`}
  </div>`;
}
