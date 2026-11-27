// A run's rules, set by the player: the desktop's rule editor (web/views/nuzrules.mjs and the board's Rules tab in
// web/views/board.mjs, souldew 3.0) for the phone – the same rules, options, texts (the desktop's dictionaries) and the
// same way of storing them (shared/rules.mjs: only what was set is stored, the mode's defaults fill in the rest). Used by
// the new-run sheet (solo: Classic · Hardcore · Custom; SoulLink host: every SoulLink rule) and by the "Rules" sheet of a
// running run. A SoulLink's rules are the host's (shared/hostrules.mjs): signed on the host's phone or computer, shown
// read-only everywhere else; every change goes to the log for everyone (lib/run.mjs logRulesChange).
import { html, useState } from '/vendor/htm-preact.mjs';
import { t, currentLang } from '../lib/i18n.mjs';
import { Sheet, toast } from '../lib/ui.mjs';
import { RULE_PRESETS, presetOf, rules as getRules, slotsOf, isNuzlocke, allowedRulesPatch, logRulesChange, stampLivesChange, canEditRules, hostSlotOf, players as getPlayers, lives as livesNow } from '../lib/run.mjs';
import { writeHostRules } from '../lib/hostrules.mjs';
import { meIn } from '../lib/soullink.mjs';
import { LIVES_DEFAULT, LIVES_MIN, LIVES_MAX } from '/shared/lives.mjs';
import { CHEAT_GROUPS, cheatGroups, cheatSetOf } from '/shared/rules.mjs';
import { moneyText } from '/shared/linkbattle.mjs';
import { linkUnavailable } from '/shared/link.mjs';
import { RAID_SYSTEMS } from '/shared/live/raidhp.mjs';

const presets = () => [
  ['classic', t('nzr.classic', 'Classic'), t('nzr.classicText', 'The two core rules – only the first Pokémon of each area, fainted means dead – plus the dupes clause (an evolution line you already caught doesn’t count, keep looking) and the shiny clause (a shiny is a free catch). A blackout ends the run.')],
  ['hardcore', t('nzr.hardcore', 'Hardcore'), t('nzr.hardcoreText', 'Classic plus level caps (never above the strongest Pokémon of the next boss), no items from the bag in battle and the “Set” battle style.')],
  ['custom', t('nzr.custom', 'Custom'), t('nzr.customText', 'Switch every rule on or off yourself.')],
];

const areaOptions = () => [['area', t('nzr.optArea', 'Count as the area')], ['free', t('nzr.optFree', 'Free extra')], ['banned', t('nzr.optBanned', 'Not allowed')]];

/** The solo rules, as the desktop's ruleDefs() (same keys, kinds, sections, texts). */
const ruleDefs = () => [
  { key: 'autoDeath', kind: 'check', section: 'core', label: t('nzr.autoDeath', 'Fainted means dead'), hint: t('nzr.autoDeathHint', 'Marked dead by the app as soon as its HP hits 0.') },
  { key: 'blackout', kind: 'choice', section: 'core', label: t('nzr.blackout', 'Blackout'),
    hint: t('nzr.blackoutHint', 'Your whole team is down. “Nothing left”: the run goes on with the box until no caught Pokémon is alive.'),
    options: [['party', t('nzr.blackoutParty', 'Ends the run')], ['box', t('nzr.blackoutBox', 'When nothing is left')], ['off', t('rules.off', 'Off')]] },
  { key: 'deathless', kind: 'check', section: 'core', label: t('nzr.deathless', 'Deathless'), hint: t('nzr.deathlessHint', 'The first death ends the run.') },
  { key: 'dupes', kind: 'choice', section: 'clauses', label: t('rules.dupes', 'Dupes clause'), hint: t('nz.dupesHint', 'Already caught it? Keep looking – dead ones count too.'),
    options: [['off', t('rules.off', 'Off')], ['species', t('nzr.dupesSpecies', 'Same species')], ['line', t('nzr.dupesLine', 'Whole evolution line')]] },
  { key: 'missedDupes', kind: 'check', section: 'clauses', when: (v) => v.dupes !== 'off', label: t('rules.missedDupes', 'Fled or knocked-out encounters count as dupes'), hint: t('rules.missedDupesHint', 'Like a catch, once it’s known which Pokémon it was – souldew notes it when it sees the battle.') },
  { key: 'shinyClause', kind: 'check', section: 'clauses', label: t('nzr.shiny', 'Shiny clause'), hint: t('nz.shinyHint', 'A shiny may always be caught, even on a used area – a bonus.') },
  { key: 'gifts', kind: 'choice', section: 'clauses', label: t('nzr.gifts', 'Gifts & eggs'), hint: t('nz.giftsHint', 'Starter aside: eggs, trades, fossils and gift Pokémon.'), options: areaOptions() },
  { key: 'statics', kind: 'choice', section: 'clauses', label: t('nzr.statics', 'Static encounters'), hint: t('nz.staticsHint', 'Legendaries and fixed encounters like Sudowoodo or Snorlax.'), options: areaOptions() },
  { key: 'typeClause', kind: 'choice', section: 'clauses', label: t('rules.type', 'Type rule'), hint: t('rules.typeHint', 'Primary types may not repeat in the team.'),
    options: [['off', t('rules.off', 'Off')], ['party', t('nzr.typeParty', 'In the team')]] },
  { key: 'nicknames', kind: 'check', section: 'clauses', label: t('nzr.nicknames', 'Nickname every catch'), hint: t('nz.nicknamesHint', 'A gentle reminder while a team member still has its species name.') },
  { key: 'cheats', kind: 'check', section: 'clauses', label: t('nzr.cheatsAll', 'Allow cheats'), hint: t('nz.cheatsHintAll', 'From the play screen’s cheats menu: items into your bag (Rare Candies, Max Repels, Poké Balls, healing items) and money. Pick which ones below. Every use is written to the log.') },
  { key: 'levelCaps', kind: 'choice', section: 'hardcore', label: t('nzr.caps', 'Level caps'), hint: t('nz.capsHint', 'The next boss’s ace level. Strict: going over is a rule break, not a hint.'),
    options: [[false, t('rules.off', 'Off')], ['warn', t('nzr.capsWarn', 'Warn')], ['strict', t('nzr.capsStrict', 'Strict')]] },
  { key: 'noBattleItems', kind: 'check', section: 'hardcore', honour: true, label: t('nzr.noItems', 'No items in battle'), hint: t('nz.noItemsHint', 'Poké Balls and held items are fine.') },
  { key: 'setMode', kind: 'check', section: 'hardcore', honour: true, label: t('nzr.setMode', '“Set” battle style'), hint: t('nz.setModeHint', 'Battle style “Set” in the game options: no free switch after a knockout.') },
];

