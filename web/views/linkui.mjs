// Trades and battles on the phone (desktop docs/MULTIPLAYER.md, web/views/linkplay.mjs): Trade / Battle on a partner's
// row of the run page, the invite and every step of the link as one capsule out of the Dynamic Island (the same as the
// play view's toasts – it never moves a button), the link's card between the picture and the buttons while it runs,
// "Pick your copy" when a partner plays another file of the game, the battle's challenge (format, wager) and its result.
// Same words as the desktop (its i18n keys), so both sides read alike.
import { html, useState, useEffect } from '/vendor/htm-preact.mjs';
import { useApp, Sheet, haptic, toast } from '../lib/ui.mjs';
import { Icon } from '../lib/icons.mjs';
import { t, currentLang } from '../lib/i18n.mjs';
import { state, runById } from '../lib/store.mjs';
import * as emu from '../lib/emu.mjs';
import { sessionsFor, onLinkUi, linkingText, linkCaps } from '../lib/link.mjs';
import { currentLink, linkedRun, meIn } from '../lib/soullink.mjs';
import { players as getPlayers, rules as getRules } from '../lib/run.mjs';
import { linkUnavailable, sameLinkSystem } from '/shared/link.mjs';
import { wagerGame, wagerNeedsEnglish, battleFormats, moneyText, MONEY_MAX } from '/shared/linkbattle.mjs';
import { wagerRules, sessionsIn, outcomeOf, headToHead, ownResultOf, wagerStatus } from '../lib/wager.mjs';
const SLOT_COLOR = { p1: 'var(--crs-ink)', p2: 'var(--sqr-ink)', p3: 'var(--ok-ink)', p4: 'var(--bad-ink)' }; // (views/soullink.mjs)

// ---- the session of the open run, re-rendered on every change ------------------------------------------------------------
export function useLinkSession(runId) {
  const [, set] = useState(0);
  useEffect(() => onLinkUi(() => set((n) => n + 1)), []);
  return runId ? sessionsFor(runId) : null;
}
/** The run whose link session isn't idle (the capsule follows it wherever the player is), or null. */
function activeRun() {
  const id = linkedRun();
  const ls = id && sessionsFor(id);
  return ls && ls.state.phase !== 'idle' ? id : null;
}

export function linkAllowed(doc, manifest, kind) {
  const r = getRules(doc, manifest) || {};
  if (linkUnavailable(manifest?.game)) return false;
  return kind === 'battle' ? r.linkBattles !== 'off' : r.linkTrades !== 'off';
}

export const reasonText = (code, name) => ({
  declined: t('linkplay.declined', '{name} doesn’t want to right now.', { name }),
  left: t('linkplay.left', 'The link has ended.'),
  closed: t('linkplay.left', 'The link has ended.'),
  linkMissing: t('linkplay.missing', 'This version of souldew can’t link games yet – update it on both computers.'),
  linkSystem: t('linkplay.system', 'Linking isn’t available for this game yet.'),
  linkDs: t('m.linkDsDevice', 'DS trades and battles need a faster iPhone: two DS consoles run on it at once.'),
  linkHack: t('linkplay.hack', 'Trades and battles over the link aren’t available for this ROM hack – it changed its Pokémon and its link too much to be sure they work.'),
  linkOwnMissing: t('linkplay.ownMissing', 'Your own game for this run isn’t built on this computer.'),
  linkRomMissing: t('linkplay.romMissing2', 'A player’s game isn’t on one of the computers – the link needs every player’s game on every computer.'),
  linkSaveDiffers: t('linkplay.saveDiffers', 'A save arrived damaged. Try again.'),
  linkStateDiffers: t('linkplay.stateDiffers', 'A player’s game arrived damaged. Try again.'),
  linkNoDirect: t('linkplay.noConnection', 'There’s no connection to {name} – check the Connection page and try again.', { name }),
  linkDesync: t('linkplay.desync2', 'The games fell out of step, so the link was stopped. To keep it fair, both of you are back at your saves from before the link – the session’s last save is kept as a backup in the run folder.'),
  linkStart: t('linkplay.startFailed', 'The linked games didn’t start.'),
  linkRejoinGone: t('linkplay.rejoinGone', 'Nobody answered – the others have left the link.'),
  linkOlder: t('linkplay.older', '{name} has an older souldew – DS trades and battles need the newest souldew on every computer. Update souldew on both computers and try again.', { name }),
  linkStalled: t('linkplay.stalled', 'The link stood still for a minute – the games stopped hearing each other, so the link was stopped. Your game goes on from where it was.'),
  linkStuck: t('linkplay.stuck', 'One of the linked games stopped running, so the link was stopped. Your game goes on from where it was. If it happens again, please send “Save diagnostics” (in the sound menu) from both computers.'),
  linkRejoinBusy: t('linkplay.rejoinBusy', 'The others’ games are in the middle of a wireless exchange right now, so you can’t rejoin – the link has ended.'),
  busy: t('linkplay.busy', '{name} is in another link right now.', { name }),
  linkNoAnswer: t('linkplay.noAnswer', '{name} didn’t answer.', { name }),
}[code] || t('linkplay.left', 'The link has ended.'));

