// souldew mobile – the page the app shell shows. Solo Nuzlockes on GB, GBC, GBA and DS: the game runs in the shell's
// native emulator (core/sdhost.c), this page draws everything around it and tracks the run with souldew's own code.
import { html, render, useState, useEffect, useCallback } from '/vendor/htm-preact.mjs';
import './lib/api.mjs'; // (before anything fetches /api/…)
import { installPlusGate, setPurchaseHandler } from './lib/plusgate.mjs'; // (before any module that draws a souldew+ look – see there)
import { setLang, guessLang, t } from './lib/i18n.mjs';
import { loadData } from './lib/data.mjs';
import { loadLocationTables } from './lib/run.mjs';
import { loadAll, state, saveSettings, updateRun, runById } from './lib/store.mjs';
import { Ctx, useStore, Toasts } from './lib/ui.mjs';
import { LinkCapsule } from './views/linkui.mjs';
import { RunsView, LibraryView, MoreView, NewRunSheet, registerRoms } from './views/home.mjs';
import { PlayView } from './views/play.mjs';
import { TrophiesView } from './views/trophies.mjs';
import { Onboarding } from './views/onboarding.mjs';
import { SoulLinkView } from './views/soullink.mjs';
import { AccountView, FriendProfileScreen, FriendJoinPrompt } from './views/account.mjs';
import { ProfileEditView } from './views/profileedit.mjs';
import { LooksView } from './views/looks.mjs';
import { PlusView } from './views/plus.mjs';
import './lib/iap.mjs';
import { setActivity, cosmeticsPackAccess, whenAccountKnown, onEntitlement, onAccount, accountsAvailable } from './lib/account.mjs';
import { setPackAccessProvider, refreshPack, forgetPack, applySkin } from './lib/cosmetics/index.mjs';
import { syncTitleBar } from './lib/theme.mjs';
import { prewarm, launchRightsNow } from './lib/handheld/look.mjs';
import { gameById } from './lib/data.mjs';
import { connect, disconnect, isSoulLink, pauseLink, resumeLink } from './lib/soullink.mjs';
import { setDocSource, syncTrophies, onTrophyUnlock } from './lib/trophies.mjs';
import { achText } from './lib/trophytexts.mjs';
import { loadedDocs, toast } from './lib/ui.mjs';
import { on, call, inApp } from './lib/native.mjs';
import { onTab } from './lib/chrome.mjs';
import { LicensesView } from './views/about.mjs';

function App() {
  const store = useStore();
  const [route, setRoute] = useState({ name: 'runs' });
  const [newRun, setNewRun] = useState(null);
  const [, setLangTick] = useState(0);
  const navigate = useCallback((r) => setRoute(r), []);
  const startRun = useCallback(async (id) => {
    await updateRun(id, { lastPlayed: Date.now() });
    setRoute({ name: 'play', runId: id });
  }, []);
  const openNewRun = useCallback((romId = null, mode = null) => setNewRun({ romId, mode }), []);
  const setLanguage = useCallback(async (id) => {
    await setLang(id);
    await saveSettings({ lang: id });
    setLangTick((n) => n + 1);
  }, []);
  // the shell's back gesture / button (Android): close what's open, else go home
  useEffect(() => on('back', () => {
    if (newRun) return setNewRun(null);
    window.dispatchEvent(new CustomEvent('sd-back'));
  }), [newRun]);
  useEffect(() => {
    const h = (e) => {
      if (e.defaultPrevented) return;
      if (route.name !== 'runs') setRoute({ name: 'runs' });
      else call('app.exit').catch(() => {});
    };
    window.addEventListener('sd-back-fallback', h);
    return () => window.removeEventListener('sd-back-fallback', h);
  }, [route.name]);
  // tests (scripts/…): the shell can open a screen directly
  useEffect(() => {
    window.__sdNavigate = (r) => setRoute(r);
    // souldew+ is bought in the app (views/plus.mjs): every "get souldew+" leads there
    setPurchaseHandler(() => setRoute((r) => ({ name: 'plus', from: r.name === 'plus' ? r.from : r.name })));
    window.__sdOpenNewRun = (romId = null, mode = null) => setNewRun({ romId, mode });
    // the native tab bar (iOS)
    onTab((name) => setRoute({ name }));
    // trophies: computed on the phone from every run (the desktop does it on its server); a new one says so
    setDocSource(loadedDocs);
    const off = onTrophyUnlock(({ fresh, backfilled, state: tr }) => {
      if (backfilled.length) return;
      const a = tr.achievements.find((x) => x.id === fresh[0]);
      if (a) toast(`${t('trophy.unlocked', 'Achievement unlocked')}: ${achText(a.id, a.target).name}${fresh.length > 1 ? ` (+${fresh.length - 1})` : ''}`, { ms: 4200 });
    });
    syncTrophies();
    return off;
  }, []);
  // SoulLink: the link is up while one of its runs is open (its page or the game), and leaves the room cleanly otherwise
  const openRun = (route.name === 'play' || route.name === 'run') && runById(route.runId);
  useEffect(() => {
    if (openRun && isSoulLink(openRun)) connect(openRun);
    else disconnect();
  }, [openRun?.id]);
  useEffect(() => on('lifecycle', ({ state: s }) => (s === 'background' ? pauseLink() : resumeLink())), []);
  // the souldew account's presence (lib/account.mjs – only signed in, only while the app is in front): the run that is
  // open – its game and mode; the place only goes out if the profile allows it (checked there)
  useEffect(() => {
    const r = openRun;
    setActivity(() => {
      if (!r) return { state: 'online' };
      const sys = r.game?.system === 'gbc' ? 'gb' : r.game?.system;
      const title = gameById(r.game?.id)?.title || r.game?.title || '';
      const where = loadedDocs()[r.id]?.get?.(`where:${r.me || "p1"}`, null);
      return { state: 'in_run', ...(title ? { game: { title: title.slice(0, 60), ...(sys ? { system: sys } : {}) } } : {}),
        run: { name: String(r.name || '').slice(0, 40), mode: isSoulLink(r) ? 'soullink' : 'nuzlocke' }, ...(where?.name ? { location: String(where.name).slice(0, 60) } : {}) };
    });
  }, [openRun?.id]);
  if (!store.ready) return html`<div class="screen" style="align-items: center; justify-content: center"><span class="spin"></span></div>`;
  const ctx = { route, navigate, startRun, openNewRun, setLanguage };
  let view;
  // first launch (no runs yet, never through the first steps): the onboarding
  if ((!store.settings.onboarded && !store.runs.length && route.name !== 'play') || route.name === 'welcome') view = html`<${Onboarding} />`;
  else if (route.name === 'play' && runById(route.runId)) view = html`<${PlayView} key=${route.runId} runId=${route.runId} />`;
  else if (route.name === 'licenses') view = html`<${LicensesView} />`;
  else if (route.name === 'library') view = html`<${LibraryView} pick=${route.pick} />`;
  else if (route.name === 'more') view = html`<${MoreView} />`;
  else if (route.name === 'account') view = html`<${AccountView} />`;
  else if (route.name === 'profile' && route.id) view = html`<${FriendProfileScreen} key=${route.id} id=${route.id} />`;
  else if (route.name === 'profile-edit') view = html`<${ProfileEditView} part=${route.part || null} />`;
  else if (route.name === 'looks') view = html`<${LooksView} />`;
  else if (route.name === 'plus') view = html`<${PlusView} />`;
  else if (route.name === 'trophies') view = html`<${TrophiesView} />`;
  else if (route.name === 'run' && runById(route.runId)) view = html`<${SoulLinkView} key=${route.runId} runId=${route.runId} invite=${route.invite} />`;
  else view = html`<${RunsView} />`;
  return html`<${Ctx.Provider} value=${ctx}>
    ${view}
    ${accountsAvailable && html`<${FriendJoinPrompt} />`}
    ${newRun && html`<${NewRunSheet} romId=${newRun.romId} mode=${newRun.mode} onClose=${() => setNewRun(null)} />`}
    <${Toasts} />
    ${route.name !== 'play' && html`<${LinkCapsule} />`}
  <//>`;
}

