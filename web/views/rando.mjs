// The randomizer in "New run": the desktop's presets and options (shared/randomizer-options.mjs, translated with the
// desktop's rnd.* / new.* texts), the seeds, and the progress while the phone builds the game (lib/rando.mjs).
import { html, useState, useEffect } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { PRESETS, DEFAULT_VALUES, OPTION_GROUPS, localizeRandomizer, randomSeed, withDefaults, fieldActive, fieldEnabled, forGen as forGenAll, TMS_FOLLOW_MOVES } from '/shared/randomizer-options.mjs';

// souldew's own bridge options (desktop 2.8.3: "TM compatibility follows the new TM moves", tools/upr-bridge/TmFollow.java)
// aren't in the phone's randomizer yet – not offered here, so a phone never builds a game a computer would build otherwise
const PHONE_LACKS = new Set([TMS_FOLLOW_MOVES]);
const forGen = (f, gen) => !PHONE_LACKS.has(f.key) && forGenAll(f, gen);
import { inspectRom, randoAvailable, EXPECTED_S } from '../lib/rando.mjs';
import { getJSON, setJSON } from '../lib/store.mjs';

// "My presets" (as the desktop's): settings you saved under a name – kept on this phone (store key rando-presets).
const MY_KEY = 'rando-presets';
const myPresetsChanged = new Set();
export async function loadMyPresets() {
  const list = await getJSON(MY_KEY, []);
  return Array.isArray(list) ? list.filter((p) => p && typeof p.name === 'string' && p.values && typeof p.values === 'object') : [];
}
async function saveMyPresets(list) {
  await setJSON(MY_KEY, list);
  myPresetsChanged.forEach((fn) => fn(list));
}
function useMyPresets() {
  const [list, setList] = useState([]);
  useEffect(() => {
    let off = false;
    loadMyPresets().then((l) => !off && setList(l));
    const fn = (l) => setList(l);
    myPresetsChanged.add(fn);
    return () => { off = true; myPresetsChanged.delete(fn); };
  }, []);
  return list;
}

const ALL_SLOTS = ['p1', 'p2', 'p3', 'p4'];
const OPTION_FIELDS = Object.fromEntries(OPTION_GROUPS.flatMap((g) => g.fields).map((f) => [f.key, f]));

/** The randomizer choices of a new run. */
export function useRando({ enabled = false } = {}) {
  return useState(() => ({
    enabled, presetId: PRESETS[0].id, values: withDefaults(PRESETS[0].values), seedMode: 'separate',
    seeds: Object.fromEntries(ALL_SLOTS.map((s) => [s, randomSeed()])),
  }));
}

/** Seeds per player as the desktop stores them (seedsFor): with "same world" everybody gets P1's. */
export function seedsOf(st, slots) {
  return Object.fromEntries(slots.map((s) => [s, st.seedMode === 'shared' ? st.seeds.p1 : st.seeds[s]]));
}

/** UPR's verdict on the ROM: null while checking, { info } or { unsupported }. */
export function useRomInfo(rom) {
  const [info, setInfo] = useState(null);
  const [can, setCan] = useState(null);
  useEffect(() => {
    let off = false;
    setInfo(null);
    randoAvailable().then((yes) => {
      if (off) return;
      setCan(yes);
      if (yes && rom) inspectRom(rom).then((i) => !off && setInfo(i));
    });
    return () => (off = true);
  }, [rom?.id]);
  return { can, info, checking: can && !info };
}

