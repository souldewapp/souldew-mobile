// Your looks on the phone (desktop 3.0: Settings › General › Theme and Settings › Play › Launch animation):
//  · Theme – the souldew+ colour skins this account owns (colour only: nothing moves, no text changes – the owner's rule
//    and the skins' own contract). The bars of the app take the skin's colours too (lib/theme.mjs → Chrome.swift).
//  · Launch animation – your handheld in 3D when a game starts (Supporter and souldew+; shared/handheld.mjs
//    launchRights): Full / Quick / Off, and the souldew+ looks this phone can draw. The desktop's own stage
//    (views/launchstage.mjs, three.js – all inside the app) over the game view; its last frame lands on the game's
//    screen, then the stage fades into the game (a match-cut). Silent, one shot (≈ 1.4–2.9 s, the GPU is let go
//    afterwards), Reduce Motion: one still that cross-fades into the game.
// Without a membership neither shows (lib/plusgate.mjs: nothing to buy on the phone).
import { html, useState, useEffect, useRef, useLayoutEffect } from '/vendor/htm-preact.mjs';
import { t } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { useApp, useStore } from '../lib/ui.mjs';
import { useChrome, nativeChrome } from '../lib/chrome.mjs';
import { saveSettings, state as store } from '../lib/store.mjs';
import { gameById } from '../lib/data.mjs';
import { catalogCover } from '../lib/covers.mjs';
import { listSkins, applySkin, skinState, onSkinChange } from '../lib/cosmetics/skins.mjs';
import { useCosmetics } from '../lib/cosmetics/components.mjs';
import { launchConfig, useLaunchRights, launchRightsNow, paidLooks } from '../lib/handheld/look.mjs';
import { hasLook } from '../lib/handheld/looks.mjs';
import { LAUNCH_LOOKS, CLEAR_TINTS, playableLookFor } from '/shared/handheld.mjs';
import { LaunchStage, LaunchPreview } from './launchstage.mjs';

const LOOK_TEXT = () => ({
  'your-colours': [t('launch.yourColours', 'Your colours'), t('launch.yourColoursHint', 'Your handheld in your theme’s colours – or its skin')],
  'clear-shell': [t('launch.clear', 'Clear shell'), t('launch.clearHint', 'See-through plastic, the board lit inside')],
  gold: [t('launch.gold', 'Gold'), t('launch.goldHint', 'A gold shell and a gold cartridge')],
  holo: [t('launch.holo', 'Holo label'), t('launch.holoHint', 'A holographic label on the cartridge')],
});
const TINT_TEXT = () => ({ atomic: t('launch.clearAtomic', 'Atomic purple'), smoke: t('launch.clearSmoke', 'Smoke'), ice: t('launch.clearIce', 'Ice'), jungle: t('launch.clearJungle', 'Jungle') });

/** The skins this account can wear (classic always). */
export const ownedSkins = () => listSkins().filter((s) => s.id === 'classic' || s.owned);
/** Is there anything to set under "Looks"? (a skin beyond classic, or the 3D launch) */
export function hasLooks() {
  return ownedSkins().length > 1 || launchRightsNow().three;
}

function useSkin() {
  const [s, setS] = useState(skinState());
  useEffect(() => onSkinChange(setS), []);
  return s;
}

