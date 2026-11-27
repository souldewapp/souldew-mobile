// SoulLink on the phone: host a run (2–4 players) and invite with a 6-digit code, join somebody's run with their code,
// and the run's page – who is online and where, the linked pairs, the routes, the graveyard and the log. The same
// rooms, codes and run document as souldew desktop (lib/sync.mjs, lib/invitecode.mjs): a phone and computers play one
// SoulLink together.
import { html, useState, useEffect, useRef } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { useApp, useStore, useDoc, Sheet, Spr, toast, gameName, hpPct, hpColor, SYS_LABEL, loadDoc, ago } from '../lib/ui.mjs';
import { state, saveRuns, saveSettings, romById, runById } from '../lib/store.mjs';
import { gameById, speciesName } from '../lib/data.mjs';
import { slotsOf, players as getPlayers, progression, encounter, pairState, live, levelCap, feedList, feedText, causeText, runStats, DEFAULT_RULES, genOfRun } from '../lib/run.mjs';
import { defaultRunName } from '/shared/slots.mjs';
import { joinWithCode, normalizeCode, formatCode, inviteCodeSupported } from '../lib/invitecode.mjs';
import { newRunIdentity, importPack, checkPack, romForPack, meIn, useLink, onlineSlots, hostSession, endHostSession, connect, currentLink } from '../lib/soullink.mjs';
import { nativeChrome, useChrome } from '../lib/chrome.mjs';
import { useRunData } from '../lib/ui.mjs';
import { RandomizerSection, RandoProgress, useRando, useRomInfo, seedsOf } from './rando.mjs';
import { buildRandomized, registerRandomized, saveRunData } from '../lib/rando.mjs';
import { buildValues } from '/shared/randomizer-options.mjs';
import { seedFor } from '../lib/soullink.mjs';
import { SoulLinkRules, TypeHelpRule, RulesSheet, LivesRule, BallsRule, TogetherRules } from './rules.mjs';
import { RpsCards, RpsStart } from './rps.mjs';
import { artUrl } from '../lib/worldart.mjs';
import { usePartners } from '../lib/partners.mjs';
import { linkAvailable } from '../lib/link.mjs';
import { LinkButtons } from './linkui.mjs';
import { soulLinkDefaults } from '/shared/hostrules.mjs';
import { signRules } from '../lib/hostkey.mjs';

// the players' colours, as on the desktop board: P1 cross blue, P2 square pink, P3 triangle green, P4 circle red
export const SLOT_COLOR = { p1: 'var(--crs-ink)', p2: 'var(--sqr-ink)', p3: 'var(--ok-ink)', p4: 'var(--bad-ink)' };