function Field({ f, gen, values, onChange }) {
  const value = values[f.key] ?? DEFAULT_VALUES[f.key];
  if (f.type === 'head') return html`<div class="rnd-head">${f.label}</div>`;
  const disabled = !fieldEnabled(f, values);
  if (f.type === 'bool') {
    return html`<button class=${`set-row rnd-row ${disabled ? 'off' : ''}`} disabled=${disabled} onClick=${() => onChange(!value)}>
      <span class="grow"><b>${f.label}</b>${f.help && html`<small>${f.help}</small>`}</span><span class=${`toggle ${value ? 'on' : ''}`}></span></button>`;
  }
  if (f.type === 'int') {
    const set = (v) => onChange(Math.max(f.min, Math.min(f.max, v)));
    return html`<div class=${`set-row rnd-row ${disabled ? 'off' : ''}`}>
      <span class="grow"><b>${f.label}</b>${f.help && html`<small>${f.help}</small>`}</span>
      <div class="rnd-step"><button disabled=${disabled || value <= f.min} onClick=${() => set(value - 1)}>−</button><span class="mono">${value}</span><button disabled=${disabled || value >= f.max} onClick=${() => set(value + 1)}>+</button></div></div>`;
  }
  const options = f.options.filter(([, , more]) => forGen(more, gen));
  return html`<div class=${`set-row rnd-row col ${disabled ? 'off' : ''}`} style="align-items: stretch">
    <span><b>${f.label}</b>${f.help && html`<small>${f.help}</small>`}</span>
    <select class="input" disabled=${disabled} value=${String(value)} onChange=${(e) => {
      const opt = options.find(([v]) => String(v) === e.target.value);
      if (opt) onChange(opt[0]);
    }}>${options.map(([v, label]) => html`<option value=${String(v)}>${label}</option>`)}</select></div>`;
}

/**
 * The randomizer card: on/off, the presets, "same world / own world" for a SoulLink, and the advanced options,
 * game tweaks and seeds behind a disclosure – as in the desktop's new-run wizard.
 */
