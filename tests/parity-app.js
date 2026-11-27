// In-app half of tests/parity-e2e.mjs (evaluated in the app's page through -sdTest): desktop-3.0.1 parity of the
// account side – profile, editor, friends, invite into a SoulLink, report, block, souldew+ looks, the 3D launch,
// deleting the account – driven by tapping the real buttons. The outside half plays the browser (the fake Discord of
// the local service from tests/plus-local.mjs), the friends Tim, Lena and Kim, the admin grant, and takes a screenshot
// on every "SHOT <name>".
(async () => {
  const { call } = await import('/lib/native.mjs');
  const log = (...a) => call('test.log', { line: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name, before = 900, after = 1600) => {
    await sleep(before);
    log('SHOT', name);
    await sleep(after);
  };
  const until = async (f, ms = 60000, every = 300) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try {
        const v = await f();
        if (v) return v;
      } catch { /* not yet */ }
      await sleep(every);
    }
    throw new Error(`timeout: ${f.toString().slice(0, 140)}`);
  };
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const tap = async (s, wait = 450) => {
    const el = typeof s === 'string' ? await until(() => $(s), 30000) : s;
    el.click();
    await sleep(wait);
  };
  const type = async (s, v) => {
    const el = await until(() => $(s), 20000);
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(300);
  };
  const scrollTo = async (sel) => {
    const el = typeof sel === 'string' ? $(sel) : sel;
    el?.scrollIntoView({ block: 'start' });
    const sc = document.querySelector('.screen .scroll');
    if (sc && el) sc.scrollTop = Math.max(0, sc.scrollTop - 70);
    await sleep(300);
  };
  const top = async () => {
    const sc = document.querySelector('.screen .scroll');
    if (sc) sc.scrollTop = 0;
    await sleep(200);
  };
  const closeSheet = async () => {
    $('.scrim')?.click();
    await sleep(500);
  };
  const errors = [];
  addEventListener('error', (e) => errors.push(String(e.message)));
  addEventListener('unhandledrejection', (e) => errors.push(String(e.reason?.stack || e.reason)));
  try {
    const store = await import('/lib/store.mjs');
    const acct = await import('/lib/account.mjs');
    const cos = await import('/lib/cosmetics/index.mjs');
    await until(() => store.state.ready);
    await until(() => typeof window.__sdNavigate === 'function');
    if (!store.state.settings.onboarded) await store.saveSettings({ onboarded: true, trainer: 'Sam', lang: 'de' });
    const nav = async (r) => {
      window.__sdNavigate(typeof r === 'string' ? { name: r } : r);
      await sleep(700);
    };
    // ---- 1 · signed out, sign in ----
    await nav('more');
    if ((await call('account.state')).signedIn) await acct.signOut(); // (a run that stopped half way)
    await until(() => $('[data-account="signin"]'));
    await shot('p01-more-signedout');
    // Sign in with Apple (the simulator has no Apple ID: the shell's stand-in token). First against the service's REAL
    // code only: it can't verify the stand-in → the app shows why. Then the outside switches the local stand-in on.
    await tap('[data-account="signin-apple"]');
    const refusal = await until(() => $('[data-account="error"]')?.textContent, 60000);
    log('APPLE REFUSED', refusal);
    await shot('p01b-apple-refused');
    log('WANT STUB');
    await until(async () => {
      if (acct.accountState().signedIn && acct.accountState().me) return true;
      if (!acct.accountState().pending) await tap('[data-account="signin-apple"]', 100);
      return false;
    }, 120000, 4000);
    const me = acct.accountState().me;
    log('ME', { id: me.id, handle: me.handle, name: me.name, code: me.friendCode, methods: me.methods });
    await nav('more');
    await shot('p02-more-signedin');
    await nav('account');
    await until(() => $('[data-account="profile"]'));
    await shot('p03-account-new');

    // ---- 1b · sign-in methods: Apple only → the service won't remove the last way in; Discord linked through the
    // service's real link flow (a Discord account that has its own souldew account is refused); Apple removed and added ----
    await scrollTo('[data-account="methods"]');
    await shot('p03b-methods-apple-only');
    let lastCode = null;
    try { await acct.unlinkApple(); } catch (e) { lastCode = e.code; }
    log('LASTMETHOD', lastCode, !$('[data-method-act="apple-remove"]'));
    log('WANT LINK taken');
    await tap('[data-method-act="discord-link"]');
    const linkErr = await until(() => $('[data-account="link-error"]')?.textContent, 60000);
    log('LINK REFUSED', linkErr);
    await scrollTo('[data-account="methods"]');
    await shot('p03c-link-refused');
    log('WANT LINK fresh');
    await tap('[data-method-act="discord-link"]');
    await until(() => acct.accountState().me?.methods?.discord, 90000);
    await until(() => !$('[data-method-act="discord-link"]') && $('[data-method-act="apple-remove"]'));
    const sessions = (await acct.accountApi('GET', '/v1/me/sessions')).items || [];
    log('LINKED', { methods: acct.accountState().me.methods, discord: acct.accountState().me.discord, sessions: sessions.length, signedIn: acct.accountState().signedIn });
    await scrollTo('[data-account="methods"]');
    await shot('p03d-methods-both');
    await tap('[data-method-act="apple-remove"]');
    await shot('p03e-apple-remove-confirm', 300, 1200);
    await tap('[data-method-act="apple-remove-yes"]', 1200);
    await until(() => acct.accountState().me?.methods?.apple === false, 30000);
    log('APPLE REMOVED');
    await tap('[data-method-act="apple-link"]');
    await until(() => acct.accountState().me?.methods?.apple === true, 60000);
    log('APPLE RELINKED', acct.accountState().me.methods);
    await top();

    // ---- 2 · friends: Tim, Lena, Kim asked from outside – accept all ----
    log('WANT FRIENDS');
    const refresh = async () => {
      await nav('more');
      await nav('account');
    };
    await until(async () => {
      if ($$('[data-accept]').length >= 3) return true;
      await refresh();
      return false;
    }, 90000, 2500);
    await scrollTo('[data-request]');
    await shot('p04-requests');
    while ($('[data-accept]')) await tap('[data-accept]', 1200);
    await until(async () => {
      const el = $('[data-friend="lena_test"]');
      if (el && /Smaragd|Emerald/.test(el.textContent)) return true;
      await refresh();
      return false;
    }, 90000, 2500);
    log('friends ok', $$('[data-friend]').map((x) => x.dataset.friend));
    await scrollTo($$('.pf-section').find((s) => s.querySelector('[data-friend]')));
    await shot('p05-friends');

    // ---- 3 · Lena's profile (souldew+ banner, nameplate, trainer card) ----
    await nav({ name: 'profile', id: (await acct.accountApi('GET', '/v1/friends')).items.find((f) => f.user.handle === 'lena_test').user.id });
    await until(() => $('[data-profile="lena_test"]'), 30000);
    await sleep(2500);
    await shot('p06-profile-lena');
    const sc = $('.screen .scroll');
    sc.scrollTop = sc.scrollHeight;
    await shot('p07-profile-lena-bottom');

    // ---- 4 · report Tim ----
    await nav('account');
    await until(() => $('[data-friend="tim_test"]'));
    await tap($('[data-friend="tim_test"] .acc-dots'));
    await shot('p08-person-sheet');
    await tap('[data-person="report"]');
    await tap('[data-reason="spam"]');
    await type('.acc-note', 'Test – Spam im Status');
    await shot('p09-report');
    await tap('[data-report="send"]', 1500);
    log('REPORTED tim');

    // ---- 5 · block Kim, the block list, unblock ----
    await until(() => $('[data-friend="kim_test"]'));
    await tap($('[data-friend="kim_test"] .acc-dots'));
    await tap('[data-person="block"]');
    await shot('p10-block-confirm');
    await tap('[data-confirm="block"]', 1500);
    await until(async () => {
      await refresh();
      return !$('[data-friend="kim_test"]');
    }, 30000, 2000);
    await scrollTo('[data-account="blocks"]');
    await tap('[data-account="blocks"]');
    await until(() => $('[data-unblock="kim_test"]'), 20000);
    await shot('p11-blocklist');
    await tap('[data-unblock="kim_test"]', 1500);
    log('BLOCK ok', { listed: true, unblocked: !$('[data-unblock="kim_test"]') });
    await closeSheet();

    // ---- 6 · edit the profile ----
    await top();
    await tap('[data-account="edit"]');
    await until(() => $('[data-editor]'));
    await shot('p12-editor');
    await tap('[data-part="name"]');
    await type('[data-field="status"]', 'Nuzlocke-Woche: Smaragd mit Lena');
    await closeSheet();
    await tap('[data-part="accent"]');
    await tap($$('.pe-acc')[4]);
    await closeSheet();
    await tap('[data-part="banner"]');
    await sleep(1200);
    await until(() => $('[data-plus-more]'), 5000).catch(() => null);
    await shot('p13-banner-picker-free');
    const freeBanner = $$('[data-picker="banners"] [data-item]')[0];
    if (freeBanner) await tap(freeBanner);
    await closeSheet();
    await tap('[data-part="trusted"]');
    await type('[data-field="mon"]', 'Kapilz');
    await until(() => $('[data-mon]'));
    await tap('[data-mon]');
    await type('[data-field="note"]', 'hat uns durch die Top 4 getragen');
    await shot('p14-trusted-picker');
    await closeSheet();
    await tap('[data-part="layout"]');
    await tap('[data-layout-pick="case"]');
    await shot('p15-layout-picker');
    await closeSheet();
    await tap('[data-part="fav"]');
    await tap($$('[data-picker="fav"] .acc-run').find((b) => /Smaragd|Emerald/.test(b.textContent)));
    await closeSheet();
    await top();
    await shot('p16-editor-changed');
    // Save (the native bar's button: its action goes through the chrome event)
    window.sdNative.emit('chrome', { type: 'action', id: 'save' });
    await until(() => $('[data-account="profile"]'), 20000);
    await sleep(2500);
    await shot('p17-account-profile-saved');
    log('SAVED', acct.accountState().me.status, acct.accountState().me.showcase);

    // ---- 7 · invite Lena into a SoulLink on this phone ----
    const run = { id: 'a1b2c3d4', name: 'Smaragd mit Lena', mode: 'soullink', room: `parity-${Math.random().toString(36).slice(2, 10)}`, secret: `pt-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`,
      createdAt: Date.now(), me: 'p1', romId: 'none', players: { p1: { name: 'Sam' }, p2: { name: '' } }, game: { id: 'pokemon-emerald', system: 'gba', title: 'POKEMON EMER' }, rules: {} };
    if (!store.state.runs.some((r) => r.id === run.id)) await store.saveRuns([...store.state.runs, run]);
    await refresh();
    await until(() => $('[data-invite-friend="lena_test"]'), 30000);
    await tap('[data-invite-friend="lena_test"]', 1500);
    await shot('p18-invite-sheet');
    await tap('[data-invite-send]', 3000);
    await until(() => $('[data-hosted="lena_test"]'), 30000);
    await scrollTo('[data-hosted="lena_test"]');
    await shot('p19-invite-sent');
    log('INVITED lena', $('[data-hosted="lena_test"]').dataset.phase);
    // the outside half joins as Lena (her app's join with the friend code) – here: "Lena wants to join" → Let in
    const asked = await until(() => $('[data-letin="lena_test"]'), 90000, 500).catch(() => null);
    if (asked) {
      await scrollTo('[data-hosted="lena_test"]');
      await shot('p20-wants-to-join');
      await tap('[data-letin="lena_test"]', 2500);
      await until(() => $('[data-hosted="lena_test"]')?.dataset.phase === 'done', 30000).catch(() => {});
      log('LETIN', $('[data-hosted="lena_test"]')?.dataset.phase);
      await shot('p21-invite-done');
    } else log('LETIN none');

    // ---- 8 · souldew+ bought in the app (the StoreKit stand-in → POST /iap/apple/transactions): the pack, the looks ----
    await refresh();
    await scrollTo('[data-account="get-plus"]');
    await shot('p21b-account-get-plus');
    await tap('[data-account="get-plus"]', 1500);
    await until(() => $('[data-product]'), 20000);
    await shot('p21c-plus-screen');
    const sc2 = $('.screen .scroll');
    sc2.scrollTop = sc2.scrollHeight;
    await shot('p21d-plus-screen-bottom');
    await tap('[data-product="app.souldew.plus.yearly"]');
    await tap('[data-plus="buy"]', 2500);
    log('BOUGHT');
    await until(async () => {
      await acct.refreshEntitlement();
      return acct.accountState().ent?.tier === 'plus';
    }, 90000, 3000);
    await sleep(1500);
    await shot('p21e-plus-screen-member');
    await cos.refreshPack();
    await until(() => cos.packState().entitled, 60000, 1000);
    log('PACK', cos.packState(), { skins: cos.listSkins().filter((s) => s.owned).length, banners: cos.catalog().banners.filter((b) => b.owned).length, frames: cos.catalog().frames.filter((b) => b.owned).length });
    await refresh();
    await scrollTo('[data-account="plus"]');
    await shot('p22-account-plus');
    await tap('[data-account="looks"]');
    await until(() => $('[data-looks="launch"]'));
    await shot('p23-looks');
    await tap('[data-skin-pick="moss"]', 1200);
    await shot('p24-looks-moss');
    await nav('account');
    await sleep(1500);
    await shot('p25-account-moss');
    await nav('looks');
    await tap('[data-skin-pick="sakura"]', 1200);
    await shot('p26-looks-sakura');
    await nav('account');
    await sleep(1500);
    await shot('p27-account-sakura');
    await nav('more');
    await shot('p28-more-sakura');
    await nav('profile-edit');
    await until(() => $('[data-editor]'));
    await tap('[data-part="banner"]');
    await sleep(2500);
    await shot('p29-banner-picker-plus');
    const plusBanner = $$('[data-picker="banners"] [data-item]').find((b) => b.dataset.item && !['lcd-grid', 'plain-dusk', 'summit-dawn'].includes(b.dataset.item));
    if (plusBanner) await tap(plusBanner, 800);
    await closeSheet();
    await tap('[data-part="frame"]');
    await sleep(1500);
    await shot('p30-frame-picker');
    await closeSheet();
    await tap('[data-part="nameplate"]');
    const plate = $$('[data-picker="nameplates"] [data-item]')[2];
    if (plate) await tap(plate, 800);
    await closeSheet();
    window.sdNative.emit('chrome', { type: 'action', id: 'save' });
    await until(() => $('[data-account="profile"]'), 20000);
    await sleep(3000);
    await top();
    await shot('p31-account-plus-banner');
    // back to the app's own look for the launch
    await nav('looks');
    await tap('[data-skin-pick="classic"]', 1200);

    // ---- 9 · the 3D launch over a game's start (a blank test cartridge, no game) ----
    const rom = store.state.library.roms.find((r) => /parity/i.test(r.name || '')) || store.state.library.roms[0];
    if (rom) {
      const solo = { id: 'b2c3d4e5', name: 'Launch-Test', mode: 'nuzlocke', room: 'x', secret: 'y', createdAt: Date.now(), me: 'p1', romId: rom.id, players: { p1: { name: 'Sam' } }, game: { id: rom.gameId || null, system: rom.system, title: rom.title || 'TEST' }, rules: {} };
      if (!store.state.runs.some((r) => r.id === solo.id)) await store.saveRuns([...store.state.runs, solo]);
      const lt = await import('/views/launchstage.mjs');
      for (const pace of ['full', 'quick']) {
        await store.saveSettings({ launchPace: pace, launchAnimation: 'your-colours' });
        await nav('runs');
        window.__sdNavigate({ name: 'play', runId: solo.id });
        await until(() => $('[data-launch="stage"]'), 10000);
        const t0 = performance.now();
        for (const at of pace === 'full' ? [500, 1100, 1700, 2300] : [450, 900]) {
          await sleep(Math.max(0, at - (performance.now() - t0)));
          log('SHOT', `p32-launch-${pace}-${at}`);
        }
        await until(() => !$('[data-launch="stage"]'), 15000);
        log('LAUNCH', pace, lt.launchStats.last);
        await sleep(1200);
        if (pace === 'full') await shot('p33-launch-after', 300, 1500);
      }
      // Reduce Motion: one still, cross-fading into the game
      const motion = await import('/lib/cosmetics/motion.mjs');
      motion.setReducedMotion(true);
      await store.saveSettings({ launchPace: 'full' });
      await nav('runs');
      window.__sdNavigate({ name: 'play', runId: solo.id });
      await until(() => $('[data-launch="stage"]'), 10000);
      await sleep(350);
      log('SHOT', 'p34-launch-reduced');
      await until(() => !$('[data-launch="stage"]'), 15000);
      log('LAUNCH reduced', lt.launchStats.last);
      motion.setReducedMotion(null);
      await nav('runs');
      await sleep(1500);
    } else log('LAUNCH no rom');

    // ---- 10 · delete the account ----
    await nav('account');
    await until(() => $('[data-account="delete"]'));
    await tap('[data-account="delete"]');
    await shot('p35-delete-sheet');
    await type('[data-account="delete-input"]', `@${me.handle}`);
    await shot('p36-delete-typed');
    await tap('[data-account="delete-yes"]', 2500);
    await until(async () => !(await call('account.state')).signedIn, 20000);
    const st = await call('account.state');
    log('DELETED', { signedIn: st.signedIn, stored: st.stored, pack: cos.packState().entitled });
    await nav('more');
    await shot('p37-more-after-delete');
    log('ERRORS', errors.slice(0, 10));
    log('DONE');
  } catch (e) {
    log('ERRORS', errors.slice(0, 10));
    log('FAILED', String(e?.stack || e));
  }
})();
0;