// stored values that mean the same as an option ('levelCaps: true' is the old name of 'strict')
const shown = (key, v) => (key === 'levelCaps' ? (v === true ? 'strict' : v || false) : key === 'typeClause' ? (v === 'off' ? 'off' : 'party') : v);

const Honour = () => html`<span class="honour">${t('nz.honour', 'honour rule')}</span>`;

/** A switch row: title, hint, on/off. */
export function RuleToggle({ checked, onChange, label, hint, honour, disabled, note }) {
  return html`<button type="button" class=${`set-row rule ${disabled ? 'locked' : ''}`} role="switch" aria-checked=${!!checked} disabled=${disabled} onClick=${() => !disabled && onChange(!checked)}>
    <span class="grow"><b>${label}${honour && html` <${Honour} />`}</b>${hint && html`<small>${hint}</small>`}${note && html`<small class="c-warn">${note}</small>`}</span>
    <span class=${`toggle ${checked ? 'on' : ''}`}></span></button>`;
}

/** A one-of-n row: title, hint, segmented options. */
export function RuleChoice({ value, options, onChange, label, hint, honour, disabled }) {
  return html`<div class=${`set-row rule col ${disabled ? 'locked' : ''}`}>
    <span><b>${label}${honour && html` <${Honour} />`}</b>${hint && html`<small>${hint}</small>`}</span>
    <div class="seg wrap" role="radiogroup" aria-label=${label} aria-disabled=${disabled ? 'true' : undefined}>${options.map(([v, l]) => html`<button key=${String(v)} type="button" role="radio" aria-checked=${value === v} class=${value === v ? 'on' : ''} disabled=${disabled} onClick=${() => !disabled && onChange(v)}>${l}</button>`)}</div>
  </div>`;
}

/** A cheat group's name (shared/rules.mjs CHEAT_GROUPS) – the same words as the log's (lib/run.mjs cheatGroupMsg). */
export function cheatGroupLabel(g) {
  return {
    rareCandy: t('cheat.gRareCandy', 'Rare Candies'),
    maxRepel: t('cheat.gMaxRepel', 'Max Repels'),
    masterBall: t('cheat.gMasterBall', 'Master Balls'),
    balls: t('cheat.gBalls', 'Poké Balls and Ultra Balls'),
    healing: t('cheat.gHealing', 'Full Restores and Revives'),
    money: t('cheat.gMoney', 'Money'),
  }[g] || g;
}

/** "Allow cheats" switched on: a run from before 3.0 (no `cheatSet`) gets every cheat ticked, as a new run. */
const cheatsSwitch = (r, on) => ({ cheats: on, ...(on && (r.cheatSet === undefined || r.cheatSet === null) ? { cheatSet: 'all' } : {}) });

