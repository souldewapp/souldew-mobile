// The tracker sheet (pulled up from the play view): the live team, every area with its encounter, the graveyard and
// the run's numbers – all from the run document the live tracker fills (web/lib/run.mjs).
import { html, useState } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { speciesName, itemName, speciesFormName, moveName, abilityName, natureName, typeLabel } from '../lib/data.mjs';
import { cleanSummary, hiddenPower, natureEffect, evTotal, showdownSet } from '/shared/monstats.mjs';
import { call } from '../lib/native.mjs';
import { toast } from '../lib/ui.mjs';
import { TypeChip } from './battle.mjs';
import { progression, encounter, pairState, live, levelCap, markMissed, revive, causeText, runStats, resumeRun, areaForPlace, feedList, feedText } from '../lib/run.mjs';
import { Spr, hpPct, hpColor, statusLabel, gameName, Dialog } from '../lib/ui.mjs';
import { meIn } from '../lib/soullink.mjs';

/** The held item's name in a language ('' when it has none souldew can name). */
function heldName(mon, gen, lang) {
  if (!mon.item) return '';
  if (typeof mon.item === 'string') return mon.item;
  return mon.itemOwn ? mon.itemName || '' : itemName(mon.item, gen, lang);
}

/** The Pokémon as a Pokémon Showdown set (English names, as the damage calculators take them – desktop mondetail.mjs). */
function damageCalcText(mon, gen) {
  return showdownSet(mon, gen, {
    species: (id) => speciesName(id, 'en'),
    item: (m) => heldName(m, gen, 'en'),
    move: (id) => moveName(id, 'en'),
    ability: (s) => s.abilityName || abilityName(s.ability, 'en'),
    nature: (n) => natureName(n, 'en'),
  });
}

/**
 * One Pokémon of the live team (desktop 2.8.3, the board's party panel): moves, held item and – where the game holds
 * them and souldew read them – nature, ability, Hidden Power, IVs and EVs (Game Boy: DVs and stat experience).
 * "Copy for damage calc" puts it on the clipboard in Showdown's format. Only between you and your partners.
 */