// ---- host: a new SoulLink ------------------------------------------------------------------------------------------------------
export function HostForm({ rom, onDone }) {
  const { settings } = useStore();
  const { navigate } = useApp();
  const [me, setMe] = useState(settings.trainer || '');
  const [count, setCount] = useState(2);
  const [others, setOthers] = useState(['', '', '']);
  const [name, setName] = useState('');
  const [typeHelp, setTypeHelp] = useState(true);
  // the SoulLink options (the desktop sets them on the board; here also right away – changeable later in the run)
  const [slRules, setSlRules] = useState(() => soulLinkDefaults());
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rando, setRando] = useRando();
  const { info: rInfo } = useRomInfo(rom);
  const [building, setBuilding] = useState(null);
  const [err, setErr] = useState(null);
  const playerNames = () => {
    const p = { p1: { name: me.trim() || t('m.you', 'You') } };
    for (let i = 1; i < count; i++) p[`p${i + 1}`] = { name: others[i - 1].trim() || t('m.playerN', 'Player {n}', { n: i + 1 }) };
    return p;
  };
  const create = async () => {
    const id = newRunIdentity();
    const players = playerNames();
    const rules = { ...slRules, typeHelp };
    const manifest = {
      ...id, name: (name || defaultRunName(players, 'soullink')).trim(), mode: 'soullink', me: 'p1', romId: rom.id, createdAt: Date.now(), attempt: 1, players,
      game: { id: rom.gameId, system: rom.system, code: rom.code, title: rom.title },
      // what the others need to play the same game: the base ROM by its checksum (a hack: the patched result's)
      base: rom.baseId ? { crc: romById(rom.baseId)?.crc || null, name: romById(rom.baseId)?.name || '', gameId: rom.gameId } : { crc: rom.crc, name: rom.name, gameId: rom.gameId },
      patch: rom.baseId ? { name: rom.label || rom.name, sha1: null, resultCrc: rom.crc, hackId: rom.hackId || null } : null,
      randomizer: { enabled: false, values: {}, seeds: {} },
      rules,
    };
    if (rando.enabled && rInfo?.generation) {
      // every player's game, as the desktop's "build for all of us": this phone keeps its own, of the others only the
      // checksum goes into the invite (a computer that joins compares its build with it)
      setErr(null);
      const slots = Object.keys(players);
      const values = buildValues(rando.values, rInfo.generation);
      const seeds = seedsOf(rando, slots);
      const outputs = {};
      try {
        let mine = null;
        const distinct = [...new Set(slots.map((s) => seeds[s]))];
        for (const s of slots) {
          const same = slots.find((x) => x !== s && outputs[x] && seeds[x] === seeds[s]);
          if (same) {
            outputs[s] = { ...outputs[same] };
            continue;
          }
          const label = distinct.length > 1 ? players[s].name : null;
          setBuilding({ phase: 'load', label });
          const built = await buildRandomized({ rom, values, seed: seeds[s], outId: `rnd-${id.id}-${s}`, keep: s === 'p1', onProgress: (p) => setBuilding({ ...p, label }) });
          outputs[s] = { sha1: built.sha1, builtAt: new Date().toISOString() };
          if (s === 'p1') mine = built;
        }
        await registerRandomized(rom, mine, id.id);
        await saveRunData(id.id, 'p1', mine.data, mine.log);
        Object.assign(manifest, {
          romId: mine.romId,
          base: { ...manifest.base, romId: rom.id },
          randomizer: { enabled: true, tool: 'UPR ZX 4.6.1 + SoulLinkBridge', values, seeds: Object.fromEntries(slots.map((s) => [s, String(seeds[s])])), sharedSeed: rando.seedMode === 'shared', settingsString: mine.settingsString },
          outputs,
          warnings: mine.warnings,
        });
      } catch (e) {
        setBuilding(null);
        setErr(t('m.rndFailed', 'The randomizer stopped: {msg}', { msg: e.message }));
        return;
      }
    }
    if (me.trim() && me.trim() !== settings.trainer) saveSettings({ trainer: me.trim() });
    // the host's rules, signed with the run's new key (lib/hostkey.mjs): the invite carries both, and every 2.8.2+ app
    // takes the rules only from this phone – the doc gets them from the manifest when it opens (lib/hostrules.mjs initRules)
    manifest.host = 'p1';
    await signRules(manifest, rules, { mySlot: 'p1' });
    await saveRuns([...state.runs, manifest]);
    const doc = await loadDoc(manifest.id);
    doc.batch(Object.fromEntries(Object.entries(players).map(([s, p]) => [`player:${s}`, p])));
    onDone();
    navigate({ name: 'run', runId: manifest.id, invite: true });
  };
  if (building) return html`<${RandoProgress} p=${building} gen=${rInfo?.generation} label=${building.label} />`;
  return html`<div class="col" style="gap: 14px">
    <div class="field"><label>${t('m.trainer', 'Your name')}</label>
      <input class="input" value=${me} maxLength="16" placeholder=${t('m.trainerPh', 'e.g. Kim')} onInput=${(e) => setMe(e.target.value)} /></div>
    <div class="field"><label>${t('m.slPlayers', 'Players')}</label>
      <div class="seg">${[2, 3, 4].map((n) => html`<button key=${n} class=${count === n ? 'on' : ''} onClick=${() => setCount(n)}>${n}</button>`)}</div></div>
    ${Array.from({ length: count - 1 }, (_, i) => html`<div key=${i} class="field"><label>${t('m.slPlayerName', 'Player {n} (they can change it when joining)', { n: i + 2 })}</label>
      <input class="input" value=${others[i]} maxLength="16" placeholder=${t('m.playerN', 'Player {n}', { n: i + 2 })} onInput=${(e) => setOthers((o) => o.map((x, j) => (j === i ? e.target.value : x)))} /></div>`)}
    <div class="field"><label>${t('m.runName', 'Name of the run')}</label>
      <input class="input" value=${name} maxLength="40" placeholder=${defaultRunName(playerNames(), 'soullink')} onInput=${(e) => setName(e.target.value)} /></div>
    <div class="field"><label>${t('m.rules', 'Rules')}</label>
      <${TypeHelpRule} value=${typeHelp} onChange=${setTypeHelp} />
      <button type="button" class="set-row" aria-expanded=${rulesOpen} onClick=${() => setRulesOpen(!rulesOpen)}><span class="grow"><b>${t('m.slRulesOwn', 'Set the rules yourself')}</b><small>${t('m.slRulesHost', 'Type rule, dupes clause, missed encounters, shinies, level caps, cheats, lives, trades and battles – you’re the host: your rules count for everyone')}</small></span><${Icon} name=${rulesOpen ? 'down' : 'next'} size=${18} color="var(--ink-3)" /></button>
      ${rulesOpen && html`<${SoulLinkRules} value=${slRules} n=${count} onChange=${(patch) => setSlRules((v) => ({ ...v, ...patch }))} />
        <${LivesRule} value=${slRules.lives} pool=${slRules.livesPool} players=${count} onChange=${(patch) => setSlRules((v) => ({ ...v, ...patch }))} />
        <${BallsRule} value=${slRules.startAtBalls} players=${count} onChange=${(v) => setSlRules((r) => ({ ...r, startAtBalls: v }))} />
        <${TogetherRules} value=${slRules} game=${{ id: rom.gameId, system: rom.system, code: rom.code }} onChange=${(patch) => setSlRules((v) => ({ ...v, ...patch }))} />`}
    </div>
    <${RandomizerSection} rom=${rom} st=${rando} setSt=${setRando} solo=${false} count=${count} names=${Object.fromEntries(Object.entries(playerNames()).map(([s, p]) => [s, p.name]))} />
    <p class="prose" style="margin: 0">${t('m.slHostNote', 'The others need their own copy of {game}. Next you get a 6-digit code to invite them – from a phone or the souldew app on a computer.', { game: gameName(rom) })}</p>
    ${err && html`<div class="check bad"><${Icon} name="info" size=${16} /><span class="grow">${err}</span></div>`}
    <button class="btn-primary" onClick=${create}><${Icon} name="link" size=${18} />${rando.enabled && rInfo?.generation ? t('m.rndCreateLink', 'Randomize and create SoulLink') : t('m.slCreate', 'Create SoulLink')}</button>
  </div>`;
}