/** Which cheats a run allows – chips under "Allow cheats" while it is on; unticking the last one switches cheats off. */
export function CheatSetRule({ value: r, onChange, disabled = false, partners = false }) {
  if (!r.cheats) return null;
  const on = cheatGroups(r);
  const set = (g) => {
    if (disabled) return;
    const next = on.includes(g) ? on.filter((x) => x !== g) : [...on, g];
    onChange(next.length ? { cheatSet: cheatSetOf(next) } : { cheats: false });
  };
  return html`<div class="chips-row" role="group" aria-label=${t('rules.cheatSet', 'Allowed cheats')}>
    ${CHEAT_GROUPS.map((g) => html`<button key=${g} type="button" role="checkbox" aria-checked=${on.includes(g)} class=${`chip-tog ${on.includes(g) ? 'on' : ''}`} disabled=${disabled} onClick=${() => set(g)}>${cheatGroupLabel(g)}</button>`)}
    ${partners && on.length < CHEAT_GROUPS.length && html`<small class="dim">${t('rules.cheatSetOld', 'A partner on souldew 2.x can’t see this choice: their app offers its own cheats (Rare Candies) whenever cheats are on – each use still shows up in the log.')}</small>`}
  </div>`;
}

/** "Allow cheats" with its list – solo and SoulLink. */
function CheatsRule({ value: r, onChange, disabled, partners, n = 1 }) {
  const hint = n < 2 ? t('nz.cheatsHintAll', 'From the play screen’s cheats menu: items into your bag (Rare Candies, Max Repels, Poké Balls, healing items) and money. Pick which ones below. Every use is written to the log.')
    : n > 2 ? t('rules.cheatsHintGroupAll', 'From the play screen’s cheats menu: items into the bag and money – pick which ones. Every use shows up in the log for all of you.')
      : t('rules.cheatsHintAll', 'From the play screen’s cheats menu: items into the bag and money – pick which ones. Every use shows up in the log for both of you.');
  return html`<div class="col" style="gap: 6px">
    <${RuleToggle} checked=${!!r.cheats} disabled=${disabled} onChange=${(v) => onChange(cheatsSwitch(r, v))} label=${n < 2 ? t('nzr.cheatsAll', 'Allow cheats') : t('rules.cheatsAll', 'Allow cheats')} hint=${hint} />
    <${CheatSetRule} value=${r} onChange=${onChange} disabled=${disabled} partners=${partners} />
  </div>`;
}

/** "Nothing counts before your first Poké Balls" (lib/run.mjs beforeBalls) – on for a new run. */
export function BallsRule({ value, onChange, players: n = 1, disabled = false }) {
  const hint = n < 2
    ? t('rules.ballsHintSolo', 'Until you have Poké Balls in your bag, a Pokémon that faints doesn’t die, a blackout doesn’t end the run and no area is used up – reset or play on. The rules start the moment souldew sees your first Poké Balls (or your first catch).')
    : n > 2
      ? t('rules.ballsHintGroup', 'Each of you starts with your own first Poké Balls: until then your Pokémon don’t die, a blackout doesn’t end the run and no area is used up. When someone whose rules have started loses a Pokémon, the linked ones still die with it. Everyone needs souldew 2.8.3 or newer.')
      : t('rules.ballsHint', 'Each of you starts with your own first Poké Balls: until then your Pokémon don’t die, a blackout doesn’t end the run and no area is used up. When your partner’s rules have started and they lose a Pokémon, yours still dies with it. Both of you need souldew 2.8.3 or newer.');
  return html`<${RuleToggle} checked=${!!value} disabled=${disabled} onChange=${onChange} label=${t('rules.balls', 'Nothing counts before your first Poké Balls')} hint=${hint} />`;
}

/** What the lives rule does, for 1 (solo), 2 or 3–4 players and the chosen pool (the desktop's livesHint). */
function livesHint(players, pool) {
  if (players < 2) return t('lives.hintSolo', 'Every death costs a life – also one you mark by hand, and a bonus Pokémon. The death that takes the last life ends the run; undoing a death gives its life back.');
  const what = players > 2
    ? t('lives.hintGroup', 'Every death costs one life – only the Pokémon that fell, not the ones of its group that go with it.')
    : t('lives.hintPair', 'Every death costs one life – only the Pokémon that fell, not its partner that goes with it.');
  const how = pool === 'player'
    ? t('lives.hintPlayer', 'Per player: the life comes off the player whose Pokémon fell – once anyone has none left, the run is over, like a wiped team.')
    : players > 2 ? t('lives.hintSharedGroup', 'Shared: one pool for all of you – the death that takes the last life ends the run.')
      : t('lives.hintShared', 'Shared: one pool for both of you – the death that takes the last life ends the run.');
  return `${what} ${how} ${t('lives.hintUndo', 'Undoing a death gives its life back.')}`;
}

