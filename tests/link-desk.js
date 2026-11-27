// The phone in a link session with the real desktop app (souldew 3.0.1 built from main/release, scratch profile):
// the desktop's scripts/link-e2e.mjs --host builds a SoulLink, shows an invite code and invites the other seat to
// trade; this script (with `window.__mp = { code, game, secs }` in front, tests/link-desk.sh) joins with the code as the
// app's join flow does, starts its game, accepts, presses its own buttons while the desktop runs its seat, and checks
// the session the same way: seamless start, hashes compared and equal, buttons both ways, back alone afterwards.
(async () => {
  const { call } = await import('/lib/native.mjs');
  const P = window.__mp || {};
  window.__sdLinkTestRtc = 1763200000000; // (the desktop e2e host's fixed link clock – its SLS_LINK_TEST_RTC default)
  const log = (...a) => call('test.log', { line: a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') }).catch(() => {});
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await f()) return true; } catch { /* not yet */ } await sleep(200); } return false; };
  let ok = true;
  const check = (name, cond, info) => { if (!cond) ok = false; log(cond ? 'OK  ' : 'FAIL', name, info ?? ''); };
  try {
    const store = await import('/lib/store.mjs');
    const sl = await import('/lib/soullink.mjs');
    const ic = await import('/lib/invitecode.mjs');
    const emu = await import('/lib/emu.mjs');
    const { sessionsFor } = await import('/lib/link.mjs');
    await until(() => store.state.ready && typeof window.__sdNavigate === 'function', 20000);
    if (!store.state.settings.onboarded) await store.saveSettings({ onboarded: true });
    await until(() => store.state.library.roms.length > 0, 20000);
    const rom = store.state.library.roms.find((r) => r.gameId === P.game) || store.state.library.roms[0];
    // the invite code, as the join flow does it
    const j = ic.joinWithCode(String(P.code), { name: 'Kim', onState: (p, info) => log('code:', p, info?.confirm || '') });
    const pack = await j.promise;
    sl.checkPack(pack);
    const m = await sl.importPack(pack, { slot: 'p2', name: 'Kim', rom });
    check('joined the desktop run', !!m?.id, m?.id);
    window.__sdNavigate({ name: 'run', runId: m.id });
    await until(() => sl.currentLink(), 20000);
    const link = sl.currentLink();
    check('desktop direct (WebRTC)', await until(() => link.status.partners?.p1?.p2p, 300000), link.status.partners?.p1);
    window.__sdNavigate({ name: 'play', runId: m.id });
    check('game running', await until(() => emu.running() && !emu.paused(), 30000));
    for (let i = 0; i < 6; i++) { window.__emu.hold(['start']); await sleep(120); window.__emu.hold([]); await sleep(700); }
    const ls = sessionsFor(m.id);
    check('invited by the desktop', await until(() => ls.state.phase === 'invited', 600000), ls.state.phase);
    log('SHOT', 'desk-invite');
    await sleep(800);
    await ls.accept();
    check('running', await until(() => ls.state.phase === 'running', 180000), ls.state.phase + ' ' + JSON.stringify(ls.state.ended || ''));
    log('session', { delay: ls.state.delay, seamless: ls.state.seamless, route: ls.state.route, steps: ls.stats.steps, snap: ls.stats.snap });
    check('seamless (from the running game)', ls.state.seamless === true);
    const hashes = [];
    const h0 = ls._hash.bind(ls);
    ls._hash = (s, f, x) => { if (s === ls.me) hashes.push([f, x]); return h0(s, f, x); };
    await sleep(1500);
    log('SHOT', 'desk-linked');
    const pat = ['a', 'down', 'b', 'right', 'start', 'up', 'a', 'left'];
    let k = 0;
    const fps = [];
    while (ls.state.phase === 'running') {
      window.__emu.hold([pat[k++ % pat.length]]);
      await sleep(100);
      window.__emu.hold([]);
      await sleep(260);
      if (k % 10 === 0) { const s = await call('emu.stats').catch(() => null); if (s) fps.push(Math.round(s.fps)); }
      if (k === 60) log('SHOT', 'desk-linked2');
    }
    log('stats', { ...ls.stats, fps });
    log('hashes', { count: hashes.length, first: hashes[0], last: hashes.at(-1) });
    check('hashes compared with the desktop', (ls.stats.hashes || 0) > 10, ls.stats.hashes);
    check('no desync', !ls.stats.mismatch && ls.state.ended?.reason !== 'linkDesync', JSON.stringify(ls.state.ended));
    check('back alone (resumed)', ls.state.ended?.resumed === true, ls.state.ended);
    const f1 = (await call('emu.stats').catch(() => ({}))).frame;
    await sleep(2500);
    const f2 = (await call('emu.stats').catch(() => ({}))).frame;
    check('own game goes on alone', !emu.linked() && f2 > f1, `${f1} → ${f2}`);
    log('SHOT', 'desk-alone');
  } catch (e) {
    ok = false;
    log('ERROR', e?.stack || String(e));
  }
  log(ok ? 'DONE' : 'FAILED');
})();
