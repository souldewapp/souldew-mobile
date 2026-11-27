// The play menu's cheats (desktop 3.0, views/cheatmenu.mjs): items into the bag – Rare Candies, Max Repels, Poké Balls,
// healing items – ×1 / ×10 / ×99, and money. The cheats themselves and which game gets which: shared/live/cheats.mjs
// (a cheat that wasn't checked in a game's bag is left out there); which a run allows: its rules (a SoulLink: the
// host's). Asks first, writes into the game's memory, reads it back and only then says "added"; every use goes to the
// run's log for everyone (lib/run.mjs logCheat).
import { html, useState } from '/vendor/htm-preact.mjs';
import { t, currentLang } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { Sheet, toast } from '../lib/ui.mjs';
import { itemNameByKey } from '../lib/data.mjs';
import { rules as getRules, logCheat, runMode, slotsOf } from '../lib/run.mjs';
import { moneyText } from '/shared/linkbattle.mjs';
import { CHEATS, CHEAT_AMOUNTS, MONEY_STEPS, MONEY_MAX, cheatsFor, cheatAllowed, cheatBlock, applyCheat, bagLayoutKey } from '/shared/live/cheats.mjs';
import * as emu from '../lib/emu.mjs';

const cheatItemName = (id) => itemNameByKey(CHEATS[id]?.key) || CHEATS[id]?.en || id;
const cheatItemText = (id, n) => (n > 1 ? t('feed.itemCount', '{n} × {item}', { n, item: cheatItemName(id) }) : cheatItemName(id));
const money = (v) => moneyText(v, currentLang());
const ICON = { rareCandy: 'plus', maxRepel: 'shield', masterBall: 'ball', ultraBall: 'ball', pokeBall: 'ball', fullRestore: 'heart', revive: 'heart', maxRevive: 'heart' };

function confirmText({ id, amount }) {
  if (CHEATS[id]?.money) {
    return amount === 'max'
      ? t('cheat.confirmMoneyMax', 'Set your money to {money}, the most the game holds?', { money: money(MONEY_MAX) })
      : t('cheat.confirmMoney', 'Add {money} to your money?', { money: money(amount) });
  }
  return t('cheat.confirmItem', 'Add {what} to your bag?', { what: cheatItemText(id, amount) });
}
const doneText = (id, res) => (CHEATS[id]?.money
  ? t('cheat.doneMoney', '+{money} – you have {total} now', { money: money(res.added), total: money(res.after) })
  : t('cheat.doneItem', '+{what} in your bag', { what: cheatItemText(id, res.added) }));
function failText(id, res) {
  const isMoney = !!CHEATS[id]?.money;
  return {
    notFound: isMoney ? t('cheat.moneyNotFound', 'Your money wasn’t found in the game’s memory just now. Try again outside of menus and battles.')
      : res.why === 'empty' ? t('cheat.notFoundEmptyDs', 'Your bag is still empty, and souldew can’t be sure yet where the game keeps it. Pick up or buy any item first, then try again.')
        : t('cheat.notFound', 'Your bag wasn’t found in the game’s memory just now. Try again outside of menus and battles.'),
    changed: t('cheat.changed', 'The game changed your bag just then – try again.'),
    busy: t('cheat.busy', 'Your game is busy right now – a battle, a menu, a text or a screen change. Try again in a moment, while you stand in the overworld.'),
    full: t('cheat.full', 'The bag pocket is full – make room and try again.'),
    max: isMoney ? t('cheat.moneyFull', 'You already have the most money the game holds ({money}).', { money: money(MONEY_MAX) })
      : t('cheat.maxItem', 'Your bag already holds as many of this item as the game allows ({what}).', { what: cheatItemText(id, res.before) }),
    unsupported: t('cheat.unsupported', 'Not available for this game.'),
  }[res.error] || t('cheat.writeFailed', 'The game’s memory couldn’t be changed.');
}

/** This game's cheats (shared/live/cheats.mjs cheatsFor), [] while live tracking hasn't found the game. */
export const gameCheats = (lv) => {
  const { entry } = lv?.mem?.() || {};
  return entry ? cheatsFor(entry) : [];
};

/**
 * The sheet. `lv`: the live tracker (lib/live.mjs – its entry and state), `view` its last reading, `doc`/`manifest` the
 * run (its rules and log), `me` this phone's player, `onRules` opens the run's rules.
 */