/**
 * Lives (shared/lives.mjs): off, or a number (1–99, a stepper for thumbs) and – with 2–4 players – whose. `left`: how
 * many are left now (lib/run.mjs lives()), `names` the players'.
 */
export function LivesRule({ value, pool, players = 1, onChange, disabled, left = null, names = {} }) {
  const n = value > 0 ? value : 0;
  const set = (patch) => !disabled && onChange(patch);
  const pools = left ? Object.entries(left.pools) : [];
  const step = (d) => set({ lives: Math.max(LIVES_MIN, Math.min(LIVES_MAX, n + d)) });
  return html`<div class=${`set-row rule col ${disabled ? 'locked' : ''}`}>
    <span><b>${t('lives.title', 'Lives')}</b><small>${n > 0 ? livesHint(players, pool) : t('lives.hintOff', 'An extra rule: a number of lives for the run – every death costs one, and the run is over once they are gone.')}</small></span>
    <div class="row" style="gap: 8px; flex-wrap: wrap">
      <div class="seg grow" role="radiogroup" aria-label=${t('lives.title', 'Lives')}>
        ${[['off', t('rules.off', 'Off')], ['on', t('common.on', 'On')]].map(([v, l]) => html`<button key=${v} type="button" role="radio" aria-checked=${(n > 0 ? 'on' : 'off') === v} class=${(n > 0 ? 'on' : 'off') === v ? 'on' : ''} disabled=${disabled}
          onClick=${() => set({ lives: v === 'on' ? n || LIVES_DEFAULT : 0 })}>${l}</button>`)}
      </div>
      ${n > 0 && html`<div class="stepper" aria-label=${t('lives.count', 'Number of lives')}>
        <button type="button" aria-label="−5" disabled=${disabled || n <= LIVES_MIN} onClick=${() => step(n > 5 ? -5 : -1)}>−</button><b>${n}</b>
        <button type="button" aria-label="+5" disabled=${disabled || n >= LIVES_MAX} onClick=${() => step(n >= 5 ? 5 : 1)}>+</button></div>`}
    </div>
    ${n > 0 && players > 1 && html`<div class="seg" role="radiogroup" aria-label=${t('lives.pool', 'Whose lives')}>
      ${[['shared', t('lives.shared', 'Shared')], ['player', t('rules.perPlayer', 'Per player')]].map(([v, l]) => html`<button key=${v} type="button" role="radio" aria-checked=${(pool === 'player' ? 'player' : 'shared') === v} class=${(pool === 'player' ? 'player' : 'shared') === v ? 'on' : ''} disabled=${disabled} onClick=${() => set({ livesPool: v })}>${l}</button>`)}
    </div>`}
    ${pools.length > 0 && html`<small class="lives-left">${pools.map(([id, p], i) => html`${i ? ' · ' : ''}<span class=${p.low || p.out ? 'c-bad' : ''}>${id === 'all'
      ? t('lives.leftOf', '{left} of {total} left', { left: p.left, total: left.total })
      : t('lives.leftOfNamed', '{name}: {left} of {total} left', { name: names[id] || id.toUpperCase(), left: p.left, total: left.total })}</span>`)}</small>`}
  </div>`;
}

/** Pokémon Center visits per badge: none (0 = no limit) or 1–9 (an honour rule). */
function CenterLimit({ value, onChange }) {
  const n = value > 0 ? value : 0;
  return html`<div class="set-row rule col">
    <span><b>${t('nz.centers', 'Pokémon Center limit')} <${Honour} /></b><small>${t('m.centersHint', 'Visits per badge – you keep count yourself.')}</small></span>
    <div class="row" style="gap: 8px">
      <div class="seg wrap grow" role="radiogroup" aria-label=${t('nz.centers', 'Pokémon Center limit')}>
        ${[['off', t('nz.noLimit', 'No limit')], ['on', t('nz.perBadge', 'Per badge')]].map(([v, l]) => html`<button key=${v} type="button" role="radio" aria-checked=${(n > 0 ? 'on' : 'off') === v} class=${(n > 0 ? 'on' : 'off') === v ? 'on' : ''} onClick=${() => onChange(v === 'on' ? Math.max(1, n || 2) : 0)}>${l}</button>`)}
      </div>
      ${n > 0 && html`<div class="stepper" aria-label=${t('nz.centersN', 'Visits per badge')}>
        <button type="button" aria-label="−" disabled=${n <= 1} onClick=${() => onChange(Math.max(1, n - 1))}>−</button><b>${n}</b>
        <button type="button" aria-label="+" disabled=${n >= 9} onClick=${() => onChange(Math.min(9, n + 1))}>+</button></div>`}
    </div>
  </div>`;
}