export function RandomizerSection({ rom, st, setSt, solo, count = 1, names = {} }) {
  const { can, info, checking } = useRomInfo(rom);
  const [open, setOpen] = useState(null);
  const mine = useMyPresets();
  const [naming, setNaming] = useState(null); // the name being typed for "Save as preset", or null
  const rnd = localizeRandomizer(t);
  if (can === false) return null;
  const gen = info?.generation || null;
  const unsupported = info?.unsupported || (info && !info.generation);
  const on = st.enabled && !unsupported && !!info;
  const set = (patch) => setSt((s) => ({ ...s, ...patch }));
  const setValue = (k, v) => setSt((s) => ({ ...s, values: { ...s.values, [k]: v }, presetId: 'custom' }));
  const slots = ALL_SLOTS.slice(0, solo ? 1 : count);
  const seedSlots = solo || st.seedMode === 'shared' ? ['p1'] : slots;
  const changedIn = (g) => g.fields.filter((f) => f.type !== 'head' && forGen(f, gen) && fieldActive(f, st.values)
    && JSON.stringify(st.values[f.key] ?? DEFAULT_VALUES[f.key]) !== JSON.stringify(DEFAULT_VALUES[f.key])).length;
  const status = checking ? t('new.checking', 'Checking the game …')
    : unsupported ? (solo ? t('new.noRandomizerSolo', 'This game can’t be randomized – you can still play the Nuzlocke without the randomizer.') : t('new.noRandomizer', 'This game can’t be randomized – you can still play a regular SoulLink.'))
      : info ? `${t('new.ok', '{n} Pokémon · randomizer supported', { n: info.pokemonCount })}${info.staticsSupported === false ? ` · ${t('new.noStatics', 'gifts & legendaries stay as in the hack')}` : ''}` : '';
  return html`<div class="card rnd">
    <button class="row rnd-top" disabled=${!info || unsupported} onClick=${() => set({ enabled: !st.enabled })}>
      <div class="card-icon"><${Icon} name="dice" /></div>
      <span class="grow col" style="gap: 2px; text-align: left"><span class="pixel" style="font-size: 16px">${t('m.rndTitle', 'Randomizer')}</span><small class="dim">${status}</small></span>
      ${checking ? html`<span class="spin" style="width: 18px; height: 18px"></span>` : html`<span class=${`toggle ${on ? 'on' : ''}`}></span>`}
    </button>
    ${on && html`<div class="col" style="gap: 8px">
      <p class="prose dim" style="margin: 0; font-size: 12.5px">${t('m.rndText', 'Universal Pokémon Randomizer ZX, right on the phone – the same game a computer builds from the same settings and seed.')}</p>
      ${rnd.presets.map((p) => html`<button key=${p.id} class=${`opt ${st.presetId === p.id ? 'on' : ''}`} onClick=${() => set({ presetId: p.id, values: withDefaults(p.values) })}>
        <span class="radio"></span><span class="grow"><b>${p.name}${p.id === 'soullink' ? html` <span class="rnd-badge">${t('new.recommended', 'recommended')}</span>` : ''}</b><small>${p.description}</small></span></button>`)}
      ${mine.map((p) => html`<div key=${p.id} class=${`opt ${st.presetId === p.id ? 'on' : ''}`} role="button" tabindex="0" onClick=${() => set({ presetId: p.id, values: withDefaults(p.values) })}>
        <span class="radio"></span><span class="grow"><b>${p.name}</b><small>${t('m.rndMine', 'My preset')}</small></span>
        <button class="btn-ghost" style="width:auto;padding:0 8px" aria-label=${t('m.rndDeletePreset', 'Delete preset')} onClick=${(e) => { e.stopPropagation(); saveMyPresets(mine.filter((x) => x.id !== p.id)); if (st.presetId === p.id) set({ presetId: 'custom' }); }}><${Icon} name="x" size=${14} /></button></div>`)}
      ${st.presetId === 'custom' && html`<div class="opt on"><span class="radio"></span><span class="grow"><b>${t('m.rndCustom', 'Your own settings')}</b><small>${t('m.rndCustomText', 'Changed below in the advanced settings')}</small></span>
        ${naming === null && html`<button class="btn-go small" onClick=${(e) => { e.stopPropagation(); setNaming(''); }}>${t('m.rndSavePreset', 'Save as preset')}</button>`}</div>
        ${naming !== null && html`<div class="row" style="gap: 8px">
          <input class="input grow" style="min-width:0" maxlength="40" placeholder=${t('m.rndPresetName', 'Name, e.g. “Monotype chaos”')} value=${naming} onInput=${(e) => setNaming(e.target.value)} autofocus />
          <button class="btn-go small" disabled=${!naming.trim()} onClick=${async () => {
            const id = `my-${Date.now().toString(36)}`;
            await saveMyPresets([...mine, { id, name: naming.trim().slice(0, 40), values: st.values, created: Date.now() }]);
            set({ presetId: id });
            setNaming(null);
          }}>${t('common.save', 'Save')}</button>
          <button class="btn-ghost" style="width:auto;padding:0 10px" onClick=${() => setNaming(null)}>${t('common.cancel', 'Cancel')}</button></div>`}`}
      ${!solo && (gen === 4 || gen === 5) && st.values.sensibleItemsOnlyForTrainerPokemon && fieldActive(OPTION_FIELDS.sensibleItemsOnlyForTrainerPokemon, st.values)
        && html`<div class="check bad"><${Icon} name="info" size=${16} /><span class="grow">${t('m.rndSensibleNote', '“Only sensible items” on a DS game: souldew on a computer picks other trainer items here (it depends on its Java version) – phones agree, a computer’s checksum won’t.')}</span></div>`}
      ${!solo && html`<div class="seg rnd-seg">
        <button class=${st.seedMode === 'separate' ? 'on' : ''} onClick=${() => set({ seedMode: 'separate' })}>${t('m.rndOwnWorld', 'Own world each')}</button>
        <button class=${st.seedMode === 'shared' ? 'on' : ''} onClick=${() => set({ seedMode: 'shared' })}>${count > 2 ? t('m.rndSameWorldAll', 'Same world for all') : t('m.rndSameWorld', 'Same world for both')}</button>
      </div>`}
      <button class="set-row rnd-disclose" onClick=${() => setOpen(open ? null : 'all')}><span class="grow"><b>${t('new.advanced', 'Advanced settings')}</b></span><${Icon} name=${open ? 'down' : 'next'} size=${18} color="var(--ink-3)" /></button>
      ${open && html`<div class="col" style="gap: 6px">
        ${rnd.groups.filter((g) => g.fields.some((f) => f.type !== 'head' && forGen(f, gen))).map((g) => html`<div key=${g.id} class="rnd-group">
          <button class="set-row rnd-disclose" onClick=${() => setOpen(open === g.id ? 'all' : g.id)}>
            <span class="grow"><b>${g.title}</b>${changedIn(g) > 0 && html`<small>${t('new.changedCount', '{n} changed', { n: changedIn(g) })}</small>`}</span>
            <${Icon} name=${open === g.id ? 'down' : 'next'} size=${18} color="var(--ink-3)" /></button>
          ${open === g.id && html`<div class="col rnd-body">${g.fields.filter((f) => forGen(f, gen)).map((f) => html`<${Field} key=${f.key} f=${f} gen=${gen} values=${st.values}
            onChange=${(v) => setValue(f.key, v)} />`)}</div>`}
        </div>`)}
        <div class="rnd-group">
          <button class="set-row rnd-disclose" onClick=${() => setOpen(open === 'tweaks' ? 'all' : 'tweaks')}><span class="grow"><b>${t('new.tweaks', 'Game tweaks')}</b></span><${Icon} name=${open === 'tweaks' ? 'down' : 'next'} size=${18} color="var(--ink-3)" /></button>
          ${open === 'tweaks' && html`<div class="col rnd-body">${Object.entries(rnd.tweaks).filter(([k]) => !info?.miscTweaks || info.miscTweaks.includes(k)).map(([k, label]) => {
            const has = (st.values['@miscTweaks'] || []).includes(k);
            return html`<button key=${k} class="set-row rnd-row" onClick=${() => {
              const s = new Set(st.values['@miscTweaks'] || []);
              if (has) s.delete(k);
              else s.add(k);
              setValue('@miscTweaks', [...s]);
            }}><span class="grow"><b>${label}</b></span><span class=${`toggle ${has ? 'on' : ''}`}></span></button>`;
          })}</div>`}
        </div>
        <div class="rnd-group">
          <button class="set-row rnd-disclose" onClick=${() => setOpen(open === 'seeds' ? 'all' : 'seeds')}><span class="grow"><b>${solo ? t('new.seed', 'Seed') : t('new.seeds', 'Seeds')}</b></span><${Icon} name=${open === 'seeds' ? 'down' : 'next'} size=${18} color="var(--ink-3)" /></button>
          ${open === 'seeds' && html`<div class="col rnd-body" style="gap: 8px">${seedSlots.map((s) => html`<div key=${s} class="row" style="gap: 8px">
            <span class="dim ellipsis" style="width: 72px; font-size: 12.5px">${solo ? t('new.seed', 'Seed') : st.seedMode === 'shared' ? (count > 2 ? t('new.everyone', 'Everyone') : t('new.both', 'Both')) : names[s] || s.toUpperCase()}</span>
            <input class="input mono grow" style="height: 40px; font-size: 13px; min-width: 0" inputmode="numeric" value=${st.seeds[s]} onInput=${(e) => set({ seeds: { ...st.seeds, [s]: e.target.value.replace(/[^\d-]/g, '').slice(0, 19) } })} />
            <button class="btn-ghost" style="height: 40px" onClick=${() => set({ seeds: { ...st.seeds, [s]: randomSeed() } })}>${t('new.reroll', 'Reroll')}</button></div>`)}</div>`}
        </div>
      </div>`}
    </div>`}
  </div>`;
}