function MonSheet({ mon, gen, types, onClose }) {
  const s = cleanSummary(mon?.summary);
  const name = mon.nickname || mon.nick || speciesName(mon.species);
  const species = speciesFormName(mon.species, mon.form, gen);
  const item = heldName(mon, gen);
  const moves = (mon.moves || []).map((id) => moveName(id)).filter(Boolean);
  const labels = gen <= 2 ? [t('mon.hp', 'HP'), t('mon.atk', 'Atk'), t('mon.def', 'Def'), t('mon.spe', 'Spe'), t('mon.spc', 'Spc')] : [t('mon.hp', 'HP'), t('mon.atk', 'Atk'), t('mon.def', 'Def'), t('mon.spa', 'SpA'), t('mon.spd', 'SpD'), t('mon.spe', 'Spe')];
  const nature = s && gen >= 3 && s.nature !== undefined ? natureName(s.nature) : '';
  const eff = nature ? natureEffect(s.nature) : null;
  const ability = s && gen >= 3 && s.ability ? s.abilityName || abilityName(s.ability) : '';
  const hp = s ? hiddenPower(s, gen) : null;
  const ivs = s ? (gen >= 3 ? s.ivs : s.dvs) : null;
  const evs = s ? (gen >= 3 ? s.evs : s.statExp) : null;
  const text = damageCalcText(mon, gen);
  const mark = (i) => (eff?.up === i ? 'up' : eff?.down === i ? 'down' : '');
  const doCopy = () => call('clipboard.set', { text }).then(
    () => toast(t('mon.copied', 'Paste it into a damage calculator’s import box (Pokémon Showdown format).'), { ms: 3500 }),
    () => toast(t('mon.copyFailed', 'Couldn’t copy'), { bad: true }),
  );
  return html`<${Dialog} onClose=${onClose}>
    <div class="row" style="gap: 12px">
      <${Spr} species=${mon.species} gen=${gen} size=${56} plain />
      <div class="col grow" style="min-width: 0; gap: 3px">
        <div class="sheet-title ellipsis">${name}</div>
        <span class="dim" style="font-size: 13px">${name !== species ? `${species} · ` : ''}Lv ${mon.level ?? '?'}${mon.shiny ? ` · ${t('common.shiny', 'shiny')}` : ''}</span>
        <div class="types">${(types || []).map((x) => html`<${TypeChip} key=${x} type=${String(x).toLowerCase()} />`)}</div>
      </div>
    </div>
    ${item && html`<p class="dim" style="margin: 0; font-size: 13px">${t('party.holds', 'holds {item}', { item })}</p>`}
    ${moves.length > 0 && html`<div class="chips-row">${moves.map((m, i) => html`<span key=${i} class="chip-tog" style="min-height: 34px; display: inline-flex; align-items: center">${m}</span>`)}</div>`}
    ${(nature || ability || hp) && html`<dl class="mon-facts">
      ${nature && html`<dt>${t('mon.nature', 'Nature')}</dt><dd>${nature}${eff ? html` <span class="dim">(+${labels[eff.up]} −${labels[eff.down]})</span>` : ''}</dd>`}
      ${ability && html`<dt>${t('mon.ability', 'Ability')}</dt><dd>${ability}</dd>`}
      ${hp && html`<dt>${t('mon.hiddenPower', 'Hidden Power')}</dt><dd>${typeLabel(hp.type)}${gen <= 5 ? html` <span class="dim">${hp.power}</span>` : ''}</dd>`}
    </dl>`}
    ${(ivs || evs) && html`<table class="mon-table">
      <thead><tr><th></th>${labels.map((l, i) => html`<th class=${mark(i)}>${l}${mark(i) === 'up' ? '+' : mark(i) === 'down' ? '−' : ''}</th>`)}${gen >= 3 && evs ? html`<th>${t('mon.total', 'Total')}</th>` : ''}</tr></thead>
      <tbody>
        ${ivs && html`<tr><th>${gen >= 3 ? t('mon.ivs', 'IVs') : t('mon.dvs', 'DVs')}</th>${ivs.map((v, i) => html`<td class=${mark(i)}>${v}</td>`)}${gen >= 3 && evs ? html`<td></td>` : ''}</tr>`}
        ${evs && html`<tr><th>${gen >= 3 ? t('mon.evs', 'EVs') : t('mon.statExp', 'Stat exp.')}</th>${evs.map((v, i) => html`<td class=${mark(i)}>${v}</td>`)}${gen >= 3 ? html`<td>${evTotal(s)}</td>` : ''}</tr>`}
      </tbody>
    </table>`}
    <div class="col" style="gap: 8px">
      ${text && html`<button class="btn-secondary" data-copy-calc onClick=${doCopy}><${Icon} name="copy" size=${16} />${t('mon.copyCalc', 'Copy for damage calc')}</button>`}
      <button class="btn-secondary" onClick=${onClose}>${t('common.close', 'Close')}</button></div>
  <//>`;
}