const meetText = (system) => (system === 'nds'
  ? t('linkplay.goUnionRoom', 'Meet in the Pokémon Center: the Union Room counter (DS wireless).')
  : t('linkplay.goUpstairs', 'Meet in the Pokémon Center, upstairs at the counter.'));

function routeText(route) {
  const list = Object.values(route || {}).filter(Boolean);
  if (!list.length) return null;
  const rtt = list.map((r) => r.rtt).filter(Number.isFinite);
  const ms = rtt.length ? ` · ${Math.max(...rtt)} ms` : '';
  return (list.some((r) => r.route === 'relayed') ? t('linkplay.relayed', 'relayed (TURN)') : t('linkplay.direct', 'direct')) + ms;
}
// (the run doc's names when the link is up – they're the players' own; else the run's)
const namesOf = (manifest) => (currentLink()?.doc ? getPlayers(currentLink().doc, manifest) : Object.fromEntries(Object.entries(manifest?.players || {}).map(([s, p]) => [s, { name: p?.name || s.toUpperCase() }])));
function partnerNames(ls, manifest, doc) {
  const names = namesOf(manifest);
  const me = meIn(manifest);
  return (ls.state.seats || []).filter((s) => s !== me).map((s) => ({ slot: s, name: names[s]?.name || s.toUpperCase() }));
}

/** The run's game running in the play view, started if it isn't (a link always starts from the running game). */
async function ensureGame(runId, startRun) {
  const key = `run-${runId}`;
  if (emu.running() && emu.key() === key) return true;
  startRun(runId);
  const t0 = Date.now();
  while (Date.now() - t0 < 25000) {
    await new Promise((r) => setTimeout(r, 250));
    if (emu.running() && emu.key() === key && !emu.paused()) return true;
  }
  return false;
}

