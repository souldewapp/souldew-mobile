// The play view: the game (drawn natively under this page, in the "holes" the backdrop leaves), the buttons, the
// live status line, the team strip and – pulled up – the tracker. GB/GBC and GBA in portrait (with the battle panel
// while a battle runs), DS in portrait (touch screen below) and landscape (screens side by side).
import { html, useState, useEffect, useRef, useLayoutEffect, useCallback, useMemo } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { Icon, Kebab } from '../lib/icons.mjs';
import { useApp, useStore, useDoc, useRunData, Spr, Sheet, Dialog, toast, haptic, hpPct, hpColorLcd, gameName, ago } from '../lib/ui.mjs';
import { romById, runById, saveSettings, state as store } from '../lib/store.mjs';
import { on, call, platform } from '../lib/native.mjs';
import * as emu from '../lib/emu.mjs';
import { startLive } from '../lib/live.mjs';
import { speciesName } from '../lib/data.mjs';
import { players as getPlayers, lives, livesFor, levelCap, live, encounter, pairState, areaForPlace, areaName, markMissed, locationChoices, openAreas, causeText, genOfRun, runMode } from '../lib/run.mjs';
import { usePad, Dpad, Face } from './controls.mjs';
import { gameLayout, dsScreens, floatsPortrait, PIC } from './layout.mjs';
import { BattlePanel } from './battle.mjs';
import { useChrome } from '../lib/chrome.mjs';
import { meIn, currentLink, isSoulLink } from '../lib/soullink.mjs';
import { linkAvailable, linkingText, sessionsFor } from '../lib/link.mjs';
import { useLinkSession, LinkCard, LinkCapsule, LinkButtons, linkAllowed, reasonText } from './linkui.mjs';
import { startWorld, stopWorld, worldEnabled, leadOf } from '../lib/world.mjs';
import { linkUnavailable } from '/shared/link.mjs';
import { partnersFor } from '../lib/partners.mjs';
import { RpsCards } from './rps.mjs';
import { watchRun, syncTrophies, mySlotIn } from '../lib/trophies.mjs';
import { Tracker } from './tracker.mjs';
import { RulesSheet } from './rules.mjs';
import { GameLaunch, launchWanted } from './looks.mjs'; // (souldew+ / Supporter: the 3D launch over the game's start)
import { CheatSheet, gameCheats } from './cheats.mjs';

const MORPH = 0.32; // seconds: the DS screens gliding between focus and both screens
let testView = null; // (tests only: what the layout audit lays over the live view)

// ---- the backdrop: the page's background with holes where the native game view shows through -----------------------------
function rr(x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
}
/**
 * Measures the screens and bezels under `root`, paints the backdrop and tells the shell where to draw the game. When
 * `animKey` changes (DS: focus ⇄ both screens, a swap) the shell glides the screens to their new places: meanwhile the
 * backdrop steps aside (the game view's own background is the page's colour) and comes back with the new holes.
 */
function useStage(root, deps, { src, animKey = '', epoch = '' }) {
  const lastKey = useRef(null);
  const morphTimer = useRef(null);
  const sent = useRef('');
  const paint = useCallback(() => {
    const el = root.current;
    if (!el) return;
    const svg = el.querySelector('[data-backdrop]');
    const W = window.innerWidth;
    const H = window.innerHeight;
    const rect = (n) => {
      const r = n.getBoundingClientRect();
      const cs = getComputedStyle(n);
      return { x: r.left, y: r.top, w: r.width, h: r.height, r: parseFloat(cs.borderTopLeftRadius) || 0 };
    };
    const bezels = [...el.querySelectorAll('[data-bezel]')].map(rect);
    const screens = [...el.querySelectorAll('[data-screen]')].map((n) => ({ ...rect(n), which: n.dataset.screen }));
    // (only between two DS portrait layouts – not into the tracker, landscape or out of them)
    const anim = lastKey.current && animKey && lastKey.current !== animKey ? MORPH : 0;
    lastKey.current = animKey;
    if (svg) {
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.setAttribute('width', W);
      svg.setAttribute('height', H);
      // screens inside a bezel are cut out of the bezel; screens outside any bezel straight out of the background
      const inside = (s) => bezels.some((b) => s.x >= b.x - 1 && s.y >= b.y - 1 && s.x + s.w <= b.x + b.w + 1 && s.y + s.h <= b.y + b.h + 1);
      const outer = `M0 0H${W}V${H}H0Z ${bezels.map((b) => rr(b.x, b.y, b.w, b.h, b.r)).join(' ')} ${screens.filter((s) => !inside(s)).map((s) => rr(s.x, s.y, s.w, s.h, s.r)).join(' ')}`;
      const bz = `${bezels.map((b) => rr(b.x, b.y, b.w, b.h, b.r)).join(' ')} ${screens.filter(inside).map((s) => rr(s.x, s.y, s.w, s.h, s.r)).join(' ')}`;
      const paths = `<path fill-rule="evenodd" fill="#1b1a1f" d="${outer}"/><path fill-rule="evenodd" fill="#2a2931" d="${bz}"/>`;
      if (svg.dataset.k !== paths) {
        svg.dataset.k = paths;
        svg.innerHTML = paths;
      }
      if (anim) {
        el.classList.add('morphing');
        clearTimeout(morphTimer.current);
        morphTimer.current = setTimeout(() => el.classList.remove('morphing'), anim * 1000 + 40);
      }
    }
    // (only when something changed: the page repaints this on every resize, menu or tracker tab – each a bridge call
    // and a Core Animation transaction in the shell)
    const list = screens.map((s) => ({ src: src(s.which), dst: [s.x, s.y, s.w, s.h], r: s.r })).filter((s) => s.src);
    const key = JSON.stringify([epoch, list]);
    if (key !== sent.current || anim) {
      sent.current = key;
      emu.layout(list, anim ? { anim } : {});
    }
  }, [...deps, animKey]);
  useLayoutEffect(() => {
    paint();
    const ro = new ResizeObserver(() => paint());
    if (root.current) ro.observe(root.current);
    window.addEventListener('resize', paint);
    const id = setTimeout(paint, 300); // (after fonts / animations settle)
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', paint);
      clearTimeout(id);
    };
  }, [paint]);
  useEffect(() => () => clearTimeout(morphTimer.current), []);
  return paint;
}

function useViewport() {
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const f = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', f);
    return () => window.removeEventListener('resize', f);
  }, []);
  return vp;
}
/** The safe-area insets in CSS pixels (the shell sets --sat … on iOS/Android; env() otherwise). */
function insets() {
  const p = document.createElement('div');
  p.style.cssText = 'position:fixed;visibility:hidden;padding:var(--sat) var(--sar) var(--sab) var(--sal)';
  document.body.appendChild(p);
  const cs = getComputedStyle(p);
  const r = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
  p.remove();
  return r;
}

// ---- controllers (Gamepad API: Bluetooth pads hide the touch buttons) --------------------------------------------------------
function useGamepad(onHot) {
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    let held = {};
    let timer = null;
    let fast = false;
    // Polled 60× a second only while a controller is there – without one, once a second (and on the connect event):
    // a 16 ms timer kept the page's process awake all game long for nothing (power)
    const poll = () => {
      const pads = (navigator.getGamepads?.() || []).filter(Boolean);
      const pad = pads[0];
      setConnected((c) => (c === !!pad ? c : !!pad));
      if (!!pad !== fast) schedule(!!pad);
      if (!pad) return;
      const B = (i) => !!pad.buttons[i]?.pressed;
      let m = 0;
      const set = (name, on) => on && (m |= 1 << emu.BIT[name]);
      // standard mapping, Nintendo positions: the right face button is A
      set('a', B(1)); set('b', B(0)); set('x', B(3)); set('y', B(2)); set('l', B(4)); set('r', B(5));
      set('select', B(8)); set('start', B(9));
      set('up', B(12) || pad.axes[1] < -0.5); set('down', B(13) || pad.axes[1] > 0.5); set('left', B(14) || pad.axes[0] < -0.5); set('right', B(15) || pad.axes[0] > 0.5);
      emu.setPad(m);
      for (const [i, action] of [[7, 'turbo'], [6, 'menu']]) {
        if (B(i) && !held[i]) onHot(action);
        held[i] = B(i);
      }
    };
    function schedule(on) {
      fast = on;
      clearInterval(timer);
      timer = setInterval(poll, on ? 16 : 1000);
      if (!on) emu.setPad(0);
    }
    const onConnect = () => poll();
    window.addEventListener('gamepadconnected', onConnect);
    window.addEventListener('gamepaddisconnected', onConnect);
    schedule(false);
    poll();
    return () => {
      clearInterval(timer);
      window.removeEventListener('gamepadconnected', onConnect);
      window.removeEventListener('gamepaddisconnected', onConnect);
    };
  }, []);
  return connected;
}