export function CheatSheet({ lv, view, doc, manifest, me, onClose, onRules }) {
  const [amount, setAmount] = useState(10);
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const { entry, state } = lv?.mem?.() || {};
  const ids = entry ? cheatsFor(entry) : [];
  const run = !!doc && !!manifest;
  const r = run ? getRules(doc, manifest) : null;
  const allowed = (id) => !run || (!!r && cheatAllowed(r, id));
  const shown = ids.filter(allowed);
  const whyOf = (id) => ({
    unsupported: t('cheat.unsupported', 'Not available for this game.'),
    off: t('cheat.off', 'Cheats are off in this run’s rules.'),
    waiting: t('cheat.waiting', 'Available once live tracking has found your team.'),
    inBattle: t('cheat.inBattle', 'Not during a battle.'),
  })[cheatBlock({ supported: ids.includes(id), allowed: allowed(id), live: view?.status === 'live', inBattle: !!(view?.battle?.enemy || view?.demo) })] || null;
  const why = whyOf(shown[0] || ids[0] || 'rareCandy');
  const items = shown.filter((id) => !CHEATS[id].money);
  const withMoney = shown.includes('money');
  const go = async () => {
    const pending = ask;
    setAsk(null);
    if (!pending || whyOf(pending.id) || !entry) return;
    setBusy(true);
    let res;
    try {
      res = await applyCheat(pending.id, entry, { read: window.__emu.read, write: emu.writeChecked, fresh: emu.fresh }, state, { amount: pending.amount });
    } catch {
      res = { error: 'write' };
    }
    setBusy(false);
    window.__sdLastCheat = { id: pending.id, amount: pending.amount, ...res }; // (the test driver reads it)
    if (res?.ok) {
      if (run && runMode(manifest) !== 'together') logCheat(doc, manifest, me, { added: res.added, cheat: pending.id, gen: entry.gen, ...(CHEATS[pending.id].money ? { after: res.after } : {}) });
      toast(doneText(pending.id, res), { ms: 3000 });
      onClose();
    } else {
      toast(`${failText(pending.id, res || {})} (${[res?.error, res?.why, entry.id, bagLayoutKey(entry)].filter(Boolean).join(' · ')})`, { bad: true, ms: 7000 });
    }
  };
  return html`<${Sheet} onClose=${onClose} title=${t('cheat.title', 'Cheats')}>
    ${ask ? html`<div class="col" style="gap: 12px">
        <p style="margin: 0">${confirmText(ask)}</p>
        <p class="dim" style="margin: 0; font-size: 12.5px">${run && slotsOf(manifest).length > 1 ? t('m.cheatLogLink', 'It shows up in the log for everyone in the run.') : t('m.cheatLog', 'It’s written to the run’s log.')}</p>
        <div class="row"><button class="btn-secondary" onClick=${() => setAsk(null)}>${t('m.cancel', 'Cancel')}</button>
          <button class="btn-secondary" data-cheat-ok onClick=${go}>${t('m.cheatYes', 'Add')}</button></div>
      </div>`
    : html`<div class="col" style="gap: 12px">
      ${items.length > 0 && html`<div class="seg" role="radiogroup" aria-label=${t('cheat.amount', 'How many')}>
        ${CHEAT_AMOUNTS.map((n) => html`<button key=${n} type="button" role="radio" aria-checked=${amount === n} class=${amount === n ? 'on' : ''} disabled=${!!why || busy} onClick=${() => setAmount(n)}>×${n}</button>`)}
      </div>`}
      ${items.length > 0 && html`<div class="cheat-grid">
        ${items.map((id) => html`<button key=${id} class="menu-item" data-cheat=${id} disabled=${!!why || busy} onClick=${() => setAsk({ id, amount })}>
          <span class="mi-ico"><${Icon} name=${ICON[id] || 'plus'} /></span><span class="grow ellipsis">${cheatItemName(id)}</span></button>`)}
      </div>`}
      ${withMoney && html`<div class="col" style="gap: 6px">
        <span class="dim" style="font-size: 12.5px">${t('cheat.gMoney', 'Money')}</span>
        <div class="cheat-grid">${MONEY_STEPS.map((v) => html`<button key=${v} class="menu-item" data-cheat-money=${v} disabled=${!!why || busy} onClick=${() => setAsk({ id: 'money', amount: v })}>
          <span class="grow">${v === 'max' ? `${t('cheat.moneyMax', 'Max')} (${money(MONEY_MAX)})` : `+${money(v)}`}</span></button>`)}</div>
      </div>`}
      ${why && html`<p class="pm-note">${why}</p>`}
      ${!why && shown.length < ids.length && html`<p class="dim" style="margin: 0; font-size: 12.5px">${t('cheat.someOff', 'The other cheats are off in this run’s rules.')}</p>`}
      ${!shown.length && ids.length > 0 && onRules && html`<button class="btn-secondary" onClick=${onRules}>${t('cheat.openRules', 'Open the rules')}</button>`}
      ${busy && html`<p class="dim" style="margin: 0"><span class="spin"></span></p>`}
    </div>`}
  <//>`;
}