// ---- Trade / Battle on a partner's row ------------------------------------------------------------------------------------
export function LinkButtons({ manifest, doc, slot, online, direct }) {
  const { startRun } = useApp();
  const ls = useLinkSession(manifest?.id);
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(false);
  const [ds, setDs] = useState(true);
  useEffect(() => {
    if (manifest?.game?.system === 'nds') linkCaps().then((c) => setDs(!!c.ds));
  }, [manifest?.id]);
  if (!ls || !manifest || linkUnavailable(manifest.game)) return null;
  const names = doc ? getPlayers(doc, manifest) : namesOf(manifest);
  const name = names[slot]?.name || slot.toUpperCase();
  const idle = ['idle', 'ended', 'rejoinable'].includes(ls.state.phase);
  const away = ls.linkedElsewhere?.(slot);
  const why = !online ? t('linkplay.needOnline', '{name} isn’t online', { name })
    : !direct ? t('linkplay.needConnection', 'No connection to {name} yet', { name })
      : away ? t('linkplay.inLinkWith', 'In a link with {name}', { name: away.seats.filter((s) => s !== slot).map((s) => names[s]?.name || s).join(', ') })
        : !ds ? reasonText('linkDs') : null;
  const start = async (kind, opts = {}) => {
    setBusy(true);
    haptic();
    try {
      if (!(await ensureGame(manifest.id, startRun))) throw Object.assign(new Error('start'), { code: 'linkStart' });
      await ls.invite(kind, [slot], opts);
    } catch (e) {
      toast(reasonText(e.code, name), { bad: true, ms: 5000 });
    } finally {
      setBusy(false);
    }
  };
  const wr = wagerRules(getRules(doc, manifest));
  const challenge = wr.on && wagerGame(manifest.game?.id);
  const h2h = doc ? headToHead(doc, meIn(manifest), slot) : null;
  return html`<div class="linkrow">
    <div class="row linkrow-btns">
      ${linkAllowed(doc, manifest, 'trade') && html`<button class="linkchip" data-link-trade=${slot} disabled=${busy || !idle || !!why} onClick=${() => start('trade')}><${Icon} name="link" size=${15} />${t('linkplay.trade', 'Trade')}</button>`}
      ${linkAllowed(doc, manifest, 'battle') && html`<button class="linkchip" data-link-battle=${slot} disabled=${busy || !idle || !!why} onClick=${() => (challenge ? setSetup(true) : start('battle'))}><${Icon} name="shield" size=${15} />${t('linkplay.battle', 'Battle')}</button>`}
      ${h2h && (h2h.a || h2h.b || h2h.draws) ? html`<span class="h2h">${t('linkplay.h2h', '{me} {a} : {b} {name}', { me: names[meIn(manifest)]?.name || '', a: h2h.a, b: h2h.b, name })}</span>` : ''}
    </div>
    ${why && html`<span class="linkrow-why">${why}</span>`}
    ${!why && wr.on && wagerNeedsEnglish(manifest.game?.id) && html`<span class="linkrow-why">${t('linkplay.wagerEnglish', 'Battles here are without a wager: souldew reads the money only in the English (US) version of this game.')}</span>`}
    ${setup && html`<${BattleSetup} manifest=${manifest} doc=${doc} names=${[name]} onCancel=${() => setSetup(false)} onSend=${(o) => { setSetup(false); start('battle', o); }} />`}
  </div>`;
}

/** The challenge before a battle invite: format where the game lets the players pick, and an optional wager. */
function BattleSetup({ manifest, doc, names, onSend, onCancel }) {
  const formats = battleFormats(manifest?.game?.system, 2);
  const [format, setFormat] = useState(formats[0] || null);
  const [on, setOn] = useState(false);
  const [amount, setAmount] = useState(1000);
  const { cap } = wagerRules(getRules(doc, manifest));
  const lang = currentLang();
  const max = Math.min(MONEY_MAX, cap || MONEY_MAX);
  const value = Math.max(0, Math.min(max, Math.floor(Number(amount) || 0)));
  const fmtName = { single: t('linkplay.fmtSingle', 'Single battle'), double: t('linkplay.fmtDouble', 'Double battle'), multi: t('linkplay.fmtMulti', 'Multi battle (2 vs 2)') };
  return html`<${Sheet} onClose=${onCancel} title=${t('linkplay.challengeTitle', 'Challenge {name}', { name: names.join(', ') })}>
    <div class="col" style="gap: 14px">
      ${formats.length > 1 && html`<div class="seg">${formats.map((f) => html`<button key=${f} class=${format === f ? 'on' : ''} onClick=${() => setFormat(f)}>${fmtName[f]}</button>`)}</div>`}
      <button class=${`set-row ${on ? 'on' : ''}`} role="switch" aria-checked=${on} onClick=${() => setOn(!on)}>
        <span class="grow col" style="text-align: left"><b>${t('linkplay.wagerOn', 'Battle for money')}</b><small>${t('linkplay.wagerHint', 'In-game money (₽): the loser’s game pays the winner’s, right after the battle.')}</small></span>
        <span class=${`toggle ${on ? 'on' : ''}`}><i></i></span>
      </button>
      ${on && html`<div class="row" style="gap: 8px; flex-wrap: wrap">${[500, 1000, 5000, 10000].filter((v) => v <= max).map((v) => html`<button key=${v} class=${`chip ${value === v ? 'on' : ''}`} onClick=${() => setAmount(v)}>${moneyText(v, lang)}</button>`)}</div>
        ${cap ? html`<small class="dim">${t('linkplay.wagerCap', 'This run’s limit: {amount}.', { amount: moneyText(cap, lang) })}</small>` : ''}`}
      <button class="btn-primary" onClick=${() => onSend({ format, wager: on ? value : 0 })}>${on && value ? t('linkplay.challengeFor', 'Challenge for {amount}', { amount: moneyText(value, lang) }) : t('linkplay.challenge', 'Challenge')}</button>
    </div>
  <//>`;
}