/**
 * The solo Nuzlocke rules. value: the rules; onChange(patch). `wizard`: the new-run sheet – the presets, the switches
 * only once "Custom" is picked (as the desktop's wizard); otherwise every switch is shown. "Custom" is stored as
 * `preset: 'custom'`, so it stays chosen even while the switches happen to match a preset.
 */
export function NuzlockeRules({ value, onChange, wizard = false }) {
  const chosen = value.preset === 'custom' ? 'custom' : presetOf(value);
  const [open, setOpen] = useState(!wizard || chosen === 'custom');
  const current = wizard && open ? 'custom' : chosen;
  const pick = (id) => {
    if (wizard) setOpen(id === 'custom');
    onChange(id === 'custom' ? { preset: 'custom' } : { ...RULE_PRESETS[id], preset: null });
  };
  const edit = (patch) => onChange({ ...patch, preset: wizard ? 'custom' : null });
  const defs = ruleDefs().filter((d) => !d.when || d.when(value));
  const control = (d) => (d.kind === 'check'
    ? d.key === 'cheats'
      ? html`<${CheatsRule} key=${d.key} value=${value} onChange=${edit} />`
      : html`<${RuleToggle} key=${d.key} checked=${value[d.key]} onChange=${(v) => edit({ [d.key]: v })} label=${d.label} hint=${d.hint} honour=${d.honour} />`
    : html`<${RuleChoice} key=${d.key} label=${d.label} hint=${d.hint} honour=${d.honour} value=${shown(d.key, value[d.key])} onChange=${(v) => edit({ [d.key]: v })} options=${d.options} />`);
  const section = (id) => defs.filter((d) => d.section === id).map(control);
  return html`<div class="col" style="gap: 8px">
    <div class="col" style="gap: 6px" role="radiogroup" aria-label=${t('nzr.presets', 'Rule set')}>
      ${presets().map(([id, name, desc]) => html`<button key=${id} type="button" role="radio" aria-checked=${current === id} class=${`opt ${current === id ? 'on' : ''}`} onClick=${() => pick(id)}>
        <span class="radio"></span><span class="grow"><b>${name}</b><small>${desc}</small></span></button>`)}
    </div>
    ${open && html`
      <div class="set-label">${t('nz.core', 'Core rules')}</div>
      <${RuleToggle} checked=${true} disabled=${true} onChange=${() => {}} label=${t('nz.firstEncounter', 'Only the first encounter per area may be caught')}
        hint=${t('nz.firstEncounterHint', 'Always on – it is what makes a Nuzlocke. Catches are filed by where they were met.')} />
      ${section('core')}
      <div class="set-label">${t('nz.clauses', 'Clauses')}</div>
      ${section('clauses')}
      <div class="set-label">${t('nz.hardcoreRules', 'Hardcore rules')}</div>
      ${section('hardcore')}
      <${CenterLimit} value=${value.centerLimit} onChange=${(n) => edit({ centerLimit: n })} />`}
  </div>`;
}

/** What the dupes clause means exactly (the desktop's dupesHint). */
function dupesHint(r, n) {
  const which = {
    off: t('rules.dupesOffHint', 'Off: every first encounter counts, even one of a line you already caught.'),
    player: t('rules.dupesPlayerHint', 'Per player: a line you caught yourself doesn’t count again for you – the others’ catches don’t matter for you.'),
    both: n > 2 ? t('rules.dupesAllHint', 'For everyone: a line one of you caught doesn’t count again for any of you.') : t('rules.dupesBothHint', 'For both: a line one of you caught doesn’t count again for either of you.'),
  }[r.dupes] || '';
  const counts = r.dupes === 'off' ? '' : r.missedDupes
    ? n > 2 ? t('rules.dupesWhichGroupMissed', 'Every catch counts, also one whose group failed or died.') : t('rules.dupesWhichMissed', 'Every catch counts, also one whose pair failed or died.')
    : n > 2 ? t('rules.dupesWhichGroup', 'Every catch counts, also one whose group failed or died – a Pokémon that fled or was knocked out doesn’t.') : t('rules.dupesWhich', 'Every catch counts, also one whose pair failed or died – a Pokémon that fled or was knocked out doesn’t.');
  return [t('rules.dupesHint', 'Already own the evolution line? Keep looking.'), which, counts].filter(Boolean).join(' ');
}

/**
 * A SoulLink's options (the desktop's SoulLinkRules): type rule, dupes clause (+ missed encounters), gifts, a missed
 * encounter costing the pair, shiny clause, level caps, cheats and save imports. `disabled`: read-only (not the host).
 */