// ---- join with a code ----------------------------------------------------------------------------------------------------------
const PHASE_TEXT = () => ({
  deriving: t('m.codeDeriving', 'Checking the code …'), connecting: t('m.codeConnecting', 'Connecting …'), searching: t('m.codeSearching', 'Looking for the host …'),
  waiting: t('m.codeWaiting', 'Waiting for the host to let you in'), received: t('m.codeReceived', 'Invite received'),
});
const CODE_ERR = () => ({
  'no-host': t('code.err.noHost', 'Nobody answered this code. Check the digits – and that the host’s app shows it right now.'),
  offline: t('code.err.offline', 'No connection to the relays. Are you online?'),
  bad: t('code.err.bad', 'That didn’t work – wrong code?'),
  expired: t('code.err.expired', 'This code has expired. Ask for a new one.'),
  used: t('code.err.used', 'This code was already used. Ask for a new one.'),
  locked: t('code.err.locked', 'This code is locked (too many attempts). Ask for a new one.'),
  conflict: t('code.err.conflict', 'Somebody else used this code at the same time. Ask for a new one.'),
  declined: t('code.err.declined', 'The host declined.'),
  timeout: t('code.err.timeout', 'The host didn’t answer in time.'),
  'host-gone': t('code.err.hostGone', 'The host’s app was closed.'),
  unsupported: t('m.codeUnsupported', 'Invite codes need iOS 17 or newer.'),
  packTogether: t('m.packTogether', 'This is a “Play together” run – that’s souldew on the computer for now; the phone plays SoulLinks and Nuzlockes.'),
  packShiny: t('m.packShiny', 'This run uses another shiny rate – the phone can’t build such a game yet. Join it from souldew on a computer.'),
  packTms: t('m.packTms', 'This randomized run uses “TM compatibility follows the new TM moves” – the phone’s randomizer can’t build that yet. Join it from souldew on a computer.'),
});