// ---- the capsule: every step of a link, out of the Dynamic Island ---------------------------------------------------------
/**
 * `top`: where the capsule hangs (the play view passes its toast position; elsewhere the safe area). `card`: the play view
 * shows the running link in its card – the capsule then stays away while it runs.
 */
export function LinkCapsule({ top = null, card = false }) {
  const { startRun } = useApp();
  const runId = activeRun();
  const ls = useLinkSession(runId);
  const [, tick] = useState(0);
  const [open, setOpen] = useState(false);
  const [need, setNeed] = useState(false);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const lk = linkingText();
  if (!ls && !lk) return null;
  const manifest = runId ? runById(runId) : null;
  const st = ls?.state || { phase: 'idle' };
  const docRef = null;
  const others = ls && manifest ? partnerNames(ls, manifest, docRef) : [];
  const who = others.map((o) => o.name).join(', ') || '';
  const lang = currentLang();
  const style = `top:${top ?? 'calc(env(safe-area-inset-top) + 6px)'}${typeof top === 'number' ? 'px' : ''}`;
  const cap = (cls, body) => html`<div class=${`itoast link ${cls}`} style=${style} role="status" data-link-phase=${st.phase}>${body}</div>`;
  const dot = (c) => html`<span class=${`linkdot ${c}`}></span>`;
  if (lk) return cap('wait', html`<span class="spin sm"></span><span class="lt">${lk === 'unlinking' ? t('native.unlinking', 'Back to your game…') : t('native.linking', 'Linking…')}</span>`);
  if (st.phase === 'invited') {
    const wager = st.wager?.offer || 0;
    const join = async () => {
      haptic();
      if (!(await ensureGame(runId, startRun))) return ls.decline();
      ls.accept();
    };
    return cap('ask', html`${dot('ask')}<span class="lt"><b>${st.kind === 'battle' ? t('linkplay.invitedBattle', '{name} wants to battle you!', { name: who }) : t('linkplay.invitedTrade', '{name} wants to trade Pokémon with you!', { name: who })}</b>
      ${wager ? html`<small>${t('linkplay.forAmount', 'for {amount}', { amount: moneyText(wager, lang) })}</small>` : ''}</span>
      <button class="cap-btn go" data-link-join onClick=${join}>${wager ? t('linkplay.joinFor', 'Join for {amount}', { amount: moneyText(wager, lang) }) : t('linkplay.join', 'Join')}</button>
      <button class="cap-btn" data-link-decline onClick=${() => ls.decline()}>${t('linkplay.notNow', 'Not now')}</button>`);
  }
  if (st.phase === 'inviting') {
    return cap('wait', html`<span class="spin sm"></span><span class="lt">${t('linkplay.waitingFor', 'Waiting for {name} to join the {kind} …', { name: who, kind: st.kind === 'battle' ? t('linkplay.kindBattle', 'battle') : t('linkplay.kindTrade', 'trade') })}</span>
      <button class="cap-btn" onClick=${() => ls.leave('left')}>${t('common.cancel', 'Cancel')}</button>`);
  }
  if (st.phase === 'preparing' || st.phase === 'rejoining') {
    return cap('wait', html`<span class="spin sm"></span><span class="lt">${st.phase === 'rejoining' ? t('linkplay.rejoining', 'Rejoining the link – getting the games from the others …') : t('linkplay.preparing', 'Getting the link ready: checking the games, swapping saves …')}</span>`);
  }
  if (st.phase === 'need') {
    return html`${cap('ask', html`${dot('ask')}<span class="lt"><b>${t('linkplay.needTitle', 'One more thing before the link starts')}</b></span>
      <button class="cap-btn go" data-link-need onClick=${() => setNeed(true)}>${t('linkplay.pickOne', 'Choose a game from your library …')}</button>
      <button class="cap-btn" onClick=${() => ls.leave('left')}>${t('common.cancel', 'Cancel')}</button>`)}
      ${need && html`<${NeedRoms} ls=${ls} manifest=${manifest} onClose=${() => setNeed(false)} />`}`;
  }
  if (st.phase === 'rejoinable') {
    return cap('ask', html`${dot('ask')}<span class="lt">${t('linkplay.rejoinOffer', 'Your link with {name} was cut off. The others are waiting – rejoin?', { name: who })}</span>
      <button class="cap-btn go" onClick=${() => ls.rejoin?.()}>${t('linkplay.rejoin', 'Rejoin')}</button>
      <button class="cap-btn" onClick=${() => ls.leave('left')}>${t('linkplay.dropIt', 'Leave it')}</button>`);
  }
  if (st.phase === 'running') {
    if (card && !open) return null;
    const waiting = st.waiting && Date.now() - st.waiting.at < 1500 && st.waiting.ms > 400;
    // (after a few seconds it shrinks to a dot and the name – it hangs over the picture; a tap opens it again)
    if (!open && !waiting && Date.now() - (st.startedAt || 0) > 4000) {
      return cap('run mini', html`<button class="lt plain mini" aria-label=${t('linkplay.linked', 'Linked with {name}', { name: who })} onClick=${() => setOpen(true)}>${dot('on')}<span>${who}</span></button>`);
    }
    return cap(open ? 'run open' : 'run', html`${dot(waiting ? 'wait' : 'on')}<button class="lt plain" onClick=${() => setOpen(!open)}>
        <b>${st.kind === 'battle' ? t('linkplay.inBattleWith', 'In a link battle with {name}', { name: who }) : t('linkplay.linked', 'Linked with {name}', { name: who })}</b>
        <small>${waiting ? t('linkplay.waitingPartner2', 'waiting for {name} … (if their game dropped out, they can rejoin)', { name: who }) : routeText(st.route) || ''}</small></button>
      ${open && html`<button class="cap-btn bad" data-link-leave onClick=${() => { setOpen(false); ls.leave('left'); }}>${t('linkplay.leave', 'Leave link')}</button>`}`);
  }
  if (st.phase === 'ended' && st.ended && Date.now() - st.ended.at < (st.ended.reason === 'linkDesync' ? 20000 : 7000)) {
    const r = st.ended.reason;
    const plain = r === 'left' || r === 'closed';
    return cap(plain ? 'done' : 'bad', html`${dot(plain ? 'off' : 'bad')}<span class="lt">${plain && st.kind === 'battle' ? html`<${ResultLine} runId=${runId} sid=${st.sid} who=${who} />` : reasonText(r, who)}</span>
      <button class="cap-btn" onClick=${() => ls.dismiss()}>OK</button>`);
  }
  return null;
}