export function SoulLinkRules({ value: r, onChange, n = 2, disabled = false }) {
  const set = (patch) => !disabled && onChange(patch);
  return html`<div class="col" style="gap: 8px">
    <${RuleChoice} label=${t('rules.type', 'Type rule')} hint=${t('rules.typeHint', 'Primary types may not repeat in the team.')} value=${r.typeClause} onChange=${(v) => set({ typeClause: v })} disabled=${disabled}
      options=${[['off', t('rules.off', 'Off')], ['party', t('rules.perPlayer', 'Per player')], ['global', n > 2 ? t('rules.acrossAll', 'Across all teams') : t('rules.acrossBoth', 'Across both teams')]]} />
    <${RuleChoice} label=${t('rules.dupes', 'Dupes clause')} hint=${dupesHint(r, n)} value=${r.dupes} onChange=${(v) => set({ dupes: v })} disabled=${disabled}
      options=${[['off', t('rules.off', 'Off')], ['player', t('rules.perPlayer', 'Per player')], ['both', n > 2 ? t('rules.forAll', 'For everyone') : t('rules.forBoth', 'For both')]]} />
    ${r.dupes !== 'off' && html`<${RuleToggle} checked=${!!r.missedDupes} disabled=${disabled} onChange=${(v) => set({ missedDupes: v })} label=${t('rules.missedDupes', 'Fled or knocked-out encounters count as dupes')} hint=${t('rules.missedDupesHint', 'Like a catch, once it’s known which Pokémon it was – souldew notes it when it sees the battle.')} />`}
    <${RuleChoice} label=${t('nzr.gifts', 'Gifts & eggs')} disabled=${disabled} value=${r.gifts === 'free' ? 'free' : 'area'} onChange=${(v) => set({ gifts: v })}
      hint=${n > 2 ? t('rules.giftsHintGroup', 'Starter aside: eggs, trades, fossils and gift Pokémon. A free extra stays out of the groups, like a bonus shiny.') : t('rules.giftsHint', 'Starter aside: eggs, trades, fossils and gift Pokémon. A free extra stays out of the pairs, like a bonus shiny.')}
      options=${[['area', t('nzr.optArea', 'Count as the area')], ['free', t('nzr.optFree', 'Free extra')]]} />
    <${RuleToggle} checked=${r.failKillsPair} disabled=${disabled} onChange=${(v) => set({ failKillsPair: v })} label=${n > 2 ? t('rules.failGroup', 'A missed encounter costs the whole group') : t('rules.fail', 'A missed encounter costs the whole pair')}
      hint=${n > 2 ? t('rules.failHintGroup', 'Fled or knocked out: the others’ Pokémon from that area may not be used either.') : t('rules.failHint', 'Fled or knocked out: your partner’s Pokémon from that area may not be used either.')} />
    <${RuleToggle} checked=${r.shinyClause} disabled=${disabled} onChange=${(v) => set({ shinyClause: v })} label=${t('rules.shiny', 'Shiny clause: shinies may always be caught and stay unlinked')} />
    <${RuleToggle} checked=${!!r.levelCaps} disabled=${disabled} onChange=${(v) => set({ levelCaps: v })} label=${t('rules.caps', 'Check level caps')} hint=${t('rules.capsHint', 'Warns when a Pokémon is above the next boss’s ace level.')} />
    <${CheatsRule} value=${r} onChange=${set} disabled=${disabled} partners=${true} n=${n} />
    <${RuleToggle} checked=${!!r.saveImports} disabled=${disabled} onChange=${(v) => set({ saveImports: v })} label=${t('rules.saveImports', 'Allow importing a save file')}
      hint=${n > 2 ? t('rules.saveImportsHintGroup', 'For a lost or old save: load a .sav into your game. It shows up in the log for all of you, and what the save brings along doesn’t count – no catches, badges or trophies from it.')
        : t('rules.saveImportsHint', 'For a lost or old save: load a .sav into your game. It shows up in the log for both of you, and what the save brings along doesn’t count – no catches, badges or trophies from it.')} />
  </div>`;
}

/**
 * What the players can do together over the link (trades, battles, wagers), raids and gifts – the host's call like every
 * rule. They play out on the computers (souldew 3.0): the phone sets them for its partners, but doesn't link, raid or
 * give items itself yet – said once above them.
 */