export function JoinFlow({ onDone, presetCode = '' }) {
  const { settings, library } = useStore();
  const { navigate } = useApp();
  const [name, setName] = useState(settings.trainer || '');
  // (a friend's invite through the souldew account brings its own long code – views/account.mjs – and starts at once)
  const [code, setCode] = useState(presetCode);
  const [phase, setPhase] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [err, setErr] = useState(null);
  const [got, setGot] = useState(null); // { pack, seat }
  const [slot, setSlot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [building, setBuilding] = useState(null);
  const job = useRef(null);
  const seatRef = useRef(null);
  useEffect(() => () => job.current?.cancel(), []);
  useEffect(() => {
    if (presetCode) go();
  }, []);
  const go = () => {
    const c = normalizeCode(code);
    if (!c) return setErr(t('m.codeSix', 'The code has 6 digits.'));
    setErr(null);
    setConfirm(null);
    if (name.trim() && name.trim() !== settings.trainer) saveSettings({ trainer: name.trim() });
    const j = joinWithCode(c, { name: name.trim(), onState: (p, info) => {
      setPhase(p);
      if (p === 'waiting') setConfirm(info?.confirm || null);
      if (p === 'received') seatRef.current = info || null; // the host's seat hint ({ slot, taken })
    } });
    job.current = j;
    j.promise.then((pack) => {
      try {
        checkPack(pack);
      } catch (e) {
        throw ['packNewer', 'packTogether', 'packShiny', 'packTms'].includes(e.code) ? e : Object.assign(e, { code: 'bad' });
      }
      return pack;
    }).then((pack) => {
      setGot({ pack, seat: seatRef.current });
      setSlot(null);
    }).catch((e) => {
      if (e.code === 'cancelled') return;
      setPhase(null);
      setErr(e.code === 'packNewer' ? (e.minVersion ? t('m.packNewerV', 'This run needs a newer souldew ({v}) – update the app.', { v: e.minVersion }) : t('m.packNewer', 'This run needs a newer souldew – update the app.'))
        : CODE_ERR()[e.code] || e.message);
    });
  };
  if (got) {
    const p = got.pack;
    const slots = slotsOf(p);
    const fit = romForPack(p, library.roms);
    const mine = slot || got.seat?.slot || slots.find((s) => (p.players[s]?.name || '').toLowerCase() === name.trim().toLowerCase()) || slots.find((s) => s !== 'p1') || slots[0];
    const game = gameById(p.game?.id);
    const join = async () => {
      setBusy(true);
      setErr(null);
      try {
        let built = null;
        if (fit.randomize) {
          // the host's settings and this seat's seed → this phone's game, byte for byte what a computer builds
          const seed = seedFor(p.randomizer, mine);
          if (seed == null || !/^-?\d{1,19}$/.test(String(seed))) throw new Error(t('m.rndNoSeed', 'The invite has no seed for your seat.'));
          setBuilding({ phase: 'load' });
          built = await buildRandomized({ rom: fit.rom, values: p.randomizer.values || {}, seed, outId: `rnd-${p.id}-${mine}`, onProgress: setBuilding });
          await registerRandomized(fit.rom, built, p.id);
          await saveRunData(p.id, mine, built.data, built.log);
        }
        const m = await importPack(p, { slot: mine, name: name.trim(), rom: fit.rom, built });
        setBuilding(null);
        const out = m.outputs?.[mine];
        if (out?.expectedSha1 && !out.matchesFriend) toast(t('m.rndMismatch', 'Your game differs from the host’s (other base ROM or version?) – you can still play.'), { bad: true, ms: 6000 });
        else if (out?.matchesFriend) toast(t('m.rndMatch', 'Your game is byte for byte the host’s – ✔'), { ms: 4000 });
        toast(t('m.slJoined', 'You’re in – {run}', { run: m.name }));
        onDone();
        navigate({ name: 'run', runId: m.id });
      } catch (e) {
        setBuilding(null);
        setErr(e.code === 'runIsLocal' ? t('join.ownRun', 'You created this run on this computer – it’s already in your runs. The invite is for the other players.')
          : building !== null || fit.randomize ? t('m.rndFailed', 'The randomizer stopped: {msg}', { msg: e.message }) : e.message);
      }
      setBusy(false);
    };
    if (building) return html`<${RandoProgress} p=${building} gen=${game?.generation} />`;
    return html`<div class="col" style="gap: 14px">
      <div class="check"><${Icon} name="check" size=${16} color="var(--tri)" stroke=${2.4} /><span class="grow">${t('m.slInviteFrom', 'Invite from {name}: {run}', { name: p.players?.p1?.name || 'P1', run: p.name })}</span></div>
      ${fit.rom ? html`<div class="check"><${Icon} name="check" size=${16} color="var(--tri)" stroke=${2.4} /><span class="grow">${t('m.slRomFound', 'Your game: {name}', { name: gameName(fit.rom) })}</span><span class="mono">${fit.rom.crc}</span></div>`
        : html`<div class="check bad"><${Icon} name="info" size=${16} /><span class="grow">${fit.need === 'patch' ? t('m.slNeedPatch', 'Add the ROM hack {name} (checksum {crc}) to your library first – apply its patch there.', { name: fit.name || '', crc: fit.crc })
            : t('m.slNeedBase', 'Add your own copy of {game} (checksum {crc}) to the library first.', { game: game?.title || p.game?.title || fit.name || '?', crc: fit.crc })}</span></div>
          <button class="btn-secondary" onClick=${() => { onDone(); navigate({ name: 'library', pick: true }); }}><${Icon} name="plus" size=${18} />${t('m.addRom', 'Add ROM')}</button>`}
      ${fit.rom && fit.randomize && html`<div class="check"><${Icon} name="dice" size=${16} color="var(--tri)" /><span class="grow">${t('m.rndJoinNote', 'Randomized SoulLink – your phone builds your game from the host’s settings and your seed (a few seconds, DS up to half a minute).')}</span></div>`}
      ${slots.length > 1 && html`<div class="field"><label>${t('join.iAm', 'I am')}</label>
        <div class="seg">${slots.map((s) => html`<button key=${s} class=${mine === s ? 'on' : ''} onClick=${() => setSlot(s)}>${p.players?.[s]?.name || s.toUpperCase()}</button>`)}</div></div>`}
      ${err && html`<div class="check bad"><${Icon} name="info" size=${16} /><span class="grow">${err}</span></div>`}
      <button class="btn-primary" disabled=${!fit.rom || busy} onClick=${join}><${Icon} name="link" size=${18} />${fit.randomize ? t('m.rndJoin', 'Build my game and join') : t('m.slJoin', 'Join the SoulLink')}</button>
    </div>`;
  }
  const waiting = !!phase;
  return html`<div class="col" style="gap: 14px">
    <p class="prose" style="margin: 0">${presetCode ? t('m.accJoinText', 'A friend’s invite through your souldew account: souldew connects to their app, and they let you in with one tap – no code to read out.')
      : t('m.slJoinText', 'Somebody created a SoulLink – on a computer or a phone. Type the 6-digit code their app shows. They let you in, and the run comes to this phone.')}</p>
    <div class="field"><label>${t('m.trainer', 'Your name')}</label>
      <input class="input" value=${name} maxLength="16" placeholder=${t('m.trainerPh', 'e.g. Kim')} disabled=${waiting} onInput=${(e) => setName(e.target.value)} /></div>
    ${!presetCode && html`<div class="field"><label>${t('m.slCode', 'Invite code')}</label>
      <input class="input code-input" inputmode="numeric" autocomplete="one-time-code" maxLength="7" placeholder="123 456" value=${code} disabled=${waiting}
        onInput=${(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))} onKeyDown=${(e) => e.key === 'Enter' && go()} /></div>`}
    ${waiting && html`<div class="code-wait">
      <span class="spin"></span>
      <div class="col grow" style="gap: 2px"><b>${PHASE_TEXT()[phase] || ''}</b>
        ${confirm && html`<span>${t('code.confirmTellHost', 'Tell the host these 4 digits – they type them in to let you in:')}</span>`}</div>
      ${confirm && html`<span class="code-confirm">${confirm}</span>`}
    </div>`}
    ${err && html`<div class="check bad"><${Icon} name="info" size=${16} /><span class="grow">${err}</span></div>`}
    ${waiting ? html`<button class="btn-secondary" onClick=${() => { job.current?.cancel(); setPhase(null); }}>${t('m.cancel', 'Cancel')}</button>`
      : html`<button class="btn-primary" disabled=${!normalizeCode(code)} onClick=${go}><${Icon} name="link" size=${18} />${t('m.slJoinGo', 'Join')}</button>`}
  </div>`;
}