export function LooksView() {
  const { navigate } = useApp();
  const { settings } = useStore();
  useCosmetics();
  const rights = useLaunchRights();
  const skin = useSkin();
  const [preview, setPreview] = useState(null);
  useChrome({ tab: 'more', title: t('m.looks', 'Looks'), back: true });
  useEffect(() => {
    const h = (e) => {
      e.preventDefault?.();
      navigate({ name: 'account' });
    };
    window.addEventListener('sd-back', h);
    return () => window.removeEventListener('sd-back', h);
  }, []);
  const skins = ownedSkins();
  const cfg = launchConfig(settings);
  const visible = skin.visible || 'classic';
  const looks = LAUNCH_LOOKS.filter((l) => l.tier === 'free' || (rights.plus && hasLook(l.id, paidLooks())));
  const pick = playableLookFor(cfg.look, rights);
  return html`<div class=${`screen ${nativeChrome ? 'native' : ''}`}>
    ${!nativeChrome && html`<div class="topbar"><button class="icon-btn plain" onClick=${() => navigate({ name: 'account' })}><${Icon} name="back" /></button><h1 class="h2 grow">${t('m.looks', 'Looks')}</h1></div>`}
    <div class="scroll pf-scroll">
      <div class="col" style="gap: 18px">
        ${skins.length > 1 && html`<section class="pf-section" data-looks="theme"><div class="pf-head"><h2>${t('m.theme', 'Theme')}</h2><span class="pf-rule"></span></div>
          <p class="pf-quiet">${t('m.themeHint', 'Colours only – everything stays where it is.')}</p>
          <div class="lk-skins">${skins.map((s) => html`<button key=${s.id} class=${`lk-skin ${visible === s.id ? 'on' : ''}`} data-skin-pick=${s.id}
            onClick=${() => { applySkin(s.id === 'classic' ? null : s.id); saveSettings({ skin: s.id === 'classic' ? null : s.id }); }}>
            <span class="lk-sw">${(s.sw || []).slice(0, 7).map((c, i) => html`<i key=${i} style=${`background:${c}`}></i>`)}</span>
            <span class="col" style="gap: 1px; min-width: 0"><b class="ellipsis">${s.name}</b><small class="ellipsis">${s.hint}</small></span>
            ${visible === s.id && html`<span class="lk-check"><${Icon} name="check" size=${14} stroke=${2.6} /></span>`}</button>`)}</div>
        </section>`}

        ${rights.three && html`<section class="pf-section" data-looks="launch"><div class="pf-head"><h2>${t('launch.title', 'Launch animation')}</h2><span class="pf-rule"></span></div>
          <p class="pf-quiet">${t('m.launchHint', 'Your handheld in 3D when a game starts. It never makes the game wait and it is silent – a tap skips it.')}</p>
          <div class="seg" data-launch="pace">${[['full', t('launch.full', 'Full')], ['quick', t('launch.quick', 'Quick')], ['off', t('launch.offPace', 'Off')]].map(([v, l]) => html`<button key=${v} class=${cfg.pace === v ? 'on' : ''} onClick=${() => saveSettings({ launchPace: v })}>${l}</button>`)}</div>
          ${looks.length > 1 && html`<div class="col" style="gap: 8px">${looks.map((l) => {
            const [name, hint] = LOOK_TEXT()[l.id];
            return html`<button key=${l.id} class=${`acc-run ${pick === l.id ? 'on' : ''}`} data-look=${l.id} onClick=${() => saveSettings({ launchAnimation: l.id })}><span class="acc-radio"></span>
              <span class="grow col" style="gap: 1px; min-width: 0"><b>${name}</b><small>${hint}</small></span></button>`;
          })}</div>`}
          ${pick === 'clear-shell' && html`<div class="lk-tints">${Object.entries(CLEAR_TINTS).map(([k, c]) => html`<button key=${k} class=${`pe-acc ${cfg.clear === k ? 'on' : ''}`} style=${`--c:${c}`} aria-label=${TINT_TEXT()[k]} onClick=${() => saveSettings({ launchClear: k })}><span></span></button>`)}</div>`}
          <div class="lk-prev-row">${['gb', 'gba', 'nds'].map((s) => html`<button key=${s} class="btn-secondary" data-launch-preview=${s} onClick=${() => setPreview(s)}><${Icon} name="play" size=${16} />${{ gb: 'GB', gba: 'GBA', nds: 'DS' }[s]}</button>`)}</div>
          <small class="dim">${t('launch.preview', 'Preview')} · ${t('m.launchReduce', 'With Reduce Motion on, one still fades into the game instead.')}</small>
        </section>`}
        ${!rights.three && skins.length <= 1 && html`<p class="pf-quiet">${t('m.looksNone', 'Nothing to set here for this account.')}</p>`}
      </div>
    </div>
    ${preview && html`<div class="lk-preview" onClick=${() => setPreview(null)}><div class="lk-preview-box"><${LaunchPreview} cfg=${cfg} system=${preview} onDone=${() => setPreview(null)} /></div></div>`}
  </div>`;
}

/** Should a game start play the 3D launch? (the account's rights, the setting) */
export function launchWanted() {
  const cfg = launchConfig(store.settings);
  return !cfg.off && launchRightsNow().three;
}

/**
 * The launch over the play view (play.mjs mounts it while a game starts). The game runs underneath from the first
 * moment, as without the animation; the native picture stays covered until the stage hands over. `ready`: the game's
 * first frames are in. The stage's last frame lands on the play view's screen rectangle(s) ([data-screen]).
 */
export function GameLaunch({ rom, system, ready, onDone }) {
  const host = useRef(null);
  const cs = useRef(null);
  const bg = useRef(null);
  const [cfg] = useState(() => launchConfig(store.settings));
  const g = rom?.gameId ? gameById(rom.gameId) : null;
  // the final rectangle: GB/GBA their one screen; DS the top screen as the upper half of the device's two (the lower
  // half lies over the touch screen and the buttons and fades with the stage)
  const place = () => {
    const el = cs.current;
    if (!el) return;
    const screens = [...document.querySelectorAll('[data-screen]')].map((n) => ({ which: n.dataset.screen, r: n.getBoundingClientRect() })).filter((s) => s.r.width > 20);
    const top = screens.find((s) => ['top', 'big', 'main'].includes(s.which)) || screens[0];
    if (!top) return;
    const r = top.r;
    const h = system === 'nds' ? r.height * 2 : r.height;
    Object.assign(el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${h}px` });
  };
  useLayoutEffect(() => {
    place();
    let raf = 0;
    // the stage fades its canvas out over the hand-over (its .l3d-lens): the cover over the game fades with it
    const follow = () => {
      place();
      const lens = host.current?.querySelector('.l3d-lens');
      if (lens && bg.current) bg.current.style.opacity = getComputedStyle(lens).opacity;
      raf = requestAnimationFrame(follow);
    };
    raf = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(raf);
  }, []);
  return html`<div class="gl-host" ref=${host} data-launch="stage">
    <div class="gl-bg" ref=${bg}></div>
    <div class="console-screen gl-cs" ref=${cs}></div>
    <${LaunchStage} cfg=${cfg} system=${system} dsLayout="tb" ready=${ready} picture=${() => null}
      cover=${rom ? catalogCover(rom) : null} cartColor=${g?.color || null} title=${g?.title || rom?.title || ''} onDone=${onDone} />
  </div>`;
}