/** The build's progress: UPR's phases, then the shell writing the new ROM. */
export function RandoProgress({ p, gen, label }) {
  const [now, setNow] = useState(Date.now());
  const [t0] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  const expect = (EXPECTED_S[gen] || 10) * 1000;
  const el = now - t0;
  // load + randomize take most of the time: an estimate from the generation, then the writing by bytes
  let frac = p?.phase === 'write' ? 0.85 + 0.12 * (p.total ? p.done / p.total : 0) : p?.phase === 'check' ? 0.97
    : p?.phase === 'export' ? 0.82 : Math.min(0.8, 0.8 * (1 - Math.exp(-el / (expect * 0.6))));
  frac = Math.max(0.02, Math.min(1, frac));
  const text = { load: t('m.rndLoad', 'Reading the game …'), randomize: t('m.rndRun', 'Randomizing …'), export: t('m.rndExport', 'Collecting types and encounters …'),
    write: t('m.rndWrite', 'Writing the new game …'), check: t('m.rndCheck', 'Checksum …') }[p?.phase] || t('m.rndLoad', 'Reading the game …');
  return html`<div class="rnd-progress" role="status">
    <div class="row" style="gap: 10px"><span class="spin" style="width: 18px; height: 18px"></span><b class="grow">${label ? `${label} · ` : ''}${text}</b><span class="mono dim">${Math.floor(el / 1000)} s</span></div>
    <div class="rnd-bar"><span style=${`width: ${(frac * 100).toFixed(1)}%`}></span></div>
    <small class="dim">${t('m.rndKeepOpen', 'Keep souldew open – this takes a few seconds (DS games up to half a minute).')}</small>
  </div>`;
}