// ---- invite with a code (host side) ----------------------------------------------------------------------------------------------
export function InviteSheet({ manifest, doc, onClose }) {
  const [st, setSt] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [ok, setOk] = useState(true);
  useEffect(() => {
    let off = () => {};
    inviteCodeSupported().then((yes) => {
      setOk(yes);
      if (!yes) return;
      const s = hostSession(manifest, doc);
      setSt(s.state);
      s.subs.add(setSt);
      off = () => s.subs.delete(setSt);
    });
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      off();
      clearInterval(id);
    };
  }, [manifest.id]);
  const sess = () => hostSession(manifest, doc);
  const left = st ? Math.max(0, st.expiresAt - now) : 0;
  const mmss = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`;
  const phaseText = {
    starting: t('m.codeStarting', 'Making a code …'), waiting: t('m.codeHostWaiting', 'Waiting for someone to type it in'), sending: t('m.codeSending', 'Sending the run …'),
    done: st?.acked === false ? t('m.codeDoneNoAck', '{name} got the invite.', { name: st?.admitted || '' }) : t('m.codeDone', '{name} is in.', { name: st?.admitted || '' }),
    expired: t('code.err.expired', 'This code has expired. Ask for a new one.'), locked: t('code.err.locked', 'This code is locked (too many attempts). Ask for a new one.'),
    conflict: t('code.err.conflict', 'Somebody else used this code at the same time. Ask for a new one.'), cancelled: t('m.codeCancelled', 'Code cancelled'), error: st?.error || '',
  }[st?.phase] || '';
  const closed = ['done', 'expired', 'locked', 'conflict', 'cancelled', 'error'].includes(st?.phase);
  return html`<${Sheet} onClose=${onClose} title=${t('m.slInvite', 'Invite with a code')}>
    ${!ok ? html`<div class="check bad"><${Icon} name="info" size=${16} /><span class="grow">${t('m.codeUnsupported', 'Invite codes need iOS 17 or newer.')}</span></div>` : html`
    <div class="code-big" aria-label=${st?.code ? `${t('m.slCode', 'Invite code')} ${st.code.split('').join(' ')}` : ''}>${st?.code ? formatCode(st.code) : '––– –––'}</div>
    <p class="prose" style="margin: 0; text-align: center">${t('m.slInviteText', 'On the other phone or computer: SoulLink › Join with a code. One code lets one player in; it runs out in {t}.', { t: mmss })}</p>
    ${st?.phase === 'request' ? html`<${AllowRequest} req=${st.request} host=${sess().host} />`
    : html`<div class="code-wait">${!closed && html`<span class="spin"></span>`}<b class="grow">${phaseText}</b></div>`}
    ${closed ? html`<button class="btn-secondary" onClick=${() => { endHostSession(manifest.id); setSt(hostSession(manifest, doc).state); hostSession(manifest, doc).subs.add(setSt); }}>${t('m.codeNew', 'New code for the next player')}</button>`
      : html`<button class="btn-secondary" onClick=${() => { endHostSession(manifest.id); onClose(); }}>${t('m.codeStop', 'Stop inviting')}</button>`}`}
  <//>`;
}

/**
 * Somebody typed the code: as on the desktop (2.6.0), the host lets them in only with the 4 digits the joiner's app
 * shows – told by the joiner, typed here. Whoever sits in between can't produce them.
 */
function AllowRequest({ req, host }) {
  const [digits, setDigits] = useState('');
  useEffect(() => setDigits(''), [req?.rid]);
  const typed = digits.replace(/\D/g, '').slice(0, 4);
  const match = typed.length === 4 && typed === req.confirm;
  const who = req.name || t('code.someone', 'Someone');
  return html`<div class="col" style="gap: 10px">
    <div class="code-request"><div class="col grow" style="gap: 2px"><b>${t('code.wants', '{name} wants to join', { name: who })}</b>
      <span>${t('code.confirmAsk', 'Ask {name} for the 4 digits their souldew shows and type them here:', { name: who })}</span></div></div>
    <input class="input code-input confirm-input" inputmode="numeric" autocomplete="off" maxLength="4" placeholder="0000" value=${digits}
      onInput=${(e) => setDigits(e.target.value.replace(/\D/g, '').slice(0, 4))} onKeyDown=${(e) => e.key === 'Enter' && match && host.allow({ confirm: typed })} />
    ${typed.length === 4 && !match && html`<div class="check bad"><${Icon} name="info" size=${16} /><span class="grow">${t('code.confirmMismatch', 'These digits don’t match. Check them with {name} once more – if their souldew really shows these, somebody else is in between: decline.', { name: who })}</span></div>`}
    <div class="row"><button class="btn-secondary btn-danger" onClick=${() => host.decline()}>${t('m.decline', 'Decline')}</button>
      <button class="btn-primary" disabled=${!match} onClick=${() => host.allow({ confirm: typed })}><${Icon} name="check" size=${18} stroke=${2.4} />${t('m.allow', 'Let in')}</button></div>
  </div>`;
}

