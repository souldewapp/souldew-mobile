// The live tracker: every 0.7 s it reads the running game's RAM with souldew's own readers (shared/live) – the team,
// the boxes, the battle, where the player is – and files it into the run's document with the desktop's run logic
// (web/lib/run.mjs applySnapshot): a catch lands in its area, a knocked-out Pokémon goes to the graveyard, badges move the
// level cap. A port of the desktop's play view loop (web/views/play.mjs, souldew 3.0), without the UI: catching demos
// are no battle of the player's (playerBattle), a 0 HP counts after two fresh readings (confirmFaints), a death is shown
// when the game shows it (lib/reveal.mjs DeathReveal – recorded at once all the same), every wild battle that ended
// without a catch waits for its own "got away?" question (lib/missed.mjs), and the first Poké Balls in the bag start the
// run's rules (rules.startAtBalls, shared/live/cheats.mjs readBalls).
import { findEntry, readLiveParty, readLiveBattle, playerBattle, withBattleHp, confirmFaints, inBattleFlag, LiveTables, expandedEntry } from '/shared/live/parse.mjs';
import { shiftEntry } from '/shared/live/romwram.mjs';
import { FeatureCheck, romFeatures } from '/shared/live/features.mjs';
import { readBalls } from '/shared/live/cheats.mjs';
import { gymCapsFamily } from '/shared/routes.mjs';
import { shinyThreshold } from '/shared/shiny.mjs';
import { applySnapshot, wipedSlot, failRun, runMode, missedQuestion, revealHeld, startRules, beforeBalls, HELD_PREFIX, areaForPlace, encounter, dupeOf, genOfRun } from './run.mjs';
import { DeathReveal, effectiveSpeed } from './reveal.mjs';
import { MissedTracker, openQuestions, queueQuestions, dropQuestion } from './missed.mjs';
import { readHere, nextHere, loadRomLocations, romSpeciesNow, romDataReady, romWramNow, romMaps3Now, romOwnNow, romDataNow, loadMaps, resetRomData } from './romctx.mjs';
import * as emu from './emu.mjs';

let TABLES = null;
export async function liveTables() {
  if (TABLES) return TABLES;
  const j = (f) => fetch(`/shared/data/${f}`).then((r) => r.json());
  const [charsetGen1, charsetGen2, charsetGen3, gen1Index, gen3Index, gen4, addresses] = await Promise.all(
    ['charset_gen1.json', 'charset_gen2.json', 'charset_gen3.json', 'gen1_index_to_dex.json', 'gen3_index_to_dex.json', 'gen4.json', 'addresses.json'].map(j));
  TABLES = { T: new LiveTables({ charsetGen1, charsetGen2, charsetGen3, gen1Index, gen3Index, gen4 }), addresses };
  return TABLES;
}

/** Can souldew read this game live? (the memory table has it) */
export async function liveSupported(rom) {
  const { addresses } = await liveTables();
  return !!findEntry(addresses, { platform: rom.system === 'gbc' ? 'gbc' : rom.system, code: rom.code, title: rom.title });
}

/**
 * Is a battle on? – the DS games' battle flag (addresses.json `inBattle`), read like the desktop's live reader does it
 * (shared/live/parse.mjs battleFlag), but only where that flag was checked in a running game (`verified`: Platinum,
 * HeartGold/SoulSilver, Pearl, Black/White, Black 2/White 2). true / false, or null when it can't be told (an
 * unchecked game, an unknown value). Another language of these games (`scanOnly`: the US address used for, e.g., a
 * German ROM) only counts once this session has seen both a battle value and an overworld value there.
 */
export function dsBattleFlag(entry, read, st) {
  const ib = entry?.inBattle;
  if (!ib?.addr || !ib.verified) return null;
  const b = read(parseInt(ib.addr, 16), 2);
  if (!b) return null;
  const v = b[0] | (b[1] << 8);
  const has = (list) => (list || []).some((h) => parseInt(h, 16) === v);
  const on = has(ib.inBattleValues);
  const offListed = !on && has(ib.notInBattleValues);
  if (on) st.seenOn = true;
  if (offListed) st.seenOff = true;
  if (entry.scanOnly && !(st.seenOn && st.seenOff)) return null;
  if (on) return true;
  if (offListed || ib.othersNotInBattle) return false;
  return null;
}


/**
 * Starts tracking. `ctx` = { rom, manifest, doc, rd, onUpdate(view) , onEvent(e) } – view: { status, party, battle, here,
 * features }, events: { type: 'catch'|'death'|'failed'|'missed', … }.
 */