/** A battle's result once every seat's entry agrees: "You won! · +₽1,000" – or that it's still being compared. */
function ResultLine({ runId, sid, who }) {
  const manifest = runById(runId);
  const doc = currentLink()?.doc;
  if (!doc || !manifest) return t('linkplay.left', 'The link has ended.');
  const me = meIn(manifest);
  const o = outcomeOf(sessionsIn(doc)[sid] || {}, { me, own: ownResultOf(runId, sid) });
  if (o.state !== 'agreed') return o.state === 'void' ? t('linkplay.noResult', 'No result') : t('linkplay.resultPending', 'Comparing the battle’s result with the others …');
  if (!o.summary?.battles) return t('linkplay.left', 'The link has ended.'); // (linked for a battle, but none was fought)
  const lang = currentLang();
  const w = wagerStatus(doc, sid, me, o.pays);
  const res = o.summary.draw ? t('linkplay.resultDraw', 'A draw') : o.summary.winners.includes(me) ? t('linkplay.resultWon', 'You won!') : t('linkplay.resultLost', '{name} won', { name: who });
  const money = w.delta > 0 ? t('linkplay.resultGot', '+{amount} for you', { amount: moneyText(w.delta, lang) }) : w.delta < 0 ? (w.settled ? t('linkplay.resultPaid', '{amount} paid', { amount: moneyText(-w.delta, lang) }) : t('linkplay.resultToPay', '{amount} to pay once you walk around in your game again', { amount: moneyText(-w.delta, lang) })) : '';
  return html`<b>${res}</b>${money ? html`<small>${money}</small>` : ''}`;
}

