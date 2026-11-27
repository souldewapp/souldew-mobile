// Screenshots of the screens souldew 3.0 changed on the phone (tests/run-ios-js.sh tests/screens30.js): Läufe,
// Bibliothek, Erfolge, Mehr (account, Game Boy look), the new-run sheet with the 3.0 rules (lives, first Poké Balls,
// cheats list), the SoulLink host form. No game runs; nothing is created.
(async () => {
  const { call } = await import('/lib/native.mjs');
  const log = (...a) => call('test.log', { line: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (n) => { await sleep(900); log('SHOT', n); await sleep(2300); };
  try {
    const store = await import('/lib/store.mjs');
    for (let i = 0; i < 80 && !(store.state.ready && typeof window.__sdNavigate === 'function'); i++) await sleep(250);
    if (!store.state.settings.onboarded) await store.saveSettings({ onboarded: true });
    const nav = (name, extra = {}) => window.__sdNavigate({ name, ...extra });
    nav('runs');
    await shot('s30-runs');
    nav('library');
    await shot('s30-library');
    nav('trophies');
    await shot('s30-trophies');
    nav('more');
    await shot('s30-more');
    document.querySelector('[data-gblook]')?.scrollIntoView({ block: 'center' });
    await shot('s30-more-gblook');
    // the new-run sheet of Red: Custom shows every rule
    const red = store.state.library.roms.find((r) => r.gameId === 'pokemon-red');
    nav('runs');
    await sleep(500);
    if (window.__sdOpenNewRun) window.__sdOpenNewRun(red?.id, 'solo');
    await sleep(1200);
    [...document.querySelectorAll('.sheet button, .sheet [role=radio]')].find((b) => /Eigene|Custom/.test(b.textContent))?.click();
    await sleep(600);
    await shot('s30-newrun');
    const sc = document.querySelector('.sheet .scroll');
    if (sc) sc.scrollTop = sc.scrollHeight * 0.55;
    await shot('s30-newrun-rules');
    if (sc) sc.scrollTop = sc.scrollHeight;
    await shot('s30-newrun-end');
    document.querySelector('.scrim')?.click();
    await sleep(600);
    if (window.__sdOpenNewRun) window.__sdOpenNewRun(red?.id, 'host');
    await sleep(1200);
    [...document.querySelectorAll('.sheet button')].find((b) => b.getAttribute('aria-expanded') === 'false')?.click();
    await sleep(600);
    await shot('s30-host');
    const hs = document.querySelector('.sheet .scroll');
    if (hs) hs.scrollTop = hs.scrollHeight * 0.6;
    await shot('s30-host-rules');
    document.querySelector('.scrim')?.click();
    await sleep(400);
    nav('runs');
    log('DONE');
  } catch (e) {
    log('FAILED', String(e?.stack || e));
  }
})();
0;
