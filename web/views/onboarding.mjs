// First launch: what souldew is, your name, Nuzlocke vs SoulLink, the rules that matter, your own games, and how to
// start – the desktop's first steps (web/views/onboarding.mjs there) for a phone: short, skippable, every step one screen.
import { html, useState } from '/vendor/htm-preact.mjs';
import { t, LANGS } from '../lib/i18n.mjs';
import { Icon } from '../lib/icons.mjs';
import { useApp, useStore } from '../lib/ui.mjs';
import { saveSettings } from '../lib/store.mjs';
import { useChrome } from '../lib/chrome.mjs';
import { pickRoms } from './home.mjs';

export function Onboarding() {
  const { settings, library } = useStore();
  const { setLanguage, navigate, openNewRun } = useApp();
  const [step, setStep] = useState(0);
  const [name, setName] = useState(settings.trainer || '');
  const [busy, setBusy] = useState(false);
  useChrome({ hidden: true });
  const finish = async (then) => {
    await saveSettings({ onboarded: true, ...(name.trim() ? { trainer: name.trim() } : {}) });
    if (then) then();
    else navigate({ name: 'runs' });
  };
  const owned = library.roms.length;
  const steps = [
    { id: 'hello', body: html`<div class="onb-hero">
        <img class="onb-icon" src="/icon.png" alt="" />
        <h1 class="onb-title">${t('onb.welcome', 'Welcome to souldew')}</h1>
        <p class="onb-text">${t('m.onbTagline', 'Nuzlockes and SoulLinks on your phone: a built-in emulator, your team read live from the game, and your friends synced in real time.')}</p>
      </div>
      <div class="col" style="gap: 8px">
        <span class="onb-label">${t('onb.pickLanguage', 'Choose your language. You can change it later in the settings.')}</span>
        <div class="onb-langs">${LANGS.map((l) => html`<button key=${l.id} class=${`chip ${document.documentElement.lang === l.id ? 'on' : ''}`} onClick=${() => setLanguage(l.id)}>${l.native}</button>`)}</div>
      </div>` },
    { id: 'name', valid: () => name.trim().length > 0, body: html`<div class="onb-head">
        <h1 class="onb-title">${t('onb.nameTitleAny', 'What’s your name?')}</h1>
        <p class="onb-text">${t('m.onbNameText', 'It stands on your runs – and in the others’ apps when you play a SoulLink together.')}</p>
      </div>
      <input class="input onb-name" value=${name} maxLength="16" placeholder=${t('onb.namePlaceholder', 'Your name')} onInput=${(e) => setName(e.target.value)} />` },
    { id: 'modes', body: html`<div class="onb-head">
        <h1 class="onb-title">${t('m.onbModesTitle', 'Alone or together')}</h1>
        <p class="onb-text">${t('m.onbModesText', 'Two ways to play – the app keeps the score either way.')}</p>
      </div>
      <div class="onb-mode solo">
        <div class="row" style="gap: 10px"><span class="onb-badge"><${Icon} name="ball" size=${18} /></span><b>${t('m.modeSolo', 'Solo Nuzlocke')}</b></div>
        <div class="onb-scene"><span class="onb-token"><${Icon} name="ball" size=${26} /></span><span class="onb-arrow">→</span><span class="onb-token grave"><${Icon} name="skull" size=${22} /></span></div>
        <p>${t('m.onbSoloText', 'Only the first Pokémon of every area counts. One that’s knocked out is dead – it goes to the graveyard. Lose your whole team and the run is over.')}</p>
      </div>
      <div class="onb-mode link">
        <div class="row" style="gap: 10px"><span class="onb-badge"><${Icon} name="link" size=${18} /></span><b>SoulLink</b><span class="onb-pill">${t('m.onbPlayers', '2–4 players')}</span></div>
        <div class="onb-scene"><span class="onb-mon p1"><span class="onb-token"><${Icon} name="ball" size=${24} /></span><small>${name.trim() || t('m.you', 'You')}</small></span>
          <svg class="onb-thread" viewBox="0 0 60 12" preserveAspectRatio="none" aria-hidden="true"><path d="M0 8 C 15 2, 25 2, 30 6 S 45 10, 60 4" /></svg>
          <span class="onb-mon p2"><span class="onb-token"><${Icon} name="ball" size=${24} /></span><small>${t('common.partner', 'Partner')}</small></span></div>
        <p>${t('m.onbLinkText', 'Every player plays their own game. The first catches on a route are linked: if one dies, its partner dies too. souldew syncs it all live – phone and computer alike.')}</p>
      </div>` },
    { id: 'rules', body: html`<div class="onb-head">
        <h1 class="onb-title">${t('m.onbRulesTitle', 'The rules that matter')}</h1>
        <p class="onb-text">${t('m.onbRulesText', 'souldew reads them from the game by itself – you just play.')}</p>
      </div>
      <div class="onb-rules">
        ${[['ball', t('m.onbRule1', 'First encounter only'), t('m.onbRule1Text', 'Catch the first Pokémon you meet in an area – or the area is spent.')],
          ['skull', t('m.onbRule2', 'Knocked out means dead'), t('m.onbRule2Text', 'A Pokémon at 0 HP is gone for good; the tracker files it in the graveyard.')],
          ['shield', t('m.onbRule3', 'Level caps'), t('m.onbRule3Text', 'Stay at or below the next boss’s level – the cap is shown in the game’s top bar.')],
          ['heart', t('m.onbRule4', 'Shiny clause'), t('m.onbRule4Text', 'Shinies can always be kept – they don’t use up an area.')],
        ].map(([ico, h, x]) => html`<div key=${h} class="onb-rule"><span class="onb-badge"><${Icon} name=${ico} size=${18} /></span><div class="col" style="gap: 2px"><b>${h}</b><span>${x}</span></div></div>`)}
      </div>
      <div class="col" style="gap: 6px">
        <button class="set-row" onClick=${() => saveSettings({ sound: settings.sound === false })}><span class="grow"><b>${t('m.sound', 'Sound')}</b><small>${t('m.soundText', 'The game’s sound (fast-forward stays silent)')}</small></span><span class=${`toggle ${settings.sound !== false ? 'on' : ''}`}></span></button>
        <button class="set-row" onClick=${() => saveSettings({ haptics: settings.haptics === false })}><span class="grow"><b>${t('m.haptics', 'Vibration')}</b><small>${t('m.hapticsText', 'A short tick on every button press')}</small></span><span class=${`toggle ${settings.haptics !== false ? 'on' : ''}`}></span></button>
      </div>` },
    { id: 'games', body: html`<div class="onb-head">
        <h1 class="onb-title">${t('m.onbGamesTitle', 'Bring your own games')}</h1>
        <p class="onb-text">${t('m.onbGamesText', 'souldew comes without games. Add ROMs of cartridges you own – .gb, .gbc, .gba or .nds – from Files, iCloud Drive or a USB stick. ROM hacks work too: apply their patch in the library.')}</p>
      </div>
      <div class="onb-carts">${[['GB', '#c4473c'], ['GBC', '#4f8fb5'], ['GBA', '#3f8f63'], ['DS', '#6a6878']].map(([s, c]) => html`<span key=${s} class="onb-cart" style=${`--c:${c}`}><i></i>${s}</span>`)}</div>
      <button class="btn-primary" disabled=${busy} onClick=${async () => { setBusy(true); await pickRoms().catch(() => {}); setBusy(false); }}><${Icon} name="plus" size=${18} stroke=${2.2} />${t('m.addRom', 'Add ROM')}</button>
      <span class=${`onb-count ${owned ? 'ok' : ''}`}>${owned ? html`<${Icon} name="check" size=${15} stroke=${2.4} />${t('onb.gamesFound', '{count} game in your library|{count} games in your library', { count: owned })}` : t('m.onbNoGames', 'No games yet – you can add them any time in the library.')}</span>
      <p class="onb-fine">${t('onb.gamesLegal', 'souldew does not download games. Use dumps of cartridges you own.')}</p>` },
    { id: 'start', body: html`<div class="onb-head">
        <h1 class="onb-title">${t('onb.startTitle', 'How do you want to start?')}</h1>
      </div>
      <div class="col" style="gap: 8px">
        ${[['solo', 'ball', t('onb.startNuzlocke', 'Start a Nuzlocke'), t('m.modeSoloText', 'Just you and your rules – souldew tracks catches, deaths and caps')],
          ['host', 'link', t('onb.startHostLink', 'Host a SoulLink'), t('m.modeHostText', '2–4 players, catches linked per route – invite the others with a code')],
          ['join', 'users', t('onb.startJoin', 'I got a code'), t('onb.startJoinTextAny', 'Somebody hosts a SoulLink – enter their code and your app fetches the run.')],
          ['look', 'books', t('onb.startSolo', 'Just look around'), t('m.onbLookText', 'Straight to your runs – everything is one tap away.')],
        ].map(([k, ico, h, x]) => html`<button key=${k} class=${`modecard ${k === 'host' ? 'link' : k === 'join' ? 'join' : 'solo'}`} onClick=${() => finish(() => (k === 'look' ? navigate({ name: owned ? 'runs' : 'library' }) : openNewRun(null, k)))}>
          <span class="modecard-ico"><${Icon} name=${ico} size=${22} /></span><span class="grow col" style="gap: 2px"><b>${h}</b><small>${x}</small></span><${Icon} name="next" size=${18} color="var(--ink-3)" /></button>`)}
      </div>` },
  ];
  const cur = steps[step];
  const last = step === steps.length - 1;
  return html`<div class="screen onb">
    <div class="onb-top">
      <div class="onb-dots" aria-label=${t('onb.progress', 'Step {n} of {all}', { n: step + 1, all: steps.length })}>${steps.map((s, i) => html`<i key=${s.id} class=${i === step ? 'on' : i < step ? 'done' : ''}></i>`)}</div>
      ${!last && html`<button class="onb-skip" onClick=${() => finish()}>${t('m.onbSkip', 'Skip')}</button>`}
    </div>
    <div class="scroll onb-body" key=${cur.id}>${cur.body}</div>
    ${!last && html`<div class="onb-foot">
      ${step > 0 ? html`<button class="btn-secondary" style="width: auto; padding: 0 22px" onClick=${() => setStep(step - 1)}>${t('common.back', 'Back')}</button>` : html`<span></span>`}
      <button class="btn-primary" style="width: auto; padding: 0 28px" disabled=${cur.valid && !cur.valid()} onClick=${() => setStep(step + 1)}>${t('common.next', 'Next')}<${Icon} name="next" size=${18} stroke=${2.2} /></button>
    </div>`}
  </div>`;
}