/**
 * Once, before anything of souldew 3.0's run logic writes: a copy of the runs, their documents, settings and trophies
 * (the app's store, JSON only – the in-game saves and save states aren't touched by the update) under backup-2.x/ – the
 * desktop's "backup before the first start of 3.0". Small; skipped when it's already there.
 */
async function backupBefore30() {
  if (!inApp) return;
  try {
    if (await call('store.get', { key: 'backup-2.x/done.json' })) return;
    const keys = (await call('store.list', { prefix: '' })) || [];
    const take = keys.filter((k) => !k.startsWith('backup-') && !k.startsWith('romdata/') && /\.json$/.test(k));
    if (!take.length) return; // (a fresh install: nothing from before)
    for (const k of take) {
      const v = await call('store.get', { key: k });
      if (v != null) await call('store.set', { key: `backup-2.x/${k}`, value: v });
    }
    await call('store.set', { key: 'backup-2.x/done.json', value: JSON.stringify({ at: Date.now(), files: take.length }) });
  } catch (e) {
    console.warn('backup before 3.0', e);
  }
}

/**
 * souldew+ on the phone: the code filter first (lib/plusgate.mjs – only the pack's data is ever used), then the pack
 * client with the account's access (lib/account.mjs cosmeticsPackAccess); the skin chosen last time waits for the pack.
 * Checked when the account is known, on every sign-in / sign-out and whenever the verified entitlement changes.
 */
function startPlus() {
  installPlusGate();
  if (!accountsAvailable) return;
  setPackAccessProvider(cosmeticsPackAccess);
  applySkin(state.settings.skin || null);
  syncTitleBar();
  let signedIn = null;
  whenAccountKnown().then((a) => {
    signedIn = a.signedIn;
    if (a.signedIn) refreshPack();
  });
  onAccount((a) => {
    if (!a.known || a.signedIn === signedIn) return;
    signedIn = a.signedIn;
    if (a.signedIn) refreshPack();
    else forgetPack();
  });
  onEntitlement(() => refreshPack());
  // the 3D launch's scene and three.js, loaded once at idle for an account that plays it – a game start finds them ready
  onAccount((a) => {
    if (a.known && launchRightsNow().three && !prewarmed) {
      prewarmed = true;
      prewarm();
    }
  });
}
let prewarmed = false;

async function boot() {
  await backupBefore30();
  await loadAll();
  startPlus();
  await setLang(state.settings.lang || guessLang());
  await Promise.all([loadData(), loadLocationTables()]).catch((e) => console.error(e));
  render(html`<${App} />`, document.getElementById('app'));
  if (inApp) {
    await registerRoms(await call('rom.pending').catch(() => [])).catch(() => {});
    call('app.ready').catch(() => {});
  }
}
boot();