// ---- the run's page -------------------------------------------------------------------------------------------------------------------
/** A player's member for an area: the live party's (with HP) or the encounter as filed. */
function memberOf(doc, slot, key) {
  const e = encounter(doc, key, slot);
  if (!e) return null;
  const m = (live(doc, slot)?.party || []).find((x) => x.area === key);
  return { e, m, level: m?.level ?? e.level ?? null, hp: m?.hp, maxHp: m?.maxHp };
}

function MonCard({ x, slot, gen, dead, align }) {
  if (!x) return html`<div class=${`slmon empty ${align || ''}`}><span>${t('m.slNoEnc', 'no encounter yet')}</span></div>`;
  if (x.e.outcome === 'missed') return html`<div class=${`slmon empty ${align || ''}`}><span>${t('m.gotAway', 'got away')}</span></div>`;
  const p = x.maxHp ? hpPct(x.hp, x.maxHp) : null;
  return html`<div class=${`slmon ${dead ? 'dead' : ''} ${align || ''}`} style=${`--pc:${SLOT_COLOR[slot]}`}>
    <${Spr} species=${x.e.species} gen=${gen} size=${40} plain dead=${dead} />
    <div class="col grow" style="gap: 2px; min-width: 0">
      <span class="slmon-nick ellipsis">${x.e.nickname || speciesName(x.e.species)}</span>
      <span class="slmon-line ellipsis">${x.level ? html`<span class="lvl">Lv ${x.level}</span> ` : ''}${speciesName(x.e.species)}</span>
      <i class="slmon-hp"><i style=${p === null ? 'width:0' : `width:${p}%;background:${dead ? 'var(--edge-hi)' : hpColor(p)}`}></i></i>
    </div>
  </div>`;
}