export function TogetherRules({ value: r, onChange, game, disabled = false }) {
  const set = (patch) => !disabled && onChange(patch);
  const link = !linkUnavailable(game);
  const raids = RAID_SYSTEMS.includes(game?.system);
  return html`<div class="col" style="gap: 8px">
    <p class="dim" style="margin: 0; font-size: 12.5px">${t('m.togetherRulesNote', 'Trades, battles, raids and gifts happen between the souldew apps on the computers – your phone sets the rules for them, but doesn’t take part itself yet.')}</p>
    ${link && html`<${RuleToggle} checked=${r.linkTrades !== 'off'} disabled=${disabled} onChange=${(v) => set({ linkTrades: v ? 'on' : 'off' })} label=${t('rules.linkTrades', 'Trades between us (link)')} hint=${t('rules.linkTradesHint', 'The real in-game trade in the Pokémon Center – a traded Pokémon keeps its link.')} />
      <${RuleToggle} checked=${r.linkBattles !== 'off'} disabled=${disabled} onChange=${(v) => set({ linkBattles: v ? 'on' : 'off' })} label=${t('rules.linkBattles', 'Battles between us (link)')} hint=${t('rules.linkBattlesHint2', 'A link battle in the Colosseum or the Union Room.')} />
      ${r.linkBattles !== 'off' && html`<${RuleToggle} checked=${!!r.linkBattleDeaths} disabled=${disabled} onChange=${(v) => set({ linkBattleDeaths: v })} label=${t('rules.linkBattleDeaths', 'Losing a link battle counts as deaths')} hint=${t('rules.linkBattleDeathsHint', 'Off: a link battle is just for fun – Pokémon that go down there are fine afterwards.')} />
        <${RuleToggle} checked=${r.linkWagers !== 'off'} disabled=${disabled} onChange=${(v) => set({ linkWagers: v ? 'on' : 'off' })} label=${t('rules.linkWagers', 'Wagers in link battles')} hint=${t('rules.linkWagersHint', 'The challenger may put in-game money on a battle – the loser’s game pays the winner’s. Money only, never Pokémon or items.')} />
        ${r.linkWagers !== 'off' && html`<${RuleChoice} label=${t('rules.linkWagerCap', 'Highest wager')} disabled=${disabled} value=${String(Number(r.linkWagerCap) || 0)} onChange=${(v) => set({ linkWagerCap: Number(v) })}
          options=${[['0', t('rules.linkWagerNoCap', 'No limit')], ...[1000, 5000, 10000, 50000].map((v) => [String(v), moneyText(v, currentLang())])]} />`}`}`}
    ${raids && html`<${RuleToggle} checked=${r.raids !== 'off'} disabled=${disabled} onChange=${(v) => set({ raids: v ? 'on' : 'off' })} label=${t('rules.raids', 'Raids')} hint=${t('rules.raidsHint', 'Fight the next trainer together: every hit in anybody’s game comes off one shared HP pool, so it’s beaten in everyone’s game at once.')} />
      ${r.raids !== 'off' && html`<${RuleToggle} checked=${r.raidDeaths !== false} disabled=${disabled} onChange=${(v) => set({ raidDeaths: v })} label=${t('rules.raidDeaths', 'Deaths in a raid count')} hint=${t('rules.raidDeathsHint', 'A raid is a real battle. Off: Pokémon that go down in it don’t count – heal them at a Pokémon Center.')} />`}`}
    <${RuleToggle} checked=${r.itemGifts !== 'off'} disabled=${disabled} onChange=${(v) => set({ itemGifts: v ? 'on' : 'off' })} label=${t('rules.itemGifts', 'Gifts between us')} hint=${t('rules.itemGiftsHint', 'Give each other items from your bags – walk up and press A, or from the board. Never key items, TMs or the Master Ball. Off for a stricter run.')} />
  </div>`;
}

/** Who sets the rules: the host – "you" on the host's phone, else read-only with the host's name. */
export function HostRulesNote({ host, mine, n = 2 }) {
  return mine
    ? html`<p class="dim" style="margin: 0; font-size: 12.5px">${n > 2 ? t('rules.youHostGroup', 'You’re the host: your rules apply to all of you. Every change you make shows up in the log for everyone.')
      : t('rules.youHost', 'You’re the host: your rules apply to both of you. Every change you make shows up in the log for both of you.')}</p>`
    : html`<div class="check"><span class="grow"><b>${t('rules.setByHost', 'Set by the host')}</b> · ${t('rules.setByHostText', '{name} created this run and sets the rules for everyone – only {name} can change them. Every change shows up in the log.', { name: host || t('rules.theHost', 'the host') })}</span></div>`;
}