// ---- the view -----------------------------------------------------------------------------------------------------------------
// Immersive: no bar above the game. The picture takes the whole width under the Dynamic Island; beside the island
// (where the status bar was) float two small buttons – fast-forward and the menu, which holds everything the bar had
// (where you are, the cap, the team and tracker, save states, rules, screens, leaving). Where you are and what happened
// (a catch, a death) drop out of the island as a short toast.
export function PlayView({ runId }) {
  const { navigate } = useApp();
  const { settings } = useStore();
  const manifest = runById(runId);
  const me = meIn(manifest);
  const rom = romById(manifest?.romId);
  const doc = useDoc(runId);
  const rd = useRunData(manifest);
  const sys = rom?.system || 'gba';
  const isDS = sys === 'nds';
  const gen = genOfRun(manifest, rd);
  // a trade or battle over the link (lib/link.mjs): its card takes the team's place, its capsule the toasts'
  const lsess = useLinkSession(runId);
  const linkRunning = lsess?.state.phase === 'running' && emu.linked();
  const linkBusy = (!!lsess && lsess.state.phase !== 'idle') || !!linkingText();
  // Shared World (lib/world.mjs): partners walking in this game – a SoulLink with somebody to see, never in a link
  const [worldPic, setWorldPic] = useState(false);
  const swRef = useRef(null);
  const [phase, setPhase] = useState('boot'); // boot | running | error
  const [err, setErr] = useState(null);
  const [view, setView] = useState({ status: 'searching', party: [], battle: null, here: null });
  const [note, setNote] = useState(null); // the toast under the island
  const [noteOut, setNoteOut] = useState(false);
  const [menu, setMenu] = useState(null); // null | 'main' | 'save' | 'load' | 'rules'
  const [tracker, setTracker] = useState(false);
  const [tTab, setTTab] = useState('live');
  const [land, setLand] = useState(false);
  const [swap, setSwap] = useState(false);
  const [dsFight, setDsFight] = useState(false); // DS: a battle runs (the game's flag) – both screens
  const [speed, setSpeed] = useState(1);
  const [missed, setMissed] = useState(null);
  const [launching, setLaunching] = useState(() => launchWanted());
  const [lookAsk, setLookAsk] = useState(null); // { was, res } – a Game Boy game left in the other Game Boy look (below)
  const root = useRef(null);
  const pad = useRef(null);
  const vp = useViewport();
  // (the shell's safe areas: they change after the view is up – entering the game hides the status bar, which on a
  // phone without a notch takes the top inset from 20 to 0 – and the layout must follow them, not the first reading)
  const [insTick, setInsTick] = useState(0);
  useEffect(() => {
    const f = () => setInsTick((x) => x + 1);
    window.addEventListener('sd-insets', f);
    return () => window.removeEventListener('sd-insets', f);
  }, []);
  const ins = useMemo(insets, [vp.w, vp.h, insTick]);
  const liveRef = useRef(null);
  const viewSig = useRef('');
  const trackerOpen = useRef(false);
  trackerOpen.current = tracker;
  const flagWorks = useRef(false);
  useChrome({ hidden: true, immersive: true });
  const notify = (n) => setNote({ ...n, at: Date.now(), ms: n.sticky ? 0 : n.ms || 6000 });
  // (tests only: the layout audit shows a toast or a battle without waiting for the game – tests/driver.js audit)
  if (window.__SDT) window.__sdPlayTest = { notify, setView: (p) => { testView = p && { ...testView, ...p }; setView((v) => ({ ...v, ...p })); } };
  // a "got away?" question answered (or put away): it goes, with the others waiting for its area (lib/missed.mjs)
  const closeMissed = () => {
    const q = missed?.q;
    setMissed(null);
    if (q) liveRef.current?.live?.answered(q);
  };

  // ---- start / stop the game ----
  useEffect(() => {
    if (!rom || !manifest) return undefined;
    let stopped = false;
    document.documentElement.classList.add('playing');
    const key = `run-${manifest.id}`;
    (async () => {
      try {
        // pick up exactly where the game was left (the automatic save state), else from the battery save
        const states = await emu.listStates(key).catch(() => []);
        const auto = states?.find((s) => s.slot === 'auto');
        // iOS plays the Game Boy on SameBoy, and its states only load into the Game Boy model that made them: a Red,
        // Blue or Yellow left with the other Game Boy look asks – go on where it was left (in that look, this time),
        // or the new look from the last in-game save (what happened since is gone then)
        let look = settings.gbLook === 'gbc' ? 'gbc' : 'dmg';
        const was = sys === 'gb' && auto ? { 'sameboy-dmg-native': 'dmg', 'sameboy-native': 'gbc' }[auto.core] : null;
        if (was && was !== look) {
          const keep = await new Promise((res) => setLookAsk({ was, res }));
          setLookAsk(null);
          if (stopped) return;
          if (keep) look = was;
        }
        await emu.start({ romId: rom.id, system: sys, key, paused: true, gbLook: look });
        call('emu.audio', { on: settings.sound !== false, volume: settings.volume ?? 0.8 }).catch(() => {});
        call('emu.turboAudio', { mode: settings.turboAudio || 'music' }).catch(() => {});
        if (auto) await emu.loadState('auto').catch(() => {});
        if (stopped) return;
        emu.resume();
        setPhase('running');
      } catch (e) {
        if (!stopped) {
          setErr(e.message);
          setPhase('error');
        }
      }
    })();
    const auto = setInterval(() => !emu.paused() && emu.saveState('auto').catch(() => {}), 120000);
    const offLife = on('lifecycle', async ({ state }) => {
      if (state === 'background') {
        liveRef.current.wasPaused = emu.paused();
        emu.pause();
        await emu.flushSave();
        await emu.saveState('auto').catch(() => {});
      } else if (state === 'foreground' && liveRef.current && !liveRef.current.wasPaused) emu.resume();
    });
    liveRef.current = { wasPaused: false };
    return () => {
      stopped = true;
      clearInterval(auto);
      offLife();
      document.documentElement.classList.remove('playing');
      (async () => {
        if (emu.running()) {
          emu.pause();
          await emu.flushSave();
          await emu.saveState('auto').catch(() => {});
          await emu.stop();
        }
      })();
      call('app.orientation', { mode: 'portrait' }).catch(() => {});
    };
  }, [rom?.id]);

  // ---- Shared World ----
  // (iOS: the shell's per-frame bytes and picture pull – Android hasn't got them yet)
  const worldLink = platform === 'ios' && isSoulLink(manifest) ? currentLink() : null;
  useEffect(() => {
    if (phase !== 'running' || !worldLink || linkRunning || !rom) return undefined;
    const sw = startWorld({
      system: sys, romId: rom.id, link: worldLink, me, onPicture: setWorldPic,
      onAction: async (kind, slot) => {
        if (kind !== 'trade' && kind !== 'battle') return;
        try {
          await sessionsFor(manifest.id)?.invite(kind, [slot]);
        } catch (e) {
          toast(reasonText(e.code, getPlayers(doc, manifest)[slot]?.name || slot), { bad: true, ms: 5000 });
        }
      },
    });
    swRef.current = sw;
    window.__slWorld = sw; // (tests)
    return () => {
      stopWorld(sw);
      if (swRef.current === sw) swRef.current = null;
      setWorldPic(false);
    };
  }, [phase, worldLink, linkRunning, rom?.id]);
  useEffect(() => {
    const sw = swRef.current;
    if (!sw || !doc) return;
    const names = getPlayers(doc, manifest);
    const css = getComputedStyle(document.documentElement);
    const color = { p1: '--crs-ink', p2: '--sqr-ink', p3: '--ok-ink', p4: '--bad-ink' };
    const players = {};
    const actions = {};
    const st = worldLink?.status || {};
    const idle = !lsess || ['idle', 'ended'].includes(lsess.state.phase);
    for (const s of Object.keys(names)) players[s] = { name: names[s]?.name || s.toUpperCase(), color: css.getPropertyValue(color[s] || '--ink').trim() || '#ebe6da' };
    for (const s of Object.keys(names).filter((x) => x !== me)) {
      const direct = !!st.partners?.[s]?.p2p;
      const away = lsess?.linkedElsewhere?.(s);
      const can = linkAvailable() && !linkUnavailable(manifest?.game) && idle && !away && direct;
      const why = !linkAvailable() || linkUnavailable(manifest?.game) ? t('linkplay.system', 'Linking isn’t available for this game yet.')
        : !idle ? t('world.linkBusy', 'A link is already running.') : away ? t('linkplay.inLinkWith', 'In a link with {name}', { name: away.seats.filter((x) => x !== s).map((x) => names[x]?.name || x).join(', ') })
          : !direct ? t('linkplay.needConnection', 'No connection to {name} yet', { name: players[s].name }) : '';
      actions[s] = { trade: can && linkAllowed(doc, manifest, 'trade'), battle: can && linkAllowed(doc, manifest, 'battle'), why };
    }
    const team = (view.party?.length ? view.party : live(doc, me)?.party || []).filter((m) => !m.isEgg && !m.egg);
    sw.update({ players, actions, enabled: worldEnabled(manifest.id), lead: leadOf(team), follow: true });
  });

  // ---- live tracking ----
  useEffect(() => {
    if (phase !== 'running' || !doc || !rd) return undefined;
    const lv = startLive({
      rom, manifest, doc, rd, slot: me,
      // (the tracker ticks every 0.7 s with a fresh object: the view re-renders only when what it shows changed)
      onUpdate: (v) => {
        window.__sdLiveView = v;
        const nv = testView ? { ...v, ...testView } : v;
        const sig = JSON.stringify([nv.status, nv.party, nv.battle, nv.here, nv.badges, nv.dsBattle, nv.balls, nv.demo, nv.features, nv.game, nv.entry?.id, nv.boxes?.length]);
        if (sig === viewSig.current && !trackerOpen.current) return;
        viewSig.current = sig;
        setView(nv);
      },
      // my battle and place for 3.0 partners (lib/partners.mjs: their cards say "In a battle – wild …" with the HP)
      onBattle: (battle, here) => partnersFor(currentLink())?.setLocal({ battle, here }),
      onEvent: (e) => {
        if (e.type === 'catch') {
          const enc = encounter(doc, e.area, me);
          notify({ kind: 'catch', species: enc?.species, title: t('m.evCaught', '{name} caught', { name: enc?.nickname || speciesName(enc?.species) }), sub: t('m.evCaughtSub', '{area} · first encounter · filed by itself', { area: areaName(doc, manifest, e.area) }) });
          call('haptic', { kind: 'success' }).catch(() => {});
        } else if (e.type === 'death') {
          const enc = encounter(doc, e.area, me);
          const p = doc.get(`pair:${e.area}`, null);
          notify({ kind: 'dead', species: enc?.species, title: t('m.evDied', '{name} has died', { name: enc?.nickname || speciesName(enc?.species) }), sub: p?.cause ? causeText(doc, manifest, p.cause) : areaName(doc, manifest, e.area) });
          call('haptic', { kind: 'error' }).catch(() => {});
        } else if (e.type === 'failed') {
          notify({ kind: 'dead', title: t('m.evFailed', 'The Nuzlocke has failed'), sub: e.reason === 'deathless' ? t('m.evDeathless', 'A Pokémon died in a deathless run') : t('m.evBlackout', 'Blackout – your whole team is down'), sticky: true });
        } else if (e.type === 'missed') {
          setMissed(e.q ? e : null);
        } else if (e.type === 'missed-dupe') {
          notify({ kind: 'warn', species: e.species, title: t('play.missedDupe', 'Wild {species} got away – dupes clause, it doesn’t count.', { species: speciesName(e.species) }), ms: 3500 });
        } else if (e.type === 'rules-start') {
          notify({ kind: 'place', title: t('play.ballsStart', 'Rules start now – first Poké Balls'), ms: 4000 });
        } else if (e.type === 'inbox') {
          const i = e.items[0];
          if (i && i.reason !== 'manual') notify({ kind: 'warn', species: i.mon.species, title: t('m.evInbox', '{name} not filed', { name: speciesName(i.mon.species) }), sub: { shiny: t('m.whyShiny', 'Shiny – the shiny clause lets you keep it'), dupe: t('m.whyDupe', 'Dupe – it doesn’t count for the area'), occupied: t('m.whyOccupied', 'The area already has its encounter'), egg: t('m.whyEgg', 'Hatched from an egg'), special: t('m.whySpecial', 'A gift or trade'), unknown: t('m.whyUnknown', 'Place unknown') }[i.reason] || '' });
        }
      },
    });
    liveRef.current.live = lv;
    // a loaded state or a reset: every death held for the game to show is shown now (lib/reveal.mjs)
    const onLoaded = () => lv.releaseHeld();
    window.addEventListener('sd-state-loaded', onLoaded);
    // trophies: live moments (1 HP, a badge underleveled, a monotype team) and catches count right away
    const offTrophies = watchRun(doc, manifest, me, (sp) => rd?.types?.(sp, me) || []);
    return () => {
      window.removeEventListener('sd-state-loaded', onLoaded);
      lv.stop();
      offTrophies();
      syncTrophies();
    };
  }, [phase, !!doc, !!rd]);

  // ---- the toast: a new place (route, town), or live tracking can't run for this game ----
  // (only once live tracking reads the game: SameBoy starts with random RAM like the real console, and in the first frames
  // after power-on the place bytes are noise – a toast for "Saffron City" on the copyright screen otherwise)
  const hereKey = view.here && view.status === 'live' ? `${view.here.gen}:${view.here.id}:${view.here.name}` : '';
  const lastHere = useRef('');
  useEffect(() => {
    if (!hereKey || hereKey === lastHere.current) return;
    lastHere.current = hereKey;
    const s = placeNote({ view, doc, manifest, gen, t });
    // (an event on screen right now – a catch, a death – stays)
    if (s) setNote((n) => (n && n.kind !== 'place' && (n.sticky || Date.now() - n.at < 3500) ? n : { ...s, at: Date.now(), ms: 3400 }));
  }, [hereKey]);
  useEffect(() => {
    if (view.status === 'unsupported' || view.status === 'hack') notify({ ...placeNote({ view, doc, manifest, gen, t }), ms: 5000 });
  }, [view.status]);
  useEffect(() => {
    setNoteOut(false);
    if (!note?.ms) return undefined;
    const a = setTimeout(() => setNoteOut(true), note.ms);
    const b = setTimeout(() => setNote(null), note.ms + 280);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [note?.at]);
  const dismissNote = () => {
    setNoteOut(true);
    setTimeout(() => setNote(null), 280);
  };

  // ---- DS: both screens while a battle runs (the game's battle flag, where souldew knows it) ----
  const flag = isDS ? view.dsBattle : null;
  if (flag === true || flag === false) flagWorks.current = true;
  useEffect(() => {
    if (flag === true) {
      if (!dsFight) setDsFight(true);
      return undefined;
    }
    if (flag === false && dsFight) {
      // (a moment later: a battle's own screens flicker through other values; back to the top screen big)
      const id = setTimeout(() => {
        setDsFight(false);
        if (settings.dsLayout !== 'both') setSwap(false);
      }, 1200);
      return () => clearTimeout(id);
    }
    return undefined;
  }, [flag, dsFight]);
  const dsLayout = settings.dsLayout === 'both' ? 'both' : 'focus';
  const dsStacked = dsLayout === 'both' || dsFight;

  // ---- speed, menu, back ----
  const setSpd = (s) => {
    setSpeed(s);
    emu.setSpeed(s);
  };
  const toggleTurbo = () => setSpd(speed > 1 ? 1 : settings.turbo || 2);
  // the speed the core really reaches (a phone may not manage 4× or Max on a DS without JIT) – shown next to the target
  const [real, setReal] = useState(null);
  // (rounded: a re-render of the play view only when the number shown would change)
  useEffect(() => emu.onStats((s) => setReal(s.speed > 0 ? Math.round(s.speed * 10) / 10 : null)), []);
  const padConnected = useGamepad((a) => (a === 'turbo' ? toggleTurbo() : setMenu((m) => (m ? null : 'main'))));
  useEffect(() => {
    const h = (e) => {
      e.preventDefault();
      if (menu) setMenu(null);
      else if (missed) closeMissed();
      else if (tracker) setTracker(false);
      else if (land) goLand(false);
      else if (emu.linked()) toast(t('m.linkLeaveFirst', 'Leave the link first – your partner’s game is linked with yours.'), { ms: 3500 });
      else navigate({ name: 'runs' });
    };
    window.addEventListener('sd-back', h);
    return () => window.removeEventListener('sd-back', h);
  });
  const goLand = (v) => {
    setLand(v);
    call('app.orientation', { mode: v ? 'landscape' : 'portrait' }).catch(() => {});
  };
  // the device turned by itself
  useEffect(() => {
    const l = vp.w > vp.h;
    if (l !== land) setLand(l);
  }, [vp.w > vp.h]);

  // (the viewport decides the layout: after "Landscape" the picture follows once the phone has turned)
  const landscape = vp.w > vp.h;
  // (one key per orientation: the buttons are the same elements whatever happens in the game – a finger on A stays on A)
  usePad(pad, { enabled: phase === 'running' && !tracker, key: String(landscape) });

  // ---- geometry: every button from the phone alone (views/layout.mjs) – a battle, the team, a toast, the DS screens
  // switching between focus and both never move them; the picture area and the card between picture and buttons adapt
  const [pw, ph] = PIC[sys] || PIC.gba;
  const inBattle = !isDS && !!view.battle?.enemy && !tracker;
  const L = useMemo(() => gameLayout({ vw: vp.w, vh: vp.h, ins, sys, land: landscape }), [vp.w, vp.h, ins, sys, landscape]);
  const W = vp.w - ins.l - ins.r;
  const scr = useMemo(() => {
    if (!isDS) return [{ which: 'main', ...L.pic }];
    const order = swap ? ['bottom', 'top'] : ['top', 'bottom'];
    return (L.land ? L.screens : dsScreens(L.picArea, { both: dsStacked })).map((r, i) => ({ which: order[i], ...r }));
  }, [L, isDS, dsStacked, swap]);
  const doSwap = () => {
    setSwap((v) => !v);
    haptic();
  };

  const src = useCallback((which) => {
    if (worldPic && which === (isDS ? 'top' : 'main')) return null; // (Shared World: the page draws this screen – lib/world.mjs)
    if (which === 'thumb') return isDS ? [0, 0, 256, 192] : [0, 0, pw, ph];
    if (!isDS) return [0, 0, pw, ph];
    if (which === 'top') return [0, 0, 256, 192];
    if (which === 'bottom') return [0, 192, 256, 192];
    return null;
  }, [isDS, pw, ph, worldPic]);
  useStage(root, [scr, L, tracker, phase, menu, missed, src, vp.w, vp.h, tTab], { src, epoch: phase, animKey: isDS && !landscape && !tracker ? `${dsStacked}|${swap}` : '' });

  // ---- DS touch screen ----
  const touchRef = useRef(null);
  useEffect(() => {
    const el = touchRef.current;
    if (!el || !isDS) return undefined;
    const pos = (x, y) => {
      const r = el.getBoundingClientRect();
      return [(x - r.left) / r.width, (y - r.top) / r.height];
    };
    let id = null;
    const send = (x, y, down) => {
      const [u, v] = pos(x, y);
      emu.touchBottom(u, v, down);
    };
    const ts = (e) => {
      e.preventDefault();
      const tt = e.changedTouches[0];
      id = tt.identifier;
      send(tt.clientX, tt.clientY, true);
    };
    const tm = (e) => {
      for (const tt of e.changedTouches) if (tt.identifier === id) send(tt.clientX, tt.clientY, true);
      e.preventDefault();
    };
    const te = (e) => {
      for (const tt of e.changedTouches) if (tt.identifier === id) {
        send(tt.clientX, tt.clientY, false);
        id = null;
      }
    };
    let md = false;
    const mdn = (e) => {
      md = true;
      send(e.clientX, e.clientY, true);
    };
    const mmv = (e) => md && send(e.clientX, e.clientY, true);
    const mup = (e) => {
      if (!md) return;
      md = false;
      send(e.clientX, e.clientY, false);
    };
    el.addEventListener('touchstart', ts, { passive: false });
    el.addEventListener('touchmove', tm, { passive: false });
    el.addEventListener('touchend', te);
    el.addEventListener('touchcancel', te);
    el.addEventListener('mousedown', mdn);
    window.addEventListener('mousemove', mmv);
    window.addEventListener('mouseup', mup);
    return () => {
      el.removeEventListener('touchstart', ts);
      el.removeEventListener('touchmove', tm);
      el.removeEventListener('touchend', te);
      el.removeEventListener('touchcancel', te);
      el.removeEventListener('mousedown', mdn);
      window.removeEventListener('mousemove', mmv);
      window.removeEventListener('mouseup', mup);
    };
  }, [isDS, landscape, swap, tracker, phase, dsStacked]);

  if (!manifest || !rom) {
    return html`<div class="screen"><div class="empty" style="margin-top: 80px"><h2>${t('m.romMissing', 'ROM missing')}</h2><button class="btn-secondary" onClick=${() => navigate({ name: 'runs' })}>${t('m.back', 'Back')}</button></div></div>`;
  }

  // ---- what the menu and the strip show ----
  const cap = doc ? levelCap(doc, manifest, me) : { cap: null };
  const l = doc ? live(doc, me) : null;
  const party = (view.party?.length ? view.party : (l?.party || []).map((m) => ({ ...m, nickname: m.nick, isEgg: m.egg }))).filter((m) => !m.isEgg);
  const deaths = doc ? Object.values(doc.scan('pair:')).filter((p) => p?.state === 'dead').length : 0;
  // the lives rule (shared/lives.mjs): how many this player has left, when the run has lives
  const livesAll = doc ? lives(doc, manifest) : null;
  const livesLeft = livesAll ? { ...livesFor(doc, manifest, me), total: livesAll.total } : null;

  const lcdWait = phase === 'error' ? html`<div class="lcd-wait" style="color: var(--bad-ink)"><${Icon} name="info" size=${26} />${err}</div>`
    : phase === 'boot' ? html`<div class="lcd-wait"><span class="spin"></span>${t('m.booting', 'Starting…')}</div>` : null;
  // Max: always how fast it really goes; a fixed speed only when the device falls clearly short of it
  const reached = real && speed > 1 && (speed === Infinity || real < speed * 0.9) ? fmtSpeed(real) : null;
  const ffLabel = speed > 1 ? t('m.ffOff', 'Normal speed') : t('m.ffOn', 'Fast-forward {x}', { x: `${settings.turbo || 2}×` });
  const ffInner = html`<${Icon} name="ff" size=${18} />${speed > 1 && html`<span>${speed === Infinity ? 'MAX' : `${speed}×`}</span>`}${reached && html`<span class="real">${reached}</span>`}`;
  const menuLabel = t('m.menuLong', 'Menu: save, load, fast-forward');

  if (tracker) {
    return html`<div ref=${root} class="play" style="padding:0"><${Tracker} doc=${doc} manifest=${manifest} rom=${rom} rd=${rd} view=${view} gen=${gen} tab=${tTab} setTab=${setTTab} onClose=${() => setTracker(false)} /></div>`;
  }

  const menus = html`
    ${menu === 'rules' ? html`<${RulesSheet} doc=${doc} manifest=${manifest} onClose=${() => setMenu(null)} />`
    : menu === 'cheats' ? html`<${CheatSheet} lv=${liveRef.current?.live} view=${view} doc=${doc} manifest=${manifest} me=${me} onClose=${() => setMenu(null)} onRules=${() => setMenu('rules')} />`
    : menu && html`<${PlayMenu} which=${menu} setWhich=${setMenu} speed=${speed} setSpeed=${setSpd} isDS=${isDS} onSwap=${doSwap} land=${landscape}
        goLand=${goLand} runKey=${`run-${manifest.id}`} onLeave=${() => (emu.linked() ? toast(t('m.linkLeaveFirst', 'Leave the link first – your partner’s game is linked with yours.'), { ms: 3500 }) : navigate({ name: 'runs' }))} onTracker=${() => setTracker(true)}
        cheats=${gameCheats(liveRef.current?.live).length > 0} head=${{ title: manifest.name, game: gameName(rom), place: placeNote({ view, doc, manifest, gen, t }), cap, deaths, party, gen, lives: livesLeft, balls: !!view.balls, solo: runMode(manifest) === 'nuzlocke' }}
        dsLayout=${dsLayout} dsAuto=${flagWorks.current} linkRun=${linkAvailable() && isSoulLink(manifest) ? manifest.id : null} />`}
    ${missed && html`<${MissedDialog} e=${missed} doc=${doc} manifest=${manifest} gen=${gen} onClose=${closeMissed} />`}
    ${lookAsk && html`<${GbLookAsk} was=${lookAsk.was} onAnswer=${lookAsk.res} />`}
    ${currentLink() && doc && html`<${RpsCards} link=${currentLink()} doc=${doc} manifest=${manifest} />`}`;
  const capTop = landscape ? Math.max(8, ins.t + 8) : platform === 'ios' && ins.t >= 40 ? ins.t + 6 : ins.t + 52;
  const linkCap = !menu && html`<${LinkCapsule} top=${capTop} card=${!landscape && !!L.slot && !inBattle} />`;
  const toastEl = note && !menu && !linkBusy && html`<${IslandToast} n=${note} out=${noteOut} gen=${gen} top=${landscape ? Math.max(8, ins.t + 8) : platform === 'ios' && ins.t >= 40 ? ins.t + 6 : ins.t + 52} onClose=${dismissNote} />`;

  // ---- the picture(s) ----
  const lcd = (r, i) => {
    const touch = isDS && r.which === 'bottom';
    // DS focus: the small screen when it is the top one – a tap brings it back big (the touch screen takes the stylus)
    const tapSwap = isDS && !landscape && !dsStacked && i === 1 && !touch;
    const rad = r.w >= W - 1 ? 0 : isDS ? 6 : 8;
    return html`<div key=${r.which} class=${`lcd ${touch ? 'touch' : ''}`} ref=${touch ? touchRef : null} data-screen=${r.which}
      style=${`position:absolute;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;border-radius:${rad}px`}
      onClick=${tapSwap ? doSwap : undefined} aria-label=${tapSwap ? t('m.showTop', 'Show the top screen big') : undefined}>${i === 0 ? lcdWait : null}${touch && html`<span class="lcd-tag">TOUCH</span>`}</div>`;
  };
  const screens = scr.map(lcd);

  // ---- the buttons (positions relative to the controls' area) ----
  const by = L.land ? 0 : L.block.y;
  const opacity = padConnected ? 0 : settings.buttonOpacity ?? 1;
  const rel = (c) => `left:${c.x}px;top:${c.y - by}px`;
  const buttons = html`
    <${Dpad} size=${L.dpad.s} arrows=${!isDS && !L.land} r=${Math.round(L.dpad.s * 0.066)} style=${rel(L.dpad)} />
    ${L.faces.map((f) => html`<${Face} key=${f.k} k=${f.k} size=${f.s} x=${f.x} y=${f.y - by} font=${f.font} />`)}
    ${L.shoulders.map((c) => html`<button key=${c.k} class=${`ctl ctl-sh ${c.k === 'l' ? 'shl' : 'shr'}`} data-btn=${c.k} style=${`${rel(c)};width:${c.w}px;height:${c.h}px;font-size:13px`}>${c.k.toUpperCase()}</button>`)}
    ${L.pills.map((c) => html`<button key=${c.k} class="ctl ctl-small" data-btn=${c.k} style=${`${rel(c)};width:${c.w}px;height:${c.h}px;padding:0;font-size:${c.font}px;letter-spacing:${c.font < 11 ? 1.2 : 1.5}px`}>${c.k.toUpperCase()}</button>`)}
    ${L.swap && html`<button class="ctl-swap" data-swap style=${`${rel(L.swap)};width:${L.swap.s}px;height:${L.swap.s}px`} aria-label=${swap ? t('m.showTop', 'Show the top screen big') : t('m.showTouch', 'Show the touch screen big')} onClick=${doSwap}><${Icon} name="swapv" size=${18} stroke=${2} /></button>`}
    ${L.team && html`<${TeamPill} party=${party} onTeam=${() => setTracker(true)} style=${`${rel(L.team)};width:${L.team.w}px;height:${L.team.h}px`} />`}
    ${padConnected && html`<div class="pad-note" style="opacity: 1"><${Icon} name="gamepad" />${t('m.padOn', 'Controller connected')}</div>`}`;
  const controls = html`<div ref=${pad} class="controls" style=${`top:${by}px;height:${L.land ? vp.h : L.block.h}px;opacity:${opacity}`}>${buttons}</div>`;

  // ---- the two floating buttons: fast-forward, the menu ----
  // portrait beside the Dynamic Island / notch; on a phone without one (and Android, which keeps its status bar) in the
  // corners of the Select/Start row – a DS has no room there: over the top screen's corners
  const ears = platform === 'ios' && ins.t >= 40;
  let fl;
  if (L.land) fl = L.floats;
  else if (ears || isDS) fl = floatsPortrait({ vw: vp.w, ins, ears });
  else {
    const py = L.pills[0].y + Math.round((L.pills[0].h - 36) / 2);
    fl = { ff: { x: L.dpad.x, y: py }, menu: { x: vp.w - ins.r - (L.dpad.x - ins.l) - 36, y: py } };
  }
  const over = !L.land && !ears && isDS;
  const floats = html`
    <button class=${`float-btn ${speed > 1 ? 'on' : ''} ${over ? 'over' : ''}`} style=${`top:${fl.ff.y}px;left:${fl.ff.x}px`} aria-pressed=${speed > 1} aria-label=${ffLabel} data-ff onClick=${() => { toggleTurbo(); haptic(); }}>${ffInner}</button>
    <button class=${`float-btn ${over ? 'over' : ''}`} style=${`top:${fl.menu.y}px;left:${fl.menu.x}px`} aria-label=${menuLabel} data-menu onClick=${() => setMenu('main')}><${Kebab} /></button>`;

  // ---- landscape: the picture in the middle, a bar under it (the team, or the battle in one line) ----
  if (landscape) {
    const b = L.bar;
    return html`<div ref=${root} class="land fixed" data-battle-on=${inBattle || dsFight ? '' : undefined}>
      <svg class="backdrop" data-backdrop></svg>
      ${screens}
      <button class="landbar" style=${`left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`} onClick=${() => setTracker(true)} aria-label=${t('m.openTracker', 'Open the tracker')}>
        ${inBattle ? html`<${BattlePanel} line battle=${view.battle} party=${view.party} rd=${rd} gen=${gen} doc=${doc} manifest=${manifest} game=${view.game} />` : html`
          ${cap.cap && html`<span class="lb-cap">${t('m.capWord', 'Cap')} <span class="silk c-warn">${cap.cap}</span></span>`}
          ${party.length ? party.slice(0, 6).map((m, i) => {
            const p = hpPct(m.hp, m.maxHp);
            return html`<span key=${i} class="row" style="gap: 5px; flex-shrink: 0"><${Spr} species=${m.species} gen=${gen} size=${28} /><span class="hpbar" style="width: 26px"><i style=${`width:${p}%;background:${hpColorLcd(p)}`}></i></span></span>`;
          }) : html`<span class="ellipsis" style="font-size: 12px; color: var(--ink-3)">${t('m.noTeamYet', 'No Pokémon yet – your team shows up here.')}</span>`}
          <span class="lb-more">${deaths ? html`<b class="c-bad silk">${deaths}</b> ${t('m.deadCap', 'Dead')} · ` : ''}${t('m.trackerArrow', 'Tracker ›')}</span>`}
      </button>
      ${controls}
      ${floats}
      ${toastEl}
      ${linkCap}
      ${menus}
    </div>`;
  }

  // ---- portrait ----
  return html`<div ref=${root} class="play immersive fixed" data-battle-on=${inBattle || dsFight ? '' : undefined}>
    <svg class="backdrop" data-backdrop></svg>
    ${screens}
    ${L.slot && html`<div class="cardslot" style=${`left:${L.slot.x}px;top:${L.slot.y}px;width:${L.slot.w}px;height:${L.slot.h}px`}>
      ${linkRunning && !inBattle ? html`<${LinkCard} key="link" runId=${manifest.id} h=${L.slot.h} />`
        : inBattle ? html`<${BattlePanel} key="battle" maxH=${L.slot.h} battle=${view.battle} party=${view.party} rd=${rd} gen=${gen} doc=${doc} manifest=${manifest} game=${view.game} />`
        : html`<${TeamCard} key="team" h=${L.slot.h} party=${party} gen=${gen} cap=${cap} deaths=${deaths} status=${view.status} place=${placeNote({ view, doc, manifest, gen, t })} onOpen=${() => setTracker(true)} />`}
    </div>`}
    ${controls}
    ${floats}
    ${toastEl}
    ${linkCap}
    ${menus}
    ${launching && html`<${GameLaunch} rom=${rom} system=${sys} ready=${phase === 'running'} onDone=${() => setLaunching(false)} />`}
  </div>`;
}

const TeamPill = ({ party, onTeam, style }) => {
  const alive = party.slice(0, 6);
  return html`<button class="teampill" onClick=${onTeam} style=${style} aria-label=${t('m.openTracker', 'Open the tracker')}>
    <span class="dots">${(alive.length ? alive : [null]).map((m, i) => html`<i key=${i} style=${m ? `background:${hpColorLcd(hpPct(m.hp, m.maxHp))}` : 'background: var(--edge-hi)'}></i>`)}</span>
    <span>${t('m.team', 'Team')}</span>
  </button>`;
};

/**
 * The card between the picture and the buttons (GB/GBA, outside battles – the battle panel takes its place): where you
 * are and that area's encounter when there is room, the team with HP and level, the cap and the dead. Tap: the tracker.
 */
function TeamCard({ h, party, gen, cap, deaths, status, place, onOpen }) {
  const head = h >= 150 && place;
  return html`<button class="teamcard" onClick=${onOpen} aria-label=${t('m.openTracker', 'Open the tracker')}>
    ${head && html`<div class=${`tc-where ${place.kind === 'dead' ? 'dead' : ''}`}>
      <span class="tc-ico">${place.species ? html`<${Spr} species=${place.species} gen=${gen} size=${26} plain dead=${place.kind === 'dead'} />` : html`<${Icon} name=${place.kind === 'place' ? 'ball' : 'info'} size=${15} color="var(--lcd-4)" />`}</span>
      <span class="col grow" style="min-width: 0; line-height: 1.2"><b class="ellipsis">${place.title}</b><small class="ellipsis">${place.sub || ''}</small></span>
      ${place.kind === 'place' && place.open && html`<span class="state open">${t('m.st.open', 'OPEN')}</span>`}
    </div>`}
    <div class="teamstrip">
      ${party.length ? html`<div class="slots6">${[0, 1, 2, 3, 4, 5].map((i) => {
        const m = party[i];
        if (!m) return html`<div key=${i} class="tmon vacant"><div class="spr" style="width:38px;height:38px"></div><div class="hpbar"></div><span class="lv"> </span></div>`;
        const p = hpPct(m.hp, m.maxHp);
        return html`<div key=${i} class="tmon"><${Spr} species=${m.species} gen=${gen} size=${38} ring=${cap.cap && m.level > cap.cap} /><div class="hpbar"><i style=${`width:${p}%;background:${hpColorLcd(p)}`}></i></div><span class="lv">${m.level != null ? `L${m.level}` : ''}</span></div>`;
      })}</div>` : html`<div class="grow" style="font-size: 12.5px; color: var(--ink-3); padding: 8px 4px">${status === 'unsupported' ? t('m.noLive', 'souldew can’t read this game live – the tracker stays manual.') : t('m.noTeamYet', 'No Pokémon yet – your team shows up here.')}</div>`}
      <div class="vsep"></div>
      ${cap.cap ? html`<div class="deaths capcell"><b class=${party.some((m) => m.level > cap.cap) ? 'over' : ''}>${cap.cap}</b><span>${t('m.capWord', 'Cap')}</span></div>` : ''}
      <div class="deaths"><b>${deaths}</b><span>${t('m.deadCap', 'Dead')}</span></div>
    </div>
  </button>`;
}

/** Where you are and that area's encounter (the toast on a new place, the head of the menu). */
function placeNote({ view, doc, manifest, gen, t }) {
  const me = meIn(manifest);
  if (view.status === 'unsupported') return { kind: 'info', title: t('m.noLiveTitle', 'No live tracking'), sub: t('m.noLiveSub', 'souldew can’t read this game – plays fine, tracker manual') };
  if (view.status === 'hack') return { kind: 'info', title: t('m.hackTitle', 'ROM hack not supported'), sub: t('m.hackSub', 'Its engine keeps the team elsewhere – no live tracking') };
  if (!view.here) return { kind: 'info', title: view.status === 'live' ? t('m.liveOn', 'Live tracking on') : t('m.searching', 'Looking for your team…'), sub: view.status === 'live' ? t('m.liveOnSub', 'Catches and deaths are filed by themselves') : t('m.searchingSub', 'As soon as the game has started') };
  const key = doc ? areaForPlace(doc, manifest, gen, view.here) : null;
  const enc = key ? encounter(doc, key, me) : null;
  const st = key ? pairState(doc, key, manifest).state : 'empty';
  const sub = st === 'dead' ? t('m.areaDead', 'Encounter dead: {name}', { name: enc?.nickname || speciesName(enc?.species) })
    : enc?.outcome === 'caught' ? t('m.areaCaught', 'Encounter: {name}', { name: enc.nickname || speciesName(enc.species) })
      : enc?.outcome === 'missed' ? t('m.areaSpent', 'Area spent – the encounter got away')
        : t('m.areaOpen', 'First encounter open');
  return { kind: st === 'dead' ? 'dead' : 'place', species: enc?.species, title: view.here.name, sub, open: !enc };
}

/** The toast: drops out of the Dynamic Island, goes back up by itself (tap: at once). */
function IslandToast({ n, out, gen, top, onClose }) {
  return html`<div class=${`itoast ${n.kind} ${out ? 'out' : ''}`} style=${`top:${top}px`} role="status" key=${n.at} onClick=${onClose}>
    <span class="it-ico">${n.species ? html`<${Spr} species=${n.species} gen=${gen} size=${34} plain dead=${n.kind === 'dead'} />` : html`<${Icon} name=${n.kind === 'place' ? 'ball' : 'info'} size=${17} color="var(--lcd-4)" />`}</span>
    <span class="col" style="line-height: 1.25; min-width: 0"><b class="ellipsis">${n.title}</b>${n.sub && html`<small class="ellipsis">${n.sub}</small>`}</span>
    ${n.kind === 'catch' && html`<${Icon} name="check" color="var(--tri)" stroke=${2.2} />`}
    ${n.kind === 'place' && n.open && html`<span class="state open">${t('m.st.open', 'OPEN')}</span>`}
  </div>`;
}

/** 1.68 → "1,7×" / "1.7×" (the page's language). */
function fmtSpeed(x) {
  return `${x.toLocaleString(document.documentElement.lang || 'en', { maximumFractionDigits: x < 10 ? 1 : 0 })}×`;
}

// ---- the menu: where you are, the team, save states, fast-forward, rules, screens, sound, restart, leave -------------------
/**
 * The menu's link part: in a link, who with and "Leave link" (fast-forward, save states, cheats and restarting wait
 * until it ends – the partners' games run in step with this one); otherwise Trade / Battle for each partner online.
 */
function PlayMenuLink({ runId, onDone }) {
  const ls = useLinkSession(runId);
  const manifest = runById(runId);
  const link = currentLink();
  if (!ls || !manifest || !link) return null;
  const me = manifest.me || 'p1';
  const names = getPlayers(link.doc, manifest);
  if (ls.state.phase === 'running') {
    const who = (ls.state.seats || []).filter((x) => x !== me).map((x) => names[x]?.name || x).join(', ');
    return html`<div class="menu-list" style="margin-bottom: 4px">
      <button class="menu-item" data-act="link-leave" onClick=${() => { ls.leave('left'); onDone(); }}><span class="mi-ico"><${Icon} name="link" /></span>
        <span class="grow">${t('linkplay.leave', 'Leave link')}<small>${t('linkplay.linked', 'Linked with {name}', { name: who })} · ${t('m.linkMenuWait', 'Fast-forward, save states and cheats wait until the link ends')}</small></span></button>
    </div>`;
  }
  const others = (Object.keys(manifest.players || {})).filter((x) => x !== me && /^p[1-4]$/.test(x));
  const st = link.status || {};
  const on = (x) => !!st.partners?.[x] && (st.partners[x].p2p || Date.now() - (st.partners[x].seen || 0) < 30000);
  if (!others.some(on)) return null;
  return html`<div class="field"><label>${t('linkplay.title', 'Link')}</label>
    ${others.filter(on).map((x) => html`<div key=${x} class="col" style="gap: 2px"><span class="dim" style="font-size: 12px">${names[x]?.name || x}</span>
      <${LinkButtons} manifest=${manifest} doc=${link.doc} slot=${x} online=${true} direct=${!!st.partners?.[x]?.p2p} /></div>`)}
  </div>`;
}

function PlayMenu({ which, setWhich, speed, setSpeed, isDS, onSwap, land, goLand, runKey, onLeave, onTracker, head, dsLayout, dsAuto, cheats, linkRun }) {
  const { settings } = useStore();
  const [slots, setSlots] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const load = () => emu.listStates(runKey).then((s) => setSlots(s || [])).catch(() => setSlots([]));
  useEffect(() => {
    if (which !== 'main') load();
  }, [which]);
  const close = () => setWhich(null);
  if (which === 'save' || which === 'load') {
    const all = ['1', '2', '3', '4', ...(which === 'load' ? ['auto'] : [])].map((slot) => ({ slot, s: slots?.find((x) => x.slot === slot) }));
    return html`<${Sheet} onClose=${close} title=${which === 'save' ? t('m.saveState', 'Save state') : t('m.loadState', 'Load state')}>
      <div class="slots">
        ${all.map(({ slot, s }) => html`<button key=${slot} class="slot" disabled=${which === 'load' && !s} style=${which === 'load' && !s ? 'opacity:.45' : ''}
          onClick=${async () => {
            if (which === 'save') {
              if (s && !confirm) return setConfirm(slot);
              const r = await emu.saveState(slot).catch((e) => ({ error: e.message }));
              toast(r?.ok ? t('m.saved', 'Saved in slot {n}', { n: slot }) : r?.error || t('m.saveFailed', 'Couldn’t save'), { bad: !r?.ok });
            } else {
              const r = await emu.loadState(slot).catch(() => null);
              if (r?.ok) window.dispatchEvent(new Event('sd-state-loaded'));
              // (a Game Boy state of the Gambatte player the app had before, or of the other Game Boy look: the desktop's words)
              const why = r?.error === 'stateOlderCore' ? t('states.oldGb', 'This savestate was made with the previous Game Boy emulator – your in-game saves are unaffected')
                : r?.error === 'stateOtherLook' ? t('m.otherGbLook', 'Made with the other Game Boy look – switch it under More › Game Boy look to load it') : null;
              toast(r?.ok ? t('m.loaded', 'Loaded') : why || t('m.loadFailed', 'Couldn’t load that state'), { bad: !r?.ok });
            }
            close();
          }}>
          <div class="slot-shot">${s ? html`<img src=${`/_n/file?p=${encodeURIComponent(`states/${runKey}/${slot}.png`)}&t=${s.at}`} alt="" />` : t('m.empty', 'empty')}</div>
          <div class="slot-meta"><b>${slot === 'auto' ? t('m.autoSlot', 'Automatic') : t('m.slotN', 'Slot {n}', { n: slot })}</b>${s ? ago(s.at) : '–'}${confirm === slot ? html` · <span class="c-warn">${t('m.tapOverwrite', 'tap again to overwrite')}</span>` : ''}</div>
        </button>`)}
      </div>
      <p class="dim" style="margin: 0; font-size: 12px">${t('m.statesNote', 'The in-game save (save in the game’s menu) is kept by itself – save states are extra snapshots.')}</p>
    <//>`;
  }
  const pl = head.place;
  const over = head.cap.cap && head.party.some((m) => m.level > head.cap.cap);
  return html`<${Sheet} onClose=${close}>
    <div class="pm-scroll">
    <div class="pm-head">
      <div class="col" style="min-width: 0; line-height: 1.25"><span class="pm-title ellipsis">${head.title}</span><span class="pm-game ellipsis">${head.game}</span></div>
      <button class=${`pm-where ${pl?.kind === 'dead' ? 'dead' : ''}`} onClick=${() => { close(); onTracker(); }}>
        <span class="it-ico">${pl?.species ? html`<${Spr} species=${pl.species} gen=${head.gen} size=${34} plain dead=${pl.kind === 'dead'} />` : html`<${Icon} name=${pl?.kind === 'place' ? 'ball' : 'info'} size=${17} color="var(--lcd-4)" />`}</span>
        <span class="col grow" style="min-width: 0; line-height: 1.3"><b class="ellipsis">${pl?.title || ''}</b><small class="ellipsis">${pl?.sub || ''}</small></span>
        ${pl?.kind === 'place' && pl.open && html`<span class="state open">${t('m.st.open', 'OPEN')}</span>`}
      </button>
      <div class="pm-chips">
        ${head.cap.cap && html`<span class=${`cap-pill ${over ? 'over' : ''}`}>${t('m.capWord', 'Cap')} <b>${head.cap.cap}</b></span>`}
        <span class="pm-dead"><b>${head.deaths}</b> ${t('m.deadCap', 'Dead')}</span>
        ${head.lives && html`<span class=${`pm-lives ${head.lives.low || head.lives.out ? 'low' : ''}`}><${Icon} name="heart" size=${13} /><b>${head.lives.left}</b>/${head.lives.total}</span>`}
        <button class="pm-team" onClick=${() => { close(); onTracker(); }} aria-label=${t('m.openTracker', 'Open the tracker')}>
          ${head.party.slice(0, 6).map((m, i) => html`<${Spr} key=${i} species=${m.species} gen=${head.gen} size=${26} plain />`)}
          <span>${t('m.trackerArrow', 'Tracker ›')}</span>
        </button>
      </div>
    </div>
    ${head.balls && html`<p class="pm-note">${head.solo ? t('play.ballsNoteSolo', 'Before your first Poké Balls nothing counts.') : t('play.ballsNote', 'Before your first Poké Balls nothing counts for you – only a partner’s loss still takes your linked Pokémon along.')}</p>`}
    ${linkRun && html`<${PlayMenuLink} runId=${linkRun} onDone=${close} />`}
    ${!emu.linked() && html`<div class="field"><label>${t('m.speed', 'Fast-forward')}</label>
      <div class="seg">${[1, 2, 3, 4, Infinity].map((s) => html`<button key=${String(s)} class=${speed === s ? 'on' : ''} onClick=${() => { setSpeed(s); close(); }}>${s === Infinity ? 'Max' : `${s}×`}</button>`)}</div>
    </div>`}
    ${isDS && !land && html`<div class="field"><label>${t('m.dsLayout', 'DS screens (portrait)')}</label>
      <div class="seg">${[['focus', t('m.dsFocus', 'Focus')], ['both', t('m.dsBoth', 'Both screens')]].map(([id, label]) => html`<button key=${id} class=${dsLayout === id ? 'on' : ''} onClick=${() => { saveSettings({ dsLayout: id }); close(); }}>${label}</button>`)}</div>
      ${dsLayout === 'focus' && html`<small class="dim" style="font-size: 12px">${dsAuto ? t('m.dsFocusAuto', 'The top screen big, the touch screen below it – ⇅ swaps them. Battles make both the same size by themselves.') : t('m.dsFocusManual', 'The top screen big, the touch screen below it – ⇅ swaps them. This game doesn’t tell souldew when a battle starts: swap by hand.')}</small>`}
    </div>`}
    <div class="menu-list">
      ${!emu.linked() && html`<div class="pm-pair">
        <button class="menu-item" data-act="save" onClick=${() => setWhich('save')}><span class="mi-ico"><${Icon} name="save" /></span><span class="grow">${t('m.saveState', 'Save state')}</span></button>
        <button class="menu-item" data-act="load" onClick=${() => setWhich('load')}><span class="mi-ico"><${Icon} name="load" /></span><span class="grow">${t('m.loadState', 'Load state')}</span></button>
      </div>`}
      <button class="menu-item" onClick=${() => setWhich('rules')}><span class="mi-ico"><${Icon} name="shield" /></span><span class="grow">${t('board.rules', 'Rules')}<small>${t('m.rulesMenuSub', 'Of this run – change them any time')}</small></span><${Icon} name="next" size=${18} /></button>
      ${cheats && !emu.linked() && html`<button class="menu-item" data-act="cheats" onClick=${() => setWhich('cheats')}><span class="mi-ico"><${Icon} name="wand" /></span><span class="grow">${t('cheat.title', 'Cheats')}<small>${t('m.cheatsSub', 'Items and money – only what the run’s rules allow')}</small></span><${Icon} name="next" size=${18} /></button>`}
      <div class=${isDS ? 'pm-pair' : 'col'}>
        ${isDS && html`<button class="menu-item" data-act="swap" onClick=${() => { onSwap(); close(); }}><span class="mi-ico"><${Icon} name="swapv" /></span><span class="grow">${t('m.swap', 'Swap screens')}</span></button>`}
        <button class="menu-item" data-act="land" onClick=${() => { goLand(!land); close(); }}><span class="mi-ico"><${Icon} name=${land ? 'port' : 'land'} /></span><span class="grow">${land ? t('m.portrait', 'Back to portrait') : t('m.landscape', 'Landscape')}</span></button>
      </div>
      <button class="menu-item" onClick=${() => { const on = settings.sound === false; saveSettings({ sound: on }); call('emu.audio', { on, volume: settings.volume ?? 0.8 }).catch(() => {}); close(); }}>
        <span class="mi-ico"><${Icon} name=${settings.sound === false ? 'mute' : 'sound'} /></span><span class="grow">${settings.sound === false ? t('m.soundOn', 'Sound on') : t('m.soundOff', 'Sound off')}</span></button>
      ${emu.linked() ? '' : confirm === 'reset' ? html`<button class="menu-item btn-danger" onClick=${async () => { await emu.reset(); close(); }}><span class="mi-ico"><${Icon} name="restart" /></span><span class="grow">${t('m.resetConfirm', 'Really restart? Unsaved progress is lost')}</span></button>`
        : html`<button class="menu-item" onClick=${() => setConfirm('reset')}><span class="mi-ico"><${Icon} name="restart" /></span><span class="grow">${t('m.reset', 'Restart the game')}<small>${t('m.resetSub', 'from the last in-game save')}</small></span></button>`}
      <button class="menu-item" data-act="leave" onClick=${() => { close(); onLeave(); }}><span class="mi-ico"><${Icon} name="back" /></span><span class="grow">${t('m.leave', 'Back to the runs')}<small>${t('m.leaveSub', 'The game is saved where you are')}</small></span></button>
    </div>
    </div>
  <//>`;
}

/** Nuzlocke: a wild battle ended without a catch – did the encounter get away? (the desktop asks the same) */
/** The game was left with the other Game Boy look: go on where it was left (that look, this time) or the new look. */
function GbLookAsk({ was, onAnswer }) {
  const look = was === 'gbc' ? t('set.gbLookColor', 'Game Boy Color colours') : t('set.gbLookOriginal', 'Original Game Boy');
  return html`<${Dialog} onClose=${() => onAnswer(true)}>
    <div class="sheet-title">${t('m.gbLookAskTitle', 'Left with the other Game Boy look')}</div>
    <p>${t('m.gbLookAskText', 'You last played this game with “{look}”. Go on right where you left off in that look, or start the new look from your last in-game save – what you did since then is lost.', { look })}</p>
    <div class="row"><button class="btn-secondary" data-gblook-ask="new" onClick=${() => onAnswer(false)}>${t('m.gbLookAskNew', 'New look')}</button>
      <button class="btn-primary" data-gblook-ask="keep" onClick=${() => onAnswer(true)}>${t('m.gbLookAskKeep', 'Go on')}</button></div>
  <//>`;
}

function MissedDialog({ e, doc, manifest, gen, onClose }) {
  const me = meIn(manifest);
  const here = e.here;
  const key = here ? areaForPlace(doc, manifest, gen, here) : null;
  const open = openAreas(doc, manifest, me).filter((a) => a.key !== 'starter');
  const [pick, setPick] = useState(key && !encounter(doc, key, me) ? key : null);
  const choices = !here && !open.length ? locationChoices(manifest, gen).slice(0, 40) : [];
  const confirm = () => {
    let k = pick;
    if (!k && here) k = areaForPlace(doc, manifest, gen, here, { create: true });
    if (k) markMissed(doc, manifest, k, me, { species: e.species, by: me });
    onClose();
  };
  return html`<${Dialog} onClose=${onClose}>
    <div class="row"><${Spr} species=${e.species} gen=${gen} size=${44} plain /><div class="sheet-title grow">${t('m.missedTitle', '{name} got away?', { name: speciesName(e.species) })}</div></div>
    <p>${here ? t('m.missedText', 'No catch after that battle. If it was the first encounter on {place}, the area is spent.', { place: here.name }) : t('m.missedTextNoPlace', 'No catch after that battle. Was it an area’s first encounter?')}</p>
    ${!here && open.length > 0 && html`<div class="menu-list scroll" style="max-height: 200px">${open.map((a) => html`<button key=${a.key} class=${`opt ${pick === a.key ? 'on' : ''}`} onClick=${() => setPick(a.key)}><span class="radio"></span><span class="grow">${a.name}</span></button>`)}</div>`}
    ${choices.length > 0 && html`<p class="dim" style="font-size: 12px">${t('m.missedNoArea', 'Mark it in the tracker’s routes once you know the place.')}</p>`}
    <div class="row"><button class="btn-secondary" onClick=${onClose}>${t('m.notFirst', 'No, not the first')}</button>
      <button class="btn-secondary btn-danger" disabled=${!here && !pick} onClick=${confirm}>${t('m.yesMissed', 'Yes, spent')}</button></div>
  <//>`;
}
