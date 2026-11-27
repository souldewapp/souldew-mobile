// In-app half of tests/account-e2e.mjs (evaluated in the app's page through -sdTest): the souldew account screens,
// driven by tapping the real buttons. The outside half plays the browser (the fake Discord of a local accounts service),
// the friends Tim and Lena and the Buy Me a Coffee webhook, and takes the screenshots on "SHOT <name>".
(async () => {
  const { call } = await import('/lib/native.mjs');
  const log = (...a) => call('test.log', { line: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name) => {
    await sleep(900);
    log('SHOT', name);
    await sleep(1800);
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
    throw new Error(`timeout: ${f.toString().slice(0, 120)}`);
  };
  const $ = (s) => document.querySelector(s);
  const tap = async (s) => {
    const el = await until(() => $(s), 30000);
    el.click();
    await sleep(400);
  };
  try {
    const store = await import('/lib/store.mjs');
    const acct = await import('/lib/account.mjs');
    await until(() => store.state.ready);
    await until(() => typeof window.__sdNavigate === 'function');
    if (!store.state.settings.onboarded) await store.saveSettings({ onboarded: true, trainer: 'Sam' });
    const nav = async (name) => {
      window.__sdNavigate({ name });
      await sleep(600);
    };
    // 1 · signed out
    await nav('more');
    const st0 = await call('account.state');
    log('state before', st0);
    if (st0.signedIn) throw new Error('signed in at the start');
    await until(() => $('[data-account="signin"]'));
    // the touch targets of the section (≥ 44 pt)
    const r = $('[data-account="signin"]').getBoundingClientRect();
    log('sign-in button', { w: Math.round(r.width), h: Math.round(r.height) });
    await shot('acc-1-signedout');
    // 2 · sign in – the shell starts the loopback and (in this test) hands the start URL to the outside half
    await tap('[data-account="signin"]');
    await shot('acc-2-pending');
    await until(() => acct.accountState().signedIn && acct.accountState().me, 120000);
    const me = acct.accountState().me;
    log('ME', { id: me.id, handle: me.handle, name: me.display_name, code: me.friend_code, tier: me.entitlement?.tier, stored: (await call('account.state')).stored });
    await sleep(1500);
    await shot('acc-3-more-signedin');
    await nav('account');
    await until(() => $('[data-account="profile"]'));
    await shot('acc-4-profile');
    // 3 · Tim's friend request (sent from outside) – accept it here
    const refresh = async () => {
      await nav('more');
      await nav('account');
    };
    await until(async () => {
      if ($('[data-accept]')) return true;
      await refresh();
      return !!$('[data-accept]');
    }, 90000, 2500);
    await shot('acc-5-request');
    $('[data-accept]').click();
    await until(() => $('[data-friend="tim_test"]'), 30000);
    log('friend tim ok');
    // 4 · add Lena by her handle
    await tap('[data-account="add"]');
    const inp = await until(() => $('[data-account="add-input"]'));
    inp.value = '@lena_test';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(300);
    await shot('acc-6-add');
    await tap('[data-account="add-send"]');
    log('request to lena sent');
    // Lena accepts outside and starts playing: she shows as a friend with what she plays
    await until(async () => {
      const el = $('[data-friend="lena_test"]');
      if (el && /Emerald|Smaragd/.test(el.textContent)) return true;
      await refresh();
      return false;
    }, 90000, 2500);
    log('friend lena online', $('[data-friend="lena_test"]').textContent.trim().replace(/\s+/g, ' '));
    await shot('acc-7-friends');
    // 5 · Tim's invite into a SoulLink: Join opens the join flow with the invite's own code
    await until(async () => {
      if ($('[data-invite]')) return true;
      await refresh();
      return false;
    }, 90000, 2500);
    window.scrollTo(0, 0);
    await shot('acc-8-invite');
    const join = [...$('[data-invite]').querySelectorAll('button')].find((b) => b.classList.contains('btn-primary'));
    join.click();
    await until(() => $('.code-wait'), 20000);
    log('join flow waiting for the host', $('.code-wait').textContent.trim().replace(/\s+/g, ' '));
    await shot('acc-9-invite-join');
    [...document.querySelectorAll('.code-wait ~ button, .btn-secondary')].find((b) => /Abbrechen|Cancel/.test(b.textContent))?.click();
    await sleep(500);
    document.querySelector('.scrim')?.click();
    await sleep(500);
    // 6 · a one-time support (the outside half sent the webhook) linked by its email → the Supporter badge
    await acct.accountApi('POST', '/v1/entitlements/link-email', { email: 'sam.supporter@example.com' });
    await acct.reload();
    await until(() => acct.accountState().me?.entitlement?.tier === 'supporter', 20000);
    log('tier', acct.accountState().me.entitlement);
    await refresh();
    await shot('acc-10-profile-supporter');
    const sc = document.querySelector('.screen .scroll');
    if (sc) sc.scrollTop = sc.scrollHeight;
    await shot('acc-11-profile-bottom');
    await nav('more');
    await shot('acc-12-more-supporter');
    // 7 · sign out: the session ends at the service, the Keychain forgets it
    await nav('account');
    await tap('[data-account="signout"]');
    await shot('acc-13-signout-ask');
    await tap('[data-account="signout-yes"]');
    await until(async () => !(await call('account.state')).signedIn, 20000);
    const st1 = await call('account.state');
    log('state after', st1);
    if (st1.stored) throw new Error('keychain still holds a session');
    await nav('more');
    await shot('acc-14-signedout-again');
    log('DONE');
  } catch (e) {
    log('FAILED', String(e?.stack || e));
  }
})();
0;
