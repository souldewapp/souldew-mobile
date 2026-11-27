// The screens the App Store work changed (tests/run-ios-js.sh tests/store-screens.js): Mehr › About with its links,
// the open-source licenses (list and one opened), the sign-in line, the onboarding's modes step without Pokémon
// pictures, the library's cartridges (no box art; a DS card with its own banner), the Pokédex with sprites from the
// player's ROMs, and that nothing in the page asks the network for a picture.
(async () => {
  const { call } = await import('/lib/native.mjs');
  const log = (...a) => call('test.log', { line: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name) => {
    await sleep(1200);
    log('SHOT', name);
    await sleep(1800);
  };
  const until = async (f, ms = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try {
        if (await f()) return true;
      } catch { /* not yet */ }
      await sleep(200);
    }
    return false;
  };
  try {
    const store = await import('/lib/store.mjs');
    await until(() => store.state.ready && typeof window.__sdNavigate === 'function');
    const go = async (r) => {
      window.__sdNavigate(r);
      await sleep(900);
    };
    // pictures the page loads: every <img> src must be the app's own (souldew://, data:, blob:)
    const remote = () => [...document.images].map((i) => i.currentSrc || i.src).filter((s) => s && !/^(souldew:|data:|blob:|https?:\/\/appassets\.androidplatform\.net)/.test(s));
    await go({ name: 'more' });
    const scroller = document.querySelector('.screen .scroll');
    await shot('more-top');
    const about = document.querySelector('[data-about="privacy"]');
    about?.scrollIntoView({ block: 'center' });
    await shot('more-about');
    scroller && (scroller.scrollTop = scroller.scrollHeight);
    await shot('more-about-end');
    log('about links', [...document.querySelectorAll('[data-about]')].map((b) => b.dataset.about));
    await go({ name: 'licenses' });
    await until(() => document.querySelector('[data-license]'));
    log('licenses', document.querySelectorAll('[data-license]').length);
    await shot('licenses');
    document.querySelector('[data-license="mgba"] .lic-head, [data-license] .lic-head')?.click();
    await until(() => (document.querySelector('.lic-text')?.textContent || '').length > 100);
    await shot('licenses-open');
    await go({ name: 'library' });
    await sleep(1500);
    await shot('library');
    await go({ name: 'trophies' });
    await sleep(800);
    // the Pokédex: the "Pokédex" segment, if the view has one
    const dexBtn = [...document.querySelectorAll('button')].find((b) => /Pokédex|Dex/i.test(b.textContent || ''));
    dexBtn?.click();
    await sleep(4000);
    await shot('trophies-dex');
    await go({ name: 'welcome' });
    await sleep(800);
    // the onboarding's third step: Solo vs SoulLink
    for (let i = 0; i < 2; i++) {
      [...document.querySelectorAll('button')].find((b) => /Weiter|Next/.test(b.textContent || ''))?.click();
      await sleep(500);
    }
    await shot('onboarding-modes');
    log('remote images', remote());
    await go({ name: 'runs' });
    log('DONE');
  } catch (e) {
    log('FAILED', String(e?.message || e), String(e?.stack || ''));
  }
})();