export function startLive(ctx) {
  const { rom, manifest, doc, rd } = ctx;
  // the player on this phone: p1 in a solo run, the slot picked when joining a SoulLink
  const me = ctx.slot || 'p1';
  let whereKey = '';
  let stopped = false;
  let timer = null;
  let askTimer = null;
  const state = {};
  let view = { status: 'searching', party: [], boxes: null, battle: null, here: null, features: null, entry: null, demo: false, balls: false };
  const set = (patch) => {
    view = { ...view, ...patch };
    ctx.onUpdate?.(view);
  };
  const solo = runMode(manifest) === 'nuzlocke';
  const isRun = !!doc && runMode(manifest) !== 'together';
  const gen = () => genOfRun(manifest, rd);
  const revealer = new DeathReveal();
  const missedTr = new MissedTracker();
  let questions = []; // MissedTracker records still worth asking – the first open one is shown (play view)
  let lastRead = { boxes: false, party: 0 };
  let lastBalls = 0;
  const flagState = {};
  const speedNow = () => effectiveSpeed(emu.speed(), { paused: emu.paused(), reach: emu.stats().speed || null });
  const emit = (e) => ctx.onEvent?.(e);
  // what applySnapshot / revealHeld found: catches, deaths (shown now), the inbox, a failed run
  const report = (out) => {
    if (!out) return;
    for (const a of out.newCatches || []) emit({ type: 'catch', area: a });
    for (const a of out.deaths || []) emit({ type: 'death', area: a });
    if (out.inbox?.length) emit({ type: 'inbox', items: out.inbox });
    if (out.failed) emit({ type: 'failed', reason: out.failed });
  };
  // the held deaths the game no longer holds (`keep`: the ones it still does) are revealed now – recorded already
  const reveal = (keep = null) => {
    if (!isRun || !Object.keys(doc.scan(`${HELD_PREFIX}${me}:`)).length) return;
    const out = revealHeld(doc, manifest, me, { keep });
    report(out);
    if (wipedSlot(doc, [me], manifest) && !doc.get('run:status')) {
      failRun(doc, manifest, me, solo ? 'blackout' : undefined);
      emit({ type: 'failed', reason: 'blackout' });
    }
  };

  (async () => {
    const { T, addresses } = await liveTables();
    await loadMaps();
    if (stopped) return;
    const entry = findEntry(addresses, { platform: rom.system === 'gbc' ? 'gbc' : rom.system, code: rom.code, title: rom.title });
    if (!entry) return set({ status: 'unsupported' });
    set({ entry: entry.name, game: entry.id });
    loadRomLocations(rom.id);
    let wramEntry = null;
    let x3 = null;
    const scan3Entry = (en) => (x3?.from === en ? x3.entry : (x3 = { from: en, entry: expandedEntry(en, romMaps3Now(), romOwnNow()?.items?.names) }).entry);
    let expandedMisses = 0;
    let fc = null;
    let fcOwn = null;
    let seenKeys = null;
    const read = window.__emu.read;
    // (a run with another shiny rate: the readers call a Pokémon shiny by the run's odds)
    const shinyOdds = shinyThreshold(manifest?.shiny);

    const tick = async () => {
      if (stopped) return;
      try {
        if (emu.running() && !emu.paused()) await emu.syncRam();
        const sp = entry.gen === 3 ? romSpeciesNow() : null;
        if (!emu.running() || (entry.gen <= 3 && !romDataReady())) {
          // (GB and GBA games are read once the ROM's own data is known)
        } else if (sp?.engine === 'expanded' && !sp?.map) {
          set({ status: 'hack', here: null });
        } else if (window.__emu.ramInfo().base >= 0) {
          const wram = entry.gen <= 2 ? romWramNow() : null;
          if (wram && wramEntry?.from !== entry) wramEntry = { from: entry, entry: { ...shiftEntry(entry, wram), wram } };
          // an expanded GBA engine, or a decomp hack whose RAM moved: the team is searched for, the place read through
          // SaveBlock1
          const expanded = sp?.engine === 'expanded' || (entry.gen === 3 && !!romMaps3Now()?.moved);
          const ent = wram ? wramEntry.entry : expanded ? scan3Entry(entry) : entry;
          view.ent = ent; // (the cheats menu writes into the same entry the reader uses)
          // DS: the game's own battle flag (only where it was checked in a running game) – the play view shows both
          // screens while it's set
          if (entry.platform === 'nds') {
            const f = dsBattleFlag(ent, read, flagState);
            if (f !== view.dsBattle) set({ dsBattle: f });
          }
          const hereNow = readHere(ent, read, state);
          const here = nextHere(view.here, hereNow);
          const own = romOwnNow();
          const TT = (sp ? T.withSpecies(sp, own) : T).withRom(own).withShinyOdds(shinyOdds);
          let res = null;
          for (let i = 0; i < 3; i++) {
            res = readLiveParty(ent, read, TT, state);
            if (!res?.torn) break;
          }
          if (romDataReady() && (!fc || fcOwn !== romOwnNow())) {
            fcOwn = romOwnNow();
            const rdat = romDataNow();
            const curatedCaps = /^IP[KG]/.test(String(rom.code || '')) || (!!rdat?.vanilla && !!gymCapsFamily(rom.gameId));
            fc = new FeatureCheck(romFeatures(rdat, addresses, { curatedCaps }));
            fc.noteTypes(romFeatures(rdat, addresses).types);
          }
          if (expanded && !res?.party?.length && inBattleFlag(ent, read) && ++expandedMisses > 20) set({ status: 'hack' });
          if (res?.party) {
            expandedMisses = 0;
            const seen = readLiveBattle(ent, read, TT, state, res.party);
            // a catching demo (Wally's, the old man's, the Dude's, Lyra's, Juniper's …) is no battle of the player's: no
            // encounter, no missed encounter, no cause of death
            const fight = playerBattle(seen);
            // (a Pokémon at 0 HP counts once two reads in a row say so – in a battle only one that has been out in it)
            const party = confirmFaints(withBattleHp(res.party, fight, state), state, fight);
            // what the player has seen of it: a Pokémon whose fall the game is still showing keeps its HP for now
            const shown = revealer.see(party, { speed: speedNow(), gen: entry.gen, battle: fight });
            const keys = [...res.party, ...(res.boxes || [])].map((m) => m.key);
            if (!seenKeys) seenKeys = new Set(keys);
            const joined = [...res.party, ...(res.boxes || [])].filter((m) => !seenKeys.has(m.key));
            for (const m of joined) {
              seenKeys.add(m.key);
              if (!m.isEgg) missedTr.newMon(Date.now(), m.species || null); // (an egg is never a catch)
            }
            lastRead = { boxes: Array.isArray(res.boxes), party: res.party.length };
            // (every poll – a stray reading must not decide whether the battle was a wild one)
            const ended = isRun ? missedTr.see(fight, Date.now(), hereNow) : null;
            if (ended?.here && doc) {
              // its Pokémon stays with the place sign until the player moves on (the tracker's "Missed" fills it in)
              const where = doc.get(`where:${me}`, null);
              if (where && where.gen === ended.here.gen && where.id === ended.here.id) doc.set(`where:${me}`, { ...where, wild: { species: ended.foe.species, level: ended.foe.level ?? null, at: Date.now() } });
            }
            if (fc) {
              fc.noteParty(res.party);
              fc.noteLocation(hereNow);
              fc.noteBattle(seen);
              fc.noteCatch(joined.length);
              if (res.badges !== undefined && (own?.caps || /^IP[KG]/.test(String(rom.code || '')) || own?.vanilla)) fc.noteCap(0);
              const ch = fc.changed();
              if (ch.changed) set({ features: ch.status });
            }
            set({ status: 'live', party: shown.party, boxes: res.boxes || null, battle: shown.battle, here, badges: res.badges, demo: !!seen && !fight });
            // where you are and whom you fight (the desktop's "where:<slot>": partners see it, stream overlays show it)
            if (doc && here) {
              const f = fight?.enemy?.species ? { kind: fight.kind || 'wild', species: fight.enemy.species, level: fight.enemy.level ?? null } : null;
              const key = `${here.gen}:${here.id}:${f ? `${f.kind}:${f.species}:${f.level}` : ''}`;
              if (key !== whereKey) {
                whereKey = key;
                const was = doc.get(`where:${me}`, null);
                const keepWild = was?.wild && was.gen === here.gen && was.id === here.id ? { wild: was.wild } : {};
                doc.set(`where:${me}`, { gen: here.gen, id: here.id, name: here.name, at: Date.now(), ...keepWild, ...(f ? { fight: f } : {}) });
              }
            }
            ctx.onBattle?.(shown.battle, here);
            const romCaps = romDataReady() ? (own?.caps ? { caps: own.caps.caps, leaders: own.caps.leaders, final: own.caps.final } : null) : undefined;
            if (isRun && !doc.get('run:status')) {
              const snap = { source: 'live', party, boxes: res.boxes || null, game: entry.id, here: hereNow, ...(res.badges !== undefined ? { badges: res.badges } : {}), ...(romCaps !== undefined ? { romCaps } : {}) };
              const out = applySnapshot(doc, manifest, gen() || entry.gen, me, snap, { rd, battle: fight, held: shown.held });
              report(out);
              if (wipedSlot(doc, [me], manifest) && !doc.get('run:status')) failRun(doc, manifest, me, solo ? 'blackout' : undefined);
            } else if (isRun) reveal(shown.held); // (an ended run takes no snapshots: what is held is still revealed as it comes due)
            // the first Poké Balls in the bag start the run's rules for this player (outside battles: the bag is the
            // game's own then; every 3 s – a few bytes)
            const waiting = isRun && !doc.get('run:status') && beforeBalls(doc, manifest, me);
            if (waiting !== view.balls) set({ balls: waiting });
            if (waiting && !fight && Date.now() - lastBalls > 3000) {
              lastBalls = Date.now();
              const balls = readBalls(ent, read, state);
              if (balls > 0 && startRules(doc, manifest, me, 'bag', party.filter((m) => m?.key && m.maxHp > 0 && m.hp === 0).map((m) => m.key))) {
                set({ balls: false });
                emit({ type: 'rules-start' });
              }
            }
          } else {
            if (here !== view.here) set({ here });
            // no team in memory (a menu, the title screen after a reset): the held deaths still come when their time is up
            if (isRun) reveal(revealer.idle({ speed: speedNow() }));
          }
        }
      } catch (e) {
        console.warn('live tick', e);
      }
      if (!stopped) timer = setTimeout(tick, 700);
    };
    tick();
  })();

  // ---- "got away?" (a wild battle that ended without a catch: its area is spent – solo, or this player's encounter in a
  // SoulLink). Each ended battle waits for its question on its own clock; a question stays until it is answered, hidden
  // while a battle runs (lib/missed.mjs). One per area, the first encounter first.
  const askable = (q) => {
    if (!isRun || q.placeLost || doc.get('run:status')) return false; // (where the battle was isn't known: no guess)
    return missedQuestion(doc, manifest, rd, me, { foe: q.foe, wild: true, from: q.from, newMonAt: missedTr.caughtAt(q), boxes: lastRead.boxes, partySize: lastRead.party, here: q.here });
  };
  const areaOf = (q) => (q.here && isRun ? areaForPlace(doc, manifest, gen(), q.here) : null);
  // not asked because it's a dupe: said in passing where the place's first encounter is still open
  const dupeNote = (q) => {
    if (!isRun || doc.get('run:status') || missedTr.caughtAt(q) || !q.foe?.species || beforeBalls(doc, manifest, me)) return false;
    if (!dupeOf(doc, manifest, rd, q.foe.species, me)) return false;
    const at = areaOf(q);
    return !at || !encounter(doc, at, me);
  };
  let shownQ = null;
  const askTick = () => {
    const due = missedTr.due(Date.now());
    const add = due.filter(askable);
    const dupe = due.find((q) => !add.includes(q) && dupeNote(q));
    if (dupe) emit({ type: 'missed-dupe', species: dupe.foe.species });
    questions = queueQuestions(questions, add, { stillOpen: askable, areaOf });
    const first = missedTr.fighting ? null : openQuestions(questions, { caughtAt: (q) => missedTr.caughtAt(q), stillOpen: askable, areaOf })[0] || null;
    if (first !== shownQ) {
      shownQ = first;
      emit({ type: 'missed', q: first, species: first?.foe?.species ?? null, level: first?.foe?.level ?? null, here: first?.here || null });
    }
  };
  if (isRun) askTimer = setInterval(askTick, 1000);

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearInterval(askTimer);
      // the game closes: every death held for the game to show is shown now (recorded already)
      revealer.releaseAll();
      reveal(null);
      resetRomData();
    },
    /** A state was loaded or the game reset: what is held is shown now. */
    releaseHeld() {
      revealer.releaseAll();
      reveal(null);
    },
    /** The question `q` was answered ("No – doesn't count" or an area was marked): it goes, with the others of its area. */
    answered(q) {
      questions = dropQuestion(questions, q, { areaOf });
      shownQ = null;
      askTick();
    },
    view: () => view,
    /** What the cheats need: the entry the reader uses (a hack's moved RAM included) and its state (DS: the bag via the party). */
    mem: () => ({ entry: view.ent || null, state }),
  };
}
