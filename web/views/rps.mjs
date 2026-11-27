// Rock-paper-scissors with the partners (desktop 3.0, docs/MULTIPLAYER.md › 9): the card of a game in progress and the
// SoulLink page's way in. The game itself is the desktop's commit–reveal hub (lib/worldrps.mjs, shared/rps.mjs):
// both pick within 10 seconds, the hands are only swapped once both have picked, a changed hand is refused. The log gets
// "Sam beat Tim at rock-paper-scissors".
import { html, useState, useEffect } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { useRps } from '../lib/worldrps.mjs';
import { artUrl, HAND_ART } from '../lib/worldart.mjs';
import { rpsLine, RPS } from '/shared/rps.mjs';
import { players as getPlayers, slotsOf } from '../lib/run.mjs';
import { call } from '../lib/native.mjs';

const handName = (h) => [t('rps.rock', 'Rock'), t('rps.paper', 'Paper'), t('rps.scissors', 'Scissors')][h] || '';
/** The texts rpsLine says (the desktop's sharedworld.mjs rpsTexts – the same keys). */
const rpsTexts = () => ({
  rpsPick: t('rps.pick', 'Pick your hand'),
  rpsAsked: t('rps.asked', '{name} wants to play – pick your hand'),
  rpsAgain: t('rps.again', 'Again!'),
  rpsWaiting: t('rps.waiting', 'Waiting for {name} …'),
  rpsTheyPicked: t('rps.theyPicked', '{name}: {hand}'),
  rpsRoundDraw: t('rps.roundDraw', 'A draw'),
  rpsRoundWin: t('rps.roundWin', 'You win the round'),
  rpsRoundLose: t('rps.roundLose', '{name} wins the round'),
  rpsDraw: t('rps.draw', 'It’s a draw'),
  rpsYouWin: t('rps.youWin', 'You win!'),
  rpsTheyWin: t('rps.theyWin', '{name} wins'),
  rpsYouPassed: t('rps.youPassed', 'Not this time'),
  rpsPassed: t('rps.passed', '{name} doesn’t want to play right now'),
  rpsBusy: t('rps.busy', '{name} is already playing'),
  rpsExpired: t('rps.expired', 'Time’s up'),
  rpsNoAnswer: t('rps.noAnswer', '{name} didn’t answer'),
  rpsTheyLate: t('rps.theyLate', '{name} didn’t pick in time – you win'),
  rpsYouLate: t('rps.youLate', 'You didn’t pick in time – {name} wins'),
  rpsTheyGaveUp: t('rps.theyGaveUp', '{name} gave up – you win'),
  rpsYouGaveUp: t('rps.youGaveUp', 'You gave up'),
  rpsNoReveal: t('rps.noReveal', '{name} didn’t show their hand – you win'),
  rpsMismatch: t('rps.mismatch', '{name}’s hand didn’t match the one they picked – this game doesn’t count'),
});
const SLOT_HEX = { p1: '#7f9ddb', p2: '#e3b6db', p3: '#9ed3bf', p4: '#ecc57f' };

/** The cards of my games on this link (mounted on the SoulLink page and in the play view). */
export function RpsCards({ link, doc, manifest }) {
  const r = useRps(link);
  const games = r ? r.hub.list() : [];
  const fresh = games.filter((g) => g.phase === 'pick' && !g.hand).map((g) => g.id).join();
  useEffect(() => {
    if (fresh) call('haptic', {}).catch(() => {});
  }, [fresh]);
  if (!r || !doc || !manifest || !games.length) return null;
  const names = getPlayers(doc, manifest);
  return html`<div class="rps-cards" role="region" aria-label=${t('world.rps', 'Rock-paper-scissors')}>
    ${games.map((g) => html`<${Card} key=${g.id} g=${g} hub=${r.hub} name=${names[g.other]?.name || g.other.toUpperCase()} />`)}
  </div>`;
}