export function SoulLinkView({ runId, invite }) {
  const { navigate, startRun } = useApp();
  const manifest = runById(runId);
  const doc = useDoc(runId);
  const rd = useRunData(manifest);
  const s = useLink(runId);
  const [tab, setTab] = useState('live');
  const [inviting, setInviting] = useState(!!invite);
  const [rulesSheet, setRulesSheet] = useState(false);
  const [rps, setRps] = useState(false);
  const rom = romById(manifest?.romId);
  const link = s ? currentLink() : null;
  const partners = usePartners(link);
  const me = meIn(manifest);
  useEffect(() => {
    if (manifest) connect(manifest);
  }, [runId]);
  useChrome({
    tab: 'runs', title: manifest?.name || '', back: true,
    actions: [
      ...(me === 'p1' ? [{ id: 'invite', sf: 'person.crop.circle.badge.plus', label: t('m.slInvite', 'Invite with a code'), run: () => setInviting(true) }] : []),
      { id: 'play', sf: 'gamecontroller.fill', label: t('m.play', 'Play'), prominent: true, run: () => rom && startRun(runId) },
    ],
  });
  useEffect(() => {
    const h = (e) => {
      e.preventDefault?.();
      navigate({ name: 'runs' });
    };
    window.addEventListener('sd-back', h);
    return () => window.removeEventListener('sd-back', h);
  }, []);
  if (!manifest) return null;
  const gen = genOfRun(manifest, rd);
  const slots = slotsOf(manifest);
  const names = doc ? getPlayers(doc, manifest) : manifest.players || {};
  const online = onlineSlots(manifest, s);
  const others = slots.filter((x) => x !== me);
  const areas = doc ? progression(doc, manifest).filter((a) => a.kind === 'area') : [];
  const pairs = doc ? areas.map((a) => ({ a, st: pairState(doc, a.key, manifest) })).filter((x) => x.st.state !== 'empty') : [];
  const team = pairs.filter((x) => x.st.state !== 'dead' && x.st.state !== 'failed' && (live(doc, me)?.party || []).some((m) => m.area === x.a.key));
  const shown = team.length ? team : pairs.filter((x) => x.st.state === 'linked' || x.st.state === 'waiting');
  const dead = pairs.filter((x) => x.st.state === 'dead');
  const stats = doc ? runStats(doc, manifest, me) : null;
  const waiting = pairs.filter((x) => x.st.state === 'waiting').length;
  const where = (slot) => doc?.get(`where:${slot}`, null);
  const capOf = (slot) => (doc ? levelCap(doc, manifest, slot).cap : null);
  const badgesOf = (slot) => (doc ? live(doc, slot)?.badges ?? 0 : 0);
  const linkText = !s ? t('m.slOffline', 'not connected') : s.p2p === 'connected' ? t('m.slDirect', 'connected directly') : s.relay === 'connected' ? t('m.slRelay', 'connected via relay') : t('m.slConnecting', 'connecting …');
  const tabs = [['live', t('m.tLive', 'Live')], ['routes', t('m.tRoutes', 'Routes')], ['grave', t('m.tGrave', 'Graveyard'), dead.length || ''], ['log', t('m.tLog', 'Log')]];
  return html`<div class=${`screen ${nativeChrome ? 'native' : ''}`}>
    ${!nativeChrome && html`<div class="topbar"><button class="icon-btn plain" onClick=${() => navigate({ name: 'runs' })}><${Icon} name="back" /></button><h1 class="h2 grow">${manifest.name}</h1>
      <button class="btn-go mid" onClick=${() => startRun(runId)}><${Icon} name="pad" />${t('m.play', 'Play')}</button></div>`}
    <div class="scroll" style="padding: 6px 14px 24px">
      <div class="col" style="gap: 12px">
        <div class="duo" style=${`--pc:${SLOT_COLOR[me]};--oc:${SLOT_COLOR[others[0]] || 'var(--sqr-ink)'}`}>
          <div class="col" style="gap: 2px; min-width: 0">
            <span class="duo-name ellipsis" style=${`color:${SLOT_COLOR[me]}`}>${names[me]?.name} <small>${t('m.youTag', '(you)')}</small></span>
            <span class="duo-sub">${t('m.badges', '{n} badges|{n} badges', { n: badgesOf(me), count: badgesOf(me) })}${capOf(me) ? ` · ${t('m.cap', 'Cap {n}', { n: capOf(me) })}` : ''}</span>
          </div>
          <div class="duo-stats">
            <div class="stat"><b class="c-ok">${stats?.alive ?? 0}</b><span>${t('m.alive', 'alive')}</span></div>
            <div class="stat"><b class="c-bad">${dead.length}</b><span>${t('m.dead', 'dead')}</span></div>
            <div class="stat"><b>${waiting}</b><span>${t('m.slWaiting', 'waiting')}</span></div>
          </div>
          <div class="col duo-others">${others.map((o) => html`<div key=${o} class="col" style="align-items: flex-end; gap: 1px; min-width: 0">
            <span class="duo-name ellipsis" style=${`color:${SLOT_COLOR[o]}`}>${names[o]?.name || o.toUpperCase()}</span>
            <span class="duo-sub">${online.has(o) ? html`<span class="c-ok">● ${t('m.slLive', 'live')}</span>` : t('m.slAway', 'offline')}${capOf(o) ? ` · ${t('m.cap', 'Cap {n}', { n: capOf(o) })}` : ''}</span>
          </div>`)}</div>
        </div>
        ${linkAvailable() && others.map((o) => html`<div key=${`lk-${o}`} class="linkpartner" style=${`--pc:${SLOT_COLOR[o]}`}>
          <span class="duo-name ellipsis" style=${`color:${SLOT_COLOR[o]}; font-size: 13px`}>${names[o]?.name || o.toUpperCase()}</span>
          <${LinkButtons} manifest=${manifest} doc=${doc} slot=${o} online=${online.has(o)} direct=${!!s?.partners?.[o]?.p2p} />
        </div>`)}
        ${others.filter((o) => online.has(o) && (where(o) || partners?.linkedOf(o))).map((o) => {
          const w = where(o) || {};
          // (a 3.0 partner's own status first: their battle with the HP as their game shows it – lib/partners.mjs)
          const b = partners?.battleOf(o);
          const f = b?.enemy ? { kind: b.kind, species: b.enemy.species, level: b.enemy.level } : w.fight;
          const hp = b?.enemy?.maxHp ? hpPct(b.enemy.hp, b.enemy.maxHp) : null;
          const lk = partners?.linkedOf(o);
          const lkWith = lk ? lk.seats.filter((x) => x !== o).map((x) => names[x]?.name || x.toUpperCase()).join(', ') : '';
          return html`<div key=${o} class=${`presence ${f ? 'fight' : ''}`} style=${`--pc:${SLOT_COLOR[o]}`}>
            <span class="presence-dot"></span>
            <div class="col grow" style="min-width: 0">
              <b class="ellipsis">${lk ? (lk.kind === 'battle' ? t('linkplay.inBattleWith', 'In a link battle with {name}', { name: lkWith }) : t('linkplay.inLinkWith', 'In a link with {name}', { name: lkWith })) + ` · ${names[o]?.name}`
                : f ? (f.kind === 'trainer' ? t('m.slFightsTrainer', '{name} is in a trainer battle', { name: names[o]?.name }) : t('m.slFightsWild', '{name} fights a wild {mon}', { name: names[o]?.name, mon: speciesName(f.species) })) : t('m.slIsAt', '{name} is in {place}', { name: names[o]?.name, place: w.name })}</b>
              <span class="ellipsis">${f ? `${w.name || ''}${f.level ? `${w.name ? ' · ' : ''}Lv ${f.level}` : ''}` : w.at ? ago(w.at) : ''}</span>
              ${hp !== null && !lk && html`<i class="slmon-hp" style="margin-top: 4px"><i style=${`width:${hp}%;background:${hpColor(hp)}`}></i></i>`}
            </div>
          </div>`;
        })}
        <div class="linkline"><span class=${`ledot ${s?.p2p === 'connected' || s?.relay === 'connected' ? 'on' : ''}`}></span>${linkText}${online.size ? ` · ${t('m.slOnlineN', '{n} online', { n: online.size })}` : ''}
          ${doc && html`<button class="linkbtn" style=${me === 'p1' ? '' : 'margin-left: auto'} onClick=${() => setRulesSheet(true)}>${t('board.rules', 'Rules')}</button>`}
          ${me === 'p1' && html`<button class="linkbtn" onClick=${() => setInviting(true)}>${t('m.slInviteShort', 'Invite')}</button>`}</div>
        ${partners && others.some((o) => online.has(o)) && html`<button class="btn-secondary rps-open" data-rps-open onClick=${() => setRps(true)}><img src=${artUrl('scissors', '#ebe6da', 2)} alt="" />${t('world.rps', 'Rock-paper-scissors')}</button>`}
        <div class="seg" role="tablist">${tabs.map(([k, l, b]) => html`<button key=${k} role="tab" aria-selected=${tab === k} class=${tab === k ? 'on' : ''} onClick=${() => setTab(k)}>${l}${b ? html`<span class="bdg">${b}</span>` : ''}</button>`)}</div>

        ${tab === 'live' && html`<div class="col" style="gap: 8px">
          <div class="row" style="justify-content: space-between; padding: 0 2px">
            <span class="pixel" style=${`color:${SLOT_COLOR[me]}`}>${names[me]?.name}</span>
            ${others.length === 1 && html`<span class="pixel" style=${`color:${SLOT_COLOR[others[0]]}`}>${names[others[0]]?.name}</span>`}
          </div>
          ${shown.length ? shown.map(({ a, st }) => html`<div key=${a.key} class=${`pairrow n${others.length}`}>
            <${MonCard} x=${memberOf(doc, me, a.key)} slot=${me} gen=${gen} />
            <div class=${`pairlink ${st.state}`}><svg viewBox="0 0 60 12" preserveAspectRatio="none" aria-hidden="true"><path d="M0 8 C 15 2, 25 2, 30 6 S 45 10, 60 4" /></svg><span class="ellipsis">${a.name}</span></div>
            ${others.length === 1 ? html`<${MonCard} x=${memberOf(doc, others[0], a.key)} slot=${others[0]} gen=${gen} align="right" />`
              : html`<div class="col" style="gap: 4px">${others.map((o) => html`<${MonCard} key=${o} x=${memberOf(doc, o, a.key)} slot=${o} gen=${gen} align="right" />`)}</div>`}
          </div>`) : html`<p class="note">${t('m.slNoPairs', 'Your linked pairs show up here once you and your partner catch on the same route.')}</p>`}
        </div>`}

        ${tab === 'routes' && html`<div class="col" style="gap: 6px">${pairs.length ? pairs.map(({ a, st }) => html`<div key=${a.key} class="route">
          <div class="grow col" style="line-height: 1.3; min-width: 0">
            <span class="p ellipsis">${a.name}</span>
            <span class="m ellipsis">${slots.map((x) => {
              const e = encounter(doc, a.key, x);
              return `${names[x]?.name}: ${e?.species ? speciesName(e.species) : e?.outcome === 'missed' ? t('m.gotAway', 'got away') : '–'}`;
            }).join(' · ')}</span>
          </div>
          <span class=${`state ${{ linked: 'team', waiting: 'open', dead: 'dead', failed: 'missed' }[st.state] || 'missed'}`}>${{ linked: t('m.slLinked', 'LINKED'), waiting: t('m.slWaitingTag', 'WAITING'), dead: t('m.st.dead', 'DEAD'), failed: t('m.st.missed', 'MISSED') }[st.state]}</span>
        </div>`) : html`<p class="note">${t('m.noRoutes', 'Areas appear here as you catch or miss Pokémon – each route counts once.')}</p>`}</div>`}

        ${tab === 'grave' && html`<div class="col" style="gap: 12px">${dead.length ? dead.map(({ a, st }) => html`<div key=${a.key} class="col" style="gap: 5px">
          <div class=${`pairrow n${others.length} dead`}>
            <${MonCard} x=${memberOf(doc, me, a.key)} slot=${me} gen=${gen} dead />
            <div class="pairlink dead"><svg viewBox="0 0 60 12" preserveAspectRatio="none" aria-hidden="true"><path d="M0 8 C 15 2, 25 2, 30 6 S 45 10, 60 4" /></svg><span class="ellipsis">${a.name}</span></div>
            <div class="col" style="gap: 4px">${others.map((o) => html`<${MonCard} key=${o} x=${memberOf(doc, o, a.key)} slot=${o} gen=${gen} dead align="right" />`)}</div>
          </div>
          ${st.pair?.cause && html`<span class="grave-cause"><${Icon} name="skull" size=${13} />${causeText(doc, manifest, st.pair.cause)}</span>`}
        </div>`) : html`<p class="note">${t('m.noDead', 'Nobody has fallen yet.')}</p>`}</div>`}

        ${tab === 'log' && html`<div class="col" style="gap: 6px">${doc && feedList(doc, 60).map((f, i) => html`<div key=${i} class="logline"><span>${feedText(doc, manifest, f)}</span><small>${ago(f.at)}</small></div>`)}</div>`}
      </div>
    </div>
    ${inviting && doc && html`<${InviteSheet} manifest=${manifest} doc=${doc} onClose=${() => setInviting(false)} />`}
    ${rulesSheet && doc && html`<${RulesSheet} doc=${doc} manifest=${manifest} onClose=${() => setRulesSheet(false)} />`}
    ${rps && doc && html`<${Sheet} onClose=${() => setRps(false)} title=${t('world.rps', 'Rock-paper-scissors')}><${RpsStart} link=${link} doc=${doc} manifest=${manifest} me=${me} online=${online} onClose=${() => setRps(false)} /><//>`}
    ${link && doc && html`<${RpsCards} link=${link} doc=${doc} manifest=${manifest} />`}
  </div>`;
}