/** "Pick your copy": a partner plays another file of the game – the same release from this phone's library. */
function NeedRoms({ ls, manifest, onClose }) {
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const names = namesOf(manifest);
  const sys = manifest?.game?.system;
  const roms = [...state.library.roms, ...state.randomized].filter((r) => sameLinkSystem(r.system, sys));
  const pick = async (slot, romId) => {
    setBusy(true);
    setErr(null);
    try {
      await ls.pickRom(slot, romId);
      if (ls.state.phase !== 'need') onClose();
    } catch (e) {
      setErr(e.code === 'linkPickDiffers' ? t('linkplay.pickDiffers', 'That file isn’t the same game as {name}’s (its SHA-1 differs) – it must be exactly the same release.', { name: names[slot]?.name || '' }) : t('linkplay.stepFailed', 'That didn’t work – try again.'));
    } finally {
      setBusy(false);
    }
  };
  return html`<${Sheet} onClose=${onClose} title=${t('linkplay.needTitle', 'One more thing before the link starts')}>
    <div class="col" style="gap: 12px">${(ls.state.missing || []).map((m) => html`<div key=${m.slot} class="col" style="gap: 8px">
      <p class="dim" style="margin: 0">${t('linkplay.needPick', '{name} plays another file of this game. Pick your copy of it – souldew checks it’s exactly the same (SHA-1).', { name: names[m.slot]?.name || m.slot })}</p>
      ${roms.map((r) => html`<button key=${r.id} class="set-row" disabled=${busy} onClick=${() => pick(m.slot, r.id)}><span class="grow ellipsis" style="text-align: left">${r.title || r.name}</span><${Icon} name="next" size=${16} /></button>`)}
    </div>`)}
    ${err && html`<p class="c-bad" style="margin: 0">${err}</p>`}</div>
  <//>`;
}

// ---- the play view's card while the link runs (portrait GB/GBA: between the picture and the buttons) ------------------
export function LinkCard({ runId, h }) {
  const ls = useLinkSession(runId);
  const manifest = runById(runId);
  if (!ls || !manifest || ls.state.phase !== 'running') return null;
  const st = ls.state;
  const me = meIn(manifest);
  const names = currentLink()?.doc ? getPlayers(currentLink().doc, manifest) : namesOf(manifest);
  const others = (st.seats || []).filter((s) => s !== me);
  const waiting = st.waiting && Date.now() - st.waiting.at < 1500 && st.waiting.ms > 400;
  const lang = currentLang();
  return html`<div class="linkcard" style=${`height:${h}px`} data-link-card>
    <div class="lc-head">
      <span class="lc-kind">${st.kind === 'battle' ? t('linkplay.battle', 'Battle') : t('linkplay.trade', 'Trade')}</span>
      <span class=${`linkdot ${waiting ? 'wait' : 'on'}`}></span>
      <span class="lc-route">${routeText(st.route) || ''}</span>
    </div>
    <div class="lc-who">
      <b style=${`color:${SLOT_COLOR[me]}`}>${names[me]?.name || me}</b>
      <span class="lc-cable"><i></i></span>
      ${others.map((s) => html`<b key=${s} style=${`color:${SLOT_COLOR[s]}`}>${names[s]?.name || s}</b>`)}
    </div>
    <span class="lc-meet">${waiting ? t('linkplay.waitingPartner2', 'waiting for {name} … (if their game dropped out, they can rejoin)', { name: others.map((s) => names[s]?.name || s).join(', ') })
      : meetText(st.system)}${st.stake ? ` · ${t('linkplay.forAmount', 'for {amount}', { amount: moneyText(st.stake, lang) })}` : ''}</span>
    <button class="lc-leave" data-link-leave onClick=${() => ls.leave('left')}>${t('linkplay.leave', 'Leave link')}</button>
  </div>`;
}