function Card({ g, hub, name }) {
  const me = hub.me;
  const line = rpsLine(g, me, rpsTexts(), name, handName);
  const left = Math.max(0, g.until - Date.now());
  const picking = g.phase === 'pick';
  const last = g.phase === 'show' || g.phase === 'end' ? g.last : null;
  const c = SLOT_HEX[me] || '#ebe6da';
  return html`<section class="rps-card" aria-live="polite">
    <div class="row" style="gap: 8px"><b class="grow">${t('rps.with', 'Rock-paper-scissors · {name}', { name })}</b>
      ${g.bo === 3 && html`<span class="dim" style="font-size: 12px">${t('rps.bestOf3Short', 'best of 3')} ${g.wins.me}–${g.wins.them}</span>`}</div>
    ${(picking || g.phase === 'wait') && html`<div class="rps-hands" role="group" aria-label=${t('rps.pick', 'Pick your hand')}>
      ${HAND_ART.map((h, k) => html`<button key=${k} class=${g.hand === k ? 'picked' : ''} data-hand=${k} disabled=${!picking} onClick=${() => hub.pick(g.id, k)}>
        <img src=${artUrl(h, c, 4)} alt="" />${handName(k)}</button>`)}
    </div>`}
    ${last && html`<div class="rps-vs" aria-hidden="true">
      <img class=${last.winner && last.winner !== me ? 'lose' : ''} src=${artUrl(HAND_ART[last.mine], c, 4)} alt="" />
      <span class="dim">${t('common.vs', 'vs')}</span>
      <img class=${last.winner && last.winner === me ? 'lose' : ''} src=${artUrl(HAND_ART[last.theirs], SLOT_HEX[g.other] || '#ebe6da', 4)} alt="" />
    </div>`}
    ${picking && html`<div class="rps-time" aria-hidden="true"><i style=${`width:${(left / RPS.pickMs) * 100}%`}></i></div>`}
    <div class="rps-say">${line}</div>
    ${(picking || g.phase === 'wait') && html`<button class="linkbtn" style="align-self: flex-end" onClick=${() => hub.pass(g.id)}>${g.round > 1 || g.phase === 'wait' ? t('rps.giveUp', 'Give up') : t('rps.notNow', 'Not now')}</button>`}
  </section>`;
}

/** The SoulLink page's way in: a partner who is online, best of 1 or 3. `online`: the slots connected right now. */
export function RpsStart({ link, doc, manifest, me, online, onClose }) {
  const r = useRps(link);
  const [bo3, setBo3] = useState(false);
  const [why, setWhy] = useState('');
  if (!r || !doc || !manifest) return null;
  const names = getPlayers(doc, manifest);
  const others = slotsOf(manifest).filter((s) => s !== me);
  const go = (slot) => {
    const g = r.hub.challenge(slot, bo3 ? 3 : 1);
    if (g?.error) setWhy(g.error === 'busy' ? t('rps.busyMine', 'You’re already playing {name}.', { name: names[slot]?.name || slot }) : t('rps.limit', 'Not so fast – try again in a few seconds.'));
    else onClose();
  };
  return html`<div class="col" style="gap: 10px">
    <p class="dim" style="margin: 0; font-size: 13px">${t('rps.startHint', 'Play rock-paper-scissors with a partner – fair: nobody sees the other hand before both picked.')}</p>
    <div class="seg">${[[false, t('m.rpsOne', 'One round')], [true, t('rps.bestOf3', 'Best of 3')]].map(([v, l]) => html`<button key=${String(v)} class=${bo3 === v ? 'on' : ''} onClick=${() => setBo3(v)}>${l}</button>`)}</div>
    ${others.map((s) => html`<button key=${s} class="menu-item" data-rps=${s} disabled=${!online.has(s)} onClick=${() => go(s)}>
      <span class="grow">${t('rps.against', 'Play against:')} <b>${names[s]?.name || s.toUpperCase()}</b></span>${!online.has(s) && html`<small>${t('m.slAway', 'offline')}</small>`}</button>`)}
    ${why && html`<p class="c-warn" style="margin: 0; font-size: 13px">${why}</p>`}
  </div>`;
}