/** "Show type matchup help" – the host's call for everyone (desktop: TypeHelpRule). */
export function TypeHelpRule({ value, onChange, locked, hostName, solo }) {
  const hint = solo
    ? t('rules.typeHelpHintSolo', 'In battle: how your moves land, what hits you and each Pokémon’s weaknesses. Off for a run where you work them out yourself.')
    : t('rules.typeHelpHint', 'In battle: how your moves land, what hits you and each Pokémon’s weaknesses. Off hides it for every player.');
  const note = locked ? (hostName ? t('rules.hostOnlyName', 'Only {name} can change this (host).', { name: hostName }) : t('rules.hostOnly', 'Only the host can change this.')) : null;
  return html`<${RuleToggle} checked=${value !== false} disabled=${locked} onChange=${onChange} label=${t('rules.typeHelp', 'Show type matchup help')} hint=${hint} note=${note} />`;
}

/**
 * The rules of a running run (the desktop's board › Rules tab) in a sheet. Saved into the run's document right away; a
 * SoulLink's only by its host and signed with the run's key (lib/hostrules.mjs writeHostRules) – everybody else sees
 * them read-only. Every change goes to the log for everyone (lib/run.mjs logRulesChange).
 */
export function RulesSheet({ doc, manifest, onClose }) {
  const [, force] = useState(0);
  if (!doc) return null;
  const me = meIn(manifest);
  const r = getRules(doc, manifest);
  const n = slotsOf(manifest).length;
  const solo = isNuzlocke(manifest);
  const mine = canEditRules(manifest);
  const names = getPlayers(doc, manifest);
  const hostName = names[hostSlotOf(manifest)]?.name;
  const set = async (asked) => {
    const patch = allowedRulesPatch(asked, manifest); // the host's call (null on another player's phone)
    if (!patch) return;
    const next = stampLivesChange(doc, doc.get('rules'), { ...(doc.get('rules') || {}), ...patch });
    delete next.discordWebhook;
    if (next.preset === null) delete next.preset;
    if (solo) doc.set('rules', next);
    else {
      try {
        await writeHostRules(doc, manifest, next, me);
      } catch (e) {
        toast(e.code === 'notHost' ? t('rules.notHostHere', 'Only the computer that created this run can change its rules.') : e.message, { bad: true });
        return;
      }
    }
    logRulesChange(doc, manifest, me, r, getRules(doc, manifest));
    force((x) => x + 1);
  };
  return html`<${Sheet} onClose=${onClose} title=${t('board.rules', 'Rules')}>
    <div class="scroll col" style="max-height: 74vh; margin: 0 -16px; padding: 0 16px 8px; gap: 8px">
      ${solo ? html`<p class="dim" style="margin: 0; font-size: 12.5px">${t('m.rulesLater', 'Changes count from now on – for this run only.')}</p>` : html`<${HostRulesNote} host=${hostName} mine=${mine} n=${n} />`}
      ${solo ? html`<${NuzlockeRules} value=${r} onChange=${set} />` : html`<${SoulLinkRules} value=${r} onChange=${set} n=${n} disabled=${!mine} />`}
      <div class="set-label">${t('lives.title', 'Lives')}</div>
      <${LivesRule} value=${r.lives} pool=${r.livesPool} players=${n} onChange=${set} disabled=${!mine} left=${livesNow(doc, manifest)} names=${Object.fromEntries(Object.entries(names).map(([s, p]) => [s, p.name]))} />
      <${BallsRule} value=${r.startAtBalls} players=${n} onChange=${(v) => set({ startAtBalls: v })} disabled=${!mine} />
      ${!solo && html`<div class="set-label">${t('m.togetherRules', 'Together')}</div>
        <${TogetherRules} value=${r} onChange=${set} game=${manifest.game} disabled=${!mine} />`}
      <div class="set-label">${t('rules.battleHelp', 'Battle help')}</div>
      <${TypeHelpRule} value=${r.typeHelp} solo=${solo} locked=${!mine} hostName=${hostName} onChange=${(v) => set({ typeHelp: v })} />
      <div class="set-label">${t('rules.auto', 'Automatic')}</div>
      <${RuleToggle} checked=${r.autoAssign} disabled=${!mine} onChange=${(v) => set({ autoAssign: v })} label=${t('rules.autoAssign', 'Enter new catches automatically')} hint=${t('rules.autoAssignHint', 'Based on where they were caught. Unclear cases land in the inbox.')} />
      ${!solo && html`<${RuleToggle} checked=${r.autoDeath} disabled=${!mine} onChange=${(v) => set({ autoDeath: v })} label=${n > 2 ? t('rules.autoDeathGroup', 'A linked Pokémon that faints (live) kills its whole group automatically') : t('rules.autoDeath', 'A linked Pokémon that faints (live) kills the pair automatically')} />`}
    </div>
  <//>`;
}

/** One line for the run card / menu: "Classic" · "Hardcore" · "Custom". */
export function presetName(r) {
  const p = r?.preset === 'custom' ? 'custom' : presetOf(r || {});
  return presets().find(([id]) => id === p)?.[1] || '';
}