export function Tracker({ doc, manifest, rom, rd, view, gen, onClose, tab, setTab }) {
  const [act, setAct] = useState(null);
  const [mon, setMon] = useState(null);
  if (!doc) return null;
  const me = meIn(manifest);
  const l = live(doc, me);
  const party = view.party?.length ? view.party.map((m) => ({ ...m, area: (l?.party || []).find((x) => x.key === m.key)?.area || null })) : (l?.party || []).map((m) => ({ ...m, nickname: m.nick, isEgg: m.egg }));
  const cap = levelCap(doc, manifest, me);
  const areas = progression(doc, manifest).filter((a) => a.kind === 'area');
  const inParty = new Set(party.map((m) => m.area).filter(Boolean));
  const routes = areas.map((a) => {
    const e = encounter(doc, a.key, me);
    const st = pairState(doc, a.key, manifest).state;
    const state = st === 'dead' ? 'dead' : e?.outcome === 'missed' ? 'missed' : e?.outcome === 'caught' ? (inParty.has(a.key) ? 'team' : 'box') : 'open';
    return { ...a, e, state };
  });
  // the place the player is at: an open area there is the one that matters now
  const hereKey = view.here ? areaForPlace(doc, manifest, view.here.gen, view.here) : null;
  if (view.here && !hereKey && view.here.gen === gen) routes.unshift({ key: `here`, name: view.here.name, state: 'open', here: true, place: view.here });
  else if (hereKey) {
    const i = routes.findIndex((r) => r.key === hereKey);
    if (i > 0) routes.unshift(...routes.splice(i, 1));
    if (i >= 0) routes[0] = { ...routes[0], here: true };
  }
  const dead = areas.map((a) => ({ a, p: doc.get(`pair:${a.key}`, null), e: encounter(doc, a.key, me) })).filter((x) => x.p?.state === 'dead' && x.e)
    .sort((x, y) => (y.p.diedAt || 0) - (x.p.diedAt || 0));
  const stats = runStats(doc, manifest, me);
  const STATE = { team: t('m.st.team', 'TEAM'), box: t('m.st.box', 'BOX'), dead: t('m.st.dead', 'DEAD'), missed: t('m.st.missed', 'MISSED'), open: t('m.st.open', 'OPEN') };
  const tabs = [['live', t('m.tLive', 'Live')], ['routes', t('m.tRoutes', 'Routes')], ['grave', t('m.tGrave', 'Graveyard'), dead.length || ''], ['stats', t('m.tStats', 'Stats')]];
  const status = doc.get('run:status', null);
  return html`<div class="tracker clear">
    <svg class="backdrop" data-backdrop></svg>
    <div class="tracker-head">
      <button class="thumb" data-bezel-off onClick=${onClose} aria-label=${t('m.backToGame', 'Back to the game')}><div data-screen="thumb" style="position:absolute;inset:0;border-radius:8px"></div></button>
      <div class="runcard">
        <span class="t ellipsis">${manifest.name}</span>
        <span class="s ellipsis">${[gameName(rom), t('m.badges', '{n} badges|{n} badges', { n: l?.badges ?? 0, count: l?.badges ?? 0 }), view.here?.name].filter(Boolean).join(' · ')}</span>
        <span class="s ellipsis">${cap.cap ? html`${t('m.capWord', 'Cap')} <span class="silk c-warn">${cap.cap}</span>${cap.boss?.name ? ` · ${cap.boss.name}` : ''}` : t('m.noCap', 'No level cap known')}</span>
      </div>
    </div>
    <div class="tracker-body">
      <button onClick=${onClose} aria-label=${t('m.closeTracker', 'Close the tracker, back to the game')} style="align-self: center; padding: 10px 40px 6px; display: flex"><span class="grabber"></span></button>
      <div class="seg" role="tablist">${tabs.map(([k, label, b]) => html`<button key=${k} role="tab" aria-selected=${tab === k} class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${label}${b ? html`<span class="bdg">${b}</span>` : ''}</button>`)}</div>
      <div class="tracker-list">
        ${tab === 'live' && (party.length ? party.filter((m) => !m.isEgg).map((m, i) => {
          const p = hpPct(m.hp, m.maxHp);
          const st = statusLabel(m.status);
          const item = m.item ? (typeof m.item === 'string' ? m.item : m.itemOwn ? m.itemName || '' : itemName(m.item, gen)) : '';
          const dead = m.area && pairState(doc, m.area, manifest).state === 'dead';
          return html`<button key=${m.key || i} type="button" class=${`monc ${dead ? 'dead' : ''}`} onClick=${() => setMon(m)} aria-label=${t('m.monDetails', 'Details of {name}', { name: m.nickname || speciesName(m.species) })}>
            <div class="monc-main">
              <${Spr} species=${m.species} gen=${gen} size=${44} plain dead=${dead} />
              <div class="grow col" style="gap: 3px">
                <span class="monc-nick ellipsis">${m.nickname || speciesName(m.species)}</span>
                <span class="monc-line"><span class="lvl">Lv ${m.level ?? '?'}</span>${st && html`<span class="st-tag">${st}</span>`}<span class="ellipsis">${speciesName(m.species)}</span>${cap.cap && m.level > cap.cap ? html`<span class="c-bad" style="font-size: 11px">${t('m.overCap', 'over cap')}</span>` : ''}</span>
                <div class="hprow"><span class="hptag">HP</span><div class="hp5"><i style=${`width:${p}%;background:${hpColor(p)}`}></i></div><span class="hpnum">${m.maxHp ? `${m.hp}/${m.maxHp}` : '–'}</span></div>
              </div>
            </div>
            <div class="monc-foot"><span class="ellipsis">${m.area ? routes.find((r) => r.key === m.area)?.name || areas.find((a) => a.key === m.area)?.name || '' : t('m.notFiled', 'not filed')}</span><span class="ellipsis">${item || '–'}</span></div>
          </button>`;
        }) : html`<p class="note">${view.status === 'unsupported' ? t('m.noLive', 'souldew can’t read this game live – the tracker stays manual.') : t('m.noTeam', 'Your team shows up here as soon as you have a Pokémon.')}</p>`)}

        ${tab === 'routes' && (routes.length ? routes.map((r) => html`<button key=${r.key} class="route" onClick=${() => (r.state === 'open' || r.state === 'dead') && !status && setAct(r)}>
          <div class="grow col" style="line-height: 1.3">
            <span class="p ellipsis">${r.name}${r.here ? html` <span class="c-crs" style="font-size: 11px">· ${t('m.here', 'you are here')}</span>` : ''}</span>
            <span class="m ellipsis">${r.e?.species ? `${r.e.nickname && r.e.nickname !== speciesName(r.e.species) ? `${r.e.nickname} · ` : ''}${speciesName(r.e.species)}` : r.state === 'missed' ? t('m.gotAway', 'got away') : t('m.noEncounter', 'no encounter yet')}</span>
          </div>
          <span class=${`state ${r.state}`}>${STATE[r.state]}</span>
        </button>`) : html`<p class="note">${t('m.noRoutes', 'Areas appear here as you catch or miss Pokémon – each route counts once.')}</p>`)}

        ${tab === 'grave' && (dead.length ? dead.map(({ a, p, e }) => html`<div key=${a.key} class="grave">
          <${Spr} species=${e.species} gen=${gen} size=${44} plain dead />
          <div class="grow col" style="line-height: 1.35; min-width: 0">
            <span class="n ellipsis">${e.nickname || speciesName(e.species)} <small>${speciesName(e.species)} · Lv ${p.level ?? e.level ?? '?'}</small></span>
            ${p.cause && html`<span class="c">${causeText(doc, manifest, p.cause)}</span>`}
            <span class="r">${t('m.caughtAt', 'Caught: {place}', { place: a.name })}</span>
          </div>
        </div>`) : html`<p class="note">${t('m.noDead', 'Nobody has fallen yet.')}</p>`)}

        ${tab === 'stats' && html`
          <div class="bigcap"><span style="font-size: 12.5px; color: var(--ink-2)">${t('m.levelCap', 'Level cap')}</span><b>${cap.cap ?? '–'}</b><span style="font-size: 13px">${cap.boss?.name || t('m.noCapText', 'souldew shows the cap once it knows the next boss')}</span></div>
          <div class="facts">
            ${[[t('m.inBox', 'In the box'), l?.boxCount ?? '–'], [t('m.badgesWord', 'Badges'), l?.badges ?? 0], [t('m.caught', 'caught'), stats.caught], [t('m.catchRate', 'Catch rate'), stats.catchRate != null ? `${Math.round(stats.catchRate * 100)}%` : '–'], [t('m.attempt', 'Attempt'), manifest.attempt || 1]]
              .map(([k, v]) => html`<div key=${k} class="fact"><span>${k}</span><b>${v}</b></div>`)}
          </div>
          ${status ? html`<div class=${`check ${status.state === 'failed' ? 'bad' : ''}`}><${Icon} name=${status.state === 'won' ? 'trophy' : 'skull'} size=${16} /><span class="grow">${status.state === 'won' ? t('m.wonNote', 'You won this Nuzlocke!') : t('m.failedNote', 'This Nuzlocke has failed – you can still play on.')}</span></div>
            <button class="btn-secondary" onClick=${() => resumeRun(doc, me)}>${t('m.reopen', 'Reopen the run')}</button>`
            : html`<div class="row"><button class="btn-secondary" onClick=${() => setAct({ end: 'won' })}><${Icon} name="trophy" size=${18} />${t('m.markWon', 'Won')}</button>
              <button class="btn-secondary btn-danger" onClick=${() => setAct({ end: 'failed' })}><${Icon} name="skull" size=${18} />${t('m.giveUp', 'Give up')}</button></div>`}
          <div class="col" style="gap: 4px; margin-top: 4px">${feedList(doc, 12).map((f, i) => html`<div key=${i} style="font-size: 12px; color: var(--ink-3)">${feedText(doc, manifest, f)}</div>`)}</div>
        `}
      </div>
    </div>
    ${act && html`<${Dialog} onClose=${() => setAct(null)}>
      ${act.end ? html`<div class="sheet-title">${act.end === 'won' ? t('m.wonQ', 'Did you beat the Champion?') : t('m.giveUpQ', 'End this Nuzlocke as failed?')}</div>
        <div class="row"><button class="btn-secondary" onClick=${() => setAct(null)}>${t('m.cancel', 'Cancel')}</button>
          <button class=${`btn-secondary ${act.end === 'failed' ? 'btn-danger' : ''}`} onClick=${() => { doc.set('run:status', { state: act.end, at: Date.now(), by: me, auto: false, note: null }); setAct(null); }}>${act.end === 'won' ? t('m.yesWon', 'Yes, won!') : t('m.yesEnd', 'End it')}</button></div>`
      : act.state === 'dead' ? html`<div class="sheet-title">${act.name}</div><p>${t('m.reviveText', 'Was this death a mistake (a wrong read, a reset)? Bring the Pokémon back.')}</p>
        <div class="row"><button class="btn-secondary" onClick=${() => setAct(null)}>${t('m.cancel', 'Cancel')}</button><button class="btn-secondary" onClick=${() => { revive(doc, act.key, manifest); setAct(null); }}>${t('m.revive', 'Revive')}</button></div>`
      : html`<div class="sheet-title">${act.name}</div><p>${t('m.missQ', 'Did the first encounter here get away (fled, knocked out, no ball)? The area is then spent.')}</p>
        <div class="row"><button class="btn-secondary" onClick=${() => setAct(null)}>${t('m.cancel', 'Cancel')}</button>
          <button class="btn-secondary btn-danger" onClick=${() => {
            const key = act.place ? areaForPlace(doc, manifest, act.place.gen, act.place, { create: true }) : act.key;
            if (key) markMissed(doc, manifest, key, me, { by: me });
            setAct(null);
          }}>${t('m.markMissed', 'Mark as missed')}</button></div>`}
    <//>`}
    ${mon && html`<${MonSheet} mon=${mon} gen=${gen} types=${rd ? rd.types(mon.species, me) : []} onClose=${() => setMon(null)} />`}
  </div>`;
}
